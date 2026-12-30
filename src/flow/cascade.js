import {allowedTaskSource, excluded, scheduled} from './inbox.js';

// Cindy 0.1.216 prechecks the list, then mutates in request order. It may
// return an already committed prefix on failure. Never split or retry it.
export const MAX_COMPLETIONS=50;
const valid=id=>typeof id==='string' && /^[\w-]{1,128}$/.test(id);
export const parentIds=t=>[t?.parentSessionId,t?.parent_session_id,t?.originSessionId,
  t?.origin_session_id,t?.leadSessionId,t?.orcaLeadSessionId].filter(Boolean);

export function isPinnedEntry(t) {
  if (!t || typeof t!=='object') return false;
  if ([t.activity,t.state].some(x=>x && typeof x==='object' && isPinnedEntry(x))) return true;
  return !!(t.pinned || t.pinnedAt || t.isPinned || t.is_pinned || t.pinned_at);
}

export function protectedEntry(t, { allowCurrent = false } = {}) {
  if (!t || typeof t!=='object') return true;
  if ([t.activity,t.state].some(x=>x && typeof x==='object' && protectedEntry(x, { allowCurrent }))) return true;
  const currentBlocked=!allowCurrent && (t.isCurrent || t.is_current || t.isCurrentSession ||
    t.is_current_session || t.isForeground || t.is_foreground);
  return ['working','needs_attention'].includes(t.section) || excluded(t) || scheduled(t) || t.protected || t.isProtected || t.is_protected ||
    isPinnedEntry(t) || currentBlocked ||
    t.isCanonicalCompanion || t.kind==='companion' || t.taskKind==='companion' || t.task_kind==='companion' ||
    t.companion || t.companionId || t.ownerBotId || t.owner_bot_id || t.orcaRole==='worker' ||
    t.taskKind==='orca_worker' || t.task_kind==='orca_worker' || t.device || t.deviceId || t.remote ||
    t.orcaRemoteLead || t.shared_task || t.shared || t.following || t.hasWorktree || t.worktreePath ||
    t.imInboxBound || t.forkedAtMessageId || (t.source && !allowedTaskSource(t.source));
}

// An origin-filtered result or diagram link may be a later handoff to an
// unrelated chat. Only explicit lineage or a verified opening assignment
// establishes the parent. Conflicting evidence vetoes the whole operation.
function receiptFields(msg) {
  const meta=msg?.agentMeta, origin=meta?.origin;
  const statuses=[meta?.receipt_status,origin?.receipt_status,msg?.content?.receipt_status];
  for (const receipt of [meta?.dispatchReceipt,origin?.dispatchReceipt]) {
    if (receipt!=null) statuses.push(receipt.status || 'unknown');
  }
  return statuses.filter(v=>v!=null);
}

function isOrcaWorkerReport(msg) {
  const origin=msg?.agentMeta?.origin;
  if (origin?.kind!=='orca') return false;
  if (origin.role==='lead' || origin.orcaRole==='lead' || msg?.content?.orcaSource==='lead') return false;
  return msg?.content?.orcaSource==='worker' || origin.role==='worker' || origin.orcaRole==='worker' ||
    origin.reportOutcome!=null || origin.reportSummary!=null;
}

async function openingInfo(row,must,sender) {
  const h=await must('get_chat_history',{session_ids:[row.id],roles:['user'],order:'asc',limit:1,
    include_rewound:false,include_full_history:false});
  if (!Array.isArray(h.messages)) throw Error('Unverified opening');
  const first=h.messages[0];
  if (!first) return {parent:'',human:false};
  if (first.role!=='user' || (first.sessionId && first.sessionId!==row.id)) throw Error('Mismatched history');
  // The request.sessionId on a receipt is the recipient, not a dispatch.
  if (receiptFields(first).length || isOrcaWorkerReport(first)) return {parent:'',human:false};
  const parent=sender(first) || first.agentMeta?.autoReviewUserText?.request?.sessionId || '';
  const originKind=first.agentMeta?.origin?.kind;
  const human=!parent && (!originKind || originKind==='user');
  return {parent,human};
}

async function openingParent(row,must,sender) {
  return (await openingInfo(row,must,sender)).parent;
}

