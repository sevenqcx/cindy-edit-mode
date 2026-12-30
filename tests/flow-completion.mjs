import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFlowEngine } from '../src/flow/flowEngine.js';
import { completionTree, completionReceipt } from '../src/flow/completion.js';
import { createDismissStore } from '../src/flow/dismissStore.js';

const manifest = JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json', import.meta.url)));
assert.deepEqual(manifest.agent.hostTools, ['history', 'control']);
assert.deepEqual(manifest.mcpApps.ui.tools.flow_complete_session.visibility, ['app']);
assert.deepEqual(manifest.tools.find(t => t.name === 'flow_complete_session').parameters.required,
  ['sessionId','target','nodeId']);
const ticket = { id: 'job', sessionId: 'job', kind: 'ticket', phase: 'done' };
const snapshot = { sessionId: 'root', lead: { sessionId: 'root', id: 'root' }, workers: [ticket] };
for (const patch of [{ kind: 'lead' }, { kind: 'worker' }, { orcaRole: 'worker' },
  { isCurrentSession: true }, { isCanonicalCompanion: true }, { sessionId: '' }, { sessionId: 'root' },
  { sessionId: 'mac::job' }, { sessionId: 'bad::id::job' }, { archived: true }, { kind: 'subagent' }]) {
  assert.equal(completionTree(snapshot, { ...ticket, ...patch }), null);
}
for (const patch of [...['waiting','queued','running','error','failed','needs_fix','idle','stopped','interrupted'].map(phase => ({ phase })),
  { pendingInteractions: [{}] }, { pendingQuestion: 'ok?' }, { queuedCount: 1 }, { outcome: 'failed' },
  { runtimeState: 'running' }, { ownPhase: 'waiting' }, { reviewStatus: 'rejected' }]) {
  assert.equal(completionTree(snapshot, { ...ticket, ...patch }), null);
  const leaf = { ...ticket, sessionId: 'leaf', ...patch };
  assert.equal(completionTree(snapshot, { ...ticket, children: [{ ...ticket, sessionId: 'mid', children: [leaf] }] }), null);
}
const mcp = (body, isError = false) => ({ isError, content: [{ type: 'text', text: JSON.stringify(body) }] });
const receipt = (sid, mode) => mcp({ ok: true, count: 1, changed: [{ session_id: sid, mode }] });
for (const bad of [receipt('other','handled'), receipt('job','ok'), mcp({ok:true}), { ...receipt('job','archived'), isError: true }]) {
  assert.equal(completionReceipt(bad,'job').mode, undefined);
}

