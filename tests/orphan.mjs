import assert from 'node:assert/strict';
import {createFlowEngine} from '../src/flow/flowEngine.js';
import {createDismissStore} from '../src/flow/dismissStore.js';

async function scenario(risk) {
  const writes=[];
  const worker={id:'w',title:'Worker',status:'active',source:'desktop',orcaRole:'worker',
    lastActivityAt:1000,queuedCount:0};
  const sessions=[worker];
  if(risk.startsWith('page'))sessions.push({id:'quiet',status:'active',source:'desktop'});
  const parent={id:'p',status:'archived',source:'desktop',lastActivityAt:800};
  if (['archived','parentBusy','parentUnknown','live'].includes(risk)) sessions.push({...parent,status:risk==='live'?'active':'archived'});
  if (risk==='child') sessions.push({...worker,id:'kid',parentSessionId:'w'});
  if (risk==='conflict') worker.parentSessionId='other';
  if (risk==='canonical') worker.companion={id:'co',role:'canonical'};
  if (risk==='pending') worker.companion={id:'co',role:'clone'};
  if (risk==='ticket'||risk.startsWith('moved')) {worker.section='inbox';delete worker.orcaRole;worker.kind='task';worker.phase='failed';}
  if(risk==='noSource')delete worker.source;
  if(risk==='remoteSource')worker.source='remote';
  if(risk==='missingCompanion')worker.companion={id:'missing',role:'clone'};
  if(risk==='unknownChild')sessions.push({...worker,id:'other'});
  let late=false,listing=0;
  const cindy={companions:{list:async()=>{
    if(risk==='approvalUnavailable') throw Error();
    return {companions:[{id:'co',interactions:[{ref:'q',kind:'permission'}]}]};
  }},host:{async call(_,name,args){
    const id=args.session_id || args.session_ids?.[0];
    const ok=data=>({structuredContent:{ok:true,...data}});
    const fail=errorCode=>({isError:true,content:[{type:'text',text:JSON.stringify({ok:false,errorCode})}]});
    if(name==='list_sessions')return ok({sessions,partial:risk==='partial'});
    if(name==='list_tasks' && risk.startsWith('page') && !args.origin_session_id) {
      if(args.cursor && risk!=='pageRepeat')return ok({tasks:[]});
      return ok({tasks:[{id:'quiet',kind:'task',phase:'idle'}],truncated:true,hasMore:true,
        totalMatching:risk==='pageShort'?2:1,partial:risk==='pagePartial',
        nextCursor:risk==='pageMissing'?undefined:'second'});
    }
    if(name==='list_tasks' && risk.startsWith('moved') && !args.origin_session_id) {
      const changed=++listing>=(risk==='movedLate'?3:2);
      return ok({tasks:!changed?[worker]:risk==='movedAbsent'?[]:
        [{...worker,section:risk==='movedHandled'?'handled':'snoozed'}]});
    }
    if(name==='list_tasks')return ok({tasks:args.origin_session_id ?
      ((risk==='hiddenChild'||late)?[{id:'nested',phase:'running'}]:[]) : risk==='ticket'?[worker]:[]});
    if(name==='get_chat_history')return ok({cloud_incomplete:risk==='cloud',cloud_failed:risk==='failedCloud',messages:risk==='unknown'||id==='other'?[]:[{id:'m',role:'user',
      agentMeta:{origin:{kind:'session',senderSessionId:'p'}}}]});
    if(name==='list_session_queue')return ok({session_id:id,active:risk==='running',
      phase:risk==='stopped'?'stopped':'error',queued_count:risk==='queue'?1:0,
      queue:risk==='queue'?[{queued_message_id:'a',position:0}]:[]});
    if(name==='get_task_digest'){
      if(id==='p' && risk==='lateChild')sessions.push({...worker,id:'late',parentSessionId:'w'});
      if(id==='p' && risk==='lateTask')late=true;
      if(id==='p') return ['archived','parentBusy','parentUnknown'].includes(risk)?
        ok({session_id:id,phase:'finished',tool_in_flight:risk==='parentBusy',
          queued_count:risk==='parentUnknown'?null:0,pending_question:null}):
        risk==='denied'?fail('HISTORY_SCOPE_DENIED'):risk==='liveDigest'?ok({session_id:id,phase:'idle'}):fail('NOT_FOUND');
      return ok({session_id:id,device:risk==='remoteDigest'?'other':null,queued_count:risk==='digestQueue'?1:0,
        phase:risk==='digestRun'?'running':risk==='stopped'?'stopped':'errored',
        pending_question:risk==='ask'?'ready?':null, tool_in_flight:risk==='tool'});
    }
    if(name==='complete_sessions'){
      writes.push(id);
      if(risk==='reject')return fail('PRECONDITION_FAILED');
      return ok({count:1,changed:[{session_id:id,mode:risk==='handled'?'handled':'archived'}]});
    }
    throw Error(name);
  }}};
  const engine=createFlowEngine({cindy,isVisible:()=>risk==='visible'});
  engine.updateForegroundSession(risk==='current'?'w':'fg','');
  const run=async args=>(await engine.handleFlowOverview(args)).payload;
  const view=await run({action:'read'});
  if(risk==='stopped'){assert(!view.nodes.some(x=>x.sessionId==='w'));assert.deepEqual(writes,[]);return;}
  if(!risk.startsWith('page') && !['partial','cloud','failedCloud'].includes(risk))assert(view.nodes.some(x=>x.sessionId==='w'),risk);
  assert.deepEqual(writes,[]);
  const receipt=await run({action:'dismiss',target:'w',id:risk==='stale'?'999':'1000'});
  const allowed=['gone','archived','ticket','handled','reject','pageValid'].includes(risk);
  assert.deepEqual(writes,allowed?['w']:[],risk);
  assert.equal(receipt.mode,!allowed || risk==='reject'?undefined:risk==='handled'?'handled':'archived',risk);
}
for(const risk of ['gone','archived','ticket','stopped','handled','reject','live','liveDigest','child','hiddenChild',
  'conflict','canonical','pending','approvalUnavailable','unknown','running','queue','denied','digestQueue','digestRun',
  'ask','tool','visible','current','stale','noSource','remoteSource','remoteDigest','missingCompanion',
  'unknownChild','lateChild','lateTask','partial','cloud','failedCloud','parentBusy','parentUnknown','pageValid','pageShort','pageRepeat','pageMissing','pagePartial','movedAbsent','movedHandled','movedSnoozed','movedLate'])await scenario(risk);

