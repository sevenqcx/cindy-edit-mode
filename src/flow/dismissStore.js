// Local card visibility and wake watermarks. A receipt can outlive the host tree.
export const DISMISS_STORAGE_PREFIX = 'sidecar-studio-dismissed-v1:';

const INACTIVE_PHASES = new Set(['done', 'idle', 'stopped', 'interrupted']);

function extractPendingRefs(node) {
  return Array.isArray(node?.pendingInteractions)
    ? node.pendingInteractions
      .map((p) => (p && (p.companionId || p.ref) ? `${p.companionId || ''}:${p.ref || ''}` : ''))
      .filter(Boolean)
      .sort()
    : [];
}

function sameStringArray(a, b) {
  const aa = Array.isArray(a) ? a : [];
  const bb = Array.isArray(b) ? b : [];
  if (aa.length !== bb.length) return false;
  for (let i = 0; i < aa.length; i++) {
    if (aa[i] !== bb[i]) return false;
  }
  return true;
}

/**
 * Capture a compact activity watermark across a node and its entire descendant subtree.
 * Uses iterative traversal so arbitrarily deep trees are safe.
 */
export function captureSubtreeWatermark(rootNode) {
  const nodes = {};
  const seen = new Set();
  const stack = rootNode ? [rootNode] : [];

  while (stack.length > 0) {
    const n = stack.pop();
    if (!n || !n.id || seen.has(n.id)) continue;
    seen.add(n.id);
    const kids = Array.isArray(n.children) ? n.children : [];
    const pendingRefs = extractPendingRefs(n);
    const phase = String(n.phase || 'idle');
    const outcome = n.outcome ? String(n.outcome) : '';
    const reviewStatus = n.reviewStatus ? String(n.reviewStatus) : '';
    const pendingQuestion = typeof n.pendingQuestion === 'string' ? n.pendingQuestion.trim() : '';
    nodes[n.id] = {
      roundCount: Math.max(1, Number(n.roundCount || n.dispatchCount || 1)),
      lastActivityAt: Number(n.lastActivityAt || 0),
      phase,
      ownPhase: String(n.ownPhase || phase),
      outcome,
      reviewStatus,
      pendingRefs,
      pendingQuestion,
      childIds: kids.map((c) => c?.id).filter(Boolean).sort(),
      // Dynamic observed watermark fields evolve while hidden (e.g. running -> done -> same-round running)
      observedPhase: phase,
      observedOutcome: outcome,
      observedReviewStatus: reviewStatus,
      observedPendingRefs: pendingRefs,
      observedPendingQuestion: pendingQuestion,
      sawInactiveAfterDismiss: INACTIVE_PHASES.has(phase),
    };
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }

  return { nodes };
}

/**
 * Evaluate whether a dismissed node or any of its descendants (at any depth) experienced a
 * genuine new critical/active transition since dismissal (or since its last observed hidden state).
 * Never wakes solely because of heartbeat `lastActivityAt` bumps on an unchanged state.
 * When not waking, also computes evolved watermark entries (e.g. recording `running -> done` so a
 * subsequent same-round `done -> running` restart wakes reliably).
 */
