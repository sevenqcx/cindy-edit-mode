const DEFAULT_ACTIVE_DAY_SPAN_MS = 18 * 60 * 60 * 1000; // Same working day (18h) stays together in Current
const DEFAULT_CROWDED_GAP_MS = 3 * 60 * 60 * 1000;      // Only split same-day docs at >= 3h gap when > 8 families
const DEFAULT_CROWDED_LIMIT = 8;
const DEFAULT_SIBLING_SERIES_SPAN_MS = 30 * 24 * 60 * 60 * 1000; // Keep 01/02/03 sibling set together up to 30d

function getSeriesSlot(doc) {
  return doc?.seriesSlotNumber || doc?.slotNumber || doc?.folderSlotNumber || '';
}

function parentDirOf(folder = '') {
  const clean = String(folder || '').replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx > 0 ? clean.slice(0, idx) : '';
}

function collectDocDirKeys(doc) {
  const keys = new Set();
  if (!doc) return keys;
  if (doc.folderSlotParent) keys.add(doc.folderSlotParent);
  if (doc.isArchiveFolder) return keys;
  const f = doc.folder || '';
  if (f) keys.add(f);
  const parent = parentDirOf(f);
  if (parent) keys.add(parent);
  return keys;
}

function collectFamilyDirKeys(family) {
  const primaryKeys = collectDocDirKeys(family.primary);
  const historyKeys = new Set();
  for (const h of family.history) {
    for (const k of collectDocDirKeys(h.doc)) {
      if (!primaryKeys.has(k)) historyKeys.add(k);
    }
  }
  return { primaryKeys, historyKeys };
}

function baseNameWithoutExt(name = '') {
  const idx = name.lastIndexOf('.');
  return (idx > 0 ? name.slice(0, idx) : name).trim().toLowerCase();
}

function getEffectiveTime(doc, promotedLatestMap) {
  const mtime = doc?.mtimeMs || 0;
  const promoted = promotedLatestMap instanceof Map ? (promotedLatestMap.get(doc?.path) || 0) : 0;
  return Math.max(mtime, promoted);
}

const TEMP_COPY_GRACE_MS = 10 * 60 * 1000;

function compareWithinFamily(a, b, promotedLatestMap) {
  const aPromoted = promotedLatestMap instanceof Map ? (promotedLatestMap.get(a.path) || 0) : 0;
  const bPromoted = promotedLatestMap instanceof Map ? (promotedLatestMap.get(b.path) || 0) : 0;
  const aArch = a.isArchiveFolder && !(aPromoted > 0) ? 1 : 0;
  const bArch = b.isArchiveFolder && !(bPromoted > 0) ? 1 : 0;
  if (aArch !== bArch) return aArch - bArch;
  const aTemp = a.isTempCopy && !(aPromoted > 0) ? 1 : 0;
  const bTemp = b.isTempCopy && !(bPromoted > 0) ? 1 : 0;
  const dt = getEffectiveTime(b, promotedLatestMap) - getEffectiveTime(a, promotedLatestMap);
  // Real project documents always outrank app temp/drag copies (e.g. WeChat temp/drag) unless the temp copy is clearly newer
  if (aTemp !== bTemp) {
    if (aTemp === 1 && dt >= -TEMP_COPY_GRACE_MS) return 1;
    if (bTemp === 1 && dt <= TEMP_COPY_GRACE_MS) return -1;
  }
  if (dt !== 0) return dt;
  const aDocx = a.kind === 'docx' ? 0 : 1;
  const bDocx = b.kind === 'docx' ? 0 : 1;
  if (aDocx !== bDocx) return aDocx - bDocx;
  return String(a.name || '').localeCompare(String(b.name || ''));
}

