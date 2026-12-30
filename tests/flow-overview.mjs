import assert from 'node:assert/strict';
import { createFlowEngine } from '../src/flow/flowEngine.js';
import { overviewLayout, queueRows, dispatchSource } from '../src/flow/overview.js';
import { readFileSync } from 'node:fs';

const manifest=JSON.parse(readFileSync(new URL('../plugin/ghost.json',import.meta.url)));
assert.deepEqual(manifest.mcpApps.ui.tools.flow_overview.visibility,['app']);
assert.deepEqual(overviewLayout([],[]),{groups:[],links:[]});
assert.equal(dispatchSource({agentMeta:{origin:{kind:'session',senderSessionId:'x',dispatchReceipt:{}}}}),'');
const message=id=>({role:'user',id:'m-'+id,agentMeta:{origin:{kind:'session',senderSessionId:id}}});
function setup(){
  const tasks=['a','b','c','job','child','other','approval','archive','historical'].map(id=>({
    kind:'task',id,title:id,phase:['job','child','other','archive'].includes(id)?'running':'completed',
    status:id==='archive'?'archived':'active',lastActivityAt:'2026-12-30T10:00:00Z',source:'desktop',queuedCount:0
  }));
  const get=id=>tasks.find(x=>x.id===id);
  Object.assign(get('child'),{parentSessionId:'job',orcaRole:'worker'});
  Object.assign(get('approval'),{kind:'companion',companion:{id:'co',role:'canonical'}});
  const f={get,tasks,writes:[],messages:[message('a')],reads:0,
    queue:['b','c'].map((source_label,position)=>({source:'session',source_label,consuming:false,position,queued_message_id:'q'+position}))};
  const engine=createFlowEngine({isVisible:id=>id===f.visible,cindy:{
    companions:{list:async()=>({companions:[{id:'co',name:'Review',interactions:[{ref:'approval-1',kind:'question'}]}]})},
    host:{async call(_,name,args){
      const id=args.session_id || args.session_ids?.[0];
      const res=structuredContent=>({structuredContent});
      if(name==='list_tasks'){
        f.reads++;
        const rows=args.origin_session_id ? tasks.filter(t=>t.parentSessionId===args.origin_session_id):tasks;
        if (f.broken) return res({tasks:[],hasMore:true});
        return res({tasks:rows.filter(t=>t.orcaRole!=='worker')});
      }
      if(name==='list_sessions'){
        const sessions=tasks.filter(t=>!!args.cursor===(t.orcaRole==='worker')).map(({phase,...t})=>t);
        return res({sessions,...(args.cursor?{}:{hasMore:true,nextCursor:'workers'})});
      }
      if(name==='list_session_queue'){
        const queue=id==='job'?f.queue:[];
        return res({session_id:id,queued_count:queue.length,phase:get(id).phase,queue});
      }
      if(name==='get_chat_history' && f.origins?.[id]) {
        const first=message(f.origins[id]);
        return res({messages:args.order==='asc'?[first]:[{id:'human',role:'user',content:'追加核实'}]});
      }
      if(name==='get_chat_history')return res({messages:id==='fresh'&&f.opening?[f.opening]:id==='job'?f.messages:id==='approval'?[message('other')]:[]});
      if(name==='get_task_digest'){
        f.onDigest?.(id,engine);
        return res({session_id:id,phase:get(id).phase==='completed'?'finished':get(id).phase,queued_count:0,...f.digest?.[id]});
      }
      f.writes.push([name,args]);
      if(f.denied)return {isError:true};
      if(name==='complete_sessions')return res({ok:true,count:1,changed:[{session_id:id,mode:'handled'}]});
      return res({ok:true,cancelled:true,position:0});
    }}
  }});
  engine.updateForegroundSession('a');
  f.run=async(action,args={})=>(await engine.handleFlowOverview({action,target:'job',...args})).payload;
  f.finish=async()=>{
    await f.run('read');
    f.queue=[];
    get('job').phase=get('child').phase='completed';
    f.messages=['c','b','a'].map(message);
    return f.run('read',{force:true});
  };
  return f;
}
{
  const f=setup();
  const [v]=await Promise.all([f.run('read'),f.run('read')]);
  assert.equal(f.reads,1);
  assert.equal(v.nodes.length,7);
  assert.equal(v.groups.length,3);
  assert.equal(v.links.length,4);
  assert.equal(v.nodes.find(n=>n.sessionId==='approval').kind,'partner');
  assert.equal(v.nodes.find(n=>n.sessionId==='approval').role,'Review');
  assert(!v.links.some(([,to])=>to==='global-approval'));
  assert.equal(v.nodes.filter(n=>n.phase==='waiting').length,1);
  assert.equal(v.nodes.filter(n=>n.sessionId==='job').length,1);
  assert.deepEqual(v.merges[0].rows.map(x=>[x.source,x.rank]),[['a',0],['b',1],['c',2]]);
  assert.equal(v.links.filter(([,to])=>to==='global-job').length,3);
  assert(!v.nodes.some(n=>['archive','historical'].includes(n.sessionId)));
  const idx=new Map(f.tasks.map(t=>[t.id,t]));
  for(const patch of [{consuming:true},{source:'user'},{source:'orca'},{source:'plugin'},{protected:true},{held:true},{source_label:'remote::b'}]){
    const rows=queueRows({queue:[{...f.queue[0],...patch},f.queue[1]],queued_count:2},idx);
    assert(!rows[0].canCancel && rows[1].canCancel);
  }
}
const args={id:'q1',source:'c',rank:2};
{
  const actions=manifest.tools.find(t=>t.name==='flow_overview').parameters.properties.action.enum;
  assert.deepEqual(actions,['read','cancel','preview','complete','dismiss','canvas']);
  const f=setup();
  await f.run('read');
  assert((await f.run('move',args)).code);
  assert.deepEqual(f.writes,[]);
  await f.run('read');
  assert.equal((await f.run('cancel',args)).changed,true);
  assert.deepEqual(f.writes,[['cancel_session_queued_message',{session_id:'job',queued_message_id:'q1'}]]);
}
for(const patch of [{consuming:true},{source:'user'},{source_label:'b'},{protected:true},{position:4},{can_cancel:false}]){
  const f=setup();
  await f.run('read');
  Object.assign(f.queue[1],patch);
  assert((await f.run('cancel',args)).code);
  assert.equal(f.writes.length,0);
}
{
  const f=setup();
  const v=await f.finish();
  assert(!v.nodes.some(n=>n.sessionId==='job'));
  const {choices}=await f.run('preview');
  assert.deepEqual(choices.map(c=>c.id),['b','c']);
  assert.equal(f.writes.length,0);
  assert.deepEqual((await f.run('complete',{choices})).done,['b','c']);
  assert.equal(f.writes.length,2);
  assert((await f.run('complete',{choices})).code);
}
for(const change of [
  f=>{f.get('child').phase='running'}, f=>{f.get('b').lastActivityAt='later'},
  f=>{f.get('c').pinned=true}, f=>{f.get('b').queuedCount=1},
  f=>{f.digest={job:{pending_question:'?'}}}, f=>{f.broken=true},
  f=>{f.tasks.push({id:'late',parentSessionId:'c',kind:'task',phase:'running'})},
  f=>{f.messages.shift()}
]){
  const f=setup(); await f.finish();
  const {choices}=await f.run('preview');
  change(f);
  assert((await f.run('complete',{choices})).code);
  assert.equal(f.writes.length,0);
}
{
  const f=setup(); await f.finish();
  f.tasks.push({id:'other-child',parentSessionId:'b',kind:'task',phase:'running'});
  const {choices}=await f.run('preview');
  assert.deepEqual(choices.map(x=>x.id),['c']);
}
// The second page contains only Workers, with no phase in list_sessions.
for (const inject of [
  f=>{f.visible='b'},
  f=>{f.digest={b:{pinned:true}}},
  f=>{f.tasks.push({id:'new-worker',parentSessionId:'b',kind:'task',orcaRole:'worker',phase:'running'})},
  f=>{f.tasks.push({id:'new-job',parentSessionId:'b',kind:'task',phase:'running'})},
  (f,e)=>e.handleHostEvent({name:'did-message-created',data:{sessionId:'b'}}),
  f=>{f.get('b').lastActivityAt='changed'}
]) {
  const f=setup();
  await f.finish();
  const {choices}=await f.run('preview');
  let visits=0;
  f.onDigest=(id,engine)=>{if(id==='c' && ++visits===2) inject(f,engine);};
  await f.run('complete',{choices});
  assert.equal(visits,2);
  assert.deepEqual(f.writes,[]);
}
{
  const f=setup();
  f.get('a').companion={id:'co',role:'clone'};
  f.get('a').waiting=f.get('approval').waiting=true;
  const v=await f.run('read');
  const grouped=v.nodes.filter(n=>n.pendingInteractions.length);
  assert.equal(grouped.length,1);
  assert.equal(grouped[0].kind,'partner');
  assert.equal(grouped[0].sessionId,'approval');
  assert.equal(v.nodes.reduce((total,n)=>total+approvalCount(n),0),1);
  assert.equal(approvalCount({phase:'waiting'}),1);
  assert.equal(approvalCount({phase:'waiting',pendingInteractions:[{},{}]}),2);
}
console.log('Overview PASS: DAG, active-only, shared queue, approvals, protected inputs, races and completion');

