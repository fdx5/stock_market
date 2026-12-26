import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';

const code=readFileSync(new URL('../src/components/autopilotCallout.ts',import.meta.url),'utf8');

function setup(){
  const events=[];
  const gain={setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}};
  class AudioContext{
    constructor(){events.push('audio');}
    currentTime=0;
    createGain(){return {gain,connect(){},disconnect(){events.push('silence');}};}
    createOscillator(){return {frequency:gain,connect(out){return out;},start(){events.push('tone');},stop(){}};}
  }
  const window={AudioContext,get speechSynthesis(){throw Error('browser voice accessed');}};
  const scope={window,module:{exports:{}}};
  vm.runInNewContext(transformSync(code,{loader:'ts',format:'cjs'}).code,scope);
  return {...scope.module.exports,events};
}

test('muted autopilot never creates audio, schedules speech, or touches the system voice',()=>{
 const a=setup();
 for(let i=0;i<10;i++){a.autopilotCallout(true,true);a.autopilotCallout(false,true);}
 assert.deepEqual(a.events,[]);
});
test('only an explicitly audible engagement rings and the remaining tail stops on takeover or unmount',()=>{
 const a=setup();
 a.autopilotCallout(false,false);assert.equal(a.events.length,0);
 a.autopilotCallout(true,false);assert.ok(a.events.includes('tone'));
 a.autopilotCallout(false,false);assert.equal(a.events.at(-1),'silence');
 a.autopilotCallout(true,false);a.stopAutopilotChime();
 assert.equal(a.events.at(-1),'silence');
});
