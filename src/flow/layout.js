// Responsive Orthogonal Bus-Tree Layout Engine for Sidecar Studio Workflow v3.1.0.
// Adapts smoothly from 360px narrow sidebars to 760px+ wide panes.
// Guarantees mathematically zero wire-through-card intersections and zero red spiderweb loops.

import { classifyNodeStage } from './humanizer.js';

export function resolveColumnCount(containerWidth, itemCount) {
  const w = Number(containerWidth) || 400;
  const n = Math.max(1, Number(itemCount) || 1);
  if (n === 1) return 1;
  if (w >= 680) return Math.min(3, n);
  return Math.min(2, n);
}

/**
 * Orthogonal rounded bus path from parent bottom port (x1, y1) to child top port (x2, y2)
 * via a horizontal bus at busY.
 */
export function buildOrthogonalBusPath(x1, y1, x2, y2, busY, radius = 10) {
  const dx = x2 - x1;
  if (Math.abs(dx) < 1.5) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }
  const dir = dx > 0 ? 1 : -1;
  const maxR = Math.min(
    radius,
    Math.abs(dx) / 2,
    Math.max(0, Math.abs(busY - y1)),
    Math.max(0, Math.abs(y2 - busY))
  );
  const r = Math.max(0, Math.round(maxR * 10) / 10);
  if (r < 1) {
    return `M ${x1} ${y1} L ${x1} ${busY} L ${x2} ${busY} L ${x2} ${y2}`;
  }
  const dy1 = busY >= y1 ? 1 : -1;
  const dy2 = y2 >= busY ? 1 : -1;
  return [
    `M ${x1} ${y1}`,
    `L ${x1} ${busY - dy1 * r}`,
    `Q ${x1} ${busY} ${x1 + dir * r} ${busY}`,
    `L ${x2 - dir * r} ${busY}`,
    `Q ${x2} ${busY} ${x2} ${busY + dy2 * r}`,
    `L ${x2} ${y2}`,
  ].join(' ');
}

/**
 * Multi-row detour bus path: travels down a guaranteed card-free channel (gutterX)
 * from topBusY to rowBusY, then drops cleanly into (x2, y2) with rounded corners.
 */
export function buildGutterDetourPath(x1, y1, x2, y2, topBusY, gutterX, rowBusY, radius = 10) {
  const pts = [
    { x: x1, y: y1 },
    { x: x1, y: topBusY },
    { x: gutterX, y: topBusY },
    { x: gutterX, y: rowBusY },
    { x: x2, y: rowBusY },
    { x: x2, y: y2 },
  ];

  // Collapse consecutive coincident/collinear segments cleanly
  const clean = [pts[0]];
  for (let i = 1; i < pts.length; i++) {
    const prev = clean[clean.length - 1];
    if (Math.abs(pts[i].x - prev.x) < 0.5 && Math.abs(pts[i].y - prev.y) < 0.5) continue;
    clean.push(pts[i]);
  }
  const simplified = [];
  for (let i = 0; i < clean.length; i++) {
    const pPrev = simplified[simplified.length - 1];
    const pCur = clean[i];
    const pNext = clean[i + 1];
    if (pPrev && pNext) {
      const sameX = Math.abs(pPrev.x - pCur.x) < 0.5 && Math.abs(pCur.x - pNext.x) < 0.5;
      const sameY = Math.abs(pPrev.y - pCur.y) < 0.5 && Math.abs(pCur.y - pNext.y) < 0.5;
      if (sameX || sameY) continue;
    }
    simplified.push(pCur);
  }

  if (simplified.length <= 2) {
    return `M ${x1} ${y1} L ${x2} ${y2}`;
  }

  const d = [`M ${simplified[0].x} ${simplified[0].y}`];
  for (let i = 1; i < simplified.length - 1; i++) {
    const a = simplified[i - 1];
    const b = simplified[i];
    const c = simplified[i + 1];
    const len1 = Math.hypot(b.x - a.x, b.y - a.y);
    const len2 = Math.hypot(c.x - b.x, c.y - b.y);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const ux1 = (b.x - a.x) / (len1 || 1);
    const uy1 = (b.y - a.y) / (len1 || 1);
    const ux2 = (c.x - b.x) / (len2 || 1);
    const uy2 = (c.y - b.y) / (len2 || 1);
    const pStart = { x: b.x - ux1 * r, y: b.y - uy1 * r };
    const pEnd = { x: b.x + ux2 * r, y: b.y + uy2 * r };
    d.push(`L ${pStart.x.toFixed(1)} ${pStart.y.toFixed(1)}`);
    d.push(`Q ${b.x.toFixed(1)} ${b.y.toFixed(1)} ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)}`);
  }
  const last = simplified[simplified.length - 1];
  d.push(`L ${last.x.toFixed(1)} ${last.y.toFixed(1)}`);
  return d.join(' ');
}

