import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createFlowEngine} from '../src/flow/flowEngine.js';
const manifest = JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json',import.meta.url)));
assert.equal(manifest.version,'3.17.1');
assert.deepEqual(manifest.agent,{tasks:true,targets:true,observe:true,companions:true,hostTools:['history','control']});
assert.deepEqual(manifest.mcpApps.ui.tools.flow_open_session.visibility,['app']);
assert.ok(manifest.tools.some(t=>t.name==='flow_open_session'));
const opened=[], queries=[];
let status='active', error='', receipt={opened:true};
const cindy={
  sessionStates: async ({sessionIds}) => {
    queries.push(...sessionIds);
    return {ok:true,sessions:sessionIds.map(sessionId=>({sessionId,status}))};
  },
  observe:{async openSession(input){
    opened.push(input);
    if(error) throw Object.assign(Error('Navigation failed'),{code:error});
    return receipt;
  }},
};
const engine=createFlowEngine({cindy,localDeviceId:'mac'});
const go=async data=>(await engine.handleFlowOpenSession(data)).payload;
const ticket={sessionId:'ticket-a',kind:'ticket'};
let r=await go(ticket);
assert.equal(r.opened,true);
assert.equal(r.method,'observe.openSession');
assert.deepEqual(opened.pop(),{sessionId:'ticket-a'});
for(const deviceId of ['local','mac','']) {
  await go({...ticket,deviceId});
  assert.deepEqual(opened.pop(),{sessionId:'ticket-a'});
}
await go({sessionId:'mac::ticket-a'});
assert.deepEqual(opened.pop(),{sessionId:'ticket-a'});
error='TARGET_UNAVAILABLE';
for (const state of ['archived','deleted','active','out_of_scope']) {
  status=state;
  r=await go({...ticket,archived:state==='active'});
  assert.equal(r.opened,false);
  assert.equal(r.fallback,'feed');
  assert.equal(r.reason,['archived','deleted'].includes(state)?state:'unavailable');
}
assert.equal(opened.length,4);
error='';
status='archived';
assert.equal((await go(ticket)).opened,true,'Archived visible tasks must still be tried');
const worker={sessionId:'worker-a',kind:'worker',leadSessionId:'lead-a'};
engine.updateForegroundSession('lead-a');
opened.length=queries.length=0;
r=await go(worker);
assert.equal(r.reason,'orca_worker_same_lead');
assert.equal(r.fallback,'feed');
assert.deepEqual(opened,[]);
assert.deepEqual(queries,[]);
engine.updateForegroundSession('other');
r=await go(worker);
assert.equal(r.redirectedToLead,true);
assert.equal(r.opened,true);
assert.deepEqual(opened.pop(),{sessionId:'lead-a'});
error='REMOTE_UNAVAILABLE';
r=await go({sessionId:'other-mac::abc'});
assert.deepEqual(opened.pop(),{sessionId:'abc',deviceId:'other-mac'});
assert.equal(queries.length,0);
assert.equal(r.reason,'remote_unavailable');
assert.equal(r.fallback,'feed');
for (error of ['PERMISSION_DENIED','UNSUPPORTED_CAPABILITY']) {
  r=await go(worker);
  assert.equal(r.fallback,'openLink');
  assert.equal(r.sessionUrl,'cindy://session/lead-a');
}
error='';
receipt={opened:false,errorCode:'TARGET_UNAVAILABLE'};
status='active';
assert.equal((await go(ticket)).reason,'unavailable');
receipt={};
assert.equal((await go(ticket)).opened,false);
assert.equal((await engine.handleFlowOpenSession({sessionId:'bad/path'})).ok,false);
delete cindy.observe;
r=await go({sessionId:'abc',deviceId:'other-mac'});
assert.equal(r.reason,'fallback_openlink');
assert.equal(r.sessionUrl,'cindy://session/abc?device=other-mac');
const hostCalls=[];
const indexed=createFlowEngine({cindy:{host:{async call(_,tool,args){
  hostCalls.push([tool,args.cursor]);
  if(tool==='list_sessions')return {structuredContent:{sessions:[
    {id:'lead',orcaRole:'lead'},
    {id:'member',task_kind:'orca_worker',parentSessionId:'lead'},
    {id:'old',status:'archived'},
  ]}};
  if(tool==='get_chat_history')return {structuredContent:{messages:[{role:'assistant',id:args.cursor||'head',content:'Record'}], nextCursor:args.cursor?'':'older'}};
  return {structuredContent:{}};
}},observe:{async openSession(){throw Error('TARGET_UNAVAILABLE')}}}});
indexed.updateForegroundSession('lead');
const indexedSnap = await indexed.handleFlowSnapshot({sessionId:'lead'});
assert.equal(indexedSnap.payload.workers.find(w=>w.sessionId==='member').kind,'worker');
assert.equal((await indexed.handleFlowOpenSession({sessionId:'member'})).payload.reason,'orca_worker_same_lead');
assert.equal((await indexed.handleFlowOpenSession({sessionId:'old'})).payload.reason,'archived');
hostCalls.length=0;
const feed=async args=>(await indexed.handleFlowNodeFeed({sessionId:'old',...args})).payload;
const first=await feed({});
assert.equal(first.nextCursor,'older');
assert.equal((await feed({cursor:first.nextCursor})).items[0].id,'older');
assert.equal((await feed({knownFeedRevision:first.feedRevision})).changed,false);
assert.deepEqual(hostCalls,[['get_chat_history',undefined],['get_chat_history','older']]);
let online=true;
const remote = createFlowEngine({cindy:{host:{async call(_,tool) {
  if (tool==='list_history_devices') return {structuredContent:{devices:[{deviceId:'self',local:true}]}};
  if (!online) throw Error('REMOTE_UNAVAILABLE');
  return {structuredContent:{messages:[{id:'cached',role:'assistant',content:'local copy'}]}};
}},observe:{async openSession(input) { opened.push(input);return {opened:true}; }}}});
await remote.handleFlowOpenSession({sessionId:'self::self-task'});
assert.deepEqual(opened.pop(),{sessionId:'self-task'});
await remote.handleFlowNodeFeed({sessionId:'remote::task'});
online=false;
const offline = await remote.handleFlowNodeFeed({sessionId:'remote::task',force:true});
assert.equal(offline.payload.offline,true);
assert.equal(offline.payload.items[0].text,'local copy');
console.log('3.10.1 NAVIGATION PASSED: native receipts, workers, local/remote, archived/deleted, unsupported, older pages');
