import assert from 'node:assert/strict';
import {createFlowEngine} from '../src/flow/flowEngine.js';
import {createDismissStore} from '../src/flow/dismissStore.js';

function setup() {
  const task=(id,extra={})=>({id,kind:'task',title:id,phase:'completed',section:'inbox',status:'active',
    lastActivityAt:'2026-12-30T02:20:00Z',userSendAt:100,source:'desktop',...extra});
  const rows=[
    task('main',{title:'定制插件会话：DemoApp',attention:true,unread:true}),
    task('zh',{kind:'companion',source:'bot',companion:{id:'bot',role:'canonical'},phase:'idle',section:null}),
    task('owned',{ownerBotId:'bot'}),
    task('closed',{parentSessionId:'main',section:null}),
    task('ignore',{section:'snoozed',phase:'running'}),task('mute',{section:null}),
    task('working',{phase:'running',section:'working'}),
    task('fg',{section:null,phase:'idle',isCurrent:true}),
  ];
  const get=id=>rows.find(r=>r.id===id);
  let kv={},writes=[];
  const f={rows,get,writes,task,batches:[]};
  const host={async call(_,tool,a) {
    const id=a.session_id||a.session_ids?.[0], t=get(id);
    const ok=data=>({structuredContent:{ok:true,...data}});
    if(tool==='list_sessions')return ok({sessions:rows.map(({phase,section,ownerBotId,...r})=>r)});
    if(tool==='list_history_devices')return ok({devices:[]});
    if(tool==='list_tasks')return ok({tasks:rows.filter(r=>r.kind && r.orcaRole!=='worker' && r.status!=='archived' &&
      (!a.origin_session_id||r.parentSessionId===a.origin_session_id))});
    if(tool==='get_chat_history' && f.messages?.[id]){
      const rows=f.messages[id];
      return ok({messages:(a.order==='asc'?rows:rows.slice().reverse()).slice(0,a.limit)});
    }
    if(tool==='get_chat_history')return ok({messages:f.first?.[id] && a.order==='asc'?
      [{role:'user',id:'origin',agentMeta:{origin:{kind:'session',senderSessionId:f.first[id]}}}]:[]});
    if(tool==='list_session_queue')return ok({session_id:id,active:false,queued_count:0,queue:[],phase:t.phase,...f.queue?.[id]});
    if(tool==='get_task_digest'){
      f.change?.();
      return ok({session_id:id,phase:'finished',queued_count:0,pending_question:null,...f.digest?.[id]});
    }
    if(tool==='complete_sessions'){
      f.batches.push(a.session_ids);
      writes.push(...a.session_ids);
      if(f.refuse)return {isError:true};
      const changed=a.session_ids.map(sid=>{
        const row=get(sid);
        row.section=f.handled?'handled':'archived';
        if(!f.handled) row.status='archived';
        return {session_id:sid,mode:f.handled?'handled':'archived'};
      });
      return ok({count:changed.length,changed});
    }
    throw Error(tool);
  }};
  const engine=createFlowEngine({isVisible:id=>id===f.visible,cindy:{host,companions:{list:async()=>({companions:[{id:'bot',name:'文稿伙伴 📖',interactions:f.interactions||[]}]})}},
    fetch:async(_,args)=>{if(args?.body)kv=JSON.parse(args.body);return Response.json(kv);}});
  engine.updateForegroundSession('fg','');
  f.engine=engine;
  f.run=async(action,opts={})=>(await engine.handleFlowOverview({action,force:true,...opts})).payload;
  f.menu=async()=>(await engine.handleFlowSessions({sessionId:'fg'})).payload.sessions;
  f.dismiss=id=>f.run('dismiss',{target:id,id:String(Date.parse(get(id).lastActivityAt))});
  return f;
}
{
  const f=setup();
  const v=await f.run('read');
  assert(v.nodes.some(n=>n.sessionId==='main' && n.phase==='done' && n.inbox));
  assert(!v.nodes.some(n=>['zh','owned'].includes(n.sessionId)));
  assert(!v.nodes.some(n=>['ignore','mute','closed'].includes(n.sessionId)));
  const menu=await f.menu();
  assert(!menu.some(n=>n.id==='zh'));
  for(const id of ['main']){
    const row=menu.find(r=>r.id===id);
    assert.equal(row.activeChildCount,0);
    assert.equal(row.pendingCount,1);
  }
  assert(menu.some(r=>r.id==='fg'));
  assert(!menu.some(r=>r.id==='owned'));
  for (const phase of ['running','waiting_interaction','queued']){
    f.get('owned').phase=phase;
    const first=(await f.menu())[0];
    assert.equal(first.title,'文稿伙伴 📖');
    assert.equal(first.activeChildCount,1);
    assert((await f.run('read')).links.some(([a,b])=>a==='global-zh' && b==='global-owned'));
  }
  f.get('owned').section='snoozed';
  f.get('main').section='handled';
  assert(!(await f.menu()).some(r=>['main','zh'].includes(r.id)));
  assert(!(await f.run('read')).nodes.some(n=>['main','zh','owned'].includes(n.sessionId)));
  f.get('owned').section='inbox';
  f.get('owned').phase='completed';
  f.get('owned').companion={id:'bot',role:'clone'};
  delete f.get('owned').ownerBotId;
  f.get('zh').phase='running';
  assert.equal((await f.menu())[0].pendingCount,1);
  assert.equal((await f.dismiss('owned')).mode,'archived');
}
for (const id of ['main','owned']) {
  const f=setup();
  f.handled=id==='owned';
  if (f.handled) f.get('zh').phase='error';
  const view=await f.run('read');
  const node=view.nodes.find(n=>n.sessionId===id);
  const record=createDismissStore({storage:null}).dismissNode('x',node,123,null,true);
  await f.run('canvas',{canvas:{dismissed:{[node.id]:record}}});
  assert.equal((await f.dismiss(id)).mode,f.handled?'handled':'archived');
  assert.deepEqual(f.batches,[id==='main'?['closed','main']:[id]]);
  assert.deepEqual((await f.run('canvas')).dismissed,{});
  assert(!(await f.run('read')).nodes.some(n=>n.sessionId===id));
}
{
  const f=setup();
  const node=(await f.run('read')).nodes.find(n=>n.sessionId==='working');
  const record=createDismissStore({storage:null}).dismissNode('x',node,123,null,true);
  await f.run('canvas',{canvas:{dismissed:{[node.id]:record}}});
  await f.run('read');
  assert((await f.run('canvas')).dismissed[node.id]);
  f.get('working').status='archived';
  await f.run('read');
  assert.deepEqual((await f.run('canvas')).dismissed,{});
}
for(const conflict of [{activity:{reviewStatus:'rejected'}},{state:{pendingQuestion:'?'}},
  {activity:{status:'running'}},{pending_question:'?'},{waiting:true},{errored:true},
  {reviewStatus:'passed',activity:{review_status:'needs_fix'}},{activity:{phase:'finished',status:'running'}},
  {state:{activity:{status:'queued'}}},{state:{pending_interactions:[{}]}},{activity:{error:'failed'}},
  {state:{queued_count:1}},{state:{question:'?'}},{activity:{phase:'blocked'}},{tool_in_flight:true},
  {activity:{running:true}},{state:{currentTurnActive:true}},{activity:{tool_in_flight:true}},
  {state:{pending_approval:true}},{pendingApprovals:[{ref:'new'}]}]){
  for(const id of ['main','closed','leaf']){
    const f=setup();
    f.rows.push(f.task('leaf',{section:null,parentSessionId:'closed'}));
    f.digest={[id]:conflict};
    await f.run('read');
    await f.dismiss('main');
    assert.deepEqual(f.writes,[],JSON.stringify({id,conflict}));
  }
}
for(const risk of ['live','queue','canonical','approval','snooze','owner','approvalUnknown','pinned']) {
  const f=setup();
  f.get('zh').phase='running';
  if(risk==='live')f.get('closed').phase='running';
  if(risk==='queue')f.queue={main:{queued_count:1}};
  if(risk==='approval')f.interactions=[{ref:'q',kind:'permission'}];
  if(risk==='snooze')f.change=()=>{f.get('main').section='snoozed';};
  if(risk==='owner')f.change=()=>{f.get('owned').ownerBotId='other';};
  if(risk==='approvalUnknown')f.get('owned').ownerBotId='missing';
  if(risk==='pinned')f.get('main').pinned=true;
  await f.run('read');
  const res=await f.dismiss(risk==='canonical'?'zh':['approval','owner','approvalUnknown'].includes(risk)?'owned':'main');
  assert.deepEqual(f.writes,[],risk);
  if(risk==='pinned')assert.equal(res.reason,'PINNED');
  if(risk==='live')assert.equal(res.reason,'ACTIVE_CHILDREN');
  if(risk==='queue')assert.equal(res.reason,'RUNNING');
  if(risk==='approval')assert.equal(res.reason,'PENDING_APPROVAL');
}
for (const mode of ['first','late','grandchild','owner']) {
  const f=setup();
  if (mode==='owner') {
    f.interactions=[{ref:'q',kind:'permission'}];
    f.get('closed').ownerBotId='bot';
  } else {
    f.first={working:mode==='grandchild'?'closed':'main'};
    if (mode==='late') f.get('working').phase='completed';
  }
  const view=await f.run('read');
  if(mode==='first')assert(view.links.some(([a,b])=>a==='global-main' && b==='global-working'));
  if(mode==='late')f.get('working').phase='running';
  await f.dismiss('main');
  assert.deepEqual(f.writes,[],mode);
}
for (const unread of [false,true]) {
  const f=setup();
  Object.assign(f.get('main'),{section:null,unread});
  assert.equal((await f.menu()).find(r=>r.id==='main').pendingCount,1);
}
console.log('Inbox, partner grouping, switcher, receipts, cleanup and 72 safety cases PASS');