/**
 * Check whether any node inside a subtree (at any depth) requires live visibility:
 * running, waiting/pending approval, queued, failed/error, needs_fix/rejected, or interrupted.
 */
export function hasActiveOrAttentionInSubtree(node) {
  if (!node) return false;
  const dc = node.descendantCounts;
  if (dc && typeof dc === 'object') {
    if (
      Number(dc.running || 0) > 0
      || Number(dc.waiting || 0) > 0
      || Number(dc.queued || 0) > 0
      || Number(dc.failed || 0) > 0
      || Number(dc.needsFix || 0) > 0
      || Number(dc.interrupted || 0) > 0
    ) {
      return true;
    }
  }
  const children = Array.isArray(node.children) ? node.children : [];
  for (const ch of children) {
    if (!ch) continue;
    if (!ch.archived && ['running', 'waiting', 'queued', 'needs_fix'].includes(ch.phase)) return true;
    if (['error', 'interrupted'].includes(ch.phase)) return true;
    if (ch.outcome === 'failed' || ch.outcome === 'interrupted' || ch.outcome === 'cancelled') return true;
    if (!ch.archived && (ch.reviewStatus === 'needs_fix' || ch.reviewStatus === 'rejected')) return true;
    if (!ch.archived && Array.isArray(ch.pendingInteractions) && ch.pendingInteractions.length > 0) return true;
    if (hasActiveOrAttentionInSubtree(ch)) return true;
  }
  return false;
}

/**
 * Determine whether a node's child subtree should be expanded on canvas.
 * Iron rule: any subtree with active/waiting/queued/failed/needs_fix/interrupted descendants
 * auto-expands all the way down unless explicitly collapsed by the user; fully wrapped-up
 * historical subtrees default to collapsed and can be toggled open manually.
 */
export function isSubtreeExpanded(node, manualCollapsedMap = null) {
  if (!node || !Array.isArray(node.children) || node.children.length === 0) return false;
  if (manualCollapsedMap && typeof manualCollapsedMap.has === 'function' && manualCollapsedMap.has(node.id)) {
    return !manualCollapsedMap.get(node.id);
  }
  return hasActiveOrAttentionInSubtree(node);
}

/**
 * Walk every node in a recursive worker tree (pre-order, cycle-safe).
 */
export function walkWorkflowTree(nodes, visitor, seen = new Set()) {
  if (!Array.isArray(nodes)) return;
  for (const n of nodes) {
    if (!n || !n.id || seen.has(n.id)) continue;
    seen.add(n.id);
    visitor(n);
    if (Array.isArray(n.children) && n.children.length > 0) {
      walkWorkflowTree(n.children, visitor, seen);
    }
  }
}

/**
 * Check whether a snapshot contains nested multi-level branches (depth >= 2).
 */
export function hasNestedChildren(workers) {
  if (!Array.isArray(workers)) return false;
  return workers.some((w) => Array.isArray(w?.children) && w.children.length > 0);
}

