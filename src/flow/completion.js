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

// Separate from successful completion. Only an explicit global dismissal can
// request this check. Idle alone (including a missing runtime) never qualifies.
const stopped = new Set(['errored','error','failed','stopped','interrupted','terminated','aborted','cancelled','canceled']);
function unsafe(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return true;
  return r.remote || r.orcaRemoteLead || r.orcaRemoteWorker || r.deviceId || r.isCanonicalCompanion || r.companion?.role==='canonical' || r.taskKind==='companion' ||
    r.task_kind==='companion' || r.kind==='companion' || r.isCurrent || r.is_current ||
    r.isCurrentSession || r.archived || r.deleted || r.shared_task || r.running || r.active ||
    r.currentTurnActive || r.current_turn_active || r.toolInFlight || r.tool_in_flight || r.waiting || r.pending_question || r.pendingQuestion ||
    r.pendingApprovals?.length || r.pending_approvals?.length || r.pendingApproval || r.pending_approval || r.pendingInteractions?.length || r.pending_interactions?.length ||
    r.queue_block || r.queue_stall || r.queue_paused || r.queuePaused || r.graceful_stop_state ||
    (r.status && !['active','idle'].includes(r.status) && !stopped.has(r.status)) ||
    r.hasChildren || r.children?.length || r.active_children || r.queuedCount || r.queued_count ||
    [r.phase,r.ownPhase,r.own_phase,r.runtimeState,r.runtime_state].some(p=>p && p!=='idle' && !stopped.has(p)) ||
    [r.activity,r.state].some(x=>x && unsafe(x));
}

export function safeOrphanRuntime(id, digest, queue) {
  return digest?.session_id===id && queue?.session_id===id &&
    stopped.has(digest.phase) && digest.pending_question===null &&
    digest.queued_count===0 && queue.active===false && !!queue.phase && queue.queued_count===0 &&
    Array.isArray(queue.queue) && !queue.queue.length && !unsafe(digest) && !unsafe(queue);
}

export function safeOrphanIdentity(row) {
  return !unsafe(row) && row.status==='active' && !row.remote && !row.deviceId &&
    !['scheduler','plugin-page','shared'].includes(row.source) &&
    !(row.source==='bot' && row.companion?.role!=='clone');
}
