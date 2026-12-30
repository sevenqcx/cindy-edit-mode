import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { humanizeToolAction } from '../src/flow/humanizer.js';
import { toolInput, summarizeFeed, visibleText } from '../src/flow/feedText.js';
import { createFlowEngine } from '../src/flow/flowEngine.js';

const view=readFileSync(new URL('../src/ui/flowView.js',import.meta.url),'utf8');
assert(view.includes('formatRoundLabel(roundCount, roundAtLeast, txt)'));
assert(view.includes('第 \x24{n} 轮'));
const actions=[
  ['functions.exec_command',{cmd:'npm run build && npm test'},'构建项目并运行测试'],
  ['Codex__apply_patch',{patch:'*** Update File: src/ui/flowView.js\n@@'},'修改 flowView.js'],
  ['acp.readFile',{filePath:'/tmp/目录/说明.md'},'读取 说明.md'],
  ['mcp__cindy_helper__call_tool',{name:'list_session_queue',args:{}},'核对排队顺序'],
  ['mcp__cindy__call_tool',{name:'ghost_call',args:{tool:'browser_screenshot',args:{}}},'截取页面预览'],
  ['mcp__browser__browser_click',{},'点击页面控件'],
  ['functions.exec',{code:'await tools.exec_command({cmd:"npm run lint"})'},'检查代码'],
  ['shell',{cmd:'rg -n "合流" src'},'搜索「合流」'],
  ['unknown',toolInput({arguments:'{"path":"src/index.ts"}'}),'处理 index.ts'],
  ['mcp__new__acp_x',{toolSummary:'对齐旁白和字幕时间码'},'对齐旁白和字幕时间码'],
  ['mcp__new__dark_moon',{},'调用 dark moon'],
  ['find_by_name',{query:'测试报告'},'搜索「测试报告」'],
];
for (const [name,args,action] of actions) {
  const result=humanizeToolAction(name,args);
  assert.equal(result.action,action,name);
  assert(!JSON.stringify(result).includes('推进当前任务'));
}
const assistant=text=>({kind:'assistant',text});
const steps={kind:'tools',count:12,steps:[{label:'修改 flowView.js'},{label:'运行测试'}]};
const summary=(phase,items,more={})=>summarizeFeed({phase,items,...more});
assert.equal(summary('running',[steps]),'正在修改 flowView.js，运行测试（已执行 12 步）');
assert.equal(summary('running',[assistant('已修复队列顺位。继续检查。'),steps]),'已修复队列顺位');
assert.equal(summary('running',[assistant('旧轮次已交付。'),{kind:'user'},steps]),summary('running',[steps]));
assert.equal(summary('done',[assistant('## 最终报告\n好的，**窄屏验收已通过**。详情见 /Users/demo/tmp/sensitive.txt。\n\x60\x60\x60js\nalert(1)\n\x60\x60\x60')]),'窄屏验收已通过');
assert.equal(summary('done',[assistant('修复完成。'),assistant('收到。')],{archived:true}),'修复完成');
assert.equal(summary('waiting',[],{pendingQuestion:'保留原始配音吗？'}),'待确认 · 保留原始配音吗');
assert.equal(summary('error',[{kind:'error',text:'EACCES：目录不可写。'}]),'目录不可写');
assert.equal(summary('blocked',[],{reason:'缺少原始素材。'}),'缺少原始素材');
assert.match(summary('done',[]),/暂无结论/);
assert.match(summary('running',[]),/尚无/);
for (const secret of ['Authorization: Bearer sampleSecret','api_key=sampleSecret','密码：sampleSecret','sk-test-1234567890','https://user:sampleSecret@example.org','access_token=sampleSecret']){
  assert(!visibleText(secret).includes(secret));
  const out=[summary('done',[assistant(secret)]),humanizeToolAction('strange',{toolSummary:secret}),
    humanizeToolAction('search',{query:secret}),humanizeToolAction('read_file',{path:'/tmp/'+secret})];
  assert(!/sampleSecret|1234567890/.test(JSON.stringify(out)));
}
const calls=[];
const engine=createFlowEngine({cindy:{host:{async call(_,name){
  calls.push(name);
  return {structuredContent:{messages:[
    {role:'tool_use',content:{name:'exec_command',input:{cmd:'npm test --token=sampleSecret'}}},
    {role:'tool_use',content:{name:'acp_edit_file',arguments:{path:'/work/src/view.js'}}},
    {role:'assistant',content:'权限核验完成。\n密码：sampleSecret'},
    {role:'user',content:'检查代码'}
  ]}};
}}}});
const {payload}=await engine.handleFlowNodeFeed({sessionId:'ticket'});
assert.equal(payload.roundCount,1);
assert.equal(payload.items.at(-1).latestShort,'运行测试');
assert.equal(payload.items.at(-1).steps[0].action,'修改 view.js');
assert(!JSON.stringify(payload).includes('sampleSecret'));
assert.deepEqual(calls,['get_chat_history']);
console.log('Local feed PASS: visible messages only, tool actions, summaries, privacy, unchanged round 1');
engine.handleHostEvent({name:'did-task-state-changed',data:{sessionId:'ticket',
  state:{phase:'blocked',blockedReason:'等待素材库授权，暂时无法读取。'}}});
const blocked=(await engine.handleFlowNodeFeed({sessionId:'ticket'})).payload;
assert.equal(summarizeFeed(blocked),'等待素材库授权，暂时无法读取');
assert.equal(summary('done',[assistant('已交付三份文件。授权码：654321')]),'已交付三份文件');
assert.equal(summary('running',[{kind:'tools',latestShort:'核对任务进度',count:1}]),'正在核对任务进度（已执行 1 步）');
assert.equal(humanizeToolAction('exec_command',{cmd:'cat /src/test.js'}).action,'读取文件 test.js');

// Synthetic credentials. Check the complete host payload, not just its collapsed label.
for (const tag of ['验证码','授权码','OTP','TOTP','otp_code','passcode','API_KEY','密码','Bearer',
  '令牌','verification code','短信码','密钥','access_token','two-factor OTP']) {
  for (const separator of ['：\n',': ',' =\r\n\n**','：\n\x60\x60\x60text\n']) {
    const text=tag+separator+'814263';
    assert(!visibleText(text).includes('814263'),tag);
    assert(!JSON.stringify(humanizeToolAction('unknown',{toolSummary:text})).includes('814263'));
    assert(!summary('done',[assistant(text)]).includes('814263'));
  }
}
for (const [cmd,action] of [
  ['git diff -- src/test.js','比对代码改动'],['ls /project/test','查看项目目录'],
  ['curl https://test.invalid','请求网络资源'],['npm run build && npm test','构建项目并运行测试'],
  ['node scripts/test-flow.mjs','运行测试'],['git status -- build/','检查工作区状态']
]) assert.equal(humanizeToolAction('exec_command',{cmd}).action,action);
for (const phase of ['blocked','error']) {
  assert.match(summary(phase,[assistant('已成功导出。')]),/未提供具体原因/);
}
const privacy=createFlowEngine({cindy:{host:{async call(){
  return {structuredContent:{messages:[
    {role:'tool_use',content:{name:'unknown',input:{toolSummary:'验证码：\n814263'}}},
    {role:'assistant',content:'授权码：\n814263'},
    {role:'user',content:'OTP 814263'}
  ]}};
}}}});
const all=await privacy.handleFlowNodeFeed({sessionId:'demo'});
assert(all.ok && all.payload.items.length===3);
assert(!JSON.stringify(all).includes('814263'));
console.log('Feed privacy, status and command regression PASS');
