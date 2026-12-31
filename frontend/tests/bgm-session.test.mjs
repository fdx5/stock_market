import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const ids = ['syGyHZYsob0','TZgFg0Ok7W0','i4H4rSk30IE','uX6jCay0c6I','2moWP_PSooE','bcmTHIqefMk','zXGb3k-A1Vo','-lbbHQbZNKg','pF2tXC1pXNo','DUWRbl3eVi0','6WQjgHuUDWU','vP4jqXzphvc','uYjUI_zeeJk','TrNDRrDXQdo','8PqN8kexaT0','TMXlHacZSh0','7dn32JVyB6s','DzYp5uqixz0','DHNZeIy4kjs','twTHMnVM9L4','LhMyAYil3N8'];
const source = name => ts.transpileModule(readFileSync(new URL(`../src/${name}.ts`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText.replaceAll('import.meta.env.DEV', 'false');
function memoryStorage() {
  const data = new Map();
  return { data, getItem: key => data.get(key) ?? null, setItem: (key, value) => data.set(key, value) };
}
function load(name, globals = {}, require = () => { throw new Error('unexpected dependency'); }) {
  const context = vm.createContext({ exports: {}, console, ...globals, require });
  vm.runInContext(source(name), context);
  return context.exports;
}
const playlist = load('bgmPlaylist');
function lap(session) {
  const result = [];
  for (let i = 0; i < session.total; i++) { result.push(session.track.id); session.advance(1); }
  return result;
}

test('catalogue contains exactly the supplied uploads, including both Lost Within URLs', () => {
  assert.deepEqual(Array.from(playlist.BGM_TRACKS, track => track.id), ids);
});
test('every lap plays each song once, and the next lap is shuffled without repeating the last song first', () => {
  let n = 0;
  const session = playlist.createBgmSession(memoryStorage(), () => (n = (n + .37) % 1));
  let previous = lap(session);
  for (let i = 0; i < 5; i++) {
    const next = lap(session);
    assert.deepEqual([...next].sort(), [...ids].sort());
    assert.notDeepEqual(next, previous);
    assert.notEqual(next[0], previous.at(-1));
    previous = next;
  }
});
test('a new visit always opens with DARK SIGNAL; a reload in the same tab never repeats the last song first', () => {
  for (let i = 0; i < 200; i++) assert.equal(playlist.createBgmSession(memoryStorage()).track.id, 'bcmTHIqefMk');
  const fresh = playlist.createBgmSession(memoryStorage(), () => .35);
  assert.deepEqual(lap(fresh).slice(1).sort(), ids.filter(id => id !== 'bcmTHIqefMk').sort());
  const openers = new Set();
  for (let i = 0; i < 2000; i++) {
    const storage = memoryStorage(); storage.setItem(playlist.BGM_SESSION_KEY, 'bcmTHIqefMk');
    openers.add(playlist.createBgmSession(storage).track.id);
  }
  assert.equal(openers.size, ids.length - 1);
  const storage = memoryStorage();
  let last = null;
  for (let i = 0; i < 300; i++) {
    const session = playlist.createBgmSession(storage);
    assert.notEqual(session.track.id, last);
    session.advance(i % 7);
    last = session.track.id;
  }
});
test('previous goes back to the song heard before; resuming a song drops no other from the lap', () => {
  const session = playlist.createBgmSession(memoryStorage());
  const first = session.track.id; session.advance(1); session.advance(-1);
  assert.equal(session.track.id, first);
  const other = ids.find(id => id !== first);
  session.seek(other);
  assert.equal(session.track.id, other);
  assert.deepEqual(lap(session).sort(), [...ids].sort());
});
test('malformed or old storage cannot restore retired music', () => {
  for (const corrupt of ['broken', '{"order":["retired-video"]}', 'retired-video']) {
    const storage = memoryStorage(); storage.setItem(playlist.BGM_SESSION_KEY, corrupt);
    assert.deepEqual(lap(playlist.createBgmSession(storage)).sort(), [...ids].sort());
  }
});
test('unavailable browser storage still plays every song in memory', () => {
  const session = playlist.createBgmSession({getItem() { throw new Error('blocked'); }, setItem() { throw new Error('quota'); }});
  assert.deepEqual(lap(session).sort(), [...ids].sort());
});

const envelope = load('bgmEnvelope');
test('every approved track has a complete dynamic 14-band audio envelope', () => {
  // DARK SIGNAL shipped without a measured envelope and uses the decorative fallback.
  for (const id of ids.filter(id => id !== 'bcmTHIqefMk')) {
    const doc = JSON.parse(readFileSync(new URL(`../public/bgm/${id}.json`, import.meta.url), 'utf8'));
    assert.ok(envelope.validEnvelope(doc), id);
    assert.equal(doc.bands, 14);
    assert.ok(doc.duration > 100, id);
    for (let i = 0; i < doc.bands; i++) {
      const values = new Set();
      for (let offset = i; offset < doc.data.length; offset += doc.bands) values.add(doc.data[offset]);
      assert.ok(values.size > 5, `${id} band ${i} should vary with the audio`);
    }
  }
});
test('compact resampling includes the highest source band and clamps time safely', () => {
  const doc = { fps: 20, bands: 14, duration: .05, data: '0000000000000z' };
  assert.ok(envelope.envelopeLevel(doc, 0, 11, 12) > .8);
  assert.equal(envelope.envelopeLevel(doc, -10, 0, 14), 0);
  assert.equal(envelope.envelopeLevel(doc, 100, 13, 14), 1);
  assert.equal(envelope.envelopeLevel(doc, NaN, 13, 14), 0);
  assert.equal(envelope.validEnvelope({...doc, data:'?'}), false);
});
test('concurrent controls share one envelope fetch', async () => {
  let calls = 0;
  const doc = { fps: 20, bands: 1, duration: .05, data: 'z' };
  const api = load('bgmEnvelope', { fetch: async () => { calls++; return {ok:true,json:async()=>doc}; }});
  const results = await Promise.all([api.loadBgmEnvelope(ids[0]), api.loadBgmEnvelope(ids[0])]);
  assert.equal(calls, 1); assert.equal(results[0], results[1]);
});

test('entrance bars read measured frames and release timers/styles when paused', async () => {
  let cleanup, tick, seconds = 0, cleared = false;
  const classes = new Set(), bars = Array.from({length:14},()=>({style:{}}));
  const containerRef = {current:{children:bars,classList:{add:name=>classes.add(name),remove:name=>classes.delete(name)}}};
  const doc = {fps:20,bands:14,duration:.1,data:'0'.repeat(14)+'z'.repeat(14)};
  const hook = load('useBgmEqualizer', {window:{setInterval:fn=>{tick=fn;return 1;},clearInterval:()=>{cleared=true;}}}, name =>
    name==='react' ? {useEffect:effect=>{cleanup=effect();}} : {...envelope,loadBgmEnvelope:async()=>doc});
  hook.useBgmEqualizer(containerRef, ids[0], true, ()=>seconds);
  for(let i=0;i<5;i++) await Promise.resolve();
  assert.equal(bars[0].style.transform,'scaleY(0.080)');
  seconds=.075;tick();assert.equal(bars[13].style.transform,'scaleY(1.000)');
  assert.ok(classes.has('is-live'));cleanup();
  assert.ok(cleared);assert.equal(classes.size,0);assert.equal(bars[0].style.transform,'');
});

test('music credits list every approved source with intact Korean text', () => {
  const page=readFileSync(new URL('../public/bgm/credits.html', import.meta.url),'utf8');
  assert.ok(page.includes('음악 출처 및 크레딧'));
  assert.ok(!page.includes('??'));
  for(const id of ids) assert.ok(page.includes(`watch?v=${id}`),id);
});

async function playerRuntime(storage = memoryStorage(), enabled = true, random = () => .35) {
  const pointers = new Set();
  class Element {
    constructor(selector) { this.selector = selector; }
    closest(selector) { return this.selector === selector ? this : null; }
  }
  const timers = new Map(), events = new Map(), frames = [], calls = [];
  let nextTimer = 0, options, player, actual = -1;
  const session = playlist.createBgmSession(storage, random);
  const element = () => ({ style: {}, setAttribute() {}, appendChild(child) { if (child.src) frames.push(child); } });
  class Player {
    constructor(_frame, opts) { options = opts; player = this; }
    setVolume() {}
    playVideo() { calls.push(['play']); }
    pauseVideo() { calls.push(['pause']); actual = 2; }
    loadVideoById(id) { calls.push(['load', id]); actual = 3; }
    getCurrentTime() { return 42; }
    getPlayerState() { return actual; }
  }
  const window = {
    location:{origin:'https://local.test'}, matchMedia:()=>({matches:false}),
    localStorage:{getItem:() => enabled ? null : 'off', setItem() {}},
    setTimeout: fn => { timers.set(++nextTimer, fn); return nextTimer; }, clearTimeout:id=>timers.delete(id),
    setInterval: fn => { timers.set(++nextTimer, fn); return nextTimer; }, clearInterval:id=>timers.delete(id),
    addEventListener(name, fn) { if (name === 'pointerdown') pointers.add(fn); },
    removeEventListener(name, fn) { if (name === 'pointerdown') pointers.delete(fn); },
  };
  const document = { createElement:element, body:element(), visibilityState:'visible', addEventListener:(name,fn)=>events.set(name,fn) };
  const dependencies = {
    react:{useSyncExternalStore:(_subscribe,snapshot)=>snapshot(),useEffect:effect=>effect(),useRef:()=>({current:null})},
    '../youtubePlayer':{loadApi:async()=>({Player})},
    '../bgmPlaylist':{...playlist,bgmSession:session},
  };
  const store = load('desk2/deskBgmStore', {window,document,URLSearchParams,Element}, name => dependencies[name]);
  const entrance = load('useYouTubeBgm', {}, name => name === 'react' ? dependencies.react : store);
  const flush = async () => { for(let i=0;i<5;i++) await Promise.resolve(); };
  const emit = data => {actual=data;options.events.onStateChange({data,target:player});};
  return {store,entrance,storage,session,frames,calls,timers,events,document,flush,emit,
    touchMode() { window.matchMedia = () => ({matches:true}); },
    touch(selector) {
      const event = { type:'pointerdown', pointerType:'touch', isTrusted:true, target:new Element(selector) };
      for (const fn of [...pointers]) fn(event);
    },
    ready:()=>options.events.onReady({target:player}), error:()=>options.events.onError()};
}
test('a drop gesture leaves audio startup for the next touch outside the chamber', async () => {
  for (const enabled of [true, false]) {
    const r = await playerRuntime(memoryStorage(), enabled);
    r.touchMode();
    r.store.attachDeskBgm();
    r.touch('.ob-stage');
    r.touch('.ob-stage');
    await r.flush();
    assert.equal(r.frames.length, 0);
    r.touch('.d2-bgm');
    await r.flush();
    assert.equal(r.frames.length, 1);
    assert.equal(r.store.getDeskBgmState().on, enabled);
  }
});
test('entrance and desk use one iframe; warm-up is silent and pause/off never redraw the order', async () => {
  const r = await playerRuntime(memoryStorage(), false);
  const initial = r.store.getDeskBgmState().track.id;
  r.store.warmDeskBgm(); r.entrance.useYouTubeBgm().warm(); await r.flush();
  assert.equal(r.frames.length, 1); assert.ok(r.frames[0].src.includes(initial));
  r.ready(); assert.equal(r.calls.length, 0);
  r.entrance.useYouTubeBgm().toggle(); r.emit(1);
  assert.equal(r.store.getDeskBgmState().on, true);
  r.store.toggleDeskBgmPlay(); assert.equal(r.store.getDeskBgmState().playing, false);
  r.entrance.useYouTubeBgm().toggle(); r.emit(1);
  assert.equal(r.store.getDeskBgmState().playing, true);
  r.store.setDeskBgmOn(false); r.emit(1);
  assert.equal(r.store.getDeskBgmState().playing, false);
  assert.equal(r.store.getDeskBgmState().track.id, initial);
  assert.equal(r.calls.filter(([name])=>name==='load').length, 0);
});
test('natural endings follow the session order through the lap', async () => {
  const r = await playerRuntime();
  const order = lap(playlist.createBgmSession(memoryStorage(), () => .35));
  r.store.warmDeskBgm(); await r.flush(); r.ready(); r.emit(1);
  for (let i=1;i<ids.length;i++) {
    r.emit(0);
    assert.equal(r.store.getDeskBgmState().track.id, order[i]);
    r.emit(1);
  }
  r.emit(0);
  assert.notEqual(r.store.getDeskBgmState().track.id, order.at(-1));
  assert.equal(r.store.getDeskBgmState().position, 1);
  assert.equal(r.frames.length, 1);
});
test('unavailable tracks are skipped in order; a full lap of failures stops without looping forever', async () => {
  const r = await playerRuntime();
  const order = lap(playlist.createBgmSession(memoryStorage(), () => .35));
  r.store.warmDeskBgm(); await r.flush(); r.ready();
  for(let i=0;i<ids.length;i++) {
    assert.equal(r.store.getDeskBgmState().track.id, order[i]); r.error();
  }
  assert.equal(r.store.getDeskBgmState().failed, true);
  assert.equal(r.store.getDeskBgmState().on, false);
  assert.equal(r.calls.filter(([name])=>name==='load').length, ids.length);
});

test('leaving during API warm-up and stale end events cannot start music or advance the session', async () => {
  const r=await playerRuntime();const initial=r.store.getDeskBgmState().track.id;
  r.store.warmDeskBgm();r.store.setDeskBgmOn(false);await r.flush();r.ready();r.emit(0);
  assert.equal(r.calls.length,0);assert.equal(r.store.getDeskBgmState().track.id,initial);
});
test('background return resumes the same track; a deliberate pause remains paused', async () => {
  const r=await playerRuntime();r.store.attachDeskBgm();
  r.store.warmDeskBgm();await r.flush();r.ready();r.emit(1);
  const initial=r.store.getDeskBgmState().track.id;
  r.document.visibilityState='hidden';r.events.get('visibilitychange')();r.emit(2);
  r.document.visibilityState='visible';r.events.get('visibilitychange')();
  assert.equal(r.calls.at(-1)[0],'play');assert.equal(r.store.getDeskBgmState().track.id,initial);
  r.store.toggleDeskBgmPlay();const count=r.calls.length;
  r.document.visibilityState='hidden';r.events.get('visibilitychange')();
  r.document.visibilityState='visible';r.events.get('visibilitychange')();
  assert.equal(r.calls.length,count);
});

test('drone playback uses the session shuffle', async () => {
  const r = await playerRuntime();
  const order = lap(playlist.createBgmSession(memoryStorage(), () => .35));
  r.store.warmDeskBgm(); r.store.startDroneBgm(); await r.flush(); r.ready(); r.emit(1);
  assert.equal(r.store.getDeskBgmState().track.id, order[0]);
  r.emit(0);
  assert.equal(r.store.getDeskBgmState().track.id, order[1]);
  assert.deepEqual(r.calls.at(-1), ['load', order[1]]);
  r.emit(1);
  r.store.startDroneBgm();
  assert.equal(r.store.getDeskBgmState().track.id, order[1], 'music already playing is not interrupted');
});
test('skipping the opening from the drone advances to the shuffled second track', async () => {
  const r = await playerRuntime();
  const order = lap(playlist.createBgmSession(memoryStorage(), () => .35));
  r.store.warmDeskBgm(); r.store.startDroneBgm(); await r.flush(); r.ready(); r.emit(1);
  r.store.next();
  assert.equal(r.store.getDeskBgmState().track.id, order[1]);
});
test('boarding the Sky Rail switches to Best Trance, or queues it while the music is off', async () => {
  const r = await playerRuntime();
  r.store.warmDeskBgm(); r.store.startDroneBgm(); await r.flush(); r.ready(); r.emit(1);
  assert.notEqual(r.store.getDeskBgmState().track.id, playlist.SKY_RAIL_BGM_ID);
  r.store.playBgmTrack(playlist.SKY_RAIL_BGM_ID);
  assert.equal(r.store.getDeskBgmState().track.id, playlist.SKY_RAIL_BGM_ID);
  assert.deepEqual(r.calls.at(-1), ['load', playlist.SKY_RAIL_BGM_ID]);
  r.emit(1);
  const loads = r.calls.filter(c => c[0] === 'load').length;
  r.store.playBgmTrack(playlist.SKY_RAIL_BGM_ID);
  assert.equal(r.calls.filter(c => c[0] === 'load').length, loads, 'the opener already playing is not restarted');
  const off = await playerRuntime(memoryStorage(), false);
  off.store.playBgmTrack(playlist.SKY_RAIL_BGM_ID);
  assert.equal(off.store.getDeskBgmState().track.id, playlist.SKY_RAIL_BGM_ID);
  assert.equal(off.store.getDeskBgmState().on, false, 'music the reader turned off stays off');
  assert.equal(off.calls.length, 0);
});
