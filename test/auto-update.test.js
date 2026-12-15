import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoUpdater } from '../auto-update.js';

const currentVersion = 'a'.repeat(40);
const next = 'b'.repeat(40);
const advertised = sha => sha + '\trefs/heads/main\n';
function fixture() {
  const state = {available:true, status:{state:'idle'}};
  const calls = {reads:0, jobs:0, output:advertised(currentVersion)};
  const updater = autoUpdater({
    currentVersion, readState:()=>state,
    busy:status=>['running','queued'].includes(status.state),
    lookup:async()=>{ calls.reads++; return calls.output; },
    enqueue:()=>{
      if (calls.writing) throw Object.assign(new Error('busy'),{status:409});
      state.status={state:'queued'};
      calls.jobs++;
    }
  });
  return {state, calls, updater};
}

test('poll main every 30 seconds without restarting unchanged releases', async t=>{
  t.mock.timers.enable({apis:['setInterval']});
  const {updater,calls}=fixture();
  const stop=updater.start();
  t.mock.timers.tick(29999);
  assert.equal(calls.reads,0);
  t.mock.timers.tick(1);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(updater.info.state,'current');
  assert.equal(calls.jobs,0);
  calls.output=advertised(next);
  t.mock.timers.tick(30000);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls.jobs,1);
  t.mock.timers.tick(30000);
  assert.equal(calls.reads,2);
  stop();
});

test('reject other refs, recover from network errors, defer writes and skip a rolled-back revision', async()=>{
  const {updater,calls,state}=fixture();
  calls.output=next+'\trefs/heads/dev';
  await updater.check();
  assert.equal(updater.info.state,'unreachable');
  calls.output=Promise.reject(new Error('offline'));
  await updater.check();
  calls.output=advertised(next);
  calls.writing=true;
  await updater.check();
  assert.equal(updater.info.state,'deferred');
  calls.writing=false;
  state.status={state:'failed',version:next};
  await updater.check();
  assert.equal(updater.info.state,'paused');
  assert.equal(calls.jobs,0);
  calls.output=advertised('c'.repeat(40));
  await Promise.all([updater.check(),updater.check()]);
  assert.equal(calls.jobs,1);
});

test('manual installation that starts during a lookup takes precedence', async()=>{
  const {updater,calls,state}=fixture();
  calls.output=advertised(next);
  const check=updater.check();
  state.status.state='running';
  await check;
  assert.equal(calls.jobs,0);
});
