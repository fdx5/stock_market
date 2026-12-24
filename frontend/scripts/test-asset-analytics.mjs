import fs from 'node:fs';
import assert from 'node:assert/strict';
import ts from 'typescript';

function moduleSource(file, require) {
  const source=ts.transpileModule(fs.readFileSync(new URL(file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2020,esModuleInterop:true}}).outputText;
  const module={exports:{}};new Function('module','exports','require',source)(module,module.exports,require);return module.exports;
}
const assets=moduleSource('../src/marketAssets.ts',()=>({}));
const load=file=>moduleSource(file,name=>name.endsWith('.json')?JSON.parse(fs.readFileSync(new URL(name,new URL(file,import.meta.url)),'utf8')):name.endsWith('markets/catalog')?catalog:name.endsWith('guides/catalog')?guides:({}));
const catalog=load('../src/markets/catalog.ts'),guides=load('../src/guides/catalog.ts');
const navigation=load('../src/neo/navigation.ts'),publicLinks=load('../src/growth/publicLinks.ts');
const {pageLabel,routeTemplate}=moduleSource('../src/useActivityTracking.ts',name=>name==='./marketAssets'?assets:name==='./neo/navigation'?navigation:name==='./growth/publicLinks'?publicLinks:name==='./markets/catalog'?catalog:name==='./guides/catalog'?guides:{});
const labels=[];
for(const asset of assets.MARKET_ASSETS){
  const path=`/prices/${asset.key}`;
  assert.equal(routeTemplate(`${path}/?source=test`),path);
  assert.equal(pageLabel(`${path}/?source=test`),`${asset.ko} 시세 상세`);
  labels.push(pageLabel(path));
}
assert.equal(new Set(labels).size,7);
assert.equal(routeTemplate('/stock/005930'),'/stock/{code}');
for(const code of ['AAPL','0046Y0','BRK-B'])assert.equal(routeTemplate(`/stock/${code}`),'/stock/{code}');
assert.equal(routeTemplate('/stock/AAPL/report'),'/stock/{code}/report');
assert.equal(pageLabel('/stock/{code}'),'종목 상세');
assert.equal(pageLabel('/unregistered-page'),'기타 · /unregistered-page');
assert.equal(pageLabel('/wave-zone/rail/'),'스카이 레일');
assert.equal(routeTemplate('/movers/us/2026-12-17/0640'),'/movers/us/{edition}');
// Every page App.tsx opens by a fixed path, and every menu page, has a name in the statistics.
const app=fs.readFileSync(new URL('../src/App.tsx',import.meta.url),'utf8');
const pages=[...app.matchAll(/path === "([^"]+)"/g)].map(match=>match[1]).concat(navigation.NEO_GROUPS.flatMap(group=>group.links.map(link=>link[0])));
// Menu links to other sites (https://...) are never pages of ours.
const unnamed=[...new Set(pages)].filter(path=>path.startsWith("/")&&pageLabel(path).startsWith('기타'));
assert.deepEqual(unnamed,[],'pages without a name in admin statistics: add them to the menu or to pageLabel');
console.log('Seven asset page labels remain distinct in admin ranking and route grouping.');