let kv={other:'keep',globalCanvasV1:'corrupt'};
const engine=()=>createFlowEngine({fetch:async(url,opts)=>{
  assert.equal(url,'/kv');
  if(opts) kv=JSON.parse(opts.body);
  return Response.json(kv);
}});
const record=s=>createDismissStore({storage:null}).dismissNode('@overview',
  {id:'global-'+s,sessionId:s,phase:'error',kind:'worker'},10,null,true);
const open=()=>{const e=engine();return async canvas=>(await e.handleFlowOverview({action:'canvas',canvas})).payload;};
const run=open();
await run({migrate:'main',dismissed:{'global-a':record('a')},order:['global-b','global-a']});
await Promise.all([run({dismissed:{'global-a':{...record('a'),restored:true}}}),
  run({migrate:'sidebar',dismissed:{'global-a':record('a'),'global-b':record('b')},order:['global-a']})]);
await run({observed:{'global-a':10},dismissed:{'global-a':record('a')}});
const state=await open()();
assert.equal(state.dismissed['global-a'].restored,true);
assert.equal(state.dismissed['global-b'].id,'global-b');
assert.deepEqual(state.order,['global-b','global-a']);
assert.equal(kv.other,'keep');
console.log('Orphan dismissal (46 scenarios), migration, concurrent edits, corruption and cold read PASS');