export async function cascadeLineage(index, evidence, limited, must, sender) {
  const parents=new Map(),children=new Map(),direct=new Map(),bridges=new Map();
  const add=(map,id,value)=>{
    if (!map.has(id)) map.set(id,new Set());
    map.get(id).add(value);
  };
  await limited([...index.values()],async t=>{
    for (const id of parentIds(t)) add(direct,t.id,id);
    if (t.inferredLead) add(direct,t.id,t.inferredLead);
    if (t.kind==='companion' || scheduled(t) || (t.kind!=='task' && t.userSendAt)) return;
    const id=await openingParent(t,must,sender);
    if (id) add(direct,t.id,id);
  });

  // Read archived records only when an unarchived descendant needs that
  // path. Never include the archived intermediates in the write list.
  // Keep malformed unrelated historical records non-fatal unless they connect
  // to the target subtree checked by safePlan.
  async function archivedLink(row) {
    const {parent:opening,human}=await openingInfo(row,must,sender);
    const ids=new Set([...parentIds(row),opening].filter(Boolean));
    if (ids.size>1 || (ids.size && !valid([...ids][0]))) {
      return {parent:'',ambiguous:true,candidates:[...ids],opening,metadata:parentIds(row)};
    }
    if (!ids.size && !row.userSendAt && !row.user_send_at && !human && !scheduled(row) && row.kind!=='companion') {
      return {parent:'',unknown:true,candidates:[],opening,metadata:parentIds(row)};
    }
    return {parent:[...ids][0] || '',opening,metadata:parentIds(row)};
  }
  let frontier=new Set([...direct.values()].flatMap(ids=>[...ids]));
  while (frontier.size) {
    const batch=[...frontier].filter(id=>!bridges.has(id) && evidence.get(id)?.status==='archived');
    frontier=new Set();
    await limited(batch,async id=>{
      const link=await archivedLink(evidence.get(id));
      bridges.set(id,link);
      const next=link.parent ? [link.parent] : (link.candidates || []).filter(valid);
      for (const pid of next) frontier.add(pid);
    });
  }
  const ambiguous=new Set();
  for (const [id,sources] of direct) {
    const stack=[...sources].map(p=>({p,seen:new Set([id]),ambig:false}));
    while (stack.length) {
      const {p,seen,ambig}=stack.pop();
      if (!p) continue;
      if (bridges.has(p)) {
        if (seen.has(p)) { ambiguous.add(id); continue; }
        const nextSeen=new Set(seen);
        nextSeen.add(p);
        const link=bridges.get(p);
        if (link.parent) {
          stack.push({p:link.parent,seen:nextSeen,ambig:ambig || !!link.ambiguous || !!link.unknown});
        } else if (link.candidates?.length) {
          for (const cand of link.candidates) {
            if (valid(cand)) stack.push({p:cand,seen:nextSeen,ambig:true});
          }
        }
      } else {
        add(children,p,id);
        add(parents,id,p);
        if (ambig) ambiguous.add(id);
      }
    }
  }
  async function recheck(rows, scope = null) {
    const latest=new Map(rows.map(r=>[r.id,r]));
    const entries=scope ? [...scope].filter(id=>bridges.has(id)).map(id=>[id,bridges.get(id)]) : [...bridges];
    await limited(entries,async ([id,old])=>{
      const row=latest.get(id);
      if (row?.status!=='archived' || JSON.stringify(await archivedLink(row))!==JSON.stringify(old))
        throw Error('Archived parent changed');
    });
  }
  async function reportsTo(child,parent) {
    if (!valid(child) || child===parent) return false;
    const ids=direct.get(child);
    if (ids) return ids.size===1 && ids.has(parent);
    const row=evidence.get(child);
    if (row?.status!=='archived') return false;
    const link=await archivedLink(row);
    return !link.ambiguous && !link.unknown && link.parent===parent;
  }
  return {parents,children,direct,bridges,ambiguous,recheck,reportsTo};
}

export async function verifyTicket(id,parent,record,history,sender,reportsTo) {
  if (!valid(id) || !valid(parent) || id===parent) return false;
  const first=sender(history[0]);
  if (!parentIds(record).includes(parent) && first!==parent) return false;
  if (history.length && first!==parent) return false;
  for (const msg of history) {
    if (msg?.role!=='user' || (msg.sessionId && msg.sessionId!==id)) return false;
    const origin=msg.agentMeta?.origin;
    const statuses=receiptFields(msg);
    if (statuses.length) {
      if (statuses.some(s=>!['done','passed','succeeded'].includes(s)) ||
          !await reportsTo(origin?.senderSessionId,id)) return false;
      continue;
    }
    if (isOrcaWorkerReport(msg)) {
      const outcome=origin?.reportOutcome;
      const workerSender=origin?.senderSessionId || msg?.content?.senderSessionId || '';
      if ((outcome!=null && !['done','passed','succeeded','completed'].includes(String(outcome).toLowerCase())) ||
          (origin?.leadSessionId && origin.leadSessionId!==id) ||
          !await reportsTo(workerSender,id)) return false;
      continue;
    }
    const source=sender(msg);
    if ((source && source!==parent) || (origin?.leadSessionId && origin.leadSessionId!==parent) ||
        (origin?.senderSessionId && origin.senderSessionId!==parent)) return false;
  }
  return true;
}

export function batchReceipt(raw,ids) {
  let r=raw?.structuredContent;
  if (!r) try {r=JSON.parse(raw?.content?.find(b=>b.type==='text')?.text);} catch {}
  const failed=raw?.isError || r?.ok!==true;
  const changed=failed ? r?.data?.changed : r?.changed;
  const unknown={code:'NO_RECEIPT',total:ids.length};
  if (failed && (!Array.isArray(changed) || changed.length===0) && !r?.data?.partial) {
    const code=r?.errorCode || raw?.errorCode;
    if (code) return {code,total:ids.length};
  }
  if (!Array.isArray(changed) || changed.length>ids.length ||
      changed.some((c,i)=>c?.session_id!==ids[i] || !['handled','archived'].includes(c.mode))) return unknown;
  const done=changed.map(c=>c.session_id);
  if (failed) return r?.data?.partial===true && done.length && done.length<ids.length ?
    {code:'PARTIAL',done,total:ids.length} : unknown;
  if (r.count!==ids.length || done.length!==ids.length || r.partial) return unknown;
  return {mode:changed.at(-1).mode,done,total:ids.length,archivedCount:changed.filter(c=>c.mode==='archived').length};
}
