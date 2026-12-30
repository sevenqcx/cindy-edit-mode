import {baseline} from './cardActivity.js';
import {cascadeLineage, verifyTicket, protectedEntry, isPinnedEntry, parentIds, batchReceipt, MAX_COMPLETIONS} from './cascade.js';
import { excluded, listed, ownerId, groupOwners, scheduled, actionable, projectBranches, allowedTaskSource } from './inbox.js';
import { parseWorkerTitle } from './workerName.js';
// Only host identity metadata establishes a link. Never parse a title or message body.
import { safeOrphanIdentity, safeOrphanRuntime, completionReceipt, isFinishedNode } from './completion.js';

// Cindy bounds list_tasks by bytes. Only a nonempty, resumable task
// page can be truncated without losing evidence; list() follows its cursor.
const incomplete = (data,tool) => (data?.truncated &&
  !(tool==='list_tasks' && data.hasMore===true && typeof data.nextCursor==='string' &&
    data.nextCursor.trim() && Array.isArray(data.tasks) && data.tasks.length)) ||
  ['partial','cloud_incomplete','cloud_failed'].some(k=>
  Array.isArray(data?.[k]) ? data[k].length>0 : !!data?.[k]);
const local = id => typeof id === 'string' && /^[\w-]{1,128}$/.test(id);
const available = x => x && !x.archived && !['deleted','archived'].includes(x.status);
const key = n => 'global-' + n;
const workerSession = t => t.orcaRole==='worker' || (t.taskKind || t.task_kind)==='orca_worker';
const stampMs = value => typeof value==='number' ? value : Date.parse(value) || 0;
const rowStampMs = t => Math.max(stampMs(t?.lastActivityAt), stampMs(t?.sessionStamp));
const live = p => ['running','queued','waiting','error','needs_fix','stopped','interrupted'].includes(p);

export function dispatchSource(message) {
  const meta = message?.agentMeta, o = meta?.origin;
  if (!['session','orca','ticket'].includes(o?.kind) || meta.scheduled || meta.isScheduled || meta.cron || meta.timer ||
      meta.receipt_status || o.receipt_status || message.content?.receipt_status || meta.dispatchReceipt || o.dispatchReceipt ||
      o.reportOutcome || o.reportSummary || message.content?.orcaSource === 'worker' || o.role === 'worker' || o.orcaRole === 'worker') return '';
  return o.senderSessionId || o.leadSessionId || o.sessionId || '';
}

export function queueRows(q, index) {
  if (!Array.isArray(q?.queue) || q.ok === false || q.queued_count !== q.queue.length) return null;
  const ids = new Set(q.queue.map(x=>x.queued_message_id));
  if (ids.size!==q.queue.length || q.queue.some(x=>!x.queued_message_id)) return null;
  return [...q.queue].sort((a,b) => a.position - b.position).map((x,i) => {
    const source = x.source === 'session' ? x.source_label : '';
    const known = local(source) && index.has(source) && source !== q.session_id;
    const valid = x.position === i && x.consuming === false && !x.protected && !x.held &&
      typeof x.queued_message_id === 'string' && !!x.queued_message_id;

    const canCancel = !!(known && valid && !q.queue_block && !q.queue_paused && !q.queue_stall && x.can_cancel !== false);
    return { source:known ? source : '', title:known ? index.get(source).title : '',
      id:x.queued_message_id, rank:i+1, canCancel };
  });
}

// Split independent components, then layer each DAG. Ignore cyclic reply links.
export function overviewLayout(nodes, edges) {
  const children = new Map(nodes.map(n => [n.id, new Set()]));
  const parents = new Map(nodes.map(n => [n.id, new Set()]));
  const links = [];
  for (const [a,b] of edges) {
    if (!children.has(a) || !children.has(b) || children.get(a).has(b)) continue;
    const seen = new Set([b]);
    for (const id of seen) for (const child of children.get(id)) seen.add(child);
    if (seen.has(a)) continue;
    children.get(a).add(b);
    parents.get(b).add(a);
    links.push([a,b]);
  }
  const groups = [], levels = new Map();
  for (const {id} of nodes) {
    if (levels.has(id)) continue;
    const part = new Set([id]), rows = [];
    for (const k of part) for (const other of [...children.get(k), ...parents.get(k)]) part.add(other);
    while (part.size) {
      const ready = [...part].filter(k => [...parents.get(k)].every(p => levels.has(p)));
      for (const k of ready) {
        const depth = Math.max(0,...[...parents.get(k)].map(p => levels.get(p)+1));
        levels.set(k,depth);
        (rows[depth] ||= []).push(k);
        part.delete(k);
      }
    }
    groups.push(rows);
  }
  return { groups, links };
}

