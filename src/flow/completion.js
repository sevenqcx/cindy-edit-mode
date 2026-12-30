// Shared fail-closed check for individual hand-offs and the reviewed source list.
export function isFinishedNode(n) {
  return !(n.phase !== 'done' || (n.ownPhase && n.ownPhase !== 'done') ||
          (n.runtimeState && !['idle', 'done'].includes(n.runtimeState)) ||
          (n.outcome && n.outcome !== 'succeeded') ||
          (n.reviewStatus && !['passed', 'approved'].includes(n.reviewStatus)) ||
          n.pendingQuestion || n.pendingInteractions?.length || Number(n.queuedCount || 0) !== 0 ||
          (n.hasChildren && !n.children?.length));
}

// Both the panel and the resident process check the full, unfiltered tree.
// A quiet or stopped task is not evidence of successful completion.
export function completionTree(snapshot, target, foreground = '') {
  const root = snapshot?.lead?.sessionId;
  const sid = target?.sessionId;
  const valid = id => typeof id === 'string' && /^(?:[\w-]+::)?[\w-]+$/.test(id);
  const device = id => id.includes('::') ? id.split('::')[0] : '';
  if (!valid(root) || !valid(sid) || device(root) !== device(sid) ||
      ['local', 'all'].includes(device(sid)) || snapshot.degraded || snapshot.indexRetryPending ||
      [root, snapshot.sessionId, snapshot.viewedFromSessionId, snapshot.foregroundSession?.sessionId,
        foreground].includes(sid) || target.isCurrentSession || target.archived ||
      !['ticket', 'session'].includes(target.kind) || target.orcaRole === 'worker' ||
      target.isCanonicalCompanion || target.taskKind === 'orca_worker') return null;

  const stack = [target], nodes = new Map(), seen = new Set();
  while (stack.length) {
    const n = stack.pop();
    if (!n || seen.has(n)) return null;
    seen.add(n);
    if (!n.archived) {
      if (!valid(n.sessionId) || device(n.sessionId) !== device(root) ||
          nodes.has(n.sessionId) || n.sessionId === root ||
          !isFinishedNode(n)) return null;
      nodes.set(n.sessionId, n);
    }
    for (const child of n.children || []) stack.push(child);
  }
  return nodes;
}

export function completionReceipt(raw, sid) {
  let result = raw?.structuredContent;
  if (!result) {
    try { result = JSON.parse(raw?.content?.find(b => b.type === 'text')?.text); } catch {}
  }
  if (raw?.isError || result?.ok !== true) {
    return { code: result?.errorCode || raw?.errorCode || 'UNKNOWN' };
  }
  const row = result.changed?.[0];
  if (result.count !== 1 || result.changed?.length !== 1 || row?.session_id !== sid ||
      !['handled', 'archived'].includes(row.mode)) return { code: 'UNKNOWN' };
  return { mode: row.mode };
}
