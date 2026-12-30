import assert from 'node:assert/strict';
import { createFlowEngine } from '../src/flow/flowEngine.js';

// Host field shapes only. IDs, titles and message bodies are synthetic.
const root='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const job='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
const child='cccccccc-cccc-cccc-cccc-cccccccccccc';
let seq=0;
function turn(content,agentMeta) {
  const id='msg-'+(++seq);
  return {id,clientId:id,createdAt:new Date(1798500000000+seq*1000).toISOString(),role:'user',content,agentMeta};
}
const human=()=>turn({text:'同样的追问'},{
  uuid:'test',sdkSessionId:'demo',delivery:'turn',autoReviewUserText:'同样的追问'
});
const request=(meta={})=>turn('调整时间码',{origin:{kind:'session',senderSessionId:root},...meta});
const delegated=()=>request({autoReviewUserText:{kind:'agent-request',request:{sessionId:root,plainBody:true,delegatedText:'调整时间码'}}});
const orca=(source,delivery='turn')=>turn({orcaSource:source,content:'补查第二场'},{
  origin:{kind:'orca',senderSessionId:source==='lead'?root:child},delivery,
  autoReviewUserText:{kind:'delegated-continuation'}
});
const noise=()=>[
  turn('本次工作已完成',{origin:{kind:'session',senderSessionId:child,dispatchReceipt:{status:'done'}},
    autoReviewUserText:{kind:'agent-request',request:{sessionId:root,plainBody:true}}}),
  turn('每小时检查',{origin:{kind:'scheduler',scheduleId:'schedule'},autoReviewUserText:{kind:'scheduled-continuation'}}),
  turn('定时任务',{origin:{kind:'scheduler'},autoReviewUserText:'定时任务'}),
  turn('回执',{receipt_status:'done',autoReviewUserText:'回执'}),
  turn('receipt_status: "done"\n检查结束',{autoReviewUserText:'检查结束'}),
  turn('自动审核',{autoReviewUserText:{request:{sessionId:root,title:'审批'}}}),
  turn('续跑',{autoReviewUserText:{kind:'delegated-continuation',interrupted:true}}),
  turn('子任务反馈',{origin:{kind:'subagent',conversationId:child},autoReviewUserText:'反馈'}),
  turn('报告',{origin:{kind:'orca',reportOutcome:'done',reportSummary:'报告'}}),
  orca('worker'),orca('worker','steer'),
];
const messages=new Map([[root,[human()]],[job,[delegated()]]]);
const sessions=[{id:root,title:'主对话',orcaRole:'lead'},{id:job,title:'工单',parentSessionId:root}].map(t=>({
  ...t,kind:'task',source:'desktop',phase:'running',status:'active',lastActivityAt:'2026-12-30T02:00:00Z'
}));
const engine=createFlowEngine({cindy:{host:{async call(_,name,args){
  const res=structuredContent=>({structuredContent});
  const sid=args.session_ids?.[0] || args.session_id;
  if(name==='list_tasks') return res({tasks:sessions});
  if(name==='list_sessions') return res({sessions});
  if(name==='get_task_digest') return res({session_id:sid,phase:'running'});
  if(name==='list_session_queue')return res({session_id:sid,queued_count:0,queue:[]});
  if(name==='get_chat_history'){
    const all=(messages.get(sid)||[]).slice();
    if(args.order!=='asc')all.reverse();
    return res({messages:all.slice(0,args.limit),hasMore:all.length>args.limit});
  }
  throw Error(name);
}}}});
const snapshot=async()=> (await engine.handleFlowSnapshot({sessionId:root,forceRefresh:true})).payload;
const feed=async sid=>(await engine.handleFlowNodeFeed({sessionId:sid,force:true})).payload;
const overview=async()=> (await engine.handleFlowOverview({action:'read',force:true})).payload;
const card=(snap,sid)=>[...(snap.workers||[]),...(snap.nodes||[])].find(n=>n.sessionId===sid);
const first=await snapshot();
assert.equal(first.lead.roundCount,1);
assert.equal(card(first,job).roundCount,1);
messages.get(root).push(...noise(),...Array.from({length:7},human));
messages.get(job).push(...noise(),human(),request({autoReviewUserText:'追问'}),
  turn('旧派单',{autoReviewUserText:{request:{delegatedText:'补查'}}}),
  orca('lead'),orca('lead','steer'),request({autoReviewUserText:{kind:'agent-request'}}));
for (const sessionId of [root,job]) engine.handleHostEvent({name:'did-message-created',data:{sessionId,role:'user'}});
const next=await snapshot();
assert.equal(next.lead.roundCount,8);
assert.equal(card(next,job).roundCount,7);
assert.equal((await feed(root)).roundCount,8);
assert.equal((await feed(job)).roundCount,7);
const global=await overview();
assert.equal(card(global,root).roundCount,8);
assert.equal(card(global,job).roundCount,7);
assert.equal((await snapshot()).lead.roundCount,8);
messages.get(root).push(human());
engine.handleHostEvent({name:'did-message-created',data:{sessionId:root,role:'user'}});
assert.equal((await snapshot()).lead.roundCount,9);
console.log('Real turn shapes PASS: first round, 8→9 human, 7 ticket, legacy request, scheduled inputs, receipts and Orca direction');

// The last user-shaped input is not proof of ticket ownership. Use the first
// verified assignment even when the session index omits parentSessionId.
delete sessions[1].parentSessionId;
const base=[delegated(),human(),delegated(),delegated()];
for (const [last,count] of [
  [turn('已完成',{origin:{kind:'session',senderSessionId:child,dispatchReceipt:{status:'done'}}}),4],
  [orca('worker'),4],
  [human(),5]
]) {
  messages.set(job,[...base,last]);
  engine.handleHostEvent({name:'did-message-created',data:{sessionId:job,role:'user'}});
  const v=await overview();
  assert.equal(card(v,job).kind,'ticket');
  assert.equal(card(v,job).roundCount,count);
  assert.equal(v.links.filter(([a,b])=>a==='global-'+root && b==='global-'+job).length,1);
  assert.equal(v.merges.length,0);
  assert.equal((await feed(job)).roundCount,count);
}
console.log('Parentless ticket PASS: historical first assignment, receipt, Worker report and human follow-up');
