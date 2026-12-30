import assert from 'node:assert/strict';
import { createFlowEngine } from '../src/flow/flowEngine.js';

const now = Date.now(), start = now - 7200000;
const at = offset => new Date(start + offset).toISOString();
const compact = { type: 'tool_result_compacted', version: 1, originalBytes: 2000,
  compactedAt: at(600000), diagnostics: { ok: true } };
const title = '字幕核对';
const dispatch = (name = 'send_to_session', input = {title, message:'核对'}, result = compact, key = 'tool-ghost') => [
  { id:key+'u', toolUseId:key, role:'tool_use', createdAt:at(0), content:{name,input} },
  { id:key+'r', toolUseId:key, role:'tool_result', createdAt:at(200), content:result },
];
const job = {id:'real-job', title, createdAt:at(1300), lastActivityAt:at(20000), model:'gpt-5.4'};
const receipt = {id:'report', role:'user', createdAt:at(1200000), content:'已核对',
  agentMeta:{origin:{kind:'session',senderSessionId:job.id,senderSessionTitle:title}, dispatchReceipt:{status:'done'}}};
async function run(messages, rows = [], phase = 'finished', sender = '') {
  const reads = [];
  const engine = createFlowEngine({cindy:{host:{async call(_,tool,a) {
    const id = a.session_id || a.session_ids?.[0];
    reads.push(id);
    if (tool === 'list_sessions') return {structuredContent:{sessions:[{id:'root'}, ...rows]}};
    if (tool === 'get_chat_history' && id===job.id && a.order==='asc' && sender) {
      return {structuredContent:{messages:[{role:'user',agentMeta:{origin:{kind:'session',senderSessionId:sender}}}]}};
    }
    if (tool === 'get_chat_history') return {structuredContent:{messages:id==='root' && a.order==='desc' ? [...messages].reverse() : []}};
    if (tool === 'get_task_digest') return {structuredContent:{session_id:id,phase:id==='root'?'running':phase}};
    throw Error(tool);
  }}}});
  const snap = (await engine.handleFlowSnapshot({sessionId:'root',forceRefresh:true})).payload;
  const all = [...snap.workers, ...snap.wrappedWorkers];
  assert.ok(!reads.includes('tool-ghost'));
  return all;
}
const archived = await run(dispatch(), [{...job,status:'archived'}]);
assert.deepEqual(archived.map(n=>[n.sessionId,n.archived,n.phase,n.wrappedUp]), [[job.id,true,'done',true]]);
const done = await run([...dispatch(),receipt], [job]);
assert.equal(done.length,1);
assert.equal(done[0].sessionId,job.id);
assert.equal(done[0].dispatchCount,1);
assert.equal(done[0].reportCount,1);
assert.equal(done[0].phase,'done');
assert.ok(done[0].modelDisplay);
const byReceipt = await run([...dispatch(),receipt]);
assert.deepEqual(byReceipt.map(n=>[n.sessionId,n.dispatchCount,n.phase]),[[job.id,1,'done']]);
const live = await run(dispatch(), [{...job,parentSessionId:'root'}],'running');
assert.deepEqual(live.map(n=>[n.sessionId,n.phase]),[[job.id,'running']]);
assert.deepEqual(await run(dispatch()),[]);
assert.deepEqual(await run(dispatch(),[job,{...job,id:'other'}]),[]);
assert.deepEqual(await run(dispatch(),[{...job,createdAt:at(600000)},{...job,id:'other',parentSessionId:'elsewhere'}]),[]);
const spec = { role:'校对',label:'proof' };
for (const [name,args] of [['create_worker',spec],['create_workers',{workers:[spec,{role:'资料'}]}]]) {
  const rows = dispatch(name,args);
  assert.deepEqual(await run(rows),[]);
  const workers = await run(rows,[{...job,title:'Worker · 校对 · proof',orcaRole:'worker',status:'archived'}]);
  assert.deepEqual(workers.map(n=>[n.kind,n.sessionId,n.archived,n.phase]),[['worker',job.id,true,'done']]);
}
const fresh = await run(dispatch('send_to_session',{title},{ok:true,wake_kind:'created',target_session_id:'new-job'}),[],'running');
assert.equal(fresh[0].phase,'running');
assert.equal(fresh[0].sessionId,'new-job');
assert.equal((await run(dispatch().slice(0,1)))[0].phase,'running');
console.log('3.12 compacted history PASS: archived, live, receipt, model, ambiguous/absent, Orca single/batch, normal launch');

assert.deepEqual(await run(dispatch(),[job],'running','other'),[]);
assert.deepEqual((await run(dispatch(),[job],'running','root')).map(n=>n.sessionId),[job.id]);

import {workerName,parseWorkerTitle} from '../src/flow/workerName.js';
import {classifyNodeStage} from '../src/flow/humanizer.js';
const labels=['jianying','opendesign','openmotion','rhtv-ai'];
const specs=labels.map(label=>({role:'developer',label}));
const names=labels.map(label=>'开发 · '+label);
const indexed=labels.map((label,i)=>({...job,id:'worker-'+i,parentSessionId:'root',
  title:'Worker · developer · '+label,orcaRole:'worker'}));
for (const rows of [await run(dispatch('create_workers',{workers:specs}).slice(0,1)),
  await run([],indexed,'running'),await run(dispatch('create_workers',{workers:specs}),indexed,'running')]) {
  assert.deepEqual(rows.map(n=>workerName(n)).sort(),names.slice().sort());
  assert(rows.every(n=>n.stage===1));
}
const single=await run(dispatch('create_worker',specs[0]).slice(0,1));
assert.equal(workerName(single[0]),names[0]);
for (const [role,zh,stage] of [['developer','开发',1],['reviewer','验收',2],['独立验收','独立验收',2],
  ['designer','设计',1],['researcher','调研',1],['tester','测试',2],['writer','文案',1]]) {
  const node={kind:'worker', ...parseWorkerTitle('Worker · '+role+' · bridge-121')};
  assert.equal(workerName(node),zh+' · bridge-121');
  assert.equal(workerName(node,'en'),role+' · bridge-121');
  assert.equal(classifyNodeStage(node),stage);
  assert.equal(workerName({...node,label:role}),zh);
}
console.log('Worker names PASS: provisional, compacted, index, distinct labels, stage, zh/en');