// A stale child never becomes an inbox root. Its parent may have been
// removed from the task index, archived, snoozed or hidden on this canvas.
for(const phase of ['completed','idle','done','running','queued','waiting','error','needs_fix']) {
  for (const lineage of ['first','parent','worker']) {
    const f=setup();
    f.get('main').status='archived';
    const id='old';
    f.rows.push(f.task(id,{phase,userSendAt:null,...(lineage==='worker'?{orcaRole:'worker'}:{}),
      ...(lineage==='first'?{}:{parentSessionId:'main'})}));
    if(lineage==='first') f.first={old:'main'};
    const show=!['completed','idle','done'].includes(phase);
    const v=await f.run('read');
    assert.equal(v.nodes.some(n=>n.sessionId===id),show,phase+lineage);
    assert.equal((await f.menu()).some(n=>n.id===id),show,phase+lineage);
    assert.deepEqual(f.writes,[]);
  }
}
{
  const f=setup();
  f.rows.push(f.task('old',{userSendAt:null}),f.task('grand',{userSendAt:null,parentSessionId:'old'}));
  f.first={old:'main'};
  const before=await f.run('read');
  assert(before.links.some(([a,b])=>a==='global-main' && b==='global-old'));
  assert(before.links.some(([a,b])=>a==='global-old' && b==='global-grand'));
  const {globalCanvas}=await import('../src/flow/globalCanvas.js');
  const hidden=globalCanvas(before,before.nodes.filter(n=>n.sessionId!=='main'),new Set());
  assert(!hidden.roots.some(n=>['old','grand'].includes(n.sessionId)));
  f.get('main').status='archived';
  f.get('grand').phase='waiting';
  const next=await f.run('read');
  assert(!next.nodes.some(n=>n.sessionId==='old'));
  assert(next.nodes.some(n=>n.sessionId==='grand'));
}
for(const phase of ['idle','completed','running','queued','waiting','error','needs_fix']) {
  const f=setup(),shouldShow=!['idle','completed'].includes(phase);
  Object.assign(f.get('zh'),{phase,section:'inbox',unread:true,attention:true});
  f.rows.push(f.task('clock',{source:'scheduler',ownerBotId:'bot',phase:'running'}),
    f.task('clock2',{title:'[Schedule] 自动巡检',parentSessionId:'zh',phase:'error'}),
    f.task('scheduledChild',{parentSessionId:'clock',phase:'running'}),
    f.task('scheduledTicket',{phase:'running',userSendAt:null}));
  f.first={scheduledTicket:'clock2'};
  const v=await f.run('read'),menu=await f.menu();
  for (const ids of [v.nodes.map(n=>n.sessionId),menu.map(n=>n.id)]) {
    assert.equal(ids.includes('zh'),shouldShow,phase);
    assert(ids.includes('main'));
    assert(!ids.some(id=>/^(clock|scheduled)/.test(id)));
  }
  assert.equal(menu[0].id==='zh',shouldShow);
  assert.deepEqual(f.writes,[]);
}
console.log('Partner activity gate, scheduled tasks, archived parents and orphan fallback PASS');

