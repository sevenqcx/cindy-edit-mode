import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createFlowEngine } from '../src/flow/flowEngine.js';
import { sanitizeHumanText } from '../src/flow/humanizer.js';

// 1. Manifest contract for v3.10.0 agent.companions + app-only interaction tools
const manifest = JSON.parse(fs.readFileSync(new URL('../plugin/ghost.json', import.meta.url), 'utf8'));
assert.equal(manifest.version, '3.18.1');
assert.equal(manifest.name, '协同编辑台');
assert.deepEqual(manifest.agent, { observe: true, tasks: true, targets: true, companions: true, hostTools: ['history','control'] });
assert.deepEqual(manifest.mcpApps.ui.tools.flow_interaction_detail.visibility, ['app']);
assert.deepEqual(manifest.mcpApps.ui.tools.flow_interaction_answer.visibility, ['app']);
assert.ok(manifest.tools.some((t) => t.name === 'flow_interaction_detail'));
assert.ok(manifest.tools.some((t) => t.name === 'flow_interaction_answer'));

// 2. Summary noise cleanup: queue IDs, worker_id, orphaned parens & punctuation
assert.equal(sanitizeHumanText('已完成终版核对（，队列 ID ybohzg6o46fiofvf2haustu5）'), '已完成终版核对');
assert.equal(sanitizeHumanText('已收到指令，队列 ID abc1234567，正在核对'), '已收到指令，正在核对');
assert.equal(sanitizeHumanText('任务已提交 (queue_id=q_987654, worker_id=w_123456)'), '任务已提交');
assert.equal(sanitizeHumanText('核查完毕（队列ID：m9876543210）'), '核查完毕');
assert.ok(!sanitizeHumanText('已归档（，队列 ID ybohzg6o46fiofvf2haustu5）').includes('ybohzg6o'));

// 3. Graceful degradation on older host without cindy.companions
{
  const legacyEngine = createFlowEngine({ cindy: { host: { async call() { return { structuredContent: { sessions: [], messages: [] } }; } } } });
  const d = await legacyEngine.handleFlowInteractionDetail({ companionId: 'c1', interactionRef: 'r1' });
  assert.equal(d.ok, true);
  assert.equal(d.payload.ok, false);
  assert.equal(d.payload.errorCode, 'UNSUPPORTED_CAPABILITY');
  const a = await legacyEngine.handleFlowInteractionAnswer({ companionId: 'c1', interactionRef: 'r1', answer: { kind: 'permission', decision: 'deny' } });
  assert.equal(a.ok, true);
  assert.equal(a.payload.ok, false);
  assert.equal(a.payload.errorCode, 'UNSUPPORTED_CAPABILITY');
}

