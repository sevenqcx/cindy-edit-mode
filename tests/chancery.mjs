import assert from 'node:assert/strict';
import fs from 'node:fs';
import { serveChancery } from '../src/main/chanceryBridge.js';

const file = path => fs.readFileSync(new URL('../plugin/'+path,import.meta.url),'utf8');
const manifest = JSON.parse(file('ghost.json'));
assert.equal(manifest.mainView.title,'中书省');
assert.deepEqual(manifest.agent.hostTools,['history','control']);
assert.equal(manifest.mcpApps.ui.resources[0].file,'ui/studio.html');
const html = file(manifest.mainView.html);
assert.match(html,/name="color-scheme" content="light dark"/);
assert.doesNotMatch(html,/wf-scope|flow-task-btn|studio-mode-switch|doc-popover/);
const studioHtml = file(manifest.mcpApps.ui.resources[0].file);
assert.match(studioHtml,/class="studio-page"/);
assert.match(studioHtml,/name="color-scheme" content="light dark"/);
for (const path of ['ui/chancery.js','ui/chancery.css',manifest.mainView.navIcon]) assert(file(path).length);
const chanceryCss = file('ui/chancery.css');
const studioCss = file('ui/studio.css');
for (const css of [chanceryCss, studioCss]) {
  assert.match(css,/\.flow-canvas-shell[^{]*\{[^}]*background-color:transparent;background-image:none/);
  assert.match(css,/\.topbar[^{]*\{[^}]*background:transparent/);
  assert.doesNotMatch(css,/flow-canvas-dot|radial-gradient\(var\(--flow-canvas-dot\)/);
}
assert.match(chanceryCss,/body \.topbar\{[^}]*background:transparent;border-bottom-color:transparent/);
assert.doesNotMatch(chanceryCss,/html,body\{[^}]*background[^;]*!important/);
assert.match(studioCss,/html\.studio-page,html\.studio-page body\{background-color:transparent;background-image:none\}/);
for (const token of ['#3B3472','#5655D6','#DDD6FE','#99A1FF','stroke-width="1.7"','stroke-width="2.2"'])
  assert(file(manifest.mainView.navIcon).includes(token));
assert.match(file(manifest.mainView.navIcon),/prefers-color-scheme: dark/);

const replies=[], channel={postMessage:m=>replies.push(m)};
let calls=0;
serveChancery({async handleFlowOverview(){ calls++; return {ok:true,payload:{changed:true}}; }},channel);
const send = (tool, args, id='a'.repeat(32))=>channel.onmessage({data:{type:'request',id,tool,args}});
for (const tool of ['studio_write','flow_launch_team','constructor','__proto__']) await send(tool,{});
await send('flow_overview',{action:'delete'});
await send('flow_overview',{action:'cancel'},'');
assert.equal(replies.length,0);
await Promise.all([1,2,3].map(()=>send('flow_overview',{action:'cancel'})));
assert.equal(calls,1);
assert.equal(replies.filter(m=>m.type==='reply' && m.payload.changed).length,1);
console.log('Chancery manifest, assets, RPC allowlist and duplicate suppression PASS');