async function fixture(prefix = '', options = {}) {
  const at = new Date().toISOString();
  const sessions = [{id:'root'}, {id:'job',title:'Job',parentSessionId:'root',lastActivityAt:at}];
  const writes = [];
  const state = { sessions, writes, digest: {}, pages: [], ...options, result: receipt(prefix+'job', 'archived') };
  const engine = createFlowEngine({ cindy: { host: { async call(server, name, args) {
    assert.equal(server, 'cindy_helper');
    if (name === 'list_sessions') {
      assert.equal(args.device, prefix ? 'mac' : undefined);
      if (state.indexPage === 'race' ? state.ready : state.indexPage) {
        if (args.cursor) {
          state.pages.push(args.cursor);
          return mcp({sessions:[{id:'hidden',parentSessionId:'job',phase:'waiting'}]});
        }
        return mcp({sessions,hasMore:true,nextCursor:'index-page-2'});
      }
      return mcp(prefix ? {groups:[{deviceId:'mac',local:false,sessions}]} : { sessions });
    }
    if (name === 'get_chat_history') {
      const id = args.session_ids[0];
      if (id === prefix+'job' && args.order === 'asc') {
        const origin = state.human ? {} : {kind:'session',senderSessionId:state.sender || prefix+'root'};
        return mcp({messages:[{id:'open',role:'user',agentMeta:{origin},content:'assigned'}]});
      }
      if (id === prefix+'job' && args.roles.includes('tool_use') && state.historyPage) {
        if (!args.cursor) return mcp({messages:[],hasMore:true,nextCursor:'history-page-2'});
        state.pages.push(args.cursor);
        if (state.historyPage === 'loop') return mcp({messages:[],hasMore:true,nextCursor:args.cursor});
        return mcp({messages:[{id:'hidden-dispatch',role:'tool_use',createdAt:at,
          content:{name:'send_to_session',input:{target_session_id:'hidden',message:'please check'}}}]});
      }
      if (id === prefix+'root' && state.receipts && args.order==='desc') {
        return mcp({messages:state.receipts.map((status,i)=>({id:'r'+i,role:'user',
          createdAt:new Date(Date.parse(at)+i).toISOString(),content:status,
          agentMeta:{origin:{kind:'session',senderSessionId:'job'},dispatchReceipt:{status}}})).reverse()});
      }
      return mcp({messages:[]});
    }
    if (name === 'get_task_digest') return mcp({ok:true,session_id:args.session_id,
      phase: args.session_id === prefix+'hidden' ? 'waiting' : 'finished',
      ...(args.session_id === prefix+'job' ? state.digest : {})});
    if (name === 'complete_sessions') {
      writes.push(args);
      if (state.fail) throw state.fail;
      return state.result;
    }
    throw Error(name);
  } } } });
  const args = {sessionId:prefix+'root',nodeId:'job',target:prefix+'job'};
  const snap = (await engine.handleFlowSnapshot(args)).payload;
  const expectWaiting = options.receipts?.at(-1)==='blocked' || options.indexPage === true;
  assert.equal(snap.workers[0].phase, expectWaiting ? 'waiting' : 'done');
  state.ready = true;
  state.complete = async patch => (await engine.handleFlowCompleteSession({...args,...patch})).payload;
  return state;
}
for (const prefix of ['', 'mac::']) {
  const f = await fixture(prefix);
  for (const target of ['root', 'other', 'wrong::job']) await f.complete({target});
  assert.equal(f.writes.length,0);
  const results = await Promise.all([f.complete(),f.complete()]);
  assert.equal(results.filter(r => r.mode === 'archived').length,1);
  assert.deepEqual(f.writes,[{session_ids:[prefix+'job']}]);
}
for (const code of ['PRECONDITION_FAILED','UNSUPPORTED_CAPABILITY','REMOTE_RESULT_UNKNOWN','PERMISSION_DENIED']) {
  const f = await fixture();
  f.result = mcp({ok:false,errorCode:code}, true);
  assert.deepEqual(await f.complete(),{code});
  assert.equal(f.writes.length,1);
}
{
  const f = await fixture();
  f.fail = Error('offline');
  assert.equal((await f.complete()).mode,undefined);
  assert.equal(f.writes.length,1);
}
for (const digest of [{phase:'running'}, {phase:'queued'}, {phase:'waiting'}, {phase:'failed'}, {phase:'needs_fix'},
  {pending_question:'ok?'}, {pendingInteractions:[{}]}, {queued_count:1}, {error:'failed'}, {session_id:'wrong'}]) {
  const f = await fixture();
  f.digest = digest;
  await f.complete();
  assert.equal(f.writes.length,0);
}
for (const mutate of [
  s => {s[1].orcaRole='worker'}, s => {s[1].status='archived'}, s => {s[1].parentSessionId='other'},
  s => s.push({id:'new',parentSessionId:'job',phase:'running'}),
]) {
  const f = await fixture();
  mutate(f.sessions);
  await f.complete();
  assert.equal(f.writes.length,0);
}
for (const mode of ['archived','handled']) {
  const store = createDismissStore({storage:null});
  store.dismissNode('root', ticket, 100, mode);
  const pruned = {...snapshot,workers:[],wrappedWorkers:[ticket]};
  const view = () => store.applyToSnapshot('root',pruned).snapshot;
  assert.equal(view().wrappedWorkers.length,1);
  assert.equal(view().wrappedWorkers[0].archived,mode==='archived');
  assert.equal(store.restoreNode('root','job'),true);
  for(let i=0;i<3;i++) {
    assert.equal(view().workers.length,1);
    assert.equal(view().workers[0].archived,mode==='archived');
    assert.equal(view().wrappedWorkers.length,0);
  }
}
console.log('3.12 completion PASS: minimal permissions, local/remote identity, fresh subtree, races, errors, pruned restore');

for (const source of ['desktop','review','fork']) {
  const f = await fixture('', {human:true});
  f.sessions[1].source=source;
  await f.complete();
  assert.equal(f.writes.length,0);
}
for (const options of [{sender:'other'},{receipts:['done','blocked']},{indexPage:true},{indexPage:'race'},{historyPage:true},{historyPage:'loop'}]) {
  const f = await fixture('',options);
  await f.complete();
  assert.equal(f.writes.length,0,JSON.stringify(options));
  if(options.indexPage || options.historyPage) assert.ok(f.pages.length>=1);
}
const resolved = await fixture('',{receipts:['blocked','done']});
assert.equal((await resolved.complete()).mode,'archived');
console.log('QA R1: branch provenance, blocked receipt and release, index/history pagination and repeated cursor PASS');