function wireToneForNode(node) {
  const isError = node.phase === 'error' || node.outcome === 'failed';
  const isWaiting = !node.archived && node.phase === 'waiting';
  const isRunning = !node.archived && node.phase === 'running';
  const isQueued = !node.archived && node.phase === 'queued';
  const isNeedsFix = !node.archived && (node.phase === 'needs_fix' || node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected');
  const isInterrupted = node.phase === 'interrupted' || node.phase === 'stopped';
  const tone = isError
    ? 'error'
    : (isWaiting ? 'warn' : (isRunning ? 'active' : (isQueued ? 'queued' : (isNeedsFix ? 'error' : (isInterrupted ? 'muted' : 'calm')))));
  return {
    tone,
    flowing: tone === 'active',
    dashed: isWaiting || isError || isNeedsFix || isInterrupted || isQueued,
  };
}

/**
 * Pure geometry solver for arbitrary-depth N-level recursive trees (.wf-subtree layout).
 * Every parent connects cleanly through the dedicated horizontal corridor between its
 * bottom port and its direct children's top ports -> mathematically zero wire-through-card!
 */
export function computeRecursiveTreeWires(lead, topLevelWorkers, boxesById, manualCollapsedMap = null) {
  if (!lead || !Array.isArray(topLevelWorkers) || topLevelWorkers.length === 0) return [];
  const wires = [];
  const visited = new Set();

  function connectParentToChildren(parent, children) {
    if (!parent || !Array.isArray(children) || children.length === 0) return;
    if (visited.has(parent.id)) return;
    visited.add(parent.id);

    const parentBox = boxesById[parent.id];
    if (!parentBox) return;

    const childEntries = children
      .map((ch) => ({ node: ch, box: boxesById[ch.id] }))
      .filter((entry) => Boolean(entry.box));
    if (childEntries.length === 0) return;

    const px = parentBox.x + parentBox.w / 2;
    const py = parentBox.y + parentBox.h;
    const minChildTop = Math.min(...childEntries.map((e) => e.box.y));
    const busY = py + Math.max(14, (minChildTop - py) * 0.5);

    for (const { node, box } of childEntries) {
      const cx = box.x + box.w / 2;
      const cy = box.y;
      const { tone, flowing, dashed } = wireToneForNode(node);
      const d = buildOrthogonalBusPath(px, py, cx, cy, busY, 10);
      wires.push({
        id: `wire_${parent.id}_${node.id}`,
        fromId: parent.id,
        toId: node.id,
        d,
        tone,
        flowing,
        dashed,
      });

      if (isSubtreeExpanded(node, manualCollapsedMap)) {
        connectParentToChildren(node, node.children);
      }
    }
  }

  connectParentToChildren(lead, topLevelWorkers);
  return wires;
}

/**
 * Split workflow snapshot into clean tree tiers without creating synthetic filler nodes.
 */
export function buildWorkflowTiers(snapshot) {
  const lead = snapshot?.lead || null;
  const workers = Array.isArray(snapshot?.workers) ? snapshot.workers : [];

  if (!lead && workers.length === 0) {
    return { empty: true, isDeepTree: false, lead: null, primaryWorkers: [], reviewWorkers: [] };
  }
  if (workers.length === 0) {
    return { empty: true, isDeepTree: false, leadOnly: true, lead, primaryWorkers: [], reviewWorkers: [] };
  }

  const deepTree = hasNestedChildren(workers);
  if (deepTree) {
    return {
      empty: false,
      isDeepTree: true,
      lead: lead || { id: 'lead', kind: 'lead', role: '主控', title: '当前任务', phase: 'idle', depth: 0 },
      primaryWorkers: workers,
      reviewWorkers: [],
      hasReviewTier: false,
    };
  }

  const primaryWorkers = [];
  const reviewWorkers = [];
  for (const w of workers) {
    const st = typeof w.stage === 'number' ? w.stage : classifyNodeStage(w);
    if (st === 2) reviewWorkers.push(w);
    else primaryWorkers.push(w);
  }

  // If all workers are reviewers, keep them directly under Lead in one crisp tier
  if (primaryWorkers.length === 0 && reviewWorkers.length > 0) {
    primaryWorkers.push(...reviewWorkers.splice(0, reviewWorkers.length));
  }

  return {
    empty: false,
    isDeepTree: false,
    lead: lead || { id: 'lead', kind: 'lead', role: '主控', title: '当前任务', phase: 'idle', depth: 0 },
    primaryWorkers,
    reviewWorkers,
    hasReviewTier: reviewWorkers.length > 0,
  };
}

/**
 * Pure geometry solver: given measured DOM boxes (in unscaled world coordinates),
 * compute 100% card-free orthogonal bus wires between Lead -> Primary Tier (-> Review Tier).
 */
export function computeOrthogonalWires(tiers, boxesById) {
  if (!tiers || tiers.empty || !tiers.lead) return [];
  const leadBox = boxesById[tiers.lead.id];
  if (!leadBox) return [];

  const wires = [];
  const leadBottomX = leadBox.x + leadBox.w / 2;
  const leadBottomY = leadBox.y + leadBox.h;

  // Group primary workers into visual rows by y coordinate
  const primaryBoxes = tiers.primaryWorkers
    .map((w) => ({ node: w, box: boxesById[w.id] }))
    .filter((entry) => Boolean(entry.box));

  const rows = [];
  for (const entry of primaryBoxes) {
    const row = rows.find((r) => Math.abs(r.y - entry.box.y) < 18);
    if (row) row.items.push(entry);
    else rows.push({ y: entry.box.y, items: [entry] });
  }
  rows.sort((a, b) => a.y - b.y);
  rows.forEach((r) => r.items.sort((a, b) => a.box.x - b.box.x));

  const minCardX = primaryBoxes.reduce((m, e) => Math.min(m, e.box.x), Infinity);
  const safeLeftGutter = Math.max(8, minCardX - 14);
  const firstRowY = rows[0]?.y ?? (leadBottomY + 44);
  const topBusY = leadBottomY + Math.max(16, (firstRowY - leadBottomY) * 0.5);

  // Check if row 0 has an unobstructed center gap at leadBottomX (e.g., 2 columns symmetrically flanking center)
  const row0BlocksCenter = rows[0]
    ? rows[0].items.some(({ box }) => leadBottomX >= box.x - 2 && leadBottomX <= box.x + box.w + 2)
    : false;

  rows.forEach((row, rIdx) => {
    const prevRowBottom = rIdx > 0
      ? Math.max(...rows[rIdx - 1].items.map((e) => e.box.y + e.box.h))
      : leadBottomY;
    const rowBusY = rIdx === 0
      ? topBusY
      : prevRowBottom + Math.max(12, (row.y - prevRowBottom) * 0.5);

    for (const { node, box } of row.items) {
      const cx = box.x + box.w / 2;
      const cy = box.y;
      const isRunning = !node.archived && node.phase === 'running';
      const isWaiting = !node.archived && node.phase === 'waiting';
      const isError = node.phase === 'error' || node.outcome === 'failed' || (!node.archived && (node.phase === 'needs_fix' || node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected'));
      const isInterrupted = node.phase === 'interrupted' || node.phase === 'stopped';
      const isQueued = !node.archived && node.phase === 'queued';
      const tone = isRunning ? 'active' : (isWaiting ? 'warn' : (isError ? 'error' : (isInterrupted ? 'muted' : (isQueued ? 'queued' : 'calm'))));

      let d;
      if (rIdx === 0) {
        d = buildOrthogonalBusPath(leadBottomX, leadBottomY, cx, cy, topBusY, 10);
      } else if (!row0BlocksCenter && rIdx === 1) {
        // Drop cleanly down the unobstructed center seam between row 0's two columns!
        d = buildGutterDetourPath(leadBottomX, leadBottomY, cx, cy, topBusY, leadBottomX, rowBusY, 10);
      } else {
        // Route safely down the outer left gutter, guaranteed zero card intersections
        d = buildGutterDetourPath(leadBottomX, leadBottomY, cx, cy, topBusY, safeLeftGutter, rowBusY, 10);
      }

      wires.push({
        id: `wire_${tiers.lead.id}_${node.id}`,
        fromId: tiers.lead.id,
        toId: node.id,
        d,
        tone,
        flowing: isRunning,
        dashed: isWaiting || isError || isInterrupted || isQueued,
      });
    }
  });

  // Optional Review Tier convergence wires (from bottom row of primary tier -> review tier)
  if (tiers.hasReviewTier && rows.length > 0) {
    const reviewBoxes = tiers.reviewWorkers
      .map((w) => ({ node: w, box: boxesById[w.id] }))
      .filter((entry) => Boolean(entry.box));

    if (reviewBoxes.length > 0) {
      const lastPrimaryBottom = Math.max(...primaryBoxes.map((e) => e.box.y + e.box.h));
      const reviewTopY = Math.min(...reviewBoxes.map((e) => e.box.y));
      const mergeBusY = lastPrimaryBottom + Math.max(16, (reviewTopY - lastPrimaryBottom) * 0.5);
      const mergeCenterX = leadBottomX;

      // Primary bottom ports -> merge bus
      // Only route straight down from the bottommost card in each column so wires never cross lower primary cards
      const lastRow = rows[rows.length - 1];
      for (const { node, box } of lastRow.items) {
        const sx = box.x + box.w / 2;
        const sy = box.y + box.h;
        const isRunning = node.phase === 'running';
        wires.push({
          id: `wire_merge_from_${node.id}`,
          fromId: node.id,
          toId: '__merge__',
          d: buildOrthogonalBusPath(sx, sy, mergeCenterX, mergeBusY, mergeBusY, 10),
          tone: isRunning ? 'active' : 'calm',
          flowing: isRunning,
          dashed: false,
        });
      }

      // Merge bus -> review cards
      const reviewDropBusY = mergeBusY + Math.max(4, (reviewTopY - mergeBusY) * 0.25);
      const gutter = Math.min(...reviewBoxes.map(e => e.box.x)) - 10;
      for (const { node, box } of reviewBoxes) {
        const rx = box.x + box.w / 2;
        const ry = box.y;
        const isRunning = !node.archived && node.phase === 'running';
        const isWaiting = !node.archived && node.phase === 'waiting';
        const isError = node.phase === 'error' || node.outcome === 'failed' || (!node.archived && (node.phase === 'needs_fix' || node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected'));
        const isInterrupted = node.phase === 'interrupted' || node.phase === 'stopped';
        const isQueued = !node.archived && node.phase === 'queued';
        const tone = isRunning ? 'active' : (isWaiting ? 'warn' : (isError ? 'error' : (isInterrupted ? 'muted' : (isQueued ? 'queued' : 'calm'))));
        wires.push({
          id: `wire_merge_to_${node.id}`,
          fromId: '__merge__',
          toId: node.id,
          d: ry <= reviewTopY + 18
            ? buildOrthogonalBusPath(mergeCenterX, mergeBusY, rx, ry, reviewDropBusY, 10)
            : buildGutterDetourPath(mergeCenterX, mergeBusY, rx, ry, reviewDropBusY, gutter, ry - 18, 8),
          tone,
          flowing: isRunning,
          dashed: isWaiting || isError || isInterrupted || isQueued,
        });
      }
    }
  }

  return wires;
}