// One host call, in postorder, even for a folded or temporarily hidden
// child. The origin filter in this fixture omits history-only descendants.
{
  const f=setup();
  f.rows.push(f.task('leaf',{userSendAt:null,parentSessionId:'closed'}),
    f.task('old',{userSendAt:null}),f.task('grand',{userSendAt:null}),
    f.task('already',{status:'archived',parentSessionId:'main'}));
  f.first={old:'main',grand:'old'};
  const view=await f.run('read');
  for (const id of ['leaf','old','grand']) {
    const node=view.nodes.find(n=>n.sessionId===id);
    const r=createDismissStore({storage:null}).dismissNode('x',node,123,null,true);
    await f.run('canvas',{canvas:{dismissed:{[node.id]:r}}});
  }
  const result=await f.dismiss('main');
  assert.deepEqual(f.batches,[['leaf','closed','grand','old','main']]);
  assert.equal(result.archivedCount,5);
  assert.deepEqual((await f.run('canvas')).dismissed,{});
  assert(!(await f.run('read')).nodes.some(n=>result.done.includes(n.sessionId)));
}
for (const risk of ['running','queued','waiting','error','current','pinned','protected','partner','worker',
  'snoozed','following','worktree','shared','schedule','history','owner','remote','missingQueue',
  'race','lateGrandchild','overLimit','cycle']) {
  const f=setup();
  const leaf=f.task('leaf',{parentSessionId:'closed',userSendAt:null,section:null});
  f.rows.push(leaf);
  await f.run('read');
  if(['running','queued','waiting','error'].includes(risk))leaf.phase=risk;
  if(risk==='current')leaf.isCurrent=true;
  if(risk==='pinned')leaf.pinned=true;
  if(risk==='protected')leaf.protected=true;
  if(risk==='partner')leaf.companion={id:'bot',role:'canonical'};
  if(risk==='worker')leaf.orcaRole='worker';
  if(risk==='snoozed')leaf.section='snoozed';
  if(risk==='following')leaf.following=true;
  if(risk==='worktree')leaf.worktreePath='/synthetic';
  if(risk==='shared')leaf.shared_task=true;
  if(risk==='schedule')leaf.source='scheduler';
  if(risk==='history')f.first={leaf:'another'};
  if(risk==='owner')leaf.ownerBotId='bot';
  if(risk==='remote')leaf.deviceId='other';
  if(risk==='missingQueue')f.queue={leaf:{active:null}};
  if(risk==='cycle')f.get('main').parentSessionId='leaf';
  if(risk==='race')f.change=()=>{leaf.pinned=true;};
  if(risk==='lateGrandchild')f.change=()=>{if(!f.get('late'))f.rows.push(f.task('late',{parentSessionId:'closed',phase:'running'}));};
  if(risk==='overLimit')for(let i=0;i<48;i++)f.rows.push(f.task('extra'+i,{parentSessionId:'main'}));
  await f.dismiss('main');
  assert.deepEqual(f.batches,[],risk);
}
{
  const f=setup();
  for(let i=0;i<48;i++)f.rows.push(f.task('extra'+i,{parentSessionId:'main'}));
  await f.run('read');
  const result=await f.dismiss('main');
  assert.equal(result.archivedCount,50);
  assert.equal(f.batches.length,1);
  assert.equal(f.batches[0].at(-1),'main');
}
const {batchReceipt}=await import('../src/flow/cascade.js');
{
  const ids=['leaf','closed','main'];
  const changed=ids.map(session_id=>({session_id,mode:'archived'}));
  const partial={ok:false,data:{partial:true,changed:changed.slice(0,1)}};
  assert.deepEqual(batchReceipt({isError:true,content:[{type:'text',text:JSON.stringify(partial)}]},ids),
    {code:'PARTIAL',total:3,done:['leaf']});
  for(const rows of [[changed[2]],changed.slice(1),[changed[0],changed[0],changed[2]],[...changed].reverse()]){
    assert.equal(batchReceipt({structuredContent:{ok:true,count:3,changed:rows}},ids).code,'NO_RECEIPT');
  }
  changed[1].mode='handled';
  assert.equal(batchReceipt({structuredContent:{ok:true,count:3,changed}},ids).archivedCount,2);
}
console.log('Cascade PASS: full tree postorder, receipt handling, 50/51 boundary and 22 zero-write guards');

for(const phase of ['running','completed']) {
  const f=setup();
  f.get('closed').status='archived';
  f.rows.push(f.task('leaf',{phase,userSendAt:null,parentSessionId:'closed'}));
  await f.run('read');
  await f.dismiss('main');
  assert.deepEqual(f.batches,phase==='running'?[]:[['leaf','main']]);
}
console.log('Archived intermediate: live grandchild veto, finished grandchild only, no redundant archive PASS');

const assigned=senderSessionId=>({role:'user',agentMeta:{origin:{kind:'session',senderSessionId}}});
for (const risk of ['busy','finished','changed','conflict','twoBridges']) {
  const f=setup(), middle=f.get('closed');
  middle.status='archived';
  middle.userSendAt=null;
  if (risk!=='conflict') delete middle.parentSessionId;
  f.messages={closed:[assigned(risk==='conflict'?'other':'main')]};
  if (risk==='changed') f.change=()=>{f.messages.closed=[assigned('other')];};
  if (risk==='twoBridges') {
    f.rows.push(f.task('second',{status:'archived',userSendAt:null}));
    f.messages.second=[assigned('closed')];
  }
  f.rows.push(f.task('leaf',{parentSessionId:risk==='twoBridges'?'second':'closed',
    phase:risk==='busy'?'running':'completed',userSendAt:null}));
  await f.run('read');
  await f.dismiss('main');
  assert.deepEqual(f.batches,['finished','twoBridges'].includes(risk)?[['leaf','main']]:[],risk);
}
for (const risk of ['done','failed','blocked','unknown','foreign','working','conflicting','noReceipt']) {
  const f=setup();
  f.rows.push(f.task('leaf',{parentSessionId:'closed',section:risk==='working'?'working':null}));
  const receipt={role:'user',agentMeta:{origin:{kind:'session',senderSessionId:risk==='foreign'?'working':'leaf',
    dispatchReceipt:{status:['failed','blocked','unknown'].includes(risk)?risk:'done'}},
    autoReviewUserText:{kind:'agent-request',request:{sessionId:'closed',plainBody:true}}}};
  if (risk==='conflicting')receipt.agentMeta.receipt_status='failed';
  if (risk==='noReceipt')delete receipt.agentMeta.origin.dispatchReceipt;
  f.messages={closed:[assigned('main'),receipt,{role:'user',content:'追加'}]};
  await f.run('read');
  await f.dismiss('main');
  assert.deepEqual(f.batches,risk==='done'?[['leaf','closed','main']]:[],risk);
}
console.log('Cascade regression PASS: archived opening links, ownership changes, child receipts, working veto');

