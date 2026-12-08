"""The ranking table's ticker cell carries the rank too since 2026-12-07; the code must not."""
from app.data.global_marketcap_fetcher import _parse_rows

ROW = """<table class="marketcap-table"><tbody><tr>
<td class="rank-td td-right" data-sort="{rank}">{rank}</td>
<td class="name-td"><div class="name-div"><a href="/{slug}/marketcap/">
<div class="company-name">{name}</div>
<div class="company-code">{code_cell}</div></a></div></td>
<td class="td-right" data-sort="4000000000000">$4.000 T</td>
<td class="td-right" data-sort="300">$300</td>
<td class="rh-sm" data-sort="104"><span class="percentage-green">1.04%</span></td>
</tr></tbody></table>"""


def test_rank_span_is_not_part_of_the_code():
    html = ROW.format(rank=1, slug="apple", name="Apple", code_cell='<span class="rank">1</span> AAPL')
    rows = _parse_rows(html)
    assert [r["code"] for r in rows] == ["AAPL"]
    assert rows[0]["rank"] == 1


def test_old_markup_without_rank_span_still_reads():
    html = ROW.format(rank=8, slug="saudi-aramco", name="Saudi Aramco", code_cell="2222.SR")
    assert [r["code"] for r in _parse_rows(html)] == ["2222.SR"]
