import {sentence, toolInput} from './feedText.js';
import {humanizeToolAction} from './humanizer.js';

const body = x => typeof x==='string' ? x : x?.text || x?.content || x?.message || x?.question || x?.title || x?.reason || x?.questions?.[0]?.question;
const line = x => sentence(body(x));
const first = (...items) => items.map(line).find(Boolean) || '';
const running = n => n.phase==='running' && !n.isCoordinating && !n.hasActiveDescendants;
const failed = n => ['error','needs_fix','blocked','interrupted','stopped'].includes(n.phase);

export function baseline(n,t,q={}) {
  const action=first(t.action,q.current_action_summary);
  const preview=line(t.preview);
  if (n.phase==='waiting') return first(t.pendingQuestion,t.pending_question,q.pending_question,t.waitingReason,t.waiting_reason,
    t.pendingInteractions?.[0],t.pending_interactions?.[0],
    n.pendingInteractions?.[0],t.pendingApproval,t.pending_approval,q.queue_block) || action || preview;
  if (failed(n)) return first(t.errorText,t.error,t.lastError,t.last_error,t.error_message,t.blockedReason,t.blocked_reason,t.reason,q.error,q.queue_block,q.queue_stall) || action || preview;
  return running(n) ? action || preview : preview || action;
}

function recentText(n,messages) {
  for (const m of messages.slice(0,6)) {
    if (!m || (m.sessionId && m.sessionId!==n.sessionId)) continue;
    if (m.role==='user') break;
    if (m.role==='assistant' || (failed(n) && m.role==='error')) {
      const text=line(m.content);
      if (text) return text;
    }
    if (m.role==='tool_use' && running(n)) {
      const c=m.content;
      const name=c?.mcpToolName || c?.toolName || c?.name || m.toolName;
      if (typeof name!=='string' || !name) continue;
      const human=humanizeToolAction(name,toolInput(c));
      const text=line(human.detail);
      if (text && !text.includes('未命名工具')) return text;
    }
  }
  return '';
}

// Keep display data separate from the runtime evidence used to authorize writes.
// The two views share a single bounded history budget. Neither waits for history.
export function createCardActivity({now,read,tools,cache,replies}) {
  const pending=new Map();
  const key=n=>[n.phase,!!n.isCoordinating,n.latestInputId || n.lastActivityAt].join('/');
  function clear(id) {
    for (const map of [cache,replies]) id ? map.delete(id) : map.clear();
    for (const [sid,request] of pending) if (!id || sid===id) request.stale=true;
  }
  function message(id,data) {
    if (data.role==='user') {
      clear(id);
      tools.delete(id);
    } else if (data.role==='assistant') {
      const text=line(data.content);
      if (text) replies.set(id,{text,at:now(),human:tools.get(id)?.human});
    }
  }
  function live(n) {
    const tool=tools.get(n.sessionId), reply=replies.get(n.sessionId);
    if (running(n) && tool && now()-tool.updatedAt<(tool.inFlight?120000:6000) &&
        (!reply || reply.human!==tool.human || tool.inFlight)) {
      const text=line(tool.human?.detail);
      if (text && !text.includes('未命名工具')) return text;
    }
    if (reply && (!running(n) || !tool || reply.human===tool.human) && now()-reply.at<30000 && !failed(n) && n.phase!=='waiting') return reply.text;
    return '';
  }
  function summary(n,base) {
    const entry=cache.get(n.sessionId);
    const recent=entry?.key===key(n) ? entry.text : '';
    const current=live(n);
    if (running(n)) return current || recent || base || line(n.role) || '等待首条进展';
    if (n.isCoordinating || n.hasActiveDescendants) return base || recent;
    return base || current || recent;
  }
  function updates(nodes,ids) {
    const wanted=new Set(ids);
    const visible=nodes.filter(n=>n.sessionId && wanted.has(n.id));
    const candidates=visible.filter(n=>(running(n) || (!n.humanSummary && (n.isCoordinating || n.hasActiveDescendants || failed(n) || n.phase==='waiting' || n.phase==='done' || n.inbox))) &&
      (n.phase!=='queued' || n.isCoordinating) && !live(n) && !pending.has(n.sessionId));
    const age=n=>{
      const entry=cache.get(n.sessionId);
      return entry?.key===key(n) ? now()-entry.at : Infinity;
    };
    for (const n of candidates.sort((a,b)=>age(b)-age(a))) {
      if (pending.size>=3) break;
      if (age(n)<(running(n)?6500:30000)) continue;
      const id=n.sessionId, request={key:key(n)};
      pending.set(id,request);
      void Promise.resolve().then(()=>read('get_chat_history',{session_ids:[id],
        roles:['user','assistant','tool_use','error'],order:'desc',limit:6,
        include_rewound:false,include_full_history:false})).then(r=>{
          if (r?.ok && Array.isArray(r.data?.messages)) request.text=recentText(n,r.data.messages);
        }).catch(()=>{}).finally(()=>{
          pending.delete(id);
          if (request.stale) return;
          cache.set(id,{...request,at:now()});
        });
    }
    return visible.map(n=>({id:n.id,phase:n.phase,summary:summary(n,n.humanSummary)}));
  }
  return {clear,message,updates,seed:summary};
}