// v3.17.2: Complete linkage from Chancery (empty foreground or foreground === target)
// and right-sidebar Global across desktop/plugin/mobile sources, 10 archived children
// including archived Orca leads with finished residual workers, and unrelated busy workers.
for (const fgMode of ['empty', 'same', 'visible', 'isCurrent']) {
  for (const source of ['desktop', 'plugin', 'mobile']) {
    const f = setup();
    const bridge = f.task('bridge', { title: '工具桥接', source, unread: true, attention: true, isCurrent: fgMode === 'isCurrent' });
    f.rows.push(bridge);
    for (let i = 0; i < 10; i++) {
      f.rows.push(f.task('hist' + i, { status: 'archived', section: 'archived', parentSessionId: 'bridge', userSendAt: null }));
    }
    // Archived Orca lead under bridge still has a finished active Orca worker (exact Cindy runtime shape).
    f.rows.push(f.task('histLead', { status: 'archived', section: 'archived', orcaRole: 'lead', userSendAt: null }));
    const residualWorker = f.task('histWorker', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
    f.rows.push(residualWorker);
    // An unrelated running worker under another lead ticks lastActivityAt during verification.
    const unrelatedWorker = f.task('otherWorker', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
    f.rows.push(unrelatedWorker);
    f.messages = {
      histLead: [assigned('bridge')],
      histWorker: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'histLead' } } }],
      otherWorker: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'working' } } }],
    };
    f.queue = {
      histWorker: { active: false, phase: 'completed', queued_count: 0, queue: [] },
      otherWorker: { active: true, phase: 'running', queued_count: 0, queue: [] },
    };
    f.digest = {
      bridge: { phase: 'finished', isCurrent: fgMode === 'isCurrent' },
      histWorker: { phase: 'finished' },
    };
    f.change = () => { unrelatedWorker.lastActivityAt = '2026-12-30T02:20:05Z'; };
    if (fgMode === 'empty') {
      const bare = createFlowEngine({
        isVisible: id => fgMode === 'visible' && id === 'bridge',
        cindy: { host: { call: async (_, tool, a) => {
          const id = a.session_id || a.session_ids?.[0], t = f.get(id);
          const ok = data => ({ structuredContent: { ok: true, ...data } });
          if (tool === 'list_sessions') return ok({ sessions: f.rows.map(({ phase, section, ownerBotId, ...r }) => r) });
          if (tool === 'list_tasks') return ok({ tasks: f.rows.filter(r => !r.orcaRole && r.status !== 'archived' && (!a.origin_session_id || r.parentSessionId === a.origin_session_id)) });
          if (tool === 'get_chat_history') {
            const msgs = f.messages[id] || [];
            return ok({ messages: (a.order === 'asc' ? msgs : msgs.slice().reverse()).slice(0, a.limit) });
          }
          if (tool === 'list_session_queue') return ok({ session_id: id, active: false, queued_count: 0, queue: [], phase: t?.phase || 'completed', ...f.queue[id] });
          if (tool === 'get_task_digest') { f.change?.(); return ok({ session_id: id, phase: 'finished', queued_count: 0, pending_question: null, ...f.digest[id] }); }
          if (tool === 'complete_sessions') {
            f.batches.push(a.session_ids);
            const changed = a.session_ids.map(sid => { const r = f.get(sid); r.section = 'archived'; r.status = 'archived'; return { session_id: sid, mode: 'archived' }; });
            return ok({ count: changed.length, changed });
          }
          throw Error(tool);
        } }, companions: { list: async () => ({ companions: [{ id: 'bot', name: '文稿伙伴 📖', interactions: [] }] }) } },
        fetch: async () => Response.json({}),
      });
      await bare.handleFlowOverview({ action: 'read', force: true });
      const res = (await bare.handleFlowOverview({ action: 'dismiss', target: 'bridge', id: String(Date.parse(bridge.lastActivityAt)) })).payload;
      assert.equal(res.mode, 'archived', fgMode + ':' + source);
      assert.deepEqual(f.batches, [['bridge']], fgMode + ':' + source);
    } else {
      if (fgMode === 'same') f.engine.updateForegroundSession('bridge', '');
      if (fgMode === 'visible') f.visible = 'bridge';
      await f.run('read');
      const res = await f.dismiss('bridge');
      assert.equal(res.mode, 'archived', fgMode + ':' + source);
      assert.deepEqual(f.batches, [['bridge']], fgMode + ':' + source);
      assert(!(await f.run('read')).nodes.some(n => n.sessionId === 'bridge'));
    }
  }
}

// Disallowed sources and live residual worker under archived lead MUST still block with zero writes.
for (const badSource of ['scheduler', 'plugin-page', 'fork', 'review', 'remote', 'bot', '']) {
  const f = setup();
  f.get('main').source = badSource;
  await f.run('read');
  const res = await f.dismiss('main');
  assert.deepEqual(f.batches, [], 'badSource:' + badSource);
  assert.equal(res.code, 'UNVERIFIED');
}
{
  const f = setup();
  f.rows.push(f.task('histLead', { status: 'archived', section: 'archived', orcaRole: 'lead', userSendAt: null }));
  f.rows.push(f.task('liveResidual', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null }));
  f.messages = {
    histLead: [assigned('main')],
    liveResidual: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'histLead' } } }],
  };
  f.queue = { liveResidual: { active: true, phase: 'running', queued_count: 0, queue: [] } };
  f.digest = { liveResidual: { phase: 'running', active: true } };
  await f.run('read');
  const res = await f.dismiss('main');
  assert.deepEqual(f.batches, []);
  assert.equal(res.code, 'UNVERIFIED');
  assert.equal(res.reason, 'ACTIVE_CHILDREN');
}
console.log('v3.17.2 complete linkage PASS: empty/same/visible/isCurrent foreground, desktop/plugin/mobile, 10 archived + residual worker, negative guards');

// v3.17.3: Historical remnants under archived or stale-archived sub-leads must
// never falsely block main session archival with CHILD_CONFLICT when verified
// quiet (not running/queued/waiting/pinned), while genuine live/waiting risks
// still hard-block with zero writes.
{
  const f = setup();
  const bridge = f.task('bridge', { title: '工具桥接', source: 'desktop', unread: true, attention: true });
  const liveDoneChild = f.task('doneChild', { title: '开发工具桥接 v2.0.3', parentSessionId: 'bridge', userSendAt: null, section: 'inbox', unread: true, attention: true });
  f.rows.push(bridge, liveDoneChild);
  // Two archived Orca leads + one stale-archived lead (status=active in list_sessions, absent from list_tasks(view=all))
  f.rows.push(
    f.task('archLeadA', { status: 'archived', section: 'archived', orcaRole: 'lead', userSendAt: null }),
    f.task('archLeadB', { status: 'archived', section: 'archived', orcaRole: 'lead', userSendAt: null }),
    f.task('staleLead', { kind: undefined, status: 'active', section: undefined, phase: undefined, orcaRole: 'lead', userSendAt: null })
  );
  const wErr = f.task('wErr', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  const wStop = f.task('wStop', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  const wInt = f.task('wInt', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  const wMulti = f.task('wMulti', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, parentSessionId: 'archLeadB', userSendAt: null });
  const wStale = f.task('wStale', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  // Unrelated unlinked historical worker + unrelated ambiguous archived lead must not poison bridge.
  const unrelatedUnlinked = f.task('orphanNoParent', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  const unrelatedAmbig = f.task('ambigOld', { status: 'archived', section: 'archived', parentSessionId: 'otherA', userSendAt: null });
  const unrelatedAmbigW = f.task('ambigOldW', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null });
  f.rows.push(wErr, wStop, wInt, wMulti, wStale, unrelatedUnlinked, unrelatedAmbig, unrelatedAmbigW);

  f.messages = {
    doneChild: [assigned('bridge')],
    archLeadA: [assigned('bridge')],
    archLeadB: [assigned('bridge')],
    staleLead: [assigned('bridge')],
    wErr: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'archLeadA' } } }],
    wStop: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'archLeadA' } } }],
    wInt: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'archLeadB' } } }],
    // Multi-lead historical reference (parentSessionId=archLeadB, opening=archLeadA)
    wMulti: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'archLeadA' } } }],
    wStale: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'staleLead' } } }],
    orphanNoParent: [{ role: 'user', content: 'unlinked historical text' }],
    ambigOld: [assigned('otherB')],
    ambigOldW: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'ambigOld' } } }],
  };
  f.queue = {
    wErr: { active: false, phase: 'errored', queued_count: 0, queue: [] },
    wStop: { active: false, phase: 'stopped', queued_count: 0, queue: [] },
    wInt: { active: false, phase: 'interrupted', queued_count: 0, queue: [] },
    wMulti: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    wStale: { active: false, phase: 'errored', queued_count: 0, queue: [] },
    staleLead: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    orphanNoParent: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    ambigOldW: { active: false, phase: 'completed', queued_count: 0, queue: [] },
  };
  f.digest = {
    wErr: { phase: 'errored', error: 'Selected model is at capacity', queued_count: 0, pending_question: null },
    wStop: { phase: 'stopped', queued_count: 0, pending_question: undefined },
    wInt: { phase: 'interrupted', queued_count: 0, pending_question: null },
    wMulti: { phase: 'idle', queued_count: 0, pending_question: null },
    wStale: { phase: 'errored', error: 'old error', queued_count: 0, pending_question: null },
    staleLead: { phase: 'finished', queued_count: 0, pending_question: null },
  };
  await f.run('read');
  const res = await f.dismiss('bridge');
  assert.equal(res.mode, 'archived', 'bridge with static historical remnants must archive cleanly');
  assert.deepEqual(f.batches, [['doneChild', 'bridge']], 'must cascade unarchived done child + bridge only, never write old workers or stale-archived leads');
}

