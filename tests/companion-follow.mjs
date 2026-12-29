import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {createFlowEngine} from '../src/flow/flowEngine.js';

// Drive the built resident bridge. No host history, file-opener handoff, or KV reads allowed.
const listeners = [], results = [];
let rpc = 0;
vm.runInNewContext(fs.readFileSync(new URL('../plugin/main.js', import.meta.url), 'utf8'), {
  cindy: {
    onHostMessage(fn) { listeners.push(fn); },
    send(m) { results.push(m); return Promise.resolve(); },
    ui: { updateContribution: async () => ({ok:true}) },
    host: { call() { rpc++; throw Error('Unexpected history call'); } },
  },
  setTimeout, clearTimeout, TextEncoder, console,
  fetch: () => { rpc++; throw Error('Unexpected KV read'); },
});
async function send(msg) {
  for (const fn of listeners) await fn(msg);
}
const local = sessionId => ({id:'titlebar-editor',sessionId});
const consumers = (...ids) => send({type:'ui-consumers',consumers:[
  ...ids.map(local), {...local('phone'),deviceId:'other'}, {id:'other',sessionId:'unrelated'},
]});
async function current() {
  await send({type:'tool-call',callId:'test',tool:'studio_read',args:{op:'pollOpenFile',payload:{foregroundOnly:true}}});
  return results.pop().result.structuredContent.foregroundSession;
}
await consumers('A');
await send({type:'event',name:'did-session-switched',data:{sessionId:'A',workdir:'/workspace/A'}});
const a = await current();
await consumers('B');
const b = await current();
assert.equal(b.sessionId,'B');
assert.equal(b.workingDir,'');
assert.equal(b.seq,a.seq+1);
await consumers('B','B');
assert.equal((await current()).seq,b.seq);
await consumers('A','B');
await send({type:'event',name:'did-session-switched',data:{companionSessionId:'B'}});
const split = await current();
await consumers('B','A');
assert.equal((await current()).seq,split.seq);
await consumers('A','B','C');
const c = await current();
assert.equal(c.sessionId,'C');
assert.equal(c.seq,split.seq+1);
await consumers('C','B','A');
await send({type:'event',name:'did-session-updated',data:{taskId:'A',workdir:'/wrong'}});
assert.equal((await current()).sessionId,'C');
await send({type:'event',name:'did-session-updated',data:{taskId:'C',workingDir:'/C'}});
assert.equal((await current()).workingDir,'/C');
await send({type:'event',name:'did-session-switched',data:{taskId:'B'}});
assert.equal((await current()).sessionId,'B');
await send({type:'tool-call',callId:'old',tool:'flow_snapshot',args:{sessionId:'C',knownForegroundSeq:c.seq}});
assert.equal(results.pop().result.structuredContent.foregroundSession.sessionId,'B');
assert.equal(rpc,0);

// A companion remains the root even with inbound coordination and no assigned directory.
const root = '1'.repeat(24), sender = '2'.repeat(24);
const workers = ['3'.repeat(24),'4'.repeat(24),'5'.repeat(24)];
const engine = createFlowEngine({cindy:{host:{async call(_,tool,args) {
  if (tool === 'list_sessions') return {structuredContent:{sessions:[
    {id:root,title:'伙伴 B',task_kind:'companion'},
    ...workers.map((id,i)=>({id,title:'成员'+i,orcaRole:i<2?'worker':'',parentSessionId:root,workingDir:'/project/'+i})),
  ]}};
  if (tool==='get_chat_history') return {structuredContent:{messages:args.session_ids[0]===root?
    [{id:'m',role:'user',agentMeta:{origin:{kind:'session',senderSessionId:sender}},content:'协同核对'}]:[]}};
  return {structuredContent:{phase:'running'}};
}}}});
engine.handleHostEvent({name:'did-session-switched',data:{companionSessionId:root}});
const snap = (await engine.handleFlowSnapshot({})).payload;
assert.equal(snap.lead.sessionId,root);
assert.equal(snap.upstreamSession,undefined);
assert.deepEqual(snap.workers.map(w=>w.sessionId).sort(),workers);
const roots = (await engine.handleFlowSessions({sessionId:root})).payload;
assert.equal(roots.activeRootSessionId,root);
assert.equal(roots.sessions[0].activeChildCount,3);
console.log('COMPANION FOLLOW PASSED: single window, split view, foreground-only reads and companion root');
