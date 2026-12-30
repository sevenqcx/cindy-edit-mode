import assert from 'node:assert/strict';
import {createFlowEngine} from '../src/flow/flowEngine.js';
import {createDismissStore} from '../src/flow/dismissStore.js';

async function scenario(risk) {
  const writes=[];
  const worker={id:'w',title:'Worker',status:'active',source:'desktop',orcaRole:'worker',
    lastActivityAt:1000,queuedCount:0};
  const sessions=[worker];
  const parent={id:'p',status:'archived',source:'desktop',lastActivityAt:800};
  if (risk==='archived' || risk==='live') sessions.push({...parent,status:risk==='live'?'active':'archived'});
  if (risk==='child') sessions.push({...worker,id:'kid',parentSessionId:'w'});
  if (risk==='conflict') worker.parentSessionId='other';
  if (risk==='canonical') worker.companion={id:'co',role:'canonical'};
  if (risk==='pending') worker.companion={id:'co',role:'clone'};
  if (risk==='ticket') {delete worker.orcaRole;worker.kind='task';worker.phase='failed';}
  const cindy={companions:{list:async()=>{
    if(risk==='approvalUnavailable') throw Error();
    return {companions:[{id:'co',interactions:[{ref:'q',kind:'permission'}]}]};
  }},host:{async call(_,name,args){
    const id=args.session_id || args.session_ids?.[0];
    const ok=data=>({structuredContent:{ok:true,...data}});
    const fail=errorCode=>({isError:true,content:[{type:'text',text:JSON.stringify({ok:false,errorCode})}]});
    if(name==='list_sessions')return ok({sessions});
    if(name==='list_tasks')return ok({tasks:args.origin_session_id ?
      (risk==='hiddenChild'?[{id:'nested',phase:'running'}]:[]) : risk==='ticket'?[worker]:[]});
    if(name==='get_chat_history')return ok({messages:risk==='unknown'?[]:[{id:'m',role:'user',
      agentMeta:{origin:{kind:'session',senderSessionId:'p'}}}]});
    if(name==='list_session_queue')return ok({session_id:id,active:risk==='running',
      phase:risk==='stopped'?'stopped':'error',queued_count:risk==='queue'?1:0,
      queue:risk==='queue'?[{queued_message_id:'a',position:0}]:[]});
    if(name==='get_task_digest'){
      if(id==='p') return risk==='archived'?ok({session_id:id,phase:'finished'}):
        risk==='denied'?fail('HISTORY_SCOPE_DENIED'):risk==='liveDigest'?ok({session_id:id,phase:'idle'}):fail('NOT_FOUND');
      return ok({session_id:id,queued_count:risk==='digestQueue'?1:0,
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
  assert(view.nodes.some(x=>x.sessionId==='w'),risk);
  assert.deepEqual(writes,[]);
  const receipt=await run({action:'dismiss',target:'w',id:risk==='stale'?'999':'1000'});
  const allowed=['gone','archived','ticket','stopped','handled','reject'].includes(risk);
  assert.deepEqual(writes,allowed?['w']:[],risk);
  assert.equal(receipt.mode,!allowed || risk==='reject'?undefined:risk==='handled'?'handled':'archived',risk);
}
for(const risk of ['gone','archived','ticket','stopped','handled','reject','live','liveDigest','child','hiddenChild',
  'conflict','canonical','pending','approvalUnavailable','unknown','running','queue','denied','digestQueue','digestRun',
  'ask','tool','visible','current','stale'])await scenario(risk);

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
const state=await open()();
assert.equal(state.dismissed['global-a'].restored,true);
assert.equal(state.dismissed['global-b'].id,'global-b');
assert.deepEqual(state.order,['global-b','global-a']);
assert.equal(kv.other,'keep');
console.log('Orphan dismissal (25 scenarios), migration, concurrent edits, corruption and cold read PASS');