// Negative guards: genuine live/queued/waiting/pinned residual worker under archived or stale-archived lead MUST hard-block.
for (const risk of ['running', 'queued', 'waiting', 'pinned', 'staleLeadRunning', 'staleWorkerWaiting']) {
  const f = setup();
  const isStaleCase = risk.startsWith('stale');
  f.rows.push(
    isStaleCase
      ? f.task('histLead', { kind: undefined, status: 'active', section: undefined, phase: undefined, orcaRole: 'lead', userSendAt: null })
      : f.task('histLead', { status: 'archived', section: 'archived', orcaRole: 'lead', userSendAt: null }),
    f.task('histW', { kind: undefined, orcaRole: 'worker', status: 'active', section: undefined, phase: undefined, userSendAt: null })
  );
  f.messages = {
    histLead: [assigned('main')],
    histW: [{ role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'histLead' } } }],
  };
  f.queue = {
    histLead: { active: risk === 'staleLeadRunning', phase: risk === 'staleLeadRunning' ? 'running' : 'completed', queued_count: 0, queue: [] },
    histW: {
      active: risk === 'running',
      phase: risk === 'running' ? 'running' : risk === 'queued' ? 'queued' : (risk === 'waiting' || risk === 'staleWorkerWaiting') ? 'waiting' : 'completed',
      queued_count: risk === 'queued' ? 1 : 0,
      queue: risk === 'queued' ? [{ queued_message_id: 'q1', position: 0, consuming: false }] : [],
    },
  };
  f.digest = {
    histLead: { phase: risk === 'staleLeadRunning' ? 'running' : 'finished', active: risk === 'staleLeadRunning', queued_count: 0, pending_question: null },
    histW: {
      phase: risk === 'running' ? 'running' : (risk === 'waiting' || risk === 'staleWorkerWaiting') ? 'waiting-answer' : 'finished',
      active: risk === 'running',
      queued_count: risk === 'queued' ? 1 : 0,
      pending_question: (risk === 'waiting' || risk === 'staleWorkerWaiting') ? '确认继续？' : null,
      pinned: risk === 'pinned',
    },
  };
  await f.run('read');
  const res = await f.dismiss('main');
  assert.deepEqual(f.batches, [], 'must hard-block with zero writes: ' + risk);
  assert.equal(res.code, 'UNVERIFIED', risk);
  if (risk === 'pinned') assert.equal(res.reason, 'PINNED', risk);
  else if (risk === 'waiting' || risk === 'staleWorkerWaiting') assert.equal(res.reason, 'PENDING_APPROVAL', risk);
  else assert.equal(res.reason, 'ACTIVE_CHILDREN', risk);
}
console.log('v3.17.3 historical remnant & stale-archived bridge PASS: static errored/stopped/interrupted/multi-parent/stale-lead allow archive; running/queued/waiting/pinned hard-block');

// v3.17.5: Scoped epoch detection & unified session/task stamp comparison.
// Unrelated background session activity, companion heartbeats, and unrelated ui-consumers
// churn must NEVER falsely trigger STALE; real target/child events, dropped queues, late
// child dispatches, and real non-heartbeat companion approvals must still 100% hard-block.
function setupV3175(opts = {}) {
  const task = (id, extra = {}) => ({
    id, kind: 'task', title: id, phase: 'completed', section: 'inbox', status: 'active',
    lastActivityAt: '2026-12-30T08:00:00Z', userSendAt: 100, source: 'desktop', ...extra,
  });
  const rows = [
    task('solo', { title: '独立已完工任务', attention: true, unread: true }),
    task('main', { title: '主控已完工任务', attention: true, unread: true }),
    task('child1', { title: '已完工子工单', parentSessionId: 'main', section: null, userSendAt: null }),
    task('zh', { kind: 'companion', source: 'bot', companion: { id: 'bot', role: 'canonical' }, phase: 'idle', section: null }),
    task('owned', { title: '伙伴名下任务', companion: { id: 'bot', role: 'clone' }, attention: true, unread: true }),
    task('bg1', { title: '无关后台任务1', phase: 'running', section: 'working' }),
    task('bg2', { title: '无关后台任务2', phase: 'running', section: 'working' }),
    task('bg3', { title: '无关后台任务3', phase: 'running', section: 'working' }),
    task('bg4', { title: '无关后台任务4', phase: 'running', section: 'working' }),
    task('bg5', { title: '无关后台任务5', phase: 'running', section: 'working' }),
    task('fg', { section: null, phase: 'idle', isCurrent: true }),
  ];
  const get = id => rows.find(r => r.id === id);
  const f = {
    rows, get, task, batches: [], writes: [],
    interactions: [],
    failCompanions: false,
    sessionStampOverride: {},
    omitTaskStamp: new Set(),
    visibleSet: new Set(['fg']),
    visibleSeq: 0,
    visibleRevById: new Map(),
    uiConsumerHeartbeatCount: 0,
    onReadHook: null,
  };
  f.touchVisible = (sid, visible) => {
    const had = f.visibleSet.has(sid);
    if (visible) f.visibleSet.add(sid);
    else f.visibleSet.delete(sid);
    if (had !== visible) f.visibleRevById.set(sid, ++f.visibleSeq);
    f.uiConsumerHeartbeatCount++;
  };
  const host = {
    async call(_, tool, a) {
      const id = a.session_id || a.session_ids?.[0], t = get(id);
      const ok = data => ({ structuredContent: { ok: true, ...data } });
      f.onReadHook?.(tool, a, engine);
      if (tool === 'list_sessions') {
        return ok({
          sessions: rows.map(({ phase, section, ownerBotId, ...r }) => ({
            ...r,
            lastActivityAt: f.sessionStampOverride[r.id] ?? r.lastActivityAt,
          })),
        });
      }
      if (tool === 'list_tasks') {
        return ok({
          tasks: rows
            .filter(r => !r.orcaRole && r.status !== 'archived' && (!a.origin_session_id || r.parentSessionId === a.origin_session_id))
            .map(r => {
              if (!f.omitTaskStamp.has(r.id)) return r;
              const copy = { ...r };
              delete copy.lastActivityAt;
              return copy;
            }),
        });
      }
      if (tool === 'get_chat_history') {
        const msgs = f.messages?.[id] || [];
        return ok({ messages: (a.order === 'asc' ? msgs : msgs.slice().reverse()).slice(0, a.limit) });
      }
      if (tool === 'list_session_queue') {
        return ok({ session_id: id, active: t?.phase === 'running', queued_count: 0, queue: [], phase: t?.phase || 'completed' });
      }
      if (tool === 'get_task_digest') {
        return ok({ session_id: id, phase: t?.phase === 'running' ? 'running' : 'finished', queued_count: 0, pending_question: null });
      }
      if (tool === 'complete_sessions') {
        f.batches.push(a.session_ids);
        f.writes.push(...a.session_ids);
        const changed = a.session_ids.map(sid => {
          const row = get(sid);
          row.section = 'archived';
          row.status = 'archived';
          return { session_id: sid, mode: 'archived' };
        });
        return ok({ count: changed.length, changed });
      }
      throw Error(tool);
    },
  };
  const engine = createFlowEngine({
    isVisible: id => f.visibleSet.has(id),
    visibleRevision: () => f.uiConsumerHeartbeatCount,
    visibleSeq: () => f.visibleSeq,
    visibleRevisionFor: id => f.visibleRevById.get(id) || 0,
    visibleEvictedSeq: () => 0,
    cindy: {
      host,
      companions: {
        list: async () => {
          if (f.failCompanions) throw Error('companion list offline');
          return { companions: [{ id: 'bot', name: '文稿伙伴 📖', interactions: f.interactions }] };
        },
      },
    },
    fetch: async () => Response.json({}),
  });
  engine.updateForegroundSession('fg', '');
  f.engine = engine;
  f.run = async (action, extra = {}) => (await engine.handleFlowOverview({ action, force: true, ...extra })).payload;
  f.dismiss = async targetId => {
    const view = await f.run('read');
    const node = view.nodes.find(n => n.sessionId === targetId);
    assert(node, 'node must be visible before dismiss: ' + targetId);
    return f.run('dismiss', { target: targetId, id: String(node.lastActivityAt) });
  };
  return f;
}