// The merge action is independent from card selection and the wrapped list.
// Eligibility probes use preview only and never submit an implicit completion.
{
  const {createOverviewView}=await import('../src/ui/overviewView.js');
  const saved=globalThis.document;
  globalThis.document={getElementById:()=>null};
  try {
    const rows=[
      {source:'here',title:'当前任务',rank:0},
      {source:'other',title:'排队任务',rank:1,id:'q1',canCancel:true},
      {source:'',title:'',rank:2,id:'q2',canCancel:false},
    ];
    const merge={target:'job',rows};
    const state={sessionId:'here',selectedNodeId:'job',wrappedDrawerOpen:true,
      overview:{nodes:[],merges:[merge]}};
    const calls=[];
    let choices=[];
    const v=createOverviewView({state,esc:String,jumpAttrs:()=>'',uiIcon:()=>'',clearDetail(){},render(){},
      callTool:async(_,args)=>{calls.push(args.action);return {choices};}});
    const el={dataset:{target:'job'}};
    assert.match(v.chip('job'),/merge-open/);
    assert.equal(v.chip('here'),'');
    assert.equal(v.queueContent(),null);
    await v.action(el,'open');
    assert.equal(state.selectedNodeId,null);
    assert.equal(state.wrappedDrawerOpen,false);
    assert.equal(v.queueContent().title,'合流队列 (3)');
    assert.equal(v.queueContent().rows.match(/merge-cancel/g).length,1);
    assert.equal(v.queueContent().trigger,'');
    assert.deepEqual(calls,[]);
    v.clear();
    merge.done=true;
    merge.rows=rows.slice(0,2).map(({source,title})=>({source,title,done:true}));
    await v.action(el,'open');
    assert.equal(v.queueContent().trigger,'');
    v.clear();
    choices=[{id:'other',title:'合格来源'}];
    await v.action(el,'open');
    assert.match(v.queueContent().trigger,/merge-preview/);
    await v.action(el,'preview');
    assert.match(v.queueContent().footer,/合格来源/);
    assert.match(v.queueContent().footer,/merge-complete/);
    v.clear();
    assert.equal(v.queueContent(),null);
    assert.deepEqual(calls,['preview','preview','preview']);
  } finally {
    if (saved===undefined) delete globalThis.document;
    else globalThis.document=saved;
  }
}
console.log('Independent queue drawer PASS: exclusivity, permissions, explicit confirmation only');