function isRedundantTempMirror(older, keptMembers, edgeMap) {
  if (!older?.isTempCopy) return false;
  for (const m of keptMembers) {
    if (m.isTempCopy) continue;
    const sameBytesAndTime =
      typeof m.size === 'number' &&
      typeof older.size === 'number' &&
      m.size === older.size &&
      Math.abs((m.mtimeMs || 0) - (older.mtimeMs || 0)) <= 2 * 60 * 1000;
    if (sameBytesAndTime) return true;
    const pairKey = m.path < older.path ? `${m.path}\0${older.path}` : `${older.path}\0${m.path}`;
    const edge = edgeMap.get(pairKey);
    if (edge && (edge.jaccard || 0) >= 0.96) return true;
  }
  return false;
}

function classifyHistoryRelation(primary, older, edgeMap) {
  const pName = String(primary.name || '').trim().toLowerCase();
  const oName = String(older.name || '').trim().toLowerCase();
  if (pName && pName === oName) {
    return { code: 'same-name', label: '同名旧版', score: 1 };
  }

  const pStem = primary.normalizedStem || '';
  const oStem = older.normalizedStem || '';
  if (pStem && pStem === oStem) {
    if (primary.kind !== older.kind && baseNameWithoutExt(primary.name) === baseNameWithoutExt(older.name)) {
      return { code: 'same-stem-format', label: '同源格式', score: 0.95 };
    }
    return { code: 'version-name', label: '版本旧版', score: 0.95 };
  }

  if (primary.slotPrefix && older.slotPrefix && primary.slotPrefix === older.slotPrefix) {
    return { code: 'slot-prefix', label: '同系列旧版', score: 0.9 };
  }

  const pairKey = primary.path < older.path ? `${primary.path}\0${older.path}` : `${older.path}\0${primary.path}`;
  const edge = edgeMap.get(pairKey);
  if (edge) {
    return { code: 'content-similar', label: '智能识别同源', score: edge.score || 0.5 };
  }

  return { code: 'content-chain', label: '智能识别同源', score: 0.5 };
}