// 1. Heavy unrelated background session traffic + companion heartbeats + ui-consumers churn
// during single-card AND cascade dismiss MUST succeed 100% with zero false STALE.
for (const targetId of ['solo', 'main']) {
  const f = setupV3175();
  const view = await f.run('read');
  const node = view.nodes.find(n => n.sessionId === targetId);
  let ticks = 0;
  f.onReadHook = (tool, _args, eng) => {
    if (!['get_task_digest', 'list_sessions', 'list_tasks', 'list_session_queue'].includes(tool)) return;
    const bgId = 'bg' + ((ticks++ % 5) + 1);
    eng.handleHostEvent({ type: 'event', name: 'did-tool-execution', data: { sessionId: bgId, eventType: 'tool_use', payload: { toolName: 'search' } } });
    eng.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: bgId, role: 'assistant', content: '流式输出中' } });
    eng.handleHostEvent({ type: 'event', name: 'did-session-updated', data: { sessionId: bgId, title: '无关会话更新' } });
    eng.handleHostEvent({ type: 'event', name: 'did-task-state-changed', data: { sessionId: bgId, state: { phase: 'running' } } });
    eng.handleCompanionsChanged({ type: 'companions-changed', reason: 'heartbeat', seq: ticks });
    f.uiConsumerHeartbeatCount++;
    f.touchVisible(bgId, ticks % 2 === 1);
    eng.handleHostEvent({ type: 'event', name: 'did-session-switched', data: { sessionId: bgId } });
  };
  const res = await f.run('dismiss', { target: targetId, id: String(node.lastActivityAt) });
  assert.equal(res.mode, 'archived', 'noisy unrelated events must not trigger false STALE: ' + targetId);
  assert.deepEqual(f.batches, [targetId === 'main' ? ['child1', 'main'] : ['solo']], targetId);
  assert.ok(ticks >= 4, 'must have injected multiple unrelated event waves during safePlan');
}

// 2. Precise interception guards: real target/child events, dropped overflow, child focus/visibility,
// late child dispatch (with or without event), and real non-heartbeat companion approvals MUST block.
for (const scenario of [
  { name: 'targetMessage', target: 'main', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: 'main', role: 'user' } }) },
  { name: 'targetTool', target: 'solo', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-tool-execution', data: { sessionId: 'solo', eventType: 'tool_use' } }) },
  { name: 'targetTaskState', target: 'solo', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-task-state-changed', data: { sessionId: 'solo', state: { phase: 'running' } } }) },
  { name: 'targetUpdated', target: 'solo', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-session-updated', data: { sessionId: 'solo' } }) },
  { name: 'childMessage', target: 'main', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: 'child1', role: 'user' } }) },
  { name: 'childTaskState', target: 'main', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-task-state-changed', data: { sessionId: 'child1', state: { phase: 'running' } } }) },
  { name: 'childTransientVisible', target: 'main', expected: 'STALE', inject: (f) => { f.touchVisible('child1', true); f.touchVisible('child1', false); } },
  { name: 'childTransientForeground', target: 'main', expected: 'STALE', inject: (f, eng) => { eng.handleHostEvent({ type: 'event', name: 'did-session-switched', data: { sessionId: 'child1' } }); eng.handleHostEvent({ type: 'event', name: 'did-session-switched', data: { sessionId: 'bg1' } }); } },
  { name: 'droppedOverflow', target: 'solo', expected: 'STALE', inject: (_f, eng) => eng.handleHostEvent({ type: 'event', dropped: 3, name: 'did-tool-execution', data: { sessionId: 'bg1' } }) },
  { name: 'lateChildWithEvent', target: 'main', expected: 'STALE', inject: (f, eng) => eng.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: 'new-sub', agentMeta: { origin: { kind: 'session', senderSessionId: 'main' } } } }) },
  { name: 'lateChildSilent', target: 'main', expected: 'ACTIVE_CHILDREN', inject: (f) => { if (!f.get('late-sub')) f.rows.push(f.task('late-sub', { parentSessionId: 'main', phase: 'running', section: 'working', userSendAt: null })); } },
  { name: 'companionPendingApproval', target: 'owned', expected: 'PENDING_APPROVAL', inject: (f, eng) => { f.interactions = [{ ref: 'appr-1', kind: 'permission', title: '确认操作' }]; eng.handleCompanionsChanged({ type: 'companions-changed', reason: 'interaction_created', seq: 9 }); } },
  { name: 'companionRefreshFailed', target: 'owned', expected: 'PENDING_APPROVAL', inject: (f, eng) => { f.failCompanions = true; eng.handleCompanionsChanged({ type: 'companions-changed', reason: 'interaction_created', seq: 10 }); } },
]) {
  const f = setupV3175();
  if (scenario.target === 'owned') f.get('zh').phase = 'running';
  const view = await f.run('read');
  const node = view.nodes.find(n => n.sessionId === scenario.target);
  let fired = false;
  f.onReadHook = (tool, args, eng) => {
    if (!fired && tool === 'get_task_digest' && args.session_id === scenario.target) {
      fired = true;
      scenario.inject(f, eng);
    }
  };
  const res = await f.run('dismiss', { target: scenario.target, id: String(node.lastActivityAt) });
  assert.deepEqual(f.batches, [], 'must zero-write on ' + scenario.name);
  assert.equal(res.code, 'UNVERIFIED', scenario.name);
  assert.equal(res.reason, scenario.expected, scenario.name);
}