// Activity and live ancestry only. Neither focus nor recency is work.
{
  const f=setup(), now=Date.now();
  for (const [id,phase,hours] of [['recent','idle',1],['current','completed',1],['owner','idle',50],['waiting','waiting',1],['cold','idle',25],['open','idle',72],
    ['hot','running',72],['bad','error',72],['queue','queued',72],['gone','running',1]]) {
    f.tasks.push({id,phase,kind:'companion',companion:{role:'canonical',id,name:'P'+id},
      status:id==='gone'?'archived':'active',lastActivityAt:now-3600000*hours});
  }
  f.visible='open';
  f.get('current').isCurrent=true;
  f.tasks.push({...f.get('other'),id:'middle',parentSessionId:'owner',phase:'completed'},
    {...f.get('other'),id:'leaf',parentSessionId:'middle'});
  Object.assign(f.get('b'),{kind:'companion',companion:{id:'merge',role:'canonical'}});
  const view=await f.run('read');
  assert.deepEqual(view.nodes.filter(n=>n.kind==='partner').map(n=>n.sessionId).sort(),
    ['approval','b','bad','hot','owner','queue','waiting']);
  assert(view.links.some(([a,b])=>a==='global-owner' && b==='global-middle'));
  assert(view.links.some(([a,b])=>a==='global-b' && b==='global-job'));
  f.get('leaf').phase=f.get('hot').phase='completed';
  const ended=await f.run('read',{force:true,id:'global-hot'});
  assert(!ended.nodes.some(n=>['owner','hot'].includes(n.sessionId)));
  assert(!view.nodes.some(n=>n.kind==='partner' && view.links.some(([,id])=>id===n.id)));
}

