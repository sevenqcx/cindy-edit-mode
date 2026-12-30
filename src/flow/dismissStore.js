// Pure view-layer manual card dismiss/hide, restore & auto-wake logic for Sidecar Studio v3.11.0.
// Zero host permissions, zero backend task mutation; persists per root session in localStorage
// with automatic in-memory fallback.

export const DISMISS_STORAGE_PREFIX = 'sidecar-studio-dismissed-v1:';

const INACTIVE_PHASES = new Set(['done', 'idle', 'stopped', 'interrupted']);

/**
 * Capture a compact activity watermark across a node and its entire descendant subtree.
 */
export function captureSubtreeWatermark(rootNode) {
  const nodes = {};
  const seen = new Set();

  const walk = (n) => {
    if (!n || !n.id || seen.has(n.id)) return;
    seen.add(n.id);
    const kids = Array.isArray(n.children) ? n.children : [];
    const pendingRefs = Array.isArray(n.pendingInteractions)
      ? n.pendingInteractions
        .map((p) => (p && (p.companionId || p.ref) ? `${p.companionId || ''}:${p.ref || ''}` : ''))
        .filter(Boolean)
        .sort()
      : [];
    nodes[n.id] = {
      roundCount: Math.max(1, Number(n.roundCount || n.dispatchCount || 1)),
      lastActivityAt: Number(n.lastActivityAt || 0),
      phase: String(n.phase || 'idle'),
      ownPhase: String(n.ownPhase || n.phase || 'idle'),
      outcome: n.outcome ? String(n.outcome) : '',
      reviewStatus: n.reviewStatus ? String(n.reviewStatus) : '',
      pendingRefs,
      childIds: kids.map((c) => c?.id).filter(Boolean).sort(),
    };
    for (const ch of kids) walk(ch);
  };

  walk(rootNode);
  return { nodes };
}

/**
 * Check whether a dismissed node or any of its descendants (at any depth) experienced a
 * new critical/active event since dismissal (new dispatch/round/child, new waiting/approval,
 * new error/failed, new needs_fix/rejected, or restart from inactive into running/queued).
 */
export function shouldAutoWakeDismissed(record, currentNode) {
  if (!record || !currentNode) return { wake: false, reason: '', triggerIds: [] };
  const dismissedAt = Number(record.dismissedAt || 0);
  const wmNodes = (record.watermark && typeof record.watermark.nodes === 'object' && record.watermark.nodes)
    ? record.watermark.nodes
    : {};
  const seen = new Set();
  const triggerIds = [];
  let firstReason = '';

  const flag = (id, reason) => {
    if (!firstReason) firstReason = reason;
    if (id && !triggerIds.includes(id)) triggerIds.push(id);
  };

  const inspect = (n) => {
    if (!n || !n.id || seen.has(n.id)) return;
    seen.add(n.id);
    const prev = wmNodes[n.id] || null;
    const curRound = Math.max(1, Number(n.roundCount || n.dispatchCount || 1));
    const curAct = Number(n.lastActivityAt || 0);
    const curPhase = String(n.phase || 'idle');
    const curOutcome = n.outcome ? String(n.outcome) : '';
    const curReview = n.reviewStatus ? String(n.reviewStatus) : '';
    const curKids = Array.isArray(n.children) ? n.children : [];
    const curPendingRefs = Array.isArray(n.pendingInteractions)
      ? n.pendingInteractions
        .map((p) => (p && (p.companionId || p.ref) ? `${p.companionId || ''}:${p.ref || ''}` : ''))
        .filter(Boolean)
      : [];

    if (!prev) {
      // Brand-new descendant spawned inside the dismissed subtree
      flag(n.id, 'new_child');
    } else {
      // 1) New dispatch / roundCount increased / new child ID added
      if (curRound > Number(prev.roundCount || 1)) {
        flag(n.id, 'new_round');
      }
      const prevChildSet = new Set(Array.isArray(prev.childIds) ? prev.childIds : []);
      for (const ch of curKids) {
        if (ch?.id && !prevChildSet.has(ch.id)) {
          flag(ch.id, 'new_child');
        }
      }

      // 2) New waiting state or unseen pendingInteraction ref
      const prevRefSet = new Set(Array.isArray(prev.pendingRefs) ? prev.pendingRefs : []);
      if (!n.archived) {
        if (curPendingRefs.some((ref) => !prevRefSet.has(ref))) {
          flag(n.id, 'new_approval');
        } else if (curPhase === 'waiting' && prev.phase !== 'waiting') {
          flag(n.id, 'new_waiting');
        } else if (curPhase === 'waiting' && curAct > dismissedAt && curAct > Number(prev.lastActivityAt || 0)) {
          flag(n.id, 'waiting_updated');
        }
      }

      // 3) New error / failed outcome
      const isCurErr = curPhase === 'error' || curOutcome === 'failed';
      const wasPrevErr = prev.phase === 'error' || prev.outcome === 'failed';
      if (isCurErr && (!wasPrevErr || (curAct > dismissedAt && curAct > Number(prev.lastActivityAt || 0)))) {
        flag(n.id, 'new_error');
      }

      // 4) New needs_fix / rejected review status
      const isCurFix = curPhase === 'needs_fix' || curReview === 'needs_fix' || curReview === 'rejected';
      const wasPrevFix = prev.phase === 'needs_fix' || prev.reviewStatus === 'needs_fix' || prev.reviewStatus === 'rejected';
      if (isCurFix && (!wasPrevFix || (curAct > dismissedAt && curAct > Number(prev.lastActivityAt || 0)))) {
        flag(n.id, 'new_needs_fix');
      }

      // 5) Restarted from completed/stopped/idle into running/queued
      if (!n.archived && (curPhase === 'running' || curPhase === 'queued') && INACTIVE_PHASES.has(String(prev.phase || 'idle'))) {
        flag(n.id, 'restarted');
      }
    }

    for (const ch of curKids) inspect(ch);
  };

  inspect(currentNode);
  return { wake: triggerIds.length > 0, reason: firstReason, triggerIds };
}