// 3. session.lastActivityAt > task.lastActivityAt (and omitted task.lastActivityAt) must NOT false-STALE;
// genuine unseen session timestamp advance after read MUST still reject with STALE.
for (const mode of ['soloSkew', 'cascadeSkew', 'omitTaskStamp']) {
  const f = setupV3175();
  const targetId = mode === 'cascadeSkew' ? 'main' : 'solo';
  f.sessionStampOverride[targetId] = '2026-12-30T08:05:00Z';
  if (mode === 'cascadeSkew') f.sessionStampOverride.child1 = '2026-12-30T08:04:00Z';
  if (mode === 'omitTaskStamp') f.omitTaskStamp.add('solo');
  const res = await f.dismiss(targetId);
  assert.equal(res.mode, 'archived', mode);
  assert.deepEqual(f.batches, [targetId === 'main' ? ['child1', 'main'] : ['solo']], mode);
}
{
  const f = setupV3175();
  f.sessionStampOverride.solo = '2026-12-30T08:05:00Z';
  const view = await f.run('read');
  const node = view.nodes.find(n => n.sessionId === 'solo');
  // Real unseen session update arrives after user saw the card
  f.sessionStampOverride.solo = '2026-12-30T08:06:00Z';
  const res = await f.run('dismiss', { target: 'solo', id: String(node.lastActivityAt) });
  assert.deepEqual(f.batches, []);
  assert.equal(res.code, 'UNVERIFIED');
  assert.equal(res.reason, 'STALE');
}
console.log('v3.17.5 scoped epoch & stamp alignment PASS: unrelated noise/heartbeats/ui-consumers allowed; 13 precision guards & session>task stamp verified');

// v3.18.1: Live Orca lead (including source='plugin' with later session handoff + worker report)
// and 3-level cascade (main -> level-2 Orca lead ticket -> finished Orca worker) must archive cleanly
// without false CHILD_CONFLICT, while live/queued/waiting/pinned/errored/grandchild workers hard-block.

// Scenario A: Repro of live plugin Orca lead with completed Orca worker (both completed and idle worker phases,
// and both explicit parentSessionId and inferred opening lineage), plus later forwarded message from another session
// and worker completion report. Must archive [leadId] only and remove both lead and worker on refresh.
for (const workerMode of ['completed_explicit', 'idle_explicit', 'completed_inferred']) {
  const f = setup();
  const lead = f.task('pluginLead', {
    title: '站点登录态核验',
    source: 'plugin',
    orcaRole: 'lead',
    section: 'inbox',
    phase: 'completed',
    unread: true,
    attention: true,
    userSendAt: null,
  });
  const w = f.task('pluginWorker', {
    kind: undefined,
    title: 'Worker · checker · site',
    orcaRole: 'worker',
    status: 'active',
    section: undefined,
    phase: undefined,
    userSendAt: null,
    ...(workerMode === 'completed_inferred' ? {} : { parentSessionId: 'pluginLead' }),
  });
  f.rows.push(lead, w);
  f.messages = {
    pluginLead: [
      { id: 'm0', clientId: 'plugin-task:check-01', role: 'user', content: '核验站点登录状态' },
      { id: 'm1', role: 'user', content: '请顺手复核', agentMeta: { origin: { kind: 'session', senderSessionId: 'main' } } },
      {
        id: 'm2',
        role: 'user',
        content: { orcaSource: 'worker', content: '全部站点核验完毕' },
        agentMeta: { origin: { kind: 'orca', senderSessionId: 'pluginWorker', reportOutcome: 'done', reportSummary: '已完成' } },
      },
    ],
    pluginWorker: [
      { id: 'w0', role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'pluginLead' } } },
    ],
  };
  const wPhase = workerMode === 'idle_explicit' ? 'idle' : 'completed';
  f.queue = {
    pluginLead: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    pluginWorker: { active: false, phase: wPhase, queued_count: 0, queue: [] },
  };
  f.digest = {
    pluginLead: { phase: 'completed', orcaRole: 'lead', active: false, queued_count: 0, pending_question: null },
    pluginWorker: { phase: wPhase, active: false, queued_count: 0, pending_question: null },
  };
  const before = await f.run('read');
  assert(before.nodes.some(n => n.sessionId === 'pluginLead' && n.kind === 'session' && n.inbox), workerMode);
  assert(before.nodes.some(n => n.sessionId === 'pluginWorker' && n.kind === 'worker'), workerMode);
  const res = await f.dismiss('pluginLead');
  assert.equal(res.mode, 'archived', 'Scenario A must archive cleanly: ' + workerMode);
  assert.deepEqual(f.batches, [['pluginLead']], 'Scenario A must submit only [leadId], never worker: ' + workerMode);
  const after = await f.run('read');
  assert(!after.nodes.some(n => n.sessionId === 'pluginLead' || n.sessionId === 'pluginWorker'),
    'Scenario A: lead and finished worker must both disappear after refresh: ' + workerMode);
}

// Scenario B: 3-level cascade: main -> level-2 finished Orca lead ticket (with worker report messages) -> finished Orca worker.
// Must archive [ticketId, mainId] in postorder (without worker) and clear all 3 cards on refresh.
{
  const f = setup();
  f.rows.splice(f.rows.indexOf(f.get('closed')), 1);
  const ticketLead = f.task('ticketLead', {
    title: '二级统筹工单',
    parentSessionId: 'main',
    orcaRole: 'lead',
    section: null,
    phase: 'completed',
    userSendAt: null,
  });
  const w3 = f.task('w3', {
    kind: undefined,
    title: 'Worker · analyst · sub',
    orcaRole: 'worker',
    status: 'active',
    section: undefined,
    phase: undefined,
    parentSessionId: 'ticketLead',
    userSendAt: null,
  });
  f.rows.push(ticketLead, w3);
  f.messages = {
    ticketLead: [
      assigned('main'),
      {
        id: 'rep1',
        role: 'user',
        content: { orcaSource: 'worker', content: '已完成全部核查' },
        agentMeta: { origin: { kind: 'orca', senderSessionId: 'w3', leadSessionId: 'ticketLead', reportOutcome: 'done', reportSummary: '全部通过' } },
      },
    ],
    w3: [
      { id: 'w3-0', role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'ticketLead' } } },
    ],
  };
  f.queue = {
    ticketLead: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    w3: { active: false, phase: 'completed', queued_count: 0, queue: [] },
  };
  f.digest = {
    ticketLead: { phase: 'finished', orcaRole: 'lead', active: false, queued_count: 0, pending_question: null },
    w3: { phase: 'finished', active: false, queued_count: 0, pending_question: null },
  };
  await f.run('read');
  const res = await f.dismiss('main');
  assert.equal(res.mode, 'archived', 'Scenario B 3-level cascade must archive cleanly');
  assert.deepEqual(f.batches, [['ticketLead', 'main']], 'Scenario B must submit postorder [ticketLead, main] only');
  const after = await f.run('read');
  assert(!after.nodes.some(n => ['main', 'ticketLead', 'w3'].includes(n.sessionId)), 'Scenario B: all 3 nodes must disappear');
}

