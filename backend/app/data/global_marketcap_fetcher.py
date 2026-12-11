import re
from concurrent.futures import ThreadPoolExecutor, as_completed

import requests
from bs4 import BeautifulSoup

from app.data import yahoo_quote

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
}

BASE_URL = "https://companiesmarketcap.com"

# companiesmarketcap.com's own name text is wrong for a handful of tickers (verified
# by checking their detail page directly) - "McDonald" instead of "McDonald's" being
# the one this app has actually hit. Left uncorrected, it's not just a cosmetic typo:
# every downstream name-keyed lookup (Wikidata entity search for the CEO, in
# particular) resolves against the wrong thing - "McDonald" alone matches Wikidata's
# entry for the surname, not the company.
_NAME_CORRECTIONS = {
    "MCD": "McDonald's",
}



def _code_text(code_el, skip: str = "rank") -> str:
    """The ticker in a `.company-code` cell. Since 2026-12-07 the site puts the rank in the
    same cell (`<span class="rank">1</span> AAPL`), which read as "1AAPL" and left every
    live quote unmatched; the rank span is left out."""
    if not code_el:
        return ""
    parts = [text for text in code_el.find_all(string=True)
             if not any(skip in (parent.get("class") or []) for parent in text.parents if parent is not code_el)]
    return "".join(parts).strip()

def _parse_rows(html: str) -> list[dict]:
    soup = BeautifulSoup(html, "html.parser")

    rows = soup.select("table.marketcap-table tbody tr")
    items: list[dict] = []
    for tr in rows:
        rank_td = tr.select_one("td.rank-td")
        if not rank_td:
            continue

        name_el = tr.select_one(".company-name")
        code_el = tr.select_one(".company-code")
        logo_el = tr.select_one("img.company-logo")
        flag_el = tr.select_one("img.flag")
        # Since 2026-12 the rank-change badge carries "responsive-hidden" too
        # (<span class="mover up responsive-hidden">1</span>) and comes first, so a
        # company that moved read its country as "1" or "2".
        country_el = tr.select_one(".responsive-hidden:not(.mover)")
        detail_link_el = tr.select_one(".name-div a")
        # The rank cell also carries the "td-right" class, so market cap is the
        # *second* td-right cell in the row (rank, then market cap, then price).
        mcap_tds = [td for td in tr.select("td.td-right") if "rank-td" not in td.get("class", [])]
        change_td = tr.select_one("td.rh-sm")

        try:
            # data-sort holds the rank alone; the cell's text may also carry a
            # rank-change badge (<span class="mover">2</span> 12 read as "212").
            rank = int(rank_td.get("data-sort") or _code_text(rank_td, skip="mover"))
            marcap_usd = float(mcap_tds[0]["data-sort"])
        except (ValueError, IndexError, KeyError, TypeError):
            continue

        # The table's own price, in USD — the page's last resort when no live quote
        # for the ticker came back at all. Sorted in cents (22377 is $223.77).
        price_usd = None
        try:
            price_usd = float(mcap_tds[1]["data-sort"]) / 100
        except (IndexError, KeyError, TypeError, ValueError):
            price_usd = None

        change_pct = None
        if change_td and change_td.get("data-sort") is not None:
            try:
                change_pct = float(change_td["data-sort"]) / 100
            except (ValueError, KeyError):
                change_pct = None

        code = _code_text(code_el)
        name = name_el.get_text(strip=True) if name_el else ""
        name = _NAME_CORRECTIONS.get(code, name)

        items.append(
            {
                "rank": rank,
                "name": name,
                "code": code,
                "logo_url": BASE_URL + logo_el["src"] if logo_el and logo_el.get("src") else None,
                "marcap_usd": marcap_usd,
                "price_usd": price_usd,
                "change_pct": change_pct,
                "flag_url": BASE_URL + flag_el["src"] if flag_el and flag_el.get("src") else None,
                "country": country_el.get_text(strip=True) if country_el else "",
                "detail_path": detail_link_el["href"] if detail_link_el and detail_link_el.get("href") else None,
            }
        )
    return items


