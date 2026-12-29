// node --experimental-strip-types --test scripts/test-breadth.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { bucketIndex, buildMarket, relative, sorted, standing } from "../src/neo/breadthModel.ts";
import { jadeValue } from "../lightTonePlugin.mjs";

function row(i, move, more = {}) {
  return {
    code: String(i).padStart(6, "0"),
    name: "TEST" + i,
    sector: "Group",
    close: 100,
    change_pct: move,
    marcap: 1000000 - i,
    turnover: i,
    volume: i,
    ...more,
  };
}
test("newest valid whole record per code, empty and missing amounts", () => {
  const m = buildMarket([
    row(1, 0, { turnover: 0 }),
    row(2, 2, { quote_time: 12, turnover: null }),
    row(2, -5, { quote_time: 10, turnover: 99 }),
    row(1, NaN),
    row(3, 1, { close: null }),
    row(4, null),
  ]);
  assert.deepEqual(
    [m.n, m.up, m.flat, m.down, m.mean, m.mid, m.breadth, m.covered, m.total],
    [2, 1, 1, 0, 1, 1, 50, 1, 0],
  );
  assert.equal(m.ordered[0].valueRank, null);
  assert.equal(buildMarket([row(1, 1, { turnover: undefined })]).total, null);
  assert.equal(buildMarket([]).breadth, null);
  assert.equal(buildMarket([]).mid, null);
  for (const asc of [true, false]) assert.equal(sorted(m.ordered, "turnover", asc)[1].code, "000002");
});
test("histogram boundaries, weighted vs equal averages and tie positions", () => {
  const moves = [-5.01, -5, -3, -2, -1, -0.01, 0, 0, 0.01, 1, 2, 3, 5];
  assert.deepEqual(moves.map(bucketIndex), [0, 1, 2, 3, 4, 4, 5, 5, 6, 7, 8, 9, 10]);
  const m = buildMarket(moves.map((x, i) => row(i, x, { sector: i % 2 ? "Chem" : "Tech" })));
  assert.equal(m.mid, 0);
  assert.equal(m.up + m.down + m.flat, m.n);
  assert.equal(
    m.bins.reduce((x, y) => x + y),
    m.n,
  );
  assert.equal(
    m.sectors.reduce((n, s) => n + s.n, 0),
    m.n,
  );
  assert.equal(buildMarket([row(0, 1, { marcap: 1e9 }), row(1, -2)]).mean, -0.5);
  assert.deepEqual(
    m.ordered.filter((x) => x.change_pct === 0).map((x) => x.rank),
    [6, 6],
  );
  assert.equal(m.ordered[7].rank, 8);
});
test("cap cohorts, ranking, missing cap, percentages, extended headline", () => {
  const m = buildMarket(Array.from({ length: 104 }, (_, i) => row(i, i / 100)));
  const g = relative(m, m.ordered[0]);
  assert.deepEqual([g.cohortStart, g.cohort.n, standing(g.cohort, m.ordered[0])], [101, 4, 1]);
  const n = buildMarket([
    row(1, 0.87, { extended_headline: true, regular_change_pct: -1, turnover: 500, marcap: 10000 }),
    row(2, 0.1, { marcap: 0 }),
  ]);
  assert.deepEqual(
    [n.extended, n.ordered[0].activity, n.ordered[1].activity, n.ordered[1].capRank],
    [1, 5, null, 0],
  );
  assert.equal(n.mean, 0.485);
});
test("legacy surface translation does not change chart tokens or URLs", () => {
  assert.equal(jadeValue("#1e1922ef", "background"), "#083d40ef");
  assert.equal(jadeValue("url(#1e1922)", "background"), "url(#1e1922)");
  assert.equal(jadeValue("#bf85ff", "--series-pink"), "#bf85ff");
  assert.equal(jadeValue("#ff6c83", "color"), "#ff6c83");
  assert.equal(jadeValue("#64aaff", "color"), "#64aaff");
});
test("US maps exclude additional tiles and premarket placeholders; weights are not caps", async () => {
  const { usSample } = await import("../src/neo/breadthModel.ts");
  const rows = [
    row(0, 2, { code: "BRK.B", market_cap: 8e11, marcap: 1, extended_headline: true }),
    row(1, 0, { code: "MSFT", marcap: 4, market_cap: 4e12, extended_headline: false }),
    row(2, 1.4, { code: "SKHY", map_extra: true }),
    row(3, 0, { code: "AMZN", market_cap: null, extended_headline: true }),
  ];
  const m = usSample(rows, false),
    pre = usSample(rows, true);
  assert.equal(m.n, 3);
  assert.equal(m.ordered[0].capRank, 2);
  assert.equal(m.ordered.find((q) => q.code === "AMZN").capRank, 0);
  assert.equal(m.total, null);
  assert.deepEqual([pre.n, pre.flat, pre.up, pre.mean], [2, 1, 1, 1]);
});