function toDismissedWrappedEntry(node, record) {
  const descTotal = Number(node.descendantCounts?.total || 0);
  return {
    id: node.id,
    sessionId: node.sessionId || null,
    rawSessionId: node.rawSessionId || null,
    kind: node.kind || 'worker',
    role: node.role || '成员',
    phase: node.phase || 'idle',
    runtimeState: node.runtimeState || 'idle',
    outcome: node.outcome ?? null,
    reviewStatus: node.reviewStatus ?? null,
    archived: Boolean(node.archived),
    roundCount: Math.max(1, Number(node.roundCount || node.dispatchCount || 1)),
    roundCountAtLeast: Boolean(node.roundCountAtLeast),
    cardSummary: node.cardSummary || node.humanSummary || node.shortStatus || '',
    relatedDocPath: node.relatedDocPath || null,
    sessionUrl: node.sessionUrl || '',
    lastActivityAt: Number(node.lastActivityAt || 0),
    wrappedUp: true,
    manuallyDismissed: true,
    dismissedAt: Number(record?.dismissedAt || 0),
    descendantCount: descTotal,
  };
}

/**
 * Pure snapshot projection: runs auto-wake across all dismissed entries, removes still-dismissed
 * subtrees from visible `workers`, and merges them into `wrappedWorkers` with `manuallyDismissed: true`.
 */