{
  const f=setup();
  f.tasks.push({...f.get('other'),id:'owner',kind:'companion',phase:'idle',companion:{id:'parent',role:'canonical'}},
    {...f.get('other'),id:'mid',phase:'completed'},{...f.get('other'),id:'leaf'});
  f.origins={leaf:'mid',mid:'owner'};
  const v=await f.run('read');
  assert(v.nodes.some(n=>n.sessionId==='owner' && n.kind==='partner'));
  assert(v.links.some(([a,b])=>a==='global-owner' && b==='global-mid'));
  assert(v.links.some(([a,b])=>a==='global-mid' && b==='global-leaf'));
  assert(!v.merges.some(m=>m.target==='mid' || m.target==='leaf'));
  f.get('leaf').phase='completed';
  assert(!(await f.run('read',{force:true})).nodes.some(n=>n.sessionId==='owner'));
  assert.deepEqual(f.writes,[]);
}
for (const risk of ['none','ticket','worker','pinned','current','liveChild','race','fork','stale','unknownParent']) {
  const f=setup(), t={...f.get('other'),id:'fresh'};
  f.tasks.push(t);
  if (risk==='ticket' || risk==='unknownParent') {
    t.parentSessionId=risk==='ticket'?'a':'b';
    // Exercise a verified opening handoff, including a mismatched parent.
    f.opening=message('a');
  }
  await f.run('read');
  t.phase='completed';
  const view=await f.run('read',{force:true,id:'global-fresh'});
  const node=view.nodes.find(n=>n.sessionId===t.id);
  assert.equal(node.phase,'done');
  if (risk==='worker') t.orcaRole='worker';
  if (risk==='pinned') t.pinned=true;
  if (risk==='current') f.visible=t.id;
  if (risk==='fork') t.source='fork';
  if (risk==='liveChild') f.get('child').parentSessionId=t.id;
  if (risk==='race') f.onDigest=id=>{if(id===t.id)t.lastActivityAt='changed';};
  const res=await f.run('dismiss',{target:t.id,id:String(node.lastActivityAt+(risk==='stale'?1:0))});
  if (['none','ticket','current'].includes(risk)) {
    assert.equal(res.mode,'handled',risk);
    assert.deepEqual(f.writes,[['complete_sessions',{session_ids:['fresh']}]]);
  } else assert.deepEqual(f.writes,[],risk);
}
console.log('Global partner activity, single completion, ownership and race guards PASS');