// v3.17.5: Unrelated noisy events / companion heartbeats / unrelated ui-consumers must NOT
// break orphan dismissal, while target/parent events, dropped queue, transient target visibility,
// and real non-heartbeat companion pending approvals MUST hard-block with zero writes.
for (const mode of ['unrelatedNoise', 'targetEvent', 'parentEvent', 'dropped', 'targetVisible', 'companionApproval']) {
  const writes = [];
  const worker = { id: 'w', title: 'Worker', status: 'active', source: 'desktop', orcaRole: 'worker', lastActivityAt: 1000, queuedCount: 0 };
  if (mode === 'companionApproval') worker.companion = { id: 'co', role: 'clone' };
  const sessions = [worker, { id: 'p', status: 'archived', source: 'desktop', lastActivityAt: 800 }];
  let interactions = [];
  let visibleSeq = 0;
  const visibleRev = new Map();
  let visibleSet = new Set();
  const touchVis = (sid, on) => {
    const had = visibleSet.has(sid);
    if (on) visibleSet.add(sid); else visibleSet.delete(sid);
    if (had !== on) visibleRev.set(sid, ++visibleSeq);
  };
  let injected = false;
  let engine;
  const cindy = {
    companions: { list: async () => ({ companions: [{ id: 'co', interactions }] }) },
    host: {
      async call(_, name, args) {
        const id = args.session_id || args.session_ids?.[0];
        const ok = data => ({ structuredContent: { ok: true, ...data } });
        if (name === 'get_task_digest' && id === 'p' && !injected) {
          injected = true;
          if (mode === 'unrelatedNoise') {
            for (const bg of ['bg1', 'bg2', 'bg3']) {
              engine.handleHostEvent({ type: 'event', name: 'did-tool-execution', data: { sessionId: bg, eventType: 'tool_use' } });
              engine.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: bg, role: 'assistant' } });
              engine.handleHostEvent({ type: 'event', name: 'did-task-state-changed', data: { sessionId: bg, state: { phase: 'running' } } });
              touchVis(bg, true);
            }
            engine.handleCompanionsChanged({ type: 'companions-changed', reason: 'heartbeat', seq: 1 });
          } else if (mode === 'targetEvent') {
            engine.handleHostEvent({ type: 'event', name: 'did-message-created', data: { sessionId: 'w', role: 'user' } });
          } else if (mode === 'parentEvent') {
            engine.handleHostEvent({ type: 'event', name: 'did-session-updated', data: { sessionId: 'p' } });
          } else if (mode === 'dropped') {
            engine.handleHostEvent({ type: 'event', dropped: 1, name: 'did-tool-execution', data: { sessionId: 'bg1' } });
          } else if (mode === 'targetVisible') {
            touchVis('w', true);
            touchVis('w', false);
          } else if (mode === 'companionApproval') {
            interactions = [{ ref: 'q-new', kind: 'permission' }];
            engine.handleCompanionsChanged({ type: 'companions-changed', reason: 'interaction_created', seq: 2 });
          }
        }
        if (name === 'list_sessions') return ok({ sessions });
        if (name === 'list_tasks') return ok({ tasks: [] });
        if (name === 'get_chat_history') return ok({ messages: [{ id: 'm', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: 'p' } } }] });
        if (name === 'list_session_queue') return ok({ session_id: id, active: false, phase: 'error', queued_count: 0, queue: [] });
        if (name === 'get_task_digest') {
          if (id === 'p') return ok({ session_id: id, phase: 'finished', queued_count: 0, pending_question: null });
          return ok({ session_id: id, queued_count: 0, phase: 'errored', pending_question: null });
        }
        if (name === 'complete_sessions') {
          writes.push(id);
          return ok({ count: 1, changed: [{ session_id: id, mode: 'archived' }] });
        }
        throw Error(name);
      },
    },
  };
  engine = createFlowEngine({
    cindy,
    isVisible: id => visibleSet.has(id),
    visibleSeq: () => visibleSeq,
    visibleRevisionFor: id => visibleRev.get(id) || 0,
    visibleEvictedSeq: () => 0,
  });
  engine.updateForegroundSession('fg', '');
  await engine.handleFlowOverview({ action: 'read' });
  const receipt = (await engine.handleFlowOverview({ action: 'dismiss', target: 'w', id: '1000' })).payload;
  if (mode === 'unrelatedNoise') {
    assert.equal(receipt.mode, 'archived', mode);
    assert.deepEqual(writes, ['w'], mode);
  } else {
    assert.equal(receipt.mode, undefined, mode);
    assert.deepEqual(writes, [], mode);
  }
}
console.log('v3.17.5 orphan scoped epoch PASS: unrelated noise allowed; target/parent/dropped/visibility/companion blocked');
