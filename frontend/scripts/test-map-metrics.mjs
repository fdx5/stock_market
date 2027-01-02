// Run with node --test scripts/test-map-metrics.mjs (Node 22.18+).
import test from "node:test";
import assert from "node:assert/strict";
import { equalGrid, lastMapTrade, mapQuote, rankMapItems } from "../src/mapMetrics.ts";

const original = Object.freeze({
  code:"005380", close:318500, change:500, change_pct:0.16, marcap:31850000,
  extended_headline:true, regular_close:317500, regular_change_pct:-0.16,
  quote_time:1798628400, regular_quote_time:1798612200, turnover:300, regular_turnover:800, integrated_turnover:1100,
});

test("session swap preserves reference close and rescales cap without mutating source", () => {
  const reg = mapQuote(original,"regular");
  assert.equal(reg.change,-500);
  assert.equal(reg.change_pct,-0.16);
  assert.equal(reg.close,317500);
  assert.equal(reg.marcap,31750000);
  assert.equal(reg.turnover,800);
  assert.equal(lastMapTrade([reg]),"2026-12-30 15:30");
  assert.equal(lastMapTrade([original]),"2026-12-30 20:00");
  assert.equal(mapQuote(original,"latest"),original);
  assert.equal(mapQuote(reg,"regular"),reg);
});

test("unavailable regular data never uses extended values", () => {
  assert.equal(mapQuote({...original,regular_close:null},"regular"),null);
  assert.equal(mapQuote({...original,regular_change_pct:null},"regular"),null);
  const incomplete=mapQuote({...original,integrated_turnover:null,regular_turnover:null,regular_quote_time:null},"regular");
  assert.equal(lastMapTrade([incomplete]),"");
  assert.equal(rankMapItems([incomplete],"turnover",0).rows.length,0);
});

test("turnover orders eligible rows before limiting and excludes zero and invalid amounts", () => {
  const rows=[original,...[0,1000,NaN,2,undefined].map((turnover,i)=>({...original,integrated_turnover:turnover,code:String(i),marcap:i}))];
  const result=rankMapItems(rows,"turnover",2);
  assert.deepEqual(result.rows.map(x=>x.integrated_turnover),[1100,1000]);
  assert.equal(result.excluded,3);
  assert.equal(rankMapItems(rows,"equal",1).rows[0],original);
});

test("equal grid is bounded, unique and equal across common displays and limits", () => {
  for(const n of [1,7,30,50,100,200,500]) for(const [w,h] of [[296,400],[366,542],[712,460],[1280,700]]) {
    const cells=equalGrid(Array.from({length:n},(_,i)=>({code:String(i)})),w,h);
    assert.equal(cells.length,n);
    assert.equal(new Set(cells.map(c=>c.x+","+c.y)).size,n);
    assert.ok(cells.every(c=>c.w===cells[0].w && c.h===cells[0].h && c.x+c.w<=w+.001 && c.y+c.h<=h+.001));
    if(n===30) assert.ok(cells.every(c=>c.w>=44 && c.h>=44));
  }
});

test("same-price after-hours prints retain only the regular date and use independent daily turnover", () => {
  for (const extended_headline of [true,false]) {
    const reg=mapQuote({...original, extended_headline, regular_trade_date:"2026-12-30", regular_quote_time:null, regular_turnover:null},"regular");
    assert.equal(lastMapTrade([reg],"regular"),"2026-12-30");
    assert.equal(reg.integrated_turnover,1100);
    assert.equal(rankMapItems([reg],"turnover",0).rows.length,1);
  }
});
