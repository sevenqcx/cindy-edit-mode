import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {
  buildNodeCardSummary,
  extractDocPathsFromText,
  extractSubstantiveSummary,
  formatModelDisplay,
  hasCodeJargon,
  humanizeToolAction,
  sanitizeHumanText,
} from '../src/flow/humanizer.js';
import {
  buildGutterDetourPath,
  buildOrthogonalBusPath,
  buildWorkflowTiers,
  computeOrthogonalWires,
  computeRecursiveTreeWires,
  isSubtreeExpanded,
  resolveColumnCount,
} from '../src/flow/layout.js';
import { createFlowEngine, buildSessionUrl } from '../src/flow/flowEngine.js';
import {
  DISMISS_STORAGE_PREFIX,
  captureSubtreeWatermark,
  shouldAutoWakeDismissed,
  applyDismissalsToSnapshot,
  createDismissStore,
} from '../src/flow/dismissStore.js';

// 1. Humanizer: strict no-code-jargon translation & substantive outcome extraction
{
  const cases = [
    ['read_file', { path: '/Users/demo/ws/第3场剧本.docx' }],
    ['edit_file', { path: '/Users/demo/ws/方案定稿.md' }],
    ['run_command', { CommandLine: 'npm test && npm run build' }],
    ['grep_search', { Query: 'flow_snapshot', SearchPath: '/Users/demo/ws' }],
    ['search_web', { query: 'Cindy MCP Apps spec' }],
    ['send_to_lead', { message: '完成交付' }],
    ['send_to_session', { title: '排查伙伴额度崩溃' }],
    ['run_workflow', { Description: '并行检查所有模块' }],
    ['swarm', { action: 'add', name: 'audit' }],
  ];
  for (const [tool, inp] of cases) {
    const res = humanizeToolAction(tool, inp, 'zh-CN');
    assert.ok(res.short.length > 0 && res.short.length <= 10);
    assert.equal(hasCodeJargon(res.short), false);
    assert.equal(hasCodeJargon(res.detail), false);
  }

  const realWorkerReport = `已完成交付。\n\n1. 已完成精工点阵画布 HTML 原型与 2x 浅深双联预览图。\n2. 产物路径：\`/Users/demo/ws/option-b.html\` (71.5 KB)`;
  const outcome = extractSubstantiveSummary(realWorkerReport, '', 48, 'zh-CN');
  assert.ok(outcome.includes('精工点阵画布'), `Expected substantive outcome, got: ${outcome}`);
  assert.notEqual(outcome, '已完成交付', 'Must never return generic filler');
  assert.equal(hasCodeJargon(outcome), false);

  const dirty = '[From Orca Worker 后期 (worker_id: 12345678-1234-1234-1234-1234567890ab)] 调用 edit_file 使用 claude-sonnet-4-5 修改了 {"ok":true,"path":"a.md"} 并压低雨声平衡人声';
  const cleaned = sanitizeHumanText(dirty, 80);
  assert.equal(hasCodeJargon(cleaned), false);
  assert.ok(cleaned.includes('压低雨声平衡人声'));

  const docs = extractDocPathsFromText(
    '已交付 [核查单](/Users/demo/project/第3场因果核查单.docx) 与 `docs/开场三方案.md`',
    '/Users/demo/project'
  );
  assert.deepEqual(docs, ['第3场因果核查单.docx', 'docs/开场三方案.md']);
}

// 2. Responsive Column Resolution & Zero-Crossing Orthogonal Bus Tree Wires
{
  // Narrow 400px sidebar must NOT crush 3 cards into 3 tiny columns
  assert.equal(resolveColumnCount(400, 1), 1);
  assert.equal(resolveColumnCount(400, 2), 2);
  assert.equal(resolveColumnCount(400, 3), 2, '400px narrow sidebar should wrap 3 cards into 2+1 rows to avoid truncation');
  // Wide 720px sidebar fits 3 spacious cards side-by-side
  assert.equal(resolveColumnCount(720, 3), 3);

  const emptyTiers = buildWorkflowTiers({ lead: { id: 'l1', kind: 'lead', role: '主控' }, workers: [] });
  assert.equal(emptyTiers.empty, true);

  const threeDesigners = buildWorkflowTiers({
    lead: { id: 'lead', kind: 'lead', role: '主控', title: '协同流插件改造' },
    workers: [
      { id: 'a', role: '方案A极简原生设计师', phase: 'done', reportCount: 2 },
      { id: 'b', role: '方案B指挥台设计师', phase: 'running', reportCount: 1 },
      { id: 'c', role: '方案C极窄轨道设计师', phase: 'done', reportCount: 2 },
    ],
  });
  assert.equal(threeDesigners.empty, false);
  assert.equal(threeDesigners.hasReviewTier, false);

  // Simulate 400px 2+1 layout boxes: row 0 = [a, b], row 1 = [c centered]
  const narrowBoxes = {
    lead: { x: 40, y: 0, w: 288, h: 58 }, // center x=184
    a: { x: 0, y: 108, w: 178, h: 112 },
    b: { x: 190, y: 108, w: 178, h: 112 },
    c: { x: 95, y: 256, w: 178, h: 112 }, // center x=184
  };
  const wiresNarrow = computeOrthogonalWires(threeDesigners, narrowBoxes);
  assert.equal(wiresNarrow.length, 3);
  const wireA = wiresNarrow.find((w) => w.toId === 'a');
  const wireB = wiresNarrow.find((w) => w.toId === 'b');
  const wireC = wiresNarrow.find((w) => w.toId === 'c');
  assert.equal(wireA.tone, 'calm', 'Done node must use calm static wire');
  assert.equal(wireA.flowing, false, 'Done node wire must NOT blink or flow');
  assert.equal(wireB.tone, 'active', 'Running node uses calm active blue wire');
  assert.equal(wireB.flowing, true);
  // Wire to C drops straight down x=184 between A (0..178) and B (190..368) -> zero intersection!
  assert.equal(wireC.d, 'M 184 58 L 184 256');

  // Verify rounded orthogonal helper
  const orth = buildOrthogonalBusPath(200, 60, 100, 120, 90, 10);
  assert.ok(orth.includes('Q 200 90') && orth.includes('Q 100 90'));
  const detour = buildGutterDetourPath(200, 60, 150, 260, 90, 8, 230, 10);
  assert.ok(detour.startsWith('M 200 60') && detour.endsWith('L 150.0 260.0'));
}

// 3. Flow Engine: normal 2nd-round follow-up MUST NOT trigger rework alert; substantive summary extracted
{
  const kvStore = {};
  const mockFetch = async (url, init) => {
    if (url === '/kv' && init?.method === 'PUT') {
      Object.assign(kvStore, JSON.parse(init.body));
      return { ok: true, json: async () => kvStore };
    }
    return { ok: true, json: async () => kvStore };
  };

  const leadSid = '11111111-1111-1111-1111-111111111111';
  const w1Sid = '22222222-2222-2222-2222-222222222222';
  const w2Sid = '33333333-3333-3333-3333-333333333333';

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
          return {
            structuredContent: {
              messages: [
                {
                  id: 'm1', role: 'tool_use', toolUseId: 'tu1', createdAt: '2026-12-29T07:00:00Z',
                  content: {
                    name: 'mcp_cindy_orca_create_workers',
                    input: {
                      workers: [
                        { role: '方案A极简原生设计师', label: 'opt-a', initial_task: '设计方案A极简原生原型' },
                        { role: '方案B指挥台设计师', label: 'opt-b', initial_task: '设计方案B指挥台原型' },
                      ],
                    },
                  },
                },
                {
                  id: 'm2', role: 'tool_result', toolUseId: 'tu1', createdAt: '2026-12-29T07:00:02Z',
                  content: {
                    structuredContent: {
                      workers: [
                        { session_id: w1Sid, worker_id: 'long-worker-id-abcdefg123456', role: '方案A极简原生设计师', label: 'opt-a' },
                        { session_id: w2Sid, worker_id: 'wk-b', role: '方案B指挥台设计师', label: 'opt-b' },
                      ],
                    },
                  },
                },
                {
                  id: 'm3', role: 'user', createdAt: '2026-12-29T07:05:00Z',
                  agentMeta: { origin: { kind: 'orca', senderSessionId: w1Sid, senderLabel: '方案A极简原生设计师' } },
                  content: '已完成方案A首版原型的界面输出与自检。',
                },
                // Normal 2nd-round direction adjustment (NOT a review rejection!)
                {
                  id: 'm4', role: 'tool_use', toolUseId: 'tu2', createdAt: '2026-12-29T07:08:00Z',
                  content: {
                    name: 'mcp__cindy_orca__call_tool',
                    input: { name: 'send_to_worker', args: { worker_id: 'long-worker-id-abcdefg123456', message: '请补充第二轮上下画布与浅深双色预览图。' } },
                  },
                },
                {
                  id: 'm5', role: 'user', createdAt: '2026-12-29T07:12:00Z',
                  agentMeta: { origin: { kind: 'orca', senderSessionId: w1Sid, senderLabel: '方案A极简原生设计师' } },
                  content: '已完成交付。\n- 交付了极简上下画布原型与浅深双色对比验收图，详情见 `docs/方案A说明.md`',
                },
              ],
              hasMore: false,
            },
          };
        }
        if (tool === 'get_task_digest') {
          if (args.session_id === w1Sid) return { structuredContent: { phase: 'done', title: 'Worker · 方案A极简原生设计师' } };
          if (args.session_id === w2Sid) return { structuredContent: { phase: 'running', title: 'Worker · 方案B指挥台设计师' } };
          return { structuredContent: { phase: 'running', title: '协同流插件产品化改造' } };
        }
        return { structuredContent: {} };
      },
    },
    targets: {
      async resolve({ session }) { return { kind: 'task', id: session }; },
      async send({ target }) { return { accepted: true, taskId: target.id }; },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: mockFetch });
  const snapRes = await engine.handleFlowSnapshot({
    sessionId: leadSid,
    workingDir: '/Users/demo/ws',
    forceRefresh: true,
    locale: 'zh-CN',
  });
  assert.equal(snapRes.ok, true);
  const snap = snapRes.payload;
  const nodeA = snap.workers.find((w) => w.sessionId === w1Sid);
  assert.equal(nodeA.role, '方案A极简原生设计师', 'Full Chinese role name must be preserved without 4-char truncation');
  assert.equal(nodeA.reworkCount, 0, 'Normal 2nd-round follow-up MUST NOT be misclassified as rework alert');
  assert.equal(nodeA.sessionUrl, 'cindy://session/' + w1Sid);
  assert.equal(nodeA.roundCount, 2, 'Should peacefully record 2 rounds');
  assert.ok(nodeA.cardSummary.includes('极简上下画布原型'), `Card summary must carry real deliverable info, got: ${nodeA.cardSummary}`);
  assert.equal(nodeA.relatedDocPath, 'docs/方案A说明.md');
  assert.ok(nodeA.startedAt > 0, 'Worker must expose startedAt timestamp for live elapsed timer');
  assert.equal(snap.lead.shortStatus, '1 进行中 · 1 已交付');
}

// 4. Universal Collaboration: send_to_session (call_tool / run_tool / direct), archived ticket retention & partner handoff
{
  const parentSid = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const ticket1Sid = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const ticket2Sid = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const partnerSid = 'dddddddd-dddd-dddd-dddd-dddddddddddd';

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'get_chat_history' && args.session_ids?.[0] === parentSid) {
          return {
            structuredContent: {
              messages: [
                // (a) cindy_helper call_tool -> send_to_session (new independent ticket -> later archived!)
                {
                  id: 's1', role: 'tool_use', toolUseId: 'tu-s1', createdAt: '2026-12-29T08:00:00Z',
                  content: {
                    name: 'mcp_cindy_helper_call_tool',
                    input: { name: 'send_to_session', args: { title: '排查额度插件崩溃', message: '定位伙伴额度插件启动白屏根因并提交修复' } },
                  },
                },
                {
                  id: 's2', role: 'tool_result', toolUseId: 'tu-s1', createdAt: '2026-12-29T08:00:01Z',
                  content: {
                    structuredContent: {
                      target_session_id: ticket1Sid,
                      target_title: '排查额度插件崩溃',
                      wake_kind: 'created',
                      sessionUrl: `cindy://session/${ticket1Sid}`,
                    },
                  },
                },
                // (b) cindy_helper run_tool -> send_to_session (existing partner cross-session!)
                {
                  id: 's3', role: 'tool_use', toolUseId: 'tu-s2', createdAt: '2026-12-29T08:01:00Z',
                  content: {
                    name: 'mcp_cindy_helper_run_tool',
                    input: { name: 'send_to_session', arguments: { target_session_id: partnerSid, message: '请同步核对北京节点额度接口限流策略' } },
                  },
                },
                {
                  id: 's4', role: 'tool_result', toolUseId: 'tu-s2', createdAt: '2026-12-29T08:01:01Z',
                  content: {
                    structuredContent: {
                      target_session_id: partnerSid,
                      target_title: '运维伙伴',
                      wake_kind: 'resumed',
                    },
                  },
                },
                // (c) direct send_to_session (new running ticket)
                {
                  id: 's5', role: 'tool_use', toolUseId: 'tu-s3', createdAt: '2026-12-29T08:02:00Z',
                  content: {
                    name: 'mcp__cindy_helper__send_to_session',
                    input: { title: '补齐自动化回归用例', message: '覆盖空额度与超时分支的单元测试' },
                  },
                },
                {
                  id: 's6', role: 'tool_result', toolUseId: 'tu-s3', createdAt: '2026-12-29T08:02:01Z',
                  content: {
                    structuredContent: {
                      target_session_id: ticket2Sid,
                      target_title: '补齐自动化回归用例',
                      wake_kind: 'created',
                    },
                  },
                },
                // Report from ticket1 (with dispatchReceipt)
                {
                  id: 's7', role: 'user', createdAt: '2026-12-29T08:06:00Z',
                  agentMeta: {
                    origin: { kind: 'session', senderSessionId: ticket1Sid, senderSessionTitle: '排查额度插件崩溃' },
                    dispatchReceipt: { status: 'done' },
                    displayText: '已定位并发初始化空指针根因并完成修复，详情见 `docs/崩溃复盘.md`。',
                  },
                  content: 'receipt_status: "done"\n已定位并发初始化空指针根因并完成修复。',
                },
                // Report from partner session with 〔来自伙伴「运维伙伴」〕
                {
                  id: 's8', role: 'user', createdAt: '2026-12-29T08:07:00Z',
                  agentMeta: { origin: { kind: 'session', senderSessionId: partnerSid, senderSessionTitle: '运维伙伴' } },
                  content: '〔来自伙伴「运维伙伴」〕receipt_status: "done"\n已核实北京中转节点额度接口放行规则正常，无额外限流。',
                },
              ],
              hasMore: false,
            },
          };
        }
        if (tool === 'get_task_digest') {
          if (args.session_id === ticket1Sid) return { structuredContent: { phase: 'idle', status: 'archived', title: '排查额度插件崩溃' } };
          if (args.session_id === ticket2Sid) return { structuredContent: { phase: 'running', title: '补齐自动化回归用例' } };
          if (args.session_id === partnerSid) return { structuredContent: { phase: 'done', title: '运维伙伴' } };
          return { structuredContent: { phase: 'running', title: '伙伴额度插件崩溃排查' } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T08:08:00Z'),
  });
  const res = await engine.handleFlowSnapshot({ sessionId: parentSid, workingDir: '/tmp/ws', forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res.ok, true);
  const { workers } = res.payload;
  assert.equal(workers.length, 3, 'All 3 session/ticket dispatches (including archived ticket!) must be retained');

  const t1 = workers.find((w) => w.sessionId === ticket1Sid);
  assert.equal(t1.kind, 'ticket');
  assert.equal(t1.archived, true, 'Archived independent ticket must preserve archived flag');
  assert.equal(t1.phase, 'done', 'Completed archived ticket must display calm done state');
  assert.ok(t1.cardSummary.includes('并发初始化空指针'), `Ticket summary must extract substantive report, got: ${t1.cardSummary}`);
  assert.equal(t1.relatedDocPath, 'docs/崩溃复盘.md');

  const partner = workers.find((w) => w.sessionId === partnerSid);
  assert.equal(partner.kind, 'session', 'Dispatch to existing session must be classified as cross-session');
  assert.equal(partner.phase, 'done');
  assert.ok(partner.cardSummary.includes('北京中转节点'), `Partner summary must strip boilerplate and keep fact, got: ${partner.cardSummary}`);
  assert.equal(hasCodeJargon(partner.cardSummary), false);

  const t2 = workers.find((w) => w.sessionId === ticket2Sid);
  assert.equal(t2.kind, 'ticket');
  assert.equal(t2.phase, 'running');

  // Verify live host event triggers cache bump for wrapped cindy_helper send_to_session & linked ticket
  const revBefore = res.payload.revision;
  engine.handleHostEvent({
    name: 'did-tool-execution',
    data: {
      sessionId: parentSid,
      eventType: 'tool_use',
      payload: { name: 'mcp_cindy_helper_call_tool', input: { name: 'send_to_session', args: { title: '新工单' } } },
    },
  });
  engine.handleHostEvent({
    name: 'did-task-state-changed',
    data: { sessionId: ticket2Sid, state: { phase: 'done' } },
  });
  const afterRes = await engine.handleFlowSnapshot({ sessionId: parentSid, knownRevision: revBefore, locale: 'zh-CN' });
  assert.equal(afterRes.payload.changed, true, 'Wrapped send_to_session & child ticket state change must trigger live refresh');
}

// 5. Native Subagent (sync + async), run_workflow & swarm full lifecycle
{
  const leadSid = 'eeee1111-eeee-eeee-eeee-eeeeeeeeeeee';
  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
          return {
            structuredContent: {
              messages: [
                // Sync Agent subagent completing in tool_result
                {
                  id: 'n1', role: 'tool_use', toolUseId: 'tu-a1', createdAt: '2026-12-29T09:00:00Z',
                  content: { name: 'Agent', input: { Role: '日志排查子代理', prompt: '检索崩溃堆栈与日志' } },
                },
                {
                  id: 'n2', role: 'tool_result', toolUseId: 'tu-a1', createdAt: '2026-12-29T09:00:15Z',
                  content: { structuredContent: { result: '已定位崩溃点位于 quotaStore.js 第 88 行空值读取。' } },
                },
                // Async invoke_subagent launched then reporting via callback user message
                {
                  id: 'n3', role: 'tool_use', toolUseId: 'tu-a2', createdAt: '2026-12-29T09:00:20Z',
                  content: { name: 'invoke_subagent', input: { Role: '界面对比子代理', TypeName: 'research', Prompt: '核查深色模式对比度' } },
                },
                {
                  id: 'n4', role: 'tool_result', toolUseId: 'tu-a2', createdAt: '2026-12-29T09:00:21Z',
                  content: { structuredContent: { conversationId: 'sub-conv-99', status: 'started' } },
                },
                {
                  id: 'n5', role: 'user', createdAt: '2026-12-29T09:01:00Z',
                  agentMeta: { origin: { kind: 'subagent', conversationId: 'sub-conv-99', senderLabel: '界面对比子代理' } },
                  content: '深色模式所有卡片边框与文字对比度均达到 4.5:1 以上。',
                },
                // run_workflow completing synchronously
                {
                  id: 'n6', role: 'tool_use', toolUseId: 'tu-wf1', createdAt: '2026-12-29T09:01:10Z',
                  content: { name: 'run_workflow', input: { Description: '全仓模块巡检流' } },
                },
                {
                  id: 'n7', role: 'tool_result', toolUseId: 'tu-wf1', createdAt: '2026-12-29T09:01:30Z',
                  content: { structuredContent: { output: '6 个核心模块全部通过静态巡检，无未处理异常。' } },
                },
                // swarm add sharded
                {
                  id: 'n8', role: 'tool_use', toolUseId: 'tu-sw1', createdAt: '2026-12-29T09:02:00Z',
                  content: { name: 'swarm', input: { action: 'add', name: 'qa', brief: '分片回归验收', tasks: ['前端视图', '后端引擎'] } },
                },
                {
                  id: 'n9', role: 'tool_result', toolUseId: 'tu-sw1', createdAt: '2026-12-29T09:02:01Z',
                  content: { structuredContent: { ok: true } },
                },
              ],
              hasMore: false,
            },
          };
        }
        return { structuredContent: { phase: 'running', title: '多引擎编排测试' } };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T09:02:30Z'),
  });
  const res = await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' });
  const ws = res.payload.workers;
  const syncSub = ws.find((w) => w.role === '日志排查子代理');
  assert.equal(syncSub.kind, 'subagent');
  assert.equal(syncSub.phase, 'done', 'Sync Agent tool_result must mark subagent done');
  assert.ok(syncSub.cardSummary.includes('第 88 行空值读取'));

  const asyncSub = ws.find((w) => w.role === '界面对比子代理');
  assert.equal(asyncSub.kind, 'subagent');
  assert.equal(asyncSub.phase, 'done', 'Async invoke_subagent callback must mark subagent done');
  assert.ok(asyncSub.cardSummary.includes('对比度均达到'));

  const wfNode = ws.find((w) => w.kind === 'workflow');
  assert.ok(wfNode && wfNode.phase === 'done', 'run_workflow must be tracked and marked done');
  assert.ok(wfNode.cardSummary.includes('6 个核心模块'));

  const swarmNodes = ws.filter((w) => w.kind === 'swarm');
  assert.equal(swarmNodes.length, 2, 'swarm sharded add must create 2 swarm nodes');
}

