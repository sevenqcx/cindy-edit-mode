import {excluded, scheduled} from './inbox.js';

// Cindy 0.1.216 prechecks the list, then mutates in request order. It may
// return an already committed prefix on failure. Never split or retry it.
export const MAX_COMPLETIONS=50;
const valid=id=>typeof id==='string' && /^[\w-]{1,128}$/.test(id);
export const parentIds=t=>[t?.parentSessionId,t?.parent_session_id,t?.originSessionId,
  t?.origin_session_id,t?.leadSessionId,t?.orcaLeadSessionId].filter(Boolean);

export function protectedEntry(t) {
  if (!t || typeof t!=='object') return true;
  if ([t.activity,t.state].some(x=>x && typeof x==='object' && protectedEntry(x))) return true;
  return excluded(t) || scheduled(t) || t.protected || t.isProtected || t.is_protected ||
    t.pinned || t.pinnedAt || t.isPinned || t.is_pinned || t.pinned_at || t.isCurrent || t.is_current || t.isCurrentSession || t.is_current_session || t.isForeground || t.is_foreground ||
    t.isCanonicalCompanion || t.kind==='companion' || t.taskKind==='companion' || t.task_kind==='companion' ||
    t.companion || t.companionId || t.ownerBotId || t.owner_bot_id || t.orcaRole==='worker' ||
    t.taskKind==='orca_worker' || t.task_kind==='orca_worker' || t.device || t.deviceId || t.remote ||
    t.orcaRemoteLead || t.shared_task || t.shared || t.following || t.hasWorktree || t.worktreePath ||
    t.imInboxBound || t.forkedAtMessageId || (t.source && t.source!=='desktop');
}

// An origin-filtered result or diagram link may be a later handoff to an
// unrelated chat. Only explicit lineage or a verified opening assignment
// establishes the parent. Conflicting evidence vetoes the whole operation.
export async function cascadeLineage(index, evidence, limited, must, sender) {
  const parents=new Map(),children=new Map(),direct=new Map(),bridges=new Map();
  const link=(id,parent)=>{
    if (!direct.has(id)) direct.set(id,new Set());
    direct.get(id).add(parent);
    // A previously archived intermediate is not a write target. Follow
    // explicit metadata through it so a live grandchild still vetoes closure.
    const seen=new Set([id]);
    while (evidence.get(parent)?.status==='archived') {
      if (seen.has(parent)) throw Error('Cyclic archived parent');
      seen.add(parent);
      const row=evidence.get(parent), ids=new Set(parentIds(row));
      if (!ids.size) break;
      if (ids.size!==1) throw Error('Ambiguous archived parent');
      bridges.set(parent,row);
      parent=[...ids][0];
    }
    if (!children.has(parent)) children.set(parent,new Set());
    children.get(parent).add(id);
    if (!parents.has(id)) parents.set(id,new Set());
    parents.get(id).add(parent);
  };
  await limited([...index.values()],async t=>{
    for (const id of parentIds(t)) link(t.id,id);
    if (t.inferredLead) link(t.id,t.inferredLead);
    if (t.kind==='companion' || scheduled(t)) return;
    if (t.kind!=='task' && t.userSendAt) return;
    const h=await must('get_chat_history',{session_ids:[t.id],roles:['user'],order:'asc',limit:1,
      include_rewound:false,include_full_history:false});
    if (!Array.isArray(h.messages)) throw Error('Unverified opening');
    const first=h.messages[0];
    if (first?.sessionId && first.sessionId!==t.id) throw Error('Mismatched history');
    const id=sender(first) || first?.agentMeta?.autoReviewUserText?.request?.sessionId;
    if (id) link(t.id,id);
  });
  return {parents,children,direct,bridges};
}

export function verifyTicket(id,parent,record,history,sender) {
  if (!valid(id) || !valid(parent) || id===parent) return false;
  const first=sender(history[0]);
  if (!parentIds(record).includes(parent) && first!==parent) return false;
  if (history.length && first!==parent) return false;
  for (const msg of history) {
    if (msg?.role!=='user' || (msg.sessionId && msg.sessionId!==id)) return false;
    const source=sender(msg);
    const origin=msg.agentMeta?.origin;
    if ((source && source!==parent) || (origin?.leadSessionId && origin.leadSessionId!==parent) ||
        (origin?.senderSessionId && origin.senderSessionId!==parent && !msg.agentMeta?.receipt_status &&
         origin.role!=='worker' && origin.orcaRole!=='worker')) return false;
  }
  return true;
}

export function batchReceipt(raw,ids) {
  let r=raw?.structuredContent;
  if (!r) try {r=JSON.parse(raw?.content?.find(b=>b.type==='text')?.text);} catch {}
  const failed=raw?.isError || r?.ok!==true;
  const changed=failed ? r?.data?.changed : r?.changed;
  const unknown={code:'NO_RECEIPT',total:ids.length};
  if (!Array.isArray(changed) || changed.length>ids.length ||
      changed.some((c,i)=>c?.session_id!==ids[i] || !['handled','archived'].includes(c.mode))) return unknown;
  const done=changed.map(c=>c.session_id);
  if (failed) return r?.data?.partial===true && done.length && done.length<ids.length ?
    {code:'PARTIAL',done,total:ids.length} : unknown;
  if (r.count!==ids.length || done.length!==ids.length || r.partial) return unknown;
  return {mode:changed.at(-1).mode,done,total:ids.length,archivedCount:changed.filter(c=>c.mode==='archived').length};
}
