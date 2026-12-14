"""Build-time public DB-IP City Lite download, CC BY 4.0. Never overwrite a DB.

No visitor IP, credential or operational database is involved in this download.

DB-IP keeps only the latest monthly editions online, so a pinned month turns into a
404 and fails every later build (2026-12-15). The newest edition available is used; if
none can be had the image is built without it and the visitor map has no locations.
"""
import datetime as dt
import gzip
import shutil
import sys
from pathlib import Path

import maxminddb
import requests

URL = "https://download.db-ip.com/free/dbip-city-lite-{}.mmdb.gz"


def editions(today: dt.date, count: int = 4) -> list[str]:
    months = today.year * 12 + today.month - 1
    return [f"{(months - back) // 12}-{(months - back) % 12 + 1:02d}" for back in range(count)]


def fetch(edition: str, target: Path) -> None:
    part = target.with_suffix(".part")
    with requests.get(URL.format(edition), timeout=(10, 90), stream=True, headers={"User-Agent": "Mozilla/5.0"}) as response:
        response.raise_for_status()
        with gzip.GzipFile(fileobj=response.raw) as compressed, part.open("wb") as output:
            shutil.copyfileobj(compressed, output, length=1024 * 1024)
    with maxminddb.open_database(str(part)) as reader:
        assert reader.metadata().database_type
    part.rename(target)


def main() -> None:
    target = Path(sys.argv[1])
    if target.exists():
        sys.exit(f"{target} already exists; not overwriting it")
    target.parent.mkdir(parents=True, exist_ok=True)
    for edition in editions(dt.datetime.now(dt.timezone.utc).date()):
        try:
            fetch(edition, target)
        except Exception as error:  # noqa: BLE001 - try the previous month
            print(f"DB-IP City Lite {edition} unavailable: {error}", file=sys.stderr)
            continue
        print(f"DB-IP City Lite {edition} ready; attribution: https://db-ip.com")
        return
    print("WARNING: no DB-IP City Lite edition available; building without visitor locations", file=sys.stderr)


if __name__ == "__main__":
    main()