export function evaluateDismissedSubtree(record, currentNode) {
  if (!record || !currentNode) {
    return { wake: false, reason: '', triggerIds: [], watermarkChanged: false, nextRecord: record };
  }
  const wmNodes = (record.watermark && typeof record.watermark.nodes === 'object' && record.watermark.nodes)
    ? record.watermark.nodes
    : {};
  const seen = new Set();
  const triggerIds = [];
  let firstReason = '';
  let watermarkChanged = false;
  let nextWmNodes = null;

  const flag = (id, reason) => {
    if (!firstReason) firstReason = reason;
    if (id && !triggerIds.includes(id)) triggerIds.push(id);
  };

  const stack = [currentNode];
  while (stack.length > 0) {
    const n = stack.pop();
    if (!n || !n.id || seen.has(n.id)) continue;
    seen.add(n.id);
    const prev = wmNodes[n.id] || null;
    const curRound = Math.max(1, Number(n.roundCount || n.dispatchCount || 1));
    const curPhase = String(n.phase || 'idle');
    const curOutcome = n.outcome ? String(n.outcome) : '';
    const curReview = n.reviewStatus ? String(n.reviewStatus) : '';
    const curPendingQuestion = typeof n.pendingQuestion === 'string' ? n.pendingQuestion.trim() : '';
    const curKids = Array.isArray(n.children) ? n.children : [];
    const curPendingRefs = extractPendingRefs(n);

    if (!prev) {
      // Brand-new descendant spawned inside the dismissed subtree
      flag(n.id, 'new_child');
    } else {
      const prevObsPhase = String(prev.observedPhase ?? prev.phase ?? 'idle');
      const prevObsOutcome = String(prev.observedOutcome ?? prev.outcome ?? '');
      const prevObsReview = String(prev.observedReviewStatus ?? prev.reviewStatus ?? '');
      const prevObsRefs = Array.isArray(prev.observedPendingRefs)
        ? prev.observedPendingRefs
        : (Array.isArray(prev.pendingRefs) ? prev.pendingRefs : []);
      const prevObsQuestion = typeof prev.observedPendingQuestion === 'string'
        ? prev.observedPendingQuestion
        : (typeof prev.pendingQuestion === 'string' ? prev.pendingQuestion : '');
      const prevSawInactive = typeof prev.sawInactiveAfterDismiss === 'boolean'
        ? prev.sawInactiveAfterDismiss
        : INACTIVE_PHASES.has(prevObsPhase);

      let nodeWoke = false;

      // 1) New dispatch / roundCount increased / new child ID added
      if (curRound > Number(prev.roundCount || 1)) {
        flag(n.id, 'new_round');
        nodeWoke = true;
      }
      const prevChildSet = new Set(Array.isArray(prev.childIds) ? prev.childIds : []);
      for (const ch of curKids) {
        if (ch?.id && !prevChildSet.has(ch.id)) {
          flag(ch.id, 'new_child');
          nodeWoke = true;
        }
      }

      // 2) New waiting state, unseen pendingInteraction ref, or distinct new pendingQuestion
      // (STRICTLY NO wake on same-state heartbeat `lastActivityAt` bumps!)
      const prevRefSet = new Set(prevObsRefs);
      if (!n.archived) {
        if (curPendingRefs.some((ref) => !prevRefSet.has(ref))) {
          flag(n.id, 'new_approval');
          nodeWoke = true;
        } else if (curPhase === 'waiting' && prevObsPhase !== 'waiting') {
          flag(n.id, 'new_waiting');
          nodeWoke = true;
        } else if (curPhase === 'waiting' && curPendingQuestion && curPendingQuestion !== prevObsQuestion) {
          flag(n.id, 'new_waiting');
          nodeWoke = true;
        }
      }

      // 3) Genuine transition into error / failed outcome
      const isCurErr = curPhase === 'error' || curOutcome === 'failed';
      const wasObsErr = prevObsPhase === 'error' || prevObsOutcome === 'failed';
      if (isCurErr && !wasObsErr) {
        flag(n.id, 'new_error');
        nodeWoke = true;
      }

      // 4) Genuine transition into needs_fix / rejected review status
      const isCurFix = curPhase === 'needs_fix' || curReview === 'needs_fix' || curReview === 'rejected';
      const wasObsFix = prevObsPhase === 'needs_fix' || prevObsReview === 'needs_fix' || prevObsReview === 'rejected';
      if (isCurFix && !wasObsFix) {
        flag(n.id, 'new_needs_fix');
        nodeWoke = true;
      }

      // 5) Restarted from completed/stopped/idle/interrupted into running/queued
      // (including running -> done -> same-round running observed while hidden!)
      if (!n.archived && (curPhase === 'running' || curPhase === 'queued') && (INACTIVE_PHASES.has(prevObsPhase) || prevSawInactive)) {
        flag(n.id, 'restarted');
        nodeWoke = true;
      }

      // Evolve observed watermark for non-waking transitions so subsequent restarts/re-entries wake accurately
      if (!nodeWoke) {
        const nextSawInactive = prevSawInactive || INACTIVE_PHASES.has(curPhase);
        const evolved = curPhase !== prevObsPhase
          || curOutcome !== prevObsOutcome
          || curReview !== prevObsReview
          || curPendingQuestion !== prevObsQuestion
          || nextSawInactive !== prevSawInactive
          || !sameStringArray(curPendingRefs, prevObsRefs);
        if (evolved) {
          if (!nextWmNodes) nextWmNodes = { ...wmNodes };
          nextWmNodes[n.id] = {
            ...prev,
            observedPhase: curPhase,
            observedOutcome: curOutcome,
            observedReviewStatus: curReview,
            observedPendingRefs: curPendingRefs,
            observedPendingQuestion: curPendingQuestion,
            sawInactiveAfterDismiss: nextSawInactive,
          };
          watermarkChanged = true;
        }
      }
    }

    for (let i = curKids.length - 1; i >= 0; i--) stack.push(curKids[i]);
  }

  const wake = triggerIds.length > 0;
  const nextRecord = (!wake && watermarkChanged && nextWmNodes)
    ? { ...record, watermark: { ...(record.watermark || {}), nodes: nextWmNodes } }
    : record;

  return { wake, reason: firstReason, triggerIds, watermarkChanged: !wake && watermarkChanged, nextRecord };
}