// 6. Auto-resolve upstream parent from child ticket (highlight current) + middle-tier upstream link
{
  const rootSid = '10000000-0000-0000-0000-000000000001';
  const childTicketSid = '20000000-0000-0000-0000-000000000002';
  const midTicketSid = '30000000-0000-0000-0000-000000000003';
  const leafSubSid = '40000000-0000-0000-0000-000000000004';

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          if (sid === rootSid) {
            return {
              structuredContent: {
                messages: [
                  {
                    id: 'r1', role: 'tool_use', toolUseId: 'tu-r1', createdAt: '2026-12-29T10:00:00Z',
                    content: { name: 'send_to_session', input: { title: '额度崩溃根因排查', message: '查明崩溃日志' } },
                  },
                  {
                    id: 'r2', role: 'tool_result', toolUseId: 'tu-r1', createdAt: '2026-12-29T10:00:01Z',
                    content: { structuredContent: { target_session_id: childTicketSid, target_title: '额度崩溃根因排查', wake_kind: 'created' } },
                  },
                  {
                    id: 'r3', role: 'tool_use', toolUseId: 'tu-r2', createdAt: '2026-12-29T10:00:02Z',
                    content: { name: 'send_to_session', input: { title: '修复与回归打包', message: '写测试并打包' } },
                  },
                  {
                    id: 'r4', role: 'tool_result', toolUseId: 'tu-r2', createdAt: '2026-12-29T10:00:03Z',
                    content: { structuredContent: { target_session_id: midTicketSid, target_title: '修复与回归打包', wake_kind: 'created' } },
                  },
                ],
                hasMore: false,
              },
            };
          }
          if (sid === childTicketSid) {
            // Leaf child ticket: no downstream dispatches, carries parent origin in first user msg
            return {
              structuredContent: {
                messages: [
                  {
                    id: 'c1', role: 'user', createdAt: '2026-12-29T10:00:01Z',
                    agentMeta: { origin: { kind: 'session', senderSessionId: rootSid, senderSessionTitle: '伙伴额度插件崩溃排查' } },
                    content: '请查明伙伴额度插件崩溃根因。',
                  },
                ],
                hasMore: false,
              },
            };
          }
          if (sid === midTicketSid) {
            // Middle-tier ticket: has upstream rootSid AND dispatches leafSubSid downstream
            return {
              structuredContent: {
                messages: [
                  {
                    id: 'm0', role: 'user', createdAt: '2026-12-29T10:00:03Z',
                    agentMeta: { autoReviewUserText: { request: { sessionId: rootSid, title: '伙伴额度插件崩溃排查' } } },
                    content: '请完成修复与回归打包。',
                  },
                  {
                    id: 'm1', role: 'tool_use', toolUseId: 'tu-m1', createdAt: '2026-12-29T10:01:00Z',
                    content: { name: 'send_to_session', input: { title: '独立回归单测', message: '跑回归' } },
                  },
                  {
                    id: 'm2', role: 'tool_result', toolUseId: 'tu-m1', createdAt: '2026-12-29T10:01:01Z',
                    content: { structuredContent: { target_session_id: leafSubSid, target_title: '独立回归单测', wake_kind: 'created' } },
                  },
                ],
                hasMore: false,
              },
            };
          }
        }
        if (tool === 'get_task_digest') {
          if (args.session_id === rootSid) return { structuredContent: { phase: 'running', title: '伙伴额度插件崩溃排查' } };
          if (args.session_id === childTicketSid) return { structuredContent: { phase: 'done', title: '额度崩溃根因排查' } };
          if (args.session_id === midTicketSid) return { structuredContent: { phase: 'running', title: '修复与回归打包' } };
          if (args.session_id === leafSubSid) return { structuredContent: { phase: 'running', title: '独立回归单测' } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: async () => ({ ok: true, json: async () => ({}) }) });
  // Case A: opening childTicketSid auto-resolves parent rootSid full graph & marks current node!
  const childView = await engine.handleFlowSnapshot({ sessionId: childTicketSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(childView.payload.parentSessionId, rootSid);
  assert.equal(childView.payload.viewedFromSessionId, childTicketSid);
  assert.equal(childView.payload.upstreamSession?.mode, 'parent-view');
  assert.equal(childView.payload.workers.length, 2, 'Child ticket view must show complete sibling graph from parent');
  const selfNode = childView.payload.workers.find((w) => w.sessionId === childTicketSid);
  const siblingNode = childView.payload.workers.find((w) => w.sessionId === midTicketSid);
  assert.equal(selfNode?.isCurrentSession, true, 'Current child ticket node must be highlighted with isCurrentSession');
  assert.equal(siblingNode?.isCurrentSession, false);

  // Case B: opening midTicketSid keeps midTicketSid as Lead and attaches upstreamSession link!
  const midView = await engine.handleFlowSnapshot({ sessionId: midTicketSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(midView.payload.lead.id, midTicketSid);
  assert.equal(midView.payload.workers.length, 1);
  assert.equal(midView.payload.upstreamSession?.mode, 'middle-tier');
  assert.equal(midView.payload.upstreamSession?.id, rootSid);
  assert.equal(midView.payload.upstreamSession?.title, '伙伴额度插件崩溃排查');
}

// 7. v3.4.0 Performance & Focus: 20 archived old tickets + 2 active/unwrapped tickets -> ONLY 2 on canvas, 0 RPCs for old tickets!
{
  const zhiweiSid = '99999999-1111-1111-1111-111111111111';
  const runTicketSid = '99999999-2222-2222-2222-000000000001';
  const openTicketSid = '99999999-2222-2222-2222-000000000002';
  const oldTicketIds = Array.from({ length: 20 }, (_, i) => `99999999-3333-3333-3333-${String(i + 1).padStart(12, '0')}`);

  const messages = [];
  const sessionList = [
    { id: zhiweiSid, title: '文稿伙伴', status: 'active', source: 'bot', companion: 'partner-doc', lastActivityAt: '2026-12-29T12:00:00Z' },
    { id: runTicketSid, title: '拉取飞书最新周报', status: 'active', phase: 'running', lastActivityAt: '2026-12-29T11:59:30Z' },
    { id: openTicketSid, title: '整理三版大纲待验收', status: 'active', phase: 'done', lastActivityAt: '2026-12-29T11:58:00Z' },
  ];

  // 20 archived historical tickets from hours ago (all wrapped up!)
  oldTicketIds.forEach((tid, i) => {
    const t0 = new Date(Date.parse('2026-12-29T08:00:00Z') + i * 60000).toISOString();
    const t1 = new Date(Date.parse('2026-12-29T08:00:05Z') + i * 60000).toISOString();
    const t2 = new Date(Date.parse('2026-12-29T08:00:40Z') + i * 60000).toISOString();
    messages.push(
      { id: `ot-u-${i}`, role: 'tool_use', toolUseId: `tu-ot-${i}`, createdAt: t0, content: { name: 'send_to_session', input: { title: `旧工单 ${i + 1}`, message: '历史排查任务' } } },
      { id: `ot-r-${i}`, role: 'tool_result', toolUseId: `tu-ot-${i}`, createdAt: t1, content: { structuredContent: { target_session_id: tid, target_title: `旧工单 ${i + 1}`, wake_kind: 'created' } } },
      { id: `ot-rep-${i}`, role: 'user', createdAt: t2, agentMeta: { origin: { kind: 'session', senderSessionId: tid, senderSessionTitle: `旧工单 ${i + 1}` }, dispatchReceipt: { status: 'done' } }, content: `历史任务 ${i + 1} 已完成并归档。` }
    );
    sessionList.push({ id: tid, title: `旧工单 ${i + 1}`, status: 'archived', phase: 'done', lastActivityAt: t2 });
  });

  // Real human turn moves conversation forward
  messages.push({ id: 'human-latest', role: 'user', createdAt: '2026-12-29T11:55:00Z', content: '帮我拉飞书最新周报并整理三版大纲' });

  // 2 current tickets: 1 running + 1 completed but unarchived (待收尾)
  messages.push(
    { id: 'nt-1u', role: 'tool_use', toolUseId: 'tu-nt-1', createdAt: '2026-12-29T11:56:00Z', content: { name: 'send_to_session', input: { title: '拉取飞书最新周报', message: '拉取周报内容' } } },
    { id: 'nt-1r', role: 'tool_result', toolUseId: 'tu-nt-1', createdAt: '2026-12-29T11:56:01Z', content: { structuredContent: { target_session_id: runTicketSid, target_title: '拉取飞书最新周报', wake_kind: 'created' } } },
    { id: 'nt-2u', role: 'tool_use', toolUseId: 'tu-nt-2', createdAt: '2026-12-29T11:56:10Z', content: { name: 'send_to_session', input: { title: '整理三版大纲待验收', message: '整理三版大纲' } } },
    { id: 'nt-2r', role: 'tool_result', toolUseId: 'tu-nt-2', createdAt: '2026-12-29T11:56:11Z', content: { structuredContent: { target_session_id: openTicketSid, target_title: '整理三版大纲待验收', wake_kind: 'created' } } },
    { id: 'nt-2rep', role: 'user', createdAt: '2026-12-29T11:58:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: openTicketSid, senderSessionTitle: '整理三版大纲待验收' }, dispatchReceipt: { status: 'done' } }, content: '三版结构大纲已整理完毕，等你确认收尾。' }
  );

  const rpcLog = { listSessions: 0, leadHistoryPages: 0, digestTargets: [], workerHistoryTargets: [] };
  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') {
          rpcLog.listSessions += 1;
          return { structuredContent: { sessions: sessionList } };
        }
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          if (sid === zhiweiSid) {
            rpcLog.leadHistoryPages += 1;
            assert.ok(args.limit <= 120, `First-screen history limit must be <= 120, got ${args.limit}`);
            return { structuredContent: { messages, hasMore: true, nextCursor: 'older-page-2' } };
          }
          rpcLog.workerHistoryTargets.push(sid);
          return { structuredContent: { messages: [] } };
        }
        if (tool === 'get_task_digest') {
          rpcLog.digestTargets.push(args.session_id);
          const found = sessionList.find((s) => s.id === args.session_id);
          return { structuredContent: found || { phase: 'idle' } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T12:00:00Z'),
  });
  const res = await engine.handleFlowSnapshot({ sessionId: zhiweiSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res.ok, true);
  assert.equal(res.payload.workers.length, 2, 'Main canvas must ONLY display the 2 active/unwrapped tickets');
  assert.equal(res.payload.wrappedWorkers.length, 20, 'All 20 old archived tickets must go into wrappedWorkers');
  assert.equal(res.payload.upstreamSession, undefined, 'Permanent bot companion MUST NEVER claim a fake upstream parent');

  const openNode = res.payload.workers.find((w) => w.sessionId === openTicketSid);
  assert.equal(openNode?.needsWrapUp, true, 'Completed unarchived ticket must be marked needsWrapUp');

  // Strict RPC performance assertions: ZERO per-old-ticket RPCs & single-page history!
  assert.equal(rpcLog.leadHistoryPages, 1, 'Cold open must fetch ONLY 1 history page (never 6 pages)');
  assert.equal(rpcLog.listSessions, 1, 'Batch session status must use 1 list_sessions call');
  for (const oldId of oldTicketIds) {
    assert.equal(rpcLog.digestTargets.includes(oldId), false, `Must NEVER call get_task_digest for wrapped-up old ticket ${oldId}`);
    assert.equal(rpcLog.workerHistoryTargets.includes(oldId), false, `Must NEVER call get_chat_history for wrapped-up old ticket ${oldId}`);
  }
  assert.equal(rpcLog.workerHistoryTargets.includes(openTicketSid), false, 'Canvas ticket that already has report summary needs no extra get_chat_history RPC');
}

// 8. v3.4.0 False Upstream Eradication + All-Wrapped-Up Calm State
{
  const botSid = '88888888-1111-1111-1111-111111111111';
  const oldChildSid = '88888888-2222-2222-2222-222222222222';
  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              sessions: [
                { id: botSid, title: '文稿伙伴', status: 'active', source: 'bot', companion: 'partner-doc' },
                { id: oldChildSid, title: '在Ego Lite开好1688页面', status: 'archived', phase: 'done', lastActivityAt: '2026-12-29T07:00:00Z' },
              ],
            },
          };
        }
        if (tool === 'get_chat_history' && args.session_ids?.[0] === botSid) {
          // Tail window starts with a child ticket's completion receipt!
          return {
            structuredContent: {
              messages: [
                {
                  id: 'tail-1', role: 'user', createdAt: '2026-12-29T07:00:00Z',
                  agentMeta: {
                    origin: { kind: 'session', senderSessionId: oldChildSid, senderSessionTitle: '在Ego Lite开好1688页面' },
                    dispatchReceipt: { status: 'done' },
                  },
                  content: 'receipt_status: "done"\n已在 Ego Lite 开好 1688 页面并完成核查。',
                },
                { id: 'tail-2', role: 'user', createdAt: '2026-12-29T10:00:00Z', content: '谢谢，接下来我们聊下一件事' },
              ],
              hasMore: true,
            },
          };
        }
        if (tool === 'get_task_digest') {
          return { structuredContent: { phase: 'idle', title: '文稿伙伴', source: 'bot', companion: 'partner-doc' } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T12:00:00Z'),
  });
  const res = await engine.handleFlowSnapshot({ sessionId: botSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res.payload.upstreamSession, undefined, 'Bot session receiving child receipt at head of tail window must have NO upstreamSession');
  assert.equal(res.payload.workers.length, 0, 'When all tickets are wrapped up, main canvas must be empty');
  assert.equal(res.payload.wrappedWorkers.length, 1, 'Wrapped-up historical ticket must appear in wrappedWorkers');
  assert.equal(res.payload.stats.wrappedCount, 1);
}

// 9. v3.5.0 Pure Tier-1 Collaborative Session Switcher (8 mixed real sessions -> ONLY 3 Tier-1 roots!)
{
  const orca1Sid = '11111111-aaaa-aaaa-aaaa-000000000001';
  const orca2Sid = '11111111-aaaa-aaaa-aaaa-000000000002';
  const zhiweiSid = '22222222-bbbb-bbbb-bbbb-000000000001';
  const child1Sid = '716cff8e-1111-2222-3333-444444444441';
  const child2Sid = 'db3269d3-1111-2222-3333-444444444442';
  const chatIdleSid = '33333333-cccc-cccc-cccc-000000000001';
  const tinghuaSid = '33333333-cccc-cccc-cccc-000000000002';
  const schedSid = '44444444-dddd-dddd-dddd-000000000001';

  const probeCalls = [];
  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_history_devices') {
          return { structuredContent: { devices: [{ deviceId: 'local', deviceName: '本机', local: true, available: true }] } };
        }
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              groups: [{
                ok: true,
                deviceId: 'local',
                deviceName: '本机',
                local: true,
                sessions: [
                  { id: orca1Sid, phase:'running', title: '工作台协同流改造', orcaRole: 'lead', status: 'active', userSendAt: '2026-12-29T11:58:00Z', lastActivityAt: '2026-12-29T12:00:00Z' },
                  { id: orca2Sid, phase:'running', title: '预告片精剪协同团队', orcaRole: 'lead', status: 'active', userSendAt: '2026-12-29T11:30:00Z', lastActivityAt: '2026-12-29T11:50:00Z' },
                  // 2 active secondary dispatched tickets (NO userSendAt!)
                  { id: child1Sid, phase:'running', title: '补全资料条目与外部链接', status: 'active', lastActivityAt: '2026-12-29T11:59:00Z' },
                  { id: child2Sid, phase:'running', title: '将4个参考条目链接回写文档', status: 'active', lastActivityAt: '2026-12-29T11:59:30Z' },
                  // Canonical companion (root of child1 & child2!)
                  { id: zhiweiSid, title: '文稿伙伴', source: 'bot', companion: { role: 'canonical', id: 'partner-doc' }, status: 'active', userSendAt: '2026-12-29T11:55:00Z', lastActivityAt: '2026-12-29T11:59:40Z' },
                  // Non-collab ordinary chat & non-collab companion
                  { id: chatIdleSid, title: '日常随笔与资料闲聊', status: 'active', userSendAt: '2026-12-29T11:40:00Z', lastActivityAt: '2026-12-29T11:45:00Z' },
                  { id: tinghuaSid, title: '美术伙伴', source: 'bot', companion: { role: 'canonical', id: 'partner-art' }, status: 'active', userSendAt: '2026-12-29T10:00:00Z', lastActivityAt: '2026-12-29T10:20:00Z' },
                  // Scheduler task
                  { id: schedSid, title: '[Schedule] 定时邮箱巡检', source: 'scheduler', status: 'active', lastActivityAt: '2026-12-29T11:57:00Z' },
                ],
              }],
            },
          };
        }
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          probeCalls.push({ sid, order: args.order, limit: args.limit });
          assert.equal(args.order, 'asc', 'Secondary parent probe must read earliest message (order=asc)');
          assert.equal(args.limit, 1, 'Secondary parent probe must fetch only 1 message');
          if (sid === child1Sid) {
            return {
              structuredContent: {
                messages: [{ id: 'p1', role: 'user', agentMeta: { origin: { kind: 'session', senderSessionId: zhiweiSid, senderSessionTitle: '文稿伙伴' } }, content: '补全资料条目' }],
              },
            };
          }
          if (sid === child2Sid) {
            return {
              structuredContent: {
                messages: [{ id: 'p2', role: 'user', agentMeta: { autoReviewUserText: { request: { sessionId: zhiweiSid, title: '文稿伙伴' } } }, content: '回写文档' }],
              },
            };
          }
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: async () => ({ ok: true, json: async () => ({}) }) });

  // Call 1: invoked while viewing secondary child2Sid -> must NOT include child2Sid, must highlight its root zhiweiSid!
  const firstRes = await engine.handleFlowSessions({ limit: 40, sessionId: child2Sid });
  assert.equal(firstRes.ok, true);
  const ids = firstRes.payload.sessions.map((s) => s.id);
  assert.equal(ids.length, 3, `Expected ONLY 3 Tier-1 collaborative roots, got ${ids.length}: ${ids.join(', ')}`);
  assert.ok(ids.includes(orca1Sid) && ids.includes(orca2Sid) && ids.includes(zhiweiSid));
  assert.equal(ids.includes(child1Sid), false, 'Secondary ticket 1 must be excluded');
  assert.equal(ids.includes(child2Sid), false, 'Secondary ticket 2 must be excluded');
  assert.equal(ids.includes(schedSid), false, 'Scheduler task must be excluded');
  assert.equal(ids.includes(chatIdleSid), false, 'Non-collab ordinary chat must be excluded');
  assert.equal(ids.includes(tinghuaSid), false, 'Non-collab companion must be excluded');

  const zhiweiItem = firstRes.payload.sessions.find((s) => s.id === zhiweiSid);
  assert.equal(zhiweiItem.activeChildCount, 2, 'Zhiwei must aggregate activeChildCount = 2 from its 2 secondary tickets');
  assert.equal(zhiweiItem.hasCollab, true);
  assert.equal(firstRes.payload.activeRootSessionId, zhiweiSid, 'Viewing a secondary ticket must resolve activeRootSessionId to its Tier-1 root');
  assert.equal(probeCalls.length, 4, 'First call probes the 2 uncached secondary tickets + 2 uncached orcaRole=lead sessions (never idle human chat)');

  // Call 2: subsequent dropdown opens MUST make ZERO additional secondary/lead probes!
  const secondRes = await engine.handleFlowSessions({ limit: 40, sessionId: zhiweiSid });
  assert.equal(probeCalls.length, 4, 'Second call must incur ZERO extra probe RPCs thanks to parent/no-parent caching');
  assert.equal(secondRes.payload.sessions.length, 3);
  assert.equal(secondRes.payload.sessions.find((s) => s.id === zhiweiSid)?.activeChildCount, 2);
}

// 10. v3.6.0 Global Persistent Sidebar: did-session-switched foreground tracking + minimalist formatModelDisplay & zero-RPC pass-through
{
  // (a) formatModelDisplay exact mappings
  assert.deepEqual(formatModelDisplay('gemini-4-neon'), { brand: 'gemini', name: 'Gemini Neon' });
  assert.deepEqual(formatModelDisplay('gemini-4-carbon'), { brand: 'gemini', name: 'Gemini Carbon' });
  assert.deepEqual(formatModelDisplay('gemini-helium'), { brand: 'gemini', name: 'Gemini Helium' });
  assert.deepEqual(formatModelDisplay('gemini-2.5-pro'), { brand: 'gemini', name: 'Gemini 2.5 Pro' });
  assert.deepEqual(formatModelDisplay('gemini-2.5-flash'), { brand: 'gemini', name: 'Gemini 2.5 Flash' });
  assert.deepEqual(formatModelDisplay('gpt-6.3-astra'), { brand: 'openai', name: 'GPT-6.3' });
  assert.deepEqual(formatModelDisplay('gpt-6.2-sol'), { brand: 'openai', name: 'GPT-6.2' });
  assert.deepEqual(formatModelDisplay('gpt-6.1-terra'), { brand: 'openai', name: 'GPT-6.1' });
  assert.deepEqual(formatModelDisplay('chatgpt/gpt-5.4'), { brand: 'openai', name: 'GPT-5.4' });
  assert.deepEqual(formatModelDisplay('claude-opus-5-5'), { brand: 'claude', name: 'Claude Opus' });
  assert.deepEqual(formatModelDisplay('claude-sonnet-5-5'), { brand: 'claude', name: 'Claude Sonnet' });
  assert.deepEqual(formatModelDisplay('claude-haiku-4-5'), { brand: 'claude', name: 'Claude Haiku' });
  assert.deepEqual(formatModelDisplay('deepseek-v4-pro'), { brand: 'deepseek', name: 'DeepSeek V4' });
  assert.deepEqual(formatModelDisplay('deepseek-flash'), { brand: 'deepseek', name: 'DeepSeek Flash' });
  assert.deepEqual(formatModelDisplay('qwen/qwen4-35b-a3b'), { brand: 'qwen', name: 'Qwen 4' });
  assert.deepEqual(formatModelDisplay('moonshot/kimi-k2'), { brand: 'generic', name: 'Kimi K2' });
  assert.equal(formatModelDisplay(''), null);
  assert.equal(formatModelDisplay('auto'), null);

  // (b) did-session-switched foreground tracking + modelDisplay pass-through with zero extra RPCs
  const fgSid1 = '55555555-aaaa-aaaa-aaaa-000000000001';
  const fgSid2 = '55555555-aaaa-aaaa-aaaa-000000000002';
  const tkSid = '55555555-bbbb-bbbb-bbbb-000000000001';
  let digestCalls = 0;

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              sessions: [
                { id: fgSid2, title: '全球化视觉改版', status: 'active', model: 'gemini-4-neon', workingDir: '/tmp/ws-2' },
                { id: tkSid, title: '后端接口联调工单', status: 'active', model: 'gpt-6.3-astra', phase: 'running' },
              ],
            },
          };
        }
        if (tool === 'get_chat_history' && args.session_ids?.[0] === fgSid2) {
          return {
            structuredContent: {
              messages: [
                { id: 'fg1', role: 'tool_use', toolUseId: 'tu-fg1', createdAt: '2026-12-29T12:00:00Z', content: { name: 'send_to_session', input: { title: '后端接口联调工单', message: '联调接口' } } },
                { id: 'fg2', role: 'tool_result', toolUseId: 'tu-fg1', createdAt: '2026-12-29T12:00:01Z', content: { structuredContent: { target_session_id: tkSid, target_title: '后端接口联调工单', wake_kind: 'created', model: 'gpt-6.3-astra' } } },
              ],
              hasMore: false,
            },
          };
        }
        if (tool === 'get_task_digest') {
          digestCalls += 1;
          if (args.session_id === fgSid2) return { structuredContent: { phase: 'running', title: '全球化视觉改版', current_route: { model: 'gemini-4-neon' } } };
          if (args.session_id === tkSid) return { structuredContent: { phase: 'running', title: '后端接口联调工单', current_route: { model: 'gpt-6.3-astra' } } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T12:01:00Z'),
  });
  engine.handleHostEvent({ name: 'did-session-switched', data: { sessionId: fgSid1, workdir: '/tmp/ws-1' } });
  assert.equal(engine.getForegroundSession().sessionId, fgSid1);
  assert.equal(engine.getForegroundSession().seq, 1);

  engine.handleHostEvent({ name: 'did-session-switched', data: { sessionId: fgSid2, workdir: '/tmp/ws-2' } });
  assert.equal(engine.getForegroundSession().sessionId, fgSid2);
  assert.equal(engine.getForegroundSession().workingDir, '/tmp/ws-2');
  assert.equal(engine.getForegroundSession().seq, 2);

  // Calling handleFlowSnapshot with empty sessionId falls back automatically to latest foreground session!
  const snapRes = await engine.handleFlowSnapshot({ sessionId: '', forceRefresh: true, locale: 'zh-CN' });
  assert.equal(snapRes.ok, true);
  assert.equal(snapRes.payload.sessionId, fgSid2);
  assert.equal(snapRes.payload.foregroundSession.sessionId, fgSid2);
  assert.equal(snapRes.payload.foregroundSession.seq, 2);
  assert.deepEqual(snapRes.payload.lead.modelDisplay, { brand: 'gemini', name: 'Gemini Neon' });
  assert.deepEqual(snapRes.payload.workers[0].modelDisplay, { brand: 'openai', name: 'GPT-6.3' });
  assert.ok(digestCalls <= 2, `Model resolution must add ZERO extra RPCs (digestCalls=${digestCalls})`);
}

// 11. v3.7.0 Long Session Resident Orca Worker Injection (2,382 msgs, 0 Orca calls in last 120 -> 4 resident workers 100% shown!)
{
  const pawnLeadSid = '77777777-aaaa-aaaa-aaaa-000000000001';
  const workerSpecs = [
    { id: '77777777-bbbb-bbbb-bbbb-000000000001', title: 'Worker · 剧情主笔 · writer', orcaRole: 'worker', workingDir: '/tmp/story-demo', model: 'gemini-4-neon', reply: '已完成第 3 场剧本定稿与台词精修，详见 `docs/第3场剧本.md`。' },
    { id: '77777777-bbbb-bbbb-bbbb-000000000002', title: 'Worker · 逻辑与因果核查 · checker', orcaRole: 'worker', workingDir: '/tmp/story-demo', model: 'gpt-6.3-astra', reply: '已复核全片时间线与因果闭环，未发现穿帮漏洞。' },
    { id: '77777777-bbbb-bbbb-bbbb-000000000003', title: 'Worker · 分镜视觉设计 · board', orcaRole: 'worker', workingDir: '/tmp/story-demo', model: 'claude-opus-5-5', reply: '已输出 6 镜光影情绪参考与镜头节奏卡。' },
    { id: '77777777-bbbb-bbbb-bbbb-000000000004', title: 'Worker · 声音与氛围后期 · audio', orcaRole: 'worker', workingDir: '/tmp/story-demo', model: 'gemini-4-carbon', reply: '已筛选雨夜环境音与低频氛围铺底音效清单。' },
    // Cross-partner clone ticket running in a COMPLETELY DIFFERENT partner workspace directory!
    { id: 'a2bfdcfb-bbbb-bbbb-bbbb-000000000005', title: '视觉分身 · 素材检索', orcaRole: '', workingDir: '/tmp/partner-visual-workspace', model: 'gemini-4-neon', reply: '正在检索夜戏光影参考镜头。' },
  ];

  // Lead's latest 120 messages contain ONLY direct human dialogue (ZERO Orca/ticket tool calls!)
  const recentPlainMessages = [
    { id: 'p-1', role: 'user', createdAt: '2026-12-29T11:50:00Z', content: '夜戏那场的整体氛围再压暗一点' },
    { id: 'p-2', role: 'user', createdAt: '2026-12-29T11:55:00Z', content: '好，看看团队和分身目前的最新进度' },
  ];

  const parentProbeLog = [];
  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              groups: [{
                ok: true,
                deviceId: 'local',
                deviceName: '本机',
                local: true,
                sessions: [
                  { id: pawnLeadSid, title: '短片创作长会话示例', orcaRole: 'lead', status: 'active', model: 'gemini-4-neon', workingDir: '/tmp/story-demo', lastActivityAt: '2026-12-29T11:56:00Z' },
                  ...workerSpecs.map((w, idx) => ({
                    id: w.id,
                    title: w.title,
                    ...(w.orcaRole ? { orcaRole: w.orcaRole } : {}),
                    status: 'active',
                    model: w.model,
                    workingDir: w.workingDir,
                    phase: idx === 0 || idx === 4 ? 'running' : 'done',
                    lastActivityAt: '2026-12-29T11:40:00Z',
                  })),
                ],
              }],
            },
          };
        }
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          if (sid === pawnLeadSid) {
            return { structuredContent: { messages: recentPlainMessages, hasMore: true, nextCursor: 'page-2' } };
          }
          const wSpec = workerSpecs.find((w) => w.id === sid);
          if (wSpec && args.order === 'asc' && args.limit === 1) {
            parentProbeLog.push(sid);
            return {
              structuredContent: {
                messages: [{
                  id: `init-${sid}`,
                  role: 'user',
                  createdAt: '2026-12-29T08:00:00Z',
                  agentMeta: { origin: { kind: wSpec.orcaRole ? 'orca' : 'session', senderSessionId: pawnLeadSid, senderLabel: '短片创作长会话示例' } },
                  content: wSpec.orcaRole ? '[From Orca Lead] 请按分工推进。' : '请协助检索夜戏光影素材。',
                }],
              },
            };
          }
          if (wSpec) {
            return {
              structuredContent: {
                messages: [{ id: `out-${sid}`, role: 'assistant', createdAt: '2026-12-29T11:40:00Z', content: wSpec.reply }],
              },
            };
          }
        }
        if (tool === 'get_task_digest') {
          if (args.session_id === pawnLeadSid) {
            return { structuredContent: { phase: 'idle', title: '短片创作长会话示例', orcaRole: 'lead', current_route: { model: 'gemini-4-neon' } } };
          }
          const wSpec = workerSpecs.find((w) => w.id === args.session_id);
          if (wSpec) {
            return { structuredContent: { phase: (wSpec.id.endsWith('1') || wSpec.id.endsWith('5')) ? 'running' : 'done', title: wSpec.title, current_route: { model: wSpec.model } } };
          }
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({
    cindy: mockCindy,
    fetch: async () => ({ ok: true, json: async () => ({}) }),
    now: () => Date.parse('2026-12-29T12:00:00Z'),
  });

  // Load 1: 4 resident workers + 1 cross-partner clone ticket in a DIFFERENT workingDir MUST ALL appear!
  const res1 = await engine.handleFlowSnapshot({ sessionId: pawnLeadSid, workingDir: '/tmp/story-demo', forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res1.ok, true);
  assert.equal(res1.payload.workers.length, 5, 'All 4 resident Orca workers + cross-partner clone ticket (different workingDir) must appear');
  assert.equal(res1.payload.upstreamSession, undefined, 'Orca Lead must have no upstream parent');
  const writerNode = res1.payload.workers.find((w) => w.sessionId === workerSpecs[0].id);
  const checkerNode = res1.payload.workers.find((w) => w.sessionId === workerSpecs[1].id);
  const boardNode = res1.payload.workers.find((w) => w.sessionId === workerSpecs[2].id);
  const cloneNode = res1.payload.workers.find((w) => w.sessionId === workerSpecs[4].id);
  assert.equal(writerNode.role, '剧情主笔');
  assert.deepEqual(writerNode.modelDisplay, { brand: 'gemini', name: 'Gemini Neon' });
  assert.equal(writerNode.relatedDocPath, 'docs/第3场剧本.md');
  assert.equal(checkerNode.role, '逻辑与因果核查');
  assert.deepEqual(checkerNode.modelDisplay, { brand: 'openai', name: 'GPT-6.3' });
  assert.deepEqual(boardNode.modelDisplay, { brand: 'claude', name: 'Claude Opus' });
  assert.equal(cloneNode?.kind, 'ticket', 'Cross-partner clone ticket in different workingDir must be injected as ticket');
  assert.equal(parentProbeLog.length, 5, 'First load probes parent of all 5 uncached active children once');

  // Load 2: cached parent ownership -> ZERO extra parent probe RPCs!
  const res2 = await engine.handleFlowSnapshot({ sessionId: pawnLeadSid, workingDir: '/tmp/story-demo', forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res2.payload.workers.length, 5);
  assert.equal(parentProbeLog.length, 5, 'Subsequent loads must make ZERO extra parent-probe RPCs');
}

// 12. v3.8.0 Live Node Progress Feed (flow_node_feed): coalesced tool steps, noise stripping, live status & stable signature
{
  const workerSid = '66666666-aaaa-aaaa-aaaa-000000000001';
  const mockMsgsDesc = [
    { id: 'f6', role: 'assistant', createdAt: '2026-12-29T12:04:00Z', content: '已完成核心改动，验收报告已输出至 `docs/验收报告.md`。' },
    { id: 'f5', role: 'tool_use', createdAt: '2026-12-29T12:03:20Z', content: { name: 'run_command', input: { CommandLine: 'npm test' } } },
    { id: 'f4', role: 'tool_use', createdAt: '2026-12-29T12:02:40Z', content: { name: 'edit_file', input: { path: '/tmp/ws/src/ui/flowView.js' } } },
    { id: 'f3', role: 'tool_use', createdAt: '2026-12-29T12:02:10Z', content: { name: 'read_file', input: { path: '/tmp/ws/docs/验收报告.md' } } },
    { id: 'f2', role: 'assistant', createdAt: '2026-12-29T12:01:20Z', content: '收到，先核对文档并修改前端交互。' },
    { id: 'f1', role: 'user', createdAt: '2026-12-29T12:00:00Z', content: '[From Orca Lead]\n请帮我把双击弹窗与排序锁定做好。' + '详细要求补充'.repeat(55) + '\n---\n(Bridge note: your worker_id is wk-1)' },
  ];

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'get_chat_history' && args.session_ids?.[0] === workerSid) {
          return { structuredContent: { messages: mockMsgsDesc } };
        }
        if (tool === 'get_task_digest' && args.session_id === workerSid) {
          return { structuredContent: { phase: 'running', title: 'Worker · 前端主程 · fe', current_route: { model: 'gemini-4-neon' }, sessionUrl: `cindy://session/${workerSid}` } };
        }
        if (tool === 'list_sessions') {
          return { structuredContent: { sessions: [] } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: async () => ({ ok: true, json: async () => ({}) }) });
  await engine.handleFlowWorkerDetail({ sessionId: workerSid }); // pre-warm routing metadata as a real canvas does
  const r1 = await engine.handleFlowNodeFeed({ sessionId: workerSid, workingDir: '/tmp/ws', locale: 'zh-CN', limit: 20 });
  assert.equal(r1.ok, true);
  const feed = r1.payload;
  assert.equal(feed.role, '前端主程');
  assert.deepEqual(feed.modelDisplay, { brand: 'gemini', name: 'Gemini Neon' });
  assert.equal(feed.phase, 'running');
  assert.ok(feed.liveAction.length > 0, 'Running feed must expose liveAction');
  assert.equal(feed.items.length, 4, '3 consecutive tool_use messages must coalesce into 1 tools item (user + assistant + tools + assistant = 4)');

  assert.equal(feed.items[0].kind, 'user');
  assert.equal(feed.items[0].truncated, true, 'Long dispatch prompt must provide preview + truncated flag');
  assert.equal(feed.items[0].fullText.includes('Bridge note'), false, 'Bridge metadata must be stripped');
  assert.equal(feed.items[0].fullText.includes('[From Orca Lead]'), false, 'Orca header must be stripped');

  const toolGrp = feed.items[2];
  assert.equal(toolGrp.kind, 'tools');
  assert.equal(toolGrp.count, 3, '3 consecutive tools must merge into count=3');
  assert.equal(toolGrp.steps.length, 3);
  for (const st of toolGrp.steps) {
    assert.equal(hasCodeJargon(st.label), false);
    assert.equal(hasCodeJargon(st.detail), false);
  }
  assert.ok(feed.docPaths.includes('docs/验收报告.md'));
  assert.ok(feed.feedSignature.length > 6);

  // Calling again with identical data must produce identical feedSignature (zero DOM flicker!)
  const r2 = await engine.handleFlowNodeFeed({ sessionId: workerSid, workingDir: '/tmp/ws', locale: 'zh-CN', limit: 20 });
  assert.equal(r2.payload.feedSignature, feed.feedSignature);
}

// 13. v3.8.0 isNodeWrappedUp hardening: follow-up dispatch (lastDispatchAt > lastReportAt), unarchived clone session & 15-min grace buffer
{
  const leadSid = '77777777-aaaa-aaaa-aaaa-000000000001';
  const partnerFollowupSid = '77777777-bbbb-bbbb-bbbb-000000000001';
  const cloneUnarchivedSid = '77777777-bbbb-bbbb-bbbb-000000000002';
  const partnerRecentSid = '77777777-bbbb-bbbb-bbbb-000000000003';
  const partnerOldSid = '77777777-bbbb-bbbb-bbbb-000000000004';

  const fixedNow = Date.parse('2026-12-29T12:20:00Z');

  const historyMsgs = [
    // (a) Canonical companion delivered round 1 at 11:00, then got round 2 follow-up at 11:50 (no round 2 report yet!), even though user asked a question at 12:18
    {
      id: 'w1', role: 'tool_use', toolUseId: 'tw1', createdAt: '2026-12-29T10:55:00Z',
      content: { name: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args: { target_session_id: partnerFollowupSid, title: '美术伙伴', message: '第一轮查素材' } } },
    },
    { id: 'w2', role: 'tool_result', toolUseId: 'tw1', createdAt: '2026-12-29T10:55:02Z', content: JSON.stringify({ target_session_id: partnerFollowupSid, target_title: '美术伙伴', wake_kind: 'resumed' }) },
    {
      id: 'w3', role: 'user', createdAt: '2026-12-29T11:00:00Z',
      agentMeta: { origin: { kind: 'session', senderSessionId: partnerFollowupSid, senderSessionTitle: '美术伙伴', dispatchReceipt: { status: 'done' } } },
      content: '第一轮素材已交工。',
    },
    {
      id: 'w4', role: 'tool_use', toolUseId: 'tw2', createdAt: '2026-12-29T11:50:00Z',
      content: { name: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args: { target_session_id: partnerFollowupSid, title: '美术伙伴', message: '第二轮补充核对' } } },
    },
    { id: 'w5', role: 'tool_result', toolUseId: 'tw2', createdAt: '2026-12-29T11:50:02Z', content: JSON.stringify({ target_session_id: partnerFollowupSid, target_title: '美术伙伴', wake_kind: 'resumed' }) },

    // (b) Unarchived clone ticket re-dispatched as kind='session' (delivered at 11:10, still status='active' / NOT archived!)
    {
      id: 'w6', role: 'tool_use', toolUseId: 'tw3', createdAt: '2026-12-29T11:05:00Z',
      content: { name: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args: { target_session_id: cloneUnarchivedSid, title: '排版分身工单', message: '续派检查排版' } } },
    },
    { id: 'w7', role: 'tool_result', toolUseId: 'tw3', createdAt: '2026-12-29T11:05:02Z', content: JSON.stringify({ target_session_id: cloneUnarchivedSid, target_title: '排版分身工单', wake_kind: 'resumed' }) },
    {
      id: 'w8', role: 'user', createdAt: '2026-12-29T11:10:00Z',
      agentMeta: { origin: { kind: 'session', senderSessionId: cloneUnarchivedSid, senderSessionTitle: '排版分身工单', dispatchReceipt: { status: 'done' } } },
      content: '排版已检查完毕，等待归档。',
    },

    // (c) Canonical companion completed 8 min ago (12:12, within 15-min grace buffer even after 12:18 user check-in)
    {
      id: 'w9', role: 'tool_use', toolUseId: 'tw4', createdAt: '2026-12-29T12:10:00Z',
      content: { name: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args: { target_session_id: partnerRecentSid, title: '视觉伙伴', message: '核查片单' } } },
    },
    { id: 'w10', role: 'tool_result', toolUseId: 'tw4', createdAt: '2026-12-29T12:10:02Z', content: JSON.stringify({ target_session_id: partnerRecentSid, target_title: '视觉伙伴', wake_kind: 'resumed' }) },
    {
      id: 'w11', role: 'user', createdAt: '2026-12-29T12:12:00Z',
      agentMeta: { origin: { kind: 'session', senderSessionId: partnerRecentSid, senderSessionTitle: '视觉伙伴', dispatchReceipt: { status: 'done' } } },
      content: '片单核对已完成。',
    },

    // (d) Canonical companion completed 50 min ago (11:30, >15 min old AND before 12:18 user turn -> wraps up!)
    {
      id: 'w12', role: 'tool_use', toolUseId: 'tw5', createdAt: '2026-12-29T11:25:00Z',
      content: { name: 'mcp__cindy_helper__call_tool', input: { name: 'send_to_session', args: { target_session_id: partnerOldSid, title: '归档伙伴', message: '查旧笔记' } } },
    },
    { id: 'w13', role: 'tool_result', toolUseId: 'tw5', createdAt: '2026-12-29T11:25:02Z', content: JSON.stringify({ target_session_id: partnerOldSid, target_title: '归档伙伴', wake_kind: 'resumed' }) },
    {
      id: 'w14', role: 'user', createdAt: '2026-12-29T11:30:00Z',
      agentMeta: { origin: { kind: 'session', senderSessionId: partnerOldSid, senderSessionTitle: '归档伙伴', dispatchReceipt: { status: 'done' } } },
      content: '旧笔记已查完。',
    },

    // Latest real human check-in at 12:18
    { id: 'w15', role: 'user', createdAt: '2026-12-29T12:18:00Z', content: '大家都在干活吗？' },
  ];

  const mockSessions = [
    { id: leadSid, title: '总控主会话', status: 'active', source: 'bot', companion: { role: 'canonical' }, lastActivityAt: '2026-12-29T12:18:00Z' },
    { id: cloneUnarchivedSid, title: '排版分身工单', status: 'active', source: 'session', lastActivityAt: '2026-12-29T11:10:00Z' },
  ];

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') return { structuredContent: { sessions: mockSessions } };
        if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
          return { structuredContent: { messages: [...historyMsgs].reverse(), hasMore: false } };
        }
        if (tool === 'get_task_digest') {
          const s = mockSessions.find((x) => x.id === args.session_id);
          return { structuredContent: { phase: 'idle', status: s?.status || 'active', title: s?.title || '', companion: s?.companion } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: async () => ({ ok: true, json: async () => ({}) }), now: () => fixedNow });
  const res = await engine.handleFlowSnapshot({ sessionId: leadSid, workingDir: '/tmp/ws', forceRefresh: true, locale: 'zh-CN' });
  assert.equal(res.ok, true);
  const activeIds = res.payload.workers.map((w) => w.sessionId);
  const wrappedIds = res.payload.wrappedWorkers.map((w) => w.sessionId);

  assert.ok(activeIds.includes(partnerFollowupSid), 'Follow-up dispatched node (lastDispatchAt > lastReportAt) MUST stay on main canvas even after newer user message');
  assert.ok(activeIds.includes(cloneUnarchivedSid), 'Unarchived non-canonical session (re-dispatched ticket) MUST stay on main canvas');
  const cloneNode = res.payload.workers.find((w) => w.sessionId === cloneUnarchivedSid);
  assert.equal(cloneNode.needsWrapUp, true, 'Done & unarchived non-canonical session must show needsWrapUp (待收尾)');
  assert.ok(activeIds.includes(partnerRecentSid), 'Canonical companion finished 8 min ago must stay visible within 15-min grace buffer');
  assert.ok(wrappedIds.includes(partnerOldSid), 'Canonical companion finished 50 min ago before newer user turn must wrap up');
  assert.equal(activeIds.length, 3);
  assert.equal(wrappedIds.length, 1);
  assert.equal(res.payload.wrappedWorkers[0].roundCount, 1, 'Wrapped-up worker must preserve roundCount');
}

