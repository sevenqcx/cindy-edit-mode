import assert from 'node:assert/strict';
import { createFlowEngine } from '../src/flow/flowEngine.js';

const title = '视觉伙伴';
const root = { id: 'dream', title, source: 'bot', companion: { role: 'canonical', id: 'bot-visual' } };
const ticket = { id: 'review', title: '《纪录短片样片》上线复核与置顶说明' };
const first = (origin, content = '开播复核，回传时设置 receipt_status: "done"') =>
  ({ id: '01', role: 'user', agentMeta: { origin }, content });
const send = (id, args) => ({ id, role: 'tool_use', toolUseId: id,
  content: { toolName: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args } } });
const follow = { ...first({ kind: 'session', senderSessionId: root.id }, '再核对一次'), id: '02', createdAt: new Date().toISOString() };
const reply = send('03', { target_session_id: root.id, receipt_status: 'done', message: '复核完毕' });
function fixture({ sessions = [root, ticket], history = {}, digest = {}, truncated = false }) {
  let calls = 0;
  const engine = createFlowEngine({ cindy: { host: { async call(_, name, args) {
    calls++;
    const id = args.session_ids?.[0] || args.session_id;
    if (name === 'list_sessions') return { structuredContent: { sessions } };
    if (name === 'get_task_digest') return { structuredContent: { phase: 'running', ...digest[id] } };
    if (name === 'get_chat_history') {
      const rows = history[id] || [];
      const tail = truncated && id === ticket.id && args.order === 'desc';
      return { structuredContent: { messages: args.order === 'asc' ? rows.slice(0, 1) :
        tail ? rows.slice(-1) : rows, hasMore: tail } };
    }
    return { structuredContent: {} };
  } } } });
  return { calls: () => calls, snapshot: async (sessionId = ticket.id) =>
    (await engine.handleFlowSnapshot({ sessionId })).payload };
}
function checkParent(p) {
  assert.equal(p.upstreamSession?.mode, 'parent-view');
  assert.equal(p.lead.sessionId, root.id);
  assert.equal(p.lead.title, title);
  assert.deepEqual(p.workers.filter(n => n.isCurrentSession).map(n => n.sessionId), [ticket.id]);
  assert.ok(![...p.workers, ...p.wrappedWorkers].some(n => n.sessionId === root.id));
}
for (const opening of [
  first({ kind: 'session', senderSessionId: root.id, senderSessionTitle: title }),
  first({ kind: 'ticket', sessionId: root.id }),
  first({ kind: 'partner', botId: 'bot-visual' }),
  first({ kind: 'partner', companionId: 'bot-visual' }),
  first({ kind: 'partner', partnerName: title }),
  first(undefined, '〔来自伙伴「视觉伙伴」〕核对上线情况'),
]) {
  const f = fixture({ history: { review: [opening, follow, reply] } });
  checkParent(await f.snapshot());
  const before = f.calls();
  checkParent(await f.snapshot());
  assert.equal(f.calls(), before);
}
const opening = first({ kind: 'session', senderSessionId: root.id });
checkParent(await fixture({ history: { review: [opening, reply] }, truncated: true }).snapshot());
checkParent(await fixture({ sessions: [{ ...root, companion: 'bot-visual', status: 'archived' }],
  digest: { review: { creator_bot_id: 'bot-visual', title: ticket.title } } }).snapshot());
const siblings = await fixture({ sessions: [root, { ...ticket, status: 'archived' }, { id: 'other', title: '同级工单' }],
  history: { review: [opening], other: [first({ kind: 'partner', botId: 'bot-visual' })] } }).snapshot();
checkParent(siblings);
assert.ok(siblings.workers.some(n => n.sessionId === 'other'));
const mid = await fixture({ history: { review: [opening, follow, reply,
  send('04', { target_session_id: 'third', title: '复查', message: '请复查' })] } }).snapshot();
assert.equal(mid.upstreamSession.mode, 'middle-tier');
assert.equal(mid.upstreamSession.title, title);
assert.deepEqual([...mid.workers, ...mid.wrappedWorkers].map(n => n.sessionId), ['third']);
for (const human of [true, false]) {
  const cross = await fixture({ sessions: [root, { id: 'assistant', title: '总控伙伴', userSendAt: 'today' }],
    history: { assistant: [...(human ? [{ id: '00', role: 'user', content: '交给视觉伙伴' }] : []),
      send('01', { partner_id: 'bot-visual', message: '帮忙核实' }), follow] } }).snapshot('assistant');
  assert.equal(cross.upstreamSession, undefined);
  // v3.18.3: canonical companion peer handoff is excluded from sender's child cards.
  assert.deepEqual([...cross.workers, ...cross.wrappedWorkers], []);
}
checkParent(await fixture({ sessions: [root, { ...ticket, parentSessionId: root.id }] }).snapshot());
checkParent(await fixture({ sessions: [ticket], history: { review: [first({ kind: 'session',
  senderSessionId: root.id, senderSessionTitle: title })] } }).snapshot());
const receiptOnly = await fixture({ history: { review: [first({ kind: 'session',
  senderSessionId: root.id, receipt_status: 'done' }, '已经复核')] } }).snapshot();
assert.equal(receiptOnly.upstreamSession, undefined);
// v3.18.3: canonical companion peer receipt is excluded from child cards.
assert.deepEqual([...receiptOnly.workers, ...receiptOnly.wrappedWorkers], []);
console.log('3.9.2 PARENT DIRECTION PASSED: partner origins, truncated history, creator, siblings, archived, nested, outgoing first, idle cache');