// Scenario B negative guards: failed/blocked/foreign Orca worker report in level-2 ticket MUST still block with CHILD_CONFLICT.
for (const badReport of ['failed', 'blocked', 'foreign']) {
  const f = setup();
  f.rows.splice(f.rows.indexOf(f.get('closed')), 1);
  const ticketLead = f.task('ticketLead', {
    title: '二级异常工单',
    parentSessionId: 'main',
    orcaRole: 'lead',
    section: null,
    phase: 'completed',
    userSendAt: null,
  });
  const w3 = f.task('w3', {
    kind: undefined,
    orcaRole: 'worker',
    status: 'active',
    section: undefined,
    phase: undefined,
    parentSessionId: 'ticketLead',
    userSendAt: null,
  });
  const foreignW = f.task('foreignW', {
    kind: undefined,
    orcaRole: 'worker',
    status: 'active',
    section: undefined,
    phase: undefined,
    parentSessionId: 'working',
    userSendAt: null,
  });
  f.rows.push(ticketLead, w3, foreignW);
  f.messages = {
    ticketLead: [
      assigned('main'),
      {
        id: 'rep-bad',
        role: 'user',
        content: { orcaSource: 'worker', content: '执行异常' },
        agentMeta: {
          origin: {
            kind: 'orca',
            senderSessionId: badReport === 'foreign' ? 'foreignW' : 'w3',
            reportOutcome: badReport === 'foreign' ? 'done' : badReport,
          },
        },
      },
    ],
    w3: [{ id: 'w3-0', role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'ticketLead' } } }],
    foreignW: [{ id: 'fw-0', role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'working' } } }],
  };
  f.queue = {
    ticketLead: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    w3: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    foreignW: { active: false, phase: 'completed', queued_count: 0, queue: [] },
  };
  f.digest = {
    ticketLead: { phase: 'finished', orcaRole: 'lead', active: false, queued_count: 0, pending_question: null },
    w3: { phase: 'finished', active: false, queued_count: 0, pending_question: null },
  };
  await f.run('read');
  const res = await f.dismiss('main');
  assert.deepEqual(f.batches, [], 'Scenario B bad report must zero-write: ' + badReport);
  assert.equal(res.code, 'UNVERIFIED', badReport);
  assert.equal(res.reason, 'CHILD_CONFLICT', badReport);
}

// Scenario C: Negative safety guards on live Orca lead's worker — running, queued, waiting, pinned,
// errored/stopped, or worker with running grandchild MUST hard-block with zero writes and precise reason.
for (const risk of ['running', 'queued', 'waiting', 'pinned', 'grandchildRunning', 'digestErrored', 'digestStopped']) {
  const f = setup();
  const lead = f.task('liveLead', {
    title: '活队长安全守卫',
    source: 'plugin',
    orcaRole: 'lead',
    section: 'inbox',
    phase: 'completed',
    unread: true,
    attention: true,
    userSendAt: null,
  });
  const w = f.task('liveW', {
    kind: undefined,
    title: 'Worker · guard · test',
    orcaRole: 'worker',
    status: 'active',
    section: undefined,
    phase: undefined,
    parentSessionId: 'liveLead',
    userSendAt: null,
    ...(risk === 'pinned' ? { pinned: true } : {}),
  });
  f.rows.push(lead, w);
  if (risk === 'grandchildRunning') {
    f.rows.push(f.task('grandRun', {
      title: '孙工单运行中',
      parentSessionId: 'liveW',
      phase: 'running',
      section: 'working',
      userSendAt: null,
    }));
  }
  f.messages = {
    liveLead: [{ id: 'm0', clientId: 'plugin-task:guard', role: 'user', content: '执行巡检' }],
    liveW: [{ id: 'w0', role: 'user', agentMeta: { origin: { kind: 'orca', senderSessionId: 'liveLead' } } }],
  };
  f.queue = {
    liveLead: { active: false, phase: 'completed', queued_count: 0, queue: [] },
    liveW: {
      active: risk === 'running',
      phase: risk === 'running' ? 'running' : risk === 'queued' ? 'queued' : risk === 'waiting' ? 'waiting' : 'completed',
      queued_count: risk === 'queued' ? 1 : 0,
      queue: risk === 'queued' ? [{ queued_message_id: 'q1', position: 0, consuming: false }] : [],
    },
  };
  f.digest = {
    liveLead: { phase: 'completed', orcaRole: 'lead', active: false, queued_count: 0, pending_question: null },
    liveW: {
      phase: risk === 'running' ? 'running'
        : risk === 'waiting' ? 'waiting-answer'
        : risk === 'digestErrored' ? 'errored'
        : risk === 'digestStopped' ? 'stopped'
        : 'finished',
      active: risk === 'running',
      queued_count: risk === 'queued' ? 1 : 0,
      pending_question: risk === 'waiting' ? '需要确认？' : null,
      pinned: risk === 'pinned',
      ...(risk === 'digestErrored' ? { error: 'Tool failed' } : {}),
    },
  };
  await f.run('read');
  const res = await f.dismiss('liveLead');
  assert.deepEqual(f.batches, [], 'Scenario C must zero-write: ' + risk);
  assert.equal(res.code, 'UNVERIFIED', risk);
  if (risk === 'pinned') assert.equal(res.reason, 'PINNED', risk);
  else if (risk === 'waiting') assert.equal(res.reason, 'PENDING_APPROVAL', risk);
  else if (risk === 'digestErrored' || risk === 'digestStopped') assert.equal(res.reason, 'CHILD_CONFLICT', risk);
  else assert.equal(res.reason, 'ACTIVE_CHILDREN', risk);
}
console.log('v3.18.1 live Orca lead & 3-level worker report PASS: Scenario A (3 modes), Scenario B (+3 bad-report guards), Scenario C (7 safety guards)');

// v3.18.2: Independent human root chat without userSendAt (detected via humanOpening) receiving a single
// cross-session handoff stays standalone in projectBranches & menuRoots with kind='session'.
{
  const f = setup();
  f.rows.splice(
    0,
    f.rows.length,
    f.task('senderMain', { title: '主对话甲', phase: 'idle', section: null, userSendAt: 100 }),
    f.task('humanMainB', { title: '主对话乙', phase: 'running', section: 'working', userSendAt: null }),
    f.task('subC', { title: '子工单丙', parentSessionId: 'humanMainB', phase: 'running', section: 'working', userSendAt: null }),
  );
  f.messages = {
    humanMainB: [
      { id: 'b-open', role: 'user', content: '人类首条消息' },
      { id: 'b-latest', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: 'senderMain' } }, content: '单向转交消息' },
    ],
    subC: [
      { id: 'c-open', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: 'humanMainB' } }, content: '派生子工单' },
    ],
  };
  const v = await f.run('read');
  const nodeB = v.nodes.find(n => n.sessionId === 'humanMainB');
  const nodeA = v.nodes.find(n => n.sessionId === 'senderMain');
  assert.ok(nodeB, 'humanMainB must remain visible');
  assert.equal(nodeB.kind, 'session', 'humanMainB must stay kind=session');
  assert.ok(!nodeA, 'senderMain must NOT be promoted onto canvas solely by one-way handoff to humanMainB');
  assert.ok(!v.links.some(([a, b]) => a === 'global-senderMain' && b === 'global-humanMainB'), 'No pseudo-parent edge senderMain -> humanMainB');
  assert.ok(v.links.some(([a, b]) => a === 'global-humanMainB' && b === 'global-subC'), 'humanMainB -> subC preserved');
  const roots = await f.menu();
  assert.deepEqual(roots.map(r => r.id), ['humanMainB'], 'menuRoots must expose humanMainB as a Tier-1 root');
}
console.log('v3.18.2 humanOpening single handoff isolation PASS: menuRoots & projectBranches keep Tier-1 main chat');