// 14. v3.9.0 Pure Event-Driven Feed Cache (0 idle RPCs) + Injected Multi-Round History Counting
{
  const leadSid = '88888888-aaaa-aaaa-aaaa-000000000001';
  const workerSid = '88888888-bbbb-bbbb-bbbb-000000000001';
  let curNow = Date.parse('2026-12-29T13:00:00Z');
  let historyCalls = 0;
  let digestCalls = 0;

  let workerFeedMsgs = [
    { id: 'm6', role: 'assistant', createdAt: '2026-12-29T12:59:50Z', content: '第 3 轮修改已完成，见 `docs/第3轮交付.md`。' },
    { id: 'm5', role: 'user', createdAt: '2026-12-29T12:59:10Z', content: '第 3 轮微调说明' },
    { id: 'm4', role: 'assistant', createdAt: '2026-12-29T12:55:00Z', content: '第 2 轮已交工。' },
    { id: 'm3', role: 'user', createdAt: '2026-12-29T12:50:00Z', content: '第 2 轮补充需求' },
    { id: 'm2', role: 'assistant', createdAt: '2026-12-29T12:45:00Z', content: '第 1 轮已交工。' },
    { id: 'm1', role: 'user', createdAt: '2026-12-29T12:40:00Z', agentMeta: { origin: { kind: 'orca', senderSessionId: leadSid } }, content: '第 1 轮初始派单' },
  ];

  const mockCindy = {
    host: {
      async call(server, tool, args) {
        if (tool === 'list_sessions') {
          return {
            structuredContent: {
              sessions: [
                { id: leadSid, title: '长会话主控', status: 'active', orcaRole: 'lead', userSendAt: '2026-12-29T12:59:55Z', lastActivityAt: '2026-12-29T12:59:55Z' },
                { id: workerSid, title: 'Worker · 方案A · plan-a', status: 'active', orcaRole: 'worker', model: 'gemini-4-neon', phase: 'idle', lastActivityAt: '2026-12-29T12:59:50Z' },
              ],
            },
          };
        }
        if (tool === 'get_chat_history') {
          if (args.session_ids?.[0] === leadSid) {
            return { structuredContent: { messages: [{ id: 'l1', role: 'user', createdAt: '2026-12-29T12:59:55Z', content: '继续聊聊' }], hasMore: true } };
          }
          if (args.session_ids?.[0] === workerSid) {
            if (args.order === 'asc' && args.limit === 1) {
              return { structuredContent: { messages: [workerFeedMsgs[workerFeedMsgs.length - 1]] } };
            }
            historyCalls += 1;
            return { structuredContent: { messages: workerFeedMsgs } };
          }
        }
        if (tool === 'get_task_digest') {
          digestCalls += 1;
          return { structuredContent: { phase: 'idle', title: 'Worker · 方案A · plan-a', current_route: { model: 'gemini-4-neon' } } };
        }
        return { structuredContent: {} };
      },
    },
  };

  const engine = createFlowEngine({ cindy: mockCindy, fetch: async () => ({ ok: true, json: async () => ({}) }), now: () => curNow });

  // 1) Snapshot warms sessionIndexMap & injects long-session resident worker, accurately counting 3 rounds from worker history!
  const snap = await engine.handleFlowSnapshot({ sessionId: leadSid, workingDir: '/tmp/ws', forceRefresh: true, locale: 'zh-CN' });
  const wNode = snap.payload.workers.find((w) => w.sessionId === workerSid);
  assert.ok(wNode, 'Injected resident worker must appear on canvas');
  assert.equal(wNode.roundCount, 3, 'Injected long-session resident worker must accurately count 3 rounds from its user history');

  // 2) First handleFlowNodeFeed: only 1 get_chat_history, ZERO get_task_digest (index already warm!)
  historyCalls = 0;
  digestCalls = 0;
  const f1 = await engine.handleFlowNodeFeed({ sessionId: workerSid, workingDir: '/tmp/ws', locale: 'zh-CN', limit: 16 });
  assert.equal(f1.ok, true);
  assert.equal(f1.payload.changed, true);
  assert.equal(f1.payload.roundCount, 3);
  assert.equal(historyCalls, 1, 'First modal open must issue exactly 1 get_chat_history RPC');
  assert.equal(digestCalls, 0, 'Modal open must NOT force get_task_digest when sessionIndex/cache is warm');

  // 3) Second poll with knownFeedRevision and NO new event -> { changed: false } and ZERO host RPCs!
  curNow += 1500;
  const f2 = await engine.handleFlowNodeFeed({
    sessionId: workerSid,
    workingDir: '/tmp/ws',
    locale: 'zh-CN',
    limit: 16,
    knownFeedRevision: f1.payload.feedRevision,
  });
  assert.equal(f2.ok, true);
  assert.equal(f2.payload.changed, false, 'Idle modal poll with unchanged feedRevision must return changed:false');
  assert.equal(historyCalls, 1, 'Idle modal poll must make ZERO get_chat_history RPCs');
  assert.equal(digestCalls, 0, 'Idle modal poll must make ZERO get_task_digest RPCs');

  // 4) Host pushes did-message-created -> feedRevision bumps -> next poll immediately refreshes!
  workerFeedMsgs = [
    { id: 'm7', role: 'assistant', createdAt: '2026-12-29T13:00:05Z', content: '补充了终版对照表。' },
    ...workerFeedMsgs,
  ];
  engine.handleHostEvent({ name: 'did-message-created', data: { sessionId: workerSid } });
  curNow += 1500;
  const f3 = await engine.handleFlowNodeFeed({
    sessionId: workerSid,
    workingDir: '/tmp/ws',
    locale: 'zh-CN',
    limit: 16,
    knownFeedRevision: f2.payload.feedRevision,
  });
  assert.equal(f3.ok, true);
  assert.equal(f3.payload.changed, true, 'Event-triggered modal poll must immediately return changed:true');
  assert.equal(historyCalls, 2, 'Event-triggered poll issues exactly 1 fresh get_chat_history RPC');
  assert.equal(digestCalls, 0, 'Event-triggered poll still makes 0 forced get_task_digest RPCs');
  assert.ok(f3.payload.feedRevision > f1.payload.feedRevision);
  assert.ok(f3.payload.items.some((it) => it.kind === 'assistant' && it.text.includes('终版对照表')));
}

// 15. Manifest Single-Entry Contract, Global Scope, flow_node_feed, Lock Order, Always-On Rounds & Smart Tab Routing
{
  const manifest = JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json', import.meta.url), 'utf8'));
  assert.equal(manifest.version, '3.18.3');
  assert.equal(manifest.name, '协同编辑台');
  assert.equal(manifest.mcpApps.host.views[0].title, '协同编辑台');
  assert.equal(manifest.mcpApps.host.contributions[0].title, '协同编辑台');
  assert.equal(manifest.panel, undefined);
  assert.equal(manifest.mcpApps.host.views.length, 1);
  assert.equal(manifest.mcpApps.host.views[0].scope, 'global', 'Studio view must use global scope so switching sessions never closes the sidebar');
  assert.ok(manifest.subscribe?.topics?.includes('session'), 'Plugin must subscribe to session topic for did-session-switched');
  assert.equal(manifest.mcpApps.host.contributions.length, 1);
  assert.equal(manifest.mcpApps.host.contributions[0].id, 'titlebar-editor');
  assert.equal(manifest.mcpApps.host.contributions[0].position, 'window.titlebar');
  assert.equal(manifest.mcpApps.host.contributions[0].icon, 'workflow');
  const flowSessionsTool = manifest.tools.find((t) => t.name === 'flow_sessions');
  assert.ok(flowSessionsTool?.parameters?.properties?.sessionId, 'flow_sessions schema must accept sessionId');
  const flowFeedTool = manifest.tools.find((t) => t.name === 'flow_node_feed');
  assert.ok(flowFeedTool, 'flow_node_feed tool must be declared in ghost.json');
  assert.ok(flowFeedTool.parameters?.properties?.knownFeedRevision, 'flow_node_feed schema must accept knownFeedRevision');
  assert.deepEqual(manifest.mcpApps.ui.tools.flow_node_feed?.visibility, ['app']);

  // Verify brand icon PNG exists and stays under Forge 180 KiB cross-device limit
  const iconStat = fs.statSync(new URL('../plugin/assets/icon.png', import.meta.url));
  assert.ok(iconStat.size > 20 * 1024 && iconStat.size < 180 * 1024, 'Brand icon must exist and stay under 180 KiB Forge limit');

  // Verify v3.9.0 UI wiring exists in built bundle
  const builtHtml = fs.readFileSync(new URL('../plugin/ui/studio.html', import.meta.url), 'utf8');
  assert.ok(Buffer.byteLength(builtHtml) < 380 * 1024);
  assert.ok(builtHtml.includes('id="doc-tab-count-badge"'), 'Built UI must include workspace doc count badge');
  assert.ok(builtHtml.includes('id="flow-lock-btn"'), 'Built UI must include topbar order lock button');
  assert.ok(builtHtml.includes('wf-feed-modal'), 'Built UI must include in-panel live progress modal');
  assert.ok(builtHtml.includes('wf-feed-retry-btn'), 'Built UI must include modal error retry recovery button');
  assert.ok(builtHtml.includes('wf-doc-link-btn'), 'Built UI must retain doc jump button in modal footer');
  assert.ok(builtHtml.includes('wf-running-bar'), 'Built UI must include 2px running top progress bar');
  assert.ok(builtHtml.includes('wf-elapsed-live'), 'Built UI must include live elapsed timer');
  assert.ok(builtHtml.includes('wf-upstream-bar'), 'Built UI must include upstream parent bar');
  assert.ok(builtHtml.includes('wf-kind-chip'), 'Built UI must include restrained source kind chips');
  assert.ok(builtHtml.includes('wf-current-chip'), 'Built UI must include current-session badge');
  assert.ok(builtHtml.includes('wf-wrapped-list'), 'Built UI must include compact wrapped-up drawer');
  assert.ok(builtHtml.includes('wf-model-chip'), 'Built UI must include minimalist model brand+name chip');
  assert.ok(builtHtml.includes('flow-hero-badge'), 'Built UI must include redesigned porcelain-jade hero empty state');
  assert.ok(builtHtml.includes('flow-quick-grid'), 'Built UI must include 3-card quick-launch template strip');
  assert.ok(builtHtml.includes('data-feed-session'), 'Built UI must wire double-click live progress modal');
  assert.ok(builtHtml.includes('flow-pop-empty'), 'Built UI must include clean empty state for task switcher');
  const flowViewSrc = fs.readFileSync(new URL('../src/ui/flowView.js', import.meta.url), 'utf8');
  // Verify renderMemberCard removes card-face wf-doc-link-btn and ALWAYS displays roundBadge
  const memberCardBlock = flowViewSrc.slice(flowViewSrc.indexOf('function renderMemberCard('), flowViewSrc.indexOf('function computeLeadViewProps('));
  assert.equal(memberCardBlock.includes('wf-doc-link-btn'), false, 'Card face must NOT render doc link button (must never block round badge)');
  assert.ok(memberCardBlock.includes('<span class="wf-meta-pill">${esc(roundText)}</span>') && memberCardBlock.includes('formatRoundLabel('), 'Card face must unconditionally display round badge (第 N 轮 / 至少 N 轮) across all states');
  const catchBlock = flowViewSrc.slice(flowViewSrc.indexOf('async function refreshFeedModal'), flowViewSrc.indexOf('function openFeedModal'));
  assert.match(catchBlock, /catch \(err\) \{[^}]*state\.feedLoading = false;[^}]*render\(\);/);
  assert.ok(flowViewSrc.includes('来自主会话：'), 'Flow view must use human-friendly upstream label');
  assert.ok(flowViewSrc.includes('已回到主会话全局 · 直达主会话'), 'Flow view must use human-friendly parent-view label');
  assert.ok(flowViewSrc.includes('协同中 · '), 'Flow view must display activeChildCount badge');
  assert.ok(flowViewSrc.includes('单击看详情，双击实时看对话'), 'Flow view must provide double-click live progress tooltip');
  assert.ok(flowViewSrc.includes('const POLL_BACKOFF_MS = [700, 1500, 3000, 6000, 10000];'), 'Flow view must use adaptive idle backoff starting at 700ms up to 10000ms');
  assert.ok(flowViewSrc.includes('}, 1500);'), 'Modal feed polling cadence must be 1500ms with pure-memory revision short-circuit');
  assert.ok(flowViewSrc.includes('if (force) {') && flowViewSrc.includes('setRefreshSpinning(true);'), 'Background silent refresh must NEVER spin the manual refresh button');
  assert.ok(flowViewSrc.includes('pendingRefresh') && flowViewSrc.includes('visibilitychange'), 'Flow view must queue pending refresh and refresh on focus/visibility');
  assert.ok(builtHtml.includes('"Escape"') || builtHtml.includes("'Escape'"), 'Built UI must include Esc key overlay close handler');
  assert.ok(builtHtml.includes('data-started-at'), 'Built UI must wire startedAt attribute for live elapsed timer');

  const mainSrc = fs.readFileSync(new URL('../plugin/main.js', import.meta.url), 'utf8');
  const listeners = [];
  const replies = [];
  vm.runInNewContext(mainSrc, {
    cindy: {
      onHostMessage(fn) { listeners.push(fn); },
      async send(m) { replies.push(m); return { ok: true }; },
      node: { async request() { return { ok: true, result: {} }; } },
      ui: { updateContribution: async () => ({ ok: true }) },
      ping: async () => ({ ok: true, nativeUiConsumers: [] }),
    },
    console, setTimeout, clearTimeout, Date, TextEncoder, Map, Set, Promise, JSON, Number, String, Boolean, Array, Object, RegExp, Math, Error,
  });

  for (const fn of listeners) {
    await fn({ type: 'tool-call', callId: 'c-no-path', tool: 'open_studio', args: { session_context: { session_id: 's1', workdir: '/tmp', workdir_is_local: true } } });
    await fn({ type: 'tool-call', callId: 'c-with-path', tool: 'open_studio', args: { path: 'report.docx', session_context: { session_id: 's1', workdir: '/tmp', workdir_is_local: true } } });
  }
  for (const fn of listeners) await fn({ type:'tool-call',callId:'readonly',tool:'studio_write',
    args:{session_context:{workdir_is_read_only:true},op:'saveText',payload:{path:'report.txt'}} });
  assert.equal(replies.find(r=>r.callId==='readonly')?.result?.isError,true);
  assert.equal(replies.find((r) => r.callId === 'c-no-path')?.result?.structuredContent?.initialTab, 'flow');
  assert.equal(replies.find((r) => r.callId === 'c-with-path')?.result?.structuredContent?.initialTab, 'doc');
}


// 16. Cold feed and running snapshots are silent beyond every local TTL.
{
  let now = 1_000_000;
  let fail = false;
  const calls = [];
  const sid = 'abcdef01-abcd-abcd-abcd-000000000001';
  const engine = createFlowEngine({ now: () => now, cindy: { host: { async call(_, tool) {
    calls.push(tool);
    if (fail) throw Error('disconnected');
    return { structuredContent: { messages: [], sessions: [], phase: 'running' } };
  } } } });
  const args = { sessionId: sid };
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: sid, state: { activity: { phase: 'running' } } } });
  const [a,b] = await Promise.all([engine.handleFlowNodeFeed(args),engine.handleFlowNodeFeed(args)]);
  assert.deepEqual(calls, ['get_chat_history']);
  assert.equal(a.payload.phase, 'running');
  assert.equal(a.payload.feedRevision, b.payload.feedRevision);
  const snap = await engine.handleFlowSnapshot(args);
  calls.length = 0;
  for (let i=0;i<5;i++) {
    now += 60000;
    assert.equal((await engine.handleFlowSnapshot({ ...args, knownRevision: snap.payload.revision })).payload.changed,false);
    assert.equal((await engine.handleFlowNodeFeed({ ...args, knownFeedRevision: a.payload.feedRevision })).payload.changed,false);
  }
  assert.deepEqual(calls, []);
  engine.handleHostEvent({ name: 'did-tool-execution', data: { sessionId: sid, eventType: 'tool_use', payload: {name:'read_file'} } });
  fail = true;
  assert.equal((await engine.handleFlowNodeFeed(args)).ok,false);
  fail = false;
  const fresh = await engine.handleFlowNodeFeed(args);
  assert.ok(fresh.payload.feedRevision > a.payload.feedRevision);
  assert.deepEqual(calls, ['get_chat_history','get_chat_history']);
  engine.handleHostEvent({ name: 'did-session-switched', dropped: 2, data: { sessionId: sid } });
  assert.ok((await engine.handleFlowNodeFeed(args)).payload.feedRevision > fresh.payload.feedRevision);
}

// 17. Real resident rounds even after a page of tools and after the sixth member.
{
  const root = 'aaaaaaaa-1234-5678-1234-000000000001';
  const workers = Array.from({ length: 8 }, (_,i) => ({
    id: 'bbbbbbbb-1234-5678-1234-00000000000' + i, parentSessionId: root,
    workingDir: '/other/' + i, orcaRole: i < 7 ? 'worker' : '', title: 'Member ' + i,
  }));
  const engine = createFlowEngine({ cindy: { host: { async call(_,tool,a) {
    if (tool === 'list_sessions') return { structuredContent: { sessions: [{id:root,orcaRole:'lead'}, ...workers] } };
    if (tool !== 'get_chat_history') return {structuredContent:{phase:'idle'}};
    if (a.session_ids[0] === root) return {structuredContent:{messages:[],hasMore:true}};
    if (a.roles.length > 1) return { structuredContent: { messages: Array.from({length:40},(_,i)=>({id:String(i),role:'tool_use',content:{name:'read_file'}})), hasMore:true } };
    const turn = id => ({id, role:'user',content:'[From Orca Lead] Continue'});
    return { structuredContent: a.cursor ? { messages:[turn('initial')] } : {
      messages:[turn('third'), {role:'user',content:'[From Orca Worker A] update'},turn('second')],
      hasMore:true,nextCursor:'older',
    } };
  } } } });
  const snap = (await engine.handleFlowSnapshot({sessionId:root})).payload;
  assert.equal(snap.workers.length,8);
  assert.ok(snap.workers.every(w => w.roundCount === 3));
  assert.equal((await engine.handleFlowNodeFeed({sessionId:workers[7].id})).payload.roundCount,3);
}

// 18. Host URL grammar, cross-device isolation, safe paths and read-only editor writes.
{
  assert.equal(buildSessionUrl('studio-2::task_3'),'cindy://session/task_3?device=studio-2');
  assert.equal(buildSessionUrl('abc','local','cindy://session/abc?device=local'),'cindy://session/abc');
  assert.equal(buildSessionUrl('abc',null,'cindy://session/abc?message=m-1'),'cindy://session/abc?message=m-1');
  assert.equal(buildSessionUrl('abc',null,'cindy://session/wrong'),'cindy://session/abc');
  assert.equal(buildSessionUrl('abc',null,'javascript:bad'),'cindy://session/abc');
  assert.equal(buildSessionUrl('a'.repeat(129)),'');
  assert.equal(buildSessionUrl('../abc'),'');
  assert.deepEqual(extractDocPathsFromText('"%2e%2e/secret.md"'),[]);
  const engine = createFlowEngine({cindy:{host:{async call(_,tool){
    return {structuredContent:tool === 'list_sessions' ? {groups:[{local:true,sessions:[{id:'abc',orcaRole:'lead',phase:'running'}]},
      {deviceId:'studio-2',local:false,sessions:[{id:'abc',orcaRole:'lead',phase:'running'}]}]} : {}};
  }}}});
  const roots = (await engine.handleFlowSessions({sessionId:'studio-2::abc'})).payload;
  assert.equal(roots.activeRootSessionId,'studio-2::abc');
  assert.deepEqual(roots.sessions.map(s=>s.sessionUrl).sort(),['cindy://session/abc','cindy://session/abc?device=studio-2']);
}
// 19. Editor and workflow share one write queue. A failed read must never empty the store.
{
  let kv = { existing: 1 }, fail = false, writes = 0;
  const engine = createFlowEngine({ fetch: async (_, init) => {
    if (init?.method === 'PUT') { writes++; kv = JSON.parse(init.body); }
    return { ok: !fail, json: async () => ({...kv}) };
  } });
  await Promise.all([engine.patchKv({studioSessionStates:{one:1}}),
    engine.handleFlowSavePresets({saveRole:{id:'review',role:'复核'}})]);
  assert.deepEqual(kv.studioSessionStates, {one:1});
  assert.equal(kv.studioFlowPersonalRoles[0].id, 'review');
  fail = true;
  assert.equal((await engine.handleFlowSavePresets({resetDefault:true})).ok,false);
  assert.equal(writes,2);
  assert.equal(kv.existing,1);
}
// 20. P1-11: Decoupled runtimeState / outcome / reviewStatus — live idle never overwrites failed; needs_fix/rejected excluded from done & needsWrapUp
{
  const leadSid = '11110000-1111-4111-8111-000000000001';
  const failTicketSid = '11110000-1111-4111-8111-000000000002';
  const needsFixSid = '11110000-1111-4111-8111-000000000003';
  const rejectedSid = '11110000-1111-4111-8111-000000000004';
  const liveErrSid = '11110000-1111-4111-8111-000000000005';
  let curNow = Date.parse('2026-12-30T03:00:00Z');

  let leadMsgs = [
    { id: 'p1', role: 'user', createdAt: '2026-12-30T02:50:00Z', content: '启动三路独立任务' },
    { id: 'p2', role: 'tool_use', toolUseId: 'tu-f1', createdAt: '2026-12-30T02:50:05Z', content: { name: 'send_to_session', input: { title: '打包部署工单', message: '构建并验证产物' } } },
    { id: 'p3', role: 'tool_result', toolUseId: 'tu-f1', createdAt: '2026-12-30T02:50:06Z', content: JSON.stringify({ target_session_id: failTicketSid, target_title: '打包部署工单', wake_kind: 'created' }) },
    { id: 'p4', role: 'user', createdAt: '2026-12-30T02:52:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: failTicketSid, senderSessionTitle: '打包部署工单' }, dispatchReceipt: { status: 'failed' } }, content: 'receipt_status: "failed"\n构建阶段依赖校验失败，请检查配置。' },

    { id: 'p5', role: 'tool_use', toolUseId: 'tu-nf', createdAt: '2026-12-30T02:50:10Z', content: { name: 'send_to_session', input: { title: '代码审查工单', message: '复核核心实现' } } },
    { id: 'p6', role: 'tool_result', toolUseId: 'tu-nf', createdAt: '2026-12-30T02:50:11Z', content: JSON.stringify({ target_session_id: needsFixSid, target_title: '代码审查工单', wake_kind: 'created' }) },
    { id: 'p7', role: 'user', createdAt: '2026-12-30T02:53:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: needsFixSid, senderSessionTitle: '代码审查工单' }, dispatchReceipt: { status: 'done' } }, content: '审查结论：需修复\n发现两处边界未处理，请返修后复验。' },

    { id: 'p8', role: 'tool_use', toolUseId: 'tu-rj', createdAt: '2026-12-30T02:50:15Z', content: { name: 'send_to_session', input: { title: '终审验收工单', message: '独立验收发布包' } } },
    { id: 'p9', role: 'tool_result', toolUseId: 'tu-rj', createdAt: '2026-12-30T02:50:16Z', content: JSON.stringify({ target_session_id: rejectedSid, target_title: '终审验收工单', wake_kind: 'created' }) },
    { id: 'p10', role: 'user', createdAt: '2026-12-30T02:54:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: rejectedSid, senderSessionTitle: '终审验收工单' }, dispatchReceipt: { status: 'done' } }, content: '验收结论：驳回\n核心回归用例未通过，不予放行。' },

    { id: 'p11', role: 'tool_use', toolUseId: 'tu-le', createdAt: '2026-12-30T02:50:20Z', content: { name: 'send_to_session', input: { title: '实时报错工单', message: '执行脚本' } } },
    { id: 'p12', role: 'tool_result', toolUseId: 'tu-le', createdAt: '2026-12-30T02:50:21Z', content: JSON.stringify({ target_session_id: liveErrSid, target_title: '实时报错工单', wake_kind: 'created' }) },
  ];

  const engine = createFlowEngine({
    now: () => curNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadSid, title: '发版总控', status: 'active' },
                  { id: failTicketSid, title: '打包部署工单', status: 'active', phase: 'idle' },
                  { id: needsFixSid, title: '代码审查工单', status: 'active', phase: 'done' },
                  { id: rejectedSid, title: '终审验收工单', status: 'active', phase: 'idle' },
                  { id: liveErrSid, title: '实时报错工单', status: 'active', phase: 'idle' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
            return { structuredContent: { messages: [...leadMsgs].reverse(), hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            if (args.session_id === needsFixSid) return { structuredContent: { phase: 'done', title: '代码审查工单' } };
            return { structuredContent: { phase: 'idle', title: '工单' } };
          }
          return { structuredContent: { messages: [] } };
        },
      },
    },
  });

  // Live idle event arrives AFTER failed report on failTicketSid -> MUST NOT overwrite error!
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: failTicketSid, state: { phase: 'idle' } } });
  // Live error followed by live idle on liveErrSid -> MUST retain sticky failed outcome!
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: liveErrSid, state: { phase: 'error' } } });
  curNow += 1000;
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: liveErrSid, state: { phase: 'idle' } } });

  const snap1 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const failNode = snap1.workers.find((w) => w.sessionId === failTicketSid);
  const nfNode = snap1.workers.find((w) => w.sessionId === needsFixSid);
  const rjNode = snap1.workers.find((w) => w.sessionId === rejectedSid);
  const liveErrNode = snap1.workers.find((w) => w.sessionId === liveErrSid);

  assert.equal(failNode.phase, 'error', 'Live idle must NEVER overwrite failed report');
  assert.equal(failNode.runtimeState, 'idle');
  assert.equal(failNode.outcome, 'failed');
  assert.equal(failNode.needsWrapUp, false, 'Failed ticket must NEVER show 待收尾');

  assert.equal(liveErrNode.phase, 'error', 'Live idle following live error must preserve error state');
  assert.equal(liveErrNode.runtimeState, 'idle');
  assert.equal(liveErrNode.outcome, 'failed');

  assert.equal(nfNode.phase, 'needs_fix', 'needs_fix report must show distinct needs_fix phase');
  assert.equal(nfNode.reviewStatus, 'needs_fix');
  assert.equal(nfNode.needsWrapUp, false, 'needs_fix ticket must NEVER show 待收尾');
  assert.equal(nfNode.shortStatus, '待返修');

  assert.equal(rjNode.phase, 'needs_fix');
  assert.equal(rjNode.reviewStatus, 'rejected');
  assert.equal(rjNode.needsWrapUp, false);
  assert.equal(rjNode.shortStatus, '验收未通过');

  assert.equal(snap1.stats.doneWorkers, 0, 'failed / needs_fix / rejected MUST NEVER be counted as 已交付');
  assert.equal(snap1.stats.needsFixWorkers, 2);
  assert.equal(snap1.stats.failedWorkers, 2);
  assert.ok(snap1.lead.shortStatus.includes('待返修') && !snap1.lead.shortStatus.includes('已交付'));

  // Starting a genuinely new round clears the sticky failure
  curNow += 2000;
  engine.handleHostEvent({ name: 'did-task-state-changed', data: { sessionId: liveErrSid, state: { phase: 'running' } } });
  const snap2 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const recoveredRunning = snap2.workers.find((w) => w.sessionId === liveErrSid);
  assert.equal(recoveredRunning.phase, 'running');
  assert.equal(recoveredRunning.runtimeState, 'running');
  assert.equal(recoveredRunning.outcome, null);

  curNow += 2000;
  leadMsgs = [
    ...leadMsgs,
    { id: 'p13', role: 'user', createdAt: '2026-12-30T03:00:05Z', agentMeta: { origin: { kind: 'session', senderSessionId: failTicketSid, senderSessionTitle: '打包部署工单' }, dispatchReceipt: { status: 'done' } }, content: '已修复配置并完成打包验收。' },
  ];
  engine.handleHostEvent({ name: 'did-message-created', data: { sessionId: leadSid } });
  const snap3 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const recoveredDone = snap3.workers.find((w) => w.sessionId === failTicketSid);
  assert.equal(recoveredDone.phase, 'done');
  assert.equal(recoveredDone.outcome, 'succeeded');
  assert.equal(snap3.stats.doneWorkers, 1);
}

