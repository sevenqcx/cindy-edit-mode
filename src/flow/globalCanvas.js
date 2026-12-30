import {sentence} from './feedText.js';
import { overviewLayout } from './overview.js';

export const GLOBAL_KEY = '@overview';

// Shared refs are already deduplicated by companion and ref in the overview.
// Only count an unreferenced wait when it has no corresponding group.
export function approvalCount(node) {
  return node.pendingInteractions?.length ||
    Number(node.phase==='waiting' && !node.groupedApproval && !node.approvalGroup);
}

// Keep the source DAG flat. Shared descendants count once, even in diamonds.
export function globalCanvas(view, workers, expanded, saved = []) {
  const byId = new Map(workers.map(n => [n.id, {...n, children:[]}]));
  const incoming = new Set();
  const merges = new Set(view.merges.map(m => m.target));
  for (const [a,b] of view.links) {
    if (!byId.has(a) || !byId.has(b)) continue;
    byId.get(a).children.push(byId.get(b));
    incoming.add(b);
  }
  // The host returns inbox-priority order and may reorder every poll.
  // Never use activity, phase or arrival order as a creation timestamp.
  const created=n=>Number.isFinite(n.createdAt) && n.createdAt>0 ? n.createdAt : Infinity;
  const byCreation=(a,b)=>created(a)-created(b) ||
    (a.id<b.id?-1:a.id>b.id?1:0);
  for (const n of byId.values()) n.children.sort(byCreation);
  const custom = new Map(saved.map((id,i)=>[id,i]));
  const roots = [...byId.values()].filter(n=>!incoming.has(n.id) && n.canStandAlone!==false)
    .sort((a,b)=> (custom.get(a.id) ?? Infinity)-(custom.get(b.id) ?? Infinity) ||
      Number(b.kind==='partner')-Number(a.kind==='partner') || byCreation(a,b));
  const visible = new Set(roots);
  for (const n of visible) {
    const descendants = new Set(n.children);
    const counts = {running:0, waiting:0, queued:0, failed:0, needsFix:0, interrupted:0, stopped:0, done:0, merges:0};
    for (const child of descendants) {
      for (const sub of child.children) descendants.add(sub);
      const w = approvalCount(child);
      counts.waiting += w;
      if (w) { /* counted under waiting */ }
      else if (child.phase==='running' || (['idle','done'].includes(child.phase) && child.section==='working')) counts.running++;
      else if (child.phase==='queued') counts.queued++;
      else if (child.phase==='error') counts.failed++;
      else if (child.phase==='needs_fix') counts.needsFix++;
      else if (child.phase==='interrupted') counts.interrupted++;
      else if (child.phase==='stopped') counts.stopped++;
      else if (child.phase==='done') counts.done++;
      if (merges.has(child.sessionId)) counts.merges++;
    }
    const active=[...descendants].find(child=>['running','queued'].includes(child.phase));
    if (active) {
      n.hasActiveDescendants=true;
      // Promote the visible root only. Preserve the actual host phase for
      // history selection, approval actions and archive safety checks.
      if (!incoming.has(n.id)) {
        n.activeBranch=true;
        n.isCoordinating=true;
        n.branchGoal=sentence(active.role);
      }
    }
    n.descendantCounts = {...counts,total:descendants.size};
    if (expanded.has(n.id)) for (const child of n.children) visible.add(child);
  }
  const nodes = [...visible];
  const layout = overviewLayout(nodes,view.links.filter(([a])=>expanded.has(a)));
  // A merge may span nonadjacent roots. Combine overlapping ranges so that
  // expanding one never permutes the user's top row.
  const positions = new Map(roots.map((n,i)=>[n.id,i]));
  const groups = [];
  let end = -1;
  for (const rows of layout.groups) {
    if (positions.get(rows[0][0])>end) groups.push([]);
    const group = groups.at(-1);
    rows.forEach((row,i)=>{
      if (i) row.sort((a,b)=>byCreation(byId.get(a),byId.get(b)));
      for (const id of row) byId.get(id).depth=i+1;
      (group[i] ||= []).push(...row);
    });
    end=Math.max(end,...rows[0].map(id=>positions.get(id)));
    group[0].sort((a,b)=>positions.get(a)-positions.get(b));
  }
  return {...view,nodes,roots,groups,links:layout.links};
}

