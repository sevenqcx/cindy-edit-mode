// The host classifies inbox visibility independently of runtime phase.
// Never infer ownership from a title, working directory or creator alone.
export const ownerId=t=>t?.companion?.id || t?.ownerBotId || '';
export const excluded=t=>['archived','handled','snoozed'].includes(t?.section) ||
  t?.archived || t?.handled || t?.snoozed || !!t?.snoozedUntil;
export const listed=t=>!excluded(t) && (['inbox','working','needs_attention'].includes(t.section) ||
  t.attention===true || t.unread===true);

export function groupOwners(index,nodes,active,edges,shared) {
  const roots=new Map();
  for (const [id,t] of index) {
    if (nodes.get(id).kind!=='partner' || !ownerId(t)) continue;
    const old=roots.get(ownerId(t));
    if (!old || t.companion?.role==='canonical') roots.set(ownerId(t),id);
  }
  // Shared approvals belong on the matching canonical card exactly once.
  for (const [owner,refs] of shared) {
    const id=roots.get(owner);
    if (!id) continue;
    const root=nodes.get(id);
    root.pendingInteractions.push(...refs.values());
    root.phase='waiting';
    root.groupedApproval=false;
    active.add(id);
    shared.delete(owner);
  }
  const children=new Set(edges.map(([,child])=>child));
  for (const id of active) {
    const t=index.get(id), n=nodes.get(id);
    const rootId=roots.get(ownerId(t));
    if (!rootId || id===rootId || n.kind==='partner' || children.has(n.id)) continue;
    const root=nodes.get(rootId);
    edges.push([root.id,n.id]);
    n.ownedTask=true;
    active.add(rootId);
    if (['idle','done'].includes(root.phase)) {
      if (['running','queued'].includes(n.phase)) {
        root.phase=n.phase;
        root.isCoordinating=true;
      } else root.hasPendingTasks=true;
    }
  }
}

// Use the unfiltered DAG in the session switcher. A coordinating ancestor
// does not add a second running task for a single live grandchild.
export function menuRoots(view,current) {
  const byId=new Map(view.nodes.map(n=>[n.id,n]));
  const children=new Map(), nested=new Set();
  for (const [parent,child] of view.links) {
    if (!children.has(parent)) children.set(parent,new Set());
    children.get(parent).add(child);
    nested.add(child);
  }
  const roots=[];
  for (const n of byId.values()) {
    if (nested.has(n.id) || !n.sessionId || n.kind==='worker') continue;
    const ids=new Set([n.id]);
    let activeChildCount=0, pendingCount=0, selected=false;
    for (const id of ids) {
      const row=byId.get(id);
      if (!row) continue;
      if (row.sessionId===current) selected=true;
      for (const child of children.get(id)||[]) ids.add(child);
      if (!row.isCoordinating && ['running','queued','waiting'].includes(row.phase)) {
        if (row!==n) activeChildCount++;
      } else if (row.inbox || row.attention || row.unread || row.section==='needs_attention' ||
          ['error','needs_fix','interrupted','stopped'].includes(row.phase)) pendingCount++;
    }
    roots.push({id:n.sessionId,title:n.role,isPartner:n.kind==='partner',sessionUrl:n.sessionUrl,
      isLocal:true,deviceId:'local',workingDir:n.workingDir || '',activeChildCount,pendingCount,
      selected,hasCollab:activeChildCount>0,phase:n.phase,section:n.section});
  }
  return roots;
}
