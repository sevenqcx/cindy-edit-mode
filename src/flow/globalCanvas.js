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
  const rank = new Map(view.groups.flatMap(rows=>rows[0]).map((id,i)=>[id,i]));
  const custom = new Map(saved.map((id,i)=>[id,i]));
  // Explicit drags take precedence, including after relocking. Unranked
  // roots retain the original group order within each kind.
  const roots = [...byId.values()].filter(n=>!incoming.has(n.id))
    .sort((a,b)=> (custom.get(a.id) ?? Infinity)-(custom.get(b.id) ?? Infinity)
      || Number(b.kind==='partner')-Number(a.kind==='partner')
      || (rank.get(a.id) ?? Infinity)-(rank.get(b.id) ?? Infinity));
  const visible = new Set(roots);
  for (const n of visible) {
    const descendants = new Set(n.children);
    const counts = {waiting:0, failed:0, merges:0};
    for (const child of descendants) {
      for (const sub of child.children) descendants.add(sub);
      counts.waiting += approvalCount(child);
      if (['error','needs_fix'].includes(child.phase)) counts.failed++;
      if (merges.has(child.sessionId)) counts.merges++;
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