export function revealAncestors(id, links, expanded) {
  const frontier = new Set([id]);
  for (const child of frontier) {
    for (const [from,to] of links) if (to===child) {
      expanded.add(from);
      frontier.add(from);
    }
  }
}

// Keep the saved slots of temporarily hidden roots when another card moves.
export function mergeRootOrder(previous, visible) {
  const live=new Set(visible);
  let pos=0;
  const order=previous.map(id=>live.has(id)?visible[pos++]:id);
  return [...order,...visible.slice(pos)];
}

// One disclosure per parent. Count direct sessions once, not their subtrees.
// Ancestor alerts remain visible without inflating the number of siblings.
export function branchSummary(node,en=false) {
  const children=[...new Map(node.children.map(n=>[n.id,n])).values()];
  const workers=children.filter(n=>n.kind==='worker').length;
  const tickets=children.length-workers;
  const part=(n,zh,english)=>n ? (en ? n+' '+english+(n===1?'':'s') : n+' 个'+zh) : '';
  const kinds=[part(workers,'协同','worker'),part(tickets,'工单','ticket')].filter(Boolean).join(' · ');
  const counts=new Map();
  for (const n of children) {
    const phase=approvalCount(n)?'waiting':n.phase==='running' && n.isCoordinating?'coordinating':
      ['done','idle'].includes(n.phase) && (n.inbox || n.attention || n.unread || n.hasPendingTasks)?'pending':
      ['idle','done'].includes(n.phase) && n.section==='working'?'working':n.phase;
    counts.set(phase,(counts.get(phase)||0)+1);
  }
  const labels=[
    ['waiting','待拍板','awaiting review'],['error','报错','failed'],['needs_fix','待返修','need revision'],
    ['running','运行中','running'],['coordinating','统筹中','coordinating'],['queued','排队','queued'],
    ['pending','待处理','pending'],['working','进行中','working'],['done','已交付','delivered'],
    ['interrupted','已中断','interrupted'],['stopped','已停止','stopped'],['idle','空闲','idle']
  ];
  const states=labels.filter(([k])=>counts.has(k)).map(([k,zh,english])=>
    counts.get(k)+(en?' '+english:' 路'+zh));
  const dc=node.descendantCounts || {};
  const alerts=[];
  if (dc.waiting> (counts.get('waiting')||0)) alerts.push(en?'Review below':'下级待拍板');
  if (dc.failed> (counts.get('error')||0)) alerts.push(en?'Error below':'下级报错');
  if (dc.merges) alerts.push(en?dc.merges+' shared':dc.merges+' 项合流');
  const workingCount=(counts.get('running')||0)+(counts.get('coordinating')||0);
  const running=workingCount===children.length;
  const detail=running ? '' : states.join(en?', ':'，');
  const suffix=running ? (en?' running':'正在运行中') : '';
  return {label:kinds+suffix,kinds,suffix,
    detail:[...alerts,detail].filter(Boolean).join(' · '),live:running || counts.has('queued') || workingCount>0};
}

// Each global view tracks the exceptions to full expansion, never a snapshot of
// today's parents. New branches therefore open without disturbing a fold.
export function expandedParents(links,folded) {
  return new Set(links.map(([from])=>from).filter(id=>!folded.has(id)));
}

export function fitForest(width,height,contentWidth,contentHeight,dock=false) {
  if (![width,height,contentWidth,contentHeight].every(n=>Number.isFinite(n) && n>0)) return null;
  const pad=Math.min(24,width/12,height/12);
  const usable=height-(dock?Math.min(52,height/5):0);
  const scale=Math.min(1,(width-2*pad)/contentWidth,(usable-2*pad)/contentHeight);
  return {scale,panX:(width-contentWidth*scale)/2,panY:(usable-contentHeight*scale)/2};
}