// 21. P1-12: interrupt_worker does not inflate roundCount; stopped/interrupted/queued/running distinct; terminal states outrank no-receipt inference
{
  const leadSid = '22220000-1111-4111-8111-000000000001';
  const wIntSid = '22220000-1111-4111-8111-000000000002';
  const wStopSid = '22220000-1111-4111-8111-000000000003';
  const wQueueSid = '22220000-1111-4111-8111-000000000004';
  const wDoneTermSid = '22220000-1111-4111-8111-000000000005';

  const msgs = [
    {
      id: 'i1', role: 'tool_use', toolUseId: 'tu-cw', createdAt: '2026-12-30T04:00:00Z',
      content: {
        name: 'mcp_cindy_orca_create_workers',
        input: {
          workers: [
            { role: '中断测试成员', label: 'w-int', initial_task: '执行长任务' },
            { role: '停止测试成员', label: 'w-stop', initial_task: '执行分析' },
            { role: '排队测试成员', label: 'w-queue', initial_task: '待排队执行' },
            { role: '终态完成成员', label: 'w-done', initial_task: '首轮任务' },
          ],
        },
      },
    },
    {
      id: 'i2', role: 'tool_result', toolUseId: 'tu-cw', createdAt: '2026-12-30T04:00:01Z',
      content: {
        structuredContent: {
          workers: [
            { session_id: wIntSid, worker_id: 'wk-int', role: '中断测试成员', label: 'w-int' },
            { session_id: wStopSid, worker_id: 'wk-stop', role: '停止测试成员', label: 'w-stop' },
            { session_id: wQueueSid, worker_id: 'wk-queue', role: '排队测试成员', label: 'w-queue' },
            { session_id: wDoneTermSid, worker_id: 'wk-done', role: '终态完成成员', label: 'w-done' },
          ],
        },
      },
    },
    // interrupt_worker on wIntSid -> MUST NOT increment roundCount!
    {
      id: 'i3', role: 'tool_use', toolUseId: 'tu-int', createdAt: '2026-12-30T04:01:00Z',
      content: { name: 'mcp_cindy_orca_run_tool', input: { name: 'interrupt_worker', arguments: { worker_id: 'wk-int', reason: '需求变更，立即停止旧任务' } } },
    },
    { id: 'i4', role: 'tool_result', toolUseId: 'tu-int', createdAt: '2026-12-30T04:01:01Z', content: JSON.stringify({ ok: true, worker_id: 'wk-int', session_id: wIntSid }) },
    // wStopSid had round 1 report + round 2 dispatch (unacknowledged), then stopped!
    { id: 'i5', role: 'user', createdAt: '2026-12-30T04:01:10Z', agentMeta: { origin: { kind: 'orca', senderSessionId: wStopSid, senderLabel: '停止测试成员' } }, content: '第一轮完成。' },
    { id: 'i6', role: 'tool_use', toolUseId: 'tu-s2', createdAt: '2026-12-30T04:01:20Z', content: { name: 'send_to_worker', input: { target_session_id: wStopSid, message: '第二轮补充任务' } } },
    { id: 'i7', role: 'tool_result', toolUseId: 'tu-s2', createdAt: '2026-12-30T04:01:21Z', content: JSON.stringify({ ok: true, session_id: wStopSid }) },
    // wDoneTermSid had round 1 report + round 2 dispatch (no report in lead history), but digest explicitly says phase: 'done'!
    { id: 'i8', role: 'user', createdAt: '2026-12-30T04:01:15Z', agentMeta: { origin: { kind: 'orca', senderSessionId: wDoneTermSid, senderLabel: '终态完成成员' } }, content: '第一轮完成。' },
    { id: 'i9', role: 'tool_use', toolUseId: 'tu-d2', createdAt: '2026-12-30T04:01:25Z', content: { name: 'send_to_worker', input: { target_session_id: wDoneTermSid, message: '第二轮小改' } } },
    { id: 'i10', role: 'tool_result', toolUseId: 'tu-d2', createdAt: '2026-12-30T04:01:26Z', content: JSON.stringify({ ok: true, session_id: wDoneTermSid }) },
  ];

  const engine = createFlowEngine({
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadSid, title: '控制流测试主控', orcaRole: 'lead', status: 'active' },
                  { id: wIntSid, title: 'Worker · 中断测试成员', orcaRole: 'worker', status: 'active', phase: 'idle' },
                  { id: wStopSid, title: 'Worker · 停止测试成员', orcaRole: 'worker', status: 'active', phase: 'stopped' },
                  { id: wQueueSid, title: 'Worker · 排队测试成员', orcaRole: 'worker', status: 'active', phase: 'idle', queuedCount: 2 },
                  { id: wDoneTermSid, title: 'Worker · 终态完成成员', orcaRole: 'worker', status: 'active', phase: 'done' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
            return { structuredContent: { messages: [...msgs].reverse(), hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            if (args.session_id === wStopSid) return { structuredContent: { phase: 'stopped', title: 'Worker · 停止测试成员' } };
            if (args.session_id === wQueueSid) return { structuredContent: { phase: 'queued', queuedCount: 2, title: 'Worker · 排队测试成员' } };
            if (args.session_id === wDoneTermSid) return { structuredContent: { phase: 'done', title: 'Worker · 终态完成成员' } };
            return { structuredContent: { phase: 'idle', title: 'Worker' } };
          }
          return { structuredContent: { messages: [] } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const intNode = snap.workers.find((w) => w.sessionId === wIntSid);
  const stopNode = snap.workers.find((w) => w.sessionId === wStopSid);
  const queueNode = snap.workers.find((w) => w.sessionId === wQueueSid);
  const doneTermNode = snap.workers.find((w) => w.sessionId === wDoneTermSid);

  assert.equal(intNode.roundCount, 1, 'interrupt_worker MUST NOT increment roundCount');
  assert.equal(intNode.phase, 'interrupted');
  assert.equal(intNode.runtimeState, 'interrupted');
  assert.equal(intNode.outcome, 'interrupted');
  assert.equal(intNode.shortStatus, '已中断');

  assert.equal(stopNode.phase, 'stopped', 'stopped MUST NOT map to idle or be inferred back to running');
  assert.equal(stopNode.runtimeState, 'stopped');
  assert.equal(stopNode.shortStatus, '已停止');

  assert.equal(queueNode.phase, 'queued', 'queued worker must show queued distinct from running/idle');
  assert.equal(queueNode.runtimeState, 'queued');
  assert.equal(queueNode.shortStatus, '排队等待中');

  assert.equal(doneTermNode.phase, 'done', 'Explicit terminal done must outrank no-receipt active inference');
  assert.equal(snap.stats.runningWorkers, 0);
  assert.equal(snap.stats.interruptedWorkers, 2);
  assert.equal(snap.stats.queuedWorkers, 1);
}

// 22. P1-13: list_sessions failure marks degraded, preserves last valid canvas, and auto-retries with 2s->4s->8s->15s backoff until recovery
{
  const leadSid = '33330000-1111-4111-8111-000000000001';
  const w1Sid = '33330000-1111-4111-8111-000000000002';
  const w2Sid = '33330000-1111-4111-8111-000000000003';
  let curNow = 100_000;
  let failListSessions = false;
  let listCalls = 0;
  let includeW2 = false;

  const engine = createFlowEngine({
    now: () => curNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            listCalls += 1;
            if (failListSessions) throw new Error('index temporarily unavailable');
            const sessions = [
              { id: leadSid, title: '主控', orcaRole: 'lead', status: 'active' },
              { id: w1Sid, title: 'Worker · 原有成员', orcaRole: 'worker', parentSessionId: leadSid, status: 'active', phase: 'running' },
            ];
            if (includeW2) {
              sessions.push({ id: w2Sid, title: 'Worker · 恢复后新成员', orcaRole: 'worker', parentSessionId: leadSid, status: 'active', phase: 'running' });
            }
            return { structuredContent: { sessions } };
          }
          if (tool === 'get_chat_history') return { structuredContent: { messages: [], hasMore: false } };
          return { structuredContent: { phase: 'running' } };
        },
      },
    },
  });

  // Initial healthy load discovers w1 via session index
  const healthy = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true })).payload;
  assert.equal(healthy.degraded, false);
  assert.equal(healthy.indexRetryPending, false);
  assert.equal(healthy.workers.length, 1);
  assert.equal(healthy.workers[0].sessionId, w1Sid);
  assert.equal(listCalls, 1);

  // Expire index TTL (>12s), simulate list_sessions outage + an event trigger
  curNow += 15_000;
  failListSessions = true;
  engine.handleHostEvent({ name: 'did-session-updated', data: { sessionId: leadSid } });
  const deg1 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: healthy.revision })).payload;
  assert.equal(listCalls, 2);
  assert.equal(deg1.degraded, true, 'list_sessions failure must mark snapshot degraded');
  assert.equal(deg1.indexRetryPending, true);
  assert.equal(deg1.indexRetryAt, curNow + 2000, 'First failure backoff must be 2000ms');
  assert.equal(deg1.workers.length, 1, 'Degraded refresh must preserve last valid canvas workers (no blanking)');

  // Before 2s backoff expires, normal refresh MUST NOT hammer list_sessions
  curNow += 1000;
  const skipRetry = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: deg1.revision })).payload;
  assert.equal(skipRetry.changed, false);
  assert.equal(listCalls, 2);

  // At +2s -> normal refresh auto-retries (fail #2 -> 4s backoff)
  curNow += 1000;
  const deg2 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: deg1.revision })).payload;
  assert.equal(listCalls, 3);
  assert.equal(deg2.degraded, true);
  assert.equal(deg2.indexRetryAt, curNow + 4000, 'Second failure backoff must be 4000ms');

  // At +4s -> fail #3 -> 8s backoff
  curNow += 4000;
  const deg3 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: deg2.revision })).payload;
  assert.equal(listCalls, 4);
  assert.equal(deg3.indexRetryAt, curNow + 8000, 'Third failure backoff must be 8000ms');

  // At +8s -> fail #4 -> 15s backoff
  curNow += 8000;
  const deg4 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: deg3.revision })).payload;
  assert.equal(listCalls, 5);
  assert.equal(deg4.indexRetryAt, curNow + 15000, 'Fourth failure backoff must cap at 15000ms');

  // At +15s -> list_sessions recovers with w2! Normal refresh (forceRefresh=false) auto-recovers!
  curNow += 15000;
  failListSessions = false;
  includeW2 = true;
  const recovered = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: deg4.revision })).payload;
  assert.equal(listCalls, 6);
  assert.equal(recovered.changed, true);
  assert.equal(recovered.degraded, false, 'Recovery must automatically clear degraded flag');
  assert.equal(recovered.indexRetryPending, false);
  assert.equal(recovered.workers.length, 2, 'Recovery must immediately discover w2 without manual forceRefresh');
}

// 23. P1-14: Bounded concurrency queue (<=6) enriches ALL 10 team members including #7..#10 waiting/summary states
{
  const leadSid = '44440000-1111-4111-8111-000000000001';
  const workerIds = Array.from({ length: 10 }, (_, i) => `44440000-2222-4222-8222-${String(i + 1).padStart(12, '0')}`);
  let activeDigest = 0, maxDigestConc = 0;
  let activeHist = 0, maxHistConc = 0;
  const digestSeen = new Set();
  const histSeen = new Set();

  const engine = createFlowEngine({
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadSid, title: '十人协同大团', orcaRole: 'lead', status: 'active' },
                  ...workerIds.map((id, idx) => ({
                    id,
                    title: `Worker · 成员${idx + 1}`,
                    orcaRole: 'worker',
                    parentSessionId: leadSid,
                    status: 'active',
                  })),
                ],
              },
            };
          }
          if (tool === 'get_task_digest') {
            const sid = args.session_id;
            if (sid === leadSid) return { structuredContent: { phase: 'running', title: '十人协同大团' } };
            digestSeen.add(sid);
            activeDigest += 1;
            maxDigestConc = Math.max(maxDigestConc, activeDigest);
            await new Promise((r) => setTimeout(r, 8));
            activeDigest -= 1;
            const idx = workerIds.indexOf(sid);
            if (idx >= 6) {
              return { structuredContent: { phase: 'waiting-permission', title: `Worker · 成员${idx + 1}`, pendingQuestion: `第 ${idx + 1} 位成员等你确认方案` } };
            }
            return { structuredContent: { phase: 'running', title: `Worker · 成员${idx + 1}` } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === leadSid) return { structuredContent: { messages: [], hasMore: false } };
            histSeen.add(sid);
            activeHist += 1;
            maxHistConc = Math.max(maxHistConc, activeHist);
            await new Promise((r) => setTimeout(r, 8));
            activeHist -= 1;
            const idx = workerIds.indexOf(sid);
            return {
              structuredContent: {
                messages: [{ id: `a-${idx}`, role: 'assistant', createdAt: '2026-12-30T05:00:00Z', content: `成员 ${idx + 1} 已完成第 ${idx + 1} 路专项核验。` }],
                hasMore: false,
              },
            };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.workers.length, 10, 'All 10 team members must be present');
  assert.equal(digestSeen.size, 10, 'All 10 members (including #7-#10) must be enriched via get_task_digest');
  assert.equal(histSeen.size, 10, 'All 10 members (including #7-#10) must be enriched via get_chat_history');
  assert.ok(maxDigestConc <= 6, `Digest concurrency must stay <= 6, got ${maxDigestConc}`);
  assert.ok(maxHistConc <= 6, `History concurrency must stay <= 6, got ${maxHistConc}`);
  for (let i = 6; i < 10; i++) {
    const w = snap.workers.find((n) => n.sessionId === workerIds[i]);
    assert.equal(w.phase, 'waiting', `Member #${i + 1} must show waiting (待确认), not truncated`);
    assert.ok(w.pendingQuestion.includes(`第 ${i + 1} 位成员`), `Member #${i + 1} must carry pendingQuestion`);
    assert.ok(w.cardSummary.includes(`第 ${i + 1} 路专项核验`), `Member #${i + 1} must carry enriched summary`);
  }
  assert.equal(snap.stats.waitingWorkers, 4, 'All 4 waiting members (#7-#10) must be counted in stats.waitingWorkers');
}

// 24. P2-1: Archived node clears stale waiting / approval seal / pendingInteractions across snapshot, detail & feed
{
  const leadSid = '55550000-1111-4111-8111-000000000001';
  const archivedWaitSid = '55550000-1111-4111-8111-000000000002';
  const fixedNow = Date.parse('2026-12-30T06:01:00Z');

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      companions: {
        async watch() { return { subscriptionId: 'sub-p21' }; },
        async list() {
          return {
            companions: [{
              id: 'comp-lead',
              name: '总控伙伴',
              status: 'awaiting',
              activity: { phase: 'waiting' },
              interactions: [{ ref: 'stale-ref', kind: 'permission', title: '残留审批项' }],
            }],
          };
        },
      },
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadSid, title: '总控伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-lead' }, status: 'active' },
                  { id: archivedWaitSid, title: '残留等待归档工单', status: 'archived', archived: true, phase: 'waiting', lastActivityAt: '2026-12-30T06:00:30Z' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'u0', role: 'user', createdAt: '2026-12-30T06:00:00Z', content: '派单处理' },
                  { id: 't1', role: 'tool_use', toolUseId: 'tu-a', createdAt: '2026-12-30T06:00:05Z', content: { name: 'send_to_session', input: { title: '残留等待归档工单', message: '执行审批测试' } } },
                  { id: 'tr1', role: 'tool_result', toolUseId: 'tu-a', createdAt: '2026-12-30T06:00:06Z', content: JSON.stringify({ target_session_id: archivedWaitSid, target_title: '残留等待归档工单', wake_kind: 'created' }) },
                  { id: 'rep1', role: 'user', createdAt: '2026-12-30T06:00:20Z', agentMeta: { origin: { kind: 'session', senderSessionId: archivedWaitSid }, dispatchReceipt: { status: 'blocked' } }, content: 'receipt_status: "blocked"\n等待确认写入。' },
                ],
                hasMore: false,
              },
            };
          }
          if (tool === 'get_task_digest') {
            if (args.session_id === archivedWaitSid) {
              return { structuredContent: { status: 'archived', archived: true, phase: 'waiting-permission', pendingQuestion: '残留待确认问题', title: '残留等待归档工单' } };
            }
            return { structuredContent: { phase: 'idle', title: '总控伙伴' } };
          }
          return { structuredContent: { messages: [{ id: 'm1', role: 'assistant', createdAt: '2026-12-30T06:00:25Z', content: '已收口完成并归档。' }] } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const node = snap.workers.find((w) => w.sessionId === archivedWaitSid);
  assert.ok(node, 'Recently archived ticket within 3-min window stays briefly on canvas');
  assert.equal(node.archived, true);
  assert.equal(node.phase, 'done', 'Archived node MUST clear stale waiting phase to done');
  assert.equal(node.pendingQuestion, '', 'Archived node MUST clear stale pendingQuestion');
  assert.deepEqual(node.pendingInteractions, [], 'Archived node MUST clear stale pendingInteractions');
  assert.equal(snap.stats.waitingWorkers, 0, 'Archived node MUST NOT count toward waitingWorkers');
  assert.equal(snap.lead.waitingWorkerCount, 0);

  const detail = (await engine.handleFlowWorkerDetail({ sessionId: archivedWaitSid, locale: 'zh-CN' })).payload;
  assert.equal(detail.archived, true);
  assert.equal(detail.phase, 'done');
  assert.equal(detail.pendingQuestion, '');
  assert.deepEqual(detail.pendingInteractions, []);

  const feed = (await engine.handleFlowNodeFeed({ sessionId: archivedWaitSid, locale: 'zh-CN' })).payload;
  assert.equal(feed.archived, true);
  assert.equal(feed.phase, 'done');
  assert.equal(feed.pendingQuestion, '');
  assert.deepEqual(feed.pendingInteractions, []);
}

// 25. P2-2: Long session (>120 messages) roundCount never regresses and sets roundCountAtLeast=true when truncated
{
  const leadSid = '66660000-1111-4111-8111-000000000001';
  const makeHuman = (n) => ({ id: `h-${n}`, role: 'user', createdAt: new Date(Date.parse('2026-12-30T07:00:00Z') + n * 1000).toISOString(), content: `第 ${n} 轮用户需求` });
  const makeTool = (n) => ({ id: `t-${n}`, role: 'tool_use', toolUseId: `tu-${n}`, createdAt: new Date(Date.parse('2026-12-30T07:05:00Z') + n * 1000).toISOString(), content: { name: 'read_file', input: { path: `f${n}.md` } } });

  let pageResponse = {
    messages: Array.from({ length: 15 }, (_, i) => makeHuman(i + 1)).reverse(),
    hasMore: false,
  };

  const engine = createFlowEngine({
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions: [{ id: leadSid, title: '超长会话测试', status: 'active' }] } };
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) return { structuredContent: pageResponse };
          return { structuredContent: { phase: 'idle', title: '超长会话测试' } };
        },
      },
    },
  });

  // Page 1: complete history with 15 human rounds -> exact 15, roundCountAtLeast=false
  const r1 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true })).payload;
  assert.equal(r1.lead.roundCount, 15);
  assert.equal(r1.lead.roundCountAtLeast, false);

  // Page 2: 110 tool messages + 1 new human turn (#16) push h-1..h-6 off the 120-message tail -> only 10 human msgs in tail, hasMore=true
  pageResponse = {
    messages: [
      ...Array.from({ length: 110 }, (_, i) => makeTool(i + 1)),
      ...Array.from({ length: 10 }, (_, i) => makeHuman(i + 7)),
    ].reverse(),
    hasMore: true,
  };
  engine.handleHostEvent({ name: 'did-message-created', data: { sessionId: leadSid, role: 'user' } });
  const r2 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: r1.revision })).payload;
  assert.equal(r2.lead.roundCount, 16, 'Long session must accumulate new human round (15+1=16) and NEVER regress to 10');
  assert.equal(r2.lead.roundCountAtLeast, true, 'Truncated session (hasMore=true) must set roundCountAtLeast=true');

  // Page 3: forceRefresh with only 4 human messages left in tail -> STILL monotonically preserves 16 & roundCountAtLeast=true!
  pageResponse = {
    messages: [
      ...Array.from({ length: 116 }, (_, i) => makeTool(i + 200)),
      ...Array.from({ length: 4 }, (_, i) => makeHuman(i + 13)),
    ].reverse(),
    hasMore: true,
  };
  const r3 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true })).payload;
  assert.equal(r3.lead.roundCount, 16, 'forceRefresh on truncated tail must NEVER regress roundCount');
  assert.equal(r3.lead.roundCountAtLeast, true);
}