export function createOverview({ activity, humanOpening, rememberMenu, ownerBlocked, reconcile, inboxProtected, orphanProtected, completionConflict, partnerName, overviewRounds, firstDispatch, read, write, phase, pending, refresh, limited, foreground, generation, epochGuard, protectedRoot, now }) {
  let cached, updating, busy = false;
  // A short-lived association survives draining the queue, never a restart or a new unrelated turn.
  const recent = new Map(), approvals = new Map();
  const captureEpoch = () => epochGuard ? epochGuard.capture() : { legacy: generation?.() };
  const hasScopeChanged = (epoch, ids, allowCurrentId = '') => epochGuard
    ? epochGuard.hasScopeChanged(epoch, ids, allowCurrentId)
    : (generation ? generation() !== epoch?.legacy : false);
  const hasCompanionChanged = epoch => epochGuard ? epochGuard.hasCompanionChanged(epoch) : false;
  const companionsUnverified = () => epochGuard ? epochGuard.companionsUnverified() : false;
  const markCompanionsVerified = epoch => epochGuard?.markCompanionsVerified(epoch);
  const planSnapshot = p => JSON.stringify({
    target: p.target, choices: p.choices, stamp: p.stamp, rawStamp: p.rawStamp, ids: p.ids, proof: p.proof,
  });
  const must = async (tool,args) => {
    const r = await read(tool,args);
    if (!r?.ok || !r.data || r.data.ok === false || incomplete(r.data,tool)) throw Error('Unavailable');
    return r.data;
  };
  async function list(tool, field, args) {
    const rows = [], cursors = new Set();
    let expected=0;
    let cursor;
    do {
      const page = await must(tool,{ ...args, ...(cursor ? {cursor} : {}) });
      if (!Array.isArray(page[field])) throw Error('Missing index');
      rows.push(...page[field]);
      if (Number.isSafeInteger(page.totalMatching)) expected=Math.max(expected,page.totalMatching);
      cursor = page.nextCursor || page.next_cursor;
      if (cursors.size>=50 || ((page.hasMore || page.has_more) && !cursor) || (cursor && cursors.has(cursor)) ||
          (!cursor && expected > rows.length)) throw Error('Incomplete index');
      cursors.add(cursor);
    } while (cursor);
    return rows;
  }
  const isStaleArchivedRow = r => !!(r && !r.kind && !workerSession(r) && !partnerName(r) && !r.companion && !r.queuedCount);
  const sessionQuery={limit:200,time_field:'activity',order:'desc',include_deleted:false};
  async function collect(strict = false, display = false) {
    await refresh(strict);
    const tasks = await list('list_tasks','tasks',{view:'all',limit:100});
    const suppressed=new Set(tasks.filter(excluded).map(t=>t.id));
    const schedules=new Set(tasks.filter(scheduled).map(t=>t.id));
    const index = new Map(tasks.filter(t => local(t.id) && available(t) && ['task','companion'].includes(t.kind)).map(t => [t.id,t]));
    // list_tasks provides live state. Session metadata supplies queued-only tasks and Orca lineage.
    let partial = false;
    // list_tasks omits Orca workers; even the last session page may have a live child.
    const missing = new Set(index.keys());
    const evidence=new Map();
    for (const s of await list('list_sessions','sessions',sessionQuery)) {
      if (!local(s.id)) continue;
      if (strict) {
        if (evidence.has(s.id)) throw Error('Duplicate session');
        evidence.set(s.id,s);
      }
      if (scheduled(s)) schedules.add(s.id);
      missing.delete(s.id);
      if (!available(s)) { index.delete(s.id); continue; }
      if (strict || index.has(s.id) || s.queuedCount || workerSession(s) || s.companion || partnerName(s)) {
        const task=index.get(s.id);
        index.set(s.id,{...s,...task,createdAt:s.createdAt || task?.createdAt,fullTitle:s.title,companion:s.companion || task?.companion,
          orcaRole:s.orcaRole || task?.orcaRole,
          parentSessionId:s.parentSessionId || s.parent_session_id || task?.parentSessionId,
          verified:true,taskStamp:task?.lastActivityAt,sessionStamp:s.lastActivityAt});
      }
    }
    if (strict && missing.size) throw Error('Incomplete sessions');
    partial = missing.size>0;
    if (display) {
      for (const id of [...suppressed,...schedules]) index.delete(id);
    }
    // Recover lead identity even after a later human follow-up replaced the
    // latest sender. list_tasks omits Workers, including unparented ones.
    const unlinked=[...index.values()].filter(t=>workerSession(t) && !t.parentSessionId);
    await limited(unlinked,async t=>{
      const parent=await firstDispatch(t.id,strict);
      if (local(parent) && parent!==t.id) t.inferredLead=parent;
    });
    if (display && schedules.size) {
      await limited([...index.values()].filter(t=>!t.parentSessionId && !workerSession(t) &&
        !partnerName(t) && (listed(t) || live(phase(t.phase)) || t.queuedCount)),async t=>{
        t.displayParent=await firstDispatch(t.id);
      });
      // A schedule may have launched an Orca subtree. Do not promote the
      // descendants when the scheduled root itself is excluded.
      const children=new Map();
      for (const t of index.values()) {
        const parent=t.parentSessionId || t.inferredLead || t.displayParent;
        if (!parent) continue;
        if (!children.has(parent)) children.set(parent,[]);
        children.get(parent).push(t.id);
      }
      for (const id of schedules) for (const child of children.get(id)||[]) schedules.add(child);
      for (const id of schedules) index.delete(id);
    }
    const queues = new Map(), nodes = new Map(), edges = [], merges = [];
    // Companion refs are scoped to the companion, not necessarily the canonical chat.
    const owners = new Map(), shared = new Map();
    for (const t of index.values()) {
      for (const x of pending(t)) {
        if (!owners.has(x.companionId)) owners.set(x.companionId,new Set());
        owners.get(x.companionId).add(t.id);
      }
    }
    for (const t of index.values()) {
      const requests = pending(t);
      const interactions = requests.filter(x => {
        if (owners.get(x.companionId).size===1) return true;
        if (!shared.has(x.companionId)) shared.set(x.companionId,new Map());
        shared.get(x.companionId).set(x.ref,x);
        return false;
      });
      const p = interactions.length || t.waiting || t.pendingQuestion || t.pending_question || t.pendingApproval || t.pending_approval || t.pendingInteractions?.length || t.pending_interactions?.length || t.pendingApprovals?.length || t.pending_approvals?.length || t.phase==='waiting_interaction' ? 'waiting' : t.errored ? 'error' : phase(t.phase);
      const state = !actionable(p) && (t.queuedCount || t.queued_count) ? 'queued' : t.phase==='blocked' && !live(p) ? 'error' : p;
      const partner=partnerName(t);
      const worker=workerSession(t);
      nodes.set(t.id,{id:key(t.id),sessionId:t.id,createdAt:stampMs(t.createdAt),role:partner || t.fullTitle || t.title || t.id,sessionUrl:'cindy://session/'+t.id,
        ...(worker && t.title ? {...parseWorkerTitle(t.title),title:t.title} : {}),
        // A shared request is actionable only on the companion group. Keep
        // this chat's waiting state, without a second fallback approval.
        ...(requests.length && !interactions.length ? {groupedApproval:true} : {}),
        inbox:t.section==='inbox', section:t.section, unread:!!t.unread, attention:!!t.attention,
        ownerId:ownerId(t), workingDir:t.workingDir, current:!!t.isCurrent || t.id===foreground(),
        phase:state || 'idle', messageCount:t.messageCount, kind:partner ? 'partner' : worker ? 'worker' : 'ticket', pendingInteractions:interactions,
        lastActivityAt:rowStampMs(t)});
    }
    const active = new Set([...nodes.keys()].filter(id => live(nodes.get(id).phase)));
    const candidates = [...index.values()].filter(t => active.has(t.id) || (!t.phase && (workerSession(t) || partnerName(t))));
    const details = await limited(candidates,async t => {
      try {
        const q = await must('list_session_queue',{session_id:t.id});
        if (q.session_id !== t.id) throw Error();
        const rows = queueRows(q,index);
        if (!rows) throw Error();
        const n = nodes.get(t.id);
        if (display) queues.set(t.id,q);
        if (!t.phase && !n.pendingInteractions.length) {
          n.phase = phase(q.phase) || n.phase;
          if (q.active && !live(n.phase)) n.phase='running';
          if (rows.length && !live(n.phase)) n.phase='queued';
          if (workerSession(t)) {
            t.workerPhase = n.phase || (q.active===false ? 'idle' : '');
          }
        }
        if (!live(n.phase) && !rows.length) return null;
        active.add(t.id);
        const history = await must('get_chat_history',{session_ids:[t.id],roles:['user'],order:'desc',limit:1,
          include_rewound:false,include_full_history:false});
        const latest = history.messages?.[0];
        // Retain only the last input identifier in the transient index. Tool
        // events should not cause a full recount of unchanged user history.
        t.latestInputId = latest?.id || latest?.clientId;
        n.latestInputId=t.latestInputId;

        const sender = dispatchSource(latest);
        const src = sender || (workerSession(t) ? t.parentSessionId : '');
        if (index.has(src) && src !== t.id && n.phase !== 'queued') {
          rows.unshift({source:src,title:index.get(src).title,rank:0});
        }
        const detailSources = new Set(rows.map(x=>x.source).filter(Boolean));
        if (display && detailSources.size === 1 && !partnerName(t) && !workerSession(t) &&
            !t.parentSessionId && !t.inferredLead && !ownerId(t) && t.displayParent === undefined) {
          t.displayParent = await firstDispatch(t.id);
        }
        return {target:t.id,rows,anchor:latest?.id || latest?.clientId};
      } catch { partial = true; return null; }
    });
    if (strict && partial) throw Error('Incomplete');
    // Capture actual runtime before any coordinating ancestors are promoted.
    const work=new Set([...nodes].filter(([,n])=>actionable(n.phase)).map(([id])=>id));
    for (const item of details.filter(Boolean)) {
      const {target,rows,anchor} = item;
      const targetRow = index.get(target);
      const targetNode = nodes.get(target);
      const targetLiveOrWaiting = ['running','queued','waiting'].includes(targetNode.phase);
      const sources = new Set(rows.map(x=>x.source).filter(Boolean));
      const isIndependentHumanRoot = display
        && sources.size < 2
        && targetNode.kind !== 'partner'
        && !workerSession(targetRow)
        && !targetRow.parentSessionId
        && !targetRow.inferredLead
        && !ownerId(targetRow)
        && !targetRow.displayParent;
      for (const s of sources) {
        if (isIndependentHumanRoot) continue;
        const parent=nodes.get(s);
        const queuedLink=!!rows.find(r=>r.source===s)?.rank;
        // Static stopped/errored historical workers under a stale-archived sub-lead
        // must not promote the archived bridge into running/active on canvas or archive checks.
        if (workerSession(targetRow) && isStaleArchivedRow(index.get(s)) && !targetLiveOrWaiting && !queuedLink) continue;
        if (display && !live(parent.phase) && !targetLiveOrWaiting && !queuedLink) parent.hasPendingTasks=true;
        else if (!live(parent.phase)) {
          parent.phase=queuedLink ? 'queued' : 'running';
          parent.isCoordinating=true;
        }
        active.add(s);
        if (!display || targetNode.kind!=='partner') edges.push([key(s),key(target)]);
      }
      if (sources.size >= 2) {
        merges.push(item);
        const previous = recent.get(target);
        if (!strict && rows[0]?.rank===0 && anchor) {
          if (previous?.sources.has(rows[0].source)) {
            for (const sid of sources) previous.sources.add(sid);
          } else recent.set(target,{sources,anchor,at:now()});
        }
      } else if (!strict && (!rows[0]?.source || !recent.get(target)?.sources.has(rows[0].source))) recent.delete(target);
    }
    for (const [target,m] of recent) {
      if (!index.has(target) || now()-m.at>1800000) { recent.delete(target); continue; }
      if (active.has(target) || nodes.get(target).phase !== 'done') continue;
      // Only delivered messages count for completion. A cancelled queue item is never a source.
      const history=await must('get_chat_history',{session_ids:[target],roles:['user'],order:'desc',limit:100,
        include_rewound:false,include_full_history:false});
      const end=history.messages?.findIndex(x=>(x.id || x.clientId)===m.anchor);
      if (!(end>=0)) continue;
      const sent=new Set(history.messages.slice(0,end+1).map(dispatchSource));
      if ([...sent].some(id=>!m.sources.has(id))) continue;
      const rows = [...sent].filter(id=>index.has(id)).reverse().map(source=>({source,title:index.get(source).title,done:true}));
      if (rows.length>=2 || (strict && sent.size>=2)) merges.push({target,rows,done:true});
    }
    // A receipt, Worker report or human follow-up carries no live sender.
    // Recover the original ticket identity for display only. Never manufacture
    // an executing queue row, a cancellation right or a completion candidate.
    if (display) {
      // Inbox-only cards are a display projection. They never count as a
      // running child or prove completion during the strict safety pass.
      for (const [id,t] of index) if (listed(t)) active.add(id);
      const incoming = new Set(edges.map(([,child])=>child));
      // Inspect each ancestor once, including quiet tickets discovered only
      // through the first dispatch. The active set bounds cycles and diamonds.
      let frontier = [...active];
      while (frontier.length) {
        const ancestry = await limited(frontier, async id=>{
          const t=index.get(id);
          if (nodes.get(id).kind==='partner') return null;
          const parent=t.parentSessionId || t.inferredLead || (t.displayParent ?? (!workerSession(t) && await firstDispatch(id)));
          if (!parent && !workerSession(t) && !t.userSendAt && !t.user_send_at && listed(t))
            t.humanOpening=await humanOpening(id);
          return local(parent) && parent!==id ? {id,parent,explicit:!!t.parentSessionId} : null;
        });
        frontier=[];
        for (const {id,parent,explicit} of ancestry.filter(Boolean)) {
          const n=nodes.get(id);
          n.ticketOrigin=true;
          if (!index.has(parent) || (!explicit && incoming.has(n.id))) continue;
          const p=nodes.get(parent);
          edges.push([p.id,n.id]);
          if (active.has(parent)) continue;
          active.add(parent);
          frontier.push(parent);
          if (['running','queued','waiting'].includes(n.phase)) {
            p.phase=n.phase==='queued' ? 'queued' : 'running';
            p.isCoordinating=true;
          } else p.hasPendingTasks=true;
        }
      }
    }
    if (display) {
      groupOwners(index,nodes,active,edges,shared);
      for (const n of nodes.values()) if (n.pendingInteractions.length) work.add(n.sessionId);
      projectBranches(index,nodes,active,edges,work);
      // Attach unarchived resident Orca workers under any already-visible lead/coordinator
      // so quiet standing-by team members (e.g. idle workers last active days ago) remain
      // visible in Chancery without promoting idle partners/roots or archived/stale leads.
      const edgeSet = new Set(edges.map(([a,b])=>a+'\0'+b));
      let residentAdded = true;
      while (residentAdded) {
        residentAdded = false;
        for (const [id,t] of index) {
          if (active.has(id) || !workerSession(t) || excluded(t) || scheduled(t)) continue;
          const parent = t.parentSessionId || t.inferredLead;
          if (!parent || parent===id || !active.has(parent)) continue;
          const pRow = index.get(parent);
          if (!pRow || pRow.orcaRole!=='lead' || isStaleArchivedRow(pRow) || excluded(pRow) || scheduled(pRow)) continue;
          const n = nodes.get(id), p = nodes.get(parent);
          if (!n || !p) continue;
          n.ticketOrigin = true;
          active.add(id);
          const ek = p.id+'\0'+n.id;
          if (!edgeSet.has(ek)) {
            edgeSet.add(ek);
            edges.push([p.id,n.id]);
          }
          residentAdded = true;
        }
      }
    }
    const visible = [...active].map(id=>nodes.get(id));
    for (const refs of shared.values()) {
      const items=[...refs.values()];
      visible.push({id:'companion-group-'+encodeURIComponent(items[0].companionId), sessionId:'',
        role:items[0].companionName || 'Companion', kind:'session', phase:'waiting',
        approvalGroup:true, pendingInteractions:items});
    }
    if (display) {
      const down = new Map();
      for (const [from, to] of edges) {
        if (!down.has(from)) down.set(from, []);
        down.get(from).push(to);
      }
      const byKey = new Map(visible.map(n => [n.id, n]));
      for (const n of visible) {
        const seen = new Set(down.get(n.id) || []);
        for (const cid of seen) {
          const child = byKey.get(cid);
          if (!child) continue;
          if (['running', 'queued'].includes(child.phase)) { n.hasActiveDescendants = true; break; }
          for (const sub of down.get(cid) || []) seen.add(sub);
        }
      }
      for (const n of visible) if (n.sessionId) {
        const base=baseline(n,index.get(n.sessionId),queues.get(n.sessionId));
        // Keep the task description available in the drawer while the card changes.
        n.humanSummary=base;
        n.cardSummary=activity?.seed(n,base) ?? base;
      }
    }
    const children = new Set(edges.map(([,child])=>child));
    for (const n of visible) if (!n.ticketOrigin && !children.has(n.id) && n.kind==='ticket') n.kind='session';
    const view={nodes:visible,merges,partial,...overviewLayout(visible,edges)};
    if (display) rememberMenu(view,new Set([...schedules,...suppressed,...[...nodes].filter(([id,n])=>
      n.kind==='partner' || n.kind==='worker' || n.ticketOrigin || ownerId(index.get(id))).map(([id])=>id)]));
    return {index,active,view,evidence,nodes};
  }

  // The latest input can be a human follow-up, and the host origin filter
  // does not include all historical hand-offs. Walk both live and opening
  // links before any write, including ancestry missing from the task list.
  async function blockActiveAncestors(index,active,nodes) {
    const waitingAncestors=new Set([...active].filter(id=>{
      const r=index.get(id);
      return r && (nodes?.get(id)?.phase==='waiting' || phase(r.phase)==='waiting' || hasPendingSignal(r) || pending(r).length);
    }));
    let frontier=[...active];
    while (frontier.length) {
      const pairs=await limited(frontier,async id=>{
        const row=index.get(id);
        if (!row || partnerName(row)) return [];
        const history=await must('get_chat_history',{session_ids:[id],roles:['user'],order:'asc',
          limit:1,include_rewound:false,include_full_history:false});
        if (!Array.isArray(history.messages)) throw Error('Missing dispatch history');
        const isWaiting=waitingAncestors.has(id);
        const curPhase=nodes?.get(id)?.phase || phase(row.phase);
        const liveOrWaiting=isWaiting || ['running','queued','waiting'].includes(curPhase) ||
          hasLiveWorkerSignal(row) || hasWaitingWorkerSignal(row);
        return [row.parentSessionId,row.inferredLead,dispatchSource(history.messages[0])]
          .filter(Boolean).map(parent=>({childId:id,childRow:row,parent,isWaiting,liveOrWaiting}));
      });
      frontier=[];
      for (const {childRow,parent,isWaiting,liveOrWaiting} of pairs.flat()) {
        if (!index.has(parent)) continue;
        // Static stopped/errored historical remnants under archived or stale-archived
        // sub-leads must not poison today's completed root session into active.
        if (!liveOrWaiting && (isStaleArchivedRow(childRow) ||
            (workerSession(childRow) && isStaleArchivedRow(index.get(parent))))) continue;
        const newlyWaiting = isWaiting && !waitingAncestors.has(parent);
        if (newlyWaiting) waitingAncestors.add(parent);
        if (active.has(parent) && !newlyWaiting) continue;
        active.add(parent);
        frontier.push(parent);
      }
    }
    return waitingAncestors;
  }

  const reject = (reason, code = 'UNVERIFIED') => Object.assign(Error(reason || code), { code, reason: reason || code });
  const hasPendingSignal = (x, depth = 0) => {
    if (!x || typeof x !== 'object' || depth > 4) return false;
    return !!(x.waiting || x.pendingQuestion || x.pending_question || x.pendingApproval ||
      x.pending_approval || x.pendingApprovals?.length || x.pending_approvals?.length ||
      x.pendingInteractions?.length || x.pending_interactions?.length || x.section === 'needs_attention' ||
      (x.attention && !x.unread) ||
      [x.activity, x.state].some(n => hasPendingSignal(n, depth + 1)));
  };
  const hasRunningSignal = (x, depth = 0) => {
    if (!x || typeof x !== 'object' || depth > 4) return false;
    return !!(x.running || x.active || x.currentTurnActive || x.current_turn_active ||
      x.toolInFlight || x.tool_in_flight || Number(x.queuedCount || x.queued_count || 0) !== 0 ||
      x.section === 'working' || ['running','queued'].includes(phase(x.phase || x.activity?.phase)) ||
      [x.activity, x.state].some(n => hasRunningSignal(n, depth + 1)));
  };
  const hasLiveWorkerSignal = (r, q) => !!(
    hasRunningSignal(r) || (q && hasRunningSignal(q)) ||
    (q && (q.active !== false || Number(q.queued_count) !== 0 || !Array.isArray(q.queue) || q.queue.length > 0 || q.graceful_stop_state)) ||
    Number(r?.queuedCount || r?.queued_count || 0) !== 0 ||
    r?.tool_in_flight || r?.toolInFlight || r?.currentTurnActive || r?.current_turn_active || r?.active || r?.running ||
    ['running','queued'].includes(phase(r?.phase)) ||
    ['running','queued'].includes(phase(r?.activity?.phase)) ||
    ['running','queued'].includes(phase(q?.phase))
  );
  const badWorkerPhase = p => {
    if (!p) return false;
    const m = phase(p);
    return ['error','needs_fix','stopped','interrupted'].includes(m) || String(p).toLowerCase().trim() === 'blocked';
  };
  const hasErrorWorkerSignal = (r, q) => !!(
    r?.errored || r?.error || r?.activity?.errored || r?.activity?.error || r?.state?.errored || r?.state?.error ||
    badWorkerPhase(r?.phase) || badWorkerPhase(r?.activity?.phase) || badWorkerPhase(r?.state?.phase) ||
    (q && (q.errored || q.error || q.queue_block || q.queue_stall || q.queue_paused || badWorkerPhase(q.phase)))
  );
  const hasWaitingWorkerSignal = (r, q) => !!(
    hasPendingSignal(r) || (q && hasPendingSignal(q)) ||
    (r && pending(r).length > 0) || (r && ownerBlocked(r)) ||
    phase(r?.phase) === 'waiting' || phase(r?.activity?.phase) === 'waiting' || phase(q?.phase) === 'waiting' ||
    r?.pending_question || r?.pendingQuestion || r?.pending_approval || r?.pendingApproval ||
    r?.pending_approvals?.length || r?.pendingApprovals?.length ||
    r?.pending_interactions?.length || r?.pendingInteractions?.length
  );

  async function verifyEpoch(epoch, scope, { allowCurrentId = '', orphan = false } = {}) {
    const ids = scope?.ids || [];
    const rows = scope?.rows || [];
    if (hasScopeChanged(epoch, ids, allowCurrentId)) throw reject('STALE');
    if (hasCompanionChanged(epoch)) {
      await refresh(true);
      if (hasScopeChanged(epoch, ids, allowCurrentId)) throw reject('STALE');
      for (const row of rows) {
        if (!row) continue;
        if (orphan && orphanProtected(row)) {
          throw reject(pending(row).length || ownerBlocked(row) ? 'PENDING_APPROVAL' : 'UNVERIFIED');
        }
        if (pending(row).length || ownerBlocked(row)) throw reject('PENDING_APPROVAL');
      }
      if (companionsUnverified()) throw reject('STALE');
      markCompanionsVerified(epoch);
    }
  }

  async function safePlan(target, lastId = '', single = false) {
    const epoch=captureEpoch();
    if (!single && !local(foreground())) throw reject('STALE');
    const {index,view,active,evidence,nodes} = await collect(true);
    const waitingAncestors = await blockActiveAncestors(index,active,nodes);
    const merge = view.merges.find(m => m.target === target && m.done);
    if (!single && !merge) throw reject('STALE');
    const selected=single ? cached?.view.nodes.find(n=>n.sessionId===target) : null;
    const inbox=selected?.inbox===true;
    const cascade=single && selected?.kind==='session' && !selected.ownerId && !selected.ticketOrigin;
    const lineage=cascade ? await cascadeLineage(index,evidence,limited,must,dispatchSource) : null;
    if (lineage?.parents.has(target)) throw reject('STALE');
    const verifiedParent=new Map();
    const eligible=(id,t)=>{
      const allowCurrent=single && id===target;
      return local(id) && (allowCurrent || id!==foreground()) &&
        !protectedRoot({id},{allowCurrent}) &&
        !protectedEntry(t,{allowCurrent}) &&
        !completionConflict(t) && !ownerBlocked(t);
    };
    const protect=t=>inbox ? inboxProtected(t) : protectedRoot(t,{allowCurrent:single && t?.id===target});
    if (single) {
      const item=index.get(target);
      if (!item) throw reject('STALE');
      if (isPinnedEntry(item)) throw reject('PINNED');
      if (scheduled(item) || excluded(item) || partnerName(item) || protect(item) || !allowedTaskSource(item.source))
        throw reject(ownerBlocked(item) ? 'PENDING_APPROVAL' : 'PROTECTED');
      if (inbox && (item.section!=='inbox' || item.kind!=='task' || ownerId(item)!==selected.ownerId ||
          item.attention && !item.unread)) {
        throw reject(item.attention && !item.unread ? 'PENDING_APPROVAL' : 'STALE');
      }
      if (item.parentSessionId || (selected?.kind==='ticket' && !selected.ownedTask)) {
        const sender=await firstDispatch(target,true);
        if (!local(sender) || sender===target || (item.parentSessionId && sender!==item.parentSessionId)) throw reject('PROTECTED');
      }
    }
    if (!rowStampMs(index.get(target))) throw reject('STALE');
    const checked = new Set(), verifiedWorkers = new Set(), archivedWorkers = new Set(), verifiedBridges = new Set(), verifiedLeads = new Set();
    let denyReason = '';
    const note = r => { if (!denyReason && r) denyReason = r; };
    const isHistoricalBridgeParent = pid => !!(pid && (lineage?.bridges.has(pid) || verifiedBridges.has(pid)));
    const safe = async (id,path=new Set()) => {
      const isChild = id !== target;
      const t = index.get(id);
      const isCascadeLeadParent = pid => !!(pid && (pid === target || path.has(pid) || checked.has(pid)) &&
        (verifiedLeads.has(pid) || index.get(pid)?.orcaRole === 'lead' || evidence.get(pid)?.orcaRole === 'lead'));
      const directParents = cascade && isChild ? lineage.direct.get(id) : null;
      const archivedWorker = !!(cascade && isChild && t && workerSession(t) && (
        isHistoricalBridgeParent(verifiedParent.get(id)) ||
        (directParents?.size > 0 && [...directParents].every(isHistoricalBridgeParent))
      ));
      const liveLeadWorker = !!(cascade && isChild && t && workerSession(t) && !archivedWorker &&
        isCascadeLeadParent(verifiedParent.get(id)) &&
        (!directParents?.size || [...directParents].every(pid => isHistoricalBridgeParent(pid) || isCascadeLeadParent(pid))));
      const staleArchivedBridge = !!(cascade && isChild && isStaleArchivedRow(t));
      if (path.has(id)) { note(isChild ? 'CHILD_CONFLICT' : 'UNVERIFIED'); return false; }
      if (archivedWorker || liveLeadWorker) {
        if (verifiedWorkers.has(id)) return true;
        if (isPinnedEntry(t)) { note('PINNED'); return false; }
        if (hasWaitingWorkerSignal(t)) { note('PENDING_APPROVAL'); return false; }
        if (hasLiveWorkerSignal(t)) { note('ACTIVE_CHILDREN'); return false; }
        if (liveLeadWorker && (hasErrorWorkerSignal(t) || t.device || t.deviceId || t.remote || t.shared_task)) {
          note('CHILD_CONFLICT'); return false;
        }
        const d = await must('get_task_digest',{session_id:id});
        const q = await must('list_session_queue',{session_id:id});
        if (d.session_id!==id || q.session_id!==id) { note('CHILD_CONFLICT'); return false; }
        if (isPinnedEntry(d)) { note('PINNED'); return false; }
        if (hasWaitingWorkerSignal(d,q)) { note('PENDING_APPROVAL'); return false; }
        if (hasLiveWorkerSignal(d,q)) { note('ACTIVE_CHILDREN'); return false; }
        if (liveLeadWorker && (
          hasErrorWorkerSignal(d,q) || d.device || d.deviceId || d.remote || d.shared_task ||
          (d.phase && !['done','idle'].includes(phase(d.phase))) ||
          (d.activity?.phase && !['done','idle'].includes(phase(d.activity.phase))) ||
          (q.phase && !['done','idle'].includes(phase(q.phase)))
        )) {
          note('CHILD_CONFLICT'); return false;
        }
        const children = await list('list_tasks','tasks',{view:'all',origin_session_id:id,limit:100});
        const descIds = new Set([
          ...children.filter(available).map(c => c.id),
          ...[...index.values()].filter(c => c.parentSessionId === id || c.inferredLead === id).map(c => c.id),
          ...(lineage.children.get(id) || []),
        ]);
        if (descIds.size > 0) {
          const anyWaiting = [...descIds].some(cid => {
            const c = index.get(cid) || children.find(x => x.id === cid);
            return c && (hasWaitingWorkerSignal(c) || waitingAncestors.has(cid));
          });
          note(anyWaiting ? 'PENDING_APPROVAL' : 'ACTIVE_CHILDREN');
          return false;
        }
        if (archivedWorker) archivedWorkers.add(id);
        verifiedWorkers.add(id);
        return true;
      }
      if (staleArchivedBridge) {
        if (verifiedBridges.has(id)) return true;
        if (isPinnedEntry(t)) { note('PINNED'); return false; }
        if (hasWaitingWorkerSignal(t)) { note('PENDING_APPROVAL'); return false; }
        if (hasLiveWorkerSignal(t)) { note('ACTIVE_CHILDREN'); return false; }
        const d = await must('get_task_digest',{session_id:id});
        const q = await must('list_session_queue',{session_id:id});
        if (d.session_id!==id || q.session_id!==id) { note('CHILD_CONFLICT'); return false; }
        if (isPinnedEntry(d)) { note('PINNED'); return false; }
        if (hasWaitingWorkerSignal(d,q)) { note('PENDING_APPROVAL'); return false; }
        if (hasLiveWorkerSignal(d,q)) { note('ACTIVE_CHILDREN'); return false; }
        verifiedBridges.add(id);
        const children = await list('list_tasks','tasks',{view:'all',origin_session_id:id,limit:100});
        const descendants = new Set([...index.values()].filter(c=>c.parentSessionId===id || c.inferredLead===id).map(c=>c.id));
        for (const child of lineage.children.get(id) || []) descendants.add(child);
        for (const c of children.filter(available)) descendants.add(c.id);
        for (const child of descendants) {
          const origins=lineage.parents.get(child);
          const direct=lineage.direct.get(child);
          const childRow=index.get(child);
          const archivedWorkerMulti=childRow && workerSession(childRow) &&
            direct?.size>0 && [...direct].every(isHistoricalBridgeParent);
          if (!archivedWorkerMulti && (origins?.size!==1 || !origins.has(id) || direct?.size!==1 || lineage.ambiguous?.has(child))) {
            note('CHILD_CONFLICT');
            return false;
          }
          verifiedParent.set(child,direct?.size ? [...direct][0] : id);
          if (!await safe(child,new Set([...path,id]))) return false;
        }
        return true;
      }
      if (cascade && checked.size+path.size>=MAX_COMPLETIONS && !checked.has(id)) { note('CHILD_CONFLICT'); return false; }
      if (checked.has(id)) return true;
      if (!t || active.has(id) || t.errored || t.waiting || pending(t).length || ownerBlocked(t)) {
        if (!t) note('STALE');
        else if (t.waiting || pending(t).length || ownerBlocked(t) || waitingAncestors.has(id)) note('PENDING_APPROVAL');
        else if (active.has(id) || hasRunningSignal(t)) {
          note(isChild || (!hasRunningSignal(t) && !live(phase(t.phase))) ? 'ACTIVE_CHILDREN' : 'RUNNING');
        }
        else note(isChild ? 'CHILD_CONFLICT' : 'UNVERIFIED');
        return false;
      }
      if (cascade) {
        const session=evidence.get(id);
        if (!session || session.status!=='active' || !allowedTaskSource(session.source) ||
            !t.verified || t.kind!=='task' || !rowStampMs(t) || !eligible(id,t) ||
            !eligible(id,session) || (t.attention && !t.unread)) {
          if (isPinnedEntry(t) || isPinnedEntry(session)) note('PINNED');
          else if (hasPendingSignal(t) || hasPendingSignal(session)) note('PENDING_APPROVAL');
          else if (hasRunningSignal(t) || hasRunningSignal(session)) note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
          else note(isChild ? 'CHILD_CONFLICT' : 'PROTECTED');
          return false;
        }
      }
      const d = await must('get_task_digest',{session_id:id});
      if (cascade && (!eligible(id,d) || parentIds(d).some(x=>x!==verifiedParent.get(id)))) {
        if (isPinnedEntry(d)) note('PINNED');
        else if (hasPendingSignal(d) || ownerBlocked(d)) note('PENDING_APPROVAL');
        else if (hasRunningSignal(d)) note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
        else note(isChild ? 'CHILD_CONFLICT' : 'PROTECTED');
        return false;
      }
      // Worker metadata has no phase. Require both a quiet live queue and a
      // fresh, explicitly finished digest. Idle alone never proves completion.
      if (workerSession(t) && !t.phase) {
        if (!['idle','done'].includes(t.workerPhase) || phase(d.phase)!=='done') {
          note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
          return false;
        }
        t.phase='done';
      }
      const allowCurrent = single && id === target;
      if (ownerBlocked(d) || isPinnedEntry(d) || (!allowCurrent && (d.isCurrent || d.is_current)) || completionConflict(d) || completionConflict(t)) {
        if (isPinnedEntry(d) || isPinnedEntry(t)) note('PINNED');
        else if (ownerBlocked(d) || hasPendingSignal(d) || hasPendingSignal(t)) note('PENDING_APPROVAL');
        else if (hasRunningSignal(d) || hasRunningSignal(t)) note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
        else note(isChild ? 'CHILD_CONFLICT' : 'UNVERIFIED');
        return false;
      }
      if (single && id===target && (workerSession(d) || partnerName(d))) { note('PROTECTED'); return false; }
      if (![t,d].every(n=>isFinishedNode({...n, phase:phase(n.phase), queuedCount:n.queuedCount ?? n.queued_count,
          reviewStatus:n.reviewStatus || n.review_status, pendingQuestion:n.pendingQuestion || n.pending_question,
          pendingInteractions:n.pendingInteractions || n.pending_interactions}))) {
        if (hasPendingSignal(d) || hasPendingSignal(t)) note('PENDING_APPROVAL');
        else if (hasRunningSignal(d) || hasRunningSignal(t)) note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
        else note(isChild ? 'CHILD_CONFLICT' : 'UNVERIFIED');
        return false;
      }
      if (inbox || (cascade && (id!==target || lineage.children.has(id)))) {
        const q=await must('list_session_queue',{session_id:id});
        if ((cascade && !eligible(id,{...q,phase:undefined})) || q.session_id!==id || q.active!==false || q.queued_count!==0 || !Array.isArray(q.queue) ||
            q.queue.length || q.queue_block || q.queue_stall || q.queue_paused || q.graceful_stop_state ||
            !['idle','done'].includes(phase(q.phase)) || d.device || d.tool_in_flight || d.currentTurnActive ||
            d.active || d.running || d.pending_question!==null || d.queue_block || d.shared_task ||
            d.pending_approval || d.pendingApproval || d.pending_approvals?.length) {
          if (hasPendingSignal(d) || hasPendingSignal(q)) note('PENDING_APPROVAL');
          else if (q.active || q.queued_count || q.queue?.length || hasRunningSignal(d) || hasRunningSignal(q)) note(isChild ? 'ACTIVE_CHILDREN' : 'RUNNING');
          else note(isChild ? 'CHILD_CONFLICT' : 'PROTECTED');
          return false;
        }
      }
      const history=await must('get_chat_history',{session_ids:[id],roles:['user'],order:'desc',limit:1,
        include_rewound:false,include_full_history:false});
      if (!Array.isArray(history.messages)) return false;
      const msg=history.messages[0], origin=msg?.agentMeta?.origin;
      const outcome=msg?.agentMeta?.receipt_status || origin?.receipt_status || origin?.dispatchReceipt?.status ||
        msg?.agentMeta?.dispatchReceipt?.status || msg?.content?.receipt_status;
      if (outcome && !['done','passed','succeeded'].includes(outcome)) { note(isChild ? 'CHILD_CONFLICT' : 'UNVERIFIED'); return false; }
      if (d.session_id !== id || !available(d) || d.error || d.queued_count !== 0 ||
          (d.activity?.phase && phase(d.activity.phase)!=='done') || d.queue_paused) {
        note(isChild ? 'CHILD_CONFLICT' : 'RUNNING');
        return false;
      }
      if (cascade && id!==target) {
        const messages=await list('get_chat_history','messages',{session_ids:[id],roles:['user'],
          order:'asc',limit:100,include_rewound:false,include_full_history:false});
        if (!await verifyTicket(id,verifiedParent.get(id),t,messages,dispatchSource,lineage.reportsTo)) { note('CHILD_CONFLICT'); return false; }
      }
      if (t.orcaRole === 'lead' || evidence.get(id)?.orcaRole === 'lead' || d.orcaRole === 'lead') {
        verifiedLeads.add(id);
      }
      const children = await list('list_tasks','tasks',{view:'all',origin_session_id:id,limit:100});
      // A child outside the verified group must be checked, even when it was hidden on the canvas.
      const descendants = new Set([...index.values()].filter(c=>c.parentSessionId===id || c.inferredLead===id).map(c=>c.id));
      for (const child of lineage?.children.get(id) || []) descendants.add(child);
      if (single) {
        for (const [from,to] of cached.view.links) {
          if (from!==key(id)) continue;
          const child=cached.view.nodes.find(n=>n.id===to);
          if (!child?.sessionId || (child.phase!=='done' && !(child.kind==='worker' && child.phase==='idle'))) {
            note(child?.phase==='waiting' || child?.pendingInteractions?.length ? 'PENDING_APPROVAL' : 'ACTIVE_CHILDREN');
            return false;
          }
          descendants.add(child.sessionId);
        }
      }
      for (const c of children.filter(available)) {
        if (cascade && workerSession(c)) {
          descendants.add(c.id);
          continue;
        }
        if (cascade && (!eligible(c.id,c) || parentIds(c).some(p=>p!==id))) {
          if (isPinnedEntry(c)) note('PINNED');
          else if (hasPendingSignal(c)) note('PENDING_APPROVAL');
          else if (hasRunningSignal(c)) note('ACTIVE_CHILDREN');
          else note('CHILD_CONFLICT');
          return false;
        }
        if (!index.has(c.id) || phase(c.phase)!=='done' || completionConflict(c) || ownerBlocked(c)) {
          if (hasPendingSignal(c) || ownerBlocked(c)) note('PENDING_APPROVAL');
          else if (hasRunningSignal(c) || ['running','queued'].includes(phase(c.phase))) note('ACTIVE_CHILDREN');
          else note('CHILD_CONFLICT');
          return false;
        }
        descendants.add(c.id);
      }
      for (const child of descendants) {
        if (cascade) {
          const origins=lineage.parents.get(child);
          const direct=lineage.direct.get(child);
          const childRow=index.get(child);
          const archivedWorkerMulti=childRow && workerSession(childRow) &&
            direct?.size>0 && [...direct].every(isHistoricalBridgeParent);
          if (!archivedWorkerMulti && (origins?.size!==1 || !origins.has(id) || direct?.size!==1 || lineage.ambiguous?.has(child))) {
            note('CHILD_CONFLICT');
            return false;
          }
          verifiedParent.set(child,direct?.size ? [...direct][0] : id);
        }
        if (!await safe(child,new Set([...path,id]))) return false;
      }
      checked.add(id);
      return true;
    };
    if (!await safe(target)) throw reject(denyReason || 'UNVERIFIED');
    const choices = [];
    const ordered=single ? [{source:target,title:index.get(target).title}] : merge.rows.slice().sort((a,b)=>Number(a.source===lastId)-Number(b.source===lastId));
    for (const {source:id,title} of ordered) {
      const t = index.get(id);
      const allowCurrent = single && id === target;
      if (!rowStampMs(t) || !t.title || (!allowCurrent && (id===foreground() || t.isCurrent)) || isPinnedEntry(t) || (!single && t.parentSessionId) || workerSession(t) ||
          protect(t) || !allowedTaskSource(t.source) || !await safe(id)) continue;
      choices.push({id,title,stamp:rowStampMs(t)});
    }
    const connectedBridges=new Set(verifiedBridges);
    if (lineage) {
      const bridgeQueue=[...verifiedParent.values()];
      for (const wid of verifiedWorkers) {
        for (const dp of lineage.direct.get(wid) || []) bridgeQueue.push(dp);
      }
      while (bridgeQueue.length) {
        const parent=bridgeQueue.pop();
        if (!lineage.bridges.has(parent) || connectedBridges.has(parent)) continue;
        connectedBridges.add(parent);
        const link=lineage.bridges.get(parent);
        if (link?.parent) bridgeQueue.push(link.parent);
        for (const cand of link?.candidates || []) bridgeQueue.push(cand);
      }
    }
    if (lastId) {
      // Repeat lineage discovery after asynchronous sibling checks. This also
      // catches workers added without a task event or visible inbox entry.
      const finalRows=await list('list_sessions','sessions',sessionQuery);
      const finalIndex=new Map(finalRows.filter(available).map(s=>[s.id,s]));
      if (cascade) await lineage.recheck(finalRows, new Set([...connectedBridges].filter(id=>lineage.bridges.has(id))));
      for (const id of checked) {
        const s=finalIndex.get(id);
        if (cascade && (!s || !eligible(id,s) || s.status!=='active' || !allowedTaskSource(s.source) ||
            JSON.stringify(parentIds(s))!==JSON.stringify(parentIds(evidence.get(id))))) {
          throw reject(isPinnedEntry(s) ? 'PINNED' : 'STALE');
        }
        if (!s || ownerBlocked(s) || (single && id===target && (partnerName(s) || protect(s))) ||
            isPinnedEntry(s) || completionConflict(s) || s.lastActivityAt!==index.get(id).sessionStamp ||
            s.parentSessionId!==index.get(id).parentSessionId) {
          throw reject(isPinnedEntry(s) ? 'PINNED' : ownerBlocked(s) ? 'PENDING_APPROVAL' : 'STALE');
        }
      }
      for (const id of [...verifiedWorkers, ...verifiedBridges]) {
        const s=finalIndex.get(id);
        const liveErr = !!(s && verifiedWorkers.has(id) && !archivedWorkers.has(id) && hasErrorWorkerSignal(s));
        if (s && (ownerBlocked(s) || isPinnedEntry(s) || hasWaitingWorkerSignal(s) || hasLiveWorkerSignal(s) || liveErr ||
            s.lastActivityAt!==index.get(id).sessionStamp || (s.parentSessionId || s.parent_session_id)!==index.get(id).parentSessionId)) {
          throw reject(isPinnedEntry(s) ? 'PINNED' : hasWaitingWorkerSignal(s) ? 'PENDING_APPROVAL' : liveErr ? 'CHILD_CONFLICT' : 'ACTIVE_CHILDREN');
        }
      }
      for (const s of finalIndex.values()) {
        if (parentIds(s).some(parent=>checked.has(parent) || connectedBridges.has(parent)) &&
            !checked.has(s.id) && !verifiedWorkers.has(s.id) && !verifiedBridges.has(s.id))
          throw reject('ACTIVE_CHILDREN');
        if (inbox && workerSession(s) && !s.parentSessionId && !checked.has(s.id) && !verifiedWorkers.has(s.id)) {
          const prior=index.get(s.id);
          if (!prior) {
            const owner=await firstDispatch(s.id,true);
            if (!owner || checked.has(owner) || connectedBridges.has(owner))
              throw reject('ACTIVE_CHILDREN');
          } else if (prior.inferredLead && (checked.has(prior.inferredLead) || connectedBridges.has(prior.inferredLead))) {
            throw reject('ACTIVE_CHILDREN');
          } else if (prior.sessionStamp!==s.lastActivityAt) {
            const owner=await firstDispatch(s.id,true);
            if (owner && (checked.has(owner) || connectedBridges.has(owner)))
              throw reject('ACTIVE_CHILDREN');
            if (prior.inferredLead && owner!==prior.inferredLead) throw reject('STALE');
          }
        }
      }
      const children=await list('list_tasks','tasks',{view:'all',origin_session_id:lastId,limit:100});
      if (children.some(c=>available(c) && (
        verifiedWorkers.has(c.id)
          ? (ownerBlocked(c) || isPinnedEntry(c) || hasWaitingWorkerSignal(c) || hasLiveWorkerSignal(c) ||
             (!archivedWorkers.has(c.id) && hasErrorWorkerSignal(c)))
          : (!checked.has(c.id) || phase(c.phase)!=='done' || completionConflict(c))
      ))) throw reject('ACTIVE_CHILDREN');
    }
    if (inbox) {
      const rows=await list('list_tasks','tasks',{view:'all',limit:100});
      for (const child of rows) {
        if (checked.has(child.id) && (ownerBlocked(child) || phase(child.phase)!=='done' || completionConflict(child) ||
            child.lastActivityAt!==index.get(child.id).taskStamp)) {
          throw reject(ownerBlocked(child) ? 'PENDING_APPROVAL' : 'STALE');
        }
      }
      if (cascade) {
        for (const id of checked) {
          const match=rows.filter(t=>t.id===id);
          if (match.length!==1 || !eligible(id,match[0]) || match[0].kind!=='task' ||
              match[0].section!==index.get(id).section || match[0].attention && !match[0].unread)
            throw reject(isPinnedEntry(match[0]) ? 'PINNED' : 'STALE');
        }
        if (rows.some(t=>!checked.has(t.id) && !verifiedWorkers.has(t.id) && parentIds(t).some(x=>checked.has(x)))) throw reject('ACTIVE_CHILDREN');
      }
      const matches=rows.filter(t=>t.id===target), t=matches[0];
      if (matches.length!==1 || t.kind!=='task' || t.section!=='inbox' || excluded(t) ||
          isPinnedEntry(t) || t.lastActivityAt!==index.get(target).taskStamp ||
          ownerId(t)!==selected.ownerId || phase(t.phase)!=='done' || completionConflict(t) ||
          protect(t) || (t.attention && !t.unread)) {
        throw reject(isPinnedEntry(t) ? 'PINNED' : (ownerBlocked(t) || (t.attention && !t.unread)) ? 'PENDING_APPROVAL' : 'STALE');
      }
    }
    const scopeIds = new Set([target, ...checked, ...verifiedWorkers, ...verifiedBridges, ...connectedBridges]);
    if (lastId) scopeIds.add(lastId);
    for (const pid of verifiedParent.values()) if (pid) scopeIds.add(pid);
    for (const r of merge?.rows || []) if (r?.source) scopeIds.add(r.source);
    for (const id of [...scopeIds]) {
      const row = index.get(id);
      if (row?.parentSessionId) scopeIds.add(row.parentSessionId);
      if (row?.inferredLead) scopeIds.add(row.inferredLead);
    }
    const scope = {
      ids: [...scopeIds],
      rows: [...new Set([target, ...checked, ...verifiedWorkers, ...verifiedBridges])].map(id => index.get(id)).filter(Boolean),
    };
    await verifyEpoch(epoch, scope, { allowCurrentId: single ? target : '' });
    // Set insertion is postorder: every verified child precedes its parent.
    const ids=cascade ? [...checked] : [target];
    const targetRow=index.get(target);
    return {target,choices,stamp:rowStampMs(targetRow),rawStamp:[targetRow.taskStamp,targetRow.sessionStamp],ids,scope,
      proof:[
        ...ids.map(id=>[id,verifiedParent.get(id),index.get(id).taskStamp,index.get(id).sessionStamp]),
        ...[...verifiedWorkers].sort().map(id=>['worker',id,verifiedParent.get(id),index.get(id).sessionStamp]),
        ...[...verifiedBridges].sort().map(id=>['bridge',id,verifiedParent.get(id),index.get(id).sessionStamp])
      ]};
  }

  async function dismissOrphan(node) {
    const target=node.sessionId, epoch=captureEpoch();
    const blocked={code:'UNVERIFIED'};
    const args={session_id:target};
    let orphanParent='';
    const orphanScopeIds=()=>orphanParent ? [target,orphanParent] : [target];
    const current=()=>foreground()!==target && (!orphanParent || foreground()!==orphanParent) &&
      !hasScopeChanged(epoch,orphanScopeIds(),'');
    if (!current() || node.groupedApproval || node.pendingInteractions?.length ||
        node.isCoordinating || cached.view.links.some(pair=>pair.includes(node.id))) return blocked;
    // Use the unfiltered host indexes, including quiet parents and hidden
    // children. The digest on some hosts omits the archived flag.
    const [sessions,tasks,children,history]=await Promise.all([
      list('list_sessions','sessions',sessionQuery),
      list('list_tasks','tasks',{view:'all',limit:100}),
      list('list_tasks','tasks',{view:'all',origin_session_id:target,limit:100}),
      list('get_chat_history','messages',{session_ids:[target],roles:['user'],
        order:'asc',limit:100,include_rewound:false,include_full_history:false}),
      refresh(true)
    ]);
    const matches=sessions.filter(x=>x.id===target);
    const t=matches[0], task=tasks.find(x=>x.id===target);
    const validListing=rows=>{
      const found=rows.filter(x=>x.id===target);
      if (!found.length) return node.kind==='worker' && workerSession(t) && !task;
      const row=found[0];
      return found.length===1 && !scheduled(row) && !excluded(row) && available(row) && !excluded(t) &&
        row.section===node.section && ownerId(row)===node.ownerId && !orphanProtected(row) &&
        !partnerName(row) && safeOrphanIdentity({...t,...row}) &&
        Math.max(stampMs(t.lastActivityAt),stampMs(row.lastActivityAt))===node.lastActivityAt;
    };
    if (matches.length!==1 || scheduled(t) || !validListing(tasks) || excluded(t) || !safeOrphanIdentity(t) || orphanProtected(t) || pending(t).length ||
        (task && (!safeOrphanIdentity({...t,...task}) || orphanProtected(task) || pending(task).length || partnerName(task))) ||
        Math.max(stampMs(t.lastActivityAt),stampMs(task?.lastActivityAt))!==node.lastActivityAt ||
        children.some(available) || tasks.filter(x=>x.id===target).length>1) return blocked;
    const parents=x=>[x?.parentSessionId,x?.parent_session_id,x?.orcaLeadSessionId,
      x?.originSessionId,x?.origin_session_id,x?.leadSessionId].filter(Boolean);
    const ids=new Set([...parents(t),...parents(task)]);
    // A later hand-off cannot establish ownership. Conflicting dispatches
    // anywhere between the opening and latest user turn veto the write.
    if (!ids.size && !dispatchSource(history[0])) return blocked;
    for (const msg of history) {
      if (msg?.role!=='user' || (msg.sessionId && msg.sessionId!==target)) return blocked;
      const origin=msg.agentMeta?.origin;
      const sender=dispatchSource(msg);
      if (sender) ids.add(sender);
      else if (origin?.senderSessionId || origin?.leadSessionId) return blocked;
      if (origin?.leadSessionId) ids.add(origin.leadSessionId);
    }
    const [parent]=ids;
    if (ids.size!==1 || !local(parent) || [target,foreground()].includes(parent)) return blocked;
    orphanParent=parent;
    if (!current()) return blocked;
    const all=[...sessions,...tasks];
    if (all.some(x=>available(x) && (x.id===parent || parents(x).includes(target)))) return blocked;
    // list_tasks omits Workers. Check a missing parent link against their
    // opening dispatch even if the child is folded or currently idle.
    const unlinked=sessions.filter(x=>x.id!==target && available(x) && workerSession(x) && !parents(x).length);
    const linked=await limited(unlinked,async x=>{
      const h=await must('get_chat_history',{session_ids:[x.id],roles:['user'],order:'asc',
        limit:1,include_rewound:false,include_full_history:false});
      const owner=dispatchSource(h.messages?.[0]);
      return !Array.isArray(h.messages) || !local(owner) || owner===target || owner===x.id;
    });
    if (linked.some(Boolean)) return blocked;
    const parentResult=await read('get_task_digest',{session_id:parent});
    const d=parentResult?.data;
    const gone=parentResult?.ok===false && parentResult.errorCode==='NOT_FOUND';
    const archived=parentResult?.ok && d?.ok!==false && d?.session_id===parent &&
      !incomplete(d) && !d.device && !d.active && !d.running && !d.waiting && !d.tool_in_flight &&
      !d.currentTurnActive && !d.queue_block && !d.queue_paused && d.queued_count===0 &&
      d.pending_question===null && !d.pendingApproval && !d.pendingInteractions?.length && !!phase(d.phase) &&
      !['running','waiting','queued'].includes(phase(d.phase)) && d.archived!==false &&
      (!d.status || d.status==='archived') &&
      (d.archived===true || d.status==='archived' ||
       (d.archived==null && !d.status && sessions.some(x=>x.id===parent && x.status==='archived')));
    if (!gone && !archived) return blocked;
    const [digest,q]=await Promise.all([must('get_task_digest',args),must('list_session_queue',args)]);
    if (!safeOrphanRuntime(target,digest,q) || parents(digest).some(x=>x!==parent) ||
        !current() || orphanProtected(t) || pending(t).length) return blocked;
    // Host events can lag. Repeat lineage discovery immediately before
    // mutation and reject newly unlinked workers as well as direct children.
    const [latestTasks,latest,dispatched]=await Promise.all([
      list('list_tasks','tasks',{view:'all',limit:100}),
      list('list_sessions','sessions',sessionQuery),
      list('list_tasks','tasks',{view:'all',origin_session_id:target,limit:100})
    ]);
    const known=new Map(unlinked.map(x=>[x.id,JSON.stringify(x)]));
    const final=latest.filter(x=>x.id===target);
    if (!validListing(latestTasks) || final.length!==1 || JSON.stringify(final[0])!==JSON.stringify(t) ||
        dispatched.some(available) || !current() || orphanProtected(t) ||
        latest.some(x=>available(x) && (x.id===parent || parents(x).includes(target) ||
          (x.id!==target && workerSession(x) && !parents(x).length && known.get(x.id)!==JSON.stringify(x))))) return blocked;
    if (hasCompanionChanged(epoch)) {
      await refresh(true);
      if (!current() || orphanProtected(t) || pending(t).length ||
          (task && (orphanProtected(task) || pending(task).length)) ||
          companionsUnverified()) return blocked;
      markCompanionsVerified(epoch);
    }
    try {
      const receipt=completionReceipt(await write('complete_sessions',{session_ids:[target]}),target);
      return receipt.mode ? receipt : {code:'HOST_REFUSED'};
    } catch { return {code:'NO_RECEIPT'}; }
  }

  async function handle(args = {}) {
    const {action,target,id} = args;
    const reply = payload => ({ok:true,payload});
    const fail = reason => reply(reason ? {code:'UNVERIFIED',reason} : {code:'UNVERIFIED'});
    if (action==='activity') return reply(activity && cached && Array.isArray(args.ids)
      ? activity.updates(cached.view.nodes,args.ids) : []);
    if (action === 'read') {
      if (busy) return cached ? reply(cached.view) : fail();
      if (!args.force && cached && now()-cached.at<5000) return reply(cached.view);
      const started=now();
      if (!updating) updating = collect(false,true).then(async ({view,index}) => {
        // Keep a selected session in its drawer as it finishes. Never list
        // unrelated historical sessions, or infer success from inactivity.
        const prior=cached?.view.nodes.find(n=>n.id===id);
        const finished=index.get(prior?.sessionId);
        if (prior && prior.kind!=='worker' && !prior.ownerId && (!prior.ticketOrigin || view.nodes.some(n=>n.sessionId===finished?.parentSessionId)) && prior.section===undefined && prior.kind!=='partner' && finished && !excluded(finished) && phase(finished.phase)==='done' && !finished.errored &&
            !view.nodes.some(n=>n.id===id)) {
          view.nodes.push({...prior,phase:'done',isCoordinating:false,pendingInteractions:[],
            lastActivityAt:rowStampMs(finished)});
          const node=view.nodes.at(-1);
          const base=baseline(node,finished);
          node.humanSummary=base;
          node.cardSummary=activity?.seed(node,base) ?? base;
          view.groups.push([[prior.id]]);
        }
        await limited(view.nodes.filter(n=>n.sessionId),async node=>{
          Object.assign(node,await overviewRounds(node,index.get(node.sessionId),args.force));
        });
        if (!view.partial) await reconcile?.(view.nodes,started);
        cached = {at:now(),view};
        return view;
      }).finally(()=>{updating=null;});
      try { return reply(await updating); } catch { cached=null; return fail(); }
    }
    if (!local(target) || busy) return fail();
    busy = true;
    try {
      if (updating) await updating;
      if (action === 'dismiss') {
        const node=cached?.view.nodes.find(n=>n.sessionId===target);
        if (!node || cached.view.partial || !node.lastActivityAt || String(node.lastActivityAt)!==id) return fail('STALE');
        if (['error','stopped','interrupted'].includes(node.phase) &&
            ['ticket','session','worker'].includes(node.kind)) {
          const result=await dismissOrphan(node);
          // A rejected card must not invalidate the other visible cards.
          if (result.mode) {
            cached.at=-Infinity;
            cached.view.nodes=cached.view.nodes.filter(n=>n!==node);
          }
          return reply(result);
        }
        if (node.kind==='partner') return fail('PROTECTED');
        if (node.phase!=='done') {
          let hasWaitingChild = false;
          if (node.isCoordinating && cached?.view?.links?.length) {
            const seen = new Set([node.id]);
            for (const cur of seen) {
              for (const [from, to] of cached.view.links) if (from === cur && !seen.has(to)) seen.add(to);
            }
            seen.delete(node.id);
            for (const child of cached.view.nodes) {
              if (seen.has(child.id) && (child.phase === 'waiting' || child.pendingInteractions?.length || child.groupedApproval)) {
                hasWaitingChild = true;
                break;
              }
            }
          }
          const reason = node.phase==='waiting' || node.pendingInteractions?.length || node.groupedApproval || hasWaitingChild
            ? 'PENDING_APPROVAL'
            : node.isCoordinating ? 'ACTIVE_CHILDREN' : 'RUNNING';
          return fail(reason);
        }
        if (!['ticket','session'].includes(node.kind)) return fail('PROTECTED');
        if (node.section!==undefined && !node.inbox) return fail('PROTECTED');
        const epoch=captureEpoch(), started=now();
        const plan=await safePlan(target,target,true);
        await verifyEpoch(epoch,plan.scope,{allowCurrentId:target});
        if (plan.choices.length!==1 ||
            (node.inbox ? inboxProtected : t=>protectedRoot(t,{allowCurrent:true}))(plan.choices[0]) ||
            stampMs(plan.stamp)!==node.lastActivityAt) return fail('STALE');
        const ids=plan.ids;
        if (ids.length>1) {
          const fresh=await safePlan(target,target,true);
          await verifyEpoch(epoch,fresh.scope,{allowCurrentId:target});
          if (planSnapshot(fresh)!==planSnapshot(plan) ||
              ids.length>MAX_COMPLETIONS || ids.at(-1)!==target ||
              ids.slice(0,-1).some(cid=>cid===foreground() || protectedRoot({id:cid})) ||
              protectedRoot({id:target},{allowCurrent:true})) return fail('STALE');
        }
        if (now()-started>25000) return fail('STALE');
        cached=null;
        try {
          const raw=await write('complete_sessions',{session_ids:ids});
          return reply(ids.length>1 ? batchReceipt(raw,ids) : completionReceipt(raw,target));
        } catch { return reply({code:'NO_RECEIPT',total:ids.length}); }
      }
      if (action === 'preview' || action === 'complete') {
        const old = approvals.get(target);
        approvals.delete(target);
        const plan = await safePlan(target);
        if (action === 'preview') {
          approvals.set(target,{plan,at:now()});
          return reply({choices:plan.choices});
        }
        if (!old || now()-old.at>60000 || !plan.choices.length || planSnapshot(plan)!==planSnapshot(old.plan) ||
            JSON.stringify(args.choices)!==JSON.stringify(plan.choices) || plan.choices.some(x=>x.id===foreground())) return fail();
        const done = [];
        for (const item of plan.choices) {
          try {
            const epoch=captureEpoch();
            const latest=await safePlan(target,item.id);
            await verifyEpoch(epoch,latest.scope,{allowCurrentId:''});
            if (!latest.choices.some(x=>JSON.stringify(x)===JSON.stringify(item)) ||
              latest.stamp!==plan.stamp || JSON.stringify(latest.rawStamp)!==JSON.stringify(plan.rawStamp) ||
              protectedRoot(item) || foreground()===item.id || now()-old.at>60000) break;
            const raw = await write('complete_sessions',{session_ids:[item.id]});
            if (!completionReceipt(raw,item.id).mode) break;
            done.push(item.id);
          } catch { break; }
        }
        if (done.length===plan.choices.length) recent.delete(target);
        return reply({done});
      }
      if (action!=='cancel' || !local(args.source) || !id) return fail();
      const old = cached?.view.merges.find(m=>m.target===target)?.rows.find(x=>x.id===id);
      if (!old || old.source!==args.source || old.rank!==args.rank) return fail();
      const {view,index} = await collect();
      if (view.partial || !index.get(target)?.verified) return fail();
      const row = view.merges.find(m=>m.target===target)?.rows.find(x=>x.id===id);
      if (!row || row.source!==old.source || row.rank!==old.rank || !row.canCancel) return fail();
      const fresh=await must('list_session_queue',{session_id:target});
      const control=queueRows(fresh,index)?.find(x=>x.id===id);
      if (fresh.session_id!==target || !control || control.source!==old.source || control.rank!==old.rank ||
          !control.canCancel) return fail();
      const raw = await write('cancel_session_queued_message',{session_id:target,queued_message_id:id});
      const result = raw?.structuredContent || JSON.parse(raw?.content?.[0]?.text || '{}');
      return !raw?.isError && result.ok!==false && result.cancelled===true
        ? reply({changed:true}) : fail();
    } catch (err) {
      return err?.code ? reply({code:err.code,...(err.reason?{reason:err.reason}:{})}) : fail();
    }
    finally { busy=false; if (action!=='dismiss') cached=null; }
  }
  return handle;
}