import {approvalCount,globalCanvas,GLOBAL_KEY,revealAncestors} from '../src/flow/globalCanvas.js';
import {createDismissStore} from '../src/flow/dismissStore.js';
{
  const nodes=['a','p1','b','p2'].map((id,i)=>({id,createdAt:[30,10,40,20][i],kind:id.startsWith('p')?'partner':'session'}));
  const v={...overviewLayout(nodes,[]),nodes,merges:[]};
  const order=saved=>globalCanvas(v,nodes,new Set(),saved).groups.flatMap(g=>g[0]);
  assert.deepEqual(order([]),['p1','p2','a','b']);
  assert.deepEqual(order(['old']),['p1','p2','a','b']);
  assert.deepEqual(order(['b','p2','a','p1']),['b','p2','a','p1']);
}
{
  const nodes=['a','b','c','job','qa'].map(id=>({id,sessionId:id,phase:id==='qa'?'waiting':'running'}));
  const links=[['a','job'],['c','job'],['job','qa']];
  const v={...overviewLayout(nodes,links),nodes,merges:[{target:'job'}]};
  const expanded=new Set();
  const project=()=>globalCanvas(v,nodes,expanded,['a','b','c']);
  assert.deepEqual(project().nodes.map(n=>n.id),['a','b','c']);
  assert.equal(project().nodes[0].descendantCounts.waiting,1);
  assert.equal(project().nodes[0].descendantCounts.merges,1);
  revealAncestors('qa',links,expanded);
  assert.deepEqual(project().groups,[[['a','b','c'],['job'],['qa']]]);
  assert.equal(project().links.length,3);
  expanded.delete('a');
  assert.equal(project().links.length,2);
  expanded.delete('c');
  assert.equal(project().nodes.length,3);
}
{
  const data=new Map(), storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v),removeItem:k=>data.delete(k)};
  const node={id:'global-old',kind:'worker',phase:'error',latestInputId:'old',lastActivityAt:10};
  const store=()=>createDismissStore({storage});
  const project=patch=>store().applyToSnapshot(GLOBAL_KEY,{workers:[{...node,...patch}]}).snapshot;
  for (const event of [{phase:'running'},{phase:'waiting',pendingInteractions:[{ref:'fresh'}]},
    {phase:'error',latestInputId:'new'},{roundCount:2}]) {
    store().dismissNode(GLOBAL_KEY,node,100,null,true);
    assert.equal(project({lastActivityAt:150}).workers.length,0);
    assert.equal(project({...event,lastActivityAt:99}).workers.length,0);
    assert.equal(project({...event,lastActivityAt:101}).workers.length,1);
  }
}
console.log('Global DAG, shared descendants, order, timestamp and heartbeat guards PASS');

// A finished outer phase must never mask conflicting activity or pending work.
for (const conflict of [
  {activity:{reviewStatus:'rejected'}}, {state:{pendingQuestion:'是否同意？'}},
  {activity:{status:'running'}}, {pending_question:'确认？'}, {waiting:true}, {errored:true},
  {reviewStatus:'passed',activity:{review_status:'needs_fix'}},
  {activity:{phase:'finished',status:'running'}}, {state:{activity:{status:'queued'}}},
  {state:{pending_interactions:[{ref:'new'}]}}, {activity:{error:'failed'}},
  {state:{queued_count:1}}, {state:{question:'同意？'}}, {activity:{phase:'blocked'}},
]) {
  for (const id of ['fresh','sub','leaf']) {
    const f=setup(), t={...f.get('other'),id:'fresh'};
    f.tasks.push(t,{...t,id:'sub',parentSessionId:'fresh',phase:'completed'},
      {...t,id:'leaf',parentSessionId:'sub',phase:'completed'});
    await f.run('read');
    t.phase='completed';
    const view=await f.run('read',{force:true,id:'global-fresh'});
    const n=view.nodes.find(n=>n.sessionId==='fresh');
    f.digest={[id]:conflict};
    const result=await f.run('dismiss',{target:'fresh',id:String(n.lastActivityAt)});
    assert.deepEqual(f.writes,[],JSON.stringify({id,conflict}));
    assert.equal(result.code,'UNVERIFIED');
  }
  const f=setup();
  await f.finish();
  const {choices}=await f.run('preview');
  f.digest={child:conflict};
  await f.run('complete',{choices});
  assert.deepEqual(f.writes,[]);
}
console.log('Completion conflicts PASS: root, child, grandchild and shared queue');