// 26. Optimization-1: Idle poll backoff (700 -> 1500 -> 3000 -> 6000 -> 10000), wake reset & in-flight dedupe
{
  const { createFlowViewController } = await import('../src/ui/flowView.js');
  const timers = [];
  let nextTimerId = 1;
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  const docListeners = new Map();
  const winListeners = new Map();
  const makeTarget = (map) => ({
    hidden: false,
    head: null,
    activeElement: null,
    getElementById: () => null,
    addEventListener(type, fn) {
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    },
    removeEventListener(type, fn) { map.get(type)?.delete(fn); },
    dispatch(type, ev = {}) { for (const fn of map.get(type) || []) fn(ev); },
  });
  const mockDoc = makeTarget(docListeners);
  const mockWin = makeTarget(winListeners);
  const stageStub = {
    hidden: false,
    clientWidth: 420,
    innerHTML: '',
    addEventListener() {},
    removeEventListener() {},
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };

  globalThis.document = mockDoc;
  globalThis.window = mockWin;
  globalThis.setTimeout = (fn, ms) => {
    const id = nextTimerId++;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  globalThis.clearTimeout = (id) => {
    const t = timers.find((x) => x.id === id);
    if (t) t.cleared = true;
  };

  try {
    let snapshotCalls = 0;
    let nextResp = { changed: true, revision: 1, sessionId: 's-poll', lead: null, workers: [], wrappedWorkers: [], stats: {} };
    let deferred = null;

    const ctrl = createFlowViewController({
      stageEl: stageStub,
      callTool: async (name) => {
        if (name === 'flow_snapshot') {
          snapshotCalls += 1;
          if (deferred) return deferred.promise;
          return nextResp;
        }
        return {};
      },
      openLink: async () => ({}),
      onOpenDoc: () => {},
      onToast: () => {},
      getLocale: () => 'zh-CN',
    });

    ctrl.setContext('s-poll', '/tmp/ws');
    ctrl.setActive(true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(snapshotCalls, 1);
    assert.equal(ctrl.getPollStateForTest().delayMs, 700, 'Initial active poll delay must be 700ms');

    // Consecutive changed:false polls step cleanly: 1500 -> 3000 -> 6000 -> 10000
    nextResp = { changed: false, revision: 1 };
    const expectedDelays = [1500, 3000, 6000, 10000, 10000];
    for (const exp of expectedDelays) {
      const pending = timers.filter((t) => !t.cleared);
      const latest = pending[pending.length - 1];
      assert.ok(latest, 'A poll timer must be scheduled');
      latest.cleared = true;
      latest.fn();
      await Promise.resolve();
      await Promise.resolve();
      assert.equal(ctrl.getPollStateForTest().delayMs, exp, `Expected idle backoff delay ${exp}ms`);
    }

    // Waking via tab visibilitychange resets immediately to 700ms and triggers refresh!
    const callsBeforeWake = snapshotCalls;
    mockDoc.dispatch('visibilitychange');
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(snapshotCalls, callsBeforeWake + 1, 'visibilitychange wake must immediately trigger flow_snapshot');
    assert.equal(ctrl.getPollStateForTest().delayMs, 700, 'Wake must reset poll delay back to 700ms');

    // In-flight dedupe: 3 concurrent non-force refreshes share 1 single flow_snapshot RPC!
    let resolveDeferred;
    deferred = { promise: new Promise((r) => { resolveDeferred = r; }) };
    const callsBeforeDedupe = snapshotCalls;
    const p1 = ctrl.refresh(false);
    const p2 = ctrl.refresh(false);
    const p3 = ctrl.refresh(false);
    assert.equal(snapshotCalls, callsBeforeDedupe + 1, 'Concurrent flow_snapshot calls MUST be deduped to 1 in-flight RPC');
    resolveDeferred({ changed: true, revision: 2, sessionId: 's-poll', lead: null, workers: [], wrappedWorkers: [], stats: {} });
    await Promise.all([p1, p2, p3]);
    assert.equal(ctrl.getPollStateForTest().delayMs, 700, 'Snapshot change must reset backoff to 700ms');

    ctrl.dispose();
  } finally {
    globalThis.setTimeout = origSetTimeout;
    globalThis.clearTimeout = origClearTimeout;
    globalThis.window = origWindow;
    globalThis.document = origDocument;
  }
}

// 27. Optimization-3: Incremental DOM update reuses node refs, preserves viewport scrollTop & focus, avoids redundant SVG wire repaints
{
  const { createFlowViewController } = await import('../src/ui/flowView.js');
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  class MiniElement {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.attributes = new Map();
      this.dataset = new Proxy({}, {
        get: (_, prop) => this.attributes.get(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`),
        set: (_, prop, val) => {
          this.attributes.set(`data-${String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, String(val));
          return true;
        },
      });
      this._textContent = '';
      this._innerHTML = '';
      this.scrollTop = 0;
      this.scrollLeft = 0;
      this.clientWidth = 420;
      this.offsetLeft = 0;
      this.offsetTop = 0;
      this.offsetWidth = 180;
      this.offsetHeight = 110;
      this.scrollWidth = 420;
      this.scrollHeight = 420;
      this.hidden = false;
      this.style = {
        _props: new Map(),
        transform: '',
        setProperty(k, v) { this._props.set(k, String(v)); },
        getPropertyValue(k) { return this._props.get(k) || ''; },
      };
      this.classList = {
        toggle: (cls, force) => {
          const set = new Set((this.className || '').split(/\s+/).filter(Boolean));
          if (force === undefined ? !set.has(cls) : force) set.add(cls);
          else set.delete(cls);
          this.className = [...set].join(' ');
        },
        add: (...cs) => cs.forEach((c) => this.classList.toggle(c, true)),
        remove: (...cs) => cs.forEach((c) => this.classList.toggle(c, false)),
      };
    }
    get className() { return this.attributes.get('class') || ''; }
    set className(v) { this.attributes.set('class', String(v || '')); }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] || null; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { return this.children[this.children.length - 1] || null; }
    get offsetParent() { return this.parentElement; }
    get textContent() { return this._textContent || this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this._textContent = String(v ?? ''); this.children = []; }
    get innerHTML() { return this._innerHTML; }
    set innerHTML(html) {
      this._innerHTML = String(html || '');
      this._textContent = '';
      this.children = [];
      parseInto(this, this._innerHTML);
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    addEventListener() {}
    removeEventListener() {}
    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, ref) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement.children.indexOf(this);
      if (i >= 0) this.parentElement.children.splice(i, 1);
      this.parentElement = null;
    }
    contains(node) {
      if (node === this) return true;
      return this.children.some((c) => c.contains(node));
    }
    focus() { mockDoc.activeElement = this; }
    matchesSimple(sel) {
      const m = sel.trim();
      const clsMatches = [...m.matchAll(/\.([a-zA-Z0-9_-]+)/g)].map((x) => x[1]);
      const attrMatches = [...m.matchAll(/\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g)];
      const tagMatch = m.match(/^([a-zA-Z][a-zA-Z0-9]*)/);
      if (tagMatch && this.tagName !== tagMatch[1].toUpperCase()) return false;
      const clsSet = new Set(this.className.split(/\s+/).filter(Boolean));
      for (const c of clsMatches) if (!clsSet.has(c)) return false;
      for (const [, k, v] of attrMatches) {
        if (!this.hasAttribute(k)) return false;
        if (v !== undefined && this.getAttribute(k) !== v) return false;
      }
      return clsMatches.length > 0 || attrMatches.length > 0 || Boolean(tagMatch);
    }
    querySelectorAll(selector) {
      const parts = selector.trim().split(/\s*>\s*/);
      if (parts[0] === ':scope') {
        let cur = [this];
        for (let i = 1; i < parts.length; i++) {
          const next = [];
          for (const el of cur) {
            for (const ch of el.children) {
              if (ch.matchesSimple(parts[i])) next.push(ch);
            }
          }
          cur = next;
        }
        return cur;
      }
      if (parts.length > 1) {
        const heads = this.querySelectorAll(parts[0]);
        let cur = heads;
        for (let i = 1; i < parts.length; i++) {
          const next = [];
          for (const el of cur) {
            for (const ch of el.children) {
              if (ch.matchesSimple(parts[i])) next.push(ch);
            }
          }
          cur = next;
        }
        return cur;
      }
      const out = [];
      const walk = (el) => {
        for (const ch of el.children) {
          if (ch.matchesSimple(selector)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  function parseInto(root, html) {
    const tokenRe = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>|([^<]+)/g;
    const stack = [root];
    const voidTags = new Set(['input', 'br', 'hr', 'img', 'path', 'circle', 'mpath']);
    let m;
    while ((m = tokenRe.exec(html)) !== null) {
      if (m[4] !== undefined) {
        const txt = m[4].replace(/\s+/g, ' ');
        if (txt.trim() && stack[stack.length - 1]) {
          stack[stack.length - 1]._textContent = (stack[stack.length - 1]._textContent || '') + m[4];
        }
        continue;
      }
      const closing = m[1] === '/';
      const tag = m[2].toLowerCase();
      const attrStr = m[3] || '';
      const selfClose = /\/\s*$/.test(attrStr) || voidTags.has(tag);
      if (closing) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i].tagName === tag.toUpperCase()) { stack.length = i; break; }
        }
        continue;
      }
      const el = new MiniElement(tag);
      const attrRe = /([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g;
      let am;
      while ((am = attrRe.exec(attrStr)) !== null) {
        if (am[1] === '/') continue;
        el.setAttribute(am[1], am[2] ?? '');
      }
      stack[stack.length - 1].appendChild(el);
      if (!selfClose) stack.push(el);
    }
  }

  const mockDoc = {
    hidden: false,
    head: null,
    activeElement: null,
    getElementById: () => null,
    createElement(tag) {
      const el = new MiniElement(tag);
      if (tag === 'template') {
        el.content = el;
      }
      return el;
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const mockWin = { addEventListener() {}, removeEventListener() {} };
  globalThis.document = mockDoc;
  globalThis.window = mockWin;

  try {
    const stageEl = new MiniElement('div');
    const ctrl = createFlowViewController({
      stageEl,
      callTool: async () => ({ changed: false }),
      openLink: async () => ({}),
      onOpenDoc: () => {},
      onToast: () => {},
      getLocale: () => 'zh-CN',
    });

    const snap1 = {
      sessionId: 'inc-lead',
      revision: 1,
      lead: { id: 'inc-lead', kind: 'lead', role: '主控', title: '增量测试', phase: 'running', roundCount: 2 },
      workers: [
        { id: 'w1', sessionId: 'w1', kind: 'worker', stage: 1, role: '成员一', phase: 'done', roundCount: 1, cardSummary: '首版摘要。', lastActivityAt: Date.now() - 5000 },
        { id: 'w2', sessionId: 'w2', kind: 'worker', stage: 1, role: '成员二', phase: 'needs_fix', reviewStatus: 'needs_fix', roundCount: 1, cardSummary: '需返修细节。', lastActivityAt: Date.now() - 4000 },
      ],
      wrappedWorkers: [],
      stats: { workerCount: 2, wrappedCount: 0, waitingWorkers: 0, needsFixWorkers: 1, doneWorkers: 1 },
    };

    ctrl.injectSnapshotForTest(snap1);
    const vp = stageEl.querySelector('.wf-viewport');
    const card1 = stageEl.querySelector('[data-node-id="w1"]');
    const card2 = stageEl.querySelector('[data-node-id="w2"]');
    assert.ok(vp && card1 && card2, 'Initial incremental canvas must mount viewport and cards');

    vp.scrollTop = 128;
    card2.focus();
    const paintsBefore = ctrl.getRenderStatsForTest().wirePaintCount;

    // Update w1 summary & roundCount with same geometry & wire tone -> reuse exact DOM refs, keep scrollTop & focus, skip SVG repaint!
    const snap2 = {
      ...snap1,
      revision: 2,
      workers: [
        { ...snap1.workers[0], roundCount: 2, cardSummary: '二版增量摘要。' },
        snap1.workers[1],
      ],
    };
    ctrl.injectSnapshotForTest(snap2);

    assert.equal(stageEl.querySelector('[data-node-id="w1"]'), card1, 'Card 1 DOM node reference must be reused in place');
    assert.equal(stageEl.querySelector('[data-node-id="w2"]'), card2, 'Card 2 DOM node reference must be reused in place');
    assert.equal(stageEl.querySelector('.wf-viewport').scrollTop, 128, 'Viewport scrollTop must be preserved');
    assert.equal(mockDoc.activeElement, card2, 'Keyboard focus must be preserved on untouched card');
    assert.equal(card1.querySelector('.wf-card-summary').textContent, '二版增量摘要。');
    assert.equal(card1.querySelector('.wf-meta-pill').textContent, '第 2 轮');
    assert.equal(ctrl.getRenderStatsForTest().wirePaintCount, paintsBefore, 'SVG wires must NOT repaint when geometry/topology/tone are unchanged');

    // Add a 3rd worker -> MUST repaint SVG wires while still reusing w1 & w2 DOM nodes!
    const snap3 = {
      ...snap2,
      revision: 3,
      workers: [
        ...snap2.workers,
        { id: 'w3', sessionId: 'w3', kind: 'worker', stage: 1, role: '成员三', phase: 'running', roundCount: 1, cardSummary: '新增并行成员。', lastActivityAt: Date.now() },
      ],
    };
    ctrl.injectSnapshotForTest(snap3);
    assert.equal(stageEl.querySelector('[data-node-id="w1"]'), card1, 'Adding worker must still reuse existing Card 1 DOM node');
    assert.ok(ctrl.getRenderStatsForTest().wirePaintCount > paintsBefore, 'Adding a worker MUST trigger SVG wire recalculation and repaint');

    ctrl.dispose();
  } finally {
    globalThis.window = origWindow;
    globalThis.document = origDocument;
  }
}

// 28. Item 25: 5-Level Deep Nesting (L0->L1->L2->L3->L4->L5) + Multi-Branch Parallelism, Coordinator Summary, Archived Pruning & Smart Expand/Collapse
{
  const l0 = 'aa000000-0000-4000-8000-000000000000';
  const l1a = 'aa000000-0000-4000-8000-000000000011';
  const l1b = 'aa000000-0000-4000-8000-000000000012';
  const l1cArch = 'aa000000-0000-4000-8000-000000000013';
  const l2a1 = 'aa000000-0000-4000-8000-000000000021';
  const l2a2 = 'aa000000-0000-4000-8000-000000000022';
  const l2b1 = 'aa000000-0000-4000-8000-000000000023';
  const l2b2 = 'aa000000-0000-4000-8000-000000000024';
  const l2cArchChild = 'aa000000-0000-4000-8000-000000000025';
  const l3a1a = 'aa000000-0000-4000-8000-000000000031';
  const l3a1b = 'aa000000-0000-4000-8000-000000000032';
  const l4a = 'aa000000-0000-4000-8000-000000000041';
  const l5a = 'aa000000-0000-4000-8000-000000000051';
  const l5b = 'aa000000-0000-4000-8000-000000000052';

  const fixedNow = Date.parse('2026-12-30T09:01:00Z');
  const archivedBranchRpcs = [];

  const sessions = [
    { id: l0, title: '五层协同总控', orcaRole: 'lead', status: 'active', lastActivityAt: '2026-12-30T09:00:55Z' },
    { id: l1a, title: 'L1研发统筹', parentSessionId: l0, status: 'active', phase: 'idle', lastActivityAt: '2026-12-30T09:00:50Z' },
    { id: l1b, title: 'L1已完工支线', parentSessionId: l0, status: 'active', phase: 'done', lastActivityAt: '2026-12-30T09:00:40Z' },
    { id: l1cArch, title: 'L1已归档支线', parentSessionId: l0, status: 'archived', archived: true, phase: 'done', lastActivityAt: '2026-12-30T09:00:30Z' },
    // L2 under L1-A (L2-A1 is a nested Orca Lead with parentSessionId = L1-A!)
    { id: l2a1, title: 'L2核心模块团队', orcaRole: 'lead', parentSessionId: l1a, status: 'active', phase: 'idle', lastActivityAt: '2026-12-30T09:00:50Z' },
    { id: l2a2, title: 'L2并行失败分支', parentSessionId: l1a, status: 'active', phase: 'error', lastActivityAt: '2026-12-30T09:00:45Z' },
    // L2 under L1-B (all done -> quiet subtree!)
    { id: l2b1, title: 'L2素材整理', parentSessionId: l1b, status: 'active', phase: 'done', lastActivityAt: '2026-12-30T09:00:35Z' },
    { id: l2b2, title: 'L2文案校审', parentSessionId: l1b, status: 'active', phase: 'done', lastActivityAt: '2026-12-30T09:00:36Z' },
    // L2 under archived L1-C -> MUST BE PRUNED (never queried!)
    { id: l2cArchChild, title: 'L2归档后代', parentSessionId: l1cArch, status: 'active', phase: 'running', lastActivityAt: '2026-12-30T09:00:10Z' },
    // L3 under L2-A1
    { id: l3a1a, title: 'Worker · L3引擎组 · eng', orcaRole: 'worker', parentSessionId: l2a1, status: 'active', phase: 'idle', lastActivityAt: '2026-12-30T09:00:50Z' },
    { id: l3a1b, title: 'Worker · L3样式组 · css', orcaRole: 'worker', parentSessionId: l2a1, status: 'active', phase: 'done', lastActivityAt: '2026-12-30T09:00:48Z' },
    // L4 under L3-A1a
    { id: l4a, title: 'L4深度联调统筹', parentSessionId: l3a1a, status: 'active', phase: 'idle', lastActivityAt: '2026-12-30T09:00:52Z' },
    // L5 under L4-A (2 parallel leaf branches: 1 running + 1 waiting!)
    { id: l5a, title: 'L5端到端压测', parentSessionId: l4a, status: 'active', phase: 'running', lastActivityAt: '2026-12-30T09:00:58Z' },
    { id: l5b, title: 'L5发布前审批', parentSessionId: l4a, status: 'active', phase: 'waiting-permission', lastActivityAt: '2026-12-30T09:00:57Z' },
  ];

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const sid = args.session_id;
            if (sid === l1cArch || sid === l2cArchChild) archivedBranchRpcs.push(`digest:${sid}`);
            const s = sessions.find((x) => x.id === sid);
            if (sid === l5b) return { structuredContent: { phase: 'waiting-permission', pendingQuestion: '请批准 L5 发布脚本执行', title: s.title } };
            return { structuredContent: { phase: s?.phase || 'idle', status: s?.status || 'active', title: s?.title || '' } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === l1cArch || sid === l2cArchChild) archivedBranchRpcs.push(`hist:${sid}`);
            if (sid === l0) {
              return {
                structuredContent: {
                  messages: [
                    { id: 'u0', role: 'user', createdAt: '2026-12-30T09:00:00Z', content: '启动五层并行协同' },
                    { id: 't1', role: 'tool_use', toolUseId: 'tu-arch', createdAt: '2026-12-30T09:00:05Z', content: { name: 'send_to_session', input: { title: 'L1已归档支线', message: '旧支线' } } },
                    { id: 'tr1', role: 'tool_result', toolUseId: 'tu-arch', createdAt: '2026-12-30T09:00:06Z', content: JSON.stringify({ target_session_id: l1cArch, target_title: 'L1已归档支线', wake_kind: 'created' }) },
                  ],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [{ id: `a-${sid}`, role: 'assistant', createdAt: '2026-12-30T09:00:50Z', content: `节点 ${sid.slice(-2)} 正在推进专项交付。` }], hasMore: false } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: l0, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.stats.maxDepth, 5, 'Must recursively discover all 5 levels without truncating at L2 or L3');
  assert.equal(snap.lead.depth, 0);
  assert.equal(snap.lead.maxDepth, 5);
  assert.equal(snap.stats.treeRunningNodes, 1, 'L5-A running must be aggregated to root');
  assert.equal(snap.stats.treeWaitingNodes, 1, 'L5-B waiting must be aggregated to root');
  assert.equal(snap.stats.treeFailedNodes, 1, 'L2-A2 error must be aggregated to root');
  assert.equal(snap.stats.treeTotalNodes, 12, 'All 12 active/recent nodes across L1..L5 must be accounted for');

  const n1a = snap.workers.find((w) => w.sessionId === l1a);
  const n1b = snap.workers.find((w) => w.sessionId === l1b);
  const n1c = snap.workers.find((w) => w.sessionId === l1cArch);
  assert.ok(n1a && n1b && n1c);
  assert.equal(n1a.depth, 1);
  assert.equal(n1a.isCoordinating, true, 'Intermediate coordinator L1-A waiting on active descendants must show coordinating state');
  assert.equal(n1a.needsWrapUp, false, 'Coordinating node must never show 待收尾');
  assert.ok(n1a.cardSummary.includes('统筹中'), `Expected coordinator summary on L1-A, got: ${n1a.cardSummary}`);

  const n2a1 = n1a.children.find((c) => c.sessionId === l2a1);
  const n2a2 = n1a.children.find((c) => c.sessionId === l2a2);
  assert.ok(n2a1 && n2a2, 'Both parallel L2 branches under L1-A (including nested Orca Lead) must be discovered');
  assert.equal(n2a1.depth, 2);
  assert.equal(n2a1.parentId, n1a.id);
  assert.equal(n2a1.isCoordinating, true);

  const n3a1a = n2a1.children.find((c) => c.sessionId === l3a1a);
  const n3a1b = n2a1.children.find((c) => c.sessionId === l3a1b);
  assert.ok(n3a1a && n3a1b && n3a1a.depth === 3 && n3a1b.depth === 3);

  const n4a = n3a1a.children.find((c) => c.sessionId === l4a);
  assert.ok(n4a && n4a.depth === 4 && n4a.parentId === n3a1a.id && n4a.isCoordinating === true);
  assert.equal(n4a.descendantCounts.running, 1);
  assert.equal(n4a.descendantCounts.waiting, 1);

  const n5a = n4a.children.find((c) => c.sessionId === l5a);
  const n5b = n4a.children.find((c) => c.sessionId === l5b);
  assert.ok(n5a && n5b && n5a.depth === 5 && n5b.depth === 5 && n5a.parentId === n4a.id);
  assert.equal(n5a.phase, 'running');
  assert.equal(n5b.phase, 'waiting');
  assert.ok(n5b.pendingQuestion.includes('L5 发布脚本'));

  // Archived branch L1-C must be pruned (ZERO deep-dive RPCs on L1-C or L2-C!)
  assert.equal(n1c.children.length, 0, 'Archived branch must NOT expand descendants');
  assert.deepEqual(archivedBranchRpcs, [], `Archived branch must incur 0 RPCs, got: ${archivedBranchRpcs.join(', ')}`);

  // Smart auto-expand vs quiet subtree collapse checks
  assert.equal(isSubtreeExpanded(n1a), true, 'Active 5-level subtree L1-A must auto-expand');
  assert.equal(isSubtreeExpanded(n2a1), true, 'L2-A1 with active descendants must auto-expand');
  assert.equal(isSubtreeExpanded(n3a1a), true, 'L3-A1a with active descendants must auto-expand');
  assert.equal(isSubtreeExpanded(n4a), true, 'L4-A with running/waiting L5 children must auto-expand');
  assert.equal(isSubtreeExpanded(n1b), false, 'Fully delivered quiet subtree L1-B must default to collapsed');
  const manualMap = new Map([[n1b.id, false], [n1a.id, true]]);
  assert.equal(isSubtreeExpanded(n1b, manualMap), true, 'User manual expand overrides quiet default collapse');
  assert.equal(isSubtreeExpanded(n1a, manualMap), false, 'User manual collapse overrides active auto-expand');

  // Verify recursive wire solver connects all visible parent->child links across all 5 depths
  const flatBoxes = {};
  let y = 0;
  for (const id of [snap.lead.id, n1a.id, n1b.id, n1c.id, n2a1.id, n2a2.id, n3a1a.id, n3a1b.id, n4a.id, n5a.id, n5b.id]) {
    flatBoxes[id] = { x: 100, y, w: 200, h: 100 };
    y += 140;
  }
  const treeWires = computeRecursiveTreeWires(snap.lead, snap.workers, flatBoxes);
  assert.ok(treeWires.some((w) => w.fromId === n4a.id && w.toId === n5a.id && w.tone === 'active'), 'Must generate active wire L4 -> L5-A');
  assert.ok(treeWires.some((w) => w.fromId === n4a.id && w.toId === n5b.id && w.tone === 'warn'), 'Must generate warning wire L4 -> L5-B');
  assert.equal(treeWires.some((w) => w.fromId === n1b.id), false, 'Collapsed quiet subtree L1-B must emit 0 child wires');

  // 29. Item 25: Deep L4/L5 real-time host events immediately bump root snapshot revision & propagate live state
  const revBeforeL5Event = snap.revision;
  engine.handleHostEvent({
    name: 'did-tool-execution',
    data: { sessionId: l5a, eventType: 'tool_use', payload: { name: 'run_command', input: { CommandLine: 'npm test' } } },
  });
  const snapAfterL5Tool = (await engine.handleFlowSnapshot({ sessionId: l0, knownRevision: revBeforeL5Event, locale: 'zh-CN' })).payload;
  assert.equal(snapAfterL5Tool.changed, true, 'L5 tool event MUST bump root snapshot revision and return changed:true');
  assert.ok(snapAfterL5Tool.revision > revBeforeL5Event);

  const revBeforeL5Wait = snapAfterL5Tool.revision;
  engine.handleHostEvent({
    name: 'did-task-state-changed',
    data: { sessionId: l5a, state: { phase: 'waiting-permission', pendingQuestion: 'L5压测需授权' } },
  });
  const snapAfterL5Wait = (await engine.handleFlowSnapshot({ sessionId: l0, knownRevision: revBeforeL5Wait, locale: 'zh-CN' })).payload;
  assert.equal(snapAfterL5Wait.changed, true, 'L5 state change MUST propagate to root snapshot immediately');
  assert.equal(snapAfterL5Wait.stats.treeWaitingNodes, 2, 'Both L5-A and L5-B waiting must now aggregate to root');
  const updatedN1a = snapAfterL5Wait.workers.find((w) => w.sessionId === l1a);
  const updatedN2a1 = updatedN1a.children.find((c) => c.sessionId === l2a1);
  const updatedN3a1a = updatedN2a1.children.find((c) => c.sessionId === l3a1a);
  const updatedN4a = updatedN3a1a.children.find((c) => c.sessionId === l4a);
  assert.equal(updatedN4a.descendantCounts.waiting, 2);
  assert.equal(updatedN4a.children.find((c) => c.sessionId === l5a).phase, 'waiting');
}

// 30. Item 25: Cycle protection (A -> B -> C -> A and self-reference S -> S) terminates safely without infinite recursion
{
  const rootSid = 'cc000000-0000-4000-8000-000000000000';
  const cycA = 'cc000000-0000-4000-8000-000000000001';
  const cycB = 'cc000000-0000-4000-8000-000000000002';
  const cycC = 'cc000000-0000-4000-8000-000000000003';
  const selfS = 'cc000000-0000-4000-8000-000000000004';

  const engine = createFlowEngine({
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: rootSid, title: '防环主控', orcaRole: 'lead', status: 'active' },
                  { id: cycA, title: '环节点A', parentSessionId: rootSid, status: 'active', phase: 'running' },
                  { id: cycB, title: '环节点B', parentSessionId: cycA, status: 'active', phase: 'running' },
                  { id: cycC, title: '环节点C', parentSessionId: cycB, status: 'active', phase: 'running' },
                  { id: selfS, title: '自引用节点S', parentSessionId: rootSid, status: 'active', phase: 'running' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === cycC) {
              // Cycle back to cycA AND rootSid!
              return {
                structuredContent: {
                  messages: [
                    { id: 'cy1', role: 'tool_use', toolUseId: 'tcy1', createdAt: '2026-12-30T10:00:00Z', content: { name: 'send_to_session', input: { target_session_id: cycA, message: '回环到A' } } },
                    { id: 'cy2', role: 'tool_result', toolUseId: 'tcy1', createdAt: '2026-12-30T10:00:01Z', content: JSON.stringify({ target_session_id: cycA }) },
                    { id: 'cy3', role: 'tool_use', toolUseId: 'tcy2', createdAt: '2026-12-30T10:00:02Z', content: { name: 'send_to_session', input: { target_session_id: rootSid, message: '回环到根' } } },
                    { id: 'cy4', role: 'tool_result', toolUseId: 'tcy2', createdAt: '2026-12-30T10:00:03Z', content: JSON.stringify({ target_session_id: rootSid }) },
                  ],
                  hasMore: false,
                },
              };
            }
            if (sid === selfS) {
              return {
                structuredContent: {
                  messages: [
                    { id: 'sf1', role: 'tool_use', toolUseId: 'tsf1', createdAt: '2026-12-30T10:00:00Z', content: { name: 'send_to_session', input: { target_session_id: selfS, message: '自调用' } } },
                    { id: 'sf2', role: 'tool_result', toolUseId: 'tsf1', createdAt: '2026-12-30T10:00:01Z', content: JSON.stringify({ target_session_id: selfS }) },
                  ],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          return { structuredContent: { phase: 'running' } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true })).payload;
  assert.equal(snap.stats.maxDepth, 3, 'Cycle A->B->C->A must stop cleanly at depth 3 without infinite loop');
  assert.equal(snap.stats.treeTotalNodes, 4, 'Each unique node (A, B, C, S) must appear at most once');
  const nodeA = snap.workers.find((w) => w.sessionId === cycA);
  const nodeB = nodeA.children.find((w) => w.sessionId === cycB);
  const nodeC = nodeB.children.find((w) => w.sessionId === cycC);
  const nodeS = snap.workers.find((w) => w.sessionId === selfS);
  assert.equal(nodeC.children.length, 0, 'Back-edge C->A and C->root must be blocked by visited guard');
  assert.equal(nodeS.children.length, 0, 'Self-reference S->S must be blocked by visited guard');
}

// 31. Item 25 Hard Rules: Coordinator with own phase=finished/done MUST NEVER show done/needsWrapUp or wrap up while ANY L3/L4 descendant is unfinished; strict priority (error > waiting > running > needs_fix); recovers done only when all descendants finish
{
  const rootSid = 'dd000000-0000-4000-8000-000000000000';
  const l1CoordSid = 'dd000000-0000-4000-8000-000000000001';
  const l2CoordSid = 'dd000000-0000-4000-8000-000000000002';
  const l3RunSid = 'dd000000-0000-4000-8000-000000000003';
  const l3WaitSid = 'dd000000-0000-4000-8000-000000000004';
  const l3ErrSid = 'dd000000-0000-4000-8000-000000000005';

  // Fixed now is 30 minutes after L1's own report AND after a newer real user turn ->
  // without Hard Rule 2, L1 would be wrapped up!
  const fixedNow = Date.parse('2026-12-30T11:30:00Z');
  let l3Phases = { [l3RunSid]: 'running', [l3WaitSid]: 'done', [l3ErrSid]: 'done' };
  let l3ReportsNeedsFix = false;

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: rootSid, title: '主对话总控', source: 'bot', companion: { role: 'canonical' }, status: 'active', lastActivityAt: '2026-12-30T11:25:00Z' },
                  // L1 coordinator itself finished its turn 30 min ago (phase: finished) and waits silently for L2/L3!
                  { id: l1CoordSid, title: '二级统筹工单', parentSessionId: rootSid, status: 'active', phase: 'finished', lastActivityAt: '2026-12-30T11:00:00Z' },
                  // L2 sub-coordinator also finished its own turn (phase: done)
                  { id: l2CoordSid, title: '三级中层团队', orcaRole: 'lead', parentSessionId: l1CoordSid, status: 'active', phase: 'done', lastActivityAt: '2026-12-30T11:01:00Z' },
                  { id: l3RunSid, title: 'Worker · 执行A', orcaRole: 'worker', parentSessionId: l2CoordSid, status: 'active', phase: l3Phases[l3RunSid], lastActivityAt: '2026-12-30T11:29:00Z' },
                  { id: l3WaitSid, title: 'Worker · 审批B', orcaRole: 'worker', parentSessionId: l2CoordSid, status: 'active', phase: l3Phases[l3WaitSid], lastActivityAt: '2026-12-30T11:29:00Z' },
                  { id: l3ErrSid, title: 'Worker · 核查C', orcaRole: 'worker', parentSessionId: l2CoordSid, status: 'active', phase: l3Phases[l3ErrSid], lastActivityAt: '2026-12-30T11:29:00Z' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === rootSid) {
              return {
                structuredContent: {
                  messages: [
                    // Newer user message 25 min AFTER L1's own report
                    { id: 'u-later', role: 'user', createdAt: '2026-12-30T11:25:00Z', content: '大家继续推进，我先看看进度' },
                    { id: 'l1-rep', role: 'user', createdAt: '2026-12-30T11:00:00Z', agentMeta: { origin: { kind: 'session', senderSessionId: l1CoordSid, senderSessionTitle: '二级统筹工单' }, dispatchReceipt: { status: 'done' } }, content: '已拆派下级团队推进，静默等待三级交工。' },
                    { id: 'l1-tr', role: 'tool_result', toolUseId: 'tu-l1', createdAt: '2026-12-30T10:55:01Z', content: JSON.stringify({ target_session_id: l1CoordSid, target_title: '二级统筹工单', wake_kind: 'created' }) },
                    { id: 'l1-tu', role: 'tool_use', toolUseId: 'tu-l1', createdAt: '2026-12-30T10:55:00Z', content: { name: 'send_to_session', input: { title: '二级统筹工单', message: '拆派三级团队并行落地' } } },
                  ],
                  hasMore: false,
                },
              };
            }
            if (sid === l2CoordSid && l3ReportsNeedsFix) {
              return {
                structuredContent: {
                  messages: [
                    { id: 'nf-rep', role: 'user', createdAt: '2026-12-30T11:29:30Z', agentMeta: { origin: { kind: 'orca', senderSessionId: l3ErrSid, senderLabel: '核查C' } }, content: '审查结论：需修复\n发现一处状态聚合边界漏判，需返修。' },
                  ],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            const sid = args.session_id;
            if (sid === rootSid) return { structuredContent: { phase: 'idle', title: '主对话总控' } };
            if (sid === l1CoordSid) return { structuredContent: { phase: 'finished', title: '二级统筹工单' } };
            if (sid === l2CoordSid) return { structuredContent: { phase: 'done', title: '三级中层团队' } };
            return { structuredContent: { phase: l3Phases[sid] || 'done', title: 'Worker' } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  // Case A: L1 (finished) -> L2 (done) -> L3 running => L1 & L2 MUST stay on canvas, show running + isCoordinating, NEVER done/needsWrapUp!
  const sRun = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(sRun.wrappedWorkers.some((w) => w.sessionId === l1CoordSid), false, 'Coordinator with active L3 descendant MUST NOT wrap up');
  const l1Run = sRun.workers.find((w) => w.sessionId === l1CoordSid);
  const l2Run = l1Run?.children?.find((c) => c.sessionId === l2CoordSid);
  assert.ok(l1Run && l2Run, 'Entire chain L1->L2->L3 must stay visible on main canvas');
  assert.equal(l1Run.ownPhase, 'done');
  assert.equal(l1Run.phase, 'running', 'Finished L1 coordinator with running L3 must elevate to running (never green done)');
  assert.equal(l1Run.isCoordinating, true);
  assert.equal(l1Run.needsWrapUp, false, 'Coordinator with active descendant must NEVER show 待收尾');
  assert.equal(l2Run.phase, 'running');
  assert.equal(l2Run.needsWrapUp, false);
  assert.equal(sRun.stats.doneWorkers, 0, 'Coordinating L1 must NOT count as 已交付');
  assert.equal(sRun.stats.needsWrapCount, 0);
  assert.ok(l1Run.cardSummary.includes('统筹中') && l1Run.cardSummary.includes('1 推进中'), `Got: ${l1Run.cardSummary}`);
  assert.equal(isSubtreeExpanded(l1Run), true);
  assert.equal(isSubtreeExpanded(l2Run), true);

  // Case B: Priority waiting > running (L3-Wait becomes waiting-permission while L3-Run is still running)
  l3Phases = { [l3RunSid]: 'running', [l3WaitSid]: 'waiting-permission', [l3ErrSid]: 'done' };
  const sWait = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const l1Wait = sWait.workers.find((w) => w.sessionId === l1CoordSid);
  const l2Wait = l1Wait.children.find((c) => c.sessionId === l2CoordSid);
  assert.equal(l2Wait.phase, 'waiting', 'waiting must outrank running on L2');
  assert.equal(l1Wait.phase, 'waiting', 'waiting must propagate up to L1');
  assert.equal(sWait.lead.phase, 'waiting', 'waiting must propagate up to Lead');
  assert.equal(l1Wait.needsWrapUp, false);

  // Case C: Priority error > waiting > running (L3-Err fails while L3-Wait is waiting & L3-Run is running)
  l3Phases = { [l3RunSid]: 'running', [l3WaitSid]: 'waiting-permission', [l3ErrSid]: 'error' };
  const sErr = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const l1Err = sErr.workers.find((w) => w.sessionId === l1CoordSid);
  const l2Err = l1Err.children.find((c) => c.sessionId === l2CoordSid);
  assert.equal(l2Err.phase, 'error', 'error must outrank waiting & running on L2');
  assert.equal(l1Err.phase, 'error', 'error must propagate up to L1');
  assert.equal(sErr.lead.phase, 'error', 'error must propagate up to Lead');
  assert.equal(l1Err.needsWrapUp, false);

  // Case D: Only needs_fix unfinished at L3 -> L1 & L2 show needs_fix, NOT done/needsWrapUp!
  l3Phases = { [l3RunSid]: 'done', [l3WaitSid]: 'done', [l3ErrSid]: 'idle' };
  l3ReportsNeedsFix = true;
  const sFix = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const l1Fix = sFix.workers.find((w) => w.sessionId === l1CoordSid);
  const l2Fix = l1Fix.children.find((c) => c.sessionId === l2CoordSid);
  assert.equal(l2Fix.phase, 'needs_fix', 'L3 needs_fix must elevate L2 to needs_fix');
  assert.equal(l1Fix.phase, 'needs_fix', 'L3 needs_fix must elevate L1 to needs_fix');
  assert.equal(l1Fix.needsWrapUp, false);
  assert.equal(sFix.stats.doneWorkers, 0);

  // Case E: Hard Rule 3 — Once ALL L3 descendants finish (done), L1 & L2 recover to done / normal wrap-up!
  l3Phases = { [l3RunSid]: 'done', [l3WaitSid]: 'done', [l3ErrSid]: 'done' };
  l3ReportsNeedsFix = false;
  const sDone = (await engine.handleFlowSnapshot({ sessionId: rootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const l1Done = sDone.workers.find((w) => w.sessionId === l1CoordSid);
  const l2Done = l1Done.children.find((c) => c.sessionId === l2CoordSid);
  assert.equal(l2Done.isCoordinating, false);
  assert.equal(l2Done.phase, 'done', 'L2 recovers to done once all L3 descendants finish');
  assert.equal(l1Done.isCoordinating, false);
  assert.equal(l1Done.phase, 'done', 'L1 recovers to done once all descendants finish');
  assert.equal(sDone.stats.doneWorkers, 1, 'L1 now cleanly counts as delivered');
}

// 32. Item 26: Pure view-layer manual card dismiss/hide, per-root-session persistence, anti-false-wake, manual restore & full auto-wake + ancestor chain unfold
{
  const backing = new Map();
  const fakeStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(k, String(v)); },
    removeItem: (k) => { backing.delete(k); },
  };
  const mkNode = (id, role, phase, depth, parentId, extra = {}) => ({
    id,
    sessionId: id,
    sessionUrl: `cindy://session/${id}`,
    kind: 'ticket',
    role,
    phase,
    ownPhase: phase,
    depth,
    parentId,
    roundCount: 1,
    lastActivityAt: 1000,
    cardSummary: `${role} 摘要`,
    pendingInteractions: [],
    children: [],
    hasChildren: false,
    descendantCounts: { running: 0, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, active: 0, total: 0 },
    ...extra,
  });

  const makeSnap = () => {
    const l3 = mkNode('dm-l3', 'L3深度执行', 'running', 3, 'dm-l2');
    const l2 = mkNode('dm-l2', 'L2模块统筹', 'running', 2, 'dm-l1a', {
      ownPhase: 'done',
      isCoordinating: true,
      children: [l3],
      hasChildren: true,
      descendantCounts: { running: 1, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, active: 1, total: 1 },
    });
    const l1a = mkNode('dm-l1a', 'L1分支甲', 'running', 1, 'dm-root', {
      ownPhase: 'done',
      isCoordinating: true,
      children: [l2],
      hasChildren: true,
      descendantCounts: { running: 1, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, active: 1, total: 2 },
    });
    const l1b = mkNode('dm-l1b', 'L1分支乙', 'done', 1, 'dm-root');
    return {
      sessionId: 'dm-root',
      lead: mkNode('dm-root', '主控', 'running', 0, null, { kind: 'lead' }),
      workers: [l1a, l1b],
      wrappedWorkers: [],
      stats: { workerCount: 2, wrappedCount: 0 },
    };
  };

  const store1 = createDismissStore({ storage: fakeStorage });
  const baseSnap = makeSnap();

  // Lead node must NEVER be dismissible
  assert.equal(store1.dismissNode('root-A', baseSnap.lead, 2000), null, 'Lead node must not be dismissible');

  // Dismiss L1-A subtree -> persisted under per-root key with full subtree watermark
  const rec = store1.dismissNode('root-A', baseSnap.workers[0], 2000);
  assert.ok(rec && rec.dismissedAt === 2000);
  assert.ok(rec.watermark.nodes['dm-l1a'] && rec.watermark.nodes['dm-l2'] && rec.watermark.nodes['dm-l3'], 'Watermark must cover node and all descendants');
  assert.ok(backing.has(`${DISMISS_STORAGE_PREFIX}root-A`), 'Must persist under per-root storage key');

  // Projection moves L1-A subtree to wrappedWorkers with manuallyDismissed=true; root-B is completely isolated
  const projA = store1.applyToSnapshot('root-A', baseSnap);
  assert.equal(projA.changed, false);
  assert.deepEqual(projA.wokenIds, []);
  assert.deepEqual(projA.snapshot.workers.map((w) => w.id), ['dm-l1b']);
  assert.equal(projA.snapshot.wrappedWorkers.length, 1);
  assert.equal(projA.snapshot.wrappedWorkers[0].id, 'dm-l1a');
  assert.equal(projA.snapshot.wrappedWorkers[0].manuallyDismissed, true);
  assert.equal(projA.snapshot.wrappedWorkers[0].descendantCount, 2);
  assert.equal(projA.snapshot.stats.wrappedCount, 1);

  const projB = store1.applyToSnapshot('root-B', baseSnap);
  assert.equal(projB.snapshot.workers.length, 2, 'Root session isolation: root-B must not be affected by root-A dismissal');

  // Anti-false-wake & persistence across brand-new store instance (simulates sidebar reopen)
  const store2 = createDismissStore({ storage: fakeStorage });
  const projReopen = store2.applyToSnapshot('root-A', makeSnap());
  assert.equal(projReopen.changed, false, 'Identical refresh after reopen must NOT false-wake');
  assert.deepEqual(projReopen.snapshot.workers.map((w) => w.id), ['dm-l1b']);

  // Anti-false-wake even when dismissed node was ALREADY waiting/error at dismissal moment
  const alreadyBadSnap = makeSnap();
  alreadyBadSnap.workers[1].phase = 'waiting';
  alreadyBadSnap.workers[1].pendingInteractions = [{ companionId: 'c1', ref: 'old-ref' }];
  store2.dismissNode('root-A', alreadyBadSnap.workers[1], 2500);
  const projAllDismissed = store2.applyToSnapshot('root-A', alreadyBadSnap);
  assert.equal(projAllDismissed.wokenIds.length, 0, 'Pre-existing waiting/pendingRef present at dismiss time must NOT false-wake');
  assert.equal(projAllDismissed.snapshot.workers.length, 0, 'All L1 dismissed leaves visible workers empty');
  assert.equal(projAllDismissed.snapshot.wrappedWorkers.length, 2, 'Both manually dismissed L1 entries stay accessible in wrappedWorkers');
  assert.equal(projAllDismissed.snapshot.stats.wrappedCount, 2);

  // Manual restore clears persistence and restores node immediately
  assert.equal(store2.restoreNode('root-A', 'dm-l1b'), true);
  const projRestoredB = store2.applyToSnapshot('root-A', alreadyBadSnap);
  assert.deepEqual(projRestoredB.snapshot.workers.map((w) => w.id), ['dm-l1b']);
  assert.equal(projRestoredB.snapshot.wrappedWorkers.length, 1);

  // Auto-Wake 1: Deep L3 new roundCount increase wakes L1-A
  {
    const s = makeSnap();
    s.workers[0].children[0].children[0].roundCount = 2;
    const r = applyDismissalsToSnapshot(s, store2.readMap('root-A'));
    assert.equal(r.changed, true);
    assert.ok(r.wokenIds.includes('dm-l1a'), 'Deep L3 roundCount increase must auto-wake dismissed L1-A');
    assert.equal(r.snapshot.workers.length, 2);
  }

  // Auto-Wake 2: Deep new child spawned under L2 wakes L1-A
  {
    const s = makeSnap();
    s.workers[0].children[0].children.push(mkNode('dm-l3-new', 'L3新增并发', 'running', 3, 'dm-l2'));
    const r = applyDismissalsToSnapshot(s, store2.readMap('root-A'));
    assert.equal(r.changed, true);
    assert.ok(r.wokenIds.includes('dm-l1a'), 'New child spawned in dismissed subtree must auto-wake');
  }

  // Auto-Wake 3: Deep L3 new waiting + unseen approval ref wakes BOTH dismissed L2 & L1-A AND unfolds collapsed ancestors!
  {
    const s = makeSnap();
    const collapsed = new Map([['dm-l1a', true], ['dm-l2', true]]);
    const nestedDismissed = {
      'dm-l1a': { id: 'dm-l1a', dismissedAt: 2000, watermark: captureSubtreeWatermark(baseSnap.workers[0]) },
      'dm-l2': { id: 'dm-l2', dismissedAt: 2000, watermark: captureSubtreeWatermark(baseSnap.workers[0].children[0]) },
    };
    const l3 = s.workers[0].children[0].children[0];
    l3.phase = 'waiting';
    l3.pendingInteractions = [{ companionId: 'comp-3', ref: 'ref-new-1', kind: 'permission' }];
    l3.lastActivityAt = 3000;
    const r = applyDismissalsToSnapshot(s, nestedDismissed, { manualCollapsedMap: collapsed });
    assert.equal(r.changed, true);
    assert.ok(r.wokenIds.includes('dm-l1a') && r.wokenIds.includes('dm-l2'), 'Auto-wake must clear dismissal across entire ancestor chain');
    assert.equal(r.nextDismissedMap['dm-l1a'], undefined);
    assert.equal(r.nextDismissedMap['dm-l2'], undefined);
    assert.equal(collapsed.get('dm-l1a'), false, 'Auto-wake must unfold collapsed L1 ancestor');
    assert.equal(collapsed.get('dm-l2'), false, 'Auto-wake must unfold collapsed L2 ancestor');
  }

  // Auto-Wake 4: Deep L3 new error/failed wakes L1-A
  {
    const s = makeSnap();
    const l3 = s.workers[0].children[0].children[0];
    l3.phase = 'error';
    l3.outcome = 'failed';
    const wakeCheck = shouldAutoWakeDismissed(store2.readMap('root-A')['dm-l1a'], s.workers[0]);
    assert.equal(wakeCheck.wake, true);
    assert.equal(wakeCheck.reason, 'new_error');
  }

  // Auto-Wake 5: Deep L2 new needs_fix wakes L1-A
  {
    const s = makeSnap();
    const l2 = s.workers[0].children[0];
    l2.phase = 'needs_fix';
    l2.reviewStatus = 'needs_fix';
    const wakeCheck = shouldAutoWakeDismissed(store2.readMap('root-A')['dm-l1a'], s.workers[0]);
    assert.equal(wakeCheck.wake, true);
    assert.equal(wakeCheck.reason, 'new_needs_fix');
  }

  // Auto-Wake 6: Dismissed completed node restarted into running/queued wakes immediately & persists removal
  {
    const sDone = makeSnap();
    store2.dismissNode('root-A', sDone.workers[1], 3000); // dm-l1b is 'done'
    const sRestarted = makeSnap();
    sRestarted.workers[1].phase = 'running';
    sRestarted.workers[1].lastActivityAt = 4000;
    const res = store2.applyToSnapshot('root-A', sRestarted);
    assert.equal(res.changed, true);
    assert.ok(res.wokenIds.includes('dm-l1b'), 'Completed node restarted to running must auto-wake');
    assert.equal(store2.readMap('root-A')['dm-l1b'], undefined, 'Auto-wake must persist cleared dismissal to storage');
  }
}

// 33. QA Defect 1: 6-level chain where leaf directly reports phase="needs_fix" (without text receipt) MUST NOT collapse to idle/done or hide rework chain
{
  const ids = Array.from({ length: 7 }, (_, i) => `ee000000-0000-4000-8000-00000000000${i}`);
  const fixedNow = Date.parse('2026-12-30T12:30:00Z');
  const sessions = [
    { id: ids[0], title: '六层返修总控', orcaRole: 'lead', status: 'active', lastActivityAt: '2026-12-30T12:25:00Z' },
    ...ids.slice(1, 6).map((id, idx) => ({
      id,
      title: `L${idx + 1}统筹`,
      parentSessionId: ids[idx],
      status: 'active',
      phase: 'done',
      lastActivityAt: '2026-12-30T11:50:00Z',
    })),
    {
      id: ids[6],
      title: 'L6直接返修叶子',
      parentSessionId: ids[5],
      status: 'active',
      phase: 'needs_fix',
      lastActivityAt: '2026-12-30T12:29:00Z',
    },
  ];
  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', status: 'active', title: s?.title || '' } };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: ids[0], forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.stats.maxDepth, 6, 'Must penetrate all 6 levels');
  assert.equal(snap.wrappedWorkers.length, 0, 'No ancestor in a needs_fix chain may wrap up');
  assert.equal(snap.stats.treeNeedsFixNodes, 1, 'Direct phase="needs_fix" leaf must count as treeNeedsFixNodes');
  assert.equal(snap.stats.doneWorkers, 0, 'Rework chain must NEVER count as delivered');
  assert.equal(snap.lead.phase, 'needs_fix', 'Lead must aggregate needs_fix from L6');

  let cur = snap.workers.find((w) => w.sessionId === ids[1]);
  for (let d = 1; d <= 5; d++) {
    assert.ok(cur, `Ancestor L${d} must remain visible on canvas`);
    assert.equal(cur.phase, 'needs_fix', `Ancestor L${d} must elevate to needs_fix (never green done)`);
    assert.equal(cur.needsWrapUp, false, `Ancestor L${d} must never show 待收尾`);
    assert.equal(cur.isCoordinating, true, `Ancestor L${d} must be coordinating`);
    assert.equal(isSubtreeExpanded(cur), true, `Ancestor L${d} must auto-expand all the way to L6`);
    cur = cur.children[0];
  }
  assert.ok(cur && cur.sessionId === ids[6], 'Leaf L6 must be present');
  assert.equal(cur.phase, 'needs_fix', 'Direct phase="needs_fix" leaf without text receipt must stay needs_fix, never idle');
  assert.equal(cur.reviewStatus, 'needs_fix');
}

// 34. QA Defect 2: 22-level deep acyclic tree MUST NOT truncate at depth 20; accurately aggregates L22 running up to L0
{
  const depthN = 22;
  const ids = Array.from({ length: depthN + 1 }, (_, i) => `ff000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const fixedNow = Date.parse('2026-12-30T13:00:00Z');
  const sessions = [
    { id: ids[0], title: '22层无环总控', orcaRole: 'lead', status: 'active', lastActivityAt: '2026-12-30T12:59:00Z' },
    ...ids.slice(1, depthN).map((id, idx) => ({
      id,
      title: `深度节点L${idx + 1}`,
      parentSessionId: ids[idx],
      status: 'active',
      phase: 'done',
      lastActivityAt: '2026-12-30T12:00:00Z',
    })),
    {
      id: ids[depthN],
      title: `深度节点L${depthN}`,
      parentSessionId: ids[depthN - 1],
      status: 'active',
      phase: 'running',
      lastActivityAt: '2026-12-30T12:59:50Z',
    },
  ];

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', status: 'active', title: s?.title || '' } };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: ids[0], forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.stats.maxDepth, 22, '22-level acyclic tree must NOT be truncated at depth 20');
  assert.equal(snap.stats.treeTotalNodes, 22);
  assert.equal(snap.stats.treeRunningNodes, 1, 'L22 running must be aggregated all the way to root');
  assert.equal(snap.lead.phase, 'running', 'Lead must show running, NOT done');
  assert.equal(snap.wrappedWorkers.length, 0);

  let cur = snap.workers[0];
  for (let d = 1; d < depthN; d++) {
    assert.ok(cur && cur.depth === d, `Expected depth ${d}`);
    assert.equal(cur.phase, 'running', `Ancestor L${d} must elevate to running`);
    assert.equal(cur.needsWrapUp, false);
    cur = cur.children[0];
  }
  assert.ok(cur && cur.depth === 22 && cur.phase === 'running', 'L22 leaf must be reachable and running');
}

// 35. QA Defects 3, 4 & 5: running->done->same-round running wake, heartbeat lastActivityAt no false-wake & deep L6 restore unfolding collapsed L3 ancestor
{
  const backing = new Map();
  const fakeStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => { backing.set(k, String(v)); },
    removeItem: (k) => { backing.delete(k); },
  };
  const build6Chain = (leafPhase = 'running', { leafAct = 1000, leafPending = [], leafOutcome = null, leafReview = null } = {}) => {
    const nodes = [];
    for (let d = 6; d >= 1; d--) {
      const child = nodes[0] || null;
      const isLeaf = d === 6;
      const phase = isLeaf ? leafPhase : (leafPhase === 'done' ? 'done' : leafPhase);
      nodes.unshift({
        id: `q6-l${d}`,
        sessionId: `q6-l${d}`,
        kind: 'ticket',
        role: `节点L${d}`,
        phase,
        ownPhase: isLeaf ? leafPhase : 'done',
        outcome: isLeaf ? leafOutcome : null,
        reviewStatus: isLeaf ? leafReview : null,
        depth: d,
        parentId: d === 1 ? 'q6-root' : `q6-l${d - 1}`,
        roundCount: 1,
        lastActivityAt: isLeaf ? leafAct : 1000,
        pendingInteractions: isLeaf ? leafPending : [],
        children: child ? [child] : [],
        hasChildren: Boolean(child),
        descendantCounts: child
          ? { running: leafPhase === 'running' ? 1 : 0, waiting: leafPhase === 'waiting' ? 1 : 0, queued: 0, failed: leafPhase === 'error' ? 1 : 0, needsFix: leafPhase === 'needs_fix' ? 1 : 0, interrupted: 0, stopped: 0, done: leafPhase === 'done' ? (6 - d) : 0, active: (leafPhase === 'running' || leafPhase === 'waiting') ? 1 : 0, total: 6 - d }
          : { running: 0, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, active: 0, total: 0 },
      });
    }
    return {
      sessionId: 'q6-root',
      lead: { id: 'q6-root', sessionId: 'q6-root', kind: 'lead', role: '主控', phase: leafPhase, depth: 0, parentId: null },
      workers: [nodes[0]],
      wrappedWorkers: [],
      stats: { workerCount: 1, wrappedCount: 0 },
    };
  };

  // Defect 3: Dismiss L1 while running -> observe done -> restart to SAME-ROUND running => MUST wake!
  const storeA = createDismissStore({ storage: fakeStorage });
  const sRun1 = build6Chain('running');
  storeA.dismissNode('q6-root', sRun1.workers[0], 2000);

  const sDone = build6Chain('done');
  const rDone = storeA.applyToSnapshot('q6-root', sDone);
  assert.deepEqual(rDone.wokenIds, [], 'Transitioning running->done while dismissed must NOT wake');
  assert.equal(rDone.watermarkUpdated, true, 'Transitioning to done must evolve persisted watermark');
  assert.equal(rDone.snapshot.workers.length, 0);

  // Simulate sidebar reopen with fresh store sharing storage, then same-round running returns!
  const storeB = createDismissStore({ storage: fakeStorage });
  const sRunAgain = build6Chain('running', { leafAct: 5000 });
  const rRestart = storeB.applyToSnapshot('q6-root', sRunAgain);
  assert.equal(rRestart.changed, true, 'running -> done -> same-round running MUST auto-wake');
  assert.ok(rRestart.wokenIds.includes('q6-l1'));
  assert.equal(rRestart.snapshot.workers.length, 1, 'L1..L6 must pop back visible on canvas');
  assert.equal(storeB.readMap('q6-root')['q6-l1'], undefined, 'Persisted dismissal must be cleared on wake');

  // Defect 4: Same-state waiting / error / needs_fix with ONLY heartbeat lastActivityAt > dismissedAt MUST NOT false-wake!
  for (const [ph, extra] of [
    ['waiting', { leafPending: [{ companionId: 'c1', ref: 'same-ref' }] }],
    ['error', { leafOutcome: 'failed' }],
    ['needs_fix', { leafReview: 'needs_fix' }],
  ]) {
    const sInit = build6Chain(ph, { ...extra, leafAct: 1000 });
    storeB.dismissNode('q6-hb', sInit.workers[0], 2000);
    const sHeartbeat = build6Chain(ph, { ...extra, leafAct: 99999 });
    const rHb = storeB.applyToSnapshot('q6-hb', sHeartbeat);
    assert.deepEqual(rHb.wokenIds, [], `Same-state ${ph} with bumped lastActivityAt alone MUST NOT false-wake`);
    assert.equal(rHb.snapshot.workers.length, 0, `Same-state ${ph} must stay hidden after heartbeat update`);
    storeB.restoreNode('q6-hb', 'q6-l1');
  }

  // Defect 5: Dismiss deep L6, manually collapse ancestor L3, then restore L6 -> MUST unfold L3..L1 so L6 is visible!
  const s6 = build6Chain('running');
  let l6Node = s6.workers[0];
  const chainNodes = [l6Node];
  while (l6Node.children.length > 0) {
    l6Node = l6Node.children[0];
    chainNodes.push(l6Node);
  }
  storeB.dismissNode('q6-restore', l6Node, 3000);
  const manualCollapsed = new Map([['q6-l3', true], ['q6-l2', true]]);
  assert.equal(isSubtreeExpanded(chainNodes[2], manualCollapsed), false, 'L3 starts manually collapsed');
  assert.equal(storeB.restoreNode('q6-restore', 'q6-l6', { snapshot: s6, manualCollapsedMap: manualCollapsed }), true);
  assert.equal(storeB.readMap('q6-restore')['q6-l6'], undefined);
  for (let i = 0; i < 5; i++) {
    assert.equal(isSubtreeExpanded(chainNodes[i], manualCollapsed), true, `Restoring L6 must expand ancestor L${i + 1}`);
  }
}

// 36. P1 Real-Hardware Bug: >120-message L1 root (send_to_session rolled out of recent 120 window) + cold start + L2 ticket upgraded to orcaRole="lead" (no userSendAt, no parentSessionId) with running L3 Orca team MUST NOT vanish!
{
  const l1RootSid = 'ab000000-0000-4000-8000-000000000001';
  const l2LeadSid = 'ab000000-0000-4000-8000-000000000002';
  const l3Worker1Sid = 'ab000000-0000-4000-8000-000000000003';
  const l3Worker2Sid = 'ab000000-0000-4000-8000-000000000004';
  const humanRootOrcaSid = 'ab000000-0000-4000-8000-000000000009';
  const fixedNow = Date.parse('2026-12-30T14:30:00Z');

  // L1 main conversation already has 185 messages; the latest 120 desc messages contain ZERO trace of the old send_to_session to l2LeadSid!
  const recent120L1 = Array.from({ length: 120 }, (_, i) => ({
    id: `m-recent-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    createdAt: new Date(Date.parse('2026-12-30T14:00:00Z') + i * 10000).toISOString(),
    content: `主会话第 ${i + 66} 条日常沟通`,
  })).reverse();

  const sessions = [
    { id: l1RootSid, title: '主对话总控', source: 'bot', companion: { role: 'canonical', id: 'comp-main' }, status: 'active', userSendAt: '2026-12-30T14:20:00Z', lastActivityAt: '2026-12-30T14:25:00Z' },
    // L2 independent ticket: dispatched from L1 earlier, NO userSendAt, NO parentSessionId in list_sessions, upgraded to orcaRole: 'lead', own turn finished >20 min ago!
    { id: l2LeadSid, title: '二级发版统筹工单', orcaRole: 'lead', status: 'active', phase: 'done', lastActivityAt: '2026-12-30T14:02:00Z' },
    // L3 Orca workers under L2: NO parentSessionId in list_sessions (only openingMessage points to L2!)
    { id: l3Worker1Sid, title: 'Worker · 路1构建 · build', orcaRole: 'worker', status: 'active', phase: 'running', lastActivityAt: '2026-12-30T14:29:50Z' },
    { id: l3Worker2Sid, title: 'Worker · 路2验收 · qa', orcaRole: 'worker', status: 'active', phase: 'waiting-permission', lastActivityAt: '2026-12-30T14:29:40Z' },
    // Genuine human-initiated top-level Orca Lead (has userSendAt, no upstream) -> MUST remain a top-level root and NOT attach under L1!
    { id: humanRootOrcaSid, phase:'running', title: '独立真人发起团队', orcaRole: 'lead', status: 'active', userSendAt: '2026-12-30T14:10:00Z', lastActivityAt: '2026-12-30T14:15:00Z' },
  ];

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const sid = args.session_id;
            if (sid === l1RootSid) return { structuredContent: { phase: 'idle', title: '主对话总控' } };
            if (sid === l2LeadSid) return { structuredContent: { phase: 'done', orcaRole: 'lead', title: '二级发版统筹工单' } };
            if (sid === l3Worker1Sid) return { structuredContent: { phase: 'running', orcaRole: 'worker', title: 'Worker · 路1构建 · build' } };
            if (sid === l3Worker2Sid) return { structuredContent: { phase: 'waiting-permission', orcaRole: 'worker', pendingQuestion: '请确认发布构建参数', title: 'Worker · 路2验收 · qa' } };
            return { structuredContent: { phase: 'idle', title: '独立真人发起团队' } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === l1RootSid) return { structuredContent: { messages: recent120L1, hasMore: true } };
            if (sid === l2LeadSid && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{
                    id: 'l2-open',
                    role: 'user',
                    createdAt: '2026-12-30T13:40:00Z',
                    agentMeta: { origin: { kind: 'session', senderSessionId: l1RootSid, senderSessionTitle: '主对话总控' } },
                    content: '请作为二级统筹拆派三级 Orca 团队完成构建与验收。',
                  }],
                  hasMore: true,
                },
              };
            }
            if ((sid === l3Worker1Sid || sid === l3Worker2Sid) && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{
                    id: `open-${sid}`,
                    role: 'user',
                    createdAt: '2026-12-30T14:00:00Z',
                    agentMeta: { origin: { kind: 'orca', senderSessionId: l2LeadSid, senderLabel: '二级发版统筹工单' } },
                    content: '[From Orca Lead] 请并行推进各自任务。',
                  }],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  // Cold-start first frame on L1 (>120 messages, zero warm cache) MUST immediately show L2 + complete L3 Orca team!
  const snap = (await engine.handleFlowSnapshot({ sessionId: l1RootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.stats.maxDepth, 2, 'Must discover L2 coordinator + L3 Orca team on cold start');
  assert.equal(snap.workers.length, 1, 'Only L2 coordinator should attach under L1 (never humanRootOrcaSid)');
  const l2Node = snap.workers[0];
  assert.equal(l2Node.sessionId, l2LeadSid);
  assert.equal(l2Node.isCoordinating, true, 'L2 coordinator with active L3 team must stay coordinating, never hidden/wrapped');
  assert.equal(l2Node.needsWrapUp, false);
  assert.equal(l2Node.phase, 'waiting', 'L2 must elevate to waiting (priority waiting > running) from L3 team');
  assert.equal(l2Node.children.length, 2, 'Both L3 Orca workers must be attached under L2');
  assert.ok(l2Node.children.some((c) => c.sessionId === l3Worker1Sid && c.phase === 'running'));
  assert.ok(l2Node.children.some((c) => c.sessionId === l3Worker2Sid && c.phase === 'waiting'));
  assert.equal(snap.lead.phase, 'waiting');
  assert.equal(snap.wrappedWorkers.length, 0);

  // Also verify flow_sessions treats L2 as a secondary child of L1 (NOT a duplicate top-level root), while keeping humanRootOrcaSid as a top-level root!
  const sessRes = (await engine.handleFlowSessions({ limit: 40, sessionId: l1RootSid })).payload;
  const rootIds = sessRes.sessions.map((s) => s.id);
  assert.ok(rootIds.includes(l1RootSid), 'L1 canonical root must appear in flow_sessions');
  assert.ok(rootIds.includes(humanRootOrcaSid), 'Human-initiated top-level Orca Lead must remain a top-level root');
  assert.equal(rootIds.includes(l2LeadSid), false, 'Dispatched L2 orcaRole=lead coordinator MUST NOT be duplicated as an orphan top-level root');
  const l1SessEntry = sessRes.sessions.find((s) => s.id === l1RootSid);
  assert.ok(l1SessEntry.activeChildCount >= 1, 'L1 root entry must count L2 coordinator in activeChildCount');
}

// 37. User chime-in (hasUserSend) on dispatched Level-2 orcaRole="lead" coordinator MUST NOT unlink it from main companion canvas (>120 msgs, cold start), while genuine human top-level Orca Lead stays top-level root
{
  const compRootSid = 'bc000000-0000-4000-8000-000000000001';
  const l2ChimedSid = 'bc000000-0000-4000-8000-000000000002';
  const l3MemberSid = 'bc000000-0000-4000-8000-000000000003';
  const humanLeadSid = 'bc000000-0000-4000-8000-000000000009';
  const fixedNow = Date.parse('2026-12-30T15:00:00Z');

  const recent120Comp = Array.from({ length: 120 }, (_, i) => ({
    id: `cm-${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    createdAt: new Date(Date.parse('2026-12-30T14:20:00Z') + i * 10000).toISOString(),
    content: `主伙伴近期消息 ${i + 1}`,
  })).reverse();

  const sessions = [
    { id: compRootSid, title: '主伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-chief' }, status: 'active', userSendAt: '2026-12-30T14:55:00Z', lastActivityAt: '2026-12-30T14:56:00Z' },
    // Dispatched L2 coordinator that upgraded to orcaRole='lead' AND user later typed inside it (userSendAt is non-empty!)
    { id: l2ChimedSid, title: '二级协同（用户插话过）', orcaRole: 'lead', status: 'active', phase: 'done', userSendAt: '2026-12-30T14:40:00Z', lastActivityAt: '2026-12-30T14:45:00Z' },
    { id: l3MemberSid, title: 'Worker · 核查员 · check', orcaRole: 'worker', status: 'active', phase: 'running', lastActivityAt: '2026-12-30T14:59:00Z' },
    // Genuine human-initiated top-level Orca Lead (userSendAt non-empty, plain human opening message)
    { id: humanLeadSid, phase:'running', title: '真人直开顶级团队', orcaRole: 'lead', status: 'active', userSendAt: '2026-12-30T14:30:00Z', lastActivityAt: '2026-12-30T14:50:00Z' },
  ];

  const engine = createFlowEngine({
    now: () => fixedNow,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', orcaRole: s?.orcaRole || '', title: s?.title || '' } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === compRootSid) return { structuredContent: { messages: recent120Comp, hasMore: true, nextCursor: 'comp-older-2' } };
            if (sid === l2ChimedSid && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{
                    id: 'l2-first',
                    role: 'user',
                    createdAt: '2026-12-30T13:00:00Z',
                    agentMeta: { origin: { kind: 'session', senderSessionId: compRootSid, senderSessionTitle: '主伙伴' } },
                    content: '请开三级协同推进交付。',
                  }],
                  hasMore: true,
                },
              };
            }
            if (sid === l3MemberSid && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{
                    id: 'l3-first',
                    role: 'user',
                    createdAt: '2026-12-30T13:05:00Z',
                    agentMeta: { origin: { kind: 'orca', senderSessionId: l2ChimedSid, senderLabel: '二级协同（用户插话过）' } },
                    content: '[From Orca Lead] 推进核查。',
                  }],
                  hasMore: false,
                },
              };
            }
            if (sid === humanLeadSid && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{ id: 'h-first', role: 'user', createdAt: '2026-12-30T14:30:00Z', content: '直接拉起一个独立研发团队。' }],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: compRootSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.workers.length, 1, 'Chimed-in L2 orcaRole=lead must attach to main companion (and humanLeadSid must NOT)');
  assert.equal(snap.workers[0].sessionId, l2ChimedSid);
  assert.equal(snap.workers[0].isNestedOrcaLead, true);
  assert.equal(snap.workers[0].children.length, 1);
  assert.equal(snap.workers[0].children[0].sessionId, l3MemberSid);
  assert.equal(snap.workers[0].phase, 'running');

  const sessRes = (await engine.handleFlowSessions({ limit: 40, sessionId: compRootSid })).payload;
  const rootIds = sessRes.sessions.map((s) => s.id);
  assert.ok(rootIds.includes(compRootSid));
  assert.ok(rootIds.includes(humanLeadSid), 'Genuine human-initiated Orca Lead must stay a top-level root');
  assert.equal(rootIds.includes(l2ChimedSid), false, 'Chimed-in dispatched L2 coordinator must NOT become a duplicate orphan top-level root');
}

// 38. Inbox-mode 24h idle auto-wrap vs permanent display for open nested Orca Lead & Orca workers, plus active/attention protection
{
  const compSid = 'cd000000-0000-4000-8000-000000000001';
  const nestedLead48h = 'cd000000-0000-4000-8000-000000000002';
  const orcaWorker48h = 'cd000000-0000-4000-8000-000000000003';
  const oldTicket25h = 'cd000000-0000-4000-8000-000000000004';
  const freshTicket12h = 'cd000000-0000-4000-8000-000000000005';
  const waitTicket30h = 'cd000000-0000-4000-8000-000000000006';
  const errTicket30h = 'cd000000-0000-4000-8000-000000000007';
  const fixTicket30h = 'cd000000-0000-4000-8000-000000000008';

  const nowMs = Date.parse('2026-12-30T16:00:00Z');
  const isoAgo = (hours) => new Date(nowMs - hours * 3600 * 1000).toISOString();

  const sessions = [
    { id: compSid, title: '主伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-inbox' }, status: 'active', lastActivityAt: isoAgo(0.5) },
    { id: nestedLead48h, title: '常显二级协同48h', orcaRole: 'lead', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(48) },
    { id: orcaWorker48h, title: 'Worker · 常显队员48h · w', orcaRole: 'worker', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(48) },
    { id: oldTicket25h, title: '普通已完成旧单25h', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(25) },
    { id: freshTicket12h, title: '普通已完成近单12h', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(12) },
    { id: waitTicket30h, title: '待确认旧单30h', parentSessionId: compSid, status: 'active', phase: 'waiting-permission', lastActivityAt: isoAgo(30) },
    { id: errTicket30h, title: '报错旧单30h', parentSessionId: compSid, status: 'active', phase: 'error', lastActivityAt: isoAgo(30) },
    { id: fixTicket30h, title: '待返修旧单30h', parentSessionId: compSid, status: 'active', phase: 'needs_fix', lastActivityAt: isoAgo(30) },
  ];

  const engine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', orcaRole: s?.orcaRole || '', status: 'active', title: s?.title || '' } };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: compSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const onCanvasIds = new Set(snap.workers.map((w) => w.sessionId));
  const wrappedIds = new Set(snap.wrappedWorkers.map((w) => w.sessionId));

  assert.equal(onCanvasIds.has(nestedLead48h), true, 'Open nested orcaRole=lead MUST stay permanently on canvas even after 48h idle');
  assert.equal(onCanvasIds.has(orcaWorker48h), true, 'Open Orca worker MUST stay permanently on canvas even after 48h idle');
  assert.equal(onCanvasIds.has(freshTicket12h), true, 'Ordinary completed ticket <24h (12h) stays on canvas');
  assert.equal(onCanvasIds.has(waitTicket30h), true, 'Waiting ticket >24h MUST NOT auto-wrap');
  assert.equal(onCanvasIds.has(errTicket30h), true, 'Errored ticket >24h MUST NOT auto-wrap');
  assert.equal(onCanvasIds.has(fixTicket30h), true, 'needs_fix ticket >24h MUST NOT auto-wrap');
  assert.equal(onCanvasIds.has(oldTicket25h), false, 'Ordinary non-collab completed ticket silent >24h (25h) MUST auto-wrap in inbox mode');
  assert.equal(wrappedIds.has(oldTicket25h), true, '25h silent ordinary ticket must move into wrappedWorkers');
}

// 39. Non-companion standalone long task auto-paginates full history (<=2000 msgs / 16 pages), while companion root strictly stays 1-page (120 msgs)
{
  const standaloneSid = 'de000000-0000-4000-8000-000000000001';
  const earlyTicketSid = 'de000000-0000-4000-8000-000000000002';
  const compBigSid = 'de000000-0000-4000-8000-000000000010';
  const compChildLeadSid = 'de000000-0000-4000-8000-000000000011';
  const nowMs = Date.parse('2026-12-30T17:00:00Z');

  // Build 3 pages (360 messages total) for standaloneSid: 6 human messages per page = 18 total human turns;
  // page 3 contains the early send_to_session dispatch to earlyTicketSid!
  const mkPage = (pageIdx, extraMsgs = []) => {
    const baseMs = Date.parse('2026-12-30T16:00:00Z') + (3 - pageIdx) * 1000000;
    const msgs = [];
    for (let i = 0; i < 6; i++) {
      msgs.push({ id: `p${pageIdx}-h-${i}`, role: 'user', createdAt: new Date(baseMs + i * 2000).toISOString(), content: `第 ${pageIdx} 页真人指令 ${i + 1}` });
    }
    for (let i = 0; i < 114 - extraMsgs.length; i++) {
      msgs.push({ id: `p${pageIdx}-t-${i}`, role: 'tool_use', toolUseId: `tu-${pageIdx}-${i}`, createdAt: new Date(baseMs + 20000 + i * 100).toISOString(), content: { name: 'read_file', input: { path: `f${i}.md` } } });
    }
    msgs.push(...extraMsgs);
    return msgs.reverse();
  };

  const page1 = mkPage(1);
  const page2 = mkPage(2);
  const page3 = mkPage(3, [
    { id: 'early-tu', role: 'tool_use', toolUseId: 'tu-early', createdAt: '2026-12-30T16:00:05Z', content: { name: 'send_to_session', input: { title: '早期历史派单', message: '执行早期任务' } } },
    { id: 'early-tr', role: 'tool_result', toolUseId: 'tu-early', createdAt: '2026-12-30T16:00:06Z', content: JSON.stringify({ target_session_id: earlyTicketSid, target_title: '早期历史派单', wake_kind: 'created' }) },
  ]);

  let standalonePagesCalled = 0;
  let compPagesCalled = 0;

  const sessions = [
    { id: standaloneSid, title: '普通长独立任务', status: 'active', userSendAt: '2026-12-30T16:50:00Z', lastActivityAt: '2026-12-30T16:55:00Z' },
    { id: earlyTicketSid, title: '早期历史派单', status: 'active', phase: 'running', lastActivityAt: '2026-12-30T16:58:00Z' },
    { id: compBigSid, title: '2.5万条主伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-25k' }, status: 'active', userSendAt: '2026-12-30T16:55:00Z', lastActivityAt: '2026-12-30T16:56:00Z' },
    { id: compChildLeadSid, title: '伙伴二级协同', orcaRole: 'lead', status: 'active', phase: 'running', userSendAt: '2026-12-30T16:40:00Z', lastActivityAt: '2026-12-30T16:57:00Z' },
  ];

  const engine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions } };
          if (tool === 'get_task_digest') {
            const s = sessions.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', orcaRole: s?.orcaRole || '', title: s?.title || '' } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === standaloneSid) {
              standalonePagesCalled += 1;
              if (!args.cursor) return { structuredContent: { messages: page1, hasMore: true, nextCursor: 'st-p2' } };
              if (args.cursor === 'st-p2') return { structuredContent: { messages: page2, hasMore: true, nextCursor: 'st-p3' } };
              return { structuredContent: { messages: page3, hasMore: false } };
            }
            if (sid === compBigSid) {
              compPagesCalled += 1;
              return { structuredContent: { messages: page1, hasMore: true, nextCursor: 'comp-p2' } };
            }
            if (sid === compChildLeadSid && args.order === 'asc') {
              return {
                structuredContent: {
                  messages: [{
                    id: 'ccl-open',
                    role: 'user',
                    createdAt: '2026-12-30T15:00:00Z',
                    agentMeta: { origin: { kind: 'session', senderSessionId: compBigSid, senderSessionTitle: '2.5万条主伙伴' } },
                    content: '主伙伴派发的二级协同。',
                  }],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  // 1) Standalone task automatically paginates all 3 pages -> recovers page-3 dispatch AND exact 18 rounds!
  const stSnap = (await engine.handleFlowSnapshot({ sessionId: standaloneSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(standalonePagesCalled, 3, 'Non-companion standalone task must paginate all 3 pages');
  assert.equal(stSnap.lead.roundCount, 18, 'Standalone full-scan must compute exact 18 human rounds across all 3 pages');
  assert.equal(stSnap.lead.roundCountAtLeast, false, 'Full scan completed without truncation -> roundCountAtLeast=false');
  assert.ok(stSnap.workers.some((w) => w.sessionId === earlyTicketSid), 'Must recover page-3 early send_to_session dispatch');

  // 2) Companion root strictly stays single-page (120 msgs) and recovers L2 coordinator via reverse openingMessage probe!
  const compSnap = (await engine.handleFlowSnapshot({ sessionId: compBigSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(compPagesCalled, 1, 'Canonical companion root MUST strictly stay 1 history page (never full-scan 25k msgs)');
  assert.ok(compSnap.workers.some((w) => w.sessionId === compChildLeadSid), 'Companion root must still recover active L2 coordinator via reverse probe');
}

// 40. QA3 Defect 1: 725-msg & 360-msg standalone tasks retain early dispatches & exact roundCount (roundCountAtLeast=false) after incremental did-message-created refresh
{
  for (const totalMsgs of [725, 360]) {
    const leadSid = `ea000000-0000-4000-8000-${String(totalMsgs).padStart(12, '0')}`;
    const earlyTargetSid = `ea000000-1111-4000-8000-${String(totalMsgs).padStart(12, '0')}`;
    const baseMs = Date.parse('2026-12-30T10:00:00Z');
    const allAsc = [];
    for (let i = 1; i <= totalMsgs; i++) {
      const ts = new Date(baseMs + i * 1000).toISOString();
      if (i === 3) {
        allAsc.push({ id: `m-${i}`, role: 'tool_use', toolUseId: 'tu-early', createdAt: ts, content: { name: 'send_to_session', input: { title: '早期离线目标单', message: '执行早期核查' } } });
      } else if (i === 4) {
        allAsc.push({ id: `m-${i}`, role: 'tool_result', toolUseId: 'tu-early', createdAt: ts, content: JSON.stringify({ target_session_id: earlyTargetSid, target_title: '早期离线目标单', wake_kind: 'created' }) });
      } else {
        allAsc.push({ id: `m-${i}`, role: 'user', createdAt: ts, content: `普通长任务第 ${i} 条用户消息` });
      }
    }

    const engine = createFlowEngine({
      now: () => baseMs + (totalMsgs + 60) * 1000,
      cindy: {
        host: {
          async call(_, tool, args) {
            if (tool === 'list_sessions') {
              // Target earlyTargetSid is deliberately NOT in recent list_sessions!
              return { structuredContent: { sessions: [{ id: leadSid, title: `普通长任务${totalMsgs}`, status: 'active', userSendAt: new Date(baseMs).toISOString() }] } };
            }
            if (tool === 'get_task_digest') {
              return { structuredContent: { phase: args.session_id === earlyTargetSid ? 'running' : 'idle', title: args.session_id === earlyTargetSid ? '早期离线目标单' : `普通长任务${totalMsgs}` } };
            }
            if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
              const desc = [...allAsc].reverse();
              const offset = args.cursor ? Number(args.cursor) : 0;
              const lim = Number(args.limit || 120);
              const slice = desc.slice(offset, offset + lim);
              const nextOff = offset + slice.length;
              return {
                structuredContent: {
                  messages: slice,
                  hasMore: nextOff < desc.length,
                  ...(nextOff < desc.length ? { nextCursor: String(nextOff) } : {}),
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          },
        },
      },
    });

    const expectedInitialRounds = totalMsgs - 2; // 723 or 358
    const s1 = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
    assert.equal(s1.lead.roundCount, expectedInitialRounds, `${totalMsgs}-msg cold start must compute exact ${expectedInitialRounds} rounds`);
    assert.equal(s1.lead.roundCountAtLeast, false);
    assert.ok(s1.workers.some((w) => w.sessionId === earlyTargetSid), `${totalMsgs}-msg cold start must recover early msg 3/4 dispatch`);

    // Append 1 new user message + fire did-message-created -> regular incremental refresh (forceRefresh=false)
    allAsc.push({ id: `m-${totalMsgs + 1}`, role: 'user', createdAt: new Date(baseMs + (totalMsgs + 10) * 1000).toISOString(), content: '追加一条最新消息' });
    engine.handleHostEvent({ name: 'did-message-created', data: { sessionId: leadSid, role: 'user' } });

    const s2 = (await engine.handleFlowSnapshot({ sessionId: leadSid, knownRevision: s1.revision, locale: 'zh-CN' })).payload;
    assert.equal(s2.changed, true);
    assert.equal(s2.lead.roundCount, expectedInitialRounds + 1, `${totalMsgs}-msg incremental refresh must compute exact ${expectedInitialRounds + 1} rounds`);
    assert.equal(s2.lead.roundCountAtLeast, false, `${totalMsgs}-msg incremental refresh MUST NOT flip to roundCountAtLeast=true`);
    assert.ok(s2.workers.some((w) => w.sessionId === earlyTargetSid), `${totalMsgs}-msg incremental refresh MUST NOT drop early msg 3/4 dispatch`);
  }
}

// 41. QA3 Defect 2: 25,000-msg companion root cold start when list_sessions throws MUST stay strictly 1 page (120 msgs) & mark degraded=true
{
  const comp25kSid = 'eb000000-0000-4000-8000-000000000001';
  let histCalls = 0;
  const page120 = Array.from({ length: 120 }, (_, i) => ({
    id: `c25k-${i}`,
    role: 'user',
    createdAt: new Date(Date.parse('2026-12-30T11:00:00Z') + i * 1000).toISOString(),
    content: `伙伴消息 ${i}`,
  })).reverse();

  const engine = createFlowEngine({
    now: () => Date.parse('2026-12-30T12:00:00Z'),
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') throw new Error('INDEX_TIMEOUT');
          if (tool === 'get_task_digest') {
            return { structuredContent: { phase: 'idle', title: '2.5万条主伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-25k-fail' } } };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === comp25kSid) {
            histCalls += 1;
            const nextIdx = args.cursor ? Number(args.cursor) + 120 : 120;
            return { structuredContent: { messages: page120, hasMore: true, nextCursor: String(nextIdx) } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: comp25kSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.degraded, true, 'Failed list_sessions must set degraded=true');
  assert.equal(histCalls, 1, 'Companion root with failed list_sessions MUST strictly fetch ONLY 1 history page (never 16/17 pages)');
}

// 42. QA3 Defect 3: 1950-msg and 2000-msg standalone tasks paginate cleanly to page 17 (<=2000 msgs) and recover msg 3/4 dispatch with roundCountAtLeast=false
{
  for (const totalMsgs of [1950, 2000]) {
    const leadSid = `ec000000-0000-4000-8000-${String(totalMsgs).padStart(12, '0')}`;
    const earlyTargetSid = `ec000000-1111-4000-8000-${String(totalMsgs).padStart(12, '0')}`;
    const baseMs = Date.parse('2026-12-30T08:00:00Z');
    const allAsc = [];
    for (let i = 1; i <= totalMsgs; i++) {
      const ts = new Date(baseMs + i * 1000).toISOString();
      if (i === 3) {
        allAsc.push({ id: `m-${i}`, role: 'tool_use', toolUseId: 'tu-2k', createdAt: ts, content: { name: 'send_to_session', input: { title: `极限派单${totalMsgs}`, message: '早期任务' } } });
      } else if (i === 4) {
        allAsc.push({ id: `m-${i}`, role: 'tool_result', toolUseId: 'tu-2k', createdAt: ts, content: JSON.stringify({ target_session_id: earlyTargetSid, target_title: `极限派单${totalMsgs}`, wake_kind: 'created' }) });
      } else {
        allAsc.push({ id: `m-${i}`, role: 'user', createdAt: ts, content: `第 ${i} 条消息` });
      }
    }
    const desc = [...allAsc].reverse();
    const pageLimits = [];

    const engine = createFlowEngine({
      now: () => baseMs + (totalMsgs + 60) * 1000,
      cindy: {
        host: {
          async call(_, tool, args) {
            if (tool === 'list_sessions') {
              return { structuredContent: { sessions: [{ id: leadSid, title: `极限长任务${totalMsgs}`, status: 'active', userSendAt: new Date(baseMs).toISOString() }] } };
            }
            if (tool === 'get_task_digest') {
              return { structuredContent: { phase: args.session_id === earlyTargetSid ? 'running' : 'idle', title: args.session_id === earlyTargetSid ? `极限派单${totalMsgs}` : `极限长任务${totalMsgs}` } };
            }
            if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
              const offset = args.cursor ? Number(args.cursor) : 0;
              const lim = Number(args.limit || 120);
              pageLimits.push(lim);
              const slice = desc.slice(offset, offset + lim);
              const nextOff = offset + slice.length;
              return {
                structuredContent: {
                  messages: slice,
                  hasMore: nextOff < desc.length,
                  ...(nextOff < desc.length ? { nextCursor: String(nextOff) } : {}),
                },
              };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          },
        },
      },
    });

    const snap = (await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' })).payload;
    assert.equal(pageLimits.length, 17, `${totalMsgs}-msg standalone task must reach page 17`);
    assert.equal(pageLimits[16], 80, 'Page 17 limit must be clamped to remaining 80 (16*120 + 80 = 2000)');
    assert.equal(snap.lead.roundCount, totalMsgs - 2, `${totalMsgs}-msg task must compute exact ${totalMsgs - 2} rounds`);
    assert.equal(snap.lead.roundCountAtLeast, false, `${totalMsgs}-msg task within 2000 cap must have roundCountAtLeast=false`);
    assert.ok(snap.workers.some((w) => w.sessionId === earlyTargetSid), `${totalMsgs}-msg task must recover early msg 3/4 dispatch`);
  }
}

// 43. QA3 Defect 4: Ordinary non-collab ticket dispatched 26h ago, explicitly done in index & digest (25h ago), NO text receipt -> MUST auto-wrap into wrappedWorkers
{
  const compSid = 'ed000000-0000-4000-8000-000000000001';
  const staleDoneNoReceiptSid = 'ed000000-0000-4000-8000-000000000002';
  const recentDoneNoReceiptSid = 'ed000000-0000-4000-8000-000000000003';
  const nowMs = Date.parse('2026-12-30T18:00:00Z');
  const isoAgo = (h) => new Date(nowMs - h * 3600 * 1000).toISOString();

  const engine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: compSid, title: '主伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-p2' }, status: 'active', lastActivityAt: isoAgo(1) },
                  { id: staleDoneNoReceiptSid, title: '25h明确done无回执旧单', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(25) },
                  { id: recentDoneNoReceiptSid, title: '2h明确done无回执近单', parentSessionId: compSid, status: 'active', phase: 'done', lastActivityAt: isoAgo(2) },
                ],
              },
            };
          }
          if (tool === 'get_task_digest') {
            if (args.session_id === staleDoneNoReceiptSid) return { structuredContent: { phase: 'done', status: 'active', title: '25h明确done无回执旧单', lastActivityAt: isoAgo(25) } };
            if (args.session_id === recentDoneNoReceiptSid) return { structuredContent: { phase: 'done', status: 'active', title: '2h明确done无回执近单', lastActivityAt: isoAgo(2) } };
            return { structuredContent: { phase: 'idle', title: '主伙伴' } };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === compSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'd2-tr', role: 'tool_result', toolUseId: 'tu-d2', createdAt: isoAgo(3), content: JSON.stringify({ target_session_id: recentDoneNoReceiptSid, target_title: '2h明确done无回执近单', wake_kind: 'created' }) },
                  { id: 'd2-tu', role: 'tool_use', toolUseId: 'tu-d2', createdAt: isoAgo(3.01), content: { name: 'send_to_session', input: { title: '2h明确done无回执近单', message: '近单' } } },
                  { id: 'd1-tr', role: 'tool_result', toolUseId: 'tu-d1', createdAt: isoAgo(26), content: JSON.stringify({ target_session_id: staleDoneNoReceiptSid, target_title: '25h明确done无回执旧单', wake_kind: 'created' }) },
                  { id: 'd1-tu', role: 'tool_use', toolUseId: 'tu-d1', createdAt: isoAgo(26.01), content: { name: 'send_to_session', input: { title: '25h明确done无回执旧单', message: '旧单' } } },
                ],
                hasMore: false,
              },
            };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });

  const snap = (await engine.handleFlowSnapshot({ sessionId: compSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snap.workers.some((w) => w.sessionId === staleDoneNoReceiptSid), false, '25h explicitly done ordinary ticket without text receipt MUST NOT linger on main canvas');
  assert.equal(snap.wrappedWorkers.some((w) => w.sessionId === staleDoneNoReceiptSid), true, '25h explicitly done ordinary ticket without text receipt MUST move into wrappedWorkers');
  assert.equal(snap.workers.some((w) => w.sessionId === recentDoneNoReceiptSid), true, 'Recent (<24h) done ticket stays visible on main canvas');
}

// 44. v3.17.4: Paginated active Orca workers beyond rank #150 (crowded by archived history),
// targeted get_task_digest backfill, and Chancery overview resident-worker completeness.
{
  const leadSid = 'pg000000-0000-4000-8000-000000000001';
  const vfxSid = 'pg000000-0000-4000-8000-000000000002';
  const editorSid = 'pg000000-0000-4000-8000-000000000003';
  const aigcSid = 'pg000000-0000-4000-8000-000000000004';
  const archivedPainterSid = 'pg000000-0000-4000-8000-000000000005';
  const nowMs = Date.parse('2026-12-30T09:30:00Z');
  const isoAgoMin = (m) => new Date(nowMs - m * 60 * 1000).toISOString();

  // Build 180+ sessions ordered by activity desc:
  // #0 lead, #1 editor (today), #2 vfx_artist (today), #3..#177 (175 archived historical sessions),
  // #178 aigc_director (active, idle, 5 days ago -> rank #179!), #179 gpt_painter (archived, done).
  const allSessions = [
    {
      id: leadSid, title: '影视后期总控', status: 'active', source: 'bot',
      companion: { id: 'bot_demo', role: 'canonical' }, orcaRole: 'lead',
      createdAt: '2026-12-12T06:00:00Z', lastActivityAt: isoAgoMin(1),
      messageCount: 620, userSendAt: isoAgoMin(2), queuedCount: 0,
    },
    {
      id: editorSid, title: 'Worker · 剪辑师 · editor', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:37Z', lastActivityAt: isoAgoMin(2),
      messageCount: 642, queuedCount: 0,
    },
    {
      id: vfxSid, title: 'Worker · 特效修改师 · vfx_artist', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:26Z', lastActivityAt: isoAgoMin(3),
      messageCount: 416, queuedCount: 0,
    },
  ];
  for (let i = 0; i < 175; i++) {
    allSessions.push({
      id: `arch-hist-${String(i).padStart(4, '0')}`,
      title: `历史已归档任务 #${i + 1}`,
      status: 'archived',
      source: 'desktop',
      createdAt: isoAgoMin(60 + i * 20),
      lastActivityAt: isoAgoMin(10 + i * 20),
      messageCount: 12,
      queuedCount: 0,
    });
  }
  allSessions.push(
    {
      id: aigcSid, title: 'Worker · AIGC补拍导演 · aigc_director', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:10Z', lastActivityAt: isoAgoMin(7213),
      messageCount: 210, queuedCount: 0,
    },
    {
      id: archivedPainterSid, title: 'Worker · 绘师 · gpt_painter', status: 'archived', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:00Z', lastActivityAt: isoAgoMin(7500),
      messageCount: 95, queuedCount: 0,
    }
  );

  // Simulate host 64 KiB soft-budget pagination (60 rows per page -> 4 pages total; aigc_director sits on page 3/4!).
  const PAGE_SIZE = 60;
  let leadPhase = 'running';
  let vfxPhase = 'running';
  let editorPhase = 'running';
  const engine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      companions: { list: async () => ({ companions: [{ id: 'bot_demo', name: '影视后期总控', interactions: [] }] }) },
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            const offset = args.cursor ? Number(String(args.cursor).replace('off:', '')) : 0;
            const pageLimit = Math.min(PAGE_SIZE, Number(args.limit || PAGE_SIZE));
            const slice = allSessions.slice(offset, offset + pageLimit);
            const nextOffset = offset + slice.length;
            const hasMore = nextOffset < allSessions.length;
            return { structuredContent: { ok: true, sessions: slice, hasMore, ...(hasMore ? { nextCursor: `off:${nextOffset}` } : {}) } };
          }
          if (tool === 'list_tasks') {
            return {
              structuredContent: {
                ok: true,
                tasks: [
                  { id: leadSid, kind: 'companion', title: '影视后期总控', phase: leadPhase, section: leadPhase === 'running' ? 'working' : null, status: 'active', source: 'bot', companion: { id: 'bot_demo', role: 'canonical' }, orcaRole: 'lead', lastActivityAt: isoAgoMin(1), userSendAt: isoAgoMin(2), queuedCount: 0 },
                ],
              },
            };
          }
          if (tool === 'list_session_queue') {
            const sid = args.session_id;
            const ph = sid === vfxSid ? vfxPhase : sid === editorSid ? editorPhase : sid === aigcSid ? 'finished' : leadPhase;
            return { structuredContent: { ok: true, session_id: sid, active: ph === 'running', phase: ph, queued_count: 0, queue: [] } };
          }
          if (tool === 'get_task_digest') {
            const sid = args.session_id;
            const row = allSessions.find((s) => s.id === sid);
            const ph = sid === vfxSid ? vfxPhase : sid === editorSid ? editorPhase : sid === aigcSid ? 'finished' : leadPhase;
            return {
              structuredContent: {
                ok: true,
                session_id: sid,
                title: row?.title || '',
                phase: ph,
                queued_count: 0,
                pending_question: null,
                error: null,
                ...(row?.status === 'archived' ? { status: 'archived', archived: true } : {}),
              },
            };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === leadSid) {
              // Companion root only loads latest 120 msgs; 5-day-old aigc_director is absent from recent lead history!
              return {
                structuredContent: {
                  ok: true,
                  messages: [
                    { id: 'm-latest', role: 'user', createdAt: isoAgoMin(2), content: '继续核对片尾字幕节奏' },
                  ],
                  hasMore: true,
                  nextCursor: 'lead-older',
                },
              };
            }
            if ([vfxSid, editorSid, aigcSid, archivedPainterSid].includes(sid)) {
              return {
                structuredContent: {
                  ok: true,
                  messages: [
                    { id: `open-${sid}`, role: 'user', createdAt: '2026-12-25T06:57:00Z', agentMeta: { origin: { kind: 'orca', senderSessionId: leadSid } }, content: '开始协同执行' },
                  ],
                  hasMore: false,
                },
              };
            }
            return { structuredContent: { ok: true, messages: [], hasMore: false } };
          }
          return { structuredContent: { ok: true } };
        },
      },
    },
  });

  // 44a. Single-session flow view must paginate past 175 archived sessions and show all 3 active Orca workers (not archived 4th).
  const snapRes = await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(snapRes.ok, true);
  const snap = snapRes.payload;
  const workerIds = snap.workers.map((w) => w.sessionId).sort();
  assert.deepEqual(workerIds, [aigcSid, editorSid, vfxSid].sort(), 'Single-session flow view MUST show all 3 active Orca workers including rank-#179 aigc_director');
  assert.equal(snap.workers.some((w) => w.sessionId === archivedPainterSid), false, 'Archived/done 4th worker gpt_painter MUST NOT enter active workers');
  assert.equal(snap.lead.workerCount, 3, 'Lead workerCount must be 3');
  assert.match(snap.lead.humanSummary, /当前统筹 3 位协同成员/, `Lead humanSummary must report 3 members, got: ${snap.lead.humanSummary}`);

  // 44b. Global Chancery overview must also show all 3 active Orca workers under active lead (excluding archived 4th),
  // and branchSummary must count 3 workers in creation order.
  const ovRes = await engine.handleFlowOverview({ action: 'read', force: true });
  assert.equal(ovRes.ok, true);
  const ov = ovRes.payload;
  const ovWorkerIds = ov.nodes.filter((n) => n.kind === 'worker').map((n) => n.sessionId).sort();
  assert.deepEqual(ovWorkerIds, [aigcSid, editorSid, vfxSid].sort(), 'Chancery overview MUST show all 3 active Orca workers under active lead');
  assert.equal(ov.nodes.some((n) => n.sessionId === archivedPainterSid), false, 'Archived 4th worker MUST NOT appear in Chancery');
  assert.equal(ov.links.filter(([from]) => from === `global-${leadSid}`).length, 3, 'Lead must link to all 3 active workers in Chancery');

  const { globalCanvas, branchSummary, expandedParents } = await import('../src/flow/globalCanvas.js');
  const gc = globalCanvas(ov, ov.nodes, expandedParents(ov.links, new Set()));
  const rootCard = gc.roots.find((r) => r.sessionId === leadSid);
  assert.ok(rootCard, 'Lead root must appear in globalCanvas');
  assert.equal(rootCard.children.length, 3);
  assert.deepEqual(rootCard.children.map((c) => c.sessionId), [aigcSid, vfxSid, editorSid], 'Workers must keep fixed creation order');
  assert.match(branchSummary(rootCard).label, /3 个协同/, `Chancery capsule must show 3 workers, got: ${branchSummary(rootCard).label}`);

  // 44c. Regression guard: when canonical partner lead AND all 3 workers are idle/finished, idle partner filter MUST STILL hide it from Chancery!
  leadPhase = 'idle';
  vfxPhase = 'finished';
  editorPhase = 'finished';
  const idleOv = (await engine.handleFlowOverview({ action: 'read', force: true })).payload;
  assert.equal(idleOv.nodes.some((n) => n.sessionId === leadSid || n.sessionId === aigcSid), false, 'Idle canonical partner with no running work MUST remain hidden in Chancery');

  // 44d. Targeted get_task_digest backfill: even when a known worker from lead history is absent from list_sessions
  // (e.g. beyond pagination cap or partial page), get_task_digest backfills its active state while excluding archived ones.
  const backfillLead = 'bf000000-0000-4000-8000-000000000001';
  const backfillActive = 'bf000000-0000-4000-8000-000000000002';
  const backfillArchived = 'bf000000-0000-4000-8000-000000000003';
  const bfEngine = createFlowEngine({
    now: () => nowMs,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            // Deliberately omit both backfillActive and backfillArchived from list_sessions
            return { structuredContent: { ok: true, sessions: [{ id: backfillLead, title: '主控回补测试', status: 'active', orcaRole: 'lead', lastActivityAt: isoAgoMin(1) }] } };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === backfillLead) {
            return {
              structuredContent: {
                ok: true,
                messages: [
                  {
                    id: 'bf-tu', role: 'tool_use', toolUseId: 'bf-cw', createdAt: isoAgoMin(5000),
                    content: {
                      name: 'create_workers',
                      input: { workers: [{ role: 'AIGC补拍导演', label: 'aigc_director' }, { role: '绘师', label: 'gpt_painter' }] },
                    },
                  },
                  {
                    id: 'bf-tr', role: 'tool_result', toolUseId: 'bf-cw', createdAt: isoAgoMin(4999),
                    content: JSON.stringify({
                      workers: [
                        { session_id: backfillActive, role: 'AIGC补拍导演', label: 'aigc_director' },
                        { session_id: backfillArchived, role: '绘师', label: 'gpt_painter' },
                      ],
                    }),
                  },
                ],
                hasMore: false,
              },
            };
          }
          if (tool === 'get_task_digest') {
            if (args.session_id === backfillActive) {
              // Real Cindy digest shape: omits status & orcaRole for active worker
              return { structuredContent: { ok: true, session_id: backfillActive, title: 'Worker · AIGC补拍导演 · aigc_director', phase: 'finished', queued_count: 0, pending_question: null } };
            }
            if (args.session_id === backfillArchived) {
              return { structuredContent: { ok: true, session_id: backfillArchived, title: 'Worker · 绘师 · gpt_painter', status: 'archived', archived: true, phase: 'finished', queued_count: 0 } };
            }
            return { structuredContent: { ok: true, session_id: args.session_id, title: '主控回补测试', phase: 'idle', queued_count: 0 } };
          }
          return { structuredContent: { ok: true, messages: [], hasMore: false } };
        },
      },
    },
  });
  const bfSnap = (await bfEngine.handleFlowSnapshot({ sessionId: backfillLead, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.deepEqual(bfSnap.workers.map((w) => w.sessionId), [backfillActive], 'Targeted get_task_digest backfill must recover active worker absent from list_sessions and exclude archived worker');
  assert.equal(bfSnap.workers[0].kind, 'worker');
  assert.equal(bfSnap.lead.workerCount, 1);
}

// 45. v3.18.2: Prevent false-positive needs_fix on quoted UI labels / negated / zero-count lines, preserve real verdicts, and guard archived children from tainting parent stats
{
  const leadFalseSid = 'aa000000-0000-4000-8000-000000000101';
  const falseCases = [
    { sid: 'aa000000-0000-4000-8000-000000000102', title: '巡检A', archived: true, phase: 'finished', receipt: 'done', content: '巡检完成：\n- 审核状态：`笔记状态正常`（笔记管理「审核中」「未通过」均无笔记）' },
    { sid: 'aa000000-0000-4000-8000-000000000103', title: '巡检B', archived: false, phase: 'finished', receipt: 'done', content: '- 质量检查：未发现需修复问题（0 项不通过）' },
    { sid: 'aa000000-0000-4000-8000-000000000104', title: '巡检C', archived: false, phase: 'finished', receipt: 'done', content: '检查完毕：无未通过项，0 条需修复，状态正常。' },
    { sid: 'aa000000-0000-4000-8000-000000000105', title: '巡检D', archived: false, phase: 'finished', receipt: 'done', content: '- 未通过：0 项\n- 待返修：无\n- 需修复：均无' },
    { sid: 'aa000000-0000-4000-8000-000000000106', title: '巡检E', archived: false, phase: 'finished', receipt: 'done', content: '「审核中」「未通过」均无笔记' },
    { sid: 'aa000000-0000-4000-8000-000000000107', title: '巡检F', archived: false, phase: 'finished', receipt: 'done', content: '验收结论：无未通过项' },
    { sid: 'aa000000-0000-4000-8000-000000000108', title: '已归档含结论词', archived: true, phase: 'finished', receipt: 'done', content: '验收结论：未通过\n已由后续版本覆盖并归档。' },
    { sid: 'aa000000-0000-4000-8000-000000000109', title: '已归档显式标记', archived: true, phase: 'finished', receipt: 'done', explicitReview: 'needs_fix', content: '历史审查记录留档。' },
  ];

  const nowFalse = Date.parse('2026-12-30T11:00:00Z');
  const falseMsgs = [
    { id: 'v45-u0', role: 'user', createdAt: '2026-12-30T10:50:00Z', content: '批量巡检' },
    ...falseCases.flatMap((c, idx) => [
      { id: `v45-tu-${idx}`, role: 'tool_use', toolUseId: `v45-t-${idx}`, createdAt: `2026-12-30T10:50:0${idx}Z`, content: { name: 'send_to_session', input: { title: c.title, message: '执行只读检查' } } },
      { id: `v45-tr-${idx}`, role: 'tool_result', toolUseId: `v45-t-${idx}`, createdAt: `2026-12-30T10:50:1${idx}Z`, content: JSON.stringify({ target_session_id: c.sid, target_title: c.title, wake_kind: 'created' }) },
      { id: `v45-rep-${idx}`, role: 'user', createdAt: `2026-12-30T10:55:0${idx}Z`, agentMeta: { origin: { kind: 'session', senderSessionId: c.sid, senderSessionTitle: c.title }, dispatchReceipt: { status: c.receipt } }, content: c.content },
    ]),
  ];

  const falseEngine = createFlowEngine({
    now: () => nowFalse,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadFalseSid, title: '巡检总控', status: 'active' },
                  ...falseCases.map((c) => ({
                    id: c.sid,
                    title: c.title,
                    status: c.archived ? 'archived' : 'active',
                    archived: c.archived,
                    phase: c.phase,
                    ...(c.explicitReview ? { reviewStatus: c.explicitReview } : {}),
                  })),
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadFalseSid) {
            return { structuredContent: { messages: [...falseMsgs].reverse(), hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            const c = falseCases.find((x) => x.sid === args.session_id);
            if (c) {
              return {
                structuredContent: {
                  status: c.archived ? 'archived' : 'active',
                  archived: c.archived,
                  phase: c.phase,
                  title: c.title,
                  ...(c.explicitReview ? { reviewStatus: c.explicitReview } : {}),
                },
              };
            }
            return { structuredContent: { phase: 'idle', title: '巡检总控' } };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });

  const falseSnap = (await falseEngine.handleFlowSnapshot({ sessionId: leadFalseSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const allFalseNodes = [...falseSnap.workers, ...falseSnap.wrappedWorkers];
  for (const c of falseCases) {
    const n = allFalseNodes.find((x) => x.sessionId === c.sid);
    assert.ok(n, `Node ${c.title} must be present in snapshot`);
    if (c.explicitReview === 'needs_fix') {
      assert.equal(n.reviewStatus, 'needs_fix', `${c.title} preserves explicit historical reviewStatus`);
      assert.equal(n.archived, true);
      assert.equal(falseSnap.wrappedWorkers.some((x) => x.sessionId === c.sid), true, `${c.title} archived node must wrap up`);
    } else {
      assert.equal(n.phase, 'done', `${c.title} must NOT be misclassified as needs_fix`);
      assert.notEqual(n.reviewStatus, 'needs_fix', `${c.title} reviewStatus must NOT be needs_fix`);
      assert.notEqual(n.reviewStatus, 'rejected', `${c.title} reviewStatus must NOT be rejected`);
      if (c.archived) {
        assert.equal(falseSnap.wrappedWorkers.some((x) => x.sessionId === c.sid), true, `${c.title} archived done node must wrap up cleanly`);
      }
    }
  }
  assert.equal(falseSnap.stats.needsFixWorkers, 0, 'Parent needsFixWorkers must be 0');
  assert.equal(falseSnap.lead.descendantCounts.needsFix, 0, 'Parent descendantCounts.needsFix must be 0');
  assert.notEqual(falseSnap.lead.phase, 'needs_fix', 'Parent lead phase must NOT be tainted as needs_fix');
  assert.ok(!String(falseSnap.lead.shortStatus || '').includes('待返修'), 'Parent shortStatus must NOT show 待返修');

  // True positives must STILL classify accurately
  const leadTrueSid = 'bb000000-0000-4000-8000-000000000201';
  const trueCases = [
    { sid: 'bb000000-0000-4000-8000-000000000202', title: '真返修A', content: '验收结论：未通过\n请补充边界校验。', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000203', title: '真返修B', content: '审查结论：待返修\n接口参数校验缺失。', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000204', title: '真返修C', content: '**验收结论**：待返修', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000205', title: '真返修D', content: '【验收未通过】请处理以下问题', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000206', title: '真返修E', content: 'CHANGES_REQUESTED: 没有处理空值边界', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000207', title: '真驳回F', content: 'REJECTED: missing auth check', expectPhase: 'needs_fix', expectReview: 'rejected' },
    { sid: 'bb000000-0000-4000-8000-000000000208', title: '真返修G', content: '需修复：没有加校验逻辑', expectPhase: 'needs_fix', expectReview: 'needs_fix' },
    { sid: 'bb000000-0000-4000-8000-000000000209', title: '真通过H', content: '验收结论：通过\n全部核验正常。', expectPhase: 'done', expectReview: 'passed' },
  ];
  const trueMsgs = [
    { id: 'v45t-u0', role: 'user', createdAt: '2026-12-30T10:50:00Z', content: '审查批次' },
    ...trueCases.flatMap((c, idx) => [
      { id: `v45t-tu-${idx}`, role: 'tool_use', toolUseId: `v45t-t-${idx}`, createdAt: `2026-12-30T10:50:0${idx}Z`, content: { name: 'send_to_session', input: { title: c.title, message: '审查实现' } } },
      { id: `v45t-tr-${idx}`, role: 'tool_result', toolUseId: `v45t-t-${idx}`, createdAt: `2026-12-30T10:50:1${idx}Z`, content: JSON.stringify({ target_session_id: c.sid, target_title: c.title, wake_kind: 'created' }) },
      { id: `v45t-rep-${idx}`, role: 'user', createdAt: `2026-12-30T10:55:0${idx}Z`, agentMeta: { origin: { kind: 'session', senderSessionId: c.sid, senderSessionTitle: c.title }, dispatchReceipt: { status: 'done' } }, content: c.content },
    ]),
  ];
  const trueEngine = createFlowEngine({
    now: () => nowFalse,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadTrueSid, title: '审查总控', status: 'active' },
                  ...trueCases.map((c) => ({ id: c.sid, title: c.title, status: 'active', phase: 'done' })),
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadTrueSid) {
            return { structuredContent: { messages: [...trueMsgs].reverse(), hasMore: false } };
          }
          if (tool === 'get_task_digest') {
            const c = trueCases.find((x) => x.sid === args.session_id);
            return { structuredContent: { status: 'active', phase: c ? 'done' : 'idle', title: c?.title || '审查总控' } };
          }
          return { structuredContent: { messages: [], hasMore: false } };
        },
      },
    },
  });
  const trueSnap = (await trueEngine.handleFlowSnapshot({ sessionId: leadTrueSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  for (const c of trueCases) {
    const n = trueSnap.workers.find((x) => x.sessionId === c.sid);
    assert.ok(n, `Node ${c.title} must stay on canvas`);
    assert.equal(n.phase, c.expectPhase, `${c.title} phase mismatch`);
    assert.equal(n.reviewStatus, c.expectReview, `${c.title} reviewStatus mismatch`);
  }
  assert.equal(trueSnap.stats.needsFixWorkers, 7, 'All 7 real rework/rejected tickets must count in needsFixWorkers');
  assert.equal(trueSnap.stats.doneWorkers, 1, 'Only passed ticket counts as doneWorkers');
  assert.equal(trueSnap.lead.phase, 'needs_fix', 'Parent lead must aggregate active needs_fix');
}

// 46. v3.18.3: Exclude peer cross-session handoffs (independent canonical companions & verified independent human main chats) from "Current" flow_snapshot view, while keeping genuine created/dispatched tickets (including follow-up sends & scrolled-out creation)
{
  const partnerASid = '46000000-0000-4000-8000-000000000001';
  const companionBSid = '46000000-0000-4000-8000-000000000002';
  const subUnderCompBSid = '46000000-0000-4000-8000-000000000003';
  const humanMainCSid = '46000000-0000-4000-8000-000000000004';
  const childUnderHumanCSid = '46000000-0000-4000-8000-000000000005';
  const humanNoUserSendDSid = '46000000-0000-4000-8000-000000000006';
  const realCreatedTicketESid = '46000000-0000-4000-8000-000000000007';
  const scrolledOutTicketFSid = '46000000-0000-4000-8000-000000000008';
  const cloneSubtopicGSid = '46000000-0000-4000-8000-000000000009';
  const peerOnlyPartnerASid = '46000000-0000-4000-8000-000000000010';
  const now46 = Date.parse('2026-12-30T11:30:00Z');
  const tIso = (sec) => new Date(now46 - sec * 1000).toISOString();

  const sessions46 = [
    { id: partnerASid, title: '伙伴甲', source: 'bot', companion: { role: 'canonical', id: 'comp-a' }, status: 'active', userSendAt: tIso(300), lastActivityAt: tIso(10) },
    { id: peerOnlyPartnerASid, title: '仅转交伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-only' }, status: 'active', userSendAt: tIso(300), lastActivityAt: tIso(10) },
    { id: companionBSid, title: '伙伴乙', source: 'bot', companion: { role: 'canonical', id: 'comp-b' }, status: 'active', userSendAt: tIso(200), lastActivityAt: tIso(5) },
    { id: subUnderCompBSid, title: '伙伴乙子工单', parentSessionId: companionBSid, status: 'active', phase: 'running', lastActivityAt: tIso(4) },
    { id: humanMainCSid, title: '独立主对话丙', status: 'active', phase: 'running', userSendAt: tIso(900), lastActivityAt: tIso(3) },
    { id: childUnderHumanCSid, title: '主对话丙子工单', parentSessionId: humanMainCSid, status: 'active', phase: 'running', lastActivityAt: tIso(2) },
    { id: humanNoUserSendDSid, title: '无时间戳人类主对话丁', status: 'active', phase: 'running', lastActivityAt: tIso(15) },
    { id: realCreatedTicketESid, title: '先建后追子工单戊', status: 'active', phase: 'running', lastActivityAt: tIso(8) },
    { id: scrolledOutTicketFSid, title: '历史滚出追派子工单己', status: 'active', phase: 'running', userSendAt: tIso(20), lastActivityAt: tIso(7) },
    { id: cloneSubtopicGSid, title: '分身子话题庚', source: 'bot', companion: { role: 'clone', id: 'comp-b' }, status: 'active', phase: 'running', lastActivityAt: tIso(6) },
  ];

  const partnerAMsgs = [
    { id: 'p46-u0', role: 'user', createdAt: tIso(200), content: '协调相关事务' },
    // Peer handoff to canonical companion B (even with receipt back!)
    { id: 'p46-t1', role: 'tool_use', toolUseId: 'tu46-1', createdAt: tIso(180), content: { name: 'send_to_session', input: { target_session_id: companionBSid, message: '同步一条消息给伙伴乙' } } },
    { id: 'p46-r1', role: 'tool_result', toolUseId: 'tu46-1', createdAt: tIso(179), content: JSON.stringify({ target_session_id: companionBSid, target_title: '伙伴乙', wake_kind: 'woken' }) },
    { id: 'p46-rep1', role: 'user', createdAt: tIso(170), agentMeta: { origin: { kind: 'session', senderSessionId: companionBSid, senderSessionTitle: '伙伴乙' }, dispatchReceipt: { status: 'done' } }, content: 'receipt_status: "done"\n收到同步。' },
    // Peer handoff to independent human main chat C (with userSendAt + human opening)
    { id: 'p46-t2', role: 'tool_use', toolUseId: 'tu46-2', createdAt: tIso(160), content: { name: 'send_to_session', input: { target_session_id: humanMainCSid, message: '转交一条消息给主对话丙' } } },
    { id: 'p46-r2', role: 'tool_result', toolUseId: 'tu46-2', createdAt: tIso(159), content: JSON.stringify({ target_session_id: humanMainCSid, target_title: '独立主对话丙', wake_kind: 'woken' }) },
    // Peer handoff to human main chat D (no userSendAt, verified via human openingMessage)
    { id: 'p46-t3', role: 'tool_use', toolUseId: 'tu46-3', createdAt: tIso(150), content: { name: 'send_to_session', input: { target_session_id: humanNoUserSendDSid, message: '转交一条消息给主对话丁' } } },
    { id: 'p46-r3', role: 'tool_result', toolUseId: 'tu46-3', createdAt: tIso(149), content: JSON.stringify({ target_session_id: humanNoUserSendDSid, target_title: '无时间戳人类主对话丁', wake_kind: 'woken' }) },
    // Genuine child ticket E: created first, then follow-up target_session_id send
    { id: 'p46-t4', role: 'tool_use', toolUseId: 'tu46-4', createdAt: tIso(140), content: { name: 'send_to_session', input: { title: '先建后追子工单戊', message: '首次创建子工单' } } },
    { id: 'p46-r4', role: 'tool_result', toolUseId: 'tu46-4', createdAt: tIso(139), content: JSON.stringify({ target_session_id: realCreatedTicketESid, target_title: '先建后追子工单戊', wake_kind: 'created' }) },
    { id: 'p46-t5', role: 'tool_use', toolUseId: 'tu46-5', createdAt: tIso(120), content: { name: 'send_to_session', input: { target_session_id: realCreatedTicketESid, message: '追加第二轮指令' } } },
    { id: 'p46-r5', role: 'tool_result', toolUseId: 'tu46-5', createdAt: tIso(119), content: JSON.stringify({ target_session_id: realCreatedTicketESid, target_title: '先建后追子工单戊', wake_kind: 'woken' }) },
    // Genuine child ticket F: wake_kind='created' scrolled out of window, only follow-up seen + userSendAt non-empty, opening proves origin=A
    { id: 'p46-t6', role: 'tool_use', toolUseId: 'tu46-6', createdAt: tIso(110), content: { name: 'send_to_session', input: { target_session_id: scrolledOutTicketFSid, message: '续发历史子工单' } } },
    { id: 'p46-r6', role: 'tool_result', toolUseId: 'tu46-6', createdAt: tIso(109), content: JSON.stringify({ target_session_id: scrolledOutTicketFSid, target_title: '历史滚出追派子工单己', wake_kind: 'queued' }) },
    // Genuine companion clone sub-topic G (role='clone', NOT canonical peer)
    { id: 'p46-t7', role: 'tool_use', toolUseId: 'tu46-7', createdAt: tIso(100), content: { name: 'send_to_session', input: { target_session_id: cloneSubtopicGSid, message: '请分身子话题处理' } } },
    { id: 'p46-r7', role: 'tool_result', toolUseId: 'tu46-7', createdAt: tIso(99), content: JSON.stringify({ target_session_id: cloneSubtopicGSid, target_title: '分身子话题庚', wake_kind: 'resumed' }) },
  ];

  const peerOnlyMsgs = [
    { id: 'po-t1', role: 'tool_use', toolUseId: 'tupo-1', createdAt: tIso(60), content: { name: 'send_to_session', input: { target_session_id: humanMainCSid, message: '单向转交主对话丙' } } },
    { id: 'po-r1', role: 'tool_result', toolUseId: 'tupo-1', createdAt: tIso(59), content: JSON.stringify({ target_session_id: humanMainCSid, target_title: '独立主对话丙', wake_kind: 'woken' }) },
  ];

  const engine46 = createFlowEngine({
    now: () => now46,
    cindy: {
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') return { structuredContent: { sessions: sessions46 } };
          if (tool === 'get_task_digest') {
            const s = sessions46.find((x) => x.id === args.session_id);
            return { structuredContent: { phase: s?.phase || 'idle', status: 'active', title: s?.title || '', source: s?.source, companion: s?.companion, userSendAt: s?.userSendAt } };
          }
          if (tool === 'get_chat_history') {
            const sid = args.session_ids?.[0];
            if (sid === partnerASid) return { structuredContent: { messages: [...partnerAMsgs].reverse(), hasMore: false } };
            if (sid === peerOnlyPartnerASid) return { structuredContent: { messages: [...peerOnlyMsgs].reverse(), hasMore: false } };
            if (sid === humanMainCSid) {
              if (args.order === 'asc') return { structuredContent: { messages: [{ id: 'c-open', role: 'user', createdAt: tIso(900), content: '由人类发起的独立主对话丙' }], hasMore: false } };
              return {
                structuredContent: {
                  messages: [
                    { id: 'c-r1', role: 'tool_result', toolUseId: 'tuc-1', createdAt: tIso(50), content: JSON.stringify({ target_session_id: childUnderHumanCSid, target_title: '主对话丙子工单', wake_kind: 'created' }) },
                    { id: 'c-t1', role: 'tool_use', toolUseId: 'tuc-1', createdAt: tIso(51), content: { name: 'send_to_session', input: { title: '主对话丙子工单', message: '执行丙的子任务' } } },
                    { id: 'c-handoff', role: 'user', createdAt: tIso(159), agentMeta: { origin: { kind: 'session', senderSessionId: partnerASid } }, content: '来自伙伴甲的转交消息' },
                    { id: 'c-open', role: 'user', createdAt: tIso(900), content: '由人类发起的独立主对话丙' },
                  ],
                  hasMore: false,
                },
              };
            }
            if (sid === humanNoUserSendDSid && args.order === 'asc') {
              return { structuredContent: { messages: [{ id: 'd-open', role: 'user', createdAt: tIso(500), content: '人类开场的无时间戳主对话丁' }], hasMore: false } };
            }
            if (sid === scrolledOutTicketFSid && args.order === 'asc') {
              return { structuredContent: { messages: [{ id: 'f-open', role: 'user', createdAt: tIso(800), agentMeta: { origin: { kind: 'session', senderSessionId: partnerASid, senderSessionTitle: '伙伴甲' } }, content: '历史真实派单' }], hasMore: false } };
            }
            if (sid === realCreatedTicketESid && args.order === 'asc') {
              return { structuredContent: { messages: [{ id: 'e-open', role: 'user', createdAt: tIso(139), agentMeta: { origin: { kind: 'session', senderSessionId: partnerASid } }, content: '首次创建子工单' }], hasMore: false } };
            }
            if (sid === cloneSubtopicGSid && args.order === 'asc') {
              return { structuredContent: { messages: [{ id: 'g-open', role: 'user', createdAt: tIso(300), content: '分身子话题初始内容' }], hasMore: false } };
            }
            return { structuredContent: { messages: [], hasMore: false } };
          }
          return { structuredContent: {} };
        },
      },
    },
  });

  // 1) Peer-only partner A -> counts MUST all be 0, zero pseudo-child or L2 leakage
  const peerOnlySnap = (await engine46.handleFlowSnapshot({ sessionId: peerOnlyPartnerASid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(peerOnlySnap.workers.length, 0, 'Peer-only handoff must produce 0 active workers');
  assert.equal(peerOnlySnap.wrappedWorkers.length, 0, 'Peer-only handoff must produce 0 wrapped workers');
  assert.equal(peerOnlySnap.stats.workerCount, 0);
  assert.equal(peerOnlySnap.stats.activeWorkers, 0);
  assert.equal(peerOnlySnap.stats.runningWorkers, 0);
  assert.equal(peerOnlySnap.stats.doneWorkers, 0);
  assert.equal(peerOnlySnap.lead.workerCount, 0);
  assert.equal(peerOnlySnap.lead.treeTotalNodes, 0);

  // 2) Mixed partner A: peers B/C/D (and subtrees under B/C) excluded; genuine E/F/G preserved!
  const snapA = (await engine46.handleFlowSnapshot({ sessionId: partnerASid, forceRefresh: true, locale: 'zh-CN' })).payload;
  const activeAIds = snapA.workers.map((w) => w.sessionId);
  const wrappedAIds = snapA.wrappedWorkers.map((w) => w.sessionId);
  const allAIds = [...activeAIds, ...wrappedAIds, ...snapA.workers.flatMap((w) => (w.children || []).map((c) => c.sessionId))];
  for (const excluded of [companionBSid, subUnderCompBSid, humanMainCSid, childUnderHumanCSid, humanNoUserSendDSid]) {
    assert.ok(!allAIds.includes(excluded), `Excluded peer or its subtree ${excluded} must NOT appear in sender view`);
  }
  assert.ok(activeAIds.includes(realCreatedTicketESid), 'Created-then-resumed ticket E must stay under A');
  assert.ok(activeAIds.includes(scrolledOutTicketFSid), 'Scrolled-out ticket F with origin=A must stay under A even with userSendAt');
  assert.ok(activeAIds.includes(cloneSubtopicGSid), 'Companion clone sub-topic G must stay under A');
  assert.equal(snapA.stats.workerCount, 3);
  assert.equal(snapA.lead.workerCount, 3);
  assert.equal(snapA.lead.treeTotalNodes, 3);

  // 3) Viewing independent human main chat C directly: C is L0 root (no upstreamSession) and displays its own child!
  const snapC = (await engine46.handleFlowSnapshot({ sessionId: humanMainCSid, forceRefresh: true, locale: 'zh-CN' })).payload;
  assert.equal(snapC.lead.sessionId, humanMainCSid, 'Human main chat C must remain L0 root');
  assert.equal(snapC.upstreamSession, undefined, 'Human main chat C must have no upstreamSession');
  assert.ok(snapC.workers.some((w) => w.sessionId === childUnderHumanCSid), 'Child under C must display normally under C');
}

console.log('ALL V3.18.3 WORKFLOW TESTS PASSED (46/46)');

await import('../tests/companion-follow.mjs');

await import('../tests/flow-open-session.mjs');
await import('../tests/flow-parent-direction.mjs');
await import('../tests/companion-approval.mjs');
await import('../tests/flow-companion-name-and-archive.mjs');
await import('../tests/flow-completion.mjs');
await import('../tests/flow-compacted.mjs');