/**
 * Backward-compatible predicate checking whether a dismissed record should auto-wake on `currentNode`.
 */
export function shouldAutoWakeDismissed(record, currentNode) {
  const { wake, reason, triggerIds } = evaluateDismissedSubtree(record, currentNode);
  return { wake, reason, triggerIds };
}

function buildParentIndex(snapshot) {
  const nodeById = new Map();
  const parentIdById = new Map();
  const rootId = snapshot?.lead?.id || null;
  const stack = [];
  if (Array.isArray(snapshot?.workers)) {
    for (let i = snapshot.workers.length - 1; i >= 0; i--) {
      stack.push({ node: snapshot.workers[i], parentId: rootId });
    }
  }
  while (stack.length > 0) {
    const { node: n, parentId } = stack.pop();
    if (!n || !n.id || nodeById.has(n.id)) continue;
    nodeById.set(n.id, n);
    parentIdById.set(n.id, parentId);
    if (Array.isArray(n.children) && n.children.length > 0) {
      for (let i = n.children.length - 1; i >= 0; i--) {
        stack.push({ node: n.children[i], parentId: n.id });
      }
    }
  }
  return { nodeById, parentIdById, rootId };
}

/**
 * Force-expand every ancestor of `nodeId` from its direct parent up to the top-level worker
 * so a restored or auto-woken deep node is guaranteed to be visible on canvas immediately.
 */
export function expandAncestorChain(nodeId, snapshot, manualCollapsedMap, dismissedMap = null) {
  if (!nodeId || !snapshot) return { clearedDismissedIds: [] };
  const { parentIdById, rootId } = buildParentIndex(snapshot);
  const treeIndex = snapshot.treeIndex && typeof snapshot.treeIndex === 'object' ? snapshot.treeIndex : null;
  const clearedDismissedIds = [];
  const resolveParent = (id) => {
    if (parentIdById.has(id)) return parentIdById.get(id);
    if (treeIndex && treeIndex[id] && treeIndex[id].parentId) return treeIndex[id].parentId;
    return null;
  };
  let cur = resolveParent(nodeId);
  const guard = new Set([nodeId]);
  while (cur && cur !== rootId && !guard.has(cur)) {
    guard.add(cur);
    if (dismissedMap && dismissedMap[cur]) {
      delete dismissedMap[cur];
      clearedDismissedIds.push(cur);
    }
    if (manualCollapsedMap && typeof manualCollapsedMap.set === 'function') {
      manualCollapsedMap.set(cur, false);
    }
    cur = resolveParent(cur);
  }
  return { clearedDismissedIds };
}

