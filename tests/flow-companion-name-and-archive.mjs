import assert from 'node:assert/strict';
import { createFlowEngine } from '../src/flow/flowEngine.js';

// 1. Bug 1: Canonical companion live nickname overrides stale session.title ("Cindy" -> "总控伙伴 🌾") across all surfaces
{
  const rootSid = '00000000-aaaa-4bbb-8ccc-000000000001';
  const childLeafSid = '11111111-aaaa-4bbb-8ccc-000000000001';
  const childMidSid = '11111111-aaaa-4bbb-8ccc-000000000002';
  const grandChildSid = '11111111-aaaa-4bbb-8ccc-000000000003';
  const otherLeadSid = '22222222-aaaa-4bbb-8ccc-000000000001';

  let currentCompanionName = '总控伙伴 🌾';

  const makeMockCindy = () => ({
    companions: {
      async watch() {
        return { subscriptionId: 'sub-name-1' };
      },
      async list() {
        // Deliberately resolve asynchronously after list_sessions to verify zero first-screen flash
        await new Promise((r) => setTimeout(r, 10));
        return {
          companions: [
            {
              id: 'cindy-default',
              name: currentCompanionName,
              status: 'idle',
              activity: { phase: 'idle' },
              interactions: [],
            },
          ],
        };
      },
    },
    host: {
      async call(_, tool, args) {
        if (tool === 'list_history_devices') {
          return { structuredContent: { devices: [{ deviceId: 'local', deviceName: '本机', local: true, available: true }] } };
        }
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              sessions: [
                {
                  id: rootSid,
                  title: 'Cindy',
                  status: 'active',
                  source: 'bot',
                  companion: { role: 'canonical', id: 'cindy-default' },
                  userSendAt: '2026-12-30T01:00:00Z',
                  lastActivityAt: '2026-12-30T01:44:56Z',
                },
                {
                  id: childLeafSid,
                  title: '核查列表状态',
                  status: 'active',
                  parentSessionId: rootSid,
                  lastActivityAt: '2026-12-30T01:44:00Z',
                },
                {
                  id: childMidSid,
                  title: '中层复核工单',
                  status: 'active',
                  parentSessionId: rootSid,
                  lastActivityAt: '2026-12-30T01:43:00Z',
                },
                {
                  id: grandChildSid,
                  title: '底层抽样检查',
                  status: 'active',
                  parentSessionId: childMidSid,
                  lastActivityAt: '2026-12-30T01:42:00Z',
                },
                {
                  id: otherLeadSid,
                  title: '跨伙伴总控任务',
                  orcaRole: 'lead',
                  status: 'active',
                  userSendAt: '2026-12-30T01:00:00Z',
                  lastActivityAt: '2026-12-30T01:40:00Z',
                },
              ],
            },
          };
        }
        if (tool === 'get_task_digest') {
          if (args.session_id === rootSid) {
            return { structuredContent: { phase: 'idle', title: 'Cindy', source: 'bot', companion: { role: 'canonical', id: 'cindy-default' } } };
          }
          if (args.session_id === otherLeadSid) {
            return { structuredContent: { phase: 'running', title: '跨伙伴总控任务' } };
          }
          return { structuredContent: { phase: 'running', title: '子工单' } };
        }
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          if (sid === rootSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'u1', role: 'user', createdAt: '2026-12-30T01:40:00Z', content: '派单核查列表状态' },
                  { id: 't1', role: 'tool_use', toolUseId: 'tu1', createdAt: '2026-12-30T01:40:05Z', content: { name: 'send_to_session', input: { title: '核查列表状态', message: '核查' } } },
                  { id: 'tr1', role: 'tool_result', toolUseId: 'tu1', createdAt: '2026-12-30T01:40:06Z', content: JSON.stringify({ target_session_id: childLeafSid, target_title: '核查列表状态', wake_kind: 'created' }) },
                ],
                hasMore: false,
              },
            };
          }
          if (sid === childLeafSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'c1', role: 'user', createdAt: '2026-12-30T01:40:06Z', agentMeta: { origin: { kind: 'session', senderSessionId: rootSid, senderSessionTitle: 'Cindy' } }, content: '请核查列表状态' },
                ],
                hasMore: false,
              },
            };
          }
          if (sid === childMidSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'm1', role: 'user', createdAt: '2026-12-30T01:40:10Z', agentMeta: { origin: { kind: 'session', senderSessionId: rootSid, senderSessionTitle: 'Cindy' } }, content: '中层复核' },
                  { id: 'm2', role: 'tool_use', toolUseId: 'tum1', createdAt: '2026-12-30T01:41:00Z', content: { name: 'send_to_session', input: { title: '底层抽样检查', message: '抽样' } } },
                  { id: 'm3', role: 'tool_result', toolUseId: 'tum1', createdAt: '2026-12-30T01:41:01Z', content: JSON.stringify({ target_session_id: grandChildSid, target_title: '底层抽样检查', wake_kind: 'created' }) },
                ],
                hasMore: false,
              },
            };
          }
          if (sid === otherLeadSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'o1', role: 'tool_use', toolUseId: 'tuo1', createdAt: '2026-12-30T01:39:00Z', content: { name: 'send_to_session', input: { target_session_id: rootSid, title: 'Cindy', message: '请总控伙伴协助核对' } } },
                  { id: 'o2', role: 'tool_result', toolUseId: 'tuo1', createdAt: '2026-12-30T01:39:01Z', content: JSON.stringify({ target_session_id: rootSid, target_title: 'Cindy', wake_kind: 'resumed' }) },
                ],
                hasMore: false,
              },
            };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        }
        return { structuredContent: {} };
      },
    },
  });

  // 1a. Cold handleFlowSnapshot must show live nickname immediately (no first-screen flash of "Cindy")
  const engine1 = createFlowEngine({ cindy: makeMockCindy(), now: () => Date.parse('2026-12-30T01:45:00Z') });
  const snap1 = await engine1.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(snap1.ok, true);
  assert.equal(snap1.payload.lead.title, '总控伙伴 🌾', 'Lead card must display live companion name instead of stale "Cindy"');

  // 1b. Cold handleFlowSessions (fresh engine, before any snapshot) must show live nickname in session switcher
  const engine2 = createFlowEngine({ cindy: makeMockCindy(), now: () => Date.parse('2026-12-30T01:45:00Z') });
  const sessionsRes = await engine2.handleFlowSessions({ limit: 40, sessionId: rootSid });
  assert.equal(sessionsRes.ok, true);
  const rootOption = sessionsRes.payload.sessions.find((s) => s.id === rootSid);
  assert.ok(rootOption, 'Canonical companion with active child must appear in session switcher');
  assert.equal(rootOption.title, '总控伙伴 🌾', 'Session switcher must display live companion name instead of stale "Cindy"');

  // 1c. handleFlowNodeFeed on canonical companion root must show live nickname
  const feedRes = await engine1.handleFlowNodeFeed({ sessionId: rootSid, locale: 'zh-CN' });
  assert.equal(feedRes.ok, true);
  assert.equal(feedRes.payload.title, '总控伙伴 🌾', 'Feed modal title must display live companion name');
  assert.equal(feedRes.payload.role, '总控伙伴 🌾', 'Feed modal role must display live companion name');

  // 1d. v3.18.3: Downstream canonical companion peer handoff MUST be excluded from sender's "Current" canvas
  const crossSnap = await engine1.handleFlowSnapshot({ sessionId: otherLeadSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(crossSnap.payload.workers.some((w) => w.sessionId === rootSid), false, 'Canonical companion peer handoff must NOT appear as worker card');
  assert.equal(crossSnap.payload.wrappedWorkers.some((w) => w.sessionId === rootSid), false, 'Canonical companion peer handoff must NOT appear in wrappedWorkers');

  // 1e. Child leaf ticket (parent-view) & middle-tier ticket must display live companion name in upstreamSession
  const leafSnap = await engine1.handleFlowSnapshot({ sessionId: childLeafSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(leafSnap.payload.upstreamSession?.mode, 'parent-view');
  assert.equal(leafSnap.payload.lead.title, '总控伙伴 🌾');
  assert.equal(leafSnap.payload.upstreamSession?.title, '总控伙伴 🌾');

  const midSnap = await engine1.handleFlowSnapshot({ sessionId: childMidSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(midSnap.payload.upstreamSession?.mode, 'middle-tier');
  assert.equal(midSnap.payload.upstreamSession?.title, '总控伙伴 🌾');

  // 1f. Runtime rename via companions-changed invalidates caches and updates lead title
  const revBeforeRename = snap1.payload.revision;
  currentCompanionName = '总控伙伴Pro 🌾';
  engine1.handleCompanionsChanged({ type: 'companions-changed', subscriptionId: 'sub-name-1', seq: 2 });
  await new Promise((r) => setTimeout(r, 25));
  const renamedSnap = await engine1.handleFlowSnapshot({ sessionId: rootSid, knownRevision: revBeforeRename, locale: 'zh-CN' });
  assert.equal(renamedSnap.payload.changed, true, 'Companion rename must bump snapshot revision');
  assert.equal(renamedSnap.payload.lead.title, '总控伙伴Pro 🌾', 'Snapshot must reflect updated live companion nickname');

  // 1g. Legacy host fallback (no cindy.companions API): metadata companionName still overrides stale title
  const legacyEngine = createFlowEngine({
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: rootSid, title: 'Cindy', companionName: '总控伙伴 🌾', status: 'active', source: 'bot', companion: { role: 'canonical', id: 'cindy-default' }, userSendAt: '2026-12-30T01:00:00Z' },
                  { id: childLeafSid, title: '子工单', status: 'active', parentSessionId: rootSid },
                ],
              },
            };
          }
          if (tool === 'get_task_digest') return { structuredContent: { phase: 'idle', title: 'Cindy' } };
          if (tool === 'get_chat_history') return { structuredContent: { messages: [], hasMore: false } };
          return { structuredContent: {} };
        },
      },
    },
  });
  const legacySnap = await legacyEngine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(legacySnap.payload.lead.title, '总控伙伴 🌾', 'Metadata companionName must override stale title when companions API is unavailable');
  const legacySessions = await legacyEngine.handleFlowSessions({ limit: 40, sessionId: rootSid });
  assert(!legacySessions.payload.sessions.some(s=>s.id===rootSid),'Even a selected idle companion must retire');
}

