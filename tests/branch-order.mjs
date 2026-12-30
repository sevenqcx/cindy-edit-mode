import assert from 'node:assert/strict';
import {globalCanvas,branchSummary,mergeRootOrder} from '../src/flow/globalCanvas.js';
const row=(id,createdAt,kind='ticket',phase='running')=>({id,sessionId:id,kind,phase,createdAt});
const nodes=[row('z',1,'session'),row('partner',2,'partner'),row('a',3,'session'),
  row('t2',6),row('t1',4),row('w2',7,'worker'),row('w1',5,'worker'),
  row('waiting',9,'worker','waiting'),row('stopped',8,'ticket','error')];
const links=[['z','w2'],['t1','waiting'],['z','t2'],['z','t1'],['t1','stopped'],['z','w1']];
const render=(saved=[],rows=nodes)=>globalCanvas({links,merges:[]},rows,new Set(['z','t1']),saved);
for (const sample of [nodes,[...nodes].reverse(),nodes.slice(3).concat(nodes.slice(0,3))]) {
  const view=render([],sample.map((n,i)=>({...n,lastActivityAt:3000-i})));
  assert.deepEqual(view.roots.map(n=>n.id),['z','partner','a']);
  assert.deepEqual(view.groups[0][1],['t1','w1','t2','w2']);
  assert.deepEqual(view.groups[0][2],['stopped','waiting']);
  const group=branchSummary(view.roots[0]);
  assert.equal(group.label,'2 个协同 · 2 个工单正在运行中');
  assert.match(group.detail,/下级待拍板/);
  assert.match(group.detail,/下级报错/);
  const nested=branchSummary(view.nodes.find(n=>n.id==='t1'));
  assert.equal(nested.label,'1 个协同 · 1 个工单');
  assert.equal(nested.detail,'1 路待拍板，1 路报错');
}
assert.deepEqual(render(['a','z','partner'],[row('latest',21),...nodes]).roots.map(n=>n.id),
  ['a','z','partner','latest']);
assert.deepEqual(mergeRootOrder(['a','hidden','z'],['z','a','partner']),['z','hidden','a','partner']);
assert.equal(branchSummary({children:nodes.slice(3,5)}).label,'2 个工单正在运行中');
assert.equal(branchSummary({children:nodes.slice(5,7)}).label,'2 个协同正在运行中');
console.log('Creation order, hidden slots, direct counts and deeper alerts PASS');