export function applyDismissalsToSnapshot(snapshot, dismissedMap = {}, { manualCollapsedMap = null } = {}) {
  if (!snapshot || !Array.isArray(snapshot.workers) || !dismissedMap || Object.keys(dismissedMap).length === 0) {
    return { snapshot, nextDismissedMap: dismissedMap || {}, changed: false, wokenIds: [] };
  }

  const nodeById = new Map();
  const parentIdById = new Map();
  const indexTree = (list, parentId) => {
    if (!Array.isArray(list)) return;
    for (const n of list) {
      if (!n || !n.id || nodeById.has(n.id)) continue;
      nodeById.set(n.id, n);
      parentIdById.set(n.id, parentId);
      if (Array.isArray(n.children) && n.children.length > 0) {
        indexTree(n.children, n.id);
      }
    }
  };
  indexTree(snapshot.workers, snapshot.lead?.id || null);

  const nextMap = { ...dismissedMap };
  let changed = false;
  const wokenIds = [];
  const expandAncestorsOf = (startId) => {
    let cur = parentIdById.get(startId);
    const guard = new Set([startId]);
    while (cur && !guard.has(cur)) {
      guard.add(cur);
      if (nextMap[cur]) {
        delete nextMap[cur];
        changed = true;
        if (!wokenIds.includes(cur)) wokenIds.push(cur);
      }
      if (manualCollapsedMap && typeof manualCollapsedMap.set === 'function' && manualCollapsedMap.get(cur) === true) {
        manualCollapsedMap.set(cur, false);
      }
      cur = parentIdById.get(cur);
    }
  };

  for (const [nodeId, record] of Object.entries(dismissedMap)) {
    const liveNode = nodeById.get(nodeId);
    if (!liveNode) continue;
    const res = shouldAutoWakeDismissed(record, liveNode);
    if (res.wake) {
      delete nextMap[nodeId];
      changed = true;
      if (!wokenIds.includes(nodeId)) wokenIds.push(nodeId);
      expandAncestorsOf(nodeId);
      for (const tid of res.triggerIds) {
        if (tid !== nodeId) expandAncestorsOf(tid);
      }
      if (manualCollapsedMap && typeof manualCollapsedMap.set === 'function' && manualCollapsedMap.get(nodeId) === true) {
        manualCollapsedMap.set(nodeId, false);
      }
    }
  }

  const dismissedWrapped = [];
  const filterTree = (list) => {
    const kept = [];
    for (const n of list) {
      if (!n || !n.id) continue;
      if (nextMap[n.id]) {
        dismissedWrapped.push(toDismissedWrappedEntry(n, nextMap[n.id]));
        continue;
      }
      if (Array.isArray(n.children) && n.children.length > 0) {
        const nextKids = filterTree(n.children);
        if (nextKids.length !== n.children.length || nextKids.some((k, i) => k !== n.children[i])) {
          kept.push({ ...n, children: nextKids, hasChildren: nextKids.length > 0 });
        } else {
          kept.push(n);
        }
      } else {
        kept.push(n);
      }
    }
    return kept;
  };

  const visibleWorkers = filterTree(snapshot.workers);
  if (dismissedWrapped.length === 0) {
    return { snapshot, nextDismissedMap: nextMap, changed, wokenIds };
  }

  const existingWrapped = Array.isArray(snapshot.wrappedWorkers) ? snapshot.wrappedWorkers : [];
  const dismissedIds = new Set(dismissedWrapped.map((w) => w.id));
  const mergedWrapped = [
    ...dismissedWrapped.sort((a, b) => (b.dismissedAt || 0) - (a.dismissedAt || 0)),
    ...existingWrapped.filter((w) => w && !dismissedIds.has(w.id)),
  ];

  const projected = {
    ...snapshot,
    workers: visibleWorkers,
    wrappedWorkers: mergedWrapped,
    stats: {
      ...(snapshot.stats || {}),
      wrappedCount: mergedWrapped.length,
    },
  };
  return { snapshot: projected, nextDismissedMap: nextMap, changed, wokenIds };
}

/**
 * Create a per-root-session persistent dismiss store backed by localStorage (with memory fallback).
 */
export function createDismissStore(opts = {}) {
  const memFallback = new Map();
  const resolveStorage = () => {
    if (opts.storage !== undefined) return opts.storage;
    try {
      return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
    } catch {
      return null;
    }
  };
  const keyFor = (rootKey) => `${DISMISS_STORAGE_PREFIX}${rootKey || 'default'}`;

  function readMap(rootKey) {
    const k = keyFor(rootKey);
    const st = resolveStorage();
    if (st) {
      try {
        const raw = st.getItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            memFallback.set(k, parsed);
            return { ...parsed };
          }
        }
        return {};
      } catch {}
    }
    return { ...(memFallback.get(k) || {}) };
  }

  function writeMap(rootKey, mapObj) {
    const k = keyFor(rootKey);
    const clean = mapObj && typeof mapObj === 'object' ? { ...mapObj } : {};
    const isEmpty = Object.keys(clean).length === 0;
    if (isEmpty) memFallback.delete(k);
    else memFallback.set(k, clean);
    const st = resolveStorage();
    if (st) {
      try {
        if (isEmpty) st.removeItem(k);
        else st.setItem(k, JSON.stringify(clean));
      } catch {}
    }
    return clean;
  }

  function dismissNode(rootKey, node, nowMs = Date.now()) {
    if (!node || !node.id || node.kind === 'lead') return null;
    const map = readMap(rootKey);
    const record = {
      id: node.id,
      dismissedAt: Number(nowMs) || Date.now(),
      watermark: captureSubtreeWatermark(node),
    };
    map[node.id] = record;
    writeMap(rootKey, map);
    return record;
  }

  function restoreNode(rootKey, nodeId) {
    if (!nodeId) return false;
    const map = readMap(rootKey);
    if (!map[nodeId]) return false;
    delete map[nodeId];
    writeMap(rootKey, map);
    return true;
  }

  function applyToSnapshot(rootKey, snapshot, options = {}) {
    const currentMap = readMap(rootKey);
    const res = applyDismissalsToSnapshot(snapshot, currentMap, options);
    if (res.changed) {
      writeMap(rootKey, res.nextDismissedMap);
    }
    return res;
  }

  return {
    readMap,
    writeMap,
    dismissNode,
    restoreNode,
    applyToSnapshot,
  };
}
