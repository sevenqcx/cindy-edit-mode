import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createCardActivity,baseline} from '../src/flow/cardActivity.js';
import {branchSummary} from '../src/flow/globalCanvas.js';
import {humanizeToolAction} from '../src/flow/humanizer.js';
import {visibleText} from '../src/flow/feedText.js';

const manifest=JSON.parse(readFileSync(new URL('../plugin/ghost.json',import.meta.url)));
const schema=manifest.tools.find(x=>x.name==='flow_overview').parameters;
assert.equal(schema.properties.visible.items.type,'string');
assert.deepEqual(manifest.agent.hostTools,['history','control']);

const row=(id,phase='running')=>({sessionId:id,id:'global-'+id,phase,role:'校对字幕'});
const n=row('main');
for (const [field,secret] of [
  ['临时密码：请看下一行\nDemoFake123!',/DemoFake/],
  ['短信验证码：第一组\n123456，请勿转发',/123456/],
  ['验证码：\n123\n456',/123|456/],
  ['OTP: see below\r\n**１２**\n\n---\n34\n56, do not share',/１２|34|56/],
  ['token: copy the following\n\n~~~text\nDemoFake123!\n~~~',/DemoFake/],
]) {
  const text=field+'\n完成核验';
  assert.doesNotMatch(visibleText(text),secret);
  for (const phase of ['running','waiting','error','done']) {
    assert.equal(baseline(row('x',phase),{preview:text}),'完成核验');
  }
}
for (const action of ['正在处理新消息','已交付 · 待处理','正在统筹下级任务','统筹中','正在生成回复','正在生成回复…','上次运行已正常结束','运行已正常结束','推进当前任务','Generating response…','Generating response...']) {
  assert.equal(baseline(n,{action,preview:'**已对齐字幕**。下一步打包。'},{current_action_summary:action}),'已对齐字幕');
}
assert.equal(baseline(n,{action:'正在生成回复'},{current_action_summary:'正在读取报告'}),'正在读取报告');
assert.equal(baseline(row('a','waiting'),{pending_question:{question:'请选片头版本？'},preview:'无关'}),'请选片头版本');
assert.equal(baseline(row('a','error'),{error:{message:'错误：上传超时。'},preview:'无关'}),'上传超时');
assert.equal(baseline(row('a','done'),{action:'已结束',preview:'好的，**字幕已交付**。'}),'字幕已交付');
assert.equal(baseline(n,{preview:'验证码：\n\n526831\ntoken:\ndangerValue\n**已导出**'}),'已导出');
const history={
  main:[{role:'tool_use',content:{name:'edit_file',input:{path:'/project/styles.css'}}}],
  qa:[{role:'assistant',content:'正在生成回复'},{role:'assistant',content:'复验已开始。'}],
  fresh:[{role:'user'},{role:'assistant',content:'上一轮的输出'}],
  parent:[{role:'tool_use',content:{name:'read_file'}},{role:'assistant',content:'已派出两路核验。'}],
  done:[{role:'assistant',content:'**已打包**。'}],
};
let time=10000, calls=[], release;
const gate=new Promise(resolve=>release=resolve);
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const tools=new Map();
const a=createCardActivity({tools,now:()=>time,cache:new Map(),replies:new Map(),async read(tool,args){
  assert.equal(tool,'get_chat_history');
  assert.equal(args.limit,6);
  const [id]=args.session_ids;
  calls.push(id);
  await gate;
  return {ok:true,data:{messages:history[id]}};
}});
const nodes=[n,row('qa'),row('fresh'),{...row('parent'),isCoordinating:true},row('done','done'),row('hidden'),{...row('midParent'),hasActiveDescendants:true}];
nodes.forEach(x=>a.seed(x,''));
const get=()=>a.updates(nodes,[...nodes.slice(0,5).map(x=>x.id),'global-midParent','unknown']).map(r=>r.summary);
get(); get(); await tick();
assert.equal(calls.length,3);
release(); await tick();
get(); await tick();
assert.deepEqual(get().slice(0,5),['正在修改 styles.css','复验已开始','校对字幕','已派出两路核验','已打包']);
assert.deepEqual(calls.slice(0,5),Object.keys(history));
tools.set('main',{inFlight:true,updatedAt:time,human:humanizeToolAction('exec_command',{cmd:'npm test'})});
assert.equal(get()[0],'正在运行测试');
// A parent with active descendants never streams live tool executions on its own card.
tools.set('midParent',{inFlight:true,updatedAt:time,human:humanizeToolAction('exec_command',{cmd:'npm test'})});
assert.equal(a.seed({...row('midParent'),hasActiveDescendants:true},'统筹两路子工单'),'统筹两路子工单');
tools.get('main').inFlight=false;
a.message('main',{role:'assistant',content:'token:\ndangerValue\n通过全部测试。'});
assert.equal(get()[0],'通过全部测试');
// Parent branchSummary shows only concise counts/states, never copying child live activity text.
const mixedBranch=branchSummary({children:[{...n,cardSummary:get()[0]},row('x','error')]});
assert.doesNotMatch(mixedBranch.detail,/通过全部测试/);
assert.equal(mixedBranch.detail,'1 路报错，1 路运行中');
const allRunBranch=branchSummary({children:[{...n,cardSummary:get()[0]}]});
assert.equal(allRunBranch.label,'1 个工单正在运行中');
assert.equal(allRunBranch.detail,'');
a.message('main',{role:'user'});
assert.equal(get()[0],'校对字幕');
await tick();
time+=7000;
get();await tick();
assert.equal(calls.length,10);
assert(!calls.includes('hidden'));
console.log('Card activity PASS: template filtering, phases, privacy, live priority, turn boundary, visibility, concurrency and cache');