// v3.17.5: Merge completion must survive unrelated background events & companion heartbeats,
// while still blocking on dropped overflow or target/source events; drawer-retained session
// with session.lastActivityAt > task.lastActivityAt must also dismiss cleanly.
{
  const f = setup();
  await f.finish();
  const { choices } = await f.run('preview');
  f.onDigest = (_id, eng) => {
    eng.handleHostEvent({ type: 'event', name: 'did-tool-execution', data: { sessionId: 'other', eventType: 'tool_use' } });
    eng.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: 'other', role: 'assistant' } });
    eng.handleHostEvent({ type: 'event', name: 'did-task-state-changed', data: { sessionId: 'other', state: { phase: 'running' } } });
    eng.handleCompanionsChanged({ type: 'companions-changed', reason: 'heartbeat', seq: 1 });
  };
  const res = await f.run('complete', { choices });
  assert.deepEqual(res.done, ['b', 'c'], 'unrelated noise must not break merge completion');
  assert.equal(f.writes.length, 2);
}
{
  const f = setup();
  await f.finish();
  const { choices } = await f.run('preview');
  let visits = 0;
  f.onDigest = (id, eng) => {
    if (id === 'c' && ++visits === 2) {
      eng.handleHostEvent({ type: 'event', dropped: 1, name: 'did-tool-execution', data: { sessionId: 'other' } });
    }
  };
  await f.run('complete', { choices });
  assert.deepEqual(f.writes, [], 'dropped events must still block merge completion');
}
{
  // Drawer-retained finished session with session.lastActivityAt > task.lastActivityAt
  const tasks = [
    { kind: 'task', id: 'fresh', title: 'fresh', phase: 'running', status: 'active', lastActivityAt: '2026-12-30T10:00:00Z', source: 'desktop', queuedCount: 0 },
    { kind: 'task', id: 'fg', title: 'fg', phase: 'idle', status: 'active', lastActivityAt: '2026-12-30T10:00:00Z', source: 'desktop', queuedCount: 0 },
  ];
  const writes = [];
  const engine = createFlowEngine({
    cindy: {
      companions: { list: async () => ({ companions: [] }) },
      host: {
        async call(_, name, args) {
          const id = args.session_id || args.session_ids?.[0];
          const res = structuredContent => ({ structuredContent });
          if (name === 'list_tasks') return res({ tasks: args.origin_session_id ? [] : tasks });
          if (name === 'list_sessions') return res({ sessions: tasks.map(({ phase, ...t }) => ({ ...t, lastActivityAt: t.id === 'fresh' ? '2026-12-30T10:05:00Z' : t.lastActivityAt })) });
          if (name === 'list_session_queue') return res({ session_id: id, active: false, queued_count: 0, phase: tasks.find(x => x.id === id)?.phase || 'completed', queue: [] });
          if (name === 'get_chat_history') return res({ messages: [] });
          if (name === 'get_task_digest') return res({ session_id: id, phase: 'finished', queued_count: 0, pending_question: null });
          if (name === 'complete_sessions') { writes.push(args.session_ids); return res({ ok: true, count: 1, changed: [{ session_id: id, mode: 'handled' }] }); }
          throw Error(name);
        },
      },
    },
  });
  engine.updateForegroundSession('fg', '');
  await engine.handleFlowOverview({ action: 'read', force: true });
  tasks[0].phase = 'completed';
  const view = (await engine.handleFlowOverview({ action: 'read', force: true, id: 'global-fresh' })).payload;
  const node = view.nodes.find(n => n.sessionId === 'fresh');
  assert.equal(node.lastActivityAt, Date.parse('2026-12-30T10:05:00Z'));
  const res = (await engine.handleFlowOverview({ action: 'dismiss', target: 'fresh', id: String(node.lastActivityAt) })).payload;
  assert.equal(res.mode, 'handled');
  assert.deepEqual(writes, [['fresh']]);
}
console.log('v3.17.5 merge & drawer-retained stamp alignment PASS');

