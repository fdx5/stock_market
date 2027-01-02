import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCash,cashValue,readBook,ZERO,book,decode,decimal,evaluate,merge,money,totals,sample,percentOf,decimalText} from '../src/invest/model.ts';
const kr={name:'국내',avg:"10000",qty:"3",market:"KR",code:"005930",etf:false};
const us={name:'미국 ETF',avg:"150.25",qty:"0.125",market:"US",code:"VOO",etf:true};
const q={price:11000,previous:12000,at:1};
test('KR and US gain, FX, day move and weighted cost',()=>{
 const a=evaluate(kr,q),b=evaluate(us,{...q,price:140.25,previous:145});
 assert.equal(a.quote.pct,10);
 assert.equal(money(a.quote.day),'−3,000원');
 assert.equal(money(b.quote.gain,'US'),'−$1.25');
 const all=totals([a,b],1400);
 assert.equal(money(all.gain),'1,250원');
 assert.equal(money(all.cost),'56,294원');
 assert.equal(money(all.value),'57,544원');
 assert.equal(all.pct,1250/56293.75*100);
 assert.equal(money(all.profits),'3,000원');
 assert.equal(money(all.losses),'−1,750원');
 assert.equal(totals([a,b],null).missing,1);
 assert.equal(totals([evaluate(kr,undefined)],null).pct,null);
});
test('exact decimals including half-cent and fractional shares',()=>{
 assert.equal(decimal("1,250.0030"),"1250.003");
 assert.equal(money(evaluate({...us,avg:"0.1",qty:"0.05"},q).cost,"US"),"$0.01");
 for(const n of ['0','1,00','-5','1e8','0.000000001','Infinity','1.1.1']) assert.throws(()=>decimal(n));
});
test('portable JSON excludes unrelated properties, explicit merge and overwrite',()=>{
 const incoming=decode(JSON.stringify({...book([{...kr,qty:"5",owner:"wrong"},us]),device:"other"}));
 assert.equal(incoming[0].owner,undefined);
 assert.equal(merge([kr],incoming,false)[0].qty,"3");
 assert.equal(merge([kr],incoming,true)[0].qty,"5");
 for(const invalid of [book([kr,kr]),book([{...kr,qty:"0"}]),book([{...kr,code:"bad"}]),book(Array(101).fill(us)),{version:20}])
   assert.throws(()=>decode(JSON.stringify(invalid)));
});
test('30s bars preserve bucket open, reject older prints and leave gaps',()=>{
 let bars=sample([],q,60);
 bars=sample(bars,{...q,price:11010,at:2},70);
 bars=sample(bars,{...q,price:11020,at:3},90);
 assert.equal(bars.length,2);assert.equal(bars[0].open,11000);
 assert.equal(bars[1].open,11010);
 assert.equal(sample(bars,q,105),bars);
 assert.equal(sample(bars,{...q,at:20},600).length,1);
});

test('percentage midpoint rounding, small losses and large fractional balances',()=>{
 assert.equal(percentOf(1n,20000n),"+0.01%");
 assert.equal(percentOf(-1n,20000n),"−0.01%");
 assert.equal(percentOf(-1n,20001n),"−<0.01%");
 assert.equal(percentOf(0n,0n),"—");
 assert.equal(percentOf(0n,123n),"0.00%");
 assert.equal(decimalText("123456789123.12345678"),"123,456,789,123.12345678");
});

test('cash backup, legacy portfolios, precision and invalid balances',()=>{
 const cash=parseCash({krw:"1,200,000",usd:"107.50"});
 assert.deepEqual(cash,{krw:"1200000",usd:"107.5"});
 assert.deepEqual(readBook(JSON.stringify(book([],cash))),{items:[],cash});
 assert.deepEqual(readBook(JSON.stringify(book([kr]))).cash,ZERO);
 for(const krw of ["-1","1,0","1.2","1e9","NaN",null])assert.throws(()=>parseCash({krw,usd:"0"}));
 assert.throws(()=>readBook(JSON.stringify({...book([],cash),cash:{krw:"0",usd:"0.001"}})));
});
test('cash affects only total assets with full precision, missing FX preserves KRW',()=>{
 const cash={krw:"50000",usd:"10.25"};
 const assets=totals([evaluate(kr,q)],null);
 assert.equal(money(assets.value+cashValue(cash,1320.25).value),"96,533원");
 assert.equal(assets.pctText,"+10.00%");
 assert.equal(money(assets.gain),"3,000원");
 assert.equal(cashValue(cash,null).missing,true);
 assert.equal(money(cashValue(cash,null).value),"50,000원");
 assert.equal(money(cashValue({krw:"0",usd:"0.01"},1350).value),"14원");
});