export function organizeDocuments(docs = [], simEdges = [], options = {}) {
  const activePath = options.activePath || null;
  const dirtyPaths = options.dirtyPaths instanceof Set ? options.dirtyPaths : new Set();
  const manualEditMap = options.manualEditMap instanceof Map ? options.manualEditMap : new Map();
  const promotedLatestMap = options.promotedLatestMap instanceof Map ? options.promotedLatestMap : new Map();
  const splitGroups = options.splitGroups instanceof Set
    ? options.splitGroups
    : (options.splitFamilies instanceof Set ? options.splitFamilies : new Set());
  const activeDaySpanMs = options.activeDaySpanMs ?? DEFAULT_ACTIVE_DAY_SPAN_MS;
  const crowdedGapMs = options.crowdedGapMs ?? DEFAULT_CROWDED_GAP_MS;
  const crowdedLimit = options.crowdedLimit ?? DEFAULT_CROWDED_LIMIT;
  const siblingSeriesSpanMs = options.siblingSeriesSpanMs ?? DEFAULT_SIBLING_SERIES_SPAN_MS;
  const compareDocs = (a, b) => compareWithinFamily(a, b, promotedLatestMap);
  const effTime = (doc) => getEffectiveTime(doc, promotedLatestMap);

  if (!Array.isArray(docs) || docs.length === 0) {
    return {
      current: [],
      archived: [],
      currentDocCount: 0,
      archivedDocCount: 0,
      inlineHistoryCount: 0,
      activeInHistoryOf: null,
      activeInArchived: false,
      activeFamilyPrimary: null,
    };
  }

  const n = docs.length;
  const parent = Array.from({ length: n }, (_, i) => i);
  const size = Array.from({ length: n }, () => 1);
  const indexByPath = new Map();
  for (let i = 0; i < n; i++) {
    indexByPath.set(docs[i].path, i);
  }

  const find = (x) => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };

  const union = (a, b, maxCombinedSize = Infinity) => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return false;
    if (size[ra] + size[rb] > maxCombinedSize) return false;
    if (size[ra] < size[rb]) {
      parent[ra] = rb;
      size[rb] += size[ra];
    } else {
      parent[rb] = ra;
      size[ra] += size[rb];
    }
    return true;
  };

  // Pre-index similarity edges so stem/slot grouping can verify body similarity evidence across subfolders
  const preEdgeMap = new Map();
  const validEdges = (Array.isArray(simEdges) ? simEdges : [])
    .filter((e) => e && indexByPath.has(e.a) && indexByPath.has(e.b))
    .sort((x, y) => (y.score || 0) - (x.score || 0));
  for (const e of validEdges) {
    const key = e.a < e.b ? `${e.a}\0${e.b}` : `${e.b}\0${e.a}`;
    preEdgeMap.set(key, e);
  }
  const hasSimEvidence = (da, db) => {
    const key = da.path < db.path ? `${da.path}\0${db.path}` : `${db.path}\0${da.path}`;
    return preEdgeMap.has(key);
  };
  const isSplitPair = (da, db) => {
    if (splitGroups.size === 0) return false;
    const stem = da.normalizedStem || '';
    return (
      (stem && splitGroups.has(`stem:${stem}`)) ||
      splitGroups.has(da.path) ||
      splitGroups.has(db.path)
    );
  };

  // 1. Group by normalized filename stem (exact same name or versioned suffixes).
  // Cross-subfolder same-name/same-stem files MUST have either:
  //   (a) same directory, OR
  //   (b) explicit archive/backup directory or temp mirror evidence, OR
  //   (c) body similarity evidence from simEdges.
  // Otherwise keep them separate so distinct projects' same-name docs never fold falsely.
  const indicesByStem = new Map();
  for (let i = 0; i < n; i++) {
    const d = docs[i];
    if (d.isRepoDoc) continue;
    const stem = d.normalizedStem || '';
    if (stem.length < 2) continue;
    if (!indicesByStem.has(stem)) indicesByStem.set(stem, []);
    indicesByStem.get(stem).push(i);
  }
  for (const idxs of indicesByStem.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const da = docs[idxs[a]];
        const db = docs[idxs[b]];
        if (isSplitPair(da, db)) continue;
        const sameFolder = (da.folder || '') === (db.folder || '');
        const hasArchiveEvidence = Boolean(da.isArchiveFolder || db.isArchiveFolder || da.isTempCopy || db.isTempCopy);
        if (sameFolder || hasArchiveEvidence || hasSimEvidence(da, db)) {
          union(idxs[a], idxs[b]);
        }
      }
    }
  }

  // 1b. Group by structured numbered+category slot prefix (e.g. "02_新媒体研究_*", "03_新闻前哨_*")
  // when documents come from different time iterations (> 3 min apart) within the same/archive lineage or with body evidence.
  const SAME_BATCH_GUARD_MS = 3 * 60 * 1000;
  const indicesBySlotPrefix = new Map();
  for (let i = 0; i < n; i++) {
    const d = docs[i];
    if (d.isRepoDoc || !d.slotPrefix) continue;
    if (!indicesBySlotPrefix.has(d.slotPrefix)) indicesBySlotPrefix.set(d.slotPrefix, []);
    indicesBySlotPrefix.get(d.slotPrefix).push(i);
  }
  for (const idxs of indicesBySlotPrefix.values()) {
    if (idxs.length < 2) continue;
    for (let a = 0; a < idxs.length; a++) {
      for (let b = a + 1; b < idxs.length; b++) {
        const da = docs[idxs[a]];
        const db = docs[idxs[b]];
        if (isSplitPair(da, db)) continue;
        const sameFolder = (da.folder || '') === (db.folder || '');
        const diffIter = Math.abs((da.mtimeMs || 0) - (db.mtimeMs || 0)) > SAME_BATCH_GUARD_MS;
        const hasArchiveEvidence = Boolean(da.isArchiveFolder || db.isArchiveFolder || da.isTempCopy || db.isTempCopy);
        const sameParent = Boolean(
          da.folder && db.folder && parentDirOf(da.folder) && parentDirOf(da.folder) === parentDirOf(db.folder)
        );
        if ((sameFolder && diffIter) || hasArchiveEvidence || hasSimEvidence(da, db) || (sameParent && diffIter)) {
          union(idxs[a], idxs[b]);
        }
      }
    }
  }

  // 2. Group renamed copies via content-fingerprint similarity edges (strongest edges first)
  const newestByRoot = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    const cur = newestByRoot.get(r);
    if (!cur || compareDocs(docs[i], cur) < 0) {
      newestByRoot.set(r, docs[i]);
    }
  }

  const edgeMap = new Map(preEdgeMap);

  for (const edge of validEdges) {
    const ia = indexByPath.get(edge.a);
    const ib = indexByPath.get(edge.b);
    if (docs[ia].isRepoDoc || docs[ib].isRepoDoc) continue;
    if (isSplitPair(docs[ia], docs[ib])) continue;
    const ra = find(ia);
    const rb = find(ib);
    if (ra === rb) continue;
    // Prevent transitive chaining from collapsing two distinct sibling primaries created in the same batch
    const topA = newestByRoot.get(ra);
    const topB = newestByRoot.get(rb);
    if (
      topA &&
      topB &&
      topA.normalizedStem &&
      topB.normalizedStem &&
      topA.normalizedStem !== topB.normalizedStem &&
      Math.abs((topA.mtimeMs || 0) - (topB.mtimeMs || 0)) <= SAME_BATCH_GUARD_MS &&
      (edge.jaccard || 0) < 0.72
    ) {
      continue;
    }
    const key = edge.a < edge.b ? `${edge.a}\0${edge.b}` : `${edge.b}\0${edge.a}`;
    edgeMap.set(key, edge);
    const maxCluster = (edge.score || 0) >= 0.45 ? 60 : 35;
    if (union(ia, ib, maxCluster)) {
      const mergedRoot = find(ia);
      const bestTop = compareDocs(topA, topB) <= 0 ? topA : topB;
      newestByRoot.set(mergedRoot, bestTop);
    }
  }

  // 3. Build document families with primary (latest) + history[]
  const membersByRoot = new Map();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!membersByRoot.has(r)) membersByRoot.set(r, []);
    membersByRoot.get(r).push(docs[i]);
  }

  let activeInHistoryOf = null;
  let activeFamilyPrimary = null;
  const families = [];

  for (const members of membersByRoot.values()) {
    members.sort(compareDocs);
    const primary = members[0];
    const keptNonTemp = members.filter((m) => !m.isTempCopy);
    const history = members
      .slice(1)
      .filter((older) => older.path === activePath || !isRedundantTempMirror(older, keptNonTemp, edgeMap))
      .map((older) => ({
        doc: older,
        relation: classifyHistoryRelation(primary, older, edgeMap),
      }));
    const containsActive = Boolean(
      activePath && (primary.path === activePath || history.some((h) => h.doc.path === activePath))
    );
    // Only mark primary with dirty/manual badge when the primary itself was edited (never pin older copies above newer versions)
    const isDirty = dirtyPaths.has(primary.path);
    const manualEditedAt = manualEditMap.get(primary.path) || 0;
    const isPromoted = (promotedLatestMap.get(primary.path) || 0) > 0;
    if (containsActive) {
      activeFamilyPrimary = primary;
      if (primary.path !== activePath) {
        activeInHistoryOf = primary.path;
      }
    }
    const hasSameNameHistory = history.some((h) => h.relation.code === 'same-name');
    families.push({
      id: primary.path,
      normalizedStem: primary.normalizedStem || '',
      primary,
      history,
      containsActive,
      isDirty,
      manualEditedAt,
      hasSameNameHistory,
      canSplit: history.length > 0,
      inArchiveFolder: Boolean(primary.isArchiveFolder && !isPromoted),
    });
  }

  families.sort((a, b) => effTime(b.primary) - effTime(a.primary));

  // 4. Separate latest active batch from older / archive-folder families strictly by latest timestamp
  const folderArchived = [];
  const activePool = [];
  for (const fam of families) {
    if (fam.inArchiveFolder) {
      folderArchived.push(fam);
    } else {
      activePool.push(fam);
    }
  }

  let current = [];
  let staleArchived = [];

  if (activePool.length > 0) {
    const anchorTime = effTime(activePool[0].primary);
    let splitIdx = activePool.length;

    for (let i = 1; i < activePool.length; i++) {
      const prevTime = effTime(activePool[i - 1].primary);
      const curTime = effTime(activePool[i].primary);
      const gap = Math.max(0, prevTime - curTime);
      const span = Math.max(0, anchorTime - curTime);

      // Older than the active working day (> 18h from newest doc) -> archive
      if (span > activeDaySpanMs) {
        splitIdx = i;
        break;
      }

      // Within the same day, only split at a large gap (>= 3h) if there are many distinct docs (> 8)
      if (activePool.length > crowdedLimit && gap >= crowdedGapMs) {
        splitIdx = i;
        break;
      }
    }

    current = activePool.slice(0, splitIdx);
    const remaining = activePool.slice(splitIdx);

    // Protect sibling numbered sets (e.g. 01_, 02_, 03_ in filename or subfolder) so editing 01 alone never hides 02/03
    const currentSlots = new Set(
      current.map((f) => getSeriesSlot(f.primary)).filter((s) => Boolean(s))
    );
    if (currentSlots.size > 0 && remaining.length > 0) {
      const currentPrimaryDirKeys = new Set();
      const currentHistoryDirKeysByKind = new Map();
      for (const f of current) {
        const { primaryKeys, historyKeys } = collectFamilyDirKeys(f);
        for (const k of primaryKeys) currentPrimaryDirKeys.add(k);
        const kind = f.primary.kind || '';
        if (!currentHistoryDirKeysByKind.has(kind)) currentHistoryDirKeysByKind.set(kind, new Set());
        const kindSet = currentHistoryDirKeysByKind.get(kind);
        for (const k of primaryKeys) kindSet.add(k);
        for (const k of historyKeys) kindSet.add(k);
      }

      for (const fam of remaining) {
        const slotNum = getSeriesSlot(fam.primary);
        const slotInt = Number(slotNum);
        const span = Math.max(0, anchorTime - effTime(fam.primary));
        if (slotNum && slotInt <= 20 && !currentSlots.has(slotNum) && span <= siblingSeriesSpanMs) {
          const { primaryKeys: famPrimaryKeys, historyKeys: famHistoryKeys } = collectFamilyDirKeys(fam);
          let sharesDir = false;
          // Primary-to-primary directory match (e.g. 副高论文/01_xxx & 副高论文/02_yyy)
          for (const k of famPrimaryKeys) {
            if (currentPrimaryDirKeys.has(k)) {
              sharesDir = true;
              break;
            }
          }
          // Fallback: cross-folder history linkage for same-kind numbered siblings (slots 1..20)
          if (!sharesDir && slotInt >= 1) {
            const kindSet = currentHistoryDirKeysByKind.get(fam.primary.kind || '');
            if (kindSet) {
              for (const k of [...famPrimaryKeys, ...famHistoryKeys]) {
                if (kindSet.has(k)) {
                  sharesDir = true;
                  break;
                }
              }
            }
          }
          if (sharesDir) {
            current.push(fam);
            currentSlots.add(slotNum);
            continue;
          }
        }
        staleArchived.push(fam);
      }
    } else {
      staleArchived = remaining;
    }
  }

  const archived = [...staleArchived, ...folderArchived].sort(
    (a, b) => effTime(b.primary) - effTime(a.primary)
  );

  const inlineHistoryCount = current.reduce((acc, f) => acc + f.history.length, 0);
  const archivedDocCount = archived.reduce((acc, f) => acc + 1 + f.history.length, 0);
  const activeInArchived = archived.some((f) => f.containsActive);

  return {
    current,
    archived,
    currentDocCount: current.length,
    archivedDocCount,
    inlineHistoryCount,
    activeInHistoryOf,
    activeInArchived,
    activeFamilyPrimary,
  };
}