// v3.18.2: One-way cross-session handoff from a partner or main chat to an existing independent human main chat
// must NOT demote the human main chat into a Tier-2 ticket or hide it from menuRoots / handleFlowSessions.
{
  const partnerA = 'partner-alpha';
  const mainB = 'human-main-beta';
  const childC = 'dispatched-child-gamma';
  const realTicketD = 'dispatched-ticket-delta';
  const nowIso = '2026-12-30T11:00:00Z';
  const rows = [
    { kind: 'companion', id: partnerA, title: '伙伴甲', phase: 'idle', status: 'active', lastActivityAt: nowIso, source: 'bot', companion: { id: 'co-alpha', role: 'canonical', name: '伙伴甲' }, userSendAt: nowIso, queuedCount: 0 },
    { kind: 'task', id: mainB, title: '独立主对话乙', phase: 'running', status: 'active', lastActivityAt: nowIso, source: 'desktop', userSendAt: nowIso, queuedCount: 0 },
    { kind: 'task', id: childC, title: '子工单丙', parentSessionId: mainB, phase: 'running', status: 'active', lastActivityAt: nowIso, source: 'desktop', queuedCount: 0 },
    { kind: 'task', id: realTicketD, title: '真实派单丁', phase: 'running', status: 'active', lastActivityAt: nowIso, source: 'desktop', queuedCount: 0 },
  ];
  const engine = createFlowEngine({
    fetch: async () => Response.json({}),
    cindy: {
      companions: { list: async () => ({ companions: [{ id: 'co-alpha', name: '伙伴甲', interactions: [] }] }) },
      host: {
        async call(_, name, args) {
          const id = args.session_id || args.session_ids?.[0];
          const res = structuredContent => ({ structuredContent });
          if (name === 'list_history_devices') return res({ devices: [] });
          if (name === 'list_tasks') return res({ tasks: args.origin_session_id ? rows.filter(r => r.parentSessionId === args.origin_session_id) : rows.filter(r => r.kind === 'task') });
          if (name === 'list_sessions') return res({ sessions: rows.map(({ phase, ...r }) => r) });
          if (name === 'list_session_queue') return res({ session_id: id, active: rows.find(r => r.id === id)?.phase === 'running', queued_count: 0, phase: rows.find(r => r.id === id)?.phase || 'idle', queue: [] });
          if (name === 'get_chat_history') {
            if (id === mainB) {
              if (args.order === 'asc') {
                return res({ messages: [{ id: 'b-open', role: 'user', content: '人类发起的独立对话' }], hasMore: false });
              }
              return res({ messages: [{ id: 'b-handoff', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: partnerA } }, content: '来自伙伴甲的一条转交消息' }], hasMore: false });
            }
            if (id === realTicketD) {
              const dispatchMsg = { id: 'd-open', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: partnerA } }, content: '伙伴甲真实派单' };
              return res({ messages: [dispatchMsg], hasMore: false });
            }
            if (id === childC) {
              return res({ messages: [{ id: 'c-open', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: mainB } }, content: '主对话乙派生子工单' }], hasMore: false });
            }
            if (id === partnerA) {
              return res({
                messages: [
                  { id: 'a-tr1', role: 'tool_result', toolUseId: 'tu-handoff', createdAt: nowIso, content: JSON.stringify({ target_session_id: mainB, target_title: '独立主对话乙', wake_kind: 'woken' }) },
                  { id: 'a-tu1', role: 'tool_use', toolUseId: 'tu-handoff', createdAt: nowIso, content: { name: 'send_to_session', input: { target_session_id: mainB, message: '转交一条消息' } } },
                ],
                hasMore: false,
              });
            }
            return res({ messages: [], hasMore: false });
          }
          if (name === 'get_task_digest') return res({ session_id: id, title: rows.find(r => r.id === id)?.title || id, phase: rows.find(r => r.id === id)?.phase || 'idle', queued_count: 0 });
          throw Error(name);
        },
      },
    },
  });
  // First read partner A snapshot so any polluted childToParentMap bug would trigger
  await engine.handleFlowSnapshot({ sessionId: partnerA, forceRefresh: true, locale: 'zh-CN' });
  const canvas = (await engine.handleFlowOverview({ action: 'read', force: true })).payload;
  const nodeB = canvas.nodes.find(n => n.sessionId === mainB);
  const nodeA = canvas.nodes.find(n => n.sessionId === partnerA);
  const nodeC = canvas.nodes.find(n => n.sessionId === childC);
  const nodeD = canvas.nodes.find(n => n.sessionId === realTicketD);
  assert.ok(nodeB, 'Independent human main chat B must remain visible');
  assert.equal(nodeB.kind, 'session', 'Independent human main chat B must keep kind=session (主对话)');
  assert.ok(!canvas.links.some(([from, to]) => from === 'global-' + partnerA && to === 'global-' + mainB), 'Must NOT create pseudo-parent edge A -> B');
  assert.ok(canvas.links.some(([from, to]) => from === 'global-' + mainB && to === 'global-' + childC), 'Real child edge B -> C must remain intact');
  assert.ok(nodeC && nodeD, 'Child C and real dispatched ticket D must stay visible');
  assert.ok(canvas.links.some(([from, to]) => from === 'global-' + partnerA && to === 'global-' + realTicketD), 'Real dispatched ticket D must stay linked under partner A');
  assert.equal(nodeA?.isCoordinating, true, 'Partner A coordinates its genuinely dispatched ticket D');

  // Verify top-level menuRoots / handleFlowSessions keeps B at root and highlights B directly
  const sessRes = (await engine.handleFlowSessions({ sessionId: mainB })).payload;
  assert.ok(sessRes.sessions.some(s => s.id === mainB), 'handleFlowSessions top-level list must include independent human main chat B');
  assert.equal(sessRes.activeRootSessionId, mainB, 'activeRootSessionId must stay on B, never hijacked to A');

  // v3.18.3: Verify "Current" view (handleFlowSnapshot) also excludes peer handoff B and its subtree C from partner A,
  // while keeping genuine dispatched ticket D under A and keeping B as L0 root with child C under B.
  const snapA = (await engine.handleFlowSnapshot({ sessionId: partnerA, forceRefresh: true, locale: 'zh-CN' })).payload;
  const snapAAllIds = [
    ...snapA.workers.map(w => w.sessionId),
    ...snapA.wrappedWorkers.map(w => w.sessionId),
    ...snapA.workers.flatMap(w => (w.children || []).map(c => c.sessionId)),
  ];
  assert.ok(!snapAAllIds.includes(mainB), 'Independent human main chat B must NOT appear in A Current view');
  assert.ok(!snapAAllIds.includes(childC), 'Child C under B must NOT leak into A Current view');
  assert.ok(snapA.workers.some(w => w.sessionId === realTicketD), 'Real dispatched ticket D must remain in A Current view');
  assert.equal(snapA.stats.workerCount, 1);

  const snapB = (await engine.handleFlowSnapshot({ sessionId: mainB, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snapB.lead.sessionId, mainB, 'Human main chat B must remain L0 root in its own Current view');
  assert.equal(snapB.upstreamSession, undefined, 'Human main chat B must not point upstream to A');
  assert.ok(snapB.workers.some(w => w.sessionId === childC), 'Child C must remain visible under B');
}
console.log('v3.18.3 human main chat handoff isolation PASS (overview + current snapshot): keeps Tier-1 session, excludes B/C from A, B->C & real ticket A->D intact');