test("ad bootstrap runs only once for normal visitors and stays off in preview or operator sessions", async () => {
  const { readFileSync } = await import("node:fs");
  const { runInNewContext } = await import("node:vm");
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].find((m) =>
    m[1].includes("kospimapAdsOff"),
  )[1];
  assert.doesNotMatch(html, /<script[^>]*src="[^"]*adsbygoogle/);
  const run = (url, webdriver = false, preview = false, blocked = false) => {
    const elements = [];
    const values = new Map();
    const env = {
      window: {},
      navigator: { webdriver },
      URLSearchParams,
      location: new URL(url, "https://example.org/"),
      document: { createElement: () => ({}), head: { appendChild: (node) => elements.push(node) } },
      localStorage: {
        getItem(k) {
          if (blocked) throw new Error("no access");
          return values.get(k);
        },
        removeItem: (k) => values.delete(k),
        setItem: (k, v) => values.set(k, v),
      },
      sessionStorage: { getItem: () => (preview ? "1" : null) },
    };
    runInNewContext(script, env);
    return elements.map((e) => e.id);
  };
  assert.deepEqual(run("/desk"), ["adsense-loader"]);
  for (const url of ["/?adpreview=1", "/admin", "/monitor/", "http://localhost", "/global?ads=off"]) {
    assert.deepEqual(run(url), []);
  }
  assert.deepEqual(run("/?ads=off", false, false, true), []);
  assert.deepEqual(run("/?ads=on", true), []);
  assert.deepEqual(run("/desk", false, true), []);
});

test("Composite and Dow use only traded premarket quotes and normalize weights over eligible tickers", async () => {
  const { homeUsSample } = await import("../src/neo/breadthModel.ts");
  const rows = [
    row(0, 2, { code: "AAPL", marcap: 3, extended_headline: true }),
    row(1, -1, { code: "GS", marcap: 1, extended_headline: true }),
    row(2, 0, { code: "INTC", marcap: 8, extended_headline: false }),
    row(3, 0, { code: "MSFT", marcap: 1, extended_headline: true }),
    row(4, 1, { code: "SKHY", marcap: 5, extended_headline: true, map_extra: true }),
  ];
  const sample = homeUsSample(rows);
  assert.equal(sample.pre, true);
  assert.deepEqual([sample.market.n, sample.market.flat, sample.market.up, sample.market.down], [3, 1, 1, 1]);
  assert.equal(sample.upWeight, 60);
  assert.equal(sample.weightedMean, 1);
  assert.equal(sample.market.total, null);
  assert.equal(sample.market.ordered[0].capRank, 0);
  assert.equal(sorted(sample.market.ordered, "weight", false)[0].code, "AAPL");
  assert.equal(rows[0].marcap, 3);
});
test("US sample excludes unknown zeroes, preserves confirmed flat quotes and handles absent weights", async () => {
  const { homeUsSample } = await import("../src/neo/breadthModel.ts");
  const a = { code: "AAPL", name: "Apple", sector: "IT", close: 100, change_pct: 0, marcap: 0 };
  const sample = homeUsSample([a, { ...a, code: "GS", quote_time: 10 }]);
  assert.equal(sample.pre, false);
  assert.equal(sample.market.n, 1);
  assert.equal(sample.market.flat, 1);
  assert.equal(sample.weightedMean, null);
  assert.equal(sample.upWeight, null);
});
