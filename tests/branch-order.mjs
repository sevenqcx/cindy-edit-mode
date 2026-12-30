import assert from 'node:assert/strict';
import {globalCanvas,branchSummary,mergeRootOrder,expandedParents,fitForest} from '../src/flow/globalCanvas.js';
const row=(id,createdAt,kind='ticket',phase='running')=>({id,sessionId:id,kind,phase,createdAt});
const nodes=[row('z',1,'session'),row('partner',2,'partner'),row('a',3,'session'),
  row('t2',6),row('t1',4),row('w2',7,'worker'),row('w1',5,'worker'),
  row('waiting',9,'worker','waiting'),row('stopped',8,'ticket','error')];
const links=[['z','w2'],['t1','waiting'],['z','t2'],['z','t1'],['t1','stopped'],['z','w1']];
const render=(saved=[],rows=nodes)=>globalCanvas({links,merges:[]},rows,new Set(['z','t1']),saved);
for (const sample of [nodes,[...nodes].reverse(),nodes.slice(3).concat(nodes.slice(0,3))]) {
  const view=render([],sample.map((n,i)=>({...n,lastActivityAt:3000-i})));
  assert.deepEqual(view.roots.map(n=>n.id),['partner','z','a']);
  assert.deepEqual(view.groups[1][1],['t1','w1','t2','w2']);
  assert.deepEqual(view.groups[1][2],['stopped','waiting']);
  const group=branchSummary(view.roots[1]);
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
assert.equal(branchSummary({children:nodes.slice(3,5)}).detail,'');
assert.equal(branchSummary({children:nodes.slice(5,7)}).label,'2 个协同正在运行中');
assert.equal(branchSummary({children:nodes.slice(5,7)}).detail,'');
// Three-level running chain: L1 and L2 both have hasActiveDescendants and full descendantCounts for unified single-line toggle, L3 is leaf.
{
  const l1=row('l1',1,'session','running'), l2=row('l2',2,'ticket','running'), l3=row('l3',3,'worker','running');
  l3.cardSummary='正在运行本地脚本';
  const v3=globalCanvas({links:[['l1','l2'],['l2','l3']],merges:[]},[l1,l2,l3],new Set(['l1','l2']));
  const n1=v3.nodes.find(x=>x.id==='l1'), n2=v3.nodes.find(x=>x.id==='l2'), n3=v3.nodes.find(x=>x.id==='l3');
  assert(n1.hasActiveDescendants && n2.hasActiveDescendants && !n3.hasActiveDescendants);
  assert.equal(n1.descendantCounts.total,2);
  assert.equal(n1.descendantCounts.running,2);
  assert.equal(n2.descendantCounts.total,1);
  assert.equal(n2.descendantCounts.running,1);
  assert.deepEqual({label:branchSummary(n1).label,detail:branchSummary(n1).detail},{label:'1 个工单正在运行中',detail:''});
  assert.deepEqual({label:branchSummary(n2).label,detail:branchSummary(n2).detail},{label:'1 个协同正在运行中',detail:''});
}
console.log('Creation order, hidden slots, direct counts and deeper alerts PASS');

const folded=new Set(['t1']);
assert.deepEqual([...expandedParents(links,folded)],['z']);
assert.deepEqual([...expandedParents([...links,['w1','extra']],folded)],['z','w1']);
assert.equal(globalCanvas({links,merges:[]},nodes,new Set()).nodes.length,3);
assert.equal(globalCanvas({links,merges:[]},nodes,expandedParents(links,new Set())).nodes.length,nodes.length);
assert.deepEqual(fitForest(0,0,100,100),null);
for(const [width,height,w,h] of [[1300,840,4536,946],[1400,850,682,2120],[1024,768,244,215]]) {
  const {scale,panX,panY}=fitForest(width,height,w,h);
  assert(scale>0 && scale<=1 && panX>=23 && panY>=23);
  assert(Math.abs(2*panX+scale*w-width)<0.01 && Math.abs(2*panY+scale*h-height)<0.01);
}
assert.match(branchSummary({children:[{...row('work',1,'ticket','done'),section:'working'}]}).detail,/进行中/);
for (const phase of ['running','queued']) for (const kind of ['partner','session']) {
  const parent={...row('p',1,kind,'done'),inbox:true};
  const child=row('c',2,'ticket',phase);
  const tree={links:[['p','c']],merges:[]};
  for (const folded of [new Set(),new Set(['p'])]) {
    const view=globalCanvas(tree,[parent,child],expandedParents(tree.links,folded));
    assert(view.roots[0].isCoordinating && view.roots[0].activeBranch);
    assert.equal(view.nodes.length,folded.size?1:2);
    assert.equal(parent.phase,'done');
    assert(!parent.isCoordinating);
  }
}
console.log('Both global views: full expansion, manual folds, active and queued branches, fit bounds and working badge PASS');