def get_global_top_n(n: int) -> list[dict]:
    """Top `n` companies worldwide by market cap, scraped from companiesmarketcap.com's
    ranked table (20 rows/page: page 1 = ranks 1-20, page 2 = 21-40, ...). This table's
    own composition/values barely move between requests a few seconds apart — it reads
    as a periodic snapshot rather than a tick-by-tick feed — so callers wanting
    intraday movement should overlay `get_live_quotes_bulk` on top of the
    `price`/`marcap_usd` pair returned here rather than relying on this alone.

    Stops once `n` valid rows are collected or a page comes back with none (end of the
    table, or a transient scrape miss) — a partial list beats raising and losing the
    whole page for one bad row.
    """
    items: list[dict] = []
    page = 1
    while len(items) < n:
        url = BASE_URL + "/" if page == 1 else f"{BASE_URL}/?page={page}"
        resp = requests.get(url, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        page_items = _parse_rows(resp.text)
        if not page_items:
            break
        items.extend(page_items)
        page += 1
    return items[:n]


def get_global_top20() -> list[dict]:
    """Thin wrapper kept for the existing /fight page and its battle.py service —
    see get_global_top_n for the general form this now delegates to."""
    return get_global_top_n(20)


def _fetch_live_quote(symbol: str) -> dict | None:
    """Live-ish intraday price for one ticker via Yahoo Finance's chart endpoint — the
    v7/v10 quote endpoints now require an auth crumb we don't have, but this one still
    answers without auth and includes `previousClose`, letting us compute change% the
    same way Yahoo itself does. Extended-hours handling (and the `session` field that
    comes with it) lives in yahoo_quote.extract_quote."""
    url = f"https://query1.finance.yahoo.com/v8/finance/chart/{symbol}"
    params = {"interval": "1m", "range": "1d", **yahoo_quote.BASE_PARAMS}
    try:
        resp = requests.get(url, headers=HEADERS, params=params, timeout=4)
        resp.raise_for_status()
        return yahoo_quote.extract_quote(resp.json()["chart"]["result"][0])
    except Exception:
        return None


def get_live_quotes_bulk(symbols: list[str]) -> dict[str, dict]:
    """Live quotes for many tickers at once. Yahoo's chart endpoint only takes one
    symbol per request (unlike the quote endpoint, it doesn't need a crumb), so this
    fans requests out over a thread pool instead of a single batched call. A symbol
    that fails to resolve is just omitted — callers should fall back to their own
    last-known value for it."""
    quotes: dict[str, dict] = {}
    if not symbols:
        return quotes

    with ThreadPoolExecutor(max_workers=min(10, len(symbols))) as pool:
        futures = {pool.submit(_fetch_live_quote, symbol): symbol for symbol in symbols}
        for future in as_completed(futures):
            symbol = futures[future]
            quote = future.result()
            if quote:
                quotes[symbol] = quote
    return quotes


def get_company_detail(detail_path: str) -> dict | None:
    """Short company description from a companiesmarketcap.com detail page (e.g.
    "/nvidia/marketcap/"). Only the first couple of paragraphs are kept — this is
    meant as a brief blurb for a popup, not the full page."""
    if not detail_path.startswith("/") or ".." in detail_path:
        return None

    resp = requests.get(BASE_URL + detail_path, headers=HEADERS, timeout=4)
    resp.raise_for_status()
    soup = BeautifulSoup(resp.text, "html.parser")

    container = soup.select_one(".company-description")
    paragraphs = container.select("p") if container else []
    if paragraphs:
        description = " ".join(p.get_text(strip=True) for p in paragraphs[:2])
    elif container:
        # Some pages (e.g. Samsung's) put the text directly in the container with no
        # <p> wrapper at all.
        description = container.get_text(" ", strip=True)
    else:
        # A few companies (e.g. SK Hynix) have no description section at all — fall
        # back to the page's meta description, which is at least a one-line summary.
        meta = soup.select_one('meta[name="description"]')
        description = meta["content"].strip() if meta and meta.get("content") else ""

    return {"description": description}


# companiesmarketcap.com has no ticker-keyed lookup, only name-slug URLs
# (/nvidia/marketcap/) — this strips common corporate suffixes off a company name to
# guess that slug. Order matters: suffixes are stripped before punctuation/whitespace
# collapse to hyphens, so "Alphabet Inc." -> "alphabet" rather than "alphabet-inc".
_SUFFIX_RE = re.compile(
    r"\b(inc|incorporated|corp|corporation|co|company|ltd|limited|plc|group|holdings?|"
    r"class\s+[ab]|n\.?v\.?|s\.?a\.?|se|ag)\b\.?",
    re.IGNORECASE,
)


def _slugify_company_name(name: str) -> str:
    text = re.sub(r"[(),.]", "", name)
    text = _SUFFIX_RE.sub("", text)
    text = re.sub(r"[^a-zA-Z0-9]+", "-", text).strip("-").lower()
    return text


def resolve_detail_path(ticker: str, name: str) -> str | None:
    """Guesses a companiesmarketcap.com detail-page slug from the company name, then
    verifies the resulting page is genuinely about this ticker (its own `.company-code`
    cell must match) before trusting it — a wrong guess would otherwise silently show a
    different company's market cap/description. Returns None (not an error) whenever the
    guess can't be verified, which callers should treat as "no data available"."""
    slug = _slugify_company_name(name)
    if not slug:
        return None
    path = f"/{slug}/marketcap/"
    try:
        resp = requests.get(BASE_URL + path, headers=HEADERS, timeout=4)
        if resp.status_code != 200:
            return None
        soup = BeautifulSoup(resp.text, "html.parser")
        code_el = soup.select_one(".company-code")
        if not code_el or _code_text(code_el).upper() != ticker.upper():
            return None
        return path
    except Exception:
        return None


_MARKETCAP_TEXT_RE = re.compile(r"\$([\d.]+)\s*(Trillion|Billion|Million)", re.IGNORECASE)
_MARKETCAP_SCALE = {"trillion": 1_000_000_000_000, "billion": 1_000_000_000, "million": 1_000_000}


def get_marketcap_usd(detail_path: str) -> float | None:
    """Parses the `$X Trillion/Billion USD` figure off a companiesmarketcap.com detail
    page — the same page resolve_detail_path already verified matches this ticker."""
    try:
        resp = requests.get(BASE_URL + detail_path, headers=HEADERS, timeout=4)
        resp.raise_for_status()
        soup = BeautifulSoup(resp.text, "html.parser")
        el = soup.select_one(".marketcap")
        if not el:
            return None
        match = _MARKETCAP_TEXT_RE.search(el.get_text())
        if not match:
            return None
        value, unit = match.groups()
        return float(value) * _MARKETCAP_SCALE[unit.lower()]
    except Exception:
        return None
