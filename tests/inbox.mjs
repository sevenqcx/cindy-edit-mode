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
    if(tool==='list_tasks')return ok({tasks:rows.filter(r=>!r.orcaRole && r.status!=='archived' &&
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