// 2. Bug 2: Archived ticket with 2nd-round follow-up dispatch (lastDispatchAt > lastReportAt) MUST NOT show running & MUST wrap up
{
  const leadSid = '99990000-1111-4222-8333-000000000001';
  const oldArchivedFollowupSid = '99990000-1111-4222-8333-000000000002';
  const recentArchivedFollowupSid = '99990000-1111-4222-8333-000000000003';
  const activeFollowupSid = '99990000-1111-4222-8333-000000000004';

  let nowMs = Date.parse('2026-12-30T02:00:00Z');

  const leadMessages = [
    // Ticket A: round 1 dispatch + report + round 2 follow-up (no round 2 report), archived 15 min ago -> MUST go to wrappedWorkers!
    { id: 'a1', role: 'tool_use', toolUseId: 'tua1', createdAt: '2026-12-30T01:30:00Z', content: { name: 'send_to_session', input: { title: '旧归档追派工单', message: '第一轮排查' } } },
    { id: 'a2', role: 'tool_result', toolUseId: 'tua1', createdAt: '2026-12-30T01:30:01Z', content: JSON.stringify({ target_session_id: oldArchivedFollowupSid, target_title: '旧归档追派工单', wake_kind: 'created' }) },
    { id: 'a3', role: 'user', createdAt: '2026-12-30T01:35:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: oldArchivedFollowupSid, senderSessionTitle: '旧归档追派工单' }, dispatchReceipt: { status: 'done' } }, content: '第一轮排查已完成。' },
    { id: 'a4', role: 'tool_use', toolUseId: 'tua2', createdAt: '2026-12-30T01:40:00Z', content: { name: 'send_to_session', input: { target_session_id: oldArchivedFollowupSid, title: '旧归档追派工单', message: '第二轮补充核查' } } },
    { id: 'a5', role: 'tool_result', toolUseId: 'tua2', createdAt: '2026-12-30T01:40:01Z', content: JSON.stringify({ target_session_id: oldArchivedFollowupSid, target_title: '旧归档追派工单', wake_kind: 'resumed' }) },

    // Human message at 01:55
    { id: 'h1', role: 'user', createdAt: '2026-12-30T01:55:00Z', content: '继续盯最新进展' },

    // Ticket B: round 1 dispatch + report + round 2 follow-up (no round 2 report), archived 1 min ago (01:59, within 3-min grace window)
    { id: 'b1', role: 'tool_use', toolUseId: 'tub1', createdAt: '2026-12-30T01:56:00Z', content: { name: 'send_to_session', input: { title: '刚归档追派工单', message: '第一轮执行' } } },
    { id: 'b2', role: 'tool_result', toolUseId: 'tub1', createdAt: '2026-12-30T01:56:01Z', content: JSON.stringify({ target_session_id: recentArchivedFollowupSid, target_title: '刚归档追派工单', wake_kind: 'created' }) },
    { id: 'b3', role: 'user', createdAt: '2026-12-30T01:57:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: recentArchivedFollowupSid, senderSessionTitle: '刚归档追派工单' }, dispatchReceipt: { status: 'done' } }, content: '第一轮已完成交付。' },
    { id: 'b4', role: 'tool_use', toolUseId: 'tub2', createdAt: '2026-12-30T01:58:00Z', content: { name: 'send_to_session', input: { target_session_id: recentArchivedFollowupSid, title: '刚归档追派工单', message: '第二轮收口确认' } } },
    { id: 'b5', role: 'tool_result', toolUseId: 'tub2', createdAt: '2026-12-30T01:58:01Z', content: JSON.stringify({ target_session_id: recentArchivedFollowupSid, target_title: '刚归档追派工单', wake_kind: 'resumed' }) },

    // Ticket C: active (unarchived!) round 2 follow-up -> MUST remain running on canvas!
    { id: 'c1', role: 'tool_use', toolUseId: 'tuc1', createdAt: '2026-12-30T01:56:10Z', content: { name: 'send_to_session', input: { title: '未归档追派工单', message: '第一轮执行' } } },
    { id: 'c2', role: 'tool_result', toolUseId: 'tuc1', createdAt: '2026-12-30T01:56:11Z', content: JSON.stringify({ target_session_id: activeFollowupSid, target_title: '未归档追派工单', wake_kind: 'created' }) },
    { id: 'c3', role: 'user', createdAt: '2026-12-30T01:57:10Z', agentMeta: { origin: { kind: 'session', senderSessionId: activeFollowupSid, senderSessionTitle: '未归档追派工单' }, dispatchReceipt: { status: 'done' } }, content: '第一轮已完成。' },
    { id: 'c4', role: 'tool_use', toolUseId: 'tuc2', createdAt: '2026-12-30T01:58:10Z', content: { name: 'send_to_session', input: { target_session_id: activeFollowupSid, title: '未归档追派工单', message: '第二轮返修' } } },
    { id: 'c5', role: 'tool_result', toolUseId: 'tuc2', createdAt: '2026-12-30T01:58:11Z', content: JSON.stringify({ target_session_id: activeFollowupSid, target_title: '未归档追派工单', wake_kind: 'resumed' }) },
  ];

  const sessions = [
    { id: leadSid, title: '总控伙伴 🌾', status: 'active', source: 'bot', companion: { role: 'canonical', id: 'cindy-default' }, lastActivityAt: '2026-12-30T01:59:00Z' },
    { id: oldArchivedFollowupSid, title: '旧归档追派工单', status: 'archived', phase: 'idle', lastActivityAt: '2026-12-30T01:45:00Z' },
    { id: recentArchivedFollowupSid, title: '刚归档追派工单', status: 'archived', phase: 'running', lastActivityAt: '2026-12-30T01:59:00Z' },
    { id: activeFollowupSid, title: '未归档追派工单', status: 'active', phase: 'idle', lastActivityAt: '2026-12-30T01:58:11Z' },
  ];

  const engine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_chat_history') {
            if (args.session_ids?.[0] === leadSid) return { structuredContent: { messages: [...leadMessages].reverse(), hasMore: false } };
            return { structuredContent: { messages: [{ id: 'm1', role: 'assistant', createdAt: '2026-12-30T01:58:30Z', content: '已收口并归档。' }], hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', status: s?.status || 'active', title: s?.title || '' } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  // Simulate stale in-flight tool & running state before archive on Ticket B
  engine.handleHostEvent({ name: 'did-tool-execution', data: { sessionId: recentArchivedFollowupSid, eventType: 'tool_use', payload: { name: 'run_command', input: { CommandLine: 'npm test' } } } });
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: recentArchivedFollowupSid, state: { phase: 'running' } } });

  const snapAt0200 = await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(snapAt0200.ok, true);

  // Ticket A (old archived with 2nd-round follow-up) MUST NOT stay on main canvas -> MUST enter wrappedWorkers with phase !== 'running'
  assert.equal(snapAt0200.payload.workers.some((w) => w.sessionId === oldArchivedFollowupSid), false, 'Old archived follow-up ticket must NOT hang on main canvas');
  const wrappedA = snapAt0200.payload.wrappedWorkers.find((w) => w.sessionId === oldArchivedFollowupSid);
  assert.ok(wrappedA, 'Old archived follow-up ticket must wrap up into wrappedWorkers');
  assert.equal(wrappedA.archived, true);
  assert.equal(wrappedA.phase, 'done', 'Archived follow-up ticket must never be classified as running');

  // Ticket B (recently archived 1 min ago, even with stale liveTool + running digest) MUST show phase === 'done', NOT 'running', and needsWrapUp === false
  const nodeB = snapAt0200.payload.workers.find((w) => w.sessionId === recentArchivedFollowupSid);
  assert.ok(nodeB, 'Recently archived ticket within 3-min grace window stays briefly on canvas');
  assert.equal(nodeB.archived, true);
  assert.equal(nodeB.phase, 'done', 'Archived ticket with 2nd-round follow-up & stale liveTool must NOT show running');
  assert.equal(nodeB.needsWrapUp, false, 'Archived ticket must not show needsWrapUp');

  // Ticket C (unarchived active follow-up) MUST stay running on canvas
  const nodeC = snapAt0200.payload.workers.find((w) => w.sessionId === activeFollowupSid);
  assert.ok(nodeC, 'Unarchived follow-up ticket must remain on main canvas');
  assert.equal(nodeC.phase, 'running', 'Unarchived follow-up ticket must still elevate to running');

  // Feed & WorkerDetail for archived Ticket B must also never show running or liveAction
  const feedB = await engine.handleFlowNodeFeed({ sessionId: recentArchivedFollowupSid, locale: 'zh-CN' });
  assert.equal(feedB.payload.archived, true);
  assert.equal(feedB.payload.phase, 'done');
  assert.equal(feedB.payload.liveAction, '');

  const detailB = await engine.handleFlowWorkerDetail({ sessionId: recentArchivedFollowupSid, locale: 'zh-CN' });
  assert.equal(detailB.payload.archived, true);
  assert.equal(detailB.payload.phase, 'done');

  // did-session-archived clears stale live states and after 3-min grace window Ticket B auto-wraps up
  engine.handleHostEvent({ name: 'did-session-archived', data: { sessionId: recentArchivedFollowupSid } });
  nowMs = Date.parse('2026-12-30T02:05:00Z');
  const snapAt0205 = await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: snapAt0200.payload.revision, locale: 'zh-CN' });
  assert.equal(snapAt0205.payload.workers.some((w) => w.sessionId === recentArchivedFollowupSid), false, 'Archived follow-up ticket must auto-wrap up once grace period ends');
  assert.ok(snapAt0205.payload.wrappedWorkers.some((w) => w.sessionId === recentArchivedFollowupSid), 'Archived follow-up ticket must appear in wrappedWorkers');
}

console.log('3.10.1 COMPANION NAME & ARCHIVED WRAP-UP PASSED: live companion nickname across all views & archived follow-up ticket wrap-up');