// 4. Companion watch, heartbeat debounce, node attachment, detail & all answer/error branches
{
  let listCalls = 0;
  let watchCalls = 0;
  const openCalls = [];
  const answerCalls = [];
  let companionInteractions = [
    { ref: 'ref-perm-allow', kind: 'permission', title: 'run_command' },
    { ref: 'ref-q1', kind: 'question', title: '确认导出清晰度' },
  ];
  let nextAnswerError = null;
  let nextAnswerResult = { answered: true };
  let detailByRef = {
    'ref-perm-allow': {
      kind: 'permission',
      action: 'command',
      tool: 'run_command',
      subject: 'npm test',
      preview: 'npm test -- --reporter=spec',
      allowHere: true,
    },
    'ref-perm-cindy': {
      kind: 'permission',
      action: 'file-write',
      tool: 'write_file',
      subject: 'docs/report.md',
      preview: 'Write docs/report.md',
      allowHere: false,
    },
    'ref-plan': {
      kind: 'plan',
      plan: '1. 备份旧版\n2. 更新文案并执行测试',
      truncated: false,
      allowHere: true,
    },
    'ref-q1': {
      kind: 'question',
      questions: [
        {
          header: '画质选择',
          question: '请选择本次导出画质',
          multiSelect: false,
          options: [
            { label: '1080p 标准', description: '体积小，发送快' },
            { label: '4K 高清', description: '适合大屏审片' },
          ],
        },
      ],
    },
    'ref-other': {
      kind: 'other',
      title: '插件更新确认',
    },
  };

  const leadSid = '11111111-1111-1111-1111-111111111111';
  const partnerSid = '22222222-2222-2222-2222-222222222222';
  const childTicketSid = '33333333-3333-3333-3333-333333333333';

  const engine = createFlowEngine({
    cindy: {
      companions: {
        async watch() {
          watchCalls += 1;
          return { subscriptionId: 'sub-comp-1' };
        },
        async list() {
          listCalls += 1;
          return {
            companions: [
              {
                id: 'comp-visual',
                name: '视觉伙伴',
                status: companionInteractions.length ? 'awaiting' : 'idle',
                activity: { phase: companionInteractions.length ? 'needs-interaction' : 'idle' },
                interactions: [...companionInteractions],
              },
            ],
          };
        },
        async interaction({ companionId, interactionRef }) {
          if (!detailByRef[interactionRef]) {
            throw Object.assign(new Error('gone'), { code: 'TARGET_UNAVAILABLE' });
          }
          return { interaction: detailByRef[interactionRef] };
        },
        async answer(payload) {
          answerCalls.push(payload);
          if (nextAnswerError) {
            const err = nextAnswerError;
            nextAnswerError = null;
            throw err;
          }
          if (nextAnswerResult.answered) {
            companionInteractions = companionInteractions.filter((x) => x.ref !== payload.interactionRef);
          }
          return nextAnswerResult;
        },
        async open(payload) {
          openCalls.push(payload);
          return { opened: true };
        },
      },
      host: {
        async call(_, tool, args) {
          if (tool === 'list_sessions') {
            return {
              structuredContent: {
                sessions: [
                  { id: leadSid, title: '主控任务', orcaRole: 'lead', status: 'active' },
                  { id: partnerSid, title: '视觉伙伴', source: 'bot', companion: { role: 'canonical', id: 'comp-visual' }, status: 'active' },
                  { id: childTicketSid, title: '子工单核查', parentSessionId: partnerSid, status: 'active', phase: 'waiting-permission' },
                ],
              },
            };
          }
          if (tool === 'get_chat_history' && args.session_ids?.[0] === leadSid) {
            return {
              structuredContent: {
                messages: [
                  { id: 'u1', role: 'user', createdAt: '2026-12-29T10:00:00Z', content: '请视觉伙伴核查封面' },
                  { id: 't1', role: 'tool_use', toolUseId: 'tu1', createdAt: '2026-12-29T10:00:02Z', content: { name: 'send_to_session', input: { target_session_id: partnerSid, title: '视觉伙伴', message: '核查封面' } } },
                  { id: 'tr1', role: 'tool_result', toolUseId: 'tu1', createdAt: '2026-12-29T10:00:03Z', content: JSON.stringify({ target_session_id: partnerSid, target_title: '视觉伙伴' }) },
                ],
              },
            };
          }
          if (tool === 'get_task_digest') {
            return { structuredContent: { phase: 'idle', title: args.session_id === partnerSid ? '视觉伙伴' : '主控任务' } };
          }
          return { structuredContent: { messages: [] } };
        },
      },
    },
  });

  // Cold snapshot starts watch + list once and attaches pendingInteractions onto companion node
  const snap1 = await engine.handleFlowSnapshot({ sessionId: leadSid, forceRefresh: true, locale: 'zh-CN' });
  assert.equal(watchCalls, 1);
  assert.equal(listCalls, 1);
  const partnerNode = snap1.payload.workers.find((w) => w.sessionId === partnerSid);
  assert.ok(partnerNode, 'Partner node must be on main canvas');
  assert.equal(partnerNode.phase, 'waiting', 'Node with pendingInteractions must elevate to waiting');
  assert.equal(partnerNode.pendingInteractions.length, 2);
  assert.equal(partnerNode.pendingInteractions[0].companionId, 'comp-visual');

  // Heartbeat notification must be coalesced/debounced (no immediate list call)
  engine.handleCompanionsChanged({ type: 'companions-changed', subscriptionId: 'sub-comp-1', seq: 2, reason: 'heartbeat' });
  assert.equal(listCalls, 1, 'Pure heartbeat must NOT immediately call companions.list()');

  // Real change notification immediately refreshes list
  engine.handleCompanionsChanged({ type: 'companions-changed', subscriptionId: 'sub-comp-1', seq: 3 });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(listCalls, 2, 'Non-heartbeat companions-changed must immediately refresh companions');

  // Detail: permission allowHere true/false, plan, question, other
  const dPerm = await engine.handleFlowInteractionDetail({ companionId: 'comp-visual', interactionRef: 'ref-perm-allow' });
  assert.equal(dPerm.payload.ok, true);
  assert.equal(dPerm.payload.interaction.kind, 'permission');
  assert.equal(dPerm.payload.interaction.allowHere, true);

  const dPermFalse = await engine.handleFlowInteractionDetail({ companionId: 'comp-visual', interactionRef: 'ref-perm-cindy' });
  assert.equal(dPermFalse.payload.interaction.allowHere, false);

  const dPlan = await engine.handleFlowInteractionDetail({ companionId: 'comp-visual', interactionRef: 'ref-plan' });
  assert.equal(dPlan.payload.interaction.kind, 'plan');
  assert.equal(dPlan.payload.interaction.allowHere, true);

  const dQ = await engine.handleFlowInteractionDetail({ companionId: 'comp-visual', interactionRef: 'ref-q1' });
  assert.equal(dQ.payload.interaction.kind, 'question');
  assert.equal(dQ.payload.interaction.questions[0].options.length, 2);

  const dOther = await engine.handleFlowInteractionDetail({ companionId: 'comp-visual', interactionRef: 'ref-other' });
  assert.equal(dOther.payload.interaction.kind, 'other');

  // Answer: other / openInCindy routes to companions.open
  const aOpen = await engine.handleFlowInteractionAnswer({ companionId: 'comp-visual', interactionRef: 'ref-other', openInCindy: true });
  assert.equal(aOpen.payload.ok, true);
  assert.equal(aOpen.payload.opened, true);
  assert.deepEqual(openCalls.at(-1), { companionId: 'comp-visual', interactionRef: 'ref-other' });

  // Answer: ALLOW_IN_CINDY returns allowInCindy:true guidance
  nextAnswerError = Object.assign(new Error('Must allow in Cindy'), { code: 'ALLOW_IN_CINDY' });
  const aAllowCindy = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-perm-cindy',
    answer: { kind: 'permission', decision: 'allow' },
  });
  assert.equal(aAllowCindy.payload.ok, false);
  assert.equal(aAllowCindy.payload.errorCode, 'ALLOW_IN_CINDY');
  assert.equal(aAllowCindy.payload.allowInCindy, true);

  // Answer: TASK_BUSY
  nextAnswerError = Object.assign(new Error('Busy'), { code: 'TASK_BUSY' });
  const aBusy = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-perm-allow',
    answer: { kind: 'permission', decision: 'allow' },
  });
  assert.equal(aBusy.payload.errorCode, 'TASK_BUSY');

  // Answer: user cancels native confirm dialog -> { answered: false, cancelled: true }
  nextAnswerResult = { answered: false };
  const aCancel = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-perm-allow',
    answer: { kind: 'permission', decision: 'allow' },
  });
  assert.equal(aCancel.payload.ok, true);
  assert.equal(aCancel.payload.answered, false);
  assert.equal(aCancel.payload.cancelled, true);

  // Answer: permission allow succeeds -> prunes ref-perm-allow
  nextAnswerResult = { answered: true };
  const aAllow = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-perm-allow',
    answer: { kind: 'permission', decision: 'allow' },
  });
  assert.equal(aAllow.payload.ok, true);
  assert.equal(aAllow.payload.answered, true);
  assert.deepEqual(answerCalls.at(-1).answer, { kind: 'permission', decision: 'allow' });

  // Answer: plan deny with feedback
  const aPlanDeny = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-plan',
    answer: { kind: 'plan', decision: 'deny', feedback: '请先补充回退步骤' },
  });
  assert.equal(aPlanDeny.payload.answered, true);
  assert.deepEqual(answerCalls.at(-1).answer, { kind: 'plan', decision: 'deny', feedback: '请先补充回退步骤' });

  // Answer: question missing answer -> INVALID_PARAMS
  const aQBad = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-q1',
    answer: { kind: 'question', answers: [{ choices: [] }] },
  });
  assert.equal(aQBad.payload.errorCode, 'INVALID_PARAMS');

  // Answer: question valid answer
  const aQOk = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-q1',
    answer: { kind: 'question', answers: [{ choices: ['4K 高清'], text: '保留字幕轨' }] },
  });
  assert.equal(aQOk.payload.answered, true);
  assert.deepEqual(answerCalls.at(-1).answer, { kind: 'question', answers: [{ choices: ['4K 高清'], text: '保留字幕轨' }] });

  // Answer: TARGET_UNAVAILABLE clears stale interaction
  nextAnswerError = Object.assign(new Error('gone'), { code: 'TARGET_UNAVAILABLE' });
  const aGone = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-stale',
    answer: { kind: 'permission', decision: 'deny' },
  });
  assert.equal(aGone.payload.errorCode, 'TARGET_UNAVAILABLE');
  assert.equal(aGone.payload.cleared, true);

  // Answer: PERMISSION_DENIED stops future calls without looping
  const callsBeforeDenied = answerCalls.length;
  nextAnswerError = Object.assign(new Error('denied'), { code: 'PERMISSION_DENIED' });
  const aDenied1 = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-x',
    answer: { kind: 'permission', decision: 'deny' },
  });
  assert.equal(aDenied1.payload.errorCode, 'PERMISSION_DENIED');
  const aDenied2 = await engine.handleFlowInteractionAnswer({
    companionId: 'comp-visual',
    interactionRef: 'ref-x',
    answer: { kind: 'permission', decision: 'deny' },
  });
  assert.equal(aDenied2.payload.errorCode, 'PERMISSION_DENIED');
  assert.equal(answerCalls.length, callsBeforeDenied + 1, 'PERMISSION_DENIED must never loop/retry host call');
}

// 5. Built studio.html includes circular corner seal & in-place approval card hooks
const builtHtml = fs.readFileSync(new URL('../plugin/ui/studio.html', import.meta.url), 'utf8');
assert.ok(builtHtml.includes('wf-approve-seal'), 'Built UI must include circular corner seal class');
assert.ok(builtHtml.includes('open-approval'), 'Built UI must wire corner seal click action');
assert.ok(builtHtml.includes('wf-approval-card'), 'Built UI must include in-place approval card');
assert.ok(builtHtml.includes('flow_interaction_detail') && builtHtml.includes('flow_interaction_answer'), 'Built UI must invoke companion interaction tools');

console.log('3.10.1 COMPANION APPROVAL PASSED: manifest, queue-ID cleanup, legacy fallback, watch/heartbeat, detail/answer & all error codes');