function toDismissedWrappedEntry(node, record) {
  const descTotal = Number(node.descendantCounts?.total || 0);
  return {
    id: node.id,
    sessionId: node.sessionId || null,
    rawSessionId: node.rawSessionId || null,
    kind: node.kind || 'worker',
    role: node.role || '成员', label:node.label, title:node.title,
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
 * Pure snapshot projection: runs auto-wake & dynamic watermark evolution across all dismissed entries,
 * removes still-dismissed subtrees from visible `workers`, and merges them into `wrappedWorkers`.
 */
export function applyDismissalsToSnapshot(snapshot, dismissedMap = {}, { manualCollapsedMap = null } = {}) {
  if (!snapshot || !Array.isArray(snapshot.workers) || !dismissedMap || Object.keys(dismissedMap).length === 0) {
    return { snapshot, nextDismissedMap: dismissedMap || {}, changed: false, watermarkUpdated: false, wokenIds: [] };
  }

  const { nodeById } = buildParentIndex(snapshot);
  // Archive pruning may move a ticket to wrappedWorkers or drop it entirely.
  // Rehydrate minimal display metadata only. Never persist history or logs.
  const retained = [];
  for (const record of Object.values(dismissedMap)) {
    const card = record?.card;
    if (!card || nodeById.has(card.id)) continue;
    const wrapped = snapshot.wrappedWorkers?.find(w => w.id === card.id);
    retained.push({ ...card, archived: card.archived || !!wrapped?.archived,
      depth: 1, parentId: snapshot.lead?.id, children: [], hasChildren: false });
  }
  if (retained.length) {
    const ids = new Set(retained.map(n => n.id));
    const wrappedWorkers = (snapshot.wrappedWorkers || []).filter(w => !ids.has(w.id));
    snapshot = { ...snapshot, workers: [...snapshot.workers, ...retained], wrappedWorkers,
      stats: { ...snapshot.stats, wrappedCount: wrappedWorkers.length } };
  }
  const nextMap = { ...dismissedMap };
  let changed = false;
  let watermarkUpdated = false;
  const wokenIds = [];

  for (const [nodeId, record] of Object.entries(dismissedMap)) {
    const liveNode = nodeById.get(nodeId);
    if (!liveNode) continue;
    // The overview contains single sessions, not the current view's nested
    // tree. Ignore late index backfills, including old error/approval changes.
    if (record.global && !(liveNode.lastActivityAt > record.dismissedAt &&
        liveNode.lastActivityAt > record.watermark?.nodes?.[nodeId]?.lastActivityAt)) continue;
    const res = evaluateDismissedSubtree(record, liveNode);
    if (record.global && !liveNode.isCoordinating) {
      const old=record.watermark.nodes[nodeId];
      // A timestamp by itself may be a heartbeat, even on a stale error.
      if ((liveNode.latestInputId && liveNode.latestInputId!==record.latestInputId) ||
          (liveNode.messageCount > record.messageCount) ||
          (liveNode.phase!==old.phase && ['queued','running'].includes(liveNode.phase))) res.wake=true;
    }
    if (res.wake) {
      delete nextMap[nodeId];
      changed = true;
      if (!wokenIds.includes(nodeId)) wokenIds.push(nodeId);
      const anc = expandAncestorChain(nodeId, snapshot, manualCollapsedMap, nextMap);
      for (const cid of anc.clearedDismissedIds) {
        if (!wokenIds.includes(cid)) wokenIds.push(cid);
      }
      for (const tid of res.triggerIds) {
        if (tid !== nodeId) {
          const tAnc = expandAncestorChain(tid, snapshot, manualCollapsedMap, nextMap);
          for (const cid of tAnc.clearedDismissedIds) {
            if (!wokenIds.includes(cid)) wokenIds.push(cid);
          }
        }
      }
      if (manualCollapsedMap && typeof manualCollapsedMap.set === 'function') {
        manualCollapsedMap.set(nodeId, false);
      }
    } else if (res.watermarkChanged && nextMap[nodeId]) {
      nextMap[nodeId] = res.nextRecord;
      watermarkUpdated = true;
    }
  }

  const dismissedWrapped = [];
  const filterTree = (list) => {
    const kept = [];
    for (const n of list) {
      if (!n || !n.id) continue;
      const record = nextMap[n.id];
      const archived = record?.card?.archived && !n.archived;
      const display = archived ? { ...n, archived: true, needsWrapUp: false } : n;
      if (record && !record.restored) {
        dismissedWrapped.push(toDismissedWrappedEntry(display, record));
        continue;
      }
      if (Array.isArray(n.children) && n.children.length > 0) {
        const nextKids = filterTree(n.children);
        if (nextKids.length !== n.children.length || nextKids.some((k, i) => k !== n.children[i])) {
          kept.push({ ...display, children: nextKids, hasChildren: nextKids.length > 0 });
        } else {
          kept.push(display);
        }
      } else {
        kept.push(display);
      }
    }
    return kept;
  };

  const visibleWorkers = filterTree(snapshot.workers);
  if (dismissedWrapped.length === 0) {
    snapshot = { ...snapshot, workers: visibleWorkers };
    return { snapshot, nextDismissedMap: nextMap, changed, watermarkUpdated, wokenIds };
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
  return { snapshot: projected, nextDismissedMap: nextMap, changed, watermarkUpdated, wokenIds };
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

  function dismissNode(rootKey, node, nowMs = Date.now(), mode = null, global = false) {
    if (!node || !node.id || node.kind === 'lead') return null;
    const map = readMap(rootKey);
    const record = {
      id: node.id,
      dismissedAt: Number(nowMs) || Date.now(),
      watermark: captureSubtreeWatermark(node),
      ...(global ? {global:true, latestInputId:node.latestInputId, messageCount:node.messageCount} : {}),
    };
    if (global || mode || node.archived || map[node.id]?.card) {
      const { id, sessionId, role, kind, stage, roundCount, lastActivityAt } = node;
      record.card = { id, sessionId, role, label:node.label, title:node.title, kind, stage, roundCount, lastActivityAt,
        phase: global && !mode ? node.phase : 'done', sessionUrl: global ? node.sessionUrl : undefined, runtimeState: 'idle', archived: mode === 'archived' || !!node.archived };
    }
    map[node.id] = record;
    writeMap(rootKey, map);
    return record;
  }

  function restoreNode(rootKey, nodeId, { snapshot = null, manualCollapsedMap = null } = {}) {
    if (!nodeId) return false;
    const map = readMap(rootKey);
    const hadTarget = Boolean(map[nodeId]);
    if (map[nodeId]?.card) map[nodeId] = { ...map[nodeId], restored: true };
    else if (hadTarget) delete map[nodeId];
    const anc = snapshot
      ? expandAncestorChain(nodeId, snapshot, manualCollapsedMap, map)
      : { clearedDismissedIds: [] };
    if (!hadTarget && anc.clearedDismissedIds.length === 0) return false;
    writeMap(rootKey, map);
    return true;
  }

  function applyToSnapshot(rootKey, snapshot, options = {}) {
    const currentMap = readMap(rootKey);
    const res = applyDismissalsToSnapshot(snapshot, currentMap, options);
    if (res.changed || res.watermarkUpdated) {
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
