import {createCardActivity} from './cardActivity.js';
import {menuRoots,excluded,listed,scheduled,ownerId,allowedTaskSource} from './inbox.js';
import { createCanvasState } from './canvasState.js';
import { parseWorkerTitle } from './workerName.js';
import { safeBase, toolInput, visibleText } from './feedText.js';
import { createOverview, dispatchSource } from './overview.js';
// Real-time Orca & Subagent Workflow Backend Engine for Sidecar Studio v3.0.0.
// Runs inside Cindy plugin sandbox main.js (and supports dependency injection for Node tests).

import { completionTree, completionReceipt } from './completion.js';
import {
  buildNodeCardSummary,
  buildNodeHumanSummary,
  buildNodeShortStatus,
  classifyNodeStage,
  clipChars,
  extractDocPathsFromText,
  formatModelDisplay,
  humanizeToolAction,
  sanitizeHumanText,
  shortToolKey,
} from './humanizer.js';

const ORCA_ACTIONS = new Set([
  'start_team', 'end_team', 'create_worker', 'create_workers',
  'send_to_worker', 'interrupt_worker', 'stop_worker', 'cancel_worker', 'kill_worker',
  'list_workers', 'read_worker',
  'worker_status', 'update_worker', 'set_worker_runtime', 'get_workspace_info',
  'archive_worker', 'delete_worker', 'remove_worker',
  'get_worker_queue_status', 'update_queued_message', 'cancel_queued_message', 'merge_queued_messages',
]);

const SUBAGENT_ACTIONS = new Set([
  'invoke_subagent', 'send_message', 'spawn_agent', 'Agent', 'Task',
]);

const FLOW_PRESETS_KV_KEY = 'studioFlowTeamPresets';
const FLOW_ROLES_KV_KEY = 'studioFlowPersonalRoles';

const DIGEST_TTL_MS = 6000;
const SESSION_INDEX_TTL_MS = 12000;
const WORKER_ACT_ACTIVE_TTL_MS = 5000;
const WORKER_ACT_IDLE_TTL_MS = 30000;
const LIVE_POLL_BYPASS_MS = 12000;
const REMOTE_LIVE_POLL_BYPASS_MS = 6000;
const FEED_IDLE_CACHE_TTL_MS = 6000;
const RECENT_ARCHIVE_GRACE_MS = 3 * 60 * 1000;
const CROSS_SESSION_GRACE_MS = 15 * 60 * 1000;
const INBOX_IDLE_WRAP_MS = 24 * 3600 * 1000;
const MAX_STANDALONE_HISTORY_MESSAGES = 2000;
const MAX_STANDALONE_HISTORY_PAGES = Math.ceil(MAX_STANDALONE_HISTORY_MESSAGES / 120);
const MAX_ACTIVE_ENRICH_CONCURRENCY = 6;
const INDEX_BACKOFF_STEPS_MS = [2000, 4000, 8000, 15000];
const SESSION_INDEX_PAGE_LIMIT = 200;
const MAX_SESSION_INDEX_PAGES = 50;
const MAX_REMOTE_SWITCHER_PAGES = 10;
const MAX_BACKFILL_CHILDREN = 24;
const MAX_TURN_COUNT_PAGES = 12;
const MAX_TREE_NODES = 2000;

export const DEFAULT_FLOW_PRESETS = [
  {
    id: 'agile-trio',
    name: '研发协同三人组',
    description: '开发实现 → 独立测试 → 代码审查轻量闭环，适合功能开发与快速迭代。',
    builtin: true,
    roles: [
      { id: 'developer', role: '开发', label: 'developer', prompt: '承接具体功能开发与自测修复，完成后按改动清单和验证结果向主控汇报。' },
      { id: 'tester', role: '测试', label: 'tester', prompt: '独立验证功能闭环与边界异常，编写并运行自动化测试，发现问题给出清晰复现与打回建议。' },
      { id: 'reviewer', role: '审查', label: 'reviewer', prompt: '只读核查代码质量、安全边界与需求一致性，给出明确通过或需修改结论。' },
    ],
  },
  {
    id: 'content-studio',
    name: '内容与影视制作组',
    description: '策划/分镜 → 文案撰写 → 审校核查并行推进，适合专题稿件与短片制片。',
    builtin: true,
    roles: [
      { id: 'planner', role: '策划分镜', label: 'planner', prompt: '梳理结构方案与画面定调，给出清晰备选方向供拍板。' },
      { id: 'writer', role: '文案撰写', label: 'writer', prompt: '按确认方向撰写正文、标题与配套说明，保持自然人话风格。' },
      { id: 'checker', role: '逻辑核查', label: 'checker', prompt: '只读复核事实、时间线与细节一致性，标出需修正项或签发通过。' },
    ],
  },
  {
    id: 'doc-review-duo',
    name: '公文与材料复核组',
    description: '主笔撰写 → 格式与数据校审双人协作，产出直接进「文档」页签审改。',
    builtin: true,
    roles: [
      { id: 'drafter', role: '材料主笔', label: 'drafter', prompt: '按要求起草或修订正式文档，保留清晰结构与准确数据。' },
      { id: 'proofreader', role: '格式校审', label: 'proofreader', prompt: '逐项核对格式规范、口径一致与算术加总，标出修正项或确认可定稿。' },
    ],
  },
];

function safeJsonParse(str) {
  if (typeof str !== 'string') return null;
  try {
    return JSON.parse(str);
  } catch {
    return null;
  }
}

export function parseScopedSessionId(input) {
  if (typeof input !== 'string') return { scopedId: '', deviceId: null, rawSessionId: '', isRemote: false };
  const trimmed = input.trim();
  if (!trimmed) return { scopedId: '', deviceId: null, rawSessionId: '', isRemote: false };
  const idx = trimmed.indexOf('::');
  if (idx > 0 && idx < trimmed.length - 2) {
    const deviceId = trimmed.slice(0, idx).trim();
    const rawSessionId = trimmed.slice(idx + 2).trim();
    return { scopedId: `${deviceId}::${rawSessionId}`, deviceId, rawSessionId, isRemote: true };
  }
  return { scopedId: trimmed, deviceId: null, rawSessionId: trimmed, isRemote: false };
}

export function scopeSessionId(deviceId, rawSessionId) {
  const raw = parseScopedSessionId(rawSessionId).rawSessionId;
  if (!raw) return '';
  return deviceId ? `${deviceId}::${raw}` : raw;
}

const SESSION_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;

export function buildSessionUrl(sessionId, deviceId, ...candidates) {
  const parsed = parseScopedSessionId(sessionId);
  const raw = parsed.rawSessionId;
  const dev = parsed.deviceId || deviceId || '';
  if (!SESSION_SEGMENT.test(raw) || (dev && !SESSION_SEGMENT.test(dev))) return '';
  const target = dev && dev !== 'local' ? dev : '';
  for (const url of candidates) {
    if (typeof url !== 'string') continue;
    const match = /^cindy:\/\/session\/([A-Za-z0-9_-]{1,128})(?:\?((?:device|message)=[A-Za-z0-9_-]{1,128}(?:&(?:device|message)=[A-Za-z0-9_-]{1,128})?))?$/.exec(url);
    if (!match || match[1] !== raw) continue;
    const pairs = match[2]?.split('&').map(x => x.split('=')) || [];
    const params = Object.fromEntries(pairs);
    if (Object.keys(params).length !== pairs.length || params.device === 'local') continue;
    if ((params.device || '') === target) return url;
  }
  return 'cindy://session/' + raw + (target ? '?device=' + target : '');
}

function isSessionIdLike(v) {
  if (typeof v !== 'string') return false;
  const raw = parseScopedSessionId(v).rawSessionId;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw)
    || /^[a-z0-9_-]{20,}$/i.test(raw);
}

function parseTimestampMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return ms;
  }
  return 0;
}

function unpackHostCall(raw) {
  if (!raw) return { ok: false, data: null, error: 'Empty host response' };
  if (raw.isError) {
    const text = raw.content?.find((b) => b?.type === 'text')?.text || 'Host call failed';
    return { ok: false, data: null, error: text, errorCode: (raw.structuredContent || safeJsonParse(text))?.errorCode };
  }
  if (raw.structuredContent && typeof raw.structuredContent === 'object') {
    return { ok: true, data: raw.structuredContent };
  }
  const text = raw.content?.find((b) => b?.type === 'text')?.text || '';
  if (!text) return { ok: true, data: {} };
  const parsed = safeJsonParse(text);
  return { ok: true, data: parsed && typeof parsed === 'object' ? parsed : { rawText: text } };
}

function mapPhaseString(phase) {
  const p = String(phase || '').toLowerCase().trim();
  if (p === 'running' || p === 'working' || p === 'streaming' || p === 'active' || p === 'provisioning') return 'running';
  if (p === 'queued' || p === 'pending' || p === 'enqueued') return 'queued';
  if (p === 'waiting-permission' || p === 'waiting-answer' || p === 'waiting' || p === 'approval' || p === 'needs-interaction' || p === 'awaiting') return 'waiting';
  if (p === 'interrupted' || p === 'cancelled' || p === 'canceled' || p === 'aborted') return 'interrupted';
  if (p === 'stopped' || p === 'halted' || p === 'terminated' || p === 'paused') return 'stopped';
  if (p === 'error' || p === 'failed' || p === 'errored' || p === 'usage-limit') return 'error';
  if (p === 'needs_fix' || p === 'needs-fix' || p === 'rework' || p === 'changes_requested' || p === 'changes-requested' || p === 'rejected') return 'needs_fix';
  if (p === 'done' || p === 'completed' || p === 'finished' || p === 'succeeded') return 'done';
  if (p === 'idle' || p === 'ready') return 'idle';
  return '';
}

function extractExplicitReviewStatusFromRecord(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const act = rec.activity && typeof rec.activity === 'object' ? rec.activity : null;
  const candidates = [
    rec.reviewStatus,
    rec.review_status,
    act?.reviewStatus,
    act?.review_status,
    act?.phase,
    act?.status,
    rec.phase,
    rec.status,
  ];
  for (const raw of candidates) {
    const s = String(raw || '').toLowerCase().trim();
    if (!s) continue;
    if (s === 'rejected') return 'rejected';
    if (s === 'needs_fix' || s === 'needs-fix' || s === 'rework' || s === 'changes_requested' || s === 'changes-requested') return 'needs_fix';
    if (s === 'passed' || s === 'approved') return 'passed';
  }
  return '';
}

function extractExplicitPhaseFromRecord(rec) {
  if (!rec || typeof rec !== 'object') return '';
  const act = rec.activity && typeof rec.activity === 'object' ? rec.activity : null;
  const fromAct = mapPhaseString(act?.phase || act?.status || '');
  if (fromAct) return fromAct;
  const fromPhase = mapPhaseString(rec.phase || '');
  if (fromPhase) return fromPhase;
  // Never confuse session lifecycle status="active" (meaning unarchived) with runtime phase="running".
  const st = String(rec.status || '').toLowerCase().trim();
  if (st && st !== 'active') {
    return mapPhaseString(st);
  }
  return '';
}

function normalizePhase(rawPhase, liveStateEntry) {
  if (liveStateEntry && liveStateEntry.state) {
    const norm = extractExplicitPhaseFromRecord(liveStateEntry.state);
    if (norm) return norm;
  }
  return mapPhaseString(rawPhase) || 'idle';
}

function normalizeExplicitOutcome(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'failed' || s === 'error' || s === 'errored') return 'failed';
  if (s === 'cancelled' || s === 'canceled' || s === 'aborted') return 'cancelled';
  if (s === 'interrupted') return 'interrupted';
  if (s === 'succeeded' || s === 'done' || s === 'completed' || s === 'finished' || s === 'ok' || s === 'passed') return 'succeeded';
  return null;
}

function stripQuotedSpansForVerdict(line) {
  return String(line || '')
    .replace(/「[^」]*」|『[^』]*』|《[^》]*》|“[^”]*”|‘[^’]*’|"[^"]*"|`[^`]*`/g, ' ')
    .replace(/（[^）]*）|\([^)]*\)/g, ' ');
}

const ZERO_OR_NEGATED_VALUE_RE = /^(?:0+(?:\s*(?:条|项|个|处|例|篇|份|次|件|篇笔记|条笔记))?(?:\s|$|[，,。；;、）)])|(?:均)?无(?:\s|$|[，,。；;、）)项条个处例篇份笔])|(?:没有|暂无|不存在|未发现)(?:\s|$|[，,。；;、）)项条个处例篇份]|问题|异常|笔记)|状态正常|全部正常|均正常|已清零|为\s*0\b)/i;
const LINE_NEGATION_RE = /(?:均无|无(?:未通过|不通过|需修复|待修复|待返修|异常|问题|笔记)|(?:未发现|没有|暂无|不存在)(?:需修复|待修复|待返修|未通过|不通过|问题|异常)?|(?:^|[\s，,；;（(])0+\s*(?:条|项|个|处|例|篇|份|次|件)|状态正常|全部正常|均正常)/i;

function classifyReportReview(text, receiptStatus = '', explicitReview = '') {
  const rev = String(explicitReview || '').toLowerCase().trim();
  if (rev === 'passed' || rev === 'approved') return 'passed';
  if (rev === 'needs_fix' || rev === 'needs-fix' || rev === 'rework' || rev === 'changes_requested' || rev === 'changes-requested') return 'needs_fix';
  if (rev === 'rejected') return 'rejected';

  const st = String(receiptStatus || '').toLowerCase().trim();
  if (st === 'rejected') return 'rejected';
  if (st === 'needs_fix' || st === 'needs-fix' || st === 'rework' || st === 'changes_requested' || st === 'changes-requested') return 'needs_fix';
  if (st === 'passed' || st === 'approved') return 'passed';

  const head = String(text || '').slice(0, 500);
  const lines = head.split(/\r?\n/);
  let foundNeedsFix = false;
  let foundPassed = false;

  for (const rawLine of lines) {
    const line = String(rawLine || '').trim();
    if (!line) continue;

    // 1) Explicit verdict label line: e.g. "验收结论：未通过", "**审查结论**：待返修", "复审结论：驳回"
    const conclMatch = line.match(/^(?:[#>*\-•]+\s*)*(?:\*{1,2}|__)?(?:复审|最终|审查|复查|验收)?结论(?:\*{1,2}|__)?\s*[：:]\s*(?:\*{1,2}|__|`|[「『“"])?\s*(.+)$/);
    if (conclMatch) {
      const val = conclMatch[1].trim();
      if (/^(?:驳回|拒绝|否决|REJECTED\b)/i.test(val)) return 'rejected';
      if (/^(?:需修复|待修复|待返修|不通过|未通过|打回|CHANGES_REQUESTED\b)/i.test(val)) return 'needs_fix';
      if (/^(?:通过|验收通过|审查通过|批准|PASSED\b|APPROVED\b|LGTM\b)/i.test(val)) foundPassed = true;
      continue;
    }

    // 2) Explicit bracketed verdict header at line start: e.g. "【验收未通过】", "[需修复]"
    const bracketMatch = line.match(/^(?:[#>*\-•]+\s*)*[【\[]\s*(?:(?:复审|最终|审查|复查|验收)\s*)?(驳回|拒绝|否决|REJECTED|需修复|待修复|待返修|不通过|未通过|打回返修|CHANGES_REQUESTED)\s*[】\]]/i);
    if (bracketMatch) {
      if (/^(?:驳回|拒绝|否决|REJECTED)$/i.test(bracketMatch[1])) return 'rejected';
      foundNeedsFix = true;
      continue;
    }

    // 3) Standalone line-start verdict after stripping quoted UI labels and parenthetical notes
    const cleaned = stripQuotedSpansForVerdict(line).replace(/^(?:[#>*\-•]+\s*)+/, '').trim();
    if (!cleaned) continue;
    if (/^(?:\*{1,2}|__)?REJECTED(?:\*{1,2}|__)?(?:\s*[：:,\-—–!]|$)/i.test(cleaned)) {
      return 'rejected';
    }
    if (/^(?:\*{1,2}|__)?CHANGES_REQUESTED(?:\*{1,2}|__)?(?:\s*[：:,\-—–!]|$)/i.test(cleaned)) {
      foundNeedsFix = true;
      continue;
    }
    const zhMatch = cleaned.match(/^(?:\*{1,2}|__)?(?:(?:复审|最终|审查|复查|验收)?(?:需修复|待修复|待返修|打回返修)|(?:复审|最终|审查|复查|验收)?(?:不通过|未通过))(?:\*{1,2}|__)?(?:\s*([：:])\s*(.*)|(?:\s*[，,。!！]|$))/);
    if (zhMatch) {
      if (zhMatch[1]) {
        const afterColon = (zhMatch[2] || '').trim();
        if (afterColon && ZERO_OR_NEGATED_VALUE_RE.test(afterColon)) continue;
        foundNeedsFix = true;
      } else if (!LINE_NEGATION_RE.test(cleaned)) {
        foundNeedsFix = true;
      }
    }
  }

  if (foundNeedsFix) return 'needs_fix';
  if (foundPassed) return 'passed';
  return null;
}

function extractNormalizedToolCall(content) {
  if (!content || typeof content !== 'object') return null;
  const rawNames = [content.mcpToolName, content.toolName, content.name].filter((s) => typeof s === 'string' && s.trim());
  if (rawNames.length === 0) return null;

  let input = content.input && typeof content.input === 'object' ? content.input : {};
  let channel = null;
  let action = null;

  for (const raw of rawNames) {
    const trimmed = raw.trim();
    if (/(?:^|[:_/.])cindy_orca[:_/.]+(?:run_tool|call_tool)$/i.test(trimmed) || /^(?:run_tool|call_tool)$/.test(trimmed)) {
      const innerName = typeof input.name === 'string' ? input.name.trim() : '';
      if (ORCA_ACTIONS.has(innerName)) {
        channel = 'orca';
        action = innerName;
        input = input.args && typeof input.args === 'object' ? input.args :
          (input.arguments && typeof input.arguments === 'object' ? input.arguments : {});
        break;
      }
    }
    const orcaMatch = trimmed.match(/(?:^|[:_/.])cindy_orca(?:[:_/.]+|__+)([a-z0-9_]+)$/i);
    if (orcaMatch && ORCA_ACTIONS.has(orcaMatch[1])) {
      channel = 'orca';
      action = orcaMatch[1];
      break;
    }
    if (ORCA_ACTIONS.has(trimmed)) {
      channel = 'orca';
      action = trimmed;
      break;
    }
    // Independent ticket / cross-session dispatch via cindy_helper call_tool / run_tool or direct send_to_session
    if (/(?:^|[:_/.])cindy_helper(?:[:_/.]+|__+)(?:call_tool|run_tool)$/i.test(trimmed) || trimmed === 'call_tool' || trimmed === 'run_tool') {
      const innerName = typeof input.name === 'string' ? input.name.trim() : '';
      if (innerName === 'send_to_session') {
        channel = 'session';
        action = 'send_to_session';
        const innerArgs = (input.args && typeof input.args === 'object')
          ? input.args
          : ((input.arguments && typeof input.arguments === 'object') ? input.arguments : {});
        input = innerArgs;
        break;
      }
    }
    if (/(?:^|[:_/.]|__)send_to_session$/i.test(trimmed)) {
      channel = 'session';
      action = 'send_to_session';
      break;
    }
    // Dynamic multi-agent workflow script
    if (/(?:^|[:_/.]|__)run_workflow$/i.test(trimmed)) {
      channel = 'workflow';
      action = 'run_workflow';
      break;
    }
    // Swarm worker spawn
    if (/(?:^|[:_/.]|__)swarm$/i.test(trimmed)) {
      if (String(input.action || '').toLowerCase() === 'add') {
        channel = 'swarm';
        action = 'add';
        break;
      }
      return null;
    }
    const lastSeg = trimmed.split(/[:/]/).pop();
    if (SUBAGENT_ACTIONS.has(trimmed) || SUBAGENT_ACTIONS.has(lastSeg)) {
      channel = 'subagent';
      action = SUBAGENT_ACTIONS.has(trimmed) ? trimmed : lastSeg;
      break;
    }
  }
  if (!channel || !action) return null;
  return { channel, action, input, rawName: rawNames[0] };
}

function parseToolResultPayload(content) {
  if (!content) return null;
  if (Array.isArray(content)) return parseToolResultPayload({ content });
  if (typeof content === 'object') {
    if (content.structuredContent) return content.structuredContent;
    if (content.output && typeof content.output === 'object') return parseToolResultPayload(content.output);
    if (typeof content.output === 'string') {
      const parsed = safeJsonParse(content.output);
      return parsed && typeof parsed === 'object' ? parseToolResultPayload(parsed) : { text: content.output };
    }
    if (Array.isArray(content.content)) {
      const text = content.content.filter((b) => b && b.type === 'text').map((b) => b.text).join('\n');
      return safeJsonParse(text) || { text };
    }
    return content;
  }
  if (typeof content === 'string') return safeJsonParse(content) || { text: content };
  return null;
}

function isCompactedToolResult(resMsg, payload) {
  return resMsg?.content?.type === 'tool_result_compacted' || payload?.type === 'tool_result_compacted';
}

function extractWorkerRecordFields(rec) {
  if (!rec || typeof rec !== 'object') return null;
  const rawSid = rec.session_id || rec.sessionId || rec.target_session_id || rec.worker_session_id || '';
  const sessionId = isSessionIdLike(rawSid) ? parseScopedSessionId(rawSid).rawSessionId : '';
  const workerId = typeof rec.worker_id === 'string'
    ? rec.worker_id.trim()
    : (typeof rec.workerId === 'string' ? rec.workerId.trim() : '');
  const role = typeof rec.role === 'string' ? rec.role.trim() : '';
  const label = typeof rec.label === 'string' ? rec.label.trim() : '';
  const title = typeof rec.title === 'string' ? rec.title.trim() : '';
  const status = typeof rec.status === 'string' ? rec.status.trim().toLowerCase() : '';
  const model = typeof rec.model === 'string'
    ? rec.model.trim()
    : (typeof rec.current_route?.model === 'string' ? rec.current_route.model.trim() : '');
  return { sessionId, workerId, role, label, title, status, model };
}

function flowStamp(text) {
  const body = String(text || '').replace(/^\[From Orca Worker[^\]\n]+\]\s*/i, '').trimStart();
  const match = /^\[flow ([^\s\[\]]{1,64})(?: (handoff|return) ([A-Za-z0-9_.:-]{1,64}))?\](?=\s|$)/u.exec(body);
  if (!match) return null;
  return { feature: match[1], kind: match[2] || '', ref: match[3] || '' };
}

function structuredReceiptStatus(msg) {
  return msg?.agentMeta?.receipt_status || msg?.agentMeta?.origin?.receipt_status || msg?.content?.receipt_status;
}

function extractWorkerReportInfos(msg) {
  if (!msg || msg.role !== 'user') return [];
  const origin = msg.agentMeta && typeof msg.agentMeta === 'object' ? msg.agentMeta.origin : null;
  const contentObj = msg.content && typeof msg.content === 'object' ? msg.content : null;

  let text = '';
  if (typeof msg.content === 'string') text = msg.content;
  else if (contentObj) text = typeof contentObj.content === 'string' ? contentObj.content : (typeof contentObj.text === 'string' ? contentObj.text : '');

  const wireContent = msg.agentMeta?.agentFacingWireContent?.content;
  const wireText = typeof wireContent === 'string' ? wireContent : text;

  const batchMatch = wireText.match(/^\[Auto-bridged batch:\s*\d+\s*worker reports?\]\s*/i);
  if (batchMatch) {
    const body = wireText.slice(batchMatch[0].length);
    const segments = body.split(/\r?\n\s*---+\s*\r?\n/).map((s) => s.trim()).filter(Boolean);
    const parsedBatch = [];
    for (const seg of segments) {
      const hm = seg.match(/^\[From Orca Worker\s+([^\(\]\n]+?)(?:\s*\(worker_id:\s*([^)\s]+)\))?\]/i);
      if (!hm) continue;
      const rawWid = hm[2]?.trim() || '';
      parsedBatch.push({
        senderSessionId: '',
        workerId: rawWid,
        senderLabel: hm[1]?.trim() || '',
        text: seg,
        failed: /^(?:\[From Orca Worker[^\]\n]+\]\s*)?(?:FAILED\b|ERROR\b|任务失败|执行失败)/i.test(seg.trimStart()),
        stamp: flowStamp(seg),
      });
    }
    if (parsedBatch.length > 0) return parsedBatch;
  }

  const headerMatch = wireText.match(/^\[From Orca Worker\s+([^\(\]\n]+?)(?:\s*\(worker_id:\s*([^)\s]+)\))?\]/i);
  const isFromOrcaLead = Boolean(
    /^\[From Orca Lead\]/i.test((wireText || text || '').trimStart())
    || origin?.orcaRole === 'lead'
    || origin?.role === 'lead'
    || contentObj?.orcaSource === 'lead'
  );
  const isOrcaOrigin = origin && origin.kind === 'orca' && !isFromOrcaLead;
  const isOrcaContent = contentObj && contentObj.orcaSource === 'worker';
  if (isOrcaOrigin || isOrcaContent || headerMatch) {
    const rawSenderSid = (origin && typeof origin.senderSessionId === 'string' && origin.senderSessionId)
      || (contentObj && typeof contentObj.senderSessionId === 'string' && contentObj.senderSessionId)
      || '';
    const workerId = headerMatch?.[2]?.trim() || origin?.workerId || contentObj?.workerId || '';
    const senderSessionId = parseScopedSessionId(rawSenderSid).rawSessionId;
    const senderLabel = (origin && typeof origin.senderLabel === 'string' && origin.senderLabel.trim())
      || (headerMatch?.[1] ? headerMatch[1].trim() : '');
    const explicitStatus = String(
      structuredReceiptStatus(msg)
      || origin?.outcome
      || contentObj?.outcome
      || msg.agentMeta?.outcome
      || origin?.status
      || ''
    ).toLowerCase();
    const explicitReview = String(
      origin?.reviewStatus || origin?.review_status || contentObj?.reviewStatus || contentObj?.review_status || msg.agentMeta?.reviewStatus || msg.agentMeta?.review_status || ''
    ).toLowerCase();
    const failed = Boolean(msg.isError || contentObj?.isError)
      || ['failed', 'error'].includes(explicitStatus);
    const interrupted = ['interrupted', 'cancelled', 'canceled'].includes(explicitStatus);
    const blocked = explicitStatus === 'blocked';

    return [{
      senderSessionId,
      workerId,
      senderLabel,
      text: text || wireText,
      failed,
      interrupted,
      blocked,
      hasReceipt: true,
      receiptStatus: explicitStatus || (failed ? 'failed' : 'done'),
      reviewStatus: explicitReview || '',
      reportKind: 'worker',
      stamp: flowStamp(text) || flowStamp(wireText),
    }];
  }

  // Independent ticket / cross-session / partner report
  const receipt = (msg.agentMeta && typeof msg.agentMeta.dispatchReceipt === 'object' && msg.agentMeta.dispatchReceipt)
    || (origin && typeof origin.dispatchReceipt === 'object' && origin.dispatchReceipt)
    || null;
  const isSessionOrigin = Boolean(origin && (origin.kind === 'session' || origin.kind === 'ticket' || origin.kind === 'partner'));
  const combinedText = text || wireText || '';
  const partnerMatch = partnerHeader(combinedText) || partnerHeader(wireText);
  const receiptTextMatch = receiptHeader(combinedText);
  const statusField = structuredReceiptStatus(msg);

  if (isSessionOrigin || receipt || partnerMatch || receiptTextMatch || statusField) {
    const rawSenderSid = (origin && typeof origin.senderSessionId === 'string' && origin.senderSessionId)
      || (origin && typeof origin.sessionId === 'string' && origin.sessionId)
      || (receipt && typeof receipt.senderSessionId === 'string' && receipt.senderSessionId)
      || (receipt && typeof receipt.sessionId === 'string' && receipt.sessionId)
      || (contentObj && typeof contentObj.senderSessionId === 'string' && contentObj.senderSessionId)
      || '';
    const senderSessionId = parseScopedSessionId(rawSenderSid).rawSessionId;
    const senderLabel = (
      (origin && typeof origin.senderSessionTitle === 'string' && origin.senderSessionTitle.trim())
      || (origin && typeof origin.senderLabel === 'string' && origin.senderLabel.trim())
      || (origin && typeof origin.senderBotName === 'string' && origin.senderBotName.trim())
      || (origin && typeof origin.partnerName === 'string' && origin.partnerName.trim())
      || (receipt && typeof receipt.senderTitle === 'string' && receipt.senderTitle.trim())
      || (partnerMatch?.[1] ? partnerMatch[1].trim() : '')
    );
    const receiptStatus = String(
      receipt?.status || statusField || origin?.status || receiptTextMatch?.[1] || ''
    ).toLowerCase();
    const explicitReview = String(
      receipt?.reviewStatus || receipt?.review_status || origin?.reviewStatus || origin?.review_status || msg.agentMeta?.reviewStatus || msg.agentMeta?.review_status || ''
    ).toLowerCase();
    const failed = Boolean(msg.isError || contentObj?.isError) || receiptStatus === 'failed' || receiptStatus === 'error';
    const interrupted = ['interrupted', 'cancelled', 'canceled'].includes(receiptStatus);
    const blocked = receiptStatus === 'blocked';
    const displayText = (typeof msg.agentMeta?.displayText === 'string' && msg.agentMeta.displayText.trim())
      ? msg.agentMeta.displayText.trim()
      : ((typeof contentObj?.displayText === 'string' && contentObj.displayText.trim())
        ? contentObj.displayText.trim()
        : combinedText);
    return [{
      senderSessionId,
      workerId: senderSessionId || '',
      senderLabel,
      text: displayText,
      failed,
      interrupted,
      blocked,
      hasReceipt: Boolean(receipt || receiptTextMatch || statusField),
      hasPartnerTag: Boolean(partnerMatch),
      receiptStatus: receiptStatus || (failed ? 'failed' : 'done'),
      reviewStatus: explicitReview || '',
      reportKind: 'session',
      stamp: flowStamp(displayText),
    }];
  }

  // Native subagent async callback report
  const isSubOrigin = Boolean(origin && (origin.kind === 'subagent' || origin.kind === 'agent'));
  const subHeaderMatch = combinedText.match(/^\[(?:From\s+)?Subagent\s+([^\(\]\n]+?)(?:\s*\((?:conversationId|id):\s*([^)\s]+)\))?\]/i);
  const subSenderRaw = (origin && (origin.conversationId || origin.senderSessionId || origin.subagentId))
    || msg.agentMeta?.senderConversationId
    || contentObj?.conversationId
    || subHeaderMatch?.[2]
    || '';
  if (isSubOrigin || subHeaderMatch || msg.agentMeta?.senderConversationId) {
    const subId = String(subSenderRaw || '').trim();
    const senderSessionId = isSessionIdLike(subId) ? parseScopedSessionId(subId).rawSessionId : '';
    const senderLabel = (origin?.senderLabel || origin?.role || subHeaderMatch?.[1] || '子任务').trim();
    const failed = Boolean(msg.isError || origin?.outcome === 'failed' || origin?.outcome === 'error');
    return [{
      senderSessionId,
      workerId: subId,
      senderLabel,
      text: combinedText,
      failed,
      blocked: false,
      receiptStatus: failed ? 'failed' : 'done',
      reportKind: 'subagent',
      stamp: null,
    }];
  }

  return [];
}

function extractResultText(payload) {
  if (!payload) return '';
  if (typeof payload === 'string') return payload.trim();
  if (typeof payload !== 'object') return '';
  const candidates = [
    payload.result,
    payload.output,
    payload.summary,
    payload.displayText,
    payload.text,
    payload.message,
    payload.error,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.trim()) return c.trim();
  }
  return '';
}

// Current Cindy stores the human's original text here as a string. Only
// structured envelopes describe automated, delegated or scheduled inputs.
function reviewEnvelope(meta) {
  const value = meta?.autoReviewUserText;
  return value !== null && typeof value === 'object' ? value : null;
}

function excludedTurn(msg) {
  if (msg?.role !== 'user') return true;
  const meta = msg.agentMeta;
  const origin = meta?.origin;
  const review = reviewEnvelope(meta);
  const body = typeof msg.content === 'string' ? msg.content : msg.content?.text || msg.content?.content || '';
  return Boolean(
    structuredReceiptStatus(msg) || meta?.dispatchReceipt || origin?.dispatchReceipt ||
    origin?.reportOutcome || origin?.reportSummary || meta?.senderConversationId ||
    meta?.scheduled || meta?.isScheduled || meta?.cron || meta?.timer ||
    ['scheduler','scheduled','cron','timer','subagent','agent','system','hook','automation'].includes(origin?.kind) ||
    review?.kind === 'scheduled-continuation' || review?.interrupted ||
    origin?.role === 'worker' || origin?.orcaRole === 'worker' || msg.content?.orcaSource === 'worker' ||
    receiptHeader(body) || /^\s*\[(?:From Orca Worker|(?:From )?Subagent|Auto-bridged|Scheduled|Cron|Timer|UI_ACTION_TRIGGER|System)\b/i.test(body)
  );
}

function isRealHumanUserMessage(msg) {
  if (excludedTurn(msg) || reviewEnvelope(msg.agentMeta) || extractWorkerReportInfos(msg).length) return false;
  const originKind = String(msg.agentMeta?.origin?.kind || '').toLowerCase();
  if (originKind && !['user', 'human', 'chat', 'im', 'feishu', 'wechat', 'discord', 'desktop', 'mobile'].includes(originKind)) return false;
  const body = typeof msg.content === 'string' ? msg.content : msg.content?.text || msg.content?.content || '';
  return msg.content?.orcaSource !== 'lead' && !/^\s*\[From Orca\b/i.test(body);
}

function isNodeWrappedUp(node, { lastRealUserTurnAt = 0, nowMs = Date.now(), protectedIds = null } = {}) {
  if (!node || node.kind === 'lead') return false;
  // Hard Rule 2 (Item 25): Any parent/ancestor with unfinished descendants in its subtree MUST NEVER wrap up!
  if (node.isCoordinating) return false;
  if (protectedIds && (protectedIds.has(node.id) || (node.sessionId && protectedIds.has(node.sessionId)) || (node.rawSessionId && protectedIds.has(node.rawSessionId)))) {
    return false;
  }
  const ts = Number(node.lastActivityAt || node.startedAt || 0);
  const isCollabPermanent = node.kind === 'worker'
    || Boolean(node.isNestedOrcaLead)
    || String(node.orcaRole || '').toLowerCase() === 'lead';
  const isIndependentSession = !isCollabPermanent && (
    node.kind === 'ticket'
    || (node.kind === 'session' && (Boolean(node.sessionIndexMatched) || Boolean(node.archived)) && !node.isCanonicalCompanion)
  );
  // Inbox mode (P2): an ordinary non-collab ticket explicitly marked done and silent >24h (even without a text receipt back)
  // must not be held on canvas forever by stale lastDispatchAt > lastReportAt.
  const isStaleCompletedInboxTicket = Boolean(
    isIndependentSession
    && !node.archived
    && !node.isCurrentSession
    && node.phase === 'done'
    && Number(node.queuedCount || 0) === 0
    && (!Array.isArray(node.pendingInteractions) || node.pendingInteractions.length === 0)
    && node.outcome !== 'failed'
    && node.outcome !== 'interrupted'
    && node.outcome !== 'cancelled'
    && node.reviewStatus !== 'needs_fix'
    && node.reviewStatus !== 'rejected'
    && !['blocked', 'needs_fix', 'rejected', 'error'].includes(node.lastReportStatus)
    && ts > 0
    && (nowMs - ts) > INBOX_IDLE_WRAP_MS
  );

  // Iron Rule 0: a newer active dispatch has been sent without a newer report/interrupt back -> NEVER wrapped up (unless already archived or stale >24h explicitly done ordinary ticket)
  const hasNewerActiveDispatch = !node.archived
    && !isStaleCompletedInboxTicket
    && Number(node.lastDispatchAt || 0) > Number(node.lastReportAt || 0)
    && Number(node.lastDispatchAt || 0) > Number(node.lastInterruptAt || 0)
    && !['stopped', 'interrupted', 'error'].includes(node.phase);
  if (hasNewerActiveDispatch) {
    return false;
  }
  // Rule 1: actively running, queued, waiting, errored, blocked, needs_fix, rejected, interrupted, stopped, pending interactions, or currently viewed -> NEVER wrapped up
  if (!node.archived && (node.phase === 'running' || node.phase === 'queued' || Number(node.queuedCount || 0) > 0)) return false;
  if (!node.archived && Array.isArray(node.pendingInteractions) && node.pendingInteractions.length > 0) return false;
  if (
    (!node.archived && node.phase === 'waiting')
    || node.phase === 'error'
    || (!node.archived && node.phase === 'needs_fix')
    || (!node.archived && (node.phase === 'interrupted' || node.phase === 'stopped'))
    || node.outcome === 'failed'
    || (!node.archived && node.reviewStatus === 'needs_fix')
    || (!node.archived && node.reviewStatus === 'rejected')
    || (!node.archived && node.lastReportStatus === 'blocked')
    || (!node.archived && node.lastReportStatus === 'needs_fix')
    || (!node.archived && node.lastReportStatus === 'rejected')
  ) {
    return false;
  }
  if (node.isCurrentSession) return false;

  // Rule 2: Orca team members (kind==='worker') AND unarchived nested Orca Lead coordinators (orcaRole==='lead')
  // stay permanently visible on the main canvas while open/unarchived (exempt from 24h inbox auto-wrap)
  if (isCollabPermanent) {
    return Boolean(node.archived);
  }

  // Rule 3: Independent tickets & unarchived non-canonical-companion sessions (non-collab one-off tasks)
  if (isIndependentSession) {
    if (!node.archived) {
      // Inbox mode: non-collab one-off completed/idle tickets silent for >24h auto-wrap into Wrapped Up drawer
      if (ts > 0 && (nowMs - ts) > INBOX_IDLE_WRAP_MS) {
        return true;
      }
      return false;
    }
    // Archived ticket: only keep briefly if finished AFTER the latest real user message AND within 3 minutes
    if (ts > 0 && ts >= lastRealUserTurnAt && (nowMs - ts) <= RECENT_ARCHIVE_GRACE_MS) {
      return false;
    }
    return true;
  }

  // Rule 4: Canonical companion cross-session handoffs / subagent / workflow / swarm
  if (Number(node.reportCount || 0) === 0 && node.phase !== 'done') {
    return false;
  }
  // Keep visible if within the current user turn OR within 15-minute human grace buffer
  if (ts > 0 && ((lastRealUserTurnAt > 0 && ts >= lastRealUserTurnAt) || (nowMs - ts) <= CROSS_SESSION_GRACE_MS)) {
    return false;
  }
  return true;
}

function isOrcaMember(meta) {
  return meta?.orcaRole === 'worker' || (meta?.taskKind || meta?.task_kind) === 'orca_worker';
}

function isCompanionRoot(meta) {
  if (!meta || isOrcaMember(meta) || meta.companion?.role === 'clone') return false;
  return meta.companion?.role === 'canonical' ||
    (meta.source === 'bot' && typeof meta.companion === 'string' && !!meta.companion && !meta.parentSessionId && !meta.parent_session_id) ||
    ((meta.task_kind || meta.taskKind) === 'companion' && !meta.parentSessionId && !meta.parent_session_id);
}

function partnerHeader(text) {
  return String(text || '').match(/^\s*〔来自伙伴「([^」\n]+)」〕/);
}

// Instructions often describe how to send receipt_status: "done" later.
// Only structured receipts and a leading receipt header establish direction.
function receiptHeader(text) {
  return String(text || '').match(/^\s*(?:〔来自伙伴「[^」\n]+」〕\s*)?receipt_status\s*[:=]\s*["']?(done|failed|blocked|error|needs_fix|rejected|cancelled|interrupted|passed)\b/i);
}

function companionKey(name) {
  return String(name || '').normalize('NFKC').replace(/[\s\uFE0F]/g, '').toLowerCase();
}

function findCanonical(index, scope, botId, name) {
  if (!index || (!botId && !name)) return null;
  const matches = new Map();
  for (const s of index.values()) {
    if (!isCompanionRoot(s) || s.status === 'deleted' || !s.id) continue;
    const parsed = parseScopedSessionId(s.id);
    if ((parsed.deviceId || s.deviceId || null) !== scope.deviceId) continue;
    const ids = [s.companion?.id, s.botId, s.companionId, typeof s.companion === 'string' && s.companion].filter(Boolean);
    const names = [s.companion?.name, s.companionName, s.title, s.rawTitle];
    if (botId && ids.length ? ids.includes(botId) : name && names.some(n => companionKey(n) === companionKey(name))) {
      matches.set(s.id, s);
    }
  }
  // Ambiguous titles cannot safely identify a parent.
  return matches.size === 1 ? matches.values().next().value : null;
}

function partnerOfMessage(msg, index, scope) {
  const origin = msg?.agentMeta?.origin;
  const text = typeof msg?.content === 'string' ? msg.content : msg?.content?.text || msg?.content?.content;
  const name = origin?.senderBotName || origin?.partnerName || origin?.senderSessionTitle ||
    partnerHeader(text)?.[1] || partnerHeader(msg?.agentMeta?.agentFacingWireContent?.content)?.[1];
  const botId = origin?.senderBotId || origin?.botId || origin?.companionId;
  return findCanonical(index, scope, botId, name);
}

function isRootSession(meta) {
  if (!meta) return false;
  if (isCompanionRoot(meta)) return true;
  const hasExplicitParent = Boolean(meta.parentSessionId || meta.parent_session_id || meta.leadSessionId || meta.lead_session_id);
  if (hasExplicitParent) return false;
  // Never assume orcaRole==='lead' (even with userSendAt!) is unconditionally top-level:
  // a dispatched Level-2 coordinator that the user chimed into still carries its upstream origin in openingMessage.
  return meta.source === 'bot' && meta.companion?.role !== 'clone' && !hasExplicitParent;
}

function sessionTarget(input, payload, index, scope) {
  const sid = payload?.target_session_id || payload?.session_id || payload?.sessionId ||
    input.target_session_id || input.session_id || input.sessionId;
  if (sid) return parseScopedSessionId(sid).rawSessionId;
  const partner = findCanonical(index, scope, input.partner_id || input.bot_id || input.companion_id, input.partner_name);
  return partner?.rawId || parseScopedSessionId(partner?.id).rawSessionId;
}

function priorDispatches(messages, index, scope) {
  // Never use nodes inferred from incoming messages to decide who sent the first assignment.
  const outgoing = new Set();
  const receipts = new Map(messages.filter(m => m?.role === 'tool_result' && m.toolUseId)
    .map(m => [m.toolUseId, m]));
  for (const m of messages) {
    if (m?.role === 'user') break;
    if (m?.role !== 'tool_use') continue;
    const tool = extractNormalizedToolCall(m.content);
    if (!tool) continue;
    const result = receipts.get(m.toolUseId);
    const payload = parseToolResultPayload(result?.content);
    if (result?.isError || payload?.ok === false) continue;
    if (tool.channel === 'session' && !tool.input.receipt_status) {
      outgoing.add(sessionTarget(tool.input, payload, index, scope));
    } else if (tool.channel === 'orca' && ['create_workers','create_worker','send_to_worker'].includes(tool.action)) {
      const list = payload?.workers || payload?.results;
      for (const item of Array.isArray(list) ? list : [payload]) {
        outgoing.add(extractWorkerRecordFields(item)?.sessionId || tool.input.target_session_id);
      }
    }
  }
  return outgoing;
}

function detectUpstreamParent(messages, digest, self, historyHasMore, scope, index) {
  if (isCompanionRoot(self) || isCompanionRoot(digest)) return null;
  const parent = (id, label) => {
    const parsed = parseScopedSessionId(id);
    if (!SESSION_SEGMENT.test(parsed.rawSessionId)) return null;
    const parentScopedId = scopeSessionId(parsed.deviceId || scope.deviceId, parsed.rawSessionId);
    if (parentScopedId === scope.scopedId) return null;
    const idxEntry = index?.get(parentScopedId);
    const liveCompTitle = idxEntry && isCompanionRoot(idxEntry) ? (idxEntry.companionName || idxEntry.title || '') : '';
    const title = liveCompTitle || label || idxEntry?.title || '';
    return { parentRawSid: parsed.rawSessionId, parentScopedId,
      title: clipChars(sanitizeHumanText(title, 36) || String(title), 32) };
  };
  for (const src of [self, digest]) {
    const hit = parent(src?.parentSessionId || src?.parent_session_id || src?.leadSessionId ||
      src?.lead_session_id || src?.originSessionId, src?.parentTitle || src?.parent_title || src?.leadTitle);
    if (hit) return hit;
  }
  if (isRootSession(self) || isRootSession(digest)) return null;
  const first = messages.find(m => m?.role === 'user');
  const meta = first?.agentMeta;
  const origin = meta?.origin;
  const content = first?.content;
  const body = typeof content === 'string' ? content : content?.content || content?.text || '';
  const auto = reviewEnvelope(meta)?.request;
  const prior = priorDispatches(messages, index, scope);
  const creator = findCanonical(index, scope, digest?.creator_bot_id || self?.creatorBotId);
  const creatorHit = creator && parent(creator.id, creator.title);
  const inferred = value => value && !prior.has(value.parentRawSid) ? value : null;
  if (!first || historyHasMore || structuredReceiptStatus(first) || meta?.dispatchReceipt || origin?.dispatchReceipt ||
      receiptHeader(body) || /^\s*\[(?:From Orca Worker|Auto-bridged)\b/i.test(body) ||
      content?.orcaSource === 'worker' || origin?.reportOutcome || origin?.reportSummary ||
      origin?.kind === 'groupThread' || origin?.kind === 'groupRequest') return inferred(creatorHit);
  const label = origin?.senderSessionTitle || origin?.senderBotName || origin?.partnerName ||
    origin?.senderLabel || auto?.sessionTitle || auto?.title || partnerHeader(body)?.[1];
  const fromSession = ['session','partner','ticket','orca'].includes(origin?.kind);
  const workerReport = origin?.kind === 'orca' && (origin.orcaRole === 'worker' || origin.role === 'worker');
  if (workerReport) return inferred(creatorHit);
  const directId = (fromSession && (origin.senderSessionId || origin.sessionId ||
    origin.leadSessionId || origin.parentSessionId)) || auto?.sessionId || auto?.senderSessionId;
  const direct = parent(directId, label);
  if (direct) return inferred(direct);
  const partner = partnerOfMessage(first, index, scope);
  return inferred((partner && parent(partner.id, label || partner.title)) || creatorHit);
}

function classifyReportStatus(text, isError, receiptStatus = '', explicitReview = '') {
  const st = String(receiptStatus || '').toLowerCase().trim();
  if (isError || st === 'failed' || st === 'error') return 'error';
  if (st === 'cancelled' || st === 'canceled') return 'cancelled';
  if (st === 'interrupted') return 'interrupted';
  if (st === 'blocked') return 'blocked';
  const head = String(text || '').slice(0, 400);
  if (/\[Auto-bridged:\s*worker\s*异常终止\]|FAILED_PRECONDITION|status is now error/i.test(head)) return 'error';
  const review = classifyReportReview(text, st, explicitReview);
  if (review === 'rejected') return 'rejected';
  if (review === 'needs_fix') return 'needs_fix';
  return 'ok';
}

function normalizeRoleKey(value) {
  return String(value || '').normalize('NFKC').trim().toLowerCase().replace(/[\s_·•\-]+/g, '');
}

function slugifyRoleLabel(role, idx = 0) {
  const ascii = String(role || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
  return ascii || `member-${idx + 1}`;
}

function normalizeTeamRole(raw, idx = 0) {
  const role = typeof raw?.role === 'string' ? raw.role.trim().slice(0, 40) : '';
  if (!role) return null;
  const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `role-${Date.now()}-${idx}`;
  const label = typeof raw?.label === 'string' && raw.label.trim() ? raw.label.trim().slice(0, 32) : slugifyRoleLabel(role, idx);
  const prompt = typeof raw?.prompt === 'string' ? raw.prompt.trim().slice(0, 4000) : '';
  const modelRoute = raw?.modelRoute && typeof raw.modelRoute === 'object' && !Array.isArray(raw.modelRoute)
    ? raw.modelRoute
    : null;
  const modelHint = typeof raw?.modelHint === 'string' ? raw.modelHint.trim().slice(0, 120) : '';
  return { id, role, label, enabled: raw?.enabled !== false, prompt, modelRoute, modelHint };
}

function normalizeTeamPreset(raw, idx = 0) {
  const name = typeof raw?.name === 'string' ? raw.name.trim().slice(0, 60) : '';
  const roles = Array.isArray(raw?.roles)
    ? raw.roles.map((r, i) => normalizeTeamRole(r, i)).filter(Boolean).slice(0, 16)
    : [];
  if (!name || roles.length === 0) return null;
  const id = typeof raw?.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 64) : `preset-${idx + 1}`;
  const description = typeof raw?.description === 'string' ? raw.description.trim().slice(0, 180) : '';
  return { id, name, description, builtin: Boolean(raw?.builtin), roles };
}

function isDispatchTurn(m) {
  if (excludedTurn(m)) return false;
  const origin = m.agentMeta?.origin;
  const review = reviewEnvelope(m.agentMeta);
  const body = typeof m.content === 'string' ? m.content : m.content?.text || m.content?.content || '';
  // Orca sends the same delegated-continuation envelope in both directions.
  // Its lead inputs count; worker reports were excluded above.
  if (origin?.role === 'lead' || origin?.orcaRole === 'lead' || m.content?.orcaSource === 'lead' ||
      /^\s*\[From Orca Lead\]/i.test(body)) return true;
  if (origin?.workerId) return false;
  if (review) {
    if (review.request?.delegatedText) return true;
    return review.kind === 'agent-request' && !review.request &&
      ['session','ticket','partner'].includes(origin?.kind) && !!origin.senderSessionId;
  }
  return !origin?.kind || ['session','ticket','partner','orca','user','human','chat','im','feishu','wechat','discord','desktop','mobile'].includes(origin.kind);
}

class BoundedMap extends Map {
  constructor(limit = 256) { super(); this.limit = limit; }
  set(key, value) {
    this.delete(key);
    super.set(key, value);
    if (this.size > this.limit) this.delete(this.keys().next().value);
    return this;
  }
}

async function mapLimited(items, fn, concurrency = MAX_ACTIVE_ENRICH_CONCURRENCY) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const results = new Array(items.length);
  let cursor = 0;
  const width = Math.max(1, Math.min(items.length, concurrency));
  await Promise.all(Array.from({ length: width }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await fn(items[idx], idx);
    }
  }));
  return results;
}

export function createFlowEngine(deps = {}) {
  const getCindy = () => deps.cindy || (typeof cindy !== 'undefined' ? cindy : null);
  const getFetch = () => deps.fetch || (typeof fetch === 'function' ? fetch : null);
  const getNow = () => (typeof deps.now === 'function' ? deps.now() : Date.now());

  let localDeviceId = deps.localDeviceId || '';
  const sessionCaches = new Map();
  const workerToLeads = new BoundedMap(512);
  const childToParentMap = new BoundedMap(2048);
  const openingBySession = new BoundedMap(1024);
  const probedNoParentSet = new BoundedMap(1024);
  const roundsBySession = new BoundedMap(512);
  const roundsAtLeastBySession = new BoundedMap(512);
  const reads = new BoundedMap(128);
  let serial = getNow();
  let droppedAt = ++serial;
  const revisionFor = sid => feedRevisionBySession.get(sid) ?? droppedAt;
  const digestCache = new BoundedMap(512);
  const workerActCache = new BoundedMap(512);
  const feedRevisionBySession = new BoundedMap(512);
  const feedCacheBySession = new Map();
  const liveToolActivity = new BoundedMap(512);
  const activity=createCardActivity({now:getNow,tools:liveToolActivity,
    cache:new BoundedMap(),replies:new BoundedMap(),
    read:(tool,args)=>hostCall('cindy_helper',tool,args)});
  const liveTaskState = new BoundedMap(512);
  const liveWorkerTrail = new BoundedMap(512);
  let indexGeneration = 0;
  let droppedGeneration = 0;
  let companionChangeGeneration = 0;
  let sessionEventSeq = 0;
  let evictedSessionEventSeq = 0;
  let evictedForegroundTouchSeq = 0;
  const sessionEventSeqById = new Map();
  const foregroundTouchSeqById = new Map();

  function recordSeq(map, rawSid, seq, limit, onEvict) {
    if (!rawSid) return;
    map.delete(rawSid);
    map.set(rawSid, seq);
    if (map.size > limit) {
      const oldestKey = map.keys().next().value;
      const oldestSeq = map.get(oldestKey) || 0;
      map.delete(oldestKey);
      onEvict(oldestSeq);
    }
  }

  function touchSessionEvent(sid) {
    const raw = parseScopedSessionId(sid).rawSessionId;
    if (!raw) return;
    recordSeq(sessionEventSeqById, raw, ++sessionEventSeq, 1024, (oldSeq) => {
      if (oldSeq > evictedSessionEventSeq) evictedSessionEventSeq = oldSeq;
    });
  }

  function touchSessionEventWithRelated(sid, data = null) {
    const raw = parseScopedSessionId(sid).rawSessionId;
    if (raw) {
      touchSessionEvent(raw);
      const linked = workerToLeads.get(raw);
      if (linked) {
        for (const leadId of linked) touchSessionEvent(leadId);
      }
    }
    if (data && typeof data === 'object') {
      const origin = data.agentMeta?.origin;
      const state = data.state && typeof data.state === 'object' ? data.state : null;
      for (const rel of [
        data.parentSessionId, data.parent_session_id,
        data.originSessionId, data.origin_session_id,
        data.leadSessionId, data.orcaLeadSessionId,
        state?.parentSessionId, state?.parent_session_id,
        state?.originSessionId, state?.origin_session_id,
        state?.leadSessionId, state?.orcaLeadSessionId,
        origin?.senderSessionId, origin?.leadSessionId,
      ]) {
        if (typeof rel === 'string' && rel.trim()) touchSessionEvent(rel);
      }
    }
  }
  let sessionIndexCache = {
    map: new Map(),
    fetchedAt: 0,
    hasEverSucceeded: false,
    complete: false,
    degraded: false,
    failCount: 0,
    nextRetryAt: 0,
    lastError: '',
  };
  function invalidateIndex() {
    indexGeneration++;
    sessionIndexCache.fetchedAt = 0;
    sessionIndexCache.nextRetryAt = 0;
  }
  // A resident bridge can restart while the global sidebar remains mounted.
  let foregroundSession = { sessionId: '', workingDir: '', seq: deps.foregroundSeqBase ?? 0, updatedAt: 0 };
  let kvWriteChain = Promise.resolve();

  function bumpFeedRevision(rawSid) {
    if (!rawSid) return;
    feedRevisionBySession.set(rawSid, ++serial);
  }

  function updateForegroundSession(nextSessionId, nextWorkingDir = '') {
    const sid = typeof nextSessionId === 'string' ? nextSessionId.trim() : '';
    const dir = typeof nextWorkingDir === 'string' ? nextWorkingDir.trim().replace(/[\\/]+$/, '') : '';
    if (!sid) return foregroundSession;
    const sidChanged = sid !== foregroundSession.sessionId;
    const dirUpdated = Boolean(dir && dir !== foregroundSession.workingDir);
    if (sidChanged || dirUpdated) {
      foregroundSession = {
        sessionId: sid,
        workingDir: sidChanged ? dir : (dir || foregroundSession.workingDir),
        seq: foregroundSession.seq + 1,
        updatedAt: getNow(),
      };
      if (sidChanged) {
        const rawFg = parseScopedSessionId(sid).rawSessionId;
        recordSeq(foregroundTouchSeqById, rawFg, ++sessionEventSeq, 512, (oldSeq) => {
          if (oldSeq > evictedForegroundTouchSeq) evictedForegroundTouchSeq = oldSeq;
        });
      }
    }
    return foregroundSession;
  }

  function getForegroundSession() {
    return { ...foregroundSession };
  }

  function getOrCreateCache(scopedId) {
    let c = sessionCaches.get(scopedId);
    if (!c) {
      c = {
        leadSessionId: scopedId,
        revision: ++serial,
        dirty: true,
        hasInitialLoad: false,
        historyHasMore: false,
        historyExhausted: false,
        leadHistoryPruned: false,
        lastKnownCompanionRoot: null,
        observedHumanMsgIds: new Set(),
        maxObservedLeadRounds: 0,
        indexDegraded: false,
        lastLiveRefreshAt: 0,
        messagesById: new Map(),
        lastSnapshot: null,
      };
      sessionCaches.set(scopedId, c);
      if (sessionCaches.size > 16) {
        const oldest = sessionCaches.keys().next().value;
        sessionCaches.delete(oldest);
      }
    }
    return c;
  }

  function linkWorkerToLead(rawWorkerId, scopedLeadId) {
    if (!rawWorkerId || !scopedLeadId) return;
    let set = workerToLeads.get(rawWorkerId);
    if (!set) {
      set = new Set();
      workerToLeads.set(rawWorkerId, set);
    }
    set.add(scopedLeadId);
    if (set.size > 32) set.delete(set.values().next().value);
  }

  function bumpRelatedLeads(rawSessionId, markDirty) {
    if (!rawSessionId) return;
    const targets = new Set();
    if (sessionCaches.has(rawSessionId)) targets.add(rawSessionId);
    const linked = workerToLeads.get(rawSessionId);
    if (linked) {
      for (const leadId of linked) targets.add(leadId);
    }
    for (const leadId of targets) {
      const c = sessionCaches.get(leadId);
      if (!c) continue;
      c.revision = ++serial;
      if (markDirty && leadId === rawSessionId) c.dirty = true;
    }
  }

  const COMPANION_LIST_COOLDOWN_MS = 1_500;
  const COMPANION_HEARTBEAT_DELAY_MS = 30_000;
  const companionsState = {
    map: new Map(), // companionId -> { id, name, description, status, activity, interactions, lastReplyAt, home }
    subscriptionId: null,
    watching: false,
    denied: false,
    lastListAt: 0,
    lastSignature: '',
    heartbeatTimer: null,
    listInFlight: null,
    lastFetchGen: -1,
  };

  function hasCompanionsApi() {
    const c = getCindy();
    return Boolean(c?.companions && typeof c.companions.list === 'function');
  }

  function extractCompanionIdsFromMeta(...metas) {
    const ids = [];
    for (const m of metas) {
      if (!m || typeof m !== 'object') continue;
      for (const cand of [
        m.companion?.id,
        m.companionId,
        m.botId,
        m.creatorBotId,
        m.creator_bot_id,
        typeof m.companion === 'string' ? m.companion : '',
      ]) {
        if (typeof cand === 'string' && cand.trim() && !ids.includes(cand.trim())) {
          ids.push(cand.trim());
        }
      }
    }
    return ids;
  }

  function extractPendingQuestion(...sources) {
    for (const src of sources) {
      if (!src || typeof src !== 'object') continue;
      const cand = src.pendingQuestion
        || src.pending_question
        || src.state?.pendingQuestion
        || src.state?.question
        || src.waitingReason
        || src.waiting_reason
        || src.promptTitle
        || '';
      if (typeof cand === 'string' && cand.trim()) {
        return sanitizeHumanText(cand.trim(), 140);
      }
    }
    return '';
  }

  // The host may send a finished phase alongside a newer activity or state.
  // Check every signal independently, including both spellings when present.
  function completionConflict(record) {
    const records = new Set([record]);
    for (const r of records) {
      if (!r || typeof r !== 'object' || Array.isArray(r)) return true;
      for (const nested of [r.activity, r.state]) {
        if (nested && typeof nested === 'object') records.add(nested);
      }
      const status = r === record && r.status === 'active' ? '' : r.status;
      const phases = [r.phase, status, r.ownPhase, r.own_phase];
      if (r.running || r.active || r.currentTurnActive || r.current_turn_active || r.toolInFlight ||
          r.tool_in_flight || r.pendingApproval || r.pending_approval || r.pendingApprovals?.length ||
          r.pending_approvals?.length || r.waiting || r.errored || r.error || r.queue_paused || r.queuePaused ||
          r.pendingInteractions?.length || r.pending_interactions?.length ||
          r.pendingQuestion || r.pending_question || extractPendingQuestion(r) ||
          (r !== record && r.question) ||
          [r.queuedCount, r.queued_count].some(n=>n!=null && Number(n)!==0) ||
          [r.runtimeState, r.runtime_state].some(v=>v && !['idle','done'].includes(mapPhaseString(v))) ||
          (r.outcome && normalizeExplicitOutcome(r.outcome)!=='succeeded') ||
          phases.some(v=>v && mapPhaseString(v)!=='done') ||
          [r.reviewStatus, r.review_status].some(v=>v && !['passed','approved'].includes(v)) ||
          ['needs_fix','rejected'].includes(extractExplicitReviewStatusFromRecord(r))) return true;
    }
    return false;
  }

  function buildCompanionsSignature(list) {
    return list
      .map((item) => {
        const ints = Array.isArray(item.interactions)
          ? item.interactions.map((x) => `${x.ref}:${x.kind}:${x.title || ''}`).join(',')
          : '';
        return `${item.id}|${item.name || ''}|${item.status || ''}|${item.activity?.phase || ''}|${ints}`;
      })
      .sort()
      .join('||');
  }

  function markAllCachesForCompanionsChange() {
    serial += 1;
    for (const c of sessionCaches.values()) {
      c.revision = ++serial;
    }
    for (const sidKey of feedCacheBySession.keys()) {
      bumpFeedRevision(parseScopedSessionId(sidKey).rawSessionId);
    }
  }

  function pruneCompanionInteraction(companionId, interactionRef) {
    if (!companionId || !interactionRef) return false;
    const comp = companionsState.map.get(companionId);
    if (!comp || !Array.isArray(comp.interactions)) return false;
    const before = comp.interactions.length;
    comp.interactions = comp.interactions.filter((it) => it && it.ref !== interactionRef);
    if (comp.interactions.length !== before) {
      companionsState.lastSignature = buildCompanionsSignature([...companionsState.map.values()]);
      markAllCachesForCompanionsChange();
      return true;
    }
    return false;
  }

  function findCompanionMatch(ids = [], names = []) {
    if (companionsState.map.size === 0) return null;
    for (const id of ids) {
      if (id && companionsState.map.has(id)) return companionsState.map.get(id);
    }
    const nameKeys = names.map((n) => companionKey(n)).filter(Boolean);
    if (nameKeys.length > 0) {
      for (const comp of companionsState.map.values()) {
        const ck = companionKey(comp.name);
        if (ck && nameKeys.includes(ck)) return comp;
      }
    }
    return null;
  }

  function resolveCompanionDisplayName(...metas) {
    let hasRoot = false;
    const ids = [];
    for (const m of metas) {
      if (!m || typeof m !== 'object') continue;
      if (isCompanionRoot(m)) hasRoot = true;
      for (const cand of [
        m.companion?.id,
        m.companionId,
        m.botId,
        typeof m.companion === 'string' ? m.companion : '',
      ]) {
        if (typeof cand === 'string' && cand.trim() && !ids.includes(cand.trim())) {
          ids.push(cand.trim());
        }
      }
    }
    if (!hasRoot) return '';
    const comp = ids.length > 0 ? findCompanionMatch(ids, []) : null;
    if (comp && comp.name) return comp.name;
    for (const m of metas) {
      if (!m || typeof m !== 'object') continue;
      const cand = (typeof m.companion?.name === 'string' && m.companion.name.trim())
        || (typeof m.companionName === 'string' && m.companionName.trim())
        || (typeof m.botName === 'string' && m.botName.trim())
        || '';
      if (cand) return cand;
    }
    return '';
  }

  function syncCompanionNamesIntoIndex(indexMap) {
    if (!indexMap || indexMap.size === 0) return;
    for (const entry of indexMap.values()) {
      if (!entry || !isCompanionRoot(entry)) continue;
      const liveName = resolveCompanionDisplayName(entry);
      if (liveName) {
        entry.companionName = liveName;
        entry.title = liveName;
      }
    }
  }

  function formatPendingInteractionsForCompanion(comp) {
    if (!comp || !Array.isArray(comp.interactions) || comp.interactions.length === 0) return [];
    return comp.interactions
      .filter((it) => it && typeof it.ref === 'string' && it.ref.trim())
      .map((it) => ({
        companionId: comp.id,
        companionName: comp.name || '',
        ref: it.ref.trim(),
        kind: ['question', 'permission', 'plan', 'other'].includes(it.kind) ? it.kind : 'other',
        title: typeof it.title === 'string' && it.title.trim() ? sanitizeHumanText(it.title.trim(), 90) : null,
      }));
  }

  function parseCompanionErrorCode(err) {
    const raw = String(err?.code || err?.errorCode || err?.message || err || '');
    for (const code of ['ALLOW_IN_CINDY', 'TASK_BUSY', 'TARGET_UNAVAILABLE', 'PERMISSION_DENIED', 'INVALID_PARAMS', 'HOST_NOT_READY']) {
      if (new RegExp(`\\b${code}\\b`).test(raw)) return code;
    }
    return '';
  }

  async function refreshCompanions(force = false) {
    if (!hasCompanionsApi() || companionsState.denied) return false;
    const now = getNow();
    if (!force && companionsState.lastListAt > 0 && (now - companionsState.lastListAt) < COMPANION_LIST_COOLDOWN_MS) {
      return false;
    }
    if (companionsState.listInFlight) {
      const reqGen = companionChangeGeneration;
      const inFlightRes = await companionsState.listInFlight;
      if (!force || companionsState.lastFetchGen >= reqGen) return inFlightRes;
    }

    const c = getCindy();
    const fetchGen = companionChangeGeneration;
    companionsState.listInFlight = (async () => {
      try {
        const res = await c.companions.list();
        companionsState.verified = Array.isArray(res?.companions) && res.ok!==false;
        companionsState.lastFetchGen = fetchGen;
        const rawList = Array.isArray(res?.companions) ? res.companions : [];
        const nextMap = new Map();
        const normalized = [];
        for (const item of rawList) {
          if (!item || typeof item.id !== 'string' || !item.id.trim()) continue;
          const entry = {
            id: item.id.trim(),
            name: typeof item.name === 'string' ? item.name.trim() : '',
            description: typeof item.description === 'string' ? item.description.trim() : '',
            status: typeof item.status === 'string' ? item.status : '',
            activity: item.activity && typeof item.activity === 'object' ? { ...item.activity } : null,
            interactions: Array.isArray(item.interactions)
              ? item.interactions
                .filter((x) => x && typeof x.ref === 'string' && x.ref.trim())
                .map((x) => ({
                  ref: x.ref.trim(),
                  kind: typeof x.kind === 'string' ? x.kind : 'other',
                  title: typeof x.title === 'string' ? x.title : null,
                }))
              : [],
            lastReplyAt: item.lastReplyAt || null,
            home: item.home && typeof item.home === 'object' ? { ...item.home } : null,
          };
          nextMap.set(entry.id, entry);
          normalized.push(entry);
        }
        companionsState.map = nextMap;
        companionsState.lastListAt = getNow();
        syncCompanionNamesIntoIndex(sessionIndexCache.map);
        const nextSig = buildCompanionsSignature(normalized);
        if (nextSig !== companionsState.lastSignature) {
          const hadBefore = Boolean(companionsState.lastSignature);
          companionsState.lastSignature = nextSig;
          if (hadBefore) markAllCachesForCompanionsChange();
          return true;
        }
        return false;
      } catch (err) {
        companionsState.verified = false;
        const code = parseCompanionErrorCode(err);
        if (code === 'PERMISSION_DENIED') {
          companionsState.denied = true;
          companionsState.map.clear();
          companionsState.lastSignature = '';
        }
        return false;
      } finally {
        companionsState.listInFlight = null;
      }
    })();
    return companionsState.listInFlight;
  }

  async function ensureCompanionsWatch() {
    if (!hasCompanionsApi() || companionsState.denied) return;
    const c = getCindy();
    if (!companionsState.watching && typeof c.companions.watch === 'function') {
      companionsState.watching = true;
      try {
        const res = await c.companions.watch();
        if (res && typeof res.subscriptionId === 'string' && res.subscriptionId.trim()) {
          companionsState.subscriptionId = res.subscriptionId.trim();
        }
      } catch (err) {
        companionsState.watching = false;
        if (parseCompanionErrorCode(err) === 'PERMISSION_DENIED') {
          companionsState.denied = true;
          return;
        }
      }
    }
    if (companionsState.lastListAt === 0) {
      await refreshCompanions(true);
    }
  }

  function handleCompanionsChanged(msg) {
    if (!msg || msg.type !== 'companions-changed' || !hasCompanionsApi() || companionsState.denied) return;
    if (companionsState.subscriptionId && msg.subscriptionId && msg.subscriptionId !== companionsState.subscriptionId) {
      return;
    }
    if (msg.reason === 'heartbeat') {
      if (companionsState.heartbeatTimer === null) {
        companionsState.heartbeatTimer = setTimeout(() => {
          companionsState.heartbeatTimer = null;
          void refreshCompanions(true);
        }, COMPANION_HEARTBEAT_DELAY_MS);
        companionsState.heartbeatTimer?.unref?.();
      }
      return;
    }
    companionChangeGeneration++;
    if (companionsState.heartbeatTimer !== null) {
      clearTimeout(companionsState.heartbeatTimer);
      companionsState.heartbeatTimer = null;
    }
    void refreshCompanions(true);
  }

  function resolvePendingInteractionsForSession(scopedId, metaHints = {}) {
    if (companionsState.map.size === 0) return [];
    const idxMeta = sessionIndexCache.map.get(scopedId) || null;
    const dg = digestCache.get(scopedId)?.data || null;
    const directIds = extractCompanionIdsFromMeta(metaHints, idxMeta, dg);
    const directNames = [metaHints.role, metaHints.title, idxMeta?.companionName, idxMeta?.title, dg?.title].filter(Boolean);
    const directComp = findCompanionMatch(directIds, directNames);
    if (directComp && directComp.interactions.length > 0) {
      return formatPendingInteractionsForCompanion(directComp);
    }
    const parentId = idxMeta?.parentSessionId || dg?.leadSessionId || childToParentMap.get(scopedId) || metaHints.leadSessionId || '';
    if (parentId) {
      const pIdx = sessionIndexCache.map.get(parentId) || null;
      const pDg = digestCache.get(parentId)?.data || null;
      const pComp = findCompanionMatch(
        extractCompanionIdsFromMeta(pIdx, pDg),
        [pIdx?.companionName, pIdx?.title, pDg?.title].filter(Boolean)
      );
      if (pComp && pComp.interactions.length > 0) {
        return formatPendingInteractionsForCompanion(pComp);
      }
    }
    return [];
  }

  async function hostCall(server, toolName, args) {
    const c = getCindy();
    if (!c?.host || typeof c.host.call !== 'function') {
      throw new Error('Host history capability unavailable.');
    }
    const key = JSON.stringify([server, toolName, args, toolName === "list_sessions" ? indexGeneration : revisionFor(args.session_id || args.session_ids?.[0])]);
    if (reads.has(key)) return reads.get(key);
    const request = Promise.resolve().then(() => c.host.call(server, toolName, args)).then(unpackHostCall);
    reads.set(key, request);
    try { return await request; }
    finally { if (reads.get(key) === request) reads.delete(key); }
  }

  async function fetchDigest(scopedSessionId, force = false) {
    if (!scopedSessionId) return null;
    const now = getNow();
    const rev = revisionFor(scopedSessionId);
    const cached = digestCache.get(scopedSessionId);
    if (!force && cached && now - cached.fetchedAt < DIGEST_TTL_MS) return cached.data;
    try {
      const res = await hostCall('cindy_helper', 'get_task_digest', { session_id: scopedSessionId });
      if (res.ok && res.data) {
        if (rev === revisionFor(scopedSessionId)) digestCache.set(scopedSessionId, { data: res.data, fetchedAt: now });
        return res.data;
      }
    } catch {}
    return cached?.data || null;
  }

  // Display reads can be partial. A completion check must exhaust each page
  // or decline the mutation (missing/repeated cursors, errors, or budget).
  async function verifiedRows(first, field, nextPage) {
    let page = first;
    const rows = [], seen = new Set();
    while (page && page.ok !== false && Array.isArray(page[field])) {
      rows.push(...page[field]);
      const cursor = page.nextCursor || page.next_cursor;
      if (!page.hasMore && !page.has_more && !cursor) return rows;
      if (!cursor || seen.has(cursor) || seen.size >= 10) break;
      seen.add(cursor);
      page = await nextPage(cursor);
    }
    throw new Error('Incomplete verification history');
  }

  async function fetchWorkerActivity(scopedWorkerId, isActive, force, workingDir = '', verify = null) {
    const now = getNow();
    const rev = revisionFor(scopedWorkerId);
    const cached = workerActCache.get(scopedWorkerId);
    const ttl = isActive ? WORKER_ACT_ACTIVE_TTL_MS : WORKER_ACT_IDLE_TTL_MS;
    if (!force && cached && now - cached.fetchedAt < ttl) return cached;
    try {
      const query = {
        session_ids: [scopedWorkerId],
        roles: ['user', 'tool_use', 'tool_result', 'assistant', 'error'],
        order: 'desc',
        limit: 60,
        include_rewound: false,
        include_full_history: false,
      };
      const res = await hostCall('cindy_helper', 'get_chat_history', query);
      if (res.ok && Array.isArray(res.data?.messages)) {
        const checking = verify?.tree.has(scopedWorkerId);
        const msgs = checking ? await verifiedRows(res.data, 'messages', async cursor => {
          const next = await hostCall('cindy_helper', 'get_chat_history', { ...query, cursor, limit: 120 });
          return next.ok ? next.data : null;
        }) : res.data.messages.slice();
        msgs.reverse();
        const rawLogs = [];
        let latestTool = null;
        let latestAssistant = '';
        let latestError = '';
        let userTurnCount = 0;
        let hasCollabDispatches = false;
        const docPaths = [];
        const docSeen = new Set();

        for (const m of msgs) {
          if (!m) continue;
          if (m.role === 'user') {
            if (isDispatchTurn(m)) userTurnCount += 1;
          } else if (m.role === 'tool_use') {
            if (extractNormalizedToolCall(m.content)) hasCollabDispatches = true;
            const rawName = m.content?.mcpToolName || m.content?.toolName || m.content?.name || 'tool';
            const inp = toolInput(m.content);
            const human = humanizeToolAction(rawName, inp);
            latestTool = { rawName, input: inp, human, tsMs: parseTimestampMs(m.createdAt) };
            const pCand = inp.path || inp.Path || inp.file_path || inp.TargetFile || '';
            for (const dp of extractDocPathsFromText(String(pCand), workingDir)) {
              if (!docSeen.has(dp)) { docSeen.add(dp); docPaths.push(dp); }
            }
            rawLogs.push({
              timestamp: m.createdAt || '',
              kind: 'tool',
              label: shortToolKey(rawName) || 'tool',
              text: human.detail,
              raw: `${rawName}${pCand ? ` (${pCand})` : ''}`,
            });
          } else if (m.role === 'assistant') {
            const txt = typeof m.content === 'string' ? m.content : (m.content?.text || '');
            if (txt.trim()) {
              latestAssistant = txt.trim();
              for (const dp of extractDocPathsFromText(txt, workingDir)) {
                if (!docSeen.has(dp)) { docSeen.add(dp); docPaths.push(dp); }
              }
            }
          } else if (m.role === 'error') {
            const errStr = typeof m.content === 'string' ? m.content : (m.content?.message || JSON.stringify(m.content || ''));
            if (errStr.trim()) {
              latestError = errStr.trim();
              rawLogs.push({ timestamp: m.createdAt || '', kind: 'error', label: 'error', text: sanitizeHumanText(errStr, 120) || '执行异常', raw: errStr.slice(0, 240) });
            }
          }
        }
        const entry = {
          latestTool,
          latestAssistant,
          latestError,
          userTurnCount,
          hasCollabDispatches,
          rawMessages: msgs,
          complete: res.data.hasMore === false || (!res.data.hasMore && !res.data.nextCursor && msgs.length < 40),
          docPaths: docPaths.slice(0, 4),
          rawLogs: rawLogs.slice(-8),
          fetchedAt: now,
        };
        if (!checking && rev === revisionFor(scopedWorkerId)) workerActCache.set(scopedWorkerId, entry);
        return entry;
      }
    } catch {}
    if (verify?.tree.has(scopedWorkerId)) verify.failed = true;
    return cached || null;
  }

  async function fetchSessionIndexResult(force = false, remote = null, verify = null) {
    // Remote snapshots never borrow or overwrite the local session index.
    if (remote) force = true;
    const now = getNow();
    const generation = indexGeneration;
    if (!force && !sessionIndexCache.degraded && sessionIndexCache.fetchedAt > 0 && (now - sessionIndexCache.fetchedAt) < SESSION_INDEX_TTL_MS) {
      return {
        map: sessionIndexCache.map,
        complete: Boolean(sessionIndexCache.complete),
        degraded: false,
        indexRetryPending: false,
        nextRetryAt: 0,
        error: '',
      };
    }
    if (!force && sessionIndexCache.degraded && sessionIndexCache.nextRetryAt > now) {
      return {
        map: sessionIndexCache.map,
        complete: false,
        degraded: true,
        indexRetryPending: true,
        nextRetryAt: sessionIndexCache.nextRetryAt,
        error: sessionIndexCache.lastError || 'list_sessions failed',
      };
    }
    let lastErr = '';
    try {
      const baseQuery = {
        ...(remote ? { device: remote } : {}),
        include_deleted: false,
        time_field: 'activity',
        order: 'desc',
        limit: SESSION_INDEX_PAGE_LIMIT,
      };
      const res = await hostCall('cindy_helper', 'list_sessions', baseQuery);
      if (res.ok && res.data) {
        const rawGroups = Array.isArray(res.data.groups) ? res.data.groups : null;
        const allGroupsFailed = Boolean(rawGroups && rawGroups.length > 0 && rawGroups.every((g) => !g || g.ok === false));
        if (!allGroupsFailed && (!remote || rawGroups?.some(g => g?.ok !== false && !g.local && g.deviceId === remote))) {
          const ownPage = data => data?.groups?.find(g => remote
            ? !g.local && g.deviceId === remote : g.local || g.deviceId === 'local') || (!remote ? data : null);
          const groups = rawGroups
            ? rawGroups.map((g) => (g && Array.isArray(g.sessions) ? { ...g, sessions: g.sessions.slice() } : g))
            : (Array.isArray(res.data.sessions) ? [{ ok: true, local: true, deviceId: 'local', sessions: res.data.sessions.slice(), hasMore: res.data.hasMore, has_more: res.data.has_more, nextCursor: res.data.nextCursor, next_cursor: res.data.next_cursor }] : []);
          const targetGroup = groups.find(g => g && g.ok !== false && Array.isArray(g.sessions) && (remote
            ? (!g.local && g.deviceId === remote)
            : (g.local || g.deviceId === 'local'))) || null;

          // Paginate through all available session pages (bounded by MAX_SESSION_INDEX_PAGES)
          // so active Orca workers and child tickets older than the top page are never crowded out
          // by historical archived sessions (list_sessions does not support status filtering).
          let complete = true;
          if (targetGroup) {
            let page = ownPage(res.data);
            const seenCursors = new Set();
            let pages = 1;
            while (page) {
              const hasMore = Boolean(page.hasMore || page.has_more);
              const cursor = typeof (page.nextCursor || page.next_cursor) === 'string'
                ? String(page.nextCursor || page.next_cursor).trim()
                : '';
              if (!hasMore && !cursor) break;
              if (!cursor || seenCursors.has(cursor) || pages >= MAX_SESSION_INDEX_PAGES) {
                complete = false;
                if (verify) throw new Error('Incomplete verification history');
                break;
              }
              seenCursors.add(cursor);
              pages += 1;
              const nextRes = await hostCall('cindy_helper', 'list_sessions', {
                ...baseQuery,
                cursor,
              });
              const nextPage = nextRes?.ok ? ownPage(nextRes.data) : null;
              if (!nextPage || nextPage.ok === false || !Array.isArray(nextPage.sessions)) {
                complete = false;
                if (verify) throw new Error('Incomplete verification history');
                break;
              }
              targetGroup.sessions.push(...nextPage.sessions);
              page = nextPage;
            }
          }

          if (verify && targetGroup) {
            for (const row of targetGroup.sessions) {
              const parent = row.parentSessionId || row.parent_session_id || row.leadSessionId;
              if (!parent || row.archived || ['archived','deleted'].includes(row.status)) continue;
              if (verify.tree.has(scopeSessionId(remote, parent)) &&
                  !verify.tree.has(scopeSessionId(remote, row.id))) verify.failed = true;
            }
          }

          const nextMap = new Map();
          for (const grp of groups) {
            if (!grp || grp.ok === false || !Array.isArray(grp.sessions)) continue;
            if (remote && (grp.local || grp.deviceId !== remote)) continue;
            if (grp.local && grp.deviceId && grp.deviceId !== 'local') localDeviceId = grp.deviceId;
            const devId = grp.local || grp.deviceId === 'local' ? null : (grp.deviceId || null);
            for (const s of grp.sessions) {
              if (!s || !s.id) continue;
              const parsed = parseScopedSessionId(s.id);
              if (parsed.deviceId && parsed.deviceId !== grp.deviceId && parsed.deviceId !== devId) continue;
              const rawId = parsed.rawSessionId;
              if (!rawId) continue;
              const scopedEntryId = scopeSessionId(devId, rawId);
              if (nextMap.has(scopedEntryId)) continue;
              const status = String(s.status || '').toLowerCase();
              const liveCompName = resolveCompanionDisplayName(s);
              const entry = {
                id: scopedEntryId,
                queuedCount: Number(s.queuedCount || s.queued_count || 0),
                rawId,
                createdAt: s.createdAt || s.created_at || null,
                rawTitle: s.title || '',
                title: liveCompName || s.title || '',
                status,
                archived: status === 'archived' || s.archived === true,
                phase: s.phase || '',
                reviewStatus: s.reviewStatus || s.review_status || '',
                activity: s.activity || null,
                source: s.source || '',
                companion: s.companion || null,
                companionId: s.companionId || s.botId || '',
                companionName: liveCompName || s.companionName || s.botName || s.companion?.name || '',
                creatorBotId: s.creator_bot_id || s.creatorBotId || '',
                orcaRole: s.orcaRole || '',
                taskKind: s.task_kind || s.taskKind || '',
                parentSessionId: s.parentSessionId || s.parent_session_id || s.leadSessionId || '',
                sessionUrl: buildSessionUrl(s.id, devId, s.sessionUrl),
                model: s.model || s.currentModel || s.current_route?.model || s.route?.model || '',
                workingDir: s.workingDir || s.workdir || '',
                userSendAt: s.userSendAt || s.user_send_at || '',
                isLocal: !devId,
                deviceId: devId,
                lastActivityAt: s.lastActivityAt || s.updatedAt || s.createdAt || '',
              };
              nextMap.set(entry.id, entry);
            }
          }
          if (!remote && indexGeneration === generation) {
            sessionIndexCache = {
              map: nextMap,
              fetchedAt: now,
              hasEverSucceeded: true,
              complete,
              degraded: false,
              failCount: 0,
              nextRetryAt: 0,
              lastError: '',
            };
          }
          return {
            map: nextMap,
            complete,
            degraded: false,
            indexRetryPending: false,
            nextRetryAt: 0,
            error: '',
          };
        }
        lastErr = 'All session index groups unavailable';
      } else {
        lastErr = res?.error || 'list_sessions unavailable';
      }
    } catch (err) {
      if (verify) verify.failed = true;
      lastErr = err?.message || 'list_sessions failed';
    }
    if (remote) return { map: new Map(), complete: false, degraded: true, error: lastErr };
    const failCount = sessionIndexCache.failCount + 1;
    const delayMs = INDEX_BACKOFF_STEPS_MS[Math.min(failCount - 1, INDEX_BACKOFF_STEPS_MS.length - 1)];
    const nextRetryAt = now + delayMs;
    sessionIndexCache = {
      ...sessionIndexCache,
      complete: false,
      degraded: true,
      failCount,
      nextRetryAt,
      lastError: lastErr || 'list_sessions failed',
    };
    return {
      map: sessionIndexCache.map,
      complete: false,
      degraded: true,
      indexRetryPending: true,
      nextRetryAt,
      error: sessionIndexCache.lastError,
    };
  }

  async function fetchSessionIndexMap(force = false) {
    const res = await fetchSessionIndexResult(force);
    return res.map;
  }

  function finalizeLeadHistoryCache(cache, receipts, maxCachedMessages = 600) {
    if (receipts && receipts.size > 0) {
      for (const row of cache.messagesById.values()) {
        if (row.role === 'tool_use' && row.toolUseId && receipts.has(row.toolUseId)) {
          const rec = receipts.get(row.toolUseId);
          cache.messagesById.set(rec.id, rec);
        }
      }
    }
    if (cache.messagesById.size > maxCachedMessages) {
      const keepCount = Math.max(480, Math.floor(maxCachedMessages * 0.8));
      const recent = [...cache.messagesById.values()]
        .sort((a, b) => parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt))
        .slice(0, keepCount);
      cache.messagesById = new Map(recent.map((m) => [m.id, m]));
      cache.leadHistoryPruned = true;
      cache.historyExhausted = false;
    }
    const windowHumanCount = [...cache.messagesById.values()].filter(isRealHumanUserMessage).length;
    cache.maxObservedLeadRounds = Math.max(cache.maxObservedLeadRounds, cache.observedHumanMsgIds.size, windowHumanCount);
    cache.hasInitialLoad = true;
    cache.revision = ++serial;
  }

  async function syncLeadHistory(cache, forceRefresh) {
    const requestId = cache.requestId;
    cache.dirty = false;
    const receipts = new Map();

    // Fast single-page load (latest 120 messages) for sub-second cold open;
    // do NOT prematurely prune to 600 here—caller finalizes with 2000+ ceiling for confirmed standalone tasks
    // or 600 ceiling for companion roots / unknown sessions.
    const args = {
      session_ids: [cache.leadSessionId],
      roles: ['user', 'tool_use', 'tool_result'],
      order: 'desc',
      limit: 120,
      include_rewound: false,
      include_full_history: false,
    };
    const res = await hostCall('cindy_helper', 'get_chat_history', args).catch(error => ({ ok: false, error: error?.message }));
    if (cache.requestId !== requestId) return null;
    if (!res.ok) {
      cache.dirty = true;
      cache.retryAt = getNow() + LIVE_POLL_BYPASS_MS;
      throw new Error(res.error || 'History unavailable');
    }
    cache.retryAt = 0;
    if (forceRefresh) {
      cache.messagesById.clear();
      cache.historyExhausted = false;
      cache.leadHistoryPruned = false;
    }
    let pageHasMore = false;
    let nextCursor = '';
    let page1RowsCount = 0;
    let page1TouchedExisting = false;
    if (res.ok) {
      const rows = Array.isArray(res.data?.messages) ? res.data.messages : [];
      page1RowsCount = rows.length;
      pageHasMore = Boolean(res.data?.hasMore);
      nextCursor = String(res.data?.nextCursor || res.data?.next_cursor || '').trim();
      for (const row of rows) {
        if (!row || !row.id) continue;
        if (cache.messagesById.has(row.id)) page1TouchedExisting = true;
        if (isRealHumanUserMessage(row)) {
          cache.observedHumanMsgIds.add(String(row.id));
        }
        if (row.role === 'tool_result') {
          if (row.toolUseId && !receipts.has(row.toolUseId)) receipts.set(row.toolUseId, row);
          continue;
        }
        cache.messagesById.set(row.id, row);
      }
    }

    return { requestId, pageHasMore, nextCursor, receipts, page1RowsCount, page1TouchedExisting, forceRefresh: Boolean(forceRefresh) };
  }

  async function syncLeadHistoryMorePages(cache, page1Info) {
    if (!page1Info || !page1Info.pageHasMore || !page1Info.nextCursor) return;
    const { requestId, receipts, forceRefresh } = page1Info;
    let cursor = page1Info.nextCursor;
    let pageHasMore = true;
    let pagesFetched = 1;
    let fetchedRowsTotal = Number(page1Info.page1RowsCount || 0);
    let stitchedIntoExhaustedCache = false;
    const seenCursors = new Set([cursor]);

    while (pagesFetched < MAX_STANDALONE_HISTORY_PAGES && fetchedRowsTotal < MAX_STANDALONE_HISTORY_MESSAGES) {
      const remaining = MAX_STANDALONE_HISTORY_MESSAGES - fetchedRowsTotal;
      if (remaining <= 0) break;
      const pageLimit = Math.min(120, remaining);
      const res = await hostCall('cindy_helper', 'get_chat_history', {
        session_ids: [cache.leadSessionId],
        roles: ['user', 'tool_use', 'tool_result'],
        order: 'desc',
        limit: pageLimit,
        cursor,
        include_rewound: false,
        include_full_history: false,
      }).catch(() => ({ ok: false }));
      if (cache.requestId !== requestId) return;
      if (!res.ok) {
        pageHasMore = true;
        break;
      }
      pagesFetched += 1;
      const rows = Array.isArray(res.data?.messages) ? res.data.messages : [];
      pageHasMore = Boolean(res.data?.hasMore);
      let addedNew = 0;
      let touchedExisting = false;
      for (const row of rows) {
        if (!row || !row.id) continue;
        fetchedRowsTotal += 1;
        if (cache.messagesById.has(row.id)) touchedExisting = true;
        if (isRealHumanUserMessage(row)) {
          cache.observedHumanMsgIds.add(String(row.id));
        }
        if (row.role === 'tool_result') {
          if (row.toolUseId && !receipts.has(row.toolUseId)) {
            receipts.set(row.toolUseId, row);
            if (!cache.messagesById.has(row.id)) addedNew += 1;
          }
          continue;
        }
        if (!cache.messagesById.has(row.id)) {
          cache.messagesById.set(row.id, row);
          addedNew += 1;
        }
      }
      if (!forceRefresh && cache.historyExhausted && !cache.leadHistoryPruned && (touchedExisting || addedNew === 0)) {
        stitchedIntoExhaustedCache = true;
        break;
      }
      const nextCur = String(res.data?.nextCursor || res.data?.next_cursor || '').trim();
      if (!pageHasMore || !nextCur || seenCursors.has(nextCur) || rows.length === 0 || addedNew === 0) {
        if (nextCur && seenCursors.has(nextCur)) pageHasMore = true;
        break;
      }
      seenCursors.add(nextCur);
      cursor = nextCur;
    }

    if (stitchedIntoExhaustedCache) {
      cache.historyExhausted = true;
      cache.historyHasMore = false;
      cache.leadHistoryPruned = false;
    } else if (!pageHasMore) {
      cache.historyExhausted = true;
      cache.historyHasMore = false;
      cache.leadHistoryPruned = false;
    } else {
      cache.historyExhausted = false;
      cache.historyHasMore = true;
    }
  }

  async function openingMessage(id, force = false) {
    const cached = openingBySession.get(id);
    if (!force && cached !== undefined) return cached;
    const res = await hostCall('cindy_helper', 'get_chat_history', {
      session_ids: [id], roles: ['user'], order: 'asc', limit: 1,
      include_rewound: false, include_full_history: false,
    }).catch(() => null);
    if (!res?.ok || res.data?.ok === false) return null;
    const first = res.data?.messages?.[0];
    if (!first || first.role !== 'user') {
      openingBySession.set(id, null);
      return null;
    }
    openingBySession.set(id, first);
    return first;
  }

  async function probeChildParent(id, index) {
    const first = await openingMessage(id);
    const scope = parseScopedSessionId(id);
    const parent = detectUpstreamParent(first ? [first] : [], null, index.get(id), false, scope, index);
    if (!parent) {
      if (openingBySession.has(id)) probedNoParentSet.set(id, true);
      return;
    }
    probedNoParentSet.delete(id);
    childToParentMap.set(id, parent.parentScopedId);
    if (!scope.isRemote) linkWorkerToLead(scope.rawSessionId, parent.parentScopedId);
  }

  async function resolveActiveChildrenForLead(scopedLeadId, sessionIndexMap, excludeIds = null) {
    if (!scopedLeadId || !sessionIndexMap || sessionIndexMap.size === 0) return [];
    const leadScope = parseScopedSessionId(scopedLeadId);
    const seenRaw = new Set();
    const candidates = [];

    for (const item of sessionIndexMap.values()) {
      if (!item || item.deviceId !== leadScope.deviceId || !item.rawId || seenRaw.has(item.rawId)) continue;
      seenRaw.add(item.rawId);
      if (item.rawId === leadScope.rawSessionId) continue;
      if (excludeIds && (excludeIds.has(item.id) || excludeIds.has(item.rawId))) continue;
      if (item.archived || ['archived','deleted'].includes(item.status)) continue;
      const src = String(item.source || '').toLowerCase();
      if (src === 'scheduler' || src === 'plugin-page') continue;

      const isOrcaWorker = isOrcaMember(item);
      const isCanonicalCompanion = isCompanionRoot(item);
      const hasExplicitParent = Boolean(item.parentSessionId);
      // Never exclude active non-companion orcaRole==='lead' coordinators or tickets by !hasUserSend:
      // if the user chimed into a dispatched Level-2 coordinator, userSendAt becomes non-empty, yet its
      // openingMessage still proves upstream lineage!
      if (isCanonicalCompanion) continue;

      if (hasExplicitParent) {
        const pScoped = scopeSessionId(item.deviceId, item.parentSessionId);
        childToParentMap.set(item.id, pScoped);
        if (item.isLocal) linkWorkerToLead(item.rawId, pScoped);
      }

      candidates.push({ item, isOrcaWorker });
    }

    // Never filter or bias by workingDir: cross-partner clone tickets run in each partner's own workspace directory!
    candidates.sort((a, b) =>
      (Number(b.isOrcaWorker) - Number(a.isOrcaWorker))
      || (parseTimestampMs(b.item.lastActivityAt) - parseTimestampMs(a.item.lastActivityAt))
    );

    const toProbe = [];
    for (const c of candidates) {
      const { item } = c;
      const cachedParent = childToParentMap.get(item.id)
        || (item.isLocal && workerToLeads.get(item.rawId)?.size > 0 ? [...workerToLeads.get(item.rawId)][0] : '');
      if (!cachedParent && !probedNoParentSet.has(item.id)) {
        toProbe.push(item);
      }
    }

    await mapLimited(toProbe, item => probeChildParent(item.id, sessionIndexMap));

    const matched = [];
    for (const c of candidates) {
      const { item, isOrcaWorker } = c;
      let parentId = childToParentMap.get(item.id) || '';
      if (!parentId) {
        const leads = item.isLocal && workerToLeads.get(item.rawId);
        if (leads && leads.size > 0) parentId = [...leads][0];
      }
      if (!parentId) continue;
      // Guard against stale handoff entries injecting an independent human main chat under a sender.
      if (!item.parentSessionId && !isOrcaWorker && !ownerId(item) && (probedNoParentSet.has(item.id) || item.userSendAt || item.user_send_at)) {
        if (probedNoParentSet.has(item.id)) {
          if (childToParentMap.get(item.id) === parentId) childToParentMap.delete(item.id);
          if (item.isLocal) {
            const ls = workerToLeads.get(item.rawId);
            if (ls) { ls.delete(parentId); if (!ls.size) workerToLeads.delete(item.rawId); }
          }
          continue;
        }
        const first = await openingMessage(item.id);
        if (first) {
          const verifiedParent = detectUpstreamParent([first], null, item, false, parseScopedSessionId(item.id), sessionIndexMap);
          if (!verifiedParent) {
            childToParentMap.delete(item.id);
            if (item.isLocal) workerToLeads.delete(item.rawId);
            probedNoParentSet.set(item.id, true);
            continue;
          }
        }
      }
      const pParsed = parseScopedSessionId(parentId);
      if (pParsed.scopedId === leadScope.scopedId || pParsed.rawSessionId === leadScope.rawSessionId) {
        matched.push({
          id: item.id,
          rawId: item.rawId,
          title: item.title || '',
          createdAt: item.createdAt,
          kind: isOrcaWorker ? 'worker' : 'ticket',
          model: item.model || '',
          phase: item.phase || '',
          sessionUrl: item.sessionUrl || buildSessionUrl(item.id, item.deviceId),
          lastActivityAt: item.lastActivityAt || '',
        });
      }
    }
    return matched;
  }

  async function resolvePeerHandoffRawIds(parentScopedId, model, sessionIndexMap, digestsMap = null) {
    const excludedRawIds = new Set();
    if (!model) return excludedRawIds;
    const parentScope = parseScopedSessionId(parentScopedId);
    const allNodes = [...(model.workers || []), ...(model.wrappedWorkers || [])];
    const seen = new Set();
    const humanCandidates = [];

    for (const w of allNodes) {
      if (!w || w.kind !== 'session' || !w.sessionId) continue;
      const parsed = parseScopedSessionId(w.sessionId);
      const rawId = w.rawSessionId || parsed.rawSessionId;
      const scopedId = scopeSessionId(parsed.deviceId || parentScope.deviceId, rawId);
      if (!rawId || !scopedId || scopedId === parentScope.scopedId || seen.has(scopedId)) continue;
      seen.add(scopedId);

      const meta = sessionIndexMap?.get(scopedId) || null;
      const dg = digestsMap?.get(scopedId) || null;
      if (!meta && !dg) continue;

      // Case 1: Independent canonical companion main chat -> peer handoff, never a child card.
      if (isCompanionRoot(meta) || isCompanionRoot(dg)) {
        excludedRawIds.add(rawId);
        continue;
      }

      // Skip genuine dispatched children / Orca workers / companion sub-topics.
      if (isOrcaMember(meta) || isOrcaMember(dg)) continue;
      const hasExplicitParent = Boolean(
        meta?.parentSessionId || meta?.parent_session_id
        || dg?.parentSessionId || dg?.parent_session_id
        || dg?.leadSessionId || dg?.lead_session_id
      );
      if (hasExplicitParent) continue;
      if (ownerId(meta) || ownerId(dg)) continue;

      // Case 2: Unparented non-worker non-companion session -> verify opening message origin.
      humanCandidates.push({ rawId, scopedId, parsed, meta, dg });
    }

    if (humanCandidates.length > 0) {
      await mapLimited(
        humanCandidates.filter((c) => !openingBySession.has(c.scopedId)),
        (c) => openingMessage(c.scopedId),
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      for (const c of humanCandidates) {
        const hasCachedOpening = openingBySession.has(c.scopedId);
        const first = hasCachedOpening ? openingBySession.get(c.scopedId) : null;
        if (first) {
          const verifiedParent = detectUpstreamParent(
            [first], c.dg, c.meta, false, c.parsed, sessionIndexMap
          );
          if (verifiedParent === null) {
            excludedRawIds.add(c.rawId);
            probedNoParentSet.set(c.scopedId, true);
          }
        } else if (Boolean(c.meta?.userSendAt || c.meta?.user_send_at || c.dg?.userSendAt || c.dg?.user_send_at)) {
          excludedRawIds.add(c.rawId);
        }
      }
    }

    for (const rawId of excludedRawIds) {
      const scopedChild = scopeSessionId(parentScope.deviceId, rawId);
      if (childToParentMap.get(scopedChild) === parentScope.scopedId) {
        childToParentMap.delete(scopedChild);
      }
      if (!parentScope.isRemote) {
        const leads = workerToLeads.get(rawId);
        if (leads) {
          leads.delete(parentScope.scopedId);
          if (leads.size === 0) workerToLeads.delete(rawId);
        }
      }
      const childCache = sessionCaches.get(scopedChild);
      if (childCache && childCache.parentView === parentScope.scopedId) {
        childCache.parentView = null;
        childCache.dirty = true;
        childCache.revision = ++serial;
      }
    }
    return excludedRawIds;
  }

  function buildFlowSnapshotModel(
    scopedLeadId,
    messages,
    digestsBySession,
    workerActBySession,
    workingDir,
    locale,
    sessionIndexMap = null,
    viewerSessionId = '',
    injectedChildren = [],
    upstream = undefined,
    leadRoundMeta = null,
    protectedAncestorIds = null,
    excludedPeerRawIds = null
  ) {
    const scopeInfo = parseScopedSessionId(scopedLeadId);
    const viewerScope = viewerSessionId ? parseScopedSessionId(viewerSessionId) : null;
    const leadIndex = sessionIndexMap?.get(scopedLeadId) || null;
    const leadDigest = digestsBySession.get(scopedLeadId) || null;
    if (upstream === undefined) upstream = detectUpstreamParent(messages, leadDigest, leadIndex, false, scopeInfo, sessionIndexMap);
    const upstreamParentIds = new Set(upstream ? [upstream.parentRawSid] : []);
    const createdSessionIds = new Set();
    const isExcludedPeer = (rawSid) => Boolean(rawSid && excludedPeerRawIds && excludedPeerRawIds.has(rawSid) && !createdSessionIds.has(rawSid));
    const leadLive = !scopeInfo.isRemote ? (liveTaskState.get(scopeInfo.rawSessionId) || null) : null;
    const leadTool = !scopeInfo.isRemote ? (liveToolActivity.get(scopeInfo.rawSessionId) || null) : null;

    const receiptCandidates = [];
    const toolResultsByUseId = new Map();
    const aliasToCanonical = new Map();
    const knownMetaBySid = new Map();
    const nowMs = getNow();
    let lastRealUserTurnAt = 0;

    for (const msg of messages) {
      if (!msg) continue;
      if (msg.role === 'tool_result' && msg.toolUseId) {
        toolResultsByUseId.set(msg.toolUseId, msg);
      } else if (isRealHumanUserMessage(msg)) {
        const ts = parseTimestampMs(msg.createdAt);
        if (ts > lastRealUserTurnAt) lastRealUserTurnAt = ts;
      }
    }

    // Pass 1: discover real worker / ticket / cross-session ids from tool results & reports
    for (const msg of messages) {
      if (!msg) continue;
      if (msg.role === 'tool_use') {
        const norm = extractNormalizedToolCall(msg.content);
        if (!norm) continue;
        const resMsg = msg.toolUseId ? toolResultsByUseId.get(msg.toolUseId) : null;
        const payload = resMsg ? parseToolResultPayload(resMsg.content) : null;
        if (norm.channel === 'orca') {
          const list = Array.isArray(payload?.workers)
            ? payload.workers
            : (Array.isArray(payload?.results) ? payload.results : (payload ? [payload] : []));
          for (const item of list) {
            const rec = extractWorkerRecordFields(item);
            if (!rec) continue;
            if (rec.sessionId) {
              if (rec.workerId) aliasToCanonical.set(rec.workerId, rec.sessionId);
              const prev = knownMetaBySid.get(rec.sessionId) || {};
              knownMetaBySid.set(rec.sessionId, {
                sessionId: rec.sessionId,
                workerId: rec.workerId || prev.workerId || '',
                role: rec.role || prev.role || '',
                label: rec.label || prev.label || '',
                title: rec.title || prev.title || '',
                model: rec.model || prev.model || '',
                archived: rec.status === 'archived' || rec.status === 'deleted' || Boolean(prev.archived),
              });
            }
          }
        } else if (norm.channel === 'session') {
          const sid = sessionTarget(norm.input, payload, sessionIndexMap, scopeInfo);
          if (norm.input.receipt_status || upstreamParentIds.has(sid)) continue;
          const wakeKindP1 = String(payload?.wake_kind || payload?.wakeKind || '').toLowerCase();
          const hasInputTargetP1 = Boolean(norm.input.target_session_id || norm.input.session_id || norm.input.sessionId || norm.input.partner_id || norm.input.bot_id || norm.input.recipient);
          if (sid && (wakeKindP1 === 'created' || !hasInputTargetP1)) createdSessionIds.add(sid);
          if (isExcludedPeer(sid)) continue;
          if (sid) {
            const prev = knownMetaBySid.get(sid) || {};
            const tTitle = payload?.target_title || payload?.title || norm.input?.title || prev.title || '';
            knownMetaBySid.set(sid, {
              sessionId: sid,
              workerId: sid,
              role: tTitle || prev.role || '',
              label: prev.label || '',
              title: tTitle || prev.title || '',
              model: payload?.model || payload?.current_route?.model || norm.input?.model || prev.model || '',
              sessionUrl: payload?.sessionUrl || payload?.session_url || prev.sessionUrl || '',
              archived: String(payload?.status || '').toLowerCase() === 'archived' || Boolean(prev.archived),
            });
          }
        }
      } else if (msg.role === 'user') {
        for (const rep of extractWorkerReportInfos(msg)) {
          if (rep.senderSessionId && rep.hasReceipt && rep.senderLabel) {
            const sender = parseScopedSessionId(msg.agentMeta?.origin?.senderSessionId);
            if (!sender.deviceId || sender.deviceId === scopeInfo.deviceId) {
              receiptCandidates.push({ rawId: rep.senderSessionId, title: rep.senderLabel,
                kind: rep.reportKind, receivedAt: parseTimestampMs(msg.createdAt) });
            }
          }
          if (rep.senderSessionId && rep.workerId && !upstreamParentIds.has(rep.senderSessionId)) {
            aliasToCanonical.set(rep.workerId, rep.senderSessionId);
          }
        }
      }
    }

    // Compaction removes launch IDs. Only consider an exact title/role in the
    // same device and lineage. A receipt can arrive hours after creation.
    const recovered = new Set();
    function recoverLaunch(spec, ts, worker = false) {
      const names = new Set([spec.title, spec.role, spec.label].map(normalizeRoleKey).filter(Boolean));
      if (!names.size || !ts) return '';
      const hits = new Set();
      function consider(row, linked) {
        const id = row.rawId || parseScopedSessionId(row.id).rawSessionId;
        if (!id || id === scopeInfo.rawSessionId || upstreamParentIds.has(id)) return;
        const meta = sessionIndexMap?.get(scopeSessionId(scopeInfo.deviceId, id)) || row;
        if (isCompanionRoot(meta) || ['scheduler', 'plugin-page'].includes(meta.source) ||
            (row.kind === 'worker' || isOrcaMember(meta)) !== worker) return;
        if (meta.parentSessionId) {
          const parent = parseScopedSessionId(meta.parentSessionId);
          if (scopeSessionId(parent.deviceId || scopeInfo.deviceId, parent.rawSessionId) !== scopedLeadId) return;
          linked = true;
        }
        // A title and time alone cannot establish ownership of a live task.
        // Let the opening-message probe establish the parent before injection.
        const knownParent = childToParentMap.get(meta.id);
        if (knownParent && knownParent !== scopedLeadId) return;
        if (!linked && !meta.archived && knownParent !== scopedLeadId) return;
        const created = parseTimestampMs(meta.createdAt || row.createdAt);
        if (created ? Math.abs(created - ts) > 120000 : !linked) return;
        if (row.receivedAt && row.receivedAt < ts) return;
        const title = row.rawTitle || row.title || '';
        const parsed = worker ? parseWorkerTitle(title) : {};
        if (worker && spec.label && parsed.label && parsed.label!==parsed.role &&
            normalizeRoleKey(spec.label)!==normalizeRoleKey(parsed.label)) return;
        if ([title, parsed.role, parsed.label].some(v => v && names.has(normalizeRoleKey(v)))) hits.add(id);
      }
      for (const item of sessionIndexMap?.values() || []) {
        if (item.deviceId === scopeInfo.deviceId) consider(item, false);
      }
      for (const item of injectedChildren || []) consider(item, true);
      for (const item of receiptCandidates) consider(item, true);
      if (hits.size !== 1) return '';
      const [id] = hits;
      if (recovered.has(id)) return '';
      recovered.add(id);
      return id;
    }

    const nodesMap = new Map();
    const events = [];

    const leadCompanionName = resolveCompanionDisplayName(leadIndex, leadDigest);
    const leadNode = {
      id: scopedLeadId,
      sessionId: scopedLeadId,
      rawSessionId: scopeInfo.rawSessionId,
      kind: 'lead',
      stage: 0,
      role: String(locale || '').toLowerCase().startsWith('en') ? 'Lead' : '主控',
      title: leadCompanionName || leadDigest?.title || leadIndex?.title || (String(locale || '').toLowerCase().startsWith('en') ? 'Current Task' : '当前任务'),
      phase: normalizePhase(leadDigest?.phase || leadIndex?.phase, leadLive),
      modelDisplay: formatModelDisplay(
        leadDigest?.current_route?.model || leadDigest?.currentRoute?.model || leadDigest?.model || leadIndex?.model || ''
      ),
      liveToolHuman: leadTool && leadTool.inFlight ? leadTool.human : null,
      sessionUrl: buildSessionUrl(scopedLeadId, scopeInfo.deviceId, leadDigest?.sessionUrl, leadIndex?.sessionUrl),
      dispatchCount: 0,
      reportCount: 0,
      reworkCount: 0,
      workerCount: 0,
      activeWorkerCount: 0,
      lastActivityAt: 0,
    };
    nodesMap.set(leadNode.id, leadNode);

    function resolveCanonical(rawSid, workerId, role, label, kind) {
      if (rawSid) return aliasToCanonical.get(rawSid) || rawSid;
      if (workerId && aliasToCanonical.has(workerId)) return aliasToCanonical.get(workerId);
      if (workerId && isSessionIdLike(workerId)) return parseScopedSessionId(workerId).rawSessionId;
      if (workerId) return workerId;
      return `provisional:${kind}:${normalizeRoleKey(label || role) || 'member'}`;
    }

    function ensureWorker({ sessionId, workerId, role, label, title, kind = 'worker', sessionUrl = '' }) {
      const rawSid = sessionId ? parseScopedSessionId(sessionId).rawSessionId : '';
      let id = resolveCanonical(rawSid, workerId, role, label, kind);
      let node = nodesMap.get(id);
      if (!node && !rawSid && role && (kind!=='worker' || (!workerId && !label))) {
        // Match existing ticket/session/subagent node by normalized role key when report omits sessionId
        const rk = normalizeRoleKey(role);
        for (const cand of nodesMap.values()) {
          if (cand.kind === 'lead') continue;
          if (rk && (normalizeRoleKey(cand.role) === rk || normalizeRoleKey(cand.title) === rk)) {
            node = cand;
            id = cand.id;
            break;
          }
        }
      }
      // Orca worker IDs are routing handles, not chat session IDs.
      const effectiveRawSid = aliasToCanonical.get(rawSid || workerId) || rawSid ||
        (kind !== 'worker' && isSessionIdLike(id) ? parseScopedSessionId(id).rawSessionId : '');
      const scopedSid = effectiveRawSid ? scopeSessionId(scopeInfo.deviceId, effectiveRawSid) : null;
      const meta = effectiveRawSid ? knownMetaBySid.get(effectiveRawSid) : null;
      const parsedT = parseWorkerTitle(title || meta?.title || '');

      const defaultRoleByKind = {
        ticket: '独立工单',
        session: '跨会话协同',
        subagent: '子任务',
        workflow: '动态工作流',
        swarm: '蜂群成员',
        worker: '成员',
      };

      if (!node) {
        const rawFinalRole = role || meta?.role || parsedT.role || label || meta?.label || defaultRoleByKind[kind] || '成员';
        const cleanFinalRole = sanitizeHumanText(rawFinalRole, 22) || rawFinalRole;
        const finalLabel = label || meta?.label || parsedT.label || '';
        node = {
          id,
          sessionId: scopedSid,
          rawSessionId: effectiveRawSid || null,
          workerId: workerId || meta?.workerId || null,
          kind,
          role: clipChars(cleanFinalRole, 18),
          label: finalLabel,
          title: title || meta?.title || cleanFinalRole,
          stage: 1,
          phase: 'idle',
          runtimeState: 'idle',
          outcome: null,
          reviewStatus: null,
          syntheticPhase: '',
          syntheticRuntimeState: '',
          syntheticOutcome: null,
          queuedCount: 0,
          dispatchCount: 0,
          reportCount: 0,
          reworkCount: 0,
          lastReportStatus: 'ok',
          lastReviewStatus: null,
          lastExplicitReviewStatus: null,
          latestDispatchRaw: '',
          latestOutputRaw: '',
          reworkReasonRaw: '',
          interruptReasonRaw: '',
          errorText: '',
          docPaths: [],
          relatedDocPath: null,
          milestones: [],
          rawLogs: [],
          liveToolHuman: null,
          sessionUrl: sessionUrl || meta?.sessionUrl || (scopedSid ? buildSessionUrl(scopedSid, scopeInfo.deviceId) : ''),
          archived: Boolean(meta?.archived),
          sessionIndexMatched: false,
          isCanonicalCompanion: false,
          isCurrentSession: false,
          startedAt: 0,
          lastDispatchAt: 0,
          lastReportAt: 0,
          lastInterruptAt: 0,
          lastActivityAt: 0,
        };
        node.stage = classifyNodeStage(node);
        nodesMap.set(id, node);
      } else {
        if (scopedSid && !node.sessionId) {
          node.sessionId = scopedSid;
          node.rawSessionId = effectiveRawSid;
          node.sessionUrl = sessionUrl || meta?.sessionUrl || buildSessionUrl(scopedSid, scopeInfo.deviceId);
        } else if (sessionUrl && !node.sessionUrl) {
          node.sessionUrl = sessionUrl;
        }
        // Preserve 'ticket' over generic 'session' when a session-origin report arrives later
        if (kind === 'ticket' && node.kind === 'session') {
          node.kind = 'ticket';
        }
        const genericNames = new Set(['成员', 'Worker', '独立工单', '跨会话协同', '子任务']);
        if (role && genericNames.has(node.role)) {
          const cleanR = sanitizeHumanText(role, 22) || role;
          node.role = clipChars(cleanR, 18);
          node.stage = classifyNodeStage(node);
        }
        if (kind==='worker' && label && label!==role) {
          node.label=label;
          node.stage=classifyNodeStage(node);
        }
        if (meta?.archived) node.archived = true;
      }
      if (effectiveRawSid) aliasToCanonical.set(effectiveRawSid, id);
      return node;
    }

    // Track confirmed rework signals (needs_fix report followed by re-dispatch, or explicit return stamp)
    const needsFixByWorker = new Map();

    for (const msg of messages) {
      if (!msg) continue;
      const tsMs = parseTimestampMs(msg.createdAt);

      if (msg.role === 'tool_use') {
        const norm = extractNormalizedToolCall(msg.content);
        if (!norm) continue;
        const { channel, action, input } = norm;
        const resMsg = msg.toolUseId ? toolResultsByUseId.get(msg.toolUseId) : null;
        const payload = resMsg ? parseToolResultPayload(resMsg.content) : null;

        const compacted = isCompactedToolResult(resMsg, payload);
        // A compacted acknowledgement is neither a live job nor proof of success.
        // Unresolved launches remain in history only, never as toolUseId cards.
        if (compacted && ['workflow', 'swarm', 'subagent'].includes(channel)) continue;
        if (channel === 'orca') {
          if (action === 'create_workers') {
            const specs = Array.isArray(input.workers) ? input.workers : [];
            const resArr = Array.isArray(payload?.workers) ? payload.workers : (Array.isArray(payload?.results) ? payload.results : []);
            const count = Math.max(specs.length, resArr.length);
            for (let i = 0; i < count; i++) {
              const spec = specs[i] || {};
              const rec = extractWorkerRecordFields(resArr[i] || {}) || {};
              if (compacted && !rec.sessionId) {
                rec.sessionId = recoverLaunch(spec, tsMs, true);
                if (!rec.sessionId) continue;
              }
              if (!rec.sessionId && !rec.workerId && (resArr[i]?.ok === false || resArr[i]?.created === false)) continue;
              const node = ensureWorker({
                sessionId: rec.sessionId,
                workerId: rec.workerId,
                role: spec.role || rec.role || spec.label || `成员${i + 1}`,
                label: spec.label || rec.label || '',
                title: rec.title,
              });
              node.dispatchCount += 1;
              if (tsMs > 0) {
                node.startedAt = tsMs;
                node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
              const brief = spec.initial_task || spec.task || spec.message || '';
              if (brief) node.latestDispatchRaw = brief;
              leadNode.dispatchCount += 1;
              events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(brief), text: brief });
            }
          } else if (action === 'create_worker') {
            const rec = extractWorkerRecordFields(payload || {}) || {};
            if (compacted && !rec.sessionId) {
              rec.sessionId = recoverLaunch(input, tsMs, true);
              if (!rec.sessionId) continue;
            }
            if (rec.sessionId || rec.workerId || !(resMsg?.isError || payload?.ok === false)) {
              const node = ensureWorker({
                sessionId: rec.sessionId,
                workerId: rec.workerId,
                role: input.role || rec.role || input.label || '成员',
                label: input.label || rec.label || '',
                title: rec.title,
              });
              node.dispatchCount += 1;
              if (tsMs > 0) {
                node.startedAt = tsMs;
                node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
              const brief = input.initial_task || input.task || input.message || '';
              if (brief) node.latestDispatchRaw = brief;
              leadNode.dispatchCount += 1;
              events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(brief), text: brief });
            }
          } else if (action === 'send_to_worker') {
            const rec = extractWorkerRecordFields(payload || {}) || {};
            const rawTarget = input.target_session_id || payload?.target_session_id || '';
            const wid = rec.workerId || input.worker_id || '';
            const sid = rec.sessionId || aliasToCanonical.get(wid) ||
              (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : '');
            if (!sid && (compacted || !wid)) continue;
            const node = ensureWorker({
              sessionId: sid,
              workerId: wid,
              role: rec.role || parseWorkerTitle(rec.title || payload?.target_title || '').role,
              label: rec.label,
              title: rec.title || payload?.target_title || '',
            });
            const body = typeof input.message === 'string' ? input.message : '';
            const stamp = flowStamp(body);
            // Strictly distinguish confirmed review rejection / explicit return stamp from normal multi-round follow-ups!
            const isExplicitRework = Boolean(
              stamp?.kind === 'return'
              || needsFixByWorker.get(node.id)
            );
            if (isExplicitRework) {
              node.reworkCount += 1;
              node.reworkReasonRaw = body;
              needsFixByWorker.delete(node.id);
            }
            node.dispatchCount += 1;
            if (tsMs > 0) {
              node.startedAt = tsMs;
              node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
            }
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (body) node.latestDispatchRaw = body;
            if (resMsg?.isError || payload?.ok === false) {
              node.syntheticPhase = 'error';
              node.syntheticOutcome = 'failed';
              node.errorText = extractResultText(payload) || '派单执行失败';
            } else {
              node.syntheticPhase = '';
              node.syntheticRuntimeState = '';
              node.syntheticOutcome = null;
              node.lastReviewStatus = null;
            }
            leadNode.dispatchCount += 1;
            events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp, text: body });
          } else if (action === 'interrupt_worker' || action === 'stop_worker' || action === 'cancel_worker' || action === 'kill_worker') {
            const rec = extractWorkerRecordFields(payload || {}) || {};
            const rawTarget = input.target_session_id || payload?.target_session_id || '';
            const wid = rec.workerId || input.worker_id || '';
            const sid = rec.sessionId || aliasToCanonical.get(wid) ||
              (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : '');
            if (!sid && !wid) continue;
            const node = ensureWorker({
              sessionId: sid,
              workerId: wid,
              role: rec.role || parseWorkerTitle(rec.title || payload?.target_title || '').role,
              label: rec.label,
              title: rec.title || payload?.target_title || '',
            });
            // Control actions MUST NOT increment dispatchCount / roundCount or lastDispatchAt!
            const reasonText = typeof input.reason === 'string'
              ? input.reason
              : (typeof input.message === 'string' ? input.message : '');
            if (tsMs > 0) {
              node.lastInterruptAt = Math.max(node.lastInterruptAt || 0, tsMs);
              node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            }
            if (reasonText) node.interruptReasonRaw = reasonText;
            const isStopOnly = action === 'stop_worker' || action === 'kill_worker';
            const isCancel = action === 'cancel_worker';
            node.syntheticRuntimeState = isStopOnly ? 'stopped' : 'interrupted';
            node.syntheticOutcome = isCancel ? 'cancelled' : 'interrupted';
            node.syntheticPhase = isStopOnly ? 'stopped' : 'interrupted';
            events.push({ kind: 'interrupt', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, text: reasonText });
          } else if (action === 'archive_worker' || action === 'delete_worker' || action === 'remove_worker') {
            const rec = extractWorkerRecordFields(payload || {}) || {};
            const rawTarget = input.target_session_id || payload?.target_session_id || '';
            const wid = rec.workerId || input.worker_id || '';
            const sid = rec.sessionId || aliasToCanonical.get(wid) ||
              (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : '');
            const existing = (sid && nodesMap.get(aliasToCanonical.get(sid) || sid)) || (wid && nodesMap.get(aliasToCanonical.get(wid) || wid));
            if (existing && !(resMsg?.isError || payload?.ok === false)) {
              existing.archived = true;
            }
          }
        } else if (channel === 'session') {
          let sid = sessionTarget(input, payload, sessionIndexMap, scopeInfo);
          if (compacted && !sid && !input.receipt_status) {
            sid = recoverLaunch(input, tsMs);
            if (!sid) continue;
          }
          // Replies sent back to the creator are not new assignments.
          if (input.receipt_status || upstreamParentIds.has(sid)) continue;
          const wakeKind = String(payload?.wake_kind || payload?.wakeKind || '').toLowerCase();
          const hasInputTarget = Boolean(input.target_session_id || input.session_id || input.sessionId || input.partner_id || input.bot_id || input.recipient);
          const kind = (wakeKind === 'created' || !hasInputTarget) ? 'ticket' : 'session';
          if (sid && kind === 'ticket') createdSessionIds.add(sid);
          if (kind === 'session' && isExcludedPeer(sid)) continue;
          const dispatchBody = typeof input.message === 'string'
            ? input.message
            : (typeof input.prompt === 'string' ? input.prompt : (typeof input.task === 'string' ? input.task : ''));
          const rawRole = payload?.target_title || payload?.title || input.title || payload?.partner_name || input.partner_name || payload?.target_name || '';
          const fallbackRole = sanitizeHumanText(dispatchBody, 16) || (kind === 'ticket' ? '独立工单' : '跨会话协同');
          const node = ensureWorker({
            sessionId: sid,
            workerId: sid || msg.toolUseId || `${kind}-${events.length + 1}`,
            role: rawRole || fallbackRole,
            label: kind,
            title: payload?.target_title || input.title || rawRole || fallbackRole,
            kind,
            sessionUrl: payload?.sessionUrl || payload?.session_url || '',
          });
          node.dispatchCount += 1;
          if (tsMs > 0) {
            node.startedAt = tsMs;
            node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
          }
          node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
          if (dispatchBody) node.latestDispatchRaw = dispatchBody;
          if (String(payload?.status || '').toLowerCase() === 'archived') node.archived = true;
          if (resMsg?.isError || payload?.ok === false) {
            node.syntheticPhase = 'error';
            node.syntheticOutcome = 'failed';
            node.errorText = extractResultText(payload) || '派单执行失败';
          } else {
            node.syntheticPhase = compacted ? '' : 'running';
            node.syntheticOutcome = null;
            node.lastReviewStatus = null;
          }
          leadNode.dispatchCount += 1;
          events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(dispatchBody), text: dispatchBody });
        } else if (channel === 'workflow') {
          const wfId = payload?.workflowId || payload?.taskId || msg.toolUseId || `wf-${events.length + 1}`;
          const desc = typeof input.Description === 'string' ? input.Description : (typeof input.description === 'string' ? input.description : '');
          const node = ensureWorker({
            sessionId: isSessionIdLike(wfId) ? wfId : '',
            workerId: String(wfId),
            role: sanitizeHumanText(desc, 18) || '动态工作流',
            label: 'workflow',
            title: desc || '动态工作流',
            kind: 'workflow',
          });
          node.dispatchCount += 1;
          if (tsMs > 0) {
            node.startedAt = tsMs;
            node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
          }
          node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
          if (desc) node.latestDispatchRaw = desc;
          if (!resMsg) {
            node.syntheticPhase = 'running';
          } else {
            const resText = extractResultText(payload);
            const st = String(payload?.status || '').toLowerCase();
            const resTs = parseTimestampMs(resMsg.createdAt) || tsMs;
            if (resMsg.isError || payload?.ok === false || st === 'failed' || st === 'error') {
              node.reportCount += 1;
              if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
              node.syntheticPhase = 'error';
              node.syntheticOutcome = 'failed';
              node.errorText = resText || '工作流执行失败';
            } else if (payload?.background === true || st === 'running' || st === 'started') {
              node.syntheticPhase = 'running';
              node.syntheticOutcome = null;
            } else {
              node.reportCount += 1;
              if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
              node.syntheticPhase = 'done';
              node.syntheticOutcome = 'succeeded';
              if (resText) {
                node.latestOutputRaw = resText;
                for (const dp of extractDocPathsFromText(resText, workingDir)) {
                  if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
                }
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, resTs);
            }
          }
          leadNode.dispatchCount += 1;
          events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: desc });
        } else if (channel === 'swarm') {
          const baseName = typeof input.name === 'string' && input.name.trim() ? input.name.trim() : '蜂群成员';
          const brief = typeof input.brief === 'string' ? input.brief : '';
          const tasks = Array.isArray(input.tasks) && input.tasks.length > 0 ? input.tasks : null;
          const count = tasks ? tasks.length : Math.max(1, Math.min(12, Number(input.n || 1)));
          const resList = Array.isArray(payload?.workers) ? payload.workers : (Array.isArray(payload?.members) ? payload.members : []);
          for (let i = 0; i < count; i++) {
            const shardName = count > 1 ? `${baseName}-${i + 1}` : baseName;
            const rec = extractWorkerRecordFields(resList[i] || (count === 1 ? payload : {}) || {}) || {};
            const sliceBrief = tasks ? `${brief}\n${String(tasks[i] || '')}`.trim() : brief;
            const node = ensureWorker({
              sessionId: rec.sessionId,
              workerId: rec.workerId || `${msg.toolUseId || 'swarm'}-${shardName}`,
              role: rec.role || shardName,
              label: shardName,
              title: rec.title || shardName,
              kind: 'swarm',
            });
            node.dispatchCount += 1;
            if (tsMs > 0) {
              node.startedAt = tsMs;
              node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
            }
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (sliceBrief) node.latestDispatchRaw = sliceBrief;
            if (resMsg?.isError || payload?.ok === false) {
              node.syntheticPhase = 'error';
              node.errorText = extractResultText(payload) || '拉起蜂群失败';
            } else {
              node.syntheticPhase = 'running';
            }
            leadNode.dispatchCount += 1;
            events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: sliceBrief });
          }
        } else if (channel === 'subagent') {
          const subId = payload?.conversationId || payload?.sessionId || payload?.agentId || input.Recipient || input.conversationId || msg.toolUseId || `sub-${events.length + 1}`;
          const role = input.Role || input.TypeName || input.subagent_type || input.description || '子任务';
          const prompt = input.Prompt || input.Message || input.prompt || input.description || '';
          const node = ensureWorker({
            sessionId: isSessionIdLike(subId) ? subId : '',
            workerId: String(subId),
            role,
            label: input.TypeName || 'subagent',
            kind: 'subagent',
          });
          node.dispatchCount += 1;
          if (tsMs > 0) {
            node.startedAt = tsMs;
            node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
          }
          node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
          if (prompt) node.latestDispatchRaw = prompt;
          if (!resMsg) {
            node.syntheticPhase = 'running';
          } else {
            const resText = extractResultText(payload);
            const st = String(payload?.status || '').toLowerCase();
            const resTs = parseTimestampMs(resMsg.createdAt) || tsMs;
            const isExplicitDone = st === 'done' || st === 'completed' || st === 'finished' || payload?.done === true;
            const isExplicitRunning = st === 'started' || st === 'running' || st === 'queued' || st === 'pending' || payload?.background === true;
            const isAsyncLaunchTool = action === 'invoke_subagent' || action === 'spawn_agent';
            const looksLikeLaunchAck = isAsyncLaunchTool && !isExplicitDone && (
              isExplicitRunning
              || !resText
              || resText.length < 18
              || /^(?:subagent|agent)\s+(?:started|launched|invoked|running)/i.test(resText)
            );
            if (resMsg.isError || payload?.ok === false || st === 'failed' || st === 'error') {
              node.reportCount += 1;
              if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
              node.syntheticPhase = 'error';
              node.syntheticOutcome = 'failed';
              node.errorText = resText || '子任务执行失败';
            } else if (!looksLikeLaunchAck) {
              node.reportCount += 1;
              if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
              node.syntheticPhase = 'done';
              node.syntheticOutcome = 'succeeded';
              if (resText) {
                node.latestOutputRaw = resText;
                for (const dp of extractDocPathsFromText(resText, workingDir)) {
                  if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
                }
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, resTs);
            } else {
              node.syntheticPhase = 'running';
            }
          }
          leadNode.dispatchCount += 1;
          events.push({ kind: 'dispatch', fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: prompt });
        }
      } else if (msg.role === 'user') {
        const reports = extractWorkerReportInfos(msg);
        for (const rep of reports) {
          if (upstreamParentIds.has(rep.senderSessionId)) continue;
          if (rep.reportKind === 'session') {
            const partner = !rep.senderSessionId && partnerOfMessage(msg, sessionIndexMap, scopeInfo);
            const sid = rep.senderSessionId || partner?.rawId || parseScopedSessionId(partner?.id).rawSessionId;
            if (isExcludedPeer(sid)) continue;
            if (upstreamParentIds.has(sid) || (!sid && upstream?.title &&
                companionKey(rep.senderLabel) === companionKey(upstream.title))) continue;
            const known = sid ? nodesMap.get(sid) : null;
            const matched = !sid && rep.senderLabel && [...nodesMap.values()].find(n =>
              n.dispatchCount && companionKey(n.role) === companionKey(rep.senderLabel));
            if (!rep.hasReceipt && !known?.dispatchCount && !matched) continue;
            rep.senderSessionId = sid || matched?.rawSessionId || '';
          }
          const node = ensureWorker({
            sessionId: rep.senderSessionId,
            workerId: rep.workerId,
            role: rep.senderLabel || (rep.reportKind === 'session' ? '独立工单' : '成员'),
            kind: rep.reportKind || 'worker',
          });
          const rStatus = rep.blocked ? 'blocked' : classifyReportStatus(rep.text, rep.failed, rep.receiptStatus, rep.reviewStatus);
          const revStatus = classifyReportReview(rep.text, rep.receiptStatus, rep.reviewStatus);
          const explicitRevStatus = classifyReportReview('', rep.receiptStatus, rep.reviewStatus);
          node.reportCount += 1;
          node.lastReportStatus = rStatus;
          node.lastReviewStatus = revStatus;
          node.lastExplicitReviewStatus = explicitRevStatus;
          node.latestOutputRaw = rep.text;
          if (tsMs > 0) node.lastReportAt = Math.max(node.lastReportAt, tsMs);
          node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
          if (rStatus === 'error') {
            node.syntheticPhase = 'error';
            node.syntheticOutcome = 'failed';
            node.errorText = rep.text;
          } else if (rStatus === 'cancelled') {
            node.syntheticPhase = 'interrupted';
            node.syntheticRuntimeState = 'interrupted';
            node.syntheticOutcome = 'cancelled';
          } else if (rStatus === 'interrupted') {
            node.syntheticPhase = 'interrupted';
            node.syntheticRuntimeState = 'interrupted';
            node.syntheticOutcome = 'interrupted';
          } else if (rStatus === 'blocked') {
            node.syntheticPhase = 'waiting';
            node.syntheticOutcome = null;
          } else if (rStatus === 'needs_fix' || rStatus === 'rejected') {
            node.syntheticPhase = 'needs_fix';
            node.syntheticOutcome = 'succeeded';
          } else {
            node.syntheticPhase = 'done';
            node.syntheticOutcome = 'succeeded';
            node.errorText = '';
          }
          for (const dp of extractDocPathsFromText(rep.text, workingDir)) {
            if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
          }
          if (rStatus === 'needs_fix' || rStatus === 'rejected') {
            needsFixByWorker.set(node.id, rep.text);
          } else if (rStatus === 'ok') {
            needsFixByWorker.delete(node.id);
          }
          leadNode.reportCount += 1;
          events.push({ kind: 'report', fromId: node.id, toId: leadNode.id, workerId: node.id, tsMs, stamp: rep.stamp, text: rep.text, status: rStatus, reviewStatus: revStatus });
        }
      }
    }

    // Merge active resident Orca workers & unarchived secondary tickets discovered from session index
    // (guarantees zero misses on long sessions where workers were spawned >120 messages ago!)
    if (Array.isArray(injectedChildren) && injectedChildren.length > 0) {
      for (const ch of injectedChildren) {
        if (!ch || !ch.rawId || upstreamParentIds.has(ch.rawId) || isExcludedPeer(ch.rawId)) continue;
        const parsedT = parseWorkerTitle(ch.title || '');
        const existingMeta = knownMetaBySid.get(ch.rawId) || {};
        if (ch.model && !existingMeta.model) {
          knownMetaBySid.set(ch.rawId, { ...existingMeta, sessionId: ch.rawId, model: ch.model, title: ch.title || existingMeta.title || '' });
        }
        const existingNode = nodesMap.get(resolveCanonical(ch.rawId, ch.rawId, '', '', ch.kind || 'worker'));
        const node = ensureWorker({
          sessionId: ch.id,
          workerId: ch.rawId,
          role: parsedT.role || ch.title || (ch.kind === 'worker' ? '协同成员' : '独立工单'),
          label: parsedT.label || '',
          title: ch.title || parsedT.role || '',
          kind: (ch.kind === 'worker' || !existingNode) ? (ch.kind || 'worker') : existingNode.kind,
          sessionUrl: ch.sessionUrl || '',
        });
        if (node.dispatchCount === 0) node.dispatchCount = 1;
        const chTs = parseTimestampMs(ch.lastActivityAt || '');
        if (chTs > node.lastActivityAt) node.lastActivityAt = chTs;
        if (!node.startedAt && chTs > 0) node.startedAt = chTs;
      }
    }

    // Collect explicit [flow <feature> return <ref>] roleLinks
    const returnPairs = new Map();
    for (const ev of events) {
      if (!ev.stamp || !ev.stamp.ref || ev.stamp.kind !== 'return' || !ev.workerId) continue;
      const key = `${ev.stamp.feature}::${ev.stamp.ref}`;
      if (!returnPairs.has(key)) returnPairs.set(key, { fromIds: new Set(), toIds: new Set() });
      const bucket = returnPairs.get(key);
      if (ev.kind === 'report') bucket.fromIds.add(ev.workerId);
      if (ev.kind === 'dispatch') bucket.toIds.add(ev.workerId);
    }
    const roleLinksMap = new Map();
    for (const bucket of returnPairs.values()) {
      if (bucket.fromIds.size === 1 && bucket.toIds.size === 1) {
        const fromId = [...bucket.fromIds][0];
        const toId = [...bucket.toIds][0];
        if (fromId !== toId && nodesMap.has(fromId) && nodesMap.has(toId)) {
          const lk = `${fromId}->${toId}`;
          const prev = roleLinksMap.get(lk) || { id: lk, kind: 'return', fromId, toId, count: 0 };
          prev.count += 1;
          roleLinksMap.set(lk, prev);
        }
      }
    }
    const roleLinks = [...roleLinksMap.values()];
    for (const rl of roleLinks) {
      const target = nodesMap.get(rl.toId);
      if (target && target.reworkCount < rl.count) target.reworkCount = rl.count;
    }

    // Enrich nodes with session index, selective live digests & tools, then split into active canvas vs wrappedUp
    const workers = [];
    const wrappedWorkers = [];
    const allDownstreamIds = new Set();

    for (const node of nodesMap.values()) {
      if (node.kind === 'lead' || upstreamParentIds.has(node.rawSessionId)) continue;
      if (node.kind === 'session' && isExcludedPeer(node.rawSessionId)) continue;
      if (node.rawSessionId) allDownstreamIds.add(node.rawSessionId);

      const idxMeta = sessionIndexMap
        ? (sessionIndexMap.get(node.sessionId) || null)
        : null;
      const dg = node.sessionId ? digestsBySession.get(node.sessionId) : null;
      const localRaw = !scopeInfo.isRemote ? node.rawSessionId : null;
      const liveSt = localRaw ? (liveTaskState.get(localRaw) || null) : null;
      const liveTool = localRaw ? (liveToolActivity.get(localRaw) || null) : null;
      const liveTrail = localRaw ? (liveWorkerTrail.get(localRaw) || null) : null;
      const histAct = node.sessionId ? (workerActBySession.get(node.sessionId) || null) : null;

      if (viewerScope && (
        node.sessionId === viewerScope.scopedId
        || (node.rawSessionId && node.rawSessionId === viewerScope.rawSessionId)
        || node.id === viewerScope.rawSessionId
      )) {
        node.isCurrentSession = true;
      }

      const genericNames = new Set(['成员', 'Worker', '独立工单', '跨会话协同', '子任务']);
      if (idxMeta) {
        node.sessionIndexMatched = true;
        node.queuedCount = idxMeta.queuedCount || 0;
        if (isCompanionRoot(idxMeta)) {
          node.isCanonicalCompanion = true;
        }
        const parsedIdx = parseWorkerTitle(idxMeta.title || '');
        if (parsedIdx.role && genericNames.has(node.role)) {
          node.role = clipChars(sanitizeHumanText(parsedIdx.role, 22) || parsedIdx.role, 18);
          node.stage = classifyNodeStage(node);
        }
        if (idxMeta.title && (!node.title || genericNames.has(node.title))) node.title = idxMeta.title;
        if (idxMeta.archived) node.archived = true;
        if (idxMeta.sessionUrl && !node.sessionUrl) node.sessionUrl = idxMeta.sessionUrl;
        const idxTs = parseTimestampMs(idxMeta.lastActivityAt || '');
        if (idxTs > node.lastActivityAt) node.lastActivityAt = idxTs;
      }

      if (dg) {
        if (isCompanionRoot(dg)) {
          node.isCanonicalCompanion = true;
        }
        const parsed = parseWorkerTitle(dg.title || '');
        if (parsed.role && genericNames.has(node.role)) {
          node.role = clipChars(sanitizeHumanText(parsed.role, 22) || parsed.role, 18);
          node.stage = classifyNodeStage(node);
        }
        if (dg.title) node.title = dg.title;
        if (String(dg.status || '').toLowerCase() === 'archived' || dg.archived === true) {
          node.archived = true;
        }
        node.queuedCount = Number(dg.queued_count ?? dg.queuedCount ?? node.queuedCount ?? 0);
        if (dg.error) node.errorText = typeof dg.error === 'string' ? dg.error : (dg.error.message || '');
        if (dg.sessionUrl) node.sessionUrl = dg.sessionUrl;
        const dgTs = parseTimestampMs(dg.lastActivityAt || dg.updatedAt || '');
        if (dgTs > node.lastActivityAt) node.lastActivityAt = dgTs;
      }

      const nodeCompanionName = resolveCompanionDisplayName(idxMeta, dg);
      if (nodeCompanionName) {
        node.isCanonicalCompanion = true;
        node.title = nodeCompanionName;
        const cleanCompRole = sanitizeHumanText(nodeCompanionName, 22) || nodeCompanionName;
        node.role = clipChars(cleanCompRole, 18);
        node.stage = classifyNodeStage(node);
      }

      if (isOrcaMember(dg) || isOrcaMember(idxMeta)) node.kind = 'worker';
      if (node.kind==='worker') {
        const original=[dg?.title,idxMeta?.rawTitle,idxMeta?.title,node.title]
          .find(title=>{
            const {role,label}=parseWorkerTitle(title);
            return label && label!==role;
          });
        if (original) {
          Object.assign(node,parseWorkerTitle(original),{title:original});
          node.stage=classifyNodeStage(node);
        }
      }
      const resolvedOrcaRole = String(dg?.orcaRole || idxMeta?.orcaRole || node.orcaRole || '').toLowerCase();
      if (resolvedOrcaRole) node.orcaRole = resolvedOrcaRole;
      node.isNestedOrcaLead = Boolean(resolvedOrcaRole === 'lead' && !node.isCanonicalCompanion);

      const liveRawPhase = !node.archived && liveSt?.state ? extractExplicitPhaseFromRecord(liveSt.state) : '';
      const digestRawPhase = extractExplicitPhaseFromRecord(dg);
      const indexRawPhase = extractExplicitPhaseFromRecord(idxMeta);
      const recordedPhase = digestRawPhase || indexRawPhase;
      const rawRuntime = liveRawPhase || recordedPhase;

      const latestTerminalTs = Math.max(Number(node.lastReportAt || 0), Number(node.lastInterruptAt || 0));
      const interruptedAfterDispatch = Number(node.lastInterruptAt || 0) > 0
        && Number(node.lastInterruptAt || 0) >= Number(node.lastDispatchAt || 0)
        && Number(node.lastInterruptAt || 0) >= Number(node.lastReportAt || 0);
      const awaitingFollowUp = !node.archived
        && Number(node.lastDispatchAt || 0) > Number(node.lastReportAt || 0)
        && Number(node.lastDispatchAt || 0) > Number(node.lastInterruptAt || 0);
      const liveStartedNewTurn = Boolean(
        !node.archived
        && (
          liveRawPhase === 'running'
          || (liveTool && liveTool.inFlight)
          || (liveSt?.lastRunStartedAt && liveSt.lastRunStartedAt > latestTerminalTs)
        )
      );

      // Compute pendingInteractions BEFORE final phase so non-archived approvals elevate cleanly,
      // and archived nodes ALWAYS strip stale waiting/approval/queue signals (P2-1).
      node.pendingQuestion = node.archived ? '' : extractPendingQuestion(dg, liveSt);
      const nodeCompIds = extractCompanionIdsFromMeta(idxMeta, dg);
      const nodeCompNames = [idxMeta?.companionName, idxMeta?.title, dg?.title, node.role, node.title].filter(Boolean);
      const directComp = (!node.archived && (node.isCanonicalCompanion || nodeCompIds.length > 0))
        ? findCompanionMatch(nodeCompIds, nodeCompNames)
        : null;
      const leadComp = !node.archived
        ? findCompanionMatch(
          extractCompanionIdsFromMeta(leadIndex, leadDigest),
          [leadIndex?.companionName, leadIndex?.title, leadDigest?.title, leadNode?.title].filter(Boolean)
        )
        : null;

      // Resolve decoupled outcome, reviewStatus, runtimeState & phase (P1-11, P1-12, P2-1)
      let outcome = null;
      let reviewStatus = null;
      let runtimeState = 'idle';

      // 1) Derive history-level outcome & reviewStatus
      if (interruptedAfterDispatch) {
        outcome = node.syntheticOutcome || 'interrupted';
      } else if (awaitingFollowUp) {
        outcome = node.syntheticOutcome === 'failed' ? 'failed' : null;
      } else if (node.syntheticOutcome) {
        outcome = node.syntheticOutcome;
      } else if (node.lastReportStatus === 'error') {
        outcome = 'failed';
      } else if (node.lastReportStatus === 'cancelled') {
        outcome = 'cancelled';
      } else if (node.lastReportStatus === 'interrupted') {
        outcome = 'interrupted';
      } else if (node.reportCount > 0 && node.lastReportStatus !== 'blocked') {
        outcome = 'succeeded';
      }

      const explicitRecordReview = (!node.archived ? extractExplicitReviewStatusFromRecord(liveSt?.state) : '')
        || extractExplicitReviewStatusFromRecord(dg)
        || extractExplicitReviewStatusFromRecord(idxMeta)
        || '';
      const hasExplicitNeedsFix = explicitRecordReview === 'needs_fix'
        || explicitRecordReview === 'rejected'
        || node.lastExplicitReviewStatus === 'needs_fix'
        || node.lastExplicitReviewStatus === 'rejected';
      const liveStickyReview = (!node.archived && liveSt?.stickyReviewStatus && !(Number(node.lastDispatchAt || 0) > Number(liveSt.stickyReviewAt || 0)) && !(Number(node.lastReportAt || 0) > Number(liveSt.stickyReviewAt || 0) && node.lastReportStatus === 'ok'))
        ? liveSt.stickyReviewStatus
        : '';

      if (!awaitingFollowUp && !liveStartedNewTurn && !interruptedAfterDispatch) {
        if (node.archived && !hasExplicitNeedsFix && (outcome === 'succeeded' || rawRuntime === 'done' || !node.lastReportStatus || ['ok', 'needs_fix', 'rejected'].includes(node.lastReportStatus))) {
          reviewStatus = explicitRecordReview || (node.lastReviewStatus === 'passed' ? 'passed' : null);
        } else {
          reviewStatus = explicitRecordReview || liveStickyReview || node.lastReviewStatus || (rawRuntime === 'needs_fix' ? 'needs_fix' : null);
        }
      }

      // 2) Merge digest / live task state without letting live `idle` overwrite `failed`/`interrupted`
      const explicitDigestOutcome = normalizeExplicitOutcome(dg?.outcome || dg?.resultStatus || (dg?.error ? 'failed' : ''));
      const liveStickyOutcome = (!node.archived && liveSt?.stickyOutcome && !(Number(node.lastDispatchAt || 0) > Number(liveSt.stickyOutcomeAt || 0)) && !(Number(node.lastReportAt || 0) > Number(liveSt.stickyOutcomeAt || 0) && node.lastReportStatus === 'ok'))
        ? liveSt.stickyOutcome
        : null;

      if (rawRuntime === 'error' || liveStickyOutcome === 'failed' || explicitDigestOutcome === 'failed') {
        outcome = 'failed';
      } else if (rawRuntime === 'interrupted' || liveStickyOutcome === 'interrupted' || liveStickyOutcome === 'cancelled') {
        outcome = liveStickyOutcome || explicitDigestOutcome || (outcome === 'cancelled' ? 'cancelled' : 'interrupted');
      } else if (liveStartedNewTurn && rawRuntime === 'running') {
        outcome = null;
      } else if (rawRuntime === 'done' && outcome !== 'failed' && outcome !== 'interrupted' && outcome !== 'cancelled') {
        outcome = 'succeeded';
      } else if (liveRawPhase === 'done') {
        outcome = 'succeeded';
      }

      // 3) Resolve final runtimeState & phase with strict terminal priority over no-receipt inference
      let nodePendingInteractions = [];
      if (node.archived) {
        node.queuedCount = 0;
        node.liveToolHuman = null;
        node.pendingQuestion = '';
        nodePendingInteractions = [];
        if (outcome === 'failed') {
          runtimeState = 'stopped';
          node.phase = 'error';
        } else if (outcome === 'interrupted' || outcome === 'cancelled') {
          runtimeState = 'interrupted';
          node.phase = 'interrupted';
        } else {
          outcome = outcome || 'succeeded';
          runtimeState = 'idle';
          node.phase = hasExplicitNeedsFix ? 'needs_fix' : 'done';
        }
      } else {
        if (directComp && directComp.interactions.length > 0) {
          nodePendingInteractions = formatPendingInteractionsForCompanion(directComp);
        }

        const isExplicitWaiting = rawRuntime === 'waiting'
          || (nodePendingInteractions.length > 0 && outcome !== 'failed' && rawRuntime !== 'stopped' && rawRuntime !== 'interrupted')
          || (node.lastReportStatus === 'blocked' && !['running','queued','error','stopped','interrupted'].includes(rawRuntime));

        if (isExplicitWaiting) {
          runtimeState = 'waiting';
          node.phase = 'waiting';
        } else if (rawRuntime === 'running' || (liveTool && liveTool.inFlight && !['stopped', 'interrupted', 'error'].includes(rawRuntime))) {
          runtimeState = 'running';
          node.phase = 'running';
        } else if (rawRuntime === 'interrupted' || interruptedAfterDispatch || outcome === 'interrupted' || outcome === 'cancelled') {
          runtimeState = node.syntheticRuntimeState === 'stopped' ? 'stopped' : 'interrupted';
          outcome = outcome || 'interrupted';
          node.phase = runtimeState === 'stopped' ? 'stopped' : 'interrupted';
        } else if (rawRuntime === 'stopped' || node.syntheticRuntimeState === 'stopped' || node.syntheticPhase === 'stopped') {
          runtimeState = 'stopped';
          node.phase = outcome === 'failed' ? 'error' : 'stopped';
        } else if (rawRuntime === 'error' || outcome === 'failed') {
          runtimeState = rawRuntime === 'stopped' ? 'stopped' : 'idle';
          outcome = 'failed';
          node.phase = 'error';
        } else if (rawRuntime === 'queued' || Number(node.queuedCount || 0) > 0) {
          runtimeState = 'queued';
          node.phase = 'queued';
        } else if (rawRuntime === 'needs_fix' || reviewStatus === 'needs_fix' || reviewStatus === 'rejected') {
          runtimeState = 'idle';
          outcome = outcome || 'succeeded';
          reviewStatus = reviewStatus || 'needs_fix';
          node.phase = 'needs_fix';
        } else if (rawRuntime === 'done') {
          // Explicit terminal 'done' outranks no-receipt active inference
          runtimeState = 'idle';
          outcome = 'succeeded';
          node.phase = 'done';
        } else if (awaitingFollowUp && (node.reportCount > 0 || node.syntheticPhase === 'running')) {
          // Only infer running when runtime is idle/unknown (never stopped/interrupted/failed/done/archived)
          runtimeState = 'running';
          outcome = null;
          node.phase = 'running';
        } else if (node.reportCount > 0) {
          runtimeState = 'idle';
          outcome = outcome || 'succeeded';
          node.phase = 'done';
        } else if (!rawRuntime && node.syntheticPhase) {
          node.phase = node.syntheticPhase;
          runtimeState = node.phase === 'running' ? 'running' : 'idle';
        } else {
          runtimeState = 'idle';
          node.phase = 'idle';
        }

        if (nodePendingInteractions.length === 0 && leadComp && leadComp.interactions.length > 0 && node.phase === 'waiting') {
          nodePendingInteractions = formatPendingInteractionsForCompanion(leadComp);
        }
        if (nodePendingInteractions.length > 0 && node.phase !== 'error' && node.phase !== 'stopped' && node.phase !== 'interrupted') {
          runtimeState = 'waiting';
          node.phase = 'waiting';
        }

        if (liveTool && liveTool.inFlight && node.phase === 'running') {
          node.liveToolHuman = liveTool.human;
        } else if (histAct?.latestTool && node.phase === 'running') {
          node.liveToolHuman = histAct.latestTool.human;
        }
      }

      node.runtimeState = runtimeState;
      node.outcome = outcome;
      node.reviewStatus = reviewStatus;
      node.pendingInteractions = nodePendingInteractions;

      if (histAct) {
        if (!node.latestOutputRaw && histAct.latestAssistant) node.latestOutputRaw = histAct.latestAssistant;
        if (!node.errorText && histAct.latestError) node.errorText = histAct.latestError;
        for (const dp of histAct.docPaths || []) {
          if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
        }
        node.rawLogs = (histAct.rawLogs || []).slice(-6);
      }
      if (liveTrail && liveTrail.length > 0) {
        const recentTrail = liveTrail.slice(-4).map((t) => ({
          timestamp: new Date(t.tsMs || Date.now()).toISOString(),
          kind: t.error ? 'error' : 'tool',
          label: t.label || 'step',
          text: t.human?.detail || '',
          raw: t.raw || '',
        }));
        node.rawLogs = [...node.rawLogs, ...recentTrail].slice(-8);
      }

      node.relatedDocPath = node.docPaths[0] || null;

      node.shortStatus = buildNodeShortStatus(node, locale);
      node.cardSummary = buildNodeCardSummary(node, locale);
      node.humanSummary = buildNodeHumanSummary(node, locale);
      node.reworkSummary = node.reworkReasonRaw ? sanitizeHumanText(node.reworkReasonRaw, 88) : '';
      const histRounds = node.isCanonicalCompanion ? 0 : (roundsBySession.get(node.sessionId) ?? histAct?.userTurnCount ?? 0);
      const roundCount = Math.max(1, node.dispatchCount || 0, histRounds);
      const roundCountAtLeast = Boolean(
        !node.isCanonicalCompanion && (
          roundsAtLeastBySession.get(node.sessionId)
          || (histAct && !histAct.complete && !roundsBySession.has(node.sessionId))
        )
      );
      const wrappedUp = isNodeWrappedUp(node, { lastRealUserTurnAt, nowMs, protectedIds: protectedAncestorIds });
      const isUnarchivedIndependent = !node.archived && (
        node.kind === 'ticket'
        || (node.kind === 'session' && Boolean(node.sessionIndexMatched) && !node.isCanonicalCompanion)
      );
      const needsWrapUp = !wrappedUp && isUnarchivedIndependent && !node.isNestedOrcaLead && !awaitingFollowUp &&
        !node.queuedCount && node.phase === 'done' && node.outcome !== 'failed' &&
        node.reviewStatus !== 'needs_fix' && node.reviewStatus !== 'rejected' &&
        !['blocked', 'needs_fix', 'rejected', 'error'].includes(node.lastReportStatus);
      const hasReportSummary = Boolean(node.latestOutputRaw && node.latestOutputRaw.trim().length >= 8);

      if (wrappedUp) {
        wrappedWorkers.push({
          id: node.id,
          sessionId: node.sessionId,
          rawSessionId: node.rawSessionId,
          kind: node.kind,
          role: node.role, label: node.label, title: node.title,
          phase: node.phase,
          runtimeState: node.runtimeState,
          outcome: node.outcome,
          reviewStatus: node.reviewStatus,
          archived: Boolean(node.archived),
          roundCount,
          roundCountAtLeast,
          cardSummary: node.cardSummary,
          relatedDocPath: node.relatedDocPath,
          sessionUrl: buildSessionUrl(node.sessionId, scopeInfo.deviceId, dg?.sessionUrl, idxMeta?.sessionUrl, node.sessionUrl),
          lastActivityAt: node.lastActivityAt,
          wrappedUp: true,
        });
        continue;
      }

      const rawModel = (
        dg?.current_route?.model
        || dg?.currentRoute?.model
        || dg?.model
        || idxMeta?.model
        || (node.rawSessionId ? knownMetaBySid.get(node.rawSessionId)?.model : '')
        || ''
      );
      const modelDisplay = formatModelDisplay(rawModel);

      // Clean out raw fields from canvas payload so nothing noisy leaks
      workers.push({
        id: node.id,
        sessionId: node.sessionId,
        rawSessionId: node.rawSessionId,
        kind: node.kind,
        stage: node.stage,
        role: node.role,
        label: node.label, title: node.title,
        phase: node.phase,
        runtimeState: node.runtimeState,
        outcome: node.outcome,
        reviewStatus: node.reviewStatus,
        modelDisplay,
        orcaRole: node.orcaRole || '',
        isNestedOrcaLead: Boolean(node.isNestedOrcaLead),
        archived: Boolean(node.archived),
        isCanonicalCompanion: Boolean(node.isCanonicalCompanion),
        isCurrentSession: Boolean(node.isCurrentSession),
        needsWrapUp,
        hasReportSummary,
        wrappedUp: false,
        roundCount,
        roundCountAtLeast,
        reworkCount: node.reworkCount,
        dispatchCount: node.dispatchCount,
        reportCount: node.reportCount,
        queuedCount: node.queuedCount,
        shortStatus: node.shortStatus,
        cardSummary: node.cardSummary,
        humanSummary: node.humanSummary,
        reworkSummary: node.reworkSummary,
        pendingQuestion: node.pendingQuestion || '',
        pendingInteractions: nodePendingInteractions,
        relatedDocPath: node.relatedDocPath,
        docPaths: node.docPaths.slice(0, 4),
        sessionUrl: buildSessionUrl(node.sessionId, scopeInfo.deviceId, dg?.sessionUrl, idxMeta?.sessionUrl, node.sessionUrl),
        rawLogs: node.rawLogs,
        startedAt: node.startedAt || node.lastActivityAt || 0,
        lastActivityAt: node.lastActivityAt,
      });
    }

    wrappedWorkers.sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));

    const leadCompObj = findCompanionMatch(
      extractCompanionIdsFromMeta(leadIndex, leadDigest),
      [leadIndex?.companionName, leadIndex?.title, leadDigest?.title, leadNode?.title].filter(Boolean)
    );
    const workerClaimedRefs = new Set(workers.flatMap((w) => (w.pendingInteractions || []).map((x) => x.ref)));
    const leadPendingInteractions = leadCompObj
      ? formatPendingInteractionsForCompanion(leadCompObj).filter((x) => !workerClaimedRefs.has(x.ref) || leadNode.phase === 'waiting')
      : [];
    const leadPendingQuestion = extractPendingQuestion(leadDigest, leadLive);
    if (leadPendingInteractions.length > 0 && leadNode.phase !== 'error') {
      leadNode.phase = 'waiting';
    }

    const runningWorkers = workers.filter((w) => !w.archived && w.phase === 'running').length;
    const queuedWorkers = workers.filter((w) => !w.archived && w.phase === 'queued').length;
    const waitingWorkers = workers.filter((w) => !w.archived && w.phase === 'waiting').length;
    const needsFixWorkers = workers.filter((w) => !w.archived && (w.phase === 'needs_fix' || w.reviewStatus === 'needs_fix' || w.reviewStatus === 'rejected')).length;
    const failedWorkers = workers.filter((w) => w.phase === 'error' || w.outcome === 'failed').length;
    const interruptedWorkers = workers.filter((w) => w.phase === 'interrupted' || w.phase === 'stopped').length;
    const needsWrapCount = workers.filter((w) => w.needsWrapUp).length;
    const doneWorkers = workers.filter((w) => (
      w.phase === 'done'
      && w.outcome !== 'failed'
      && w.outcome !== 'cancelled'
      && w.outcome !== 'interrupted'
      && w.reviewStatus !== 'needs_fix'
      && w.reviewStatus !== 'rejected'
    )).length;
    const activeWorkers = runningWorkers + waitingWorkers + queuedWorkers;
    const reworkTotal = workers.reduce((sum, w) => sum + Number(w.reworkCount || 0), 0);

    leadNode.workerCount = workers.length;
    leadNode.activeWorkerCount = activeWorkers;
    leadNode.runningWorkerCount = runningWorkers;
    leadNode.queuedWorkerCount = queuedWorkers;
    leadNode.waitingWorkerCount = waitingWorkers;
    leadNode.needsFixWorkerCount = needsFixWorkers;
    leadNode.failedWorkerCount = failedWorkers;
    leadNode.interruptedWorkerCount = interruptedWorkers;
    leadNode.doneWorkerCount = doneWorkers;
    leadNode.runtimeState = ['running', 'waiting', 'stopped', 'interrupted', 'queued'].includes(leadNode.phase) ? leadNode.phase : 'idle';
    leadNode.outcome = leadNode.phase === 'error' ? 'failed' : (leadNode.phase === 'interrupted' ? 'interrupted' : (leadNode.phase === 'done' ? 'succeeded' : null));
    leadNode.reviewStatus = null;
    leadNode.shortStatus = buildNodeShortStatus(leadNode, locale);
    leadNode.cardSummary = leadNode.shortStatus;
    leadNode.humanSummary = buildNodeHumanSummary(leadNode, locale);

    // A middle-tier coordinator can be the visible root of its own subtree.
    // Its incoming assignments count there, but never advance lastRealUserTurnAt.
    const windowHumanRounds = messages.filter(upstream ? isDispatchTurn : isRealHumanUserMessage).length;
    const leadRoundCount = Math.max(1, windowHumanRounds, Number(leadRoundMeta?.minRounds || 0));
    const leadRoundCountAtLeast = Boolean(leadRoundMeta?.atLeast);

    return {
      lead: {
        id: leadNode.id,
        sessionId: leadNode.sessionId,
        kind: 'lead',
        roundCount: leadRoundCount,
        roundCountAtLeast: leadRoundCountAtLeast,
        stage: 0,
        role: leadNode.role,
        title: leadNode.title,
        phase: leadNode.phase,
        runtimeState: leadNode.runtimeState,
        outcome: leadNode.outcome,
        reviewStatus: leadNode.reviewStatus,
        modelDisplay: leadNode.modelDisplay || null,
        shortStatus: leadNode.shortStatus,
        cardSummary: leadNode.cardSummary,
        humanSummary: leadNode.humanSummary,
        pendingQuestion: leadPendingQuestion,
        pendingInteractions: leadPendingInteractions,
        sessionUrl: leadNode.sessionUrl,
        workerCount: workers.length,
        activeWorkerCount: activeWorkers,
        runningWorkerCount: runningWorkers,
        queuedWorkerCount: queuedWorkers,
        waitingWorkerCount: waitingWorkers,
        needsFixWorkerCount: needsFixWorkers,
        failedWorkerCount: failedWorkers,
        interruptedWorkerCount: interruptedWorkers,
        doneWorkerCount: doneWorkers,
        wrappedCount: wrappedWorkers.length,
      },
      workers,
      wrappedWorkers,
      roleLinks,
      _allDownstreamIds: allDownstreamIds,
      stats: {
        workerCount: workers.length,
        wrappedCount: wrappedWorkers.length,
        needsWrapCount,
        activeWorkers,
        runningWorkers,
        queuedWorkers,
        waitingWorkers,
        needsFixWorkers,
        failedWorkers,
        interruptedWorkers,
        doneWorkers,
        reworkTotal,
      },
    };
  }

  function handleHostEvent(msg) {
    if (!msg) return;
    if (msg.dropped && msg.dropped > 0) {
      droppedGeneration++;
      openingBySession.clear();
      probedNoParentSet.clear();
      droppedAt = ++serial;
      feedRevisionBySession.clear();
      digestCache.clear();
      workerActCache.clear();
      roundsBySession.clear();
      roundsAtLeastBySession.clear();
      liveTaskState.clear();
      liveWorkerTrail.clear();
      invalidateIndex();
      liveToolActivity.clear();
      activity.clear();
      for (const c of sessionCaches.values()) {
        c.dirty = true;
        c.revision = ++serial;
      }
      for (const sidKey of feedCacheBySession.keys()) {
        bumpFeedRevision(parseScopedSessionId(sidKey).rawSessionId);
      }
    }
    const data = msg.data || {};
    const eventSid = [data.sessionId, data.session_id, data.companionSessionId, data.companion_session_id,
      data.taskId, data.task_id, data.id].find(v => typeof v === 'string' && v.trim())?.trim() || '';
    if (msg.name === 'did-session-switched') {
      const nextSid = eventSid;
      const nextDir = String(data.workdir || data.workingDir || data.working_dir || '').trim();
      if (nextSid && !data.deviceId) updateForegroundSession(nextSid, nextDir);
      return;
    }

    if (msg.name === 'did-session-updated') {
      const updSid = eventSid;
      const updDir = String(data.workdir || data.workingDir || data.working_dir || '').trim();
      if (updSid && !data.deviceId && updSid === foregroundSession.sessionId) {
        updateForegroundSession(updSid, updDir);
      }
      if (updSid) {
        const rawUpd = parseScopedSessionId(updSid).rawSessionId;
        touchSessionEventWithRelated(rawUpd, data);
        openingBySession.delete(updSid);
        probedNoParentSet.delete(updSid);
        digestCache.delete(updSid);
        workerActCache.delete(updSid);
        invalidateIndex();
        bumpFeedRevision(rawUpd);
        bumpRelatedLeads(rawUpd, false);
      }
      return;
    }

    const sid = parseScopedSessionId(data.sessionId || data.session_id || '').rawSessionId;
    if (!sid) return;

    if (msg.name === 'did-tool-execution') {
      touchSessionEventWithRelated(sid, data);
      const eventType = data.eventType || '';
      const payload = data.payload || {};
      const rawName = payload.mcpToolName || payload.toolName || payload.name || '';
      const toolKey = shortToolKey(rawName);
      const now = getNow();
      if (eventType === 'tool_use' && rawName) {
        const human = humanizeToolAction(rawName, toolInput(payload));
        liveToolActivity.set(sid, { toolName: toolKey, human, inFlight: true, updatedAt: now });
        const trail = liveWorkerTrail.get(sid) || [];
        trail.push({ label: toolKey, human, raw: rawName, tsMs: now, error: false });
        if (trail.length > 8) trail.splice(0, trail.length - 8);
        liveWorkerTrail.set(sid, trail);
      } else if (eventType === 'tool_result' || eventType === 'tool_result_full' || eventType === 'error') {
        const prev = liveToolActivity.get(sid);
        if (prev) liveToolActivity.set(sid, { ...prev, inFlight: false, updatedAt: now });
      }
      const wrappedName = typeof payload?.input?.name === 'string' ? payload.input.name.trim() : '';
      const isCollabTool = ORCA_ACTIONS.has(toolKey)
        || SUBAGENT_ACTIONS.has(toolKey)
        || toolKey === 'send_to_session'
        || toolKey === 'run_workflow'
        || toolKey === 'swarm'
        || wrappedName === 'send_to_session'
        || ORCA_ACTIONS.has(wrappedName)
        || /cindy_orca|subagent|send_to_session|run_workflow/i.test(rawName);
      bumpFeedRevision(sid);
      if (isCollabTool) {
        workerActCache.delete(sid);
        if (eventType !== 'tool_use') invalidateIndex();
      }
      bumpRelatedLeads(sid, isCollabTool);
      return;
    }

    if (msg.name === 'did-session-archived') {
      touchSessionEventWithRelated(sid, data);
      liveTaskState.delete(sid);
      liveToolActivity.delete(sid); activity.clear(sid);
      digestCache.delete(sid);
      workerActCache.delete(sid);
      invalidateIndex();
      bumpFeedRevision(sid);
      bumpRelatedLeads(sid, false);
      return;
    }
    if (msg.name === 'did-task-state-changed') {
      touchSessionEventWithRelated(sid, data);
      const stateArchived = Boolean(
        data.state && typeof data.state === 'object'
        && (data.state.archived === true || ['archived', 'deleted'].includes(String(data.state.status || '').toLowerCase()))
      );
      if (data.state && typeof data.state === 'object' && ('archived' in data.state || 'status' in data.state || 'deleted' in data.state)) invalidateIndex();
      const now = getNow();
      const ph = stateArchived ? 'done' : normalizePhase('', { state: data.state });
      if (stateArchived) {
        liveTaskState.delete(sid);
        liveToolActivity.delete(sid); activity.clear(sid);
      } else {
        const prevLive = liveTaskState.get(sid);
        let stickyOutcome = prevLive?.stickyOutcome || null;
        let stickyOutcomeAt = prevLive?.stickyOutcomeAt || 0;
        let stickyReviewStatus = prevLive?.stickyReviewStatus || null;
        let stickyReviewAt = prevLive?.stickyReviewAt || 0;
        let lastRunStartedAt = prevLive?.lastRunStartedAt || 0;
        if (ph === 'error') {
          stickyOutcome = 'failed';
          stickyOutcomeAt = now;
        } else if (ph === 'interrupted') {
          const rawP = String(data.state?.activity?.phase || data.state?.phase || data.state?.status || '').toLowerCase();
          stickyOutcome = (rawP === 'cancelled' || rawP === 'canceled') ? 'cancelled' : 'interrupted';
          stickyOutcomeAt = now;
        } else if (ph === 'needs_fix') {
          stickyReviewStatus = extractExplicitReviewStatusFromRecord(data.state) || 'needs_fix';
          stickyReviewAt = now;
        } else if (ph === 'running') {
          stickyOutcome = null;
          stickyOutcomeAt = 0;
          stickyReviewStatus = null;
          stickyReviewAt = 0;
          lastRunStartedAt = now;
        } else if (ph === 'done') {
          stickyOutcome = null;
          stickyOutcomeAt = 0;
          stickyReviewStatus = null;
          stickyReviewAt = 0;
        }
        // Live `idle` or `stopped` preserves stickyOutcome & stickyReviewStatus (P1-11).
        liveTaskState.set(sid, {
          state: data.state || null,
          updatedAt: now,
          stickyOutcome,
          stickyOutcomeAt,
          stickyReviewStatus,
          stickyReviewAt,
          lastRunStartedAt,
        });
      }
      digestCache.delete(sid);
      if (ph !== 'running') {
        const prev = liveToolActivity.get(sid);
        if (prev && prev.inFlight) liveToolActivity.set(sid, { ...prev, inFlight: false, updatedAt: now });
      }
      bumpFeedRevision(sid);
      bumpRelatedLeads(sid, ['done', 'error', 'interrupted', 'stopped', 'needs_fix'].includes(ph));
      return;
    }

    if (msg.name === 'did-message-created') {
      touchSessionEventWithRelated(sid, data);
      activity.message(sid,data);
      digestCache.delete(sid);
      workerActCache.delete(sid);
      if (!data.role || data.role === 'user') {
        roundsBySession.delete(sid);
        roundsAtLeastBySession.delete(sid);
      }
      bumpFeedRevision(sid);
      bumpRelatedLeads(sid, true);
    }
  }

  // A mixed activity page is only a lower bound. Count dispatches separately
  // for resident children when the parent or worker history was truncated.
  async function countTurns(sid, activity, force) {
    if (!force && !parseScopedSessionId(sid).isRemote && roundsBySession.has(sid)) return;
    const rev = revisionFor(sid);
    if (activity?.complete) {
      roundsBySession.set(sid, Math.max(roundsBySession.get(sid) || 0, activity.userTurnCount));
      roundsAtLeastBySession.set(sid, false);
      return;
    }
    const seen = new Set(), inputs = new Set();
    let cursor, pages = 0, truncated = false;
    try {
      do {
        pages += 1;
        const r = await hostCall('cindy_helper', 'get_chat_history', {
          session_ids: [sid], roles: ['user'], order: 'desc', limit: 200,
          include_rewound: false, include_full_history: false, ...(cursor ? { cursor } : {}),
        });
        if (!r.ok || !Array.isArray(r.data?.messages) || rev !== revisionFor(sid)) {
          truncated = true;
          break;
        }
        for (const m of r.data.messages) {
          if (isDispatchTurn(m)) inputs.add(m.id || m.clientId || m);
        }
        const hasMore = r.data.hasMore !== false;
        cursor = hasMore ? (r.data.nextCursor || null) : null;
        if (hasMore && !cursor) { truncated = true; break; }
        if (cursor && (seen.has(cursor) || pages >= MAX_TURN_COUNT_PAGES)) { truncated = true; break; }
        if (cursor) seen.add(cursor);
      } while (cursor);
      const prevMax = roundsBySession.get(sid) || 0;
      roundsBySession.set(sid, Math.max(prevMax, inputs.size, activity?.userTurnCount || 0));
      roundsAtLeastBySession.set(sid, truncated);
    } catch {
      /* Retain last valid count on transient history failure. */
      roundsAtLeastBySession.set(sid, true);
    }
  }

  function emptyDescendantCounts() {
    return {
      running: 0,
      waiting: 0,
      queued: 0,
      failed: 0,
      needsFix: 0,
      interrupted: 0,
      stopped: 0,
      done: 0,
      active: 0,
      total: 0,
    };
  }

  const AGGREGATE_STATE_PRIORITY = {
    error: 6,
    waiting: 5,
    running: 4,
    queued: 3,
    needs_fix: 2,
    interrupted: 1,
    stopped: 0,
    done: 0,
    idle: 0,
  };

  function resolveSubtreeAggregatePhase(dc) {
    if (!dc || typeof dc !== 'object') return null;
    if (Number(dc.failed || 0) > 0) return 'error';
    if (Number(dc.waiting || 0) > 0) return 'waiting';
    if (Number(dc.running || 0) > 0) return 'running';
    if (Number(dc.queued || 0) > 0) return 'queued';
    if (Number(dc.needsFix || 0) > 0) return 'needs_fix';
    if (Number(dc.interrupted || 0) > 0) return 'interrupted';
    return null;
  }

  function addNodeToDescendantCounts(acc, node) {
    if (!node) return;
    acc.total += 1;
    // If an intermediate coordinator's phase was only promoted from its descendants (ownPhase is done/idle),
    // do not double-count its promoted phase and do NOT count it as delivered (done) while descendants are unfinished!
    const selfPhase = node.isCoordinating ? (node.ownPhase || 'idle') : node.phase;
    const isPromotedCoordinatorOnly = Boolean(node.isCoordinating && ['done', 'idle'].includes(selfPhase));
    if (!isPromotedCoordinatorOnly) {
      if (!node.archived && selfPhase === 'waiting') {
        acc.waiting += 1;
      } else if (!node.archived && selfPhase === 'running') {
        acc.running += 1;
      } else if (!node.archived && selfPhase === 'queued') {
        acc.queued += 1;
      } else if (selfPhase === 'error' || node.outcome === 'failed') {
        acc.failed += 1;
      } else if (!node.archived && (selfPhase === 'needs_fix' || node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected')) {
        acc.needsFix += 1;
      } else if (selfPhase === 'interrupted' || node.outcome === 'interrupted' || node.outcome === 'cancelled') {
        acc.interrupted += 1;
      } else if (selfPhase === 'stopped') {
        acc.stopped += 1;
      } else if (selfPhase === 'done') {
        acc.done += 1;
      }
    }
    const dc = node.descendantCounts;
    if (dc && typeof dc === 'object') {
      acc.running += Number(dc.running || 0);
      acc.waiting += Number(dc.waiting || 0);
      acc.queued += Number(dc.queued || 0);
      acc.failed += Number(dc.failed || 0);
      acc.needsFix += Number(dc.needsFix || 0);
      acc.interrupted += Number(dc.interrupted || 0);
      acc.stopped += Number(dc.stopped || 0);
      acc.done += Number(dc.done || 0);
      acc.total += Number(dc.total || 0);
    }
    acc.active = acc.running + acc.waiting + acc.queued;
  }

  function treeContainsCurrentSession(nodes) {
    if (!Array.isArray(nodes)) return false;
    for (const n of nodes) {
      if (!n) continue;
      if (n.isCurrentSession) return true;
      if (Array.isArray(n.children) && treeContainsCurrentSession(n.children)) return true;
    }
    return false;
  }

  function finalizeNodeSubtree(rootNode, rootDepth, rootParentId, locale, treeIndex, seen = new Set()) {
    if (!rootNode || seen.has(rootNode.id)) return rootDepth;
    // Iterative post-order traversal so arbitrarily deep acyclic trees (22+, 100+ levels) never risk stack overflow.
    const stack = [{ node: rootNode, depth: rootDepth, parentId: rootParentId, visited: false }];
    const subMaxByNode = new Map();
    seen.add(rootNode.id);

    while (stack.length > 0) {
      const frame = stack[stack.length - 1];
      const { node, depth, parentId } = frame;
      if (!frame.visited) {
        frame.visited = true;
        node.depth = depth;
        node.parentId = parentId;
        const rawChildren = Array.isArray(node.children) ? node.children : [];
        const cleanChildren = [];
        for (const ch of rawChildren) {
          if (!ch || seen.has(ch.id)) continue;
          seen.add(ch.id);
          cleanChildren.push(ch);
        }
        node.children = cleanChildren;
        for (let i = cleanChildren.length - 1; i >= 0; i--) {
          stack.push({ node: cleanChildren[i], depth: depth + 1, parentId: node.id, visited: false });
        }
        continue;
      }

      stack.pop();
      let maxDepth = depth;
      const dc = emptyDescendantCounts();
      for (const ch of node.children) {
        const subMax = subMaxByNode.get(ch.id) ?? (depth + 1);
        if (subMax > maxDepth) maxDepth = subMax;
        addNodeToDescendantCounts(dc, ch);
      }
      subMaxByNode.set(node.id, maxDepth);

      node.hasChildren = node.children.length > 0;
      node.descendantCounts = dc;

      const ownPhase = node.ownPhase || node.phase;
      node.ownPhase = ownPhase;
      const subtreePhase = resolveSubtreeAggregatePhase(dc);
      const hasUnfinishedDescendants = Boolean(subtreePhase);

      // Hard Rule 1 (Item 25): If ANY descendant is unfinished (running/queued/waiting/error/needs_fix/interrupted),
      // parent MUST NEVER show green 'done' or 'needsWrapUp'; promote strictly by priority:
      // error > waiting > running > queued > needs_fix > interrupted.
      if (node.kind !== 'lead' && node.hasChildren && !node.archived && hasUnfinishedDescendants) {
        node.isCoordinating = true;
        node.needsWrapUp = false;
        const ownPrio = AGGREGATE_STATE_PRIORITY[ownPhase] ?? 0;
        const subPrio = AGGREGATE_STATE_PRIORITY[subtreePhase] ?? 0;
        if (subPrio > ownPrio) {
          node.phase = subtreePhase;
          if (['running', 'queued', 'waiting', 'interrupted'].includes(subtreePhase)) {
            node.runtimeState = subtreePhase;
          }
        }
        node.shortStatus = buildNodeShortStatus(node, locale);
        node.cardSummary = buildNodeCardSummary(node, locale);
        node.humanSummary = buildNodeHumanSummary(node, locale);
      } else {
        node.isCoordinating = false;
      }

      treeIndex[node.id] = {
        id: node.id,
        sessionId: node.sessionId || null,
        rawSessionId: node.rawSessionId || null,
        parentId: node.parentId,
        depth: node.depth,
        kind: node.kind,
        role: node.role, label: node.label, title: node.title,
        phase: node.phase,
        ownPhase: node.ownPhase,
        runtimeState: node.runtimeState || 'idle',
        outcome: node.outcome ?? null,
        reviewStatus: node.reviewStatus ?? null,
        archived: Boolean(node.archived),
        hasChildren: node.hasChildren,
        isCoordinating: Boolean(node.isCoordinating),
        descendantCounts: dc,
      };
    }

    return subMaxByNode.get(rootNode.id) ?? rootDepth;
  }

  function hasIndexChildrenCandidate(parentScopedId, sessionIndexMap, visitedSet) {
    if (!parentScopedId || !sessionIndexMap || sessionIndexMap.size === 0) return false;
    const pScope = parseScopedSessionId(parentScopedId);
    const parentMeta = sessionIndexMap.get(pScope.scopedId);
    if (parentMeta && !parentMeta.archived && String(parentMeta.orcaRole || '').toLowerCase() === 'lead') {
      // Unarchived nested Orca Lead may own active L3 workers whose parent link is discovered via openingMessage on cold start
      return true;
    }
    for (const item of sessionIndexMap.values()) {
      if (!item || item.archived || ['archived', 'deleted'].includes(item.status)) continue;
      if (item.deviceId !== pScope.deviceId) continue;
      if (visitedSet && (visitedSet.has(item.id) || visitedSet.has(item.rawId))) continue;
      const mapped = item.parentSessionId
        ? scopeSessionId(item.deviceId, item.parentSessionId)
        : (childToParentMap.get(item.id) || '');
      if (mapped && (mapped === pScope.scopedId || parseScopedSessionId(mapped).rawSessionId === pScope.rawSessionId)) {
        return true;
      }
    }
    return false;
  }

  async function handleFlowSnapshot(args = {}, verify = null) {
    // Announce the switch before reading the previous task, even on a cold canvas.
    if (typeof args.knownForegroundSeq === 'number' && foregroundSession.sessionId &&
        args.knownForegroundSeq < foregroundSession.seq && args.sessionId !== foregroundSession.sessionId) {
      return { ok: true, payload: { changed: false, foregroundSession: getForegroundSession() } };
    }
    let requestedSessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
    if (!requestedSessionId && foregroundSession.sessionId) {
      requestedSessionId = foregroundSession.sessionId;
    }
    let coldIndexRes = null;
    if (!requestedSessionId) {
      coldIndexRes = await fetchSessionIndexResult(Boolean(args.forceRefresh));
      for (const item of coldIndexRes.map.values()) {
        if (!item.archived && item.source !== 'scheduler' && item.source !== 'plugin-page' && !isOrcaMember(item)) {
          requestedSessionId = item.id;
          break;
        }
      }
    }
    if (!requestedSessionId) {
      return {
        ok: true,
        payload: {
          changed: true,
          revision: 0,
          sessionId: '',
          foregroundSession: getForegroundSession(),
          degraded: Boolean(coldIndexRes?.degraded),
          indexRetryPending: Boolean(coldIndexRes?.indexRetryPending),
          indexRetryAt: coldIndexRes?.nextRetryAt || 0,
          degradedReason: coldIndexRes?.error || '',
          lead: null,
          workers: [],
          wrappedWorkers: [],
          roleLinks: [],
          stats: { workerCount: 0, wrappedCount: 0, activeWorkers: 0, waitingWorkers: 0, reworkTotal: 0 },
        },
      };
    }
    const scope = parseScopedSessionId(requestedSessionId);
    const cache = getOrCreateCache(scope.scopedId);
    const knownRevision = typeof args.knownRevision === 'number' ? args.knownRevision : -1;
    const forceRefresh = Boolean(args.forceRefresh);
    const noParentHop = Boolean(args._noParentHop);
    const viewerSessionId = typeof args._viewerSessionId === 'string' ? args._viewerSessionId : '';
    const workingDir = typeof args.workingDir === 'string' ? args.workingDir : '';
    const locale = typeof args.locale === 'string' ? args.locale : 'zh-CN';
    const now = getNow();

    // Local sessions have host events. Only remote sessions need a time-based refresh.
    // Degraded session index also auto-retries once its backoff timer elapses (P1-13).
    const variant = JSON.stringify([workingDir, locale, viewerSessionId]);
    const needsLivePoll = scope.isRemote && now - cache.lastLiveRefreshAt >= REMOTE_LIVE_POLL_BYPASS_MS;
    const indexRetryDue = Boolean((sessionIndexCache.degraded || cache.indexDegraded) && now >= sessionIndexCache.nextRetryAt);
    const parent = !noParentHop && cache.parentView && sessionCaches.get(cache.parentView);
    const source = parent || cache;
    if (!forceRefresh && !indexRetryDue && !cache.dirty && !source.dirty && cache.hasInitialLoad && !needsLivePoll &&
        cache.variant === variant && cache.lastSnapshot && cache.renderedRevision === cache.revision &&
        (!cache.parentView || (parent && parent.revision === cache.lastSnapshot.revision))) {
      if (source.recompute && now >= source.nextExpiry) {
        const refreshed = source.recompute();
        delete refreshed._allDownstreamIds;
        source.revision = ++serial;
        source.renderedRevision = source.revision;
        source.lastSnapshot = { ...source.lastSnapshot, ...refreshed, revision: source.revision };
        if (parent) cache.lastSnapshot = { ...cache.lastSnapshot, ...refreshed, revision: source.revision };
      }
      const revision = cache.lastSnapshot.revision;
      return { ok: true, payload: {
        ...(knownRevision === revision ? { changed: false, revision } : cache.lastSnapshot),
        foregroundSession: getForegroundSession(), generatedAt: now,
      } };
    }
    if (!forceRefresh && !indexRetryDue && cache.retryAt > now) {
      return { ok: true, payload: { changed: false, foregroundSession: getForegroundSession() } };
    }
    const requestId = cache.requestId = ++serial;
    if (cache.variant !== variant) cache.revision = ++serial;

    // Parallel page-1 history fetch + 1 batch list_sessions index (12s TTL, backoff retry on failure)
    const shouldSyncHist = forceRefresh || cache.dirty || !cache.hasInitialLoad || (scope.isRemote && needsLivePoll);
    const indexAtStart = indexGeneration;
    const [syncPage1Info, indexResult] = await Promise.all([
      shouldSyncHist ? syncLeadHistory(cache, forceRefresh) : Promise.resolve(null),
      fetchSessionIndexResult(forceRefresh, scope.deviceId, verify),
      ensureCompanionsWatch().catch(() => {}),
    ]);
    const sessionIndexMap = indexResult.map;
    syncCompanionNamesIntoIndex(sessionIndexMap);
    if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };

    const selfIndexMeta = sessionIndexMap.get(scope.scopedId) || null;
    const wasIndexDegraded = Boolean(cache.indexDegraded || cache.lastSnapshot?.degraded);
    const isIndexDegraded = Boolean(indexResult.degraded);

    // Fetch selfDigest before deciding full-scan eligibility so companion identity is cross-verified
    // against list_sessions, get_task_digest, and cached lastKnownCompanionRoot.
    const selfDigest = await fetchDigest(scope.scopedId, forceRefresh);
    if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };

    if (isCompanionRoot(selfIndexMeta) || isCompanionRoot(selfDigest)) {
      cache.lastKnownCompanionRoot = true;
    } else if (!isIndexDegraded && selfIndexMeta && !isCompanionRoot(selfIndexMeta) && !isCompanionRoot(selfDigest)) {
      cache.lastKnownCompanionRoot = false;
    }

    // Strict fail-closed standalone gate: ONLY paginate beyond page 1 when index succeeded, selfIndexMeta exists,
    // and neither index, digest, nor cached identity indicates a companion root!
    const isConfirmedStandalone = Boolean(
      !isIndexDegraded
      && selfIndexMeta
      && !isCompanionRoot(selfIndexMeta)
      && !isCompanionRoot(selfDigest)
      && cache.lastKnownCompanionRoot !== true
    );

    if (syncPage1Info) {
      if (isConfirmedStandalone) {
        if (!syncPage1Info.pageHasMore) {
          cache.historyExhausted = true;
          cache.historyHasMore = false;
          cache.leadHistoryPruned = false;
        } else if (!syncPage1Info.forceRefresh && cache.historyExhausted && !cache.leadHistoryPruned && syncPage1Info.page1TouchedExisting && Boolean(syncPage1Info.nextCursor)) {
          // Incremental refresh page 1 seamlessly overlapped an already-exhausted cache: keep full history & exact round count!
          cache.historyHasMore = false;
          cache.leadHistoryPruned = false;
        } else if (syncPage1Info.nextCursor) {
          await syncLeadHistoryMorePages(cache, syncPage1Info);
          if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
        } else {
          cache.historyExhausted = false;
          cache.historyHasMore = true;
        }
        finalizeLeadHistoryCache(cache, syncPage1Info.receipts, MAX_STANDALONE_HISTORY_MESSAGES + 200);
      } else {
        // Companion root OR degraded/unknown index: strictly remain single-page (limit: 120)
        cache.historyExhausted = !syncPage1Info.pageHasMore && !cache.leadHistoryPruned;
        cache.historyHasMore = Boolean(syncPage1Info.pageHasMore || cache.leadHistoryPruned);
        finalizeLeadHistoryCache(cache, syncPage1Info.receipts, 600);
      }
    }

    if ((!shouldSyncHist && needsLivePoll) || (wasIndexDegraded !== isIndexDegraded) || (isIndexDegraded && indexRetryDue)) {
      cache.revision = ++serial;
    }

    const renderedRevision = cache.revision;
    if (!scope.isRemote && indexAtStart !== indexGeneration) cache.revision = ++serial;
    const orderedMessages = [...cache.messagesById.values()]
      .sort((a, b) => (parseTimestampMs(a.createdAt) - parseTimestampMs(b.createdAt)) || String(a.id).localeCompare(String(b.id)));

    const leadRoundMeta = {
      minRounds: Math.max(cache.maxObservedLeadRounds, cache.observedHumanMsgIds.size),
      atLeast: Boolean(cache.historyHasMore || cache.leadHistoryPruned),
    };

    // Resolve direction before any incoming report can seed the child index.
    const cachedSelfOpening = openingBySession.has(scope.scopedId) ? openingBySession.get(scope.scopedId) : undefined;
    let upstream = cachedSelfOpening
      ? detectUpstreamParent([cachedSelfOpening], selfDigest, selfIndexMeta, false, scope, sessionIndexMap)
      : detectUpstreamParent(orderedMessages, selfDigest, selfIndexMeta, cache.historyHasMore, scope, sessionIndexMap);
    if (!upstream && !cachedSelfOpening && cache.historyHasMore && !isRootSession(selfIndexMeta) && !isRootSession(selfDigest)) {
      const first = await openingMessage(scope.scopedId);
      if (first) upstream = detectUpstreamParent([first], selfDigest, selfIndexMeta, false, scope, sessionIndexMap);
    }
    if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
    if (upstream) {
      childToParentMap.set(scope.scopedId, upstream.parentScopedId);
      if (!scope.isRemote) linkWorkerToLead(scope.rawSessionId, upstream.parentScopedId);
    }

    // Pass 1a: extract children already present in recent 120 messages so we don't waste parent probes on them
    let effectiveSessionIndexMap = sessionIndexMap;
    const prelimFromHistory = buildFlowSnapshotModel(
      scope.scopedId,
      orderedMessages,
      new Map(),
      new Map(),
      workingDir,
      locale,
      effectiveSessionIndexMap,
      viewerSessionId, [], upstream, leadRoundMeta
    );
    const prelimWorkerKindByScopedId = new Map();
    const prelimArchivedScopedIds = new Set();
    const prelimWrappedNonWorkerIds = new Set();
    for (const w of prelimFromHistory.workers) {
      if (w.sessionId) {
        prelimWorkerKindByScopedId.set(w.sessionId, w.kind);
        if (w.archived) prelimArchivedScopedIds.add(w.sessionId);
      }
    }
    for (const w of prelimFromHistory.wrappedWorkers) {
      if (w.sessionId) {
        prelimWorkerKindByScopedId.set(w.sessionId, w.kind);
        if (w.archived) prelimArchivedScopedIds.add(w.sessionId);
        else if (w.kind !== 'worker') prelimWrappedNonWorkerIds.add(w.sessionId);
      }
    }
    for (const rawChildId of prelimFromHistory._allDownstreamIds || []) {
      const scopedChild = scopeSessionId(scope.deviceId, rawChildId);
      const childMeta = effectiveSessionIndexMap.get(scopedChild);
      if (isCompanionRoot(childMeta)) continue;
      if (prelimWorkerKindByScopedId.get(scopedChild) === 'session' && !childMeta?.parentSessionId && !isOrcaMember(childMeta) && !ownerId(childMeta)) {
        const cachedOpening = openingBySession.has(scopedChild) ? openingBySession.get(scopedChild) : undefined;
        const confirmedParent = cachedOpening !== undefined
          ? detectUpstreamParent(cachedOpening ? [cachedOpening] : [], null, childMeta, false, parseScopedSessionId(scopedChild), effectiveSessionIndexMap)
          : undefined;
        // Cross-session handoff to an existing human-initiated main chat must not
        // demote it into a child ticket under the sender in childToParentMap.
        if (confirmedParent === null || (confirmedParent === undefined && Boolean(childMeta?.userSendAt || childMeta?.user_send_at))) {
          continue;
        }
      }
      childToParentMap.set(scopedChild, scope.scopedId);
      if (!scope.isRemote) linkWorkerToLead(rawChildId, scope.scopedId);
    }

    // Targeted backfill: if a known child (discovered in lead history or prior lineage) is absent
    // from the session index (e.g. pagination cap hit, partial remote page, or degraded index),
    // query get_task_digest on demand so active unarchived members are never dropped.
    const backfilledDigests = new Map();
    const missingKnownChildIds = new Set();
    const considerMissingChild = (scopedChildId) => {
      if (!scopedChildId || scopedChildId === scope.scopedId || scopedChildId === upstream?.parentScopedId) return;
      if (effectiveSessionIndexMap.has(scopedChildId) || prelimArchivedScopedIds.has(scopedChildId)) return;
      // Preserve zero-RPC invariant for already wrapped-up non-worker tickets when index is complete.
      if (indexResult.complete && prelimWrappedNonWorkerIds.has(scopedChildId)) return;
      const parsed = parseScopedSessionId(scopedChildId);
      if (parsed.deviceId !== scope.deviceId) return;
      missingKnownChildIds.add(scopedChildId);
    };
    for (const rawChildId of prelimFromHistory._allDownstreamIds || []) {
      considerMissingChild(scopeSessionId(scope.deviceId, rawChildId));
    }
    for (const [childScopedId, parentScopedId] of childToParentMap.entries()) {
      const pParsed = parseScopedSessionId(parentScopedId);
      if (pParsed.scopedId === scope.scopedId || (!scope.isRemote && pParsed.rawSessionId === scope.rawSessionId)) {
        considerMissingChild(childScopedId);
      }
    }
    if (!scope.isRemote) {
      for (const [rawWorkerId, leads] of workerToLeads.entries()) {
        if (leads && leads.has(scope.scopedId)) {
          considerMissingChild(scopeSessionId(null, rawWorkerId));
        }
      }
    }
    if (missingKnownChildIds.size > 0) {
      const backfillTargets = [...missingKnownChildIds].slice(0, MAX_BACKFILL_CHILDREN);
      const backfillResults = await mapLimited(
        backfillTargets,
        async (sid) => [sid, await fetchDigest(sid, forceRefresh)],
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
      let clonedMap = null;
      for (const [sid, dg] of backfillResults) {
        if (!dg || dg.ok === false) continue;
        const parsed = parseScopedSessionId(sid);
        if (dg.session_id && ![sid, parsed.rawSessionId].includes(dg.session_id)) continue;
        backfilledDigests.set(sid, dg);
        const status = String(dg.status || (dg.archived ? 'archived' : 'active')).toLowerCase();
        const archived = status === 'archived' || status === 'deleted' || dg.archived === true;
        const liveCompName = resolveCompanionDisplayName(dg);
        const titleStr = String(dg.title || '');
        const inferredWorker = isOrcaMember(dg)
          || prelimWorkerKindByScopedId.get(sid) === 'worker'
          || /^\s*Worker\s*·/i.test(titleStr);
        if (!clonedMap) clonedMap = new Map(effectiveSessionIndexMap);
        clonedMap.set(sid, {
          id: sid,
          queuedCount: Number(dg.queued_count ?? dg.queuedCount ?? 0),
          rawId: parsed.rawSessionId,
          createdAt: dg.createdAt || dg.created_at || null,
          rawTitle: titleStr,
          title: liveCompName || titleStr,
          status: archived ? (status === 'deleted' ? 'deleted' : 'archived') : 'active',
          archived,
          phase: dg.phase || '',
          reviewStatus: dg.reviewStatus || dg.review_status || '',
          activity: dg.activity || null,
          source: dg.source || '',
          companion: dg.companion || null,
          companionId: dg.companionId || dg.botId || '',
          companionName: liveCompName || dg.companionName || dg.botName || dg.companion?.name || '',
          creatorBotId: dg.creator_bot_id || dg.creatorBotId || '',
          orcaRole: dg.orcaRole || (inferredWorker ? 'worker' : ''),
          taskKind: dg.task_kind || dg.taskKind || '',
          parentSessionId: dg.parentSessionId || dg.parent_session_id || dg.leadSessionId || '',
          sessionUrl: buildSessionUrl(sid, parsed.deviceId, dg.sessionUrl),
          model: dg.current_route?.model || dg.currentRoute?.model || dg.model || '',
          workingDir: dg.workingDir || dg.workdir || '',
          userSendAt: dg.userSendAt || dg.user_send_at || '',
          isLocal: !parsed.isRemote,
          deviceId: parsed.deviceId || null,
          lastActivityAt: dg.lastActivityAt || dg.updatedAt || dg.createdAt || '',
        });
      }
      if (clonedMap) effectiveSessionIndexMap = clonedMap;
    }

    // Pass 1a-filter: exclude peer cross-session handoffs (independent canonical companions
    // or verified independent human main chats) so they never appear as pseudo-child cards
    // or pull in their own L2+ subtrees inside the sender's "current" view.
    const excludedPeerRawIds = await resolvePeerHandoffRawIds(
      scope.scopedId, prelimFromHistory, effectiveSessionIndexMap, backfilledDigests
    );
    if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
    const excludedPeerIdsForResolve = new Set();
    for (const rawId of excludedPeerRawIds) {
      excludedPeerIdsForResolve.add(rawId);
      excludedPeerIdsForResolve.add(scopeSessionId(scope.deviceId, rawId));
    }

    // Pass 1b: inject active resident Orca workers & unarchived secondary tickets (across ANY workingDir!)
    const injectedChildren = await resolveActiveChildrenForLead(scope.scopedId, effectiveSessionIndexMap, excludedPeerIdsForResolve);
    // A verified viewer can be absent from the recent index or archived.
    if (noParentHop && viewerSessionId && args._viewerChild?.id === viewerSessionId &&
        !injectedChildren.some(ch => ch.id === viewerSessionId) &&
        !prelimFromHistory._allDownstreamIds.has(args._viewerChild.rawId)) {
      injectedChildren.push(args._viewerChild);
    }
    const hasNewInjected = backfilledDigests.size > 0
      || excludedPeerRawIds.size > 0
      || injectedChildren.some((ch) => !prelimFromHistory._allDownstreamIds?.has(ch.rawId));
    const prelim = hasNewInjected
      ? buildFlowSnapshotModel(
        scope.scopedId,
        orderedMessages,
        backfilledDigests,
        new Map(),
        workingDir,
        locale,
        effectiveSessionIndexMap,
        viewerSessionId,
        injectedChildren, upstream, leadRoundMeta,
        null,
        excludedPeerRawIds
      )
      : prelimFromHistory;

    // Auto-resolve parent workflow when viewing a child ticket / worker session that has no downstream dispatches
    const hasAnyOwnDownstream = prelim.workers.length > 0 || prelim.wrappedWorkers.length > 0;
    if (!noParentHop && !hasAnyOwnDownstream && upstream) {
      const parentRes = await handleFlowSnapshot({
        sessionId: upstream.parentScopedId,
        workingDir,
        locale,
        forceRefresh,
        knownRevision: -1,
        _noParentHop: true,
        _viewerSessionId: scope.scopedId,
        _parentTitle: upstream.title,
        _viewerChild: {
          id: scope.scopedId, rawId: scope.rawSessionId,
          title: selfDigest?.title || selfIndexMeta?.title || '',
          phase: selfDigest?.phase || selfIndexMeta?.phase || '',
          kind: isOrcaMember(selfIndexMeta) || isOrcaMember(selfDigest) ? 'worker' : 'ticket',
        },
      }, verify);
      if (parentRes?.ok && parentRes.payload && Array.isArray(parentRes.payload.workers) && treeContainsCurrentSession(parentRes.payload.workers)) {
        const pData = parentRes.payload;
        const upstreamSession = {
          id: upstream.parentScopedId,
          title: pData.lead?.title || upstream.title || '主会话',
          sessionUrl: pData.lead?.sessionUrl || buildSessionUrl(upstream.parentScopedId, scope.deviceId),
          mode: 'parent-view',
        };
        const enrichedPayload = {
          ...pData,
          viewedFromSessionId: scope.scopedId,
          parentSessionId: upstream.parentScopedId,
          upstreamSession,
        };
        if (cache.requestId === requestId) Object.assign(cache, {
          lastSnapshot: enrichedPayload, renderedRevision, variant, parentView: upstream.parentScopedId, lastLiveRefreshAt: getNow(),
        });
        return { ok: true, payload: enrichedPayload };
      }
    } else if (!upstream && hasAnyOwnDownstream) {
      childToParentMap.delete(scope.scopedId);
    }

    // Selective enrichment: NEVER fetch digest or chat_history for wrapped-up old nodes!
    // Cover ALL active/unwrapped main-canvas nodes via bounded concurrency queue (MAX_ACTIVE_ENRICH_CONCURRENCY = 6, P1-14).
    const digestTargets = [];
    const canvasWorkersToEnrich = [];
    for (const w of prelim.workers) {
      if (w.sessionId) {
        if (!scope.isRemote) linkWorkerToLead(parseScopedSessionId(w.sessionId).rawSessionId, scope.scopedId);
        canvasWorkersToEnrich.push(w);
        if (backfilledDigests.has(w.sessionId)) continue;
        const idxEntry = effectiveSessionIndexMap.get(w.sessionId) || null;
        const needsDigest = !w.archived && (
          w.phase === 'running'
          || w.phase === 'waiting'
          || w.phase === 'queued'
          || !w.hasReportSummary
          || !idxEntry
          || !idxEntry.phase
        );
        if (needsDigest) digestTargets.push(w.sessionId);
      }
    }

    const digestEntries = await mapLimited(
      digestTargets,
      async (sid) => [sid, await fetchDigest(sid, forceRefresh)],
      MAX_ACTIVE_ENRICH_CONCURRENCY
    );
    const displayDigest = args._parentTitle && !selfDigest?.title && !selfIndexMeta?.title
      ? { ...selfDigest, title: args._parentTitle } : selfDigest;
    const digestsBySession = new Map([[scope.scopedId, displayDigest], ...backfilledDigests, ...digestEntries]);

    // Call fetchWorkerActivity (get_chat_history) on active/waiting or summary-less main-canvas nodes via bounded queue!
    const actTargets = canvasWorkersToEnrich.filter((w) => {
      if (w.archived) return false;
      if (verify?.tree.has(w.sessionId)) return true;
      const dg = digestsBySession.get(w.sessionId);
      const ph = normalizePhase(
        extractExplicitPhaseFromRecord(dg) || w.phase,
        !scope.isRemote ? liveTaskState.get(parseScopedSessionId(w.sessionId).rawSessionId) : null
      );
      return ph === 'running' || ph === 'waiting' || ph === 'queued' || !w.hasReportSummary;
    });
    const actEntries = await mapLimited(
      actTargets,
      async (w) => {
        const dg = digestsBySession.get(w.sessionId);
        const ph = normalizePhase(
          extractExplicitPhaseFromRecord(dg) || w.phase,
          !scope.isRemote ? liveTaskState.get(parseScopedSessionId(w.sessionId).rawSessionId) : null
        );
        const act = await fetchWorkerActivity(w.sessionId, ph === 'running' || ph === 'waiting', forceRefresh, workingDir, verify);
        return [w.sessionId, act];
      },
      MAX_ACTIVE_ENRICH_CONCURRENCY
    );
    const workerActBySession = new Map(actEntries);

    const residents = injectedChildren.filter(ch =>
      !prelimFromHistory._allDownstreamIds.has(ch.rawId) || (cache.historyHasMore && workerActBySession.has(ch.id)));
    await mapLimited(residents, ch => countTurns(ch.id, workerActBySession.get(ch.id), forceRefresh));

    // Recursive N-level BFS wave expansion (arbitrary acyclic depth — zero fixed depth cap, cycle-safe via visitedTreeKeys, archived branches pruned)
    const discoveredByParent = new Map();
    const visitedTreeKeys = new Set([scope.scopedId, scope.rawSessionId]);
    let discoveredNodeCount = 0;
    const markVisitedNode = (n) => {
      if (!n) return;
      if (n.id) visitedTreeKeys.add(n.id);
      if (n.sessionId) visitedTreeKeys.add(n.sessionId);
      if (n.rawSessionId) visitedTreeKeys.add(n.rawSessionId);
    };
    const isNodeVisited = (n) => Boolean(
      !n
      || (n.id && visitedTreeKeys.has(n.id))
      || (n.sessionId && visitedTreeKeys.has(n.sessionId))
      || (n.rawSessionId && visitedTreeKeys.has(n.rawSessionId))
    );

    const level1Snapshot = buildFlowSnapshotModel(
      scope.scopedId, orderedMessages, digestsBySession, workerActBySession,
      workingDir, locale, effectiveSessionIndexMap, viewerSessionId, injectedChildren, upstream, leadRoundMeta,
      null,
      excludedPeerRawIds
    );
    // Hard Rule 2: Also check unarchived wrapped candidates (e.g. a coordinator whose own turn finished >15m ago
    // while its L2/L3/L4 children are still running!) so an entire active subtree is never prematurely hidden!
    const wrappedActiveParentCandidates = level1Snapshot.wrappedWorkers.filter((w) => (
      !w.archived
      && Boolean(w.sessionId)
      && hasIndexChildrenCandidate(w.sessionId, effectiveSessionIndexMap, visitedTreeKeys)
    ));
    for (const w of level1Snapshot.workers) markVisitedNode(w);
    for (const w of wrappedActiveParentCandidates) markVisitedNode(w);

    // Track parent links for every discovered node so we can protect the full ancestor chain of any unfinished descendant
    const parentIdByNodeId = new Map();
    const sessionIdsByNodeId = new Map();
    const registerNodeIds = (n, pId) => {
      if (!n) return;
      parentIdByNodeId.set(n.id, pId);
      const ids = [n.id, n.sessionId, n.rawSessionId].filter(Boolean);
      sessionIdsByNodeId.set(n.id, ids);
    };
    for (const w of level1Snapshot.workers) registerNodeIds(w, scope.scopedId);
    for (const w of wrappedActiveParentCandidates) registerNodeIds(w, scope.scopedId);

    const unfinishedLeafNodeIds = new Set();
    const isNodeUnfinishedSelf = (n) => Boolean(
      n
      && !n.archived
      && (
        ['running', 'queued', 'waiting', 'error', 'needs_fix', 'interrupted'].includes(n.phase)
        || n.outcome === 'failed'
        || n.outcome === 'interrupted'
        || n.outcome === 'cancelled'
        || n.reviewStatus === 'needs_fix'
        || n.reviewStatus === 'rejected'
        || (Array.isArray(n.pendingInteractions) && n.pendingInteractions.length > 0)
      )
    );

    let frontier = [
      ...level1Snapshot.workers.filter((w) => !w.archived && Boolean(w.sessionId)),
      ...wrappedActiveParentCandidates,
    ].map((w) => ({ node: w, depth: 1, parentId: scope.scopedId }));
    discoveredNodeCount += frontier.length;
    let currentDepth = 1;

    while (frontier.length > 0 && discoveredNodeCount < MAX_TREE_NODES) {
      const nextDepth = currentDepth + 1;

      // 1) Discover candidate children for every non-archived node in the current frontier
      const waveParentSpecs = [];
      const waveCandidates = [];

      const indexChildLists = await mapLimited(
        frontier,
        async ({ node }) => resolveActiveChildrenForLead(node.sessionId, effectiveSessionIndexMap, visitedTreeKeys),
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );

      for (let i = 0; i < frontier.length; i++) {
        const { node: pNode, parentId: pParentId } = frontier[i];
        const rawIndexChildren = Array.isArray(indexChildLists[i]) ? indexChildLists[i] : [];
        const pIndexChildren = rawIndexChildren.filter((ch) => !visitedTreeKeys.has(ch.id) && !visitedTreeKeys.has(ch.rawId));
        const pAct = workerActBySession.get(pNode.sessionId) || null;
        const pMessages = Array.isArray(pAct?.rawMessages) ? pAct.rawMessages : [];
        if (pIndexChildren.length === 0 && !pAct?.hasCollabDispatches) continue;

        const pUpstream = pParentId
          ? { parentRawSid: parseScopedSessionId(pParentId).rawSessionId, parentScopedId: pParentId, title: '' }
          : null;
        const prelimSubRaw = buildFlowSnapshotModel(
          pNode.sessionId, pMessages, new Map(), new Map(),
          workingDir, locale, effectiveSessionIndexMap, viewerSessionId, pIndexChildren, pUpstream, null
        );
        const pExcludedPeerRawIds = await resolvePeerHandoffRawIds(
          pNode.sessionId, prelimSubRaw, effectiveSessionIndexMap, digestsBySession
        );
        if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
        const prelimSub = pExcludedPeerRawIds.size > 0
          ? buildFlowSnapshotModel(
            pNode.sessionId, pMessages, new Map(), new Map(),
            workingDir, locale, effectiveSessionIndexMap, viewerSessionId,
            pIndexChildren.filter((ch) => !pExcludedPeerRawIds.has(ch.rawId)),
            pUpstream, null, null, pExcludedPeerRawIds
          )
          : prelimSubRaw;
        const filteredPIndexChildren = pExcludedPeerRawIds.size > 0
          ? pIndexChildren.filter((ch) => !pExcludedPeerRawIds.has(ch.rawId))
          : pIndexChildren;
        const subWrappedCandidates = prelimSub.wrappedWorkers.filter((ch) => (
          !ch.archived && Boolean(ch.sessionId) && hasIndexChildrenCandidate(ch.sessionId, effectiveSessionIndexMap, visitedTreeKeys)
        ));
        const freshChildren = [...prelimSub.workers, ...subWrappedCandidates].filter((ch) => !isNodeVisited(ch));
        if (freshChildren.length === 0) continue;

        const allowedChildIds = new Set();
        for (const ch of freshChildren) {
          if (discoveredNodeCount >= MAX_TREE_NODES) break;
          markVisitedNode(ch);
          discoveredNodeCount += 1;
          allowedChildIds.add(ch.id);
          registerNodeIds(ch, pNode.id);
          if (ch.sessionId) {
            childToParentMap.set(ch.sessionId, pNode.sessionId);
            if (!scope.isRemote && ch.rawSessionId) {
              linkWorkerToLead(ch.rawSessionId, scope.scopedId);
            }
          }
          waveCandidates.push(ch);
        }
        const spec = {
          parentId: pNode.id,
          parentSessionId: pNode.sessionId,
          parentUpstream: pUpstream,
          parentMessages: pMessages,
          injectedChildren: filteredPIndexChildren,
          excludedPeerRawIds: pExcludedPeerRawIds,
          allowedChildIds,
        };
        discoveredByParent.set(pNode.id, spec);
        waveParentSpecs.push(spec);
      }

      if (waveCandidates.length === 0) break;

      // 2) Enrich entire depth wave via bounded concurrency queue (concurrency <= 6)
      const waveDigestTargets = [];
      for (const ch of waveCandidates) {
        if (ch.archived || !ch.sessionId || digestsBySession.has(ch.sessionId)) continue;
        const idxEntry = effectiveSessionIndexMap.get(ch.sessionId) || null;
        const needsDigest = ch.phase === 'running'
          || ch.phase === 'waiting'
          || ch.phase === 'queued'
          || !ch.hasReportSummary
          || !idxEntry
          || !idxEntry.phase;
        if (needsDigest) waveDigestTargets.push(ch.sessionId);
      }
      const waveDigestEntries = await mapLimited(
        waveDigestTargets,
        async (sid) => [sid, await fetchDigest(sid, forceRefresh)],
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      for (const [sid, dg] of waveDigestEntries) digestsBySession.set(sid, dg);

      const waveActTargets = waveCandidates.filter((ch) => {
        if (ch.archived || !ch.sessionId || workerActBySession.has(ch.sessionId)) return false;
        if (verify?.tree.has(ch.sessionId)) return true;
        const dg = digestsBySession.get(ch.sessionId);
        const ph = normalizePhase(
          extractExplicitPhaseFromRecord(dg) || ch.phase,
          !scope.isRemote ? liveTaskState.get(parseScopedSessionId(ch.sessionId).rawSessionId) : null
        );
        return ph === 'running'
          || ph === 'waiting'
          || ph === 'queued'
          || !ch.hasReportSummary
          || hasIndexChildrenCandidate(ch.sessionId, effectiveSessionIndexMap, visitedTreeKeys);
      });
      const waveActEntries = await mapLimited(
        waveActTargets,
        async (ch) => {
          const dg = digestsBySession.get(ch.sessionId);
          const ph = normalizePhase(
            extractExplicitPhaseFromRecord(dg) || ch.phase,
            !scope.isRemote ? liveTaskState.get(parseScopedSessionId(ch.sessionId).rawSessionId) : null
          );
          const act = await fetchWorkerActivity(ch.sessionId, ph === 'running' || ph === 'waiting', forceRefresh, workingDir, verify);
          return [ch.sessionId, act];
        },
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      for (const [sid, act] of waveActEntries) workerActBySession.set(sid, act);

      // 3) Build enriched children for this depth wave and queue non-archived children as next frontier
      const nextFrontier = [];
      for (const spec of waveParentSpecs) {
        const subRes = buildFlowSnapshotModel(
          spec.parentSessionId, spec.parentMessages, digestsBySession, workerActBySession,
          workingDir, locale, effectiveSessionIndexMap, viewerSessionId, spec.injectedChildren, spec.parentUpstream, null,
          null,
          spec.excludedPeerRawIds
        );
        const allWaveNodes = [...subRes.workers, ...subRes.wrappedWorkers];
        for (const ch of allWaveNodes) {
          if (!spec.allowedChildIds.has(ch.id)) continue;
          if (isNodeUnfinishedSelf(ch)) unfinishedLeafNodeIds.add(ch.id);
          if (!ch.archived && ch.sessionId) {
            nextFrontier.push({ node: ch, depth: nextDepth, parentId: spec.parentId });
          }
        }
      }
      frontier = nextFrontier;
      currentDepth = nextDepth;
    }

    // Hard Rule 2: Collect full ancestor chain of EVERY unfinished descendant so NO ancestor can ever wrap up!
    const protectedAncestorIds = new Set();
    for (const leafId of unfinishedLeafNodeIds) {
      let cur = parentIdByNodeId.get(leafId);
      const guard = new Set([leafId]);
      while (cur && cur !== scope.scopedId && !guard.has(cur)) {
        guard.add(cur);
        for (const idKey of sessionIdsByNodeId.get(cur) || [cur]) {
          protectedAncestorIds.add(idKey);
        }
        cur = parentIdByNodeId.get(cur);
      }
    }

    const recompute = () => {
      const result = buildFlowSnapshotModel(
        scope.scopedId, orderedMessages, digestsBySession, workerActBySession,
        workingDir, locale, effectiveSessionIndexMap, viewerSessionId, injectedChildren, upstream, leadRoundMeta,
        protectedAncestorIds,
        excludedPeerRawIds
      );

      // Iteratively attach discovered children across all depths (passing protectedAncestorIds so active branches never hide!)
      const attachVisited = new Set([scope.scopedId]);
      const attachQueue = [];
      for (const w of result.workers) {
        attachVisited.add(w.id);
        attachQueue.push(w);
      }
      for (let qi = 0; qi < attachQueue.length; qi++) {
        const parentNode = attachQueue[qi];
        if (!parentNode) continue;
        const spec = discoveredByParent.get(parentNode.id);
        if (!spec) {
          parentNode.children = [];
          continue;
        }
        const subRes = buildFlowSnapshotModel(
          spec.parentSessionId, spec.parentMessages, digestsBySession, workerActBySession,
          workingDir, locale, effectiveSessionIndexMap, viewerSessionId, spec.injectedChildren, spec.parentUpstream, null,
          protectedAncestorIds,
          spec.excludedPeerRawIds
        );
        const kids = [];
        for (const ch of subRes.workers) {
          if (!spec.allowedChildIds.has(ch.id) || attachVisited.has(ch.id)) continue;
          attachVisited.add(ch.id);
          kids.push(ch);
          attachQueue.push(ch);
        }
        parentNode.children = kids;
      }

      // Bottom-up post-order aggregation: depth, parentId, descendantCounts, isCoordinating & full-tree stats
      const treeIndex = {};
      const rootCounts = emptyDescendantCounts();
      let treeMaxDepth = 0;
      const seenFinalize = new Set([result.lead.id]);
      for (const w of result.workers) {
        const subMax = finalizeNodeSubtree(w, 1, result.lead.id, locale, treeIndex, seenFinalize);
        if (subMax > treeMaxDepth) treeMaxDepth = subMax;
        addNodeToDescendantCounts(rootCounts, w);
      }

      // Recompute Level-1 stats AFTER bottom-up promotion so coordinating parents are NEVER counted as done/needsWrapUp!
      const l1Running = result.workers.filter((w) => !w.archived && w.phase === 'running').length;
      const l1Queued = result.workers.filter((w) => !w.archived && w.phase === 'queued').length;
      const l1Waiting = result.workers.filter((w) => !w.archived && w.phase === 'waiting').length;
      const l1NeedsFix = result.workers.filter((w) => !w.archived && (w.phase === 'needs_fix' || w.reviewStatus === 'needs_fix' || w.reviewStatus === 'rejected')).length;
      const l1Failed = result.workers.filter((w) => w.phase === 'error' || w.outcome === 'failed').length;
      const l1Interrupted = result.workers.filter((w) => w.phase === 'interrupted' || w.phase === 'stopped').length;
      const l1NeedsWrap = result.workers.filter((w) => w.needsWrapUp).length;
      const l1Done = result.workers.filter((w) => (
        !w.isCoordinating
        && w.phase === 'done'
        && w.outcome !== 'failed'
        && w.outcome !== 'cancelled'
        && w.outcome !== 'interrupted'
        && w.reviewStatus !== 'needs_fix'
        && w.reviewStatus !== 'rejected'
      )).length;

      // Hard Rule 1 also applies to Lead (L0): never display done while any descendant is unfinished!
      const rootSubtreePhase = resolveSubtreeAggregatePhase(rootCounts);
      result.lead.ownPhase = result.lead.phase;
      if (rootSubtreePhase) {
        const ownLeadPrio = AGGREGATE_STATE_PRIORITY[result.lead.phase] ?? 0;
        const subLeadPrio = AGGREGATE_STATE_PRIORITY[rootSubtreePhase] ?? 0;
        if (subLeadPrio > ownLeadPrio) {
          result.lead.phase = rootSubtreePhase;
          if (['running', 'queued', 'waiting', 'interrupted'].includes(rootSubtreePhase)) {
            result.lead.runtimeState = rootSubtreePhase;
          }
        }
      }

      result.lead.depth = 0;
      result.lead.parentId = null;
      result.lead.hasChildren = result.workers.length > 0;
      result.lead.descendantCounts = rootCounts;
      result.lead.maxDepth = treeMaxDepth;
      result.lead.runningWorkerCount = l1Running;
      result.lead.queuedWorkerCount = l1Queued;
      result.lead.waitingWorkerCount = l1Waiting;
      result.lead.needsFixWorkerCount = l1NeedsFix;
      result.lead.failedWorkerCount = l1Failed;
      result.lead.interruptedWorkerCount = l1Interrupted;
      result.lead.doneWorkerCount = l1Done;
      result.lead.activeWorkerCount = l1Running + l1Waiting + l1Queued;
      result.lead.treeTotalNodes = rootCounts.total;
      result.lead.treeActiveNodes = rootCounts.active;
      result.lead.treeRunningNodes = rootCounts.running;
      result.lead.treeWaitingNodes = rootCounts.waiting;
      result.lead.treeFailedNodes = rootCounts.failed;
      result.lead.treeNeedsFixNodes = rootCounts.needsFix;
      result.lead.shortStatus = buildNodeShortStatus(result.lead, locale);
      result.lead.cardSummary = result.lead.shortStatus;
      result.lead.humanSummary = buildNodeHumanSummary(result.lead, locale);

      treeIndex[result.lead.id] = {
        id: result.lead.id,
        sessionId: result.lead.sessionId,
        rawSessionId: scope.rawSessionId,
        parentId: null,
        depth: 0,
        kind: 'lead',
        role: result.lead.role,
        phase: result.lead.phase,
        ownPhase: result.lead.ownPhase,
        runtimeState: result.lead.runtimeState || 'idle',
        outcome: result.lead.outcome ?? null,
        reviewStatus: null,
        archived: false,
        hasChildren: result.lead.hasChildren,
        isCoordinating: false,
        descendantCounts: rootCounts,
      };

      result.treeIndex = treeIndex;
      result.stats = {
        ...result.stats,
        runningWorkers: l1Running,
        queuedWorkers: l1Queued,
        waitingWorkers: l1Waiting,
        needsFixWorkers: l1NeedsFix,
        failedWorkers: l1Failed,
        interruptedWorkers: l1Interrupted,
        needsWrapCount: l1NeedsWrap,
        doneWorkers: l1Done,
        activeWorkers: l1Running + l1Waiting + l1Queued,
        maxDepth: treeMaxDepth,
        treeTotalNodes: rootCounts.total,
        treeActiveNodes: rootCounts.active,
        treeRunningNodes: rootCounts.running,
        treeQueuedNodes: rootCounts.queued,
        treeWaitingNodes: rootCounts.waiting,
        treeFailedNodes: rootCounts.failed,
        treeNeedsFixNodes: rootCounts.needsFix,
        treeInterruptedNodes: rootCounts.interrupted + rootCounts.stopped,
        treeDoneNodes: rootCounts.done,
      };

      const t = getNow();
      const expiries = result.workers.flatMap(w => [RECENT_ARCHIVE_GRACE_MS, CROSS_SESSION_GRACE_MS, INBOX_IDLE_WRAP_MS]
        .map(delay => w.lastActivityAt + delay + 1));
      if (cache.requestId === requestId) cache.nextExpiry = Math.min(Infinity, ...expiries.filter(x => x > t));
      return result;
    };
    const model = recompute();
    delete model._allDownstreamIds;

    // P1-13: If list_sessions failed and we already had valid canvas data, preserve last valid canvas rather than blanking it.
    const preserveLastValid = Boolean(
      isIndexDegraded
      && cache.lastSnapshot
      && (
        (Array.isArray(cache.lastSnapshot.workers) && cache.lastSnapshot.workers.length > 0 && model.workers.length === 0)
        || (Array.isArray(cache.lastSnapshot.wrappedWorkers) && cache.lastSnapshot.wrappedWorkers.length > 0 && model.workers.length === 0 && model.wrappedWorkers.length === 0)
      )
    );
    const finalModel = preserveLastValid
      ? {
        lead: cache.lastSnapshot.lead,
        workers: cache.lastSnapshot.workers,
        wrappedWorkers: cache.lastSnapshot.wrappedWorkers,
        roleLinks: cache.lastSnapshot.roleLinks,
        stats: cache.lastSnapshot.stats,
      }
      : model;

    let upstreamSession = null;
    if (upstream) {
      const pIdx = effectiveSessionIndexMap.get(upstream.parentScopedId) || null;
      const pDg = (upstream.title || pIdx?.title) ? null : await fetchDigest(upstream.parentScopedId, false);
      const pCompName = resolveCompanionDisplayName(pIdx, pDg);
      upstreamSession = {
        id: upstream.parentScopedId,
        title: pCompName || upstream.title || pIdx?.title || pDg?.title || '主会话',
        sessionUrl: buildSessionUrl(upstream.parentScopedId, scope.deviceId, pIdx?.sessionUrl, pDg?.sessionUrl),
        mode: 'middle-tier',
      };
      if (finalModel.lead) finalModel.lead.upstreamSession = upstreamSession;
    }

    cache.lastLiveRefreshAt = getNow();
    const payload = {
      changed: true,
      revision: renderedRevision,
      sessionId: scope.scopedId,
      foregroundSession: getForegroundSession(),
      isRemote: scope.isRemote,
      deviceId: scope.deviceId || 'local',
      degraded: isIndexDegraded,
      indexRetryPending: Boolean(indexResult.indexRetryPending),
      indexRetryAt: indexResult.nextRetryAt || 0,
      degradedReason: isIndexDegraded ? (indexResult.error || '') : '',
      generatedAt: getNow(),
      ...(upstreamSession ? { upstreamSession } : {}),
      ...finalModel,
    };
    if (cache.requestId === requestId) Object.assign(cache, {
      completionIndex: effectiveSessionIndexMap, lastSnapshot: payload, renderedRevision, variant, recompute, parentView: null, indexDegraded: isIndexDegraded,
    });
    return { ok: true, payload };
  }

  const completing = new Set();

  function completionCandidate(snapshot, args) {
    const stack = (snapshot?.workers || []).map(node => [node, snapshot.lead?.sessionId]);
    while (stack.length) {
      const [node, parent] = stack.pop();
      if (node.id === args.nodeId && node.sessionId === args.target) {
        const tree = completionTree(snapshot, node, foregroundSession.sessionId);
        return tree && { tree, parent };
      }
      for (const child of node.children || []) stack.push([child, node.sessionId]);
    }
    return null;
  }

  async function handleFlowCompleteSession(args = {}) {
    const { sessionId, target } = args;
    const reply = payload => ({ ok: true, payload });
    const stale = () => reply({ code: 'PRECONDITION_FAILED' });
    const cache = sessionCaches.get(sessionId);
    const before = completionCandidate(cache?.lastSnapshot, args);
    if (!before || completing.has(target)) return stale();
    completing.add(target);
    try {
      // Only accept identity from the panel. Reconstruct the tree from host state,
      // including children already hidden by this or another sidebar instance.
      const generation = indexGeneration;
      const fresh = await handleFlowSnapshot({ sessionId, forceRefresh: true }, before);
      if (before.failed) return reply({ code: 'UNVERIFIED' });
      const snap = fresh.payload;
      if (snap?.degraded) return reply({ code: 'INDEX_UNAVAILABLE' });
      const current = completionCandidate(snap, args);
      const source = sessionCaches.get(snap?.lead?.sessionId);
      const index = source?.completionIndex;
      if (!current || !index || before.parent !== current.parent ||
          current.tree.size !== before.tree.size) return stale();
      for (const [sid, node] of current.tree) {
        const prev = before.tree.get(sid);
        if (!prev || prev.roundCount !== node.roundCount ||
            node.lastActivityAt > prev.lastActivityAt) return stale();
      }
      const meta = index.get(target);
      const scope = parseScopedSessionId(target);
      if (!meta || (scope.deviceId && scope.deviceId === localDeviceId) || meta.archived || meta.status === 'deleted' || isOrcaMember(meta) ||
          isCompanionRoot(meta) || ['scheduler', 'plugin-page', 'review', 'fork'].includes(meta.source)) {
        return reply({ code: 'UNVERIFIED' });
      }
      // Forks and reviews also have parentSessionId. Require a host-authored
      // opening hand-off, independent of inferred titles or dispatch counts.
      const first = await openingMessage(target, true);
      const origin = first?.agentMeta?.origin;
      const sender = parseScopedSessionId(origin?.senderSessionId || origin?.sessionId);
      if (!isDispatchTurn(first) || !['session', 'ticket'].includes(origin?.kind) ||
          !sender.rawSessionId || scopeSessionId(sender.deviceId || scope.deviceId, sender.rawSessionId) !== current.parent ||
          (meta.parentSessionId && scopeSessionId(scope.deviceId, meta.parentSessionId) !== current.parent)) {
        return reply({ code: 'UNVERIFIED' });
      }
      for (const item of index.values()) {
        const parent = item.parentSessionId ? scopeSessionId(item.deviceId, item.parentSessionId) : childToParentMap.get(item.id);
        if (!item.archived && current.tree.has(parent) && !current.tree.has(item.id)) return stale();
      }
      // Don't use the display digest cache: on a read failure it serves stale data.
      const host = getCindy()?.host;
      if (!host?.call) return reply({ code: 'UNSUPPORTED_CAPABILITY' });
      const checks = await mapLimited([...current.tree.keys()], async sid => {
        const res = unpackHostCall(await host.call('cindy_helper', 'get_task_digest', { session_id: sid }));
        const d = res.data;
        const id = parseScopedSessionId(sid);
        if (!res.ok || !d || d.ok === false || !d.session_id ||
            ![sid, id.rawSessionId].includes(d.session_id)) return 'UNVERIFIED';
        if (d.archived || ['archived', 'deleted'].includes(d.status) ||
            (sid === target && (isOrcaMember(d) || isCompanionRoot(d))) ||
            mapPhaseString(d.phase) !== 'done' || extractExplicitPhaseFromRecord(d) !== 'done' ||
            index.get(sid)?.queuedCount || completionConflict(d)) return 'PRECONDITION_FAILED';
        return '';
      });
      if (checks.includes('PRECONDITION_FAILED') || generation !== indexGeneration ||
          cache.lastSnapshot !== snap ||
          cache.dirty || source.dirty || !completionCandidate(snap, args)) return stale();
      if (checks.some(Boolean)) return reply({ code: 'UNVERIFIED' });
      const raw = await host.call('cindy_helper', 'complete_sessions', { session_ids: [target] });
      return reply(completionReceipt(raw, target));
    } catch (err) {
      const reason = String(err?.code || err?.errorCode || err?.message || '');
      return reply({ code: reason.match(/PRECONDITION_FAILED|UNSUPPORTED_CAPABILITY|REMOTE_\w+|\w*(?:DENIED|FORBIDDEN|UNAUTHORIZED|NOT_APPROVED|PERMISSION|NOT_GRANTED)\w*/i)?.[0]?.toUpperCase() || 'UNKNOWN' });
    } finally {
      completing.delete(target);
    }
  }

  async function handleFlowWorkerDetail(args = {}) {
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
    if (!sessionId) return { ok: false, message: 'Missing worker sessionId' };
    const workingDir = typeof args.workingDir === 'string' ? args.workingDir : '';
    const locale = typeof args.locale === 'string' ? args.locale : 'zh-CN';
    const scope = parseScopedSessionId(sessionId);

    const [digest, act] = await Promise.all([
      fetchDigest(scope.scopedId, false),
      fetchWorkerActivity(scope.scopedId, true, false, workingDir),
    ]);

    const idxMeta = sessionIndexCache.map.get(scope.scopedId) || null;
    const isArchived = Boolean(idxMeta?.archived || String(digest?.status || '').toLowerCase() === 'archived' || digest?.archived === true);
    const localRaw = !scope.isRemote ? scope.rawSessionId : null;
    const liveSt = localRaw ? liveTaskState.get(localRaw) : null;
    const liveTool = localRaw ? liveToolActivity.get(localRaw) : null;
    let phase = normalizePhase(extractExplicitPhaseFromRecord(digest) || extractExplicitPhaseFromRecord(idxMeta), isArchived ? null : liveSt);
    let outcome = normalizeExplicitOutcome(digest?.outcome || (digest?.error ? 'failed' : '') || (!isArchived && liveSt?.stickyOutcome ? liveSt.stickyOutcome : ''));
    let runtimeState = ['running', 'waiting', 'queued', 'stopped', 'interrupted'].includes(phase) ? phase : 'idle';
    if (!isArchived && outcome === 'failed' && (phase === 'idle' || phase === 'done')) {
      phase = 'error';
    } else if (!isArchived && (outcome === 'interrupted' || outcome === 'cancelled') && phase === 'idle') {
      phase = 'interrupted';
      runtimeState = 'interrupted';
    }
    if (isArchived && ['running', 'idle', 'waiting', 'queued'].includes(phase)) {
      phase = outcome === 'failed' ? 'error' : ((outcome === 'interrupted' || outcome === 'cancelled') ? 'interrupted' : 'done');
      runtimeState = phase === 'error' ? 'stopped' : (phase === 'interrupted' ? 'interrupted' : 'idle');
      if (phase === 'done') outcome = 'succeeded';
    }

    const pendingQuestion = isArchived ? '' : extractPendingQuestion(digest, liveSt);
    const pendingInteractions = isArchived ? [] : resolvePendingInteractionsForSession(scope.scopedId, {
      role: digest?.title || '',
      title: digest?.title || '',
    });
    const finalPhase = (!isArchived && pendingInteractions.length > 0 && phase !== 'error' && phase !== 'stopped' && phase !== 'interrupted') ? 'waiting' : phase;
    if (finalPhase === 'waiting') runtimeState = 'waiting';

    const pseudoNode = {
      kind: 'worker',
      archived: isArchived,
      phase: finalPhase,
      runtimeState,
      outcome,
      reviewStatus: null,
      liveToolHuman: isArchived ? null : (liveTool?.inFlight ? liveTool.human : (act?.latestTool?.human || null)),
      latestOutputRaw: act?.latestAssistant || '',
      errorText: act?.latestError || (typeof digest?.error === 'string' ? digest.error : ''),
    };

    return {
      ok: true,
      payload: {
        sessionId: scope.scopedId,
        archived: isArchived,
        phase: finalPhase,
        runtimeState,
        outcome,
        reviewStatus: null,
        modelDisplay: formatModelDisplay(digest?.current_route?.model || digest?.currentRoute?.model || digest?.model || ''),
        shortStatus: buildNodeShortStatus(pseudoNode, locale),
        humanSummary: buildNodeHumanSummary(pseudoNode, locale),
        pendingQuestion,
        pendingInteractions,
        relatedDocPath: act?.docPaths?.[0] || null,
        docPaths: act?.docPaths || [],
        rawLogs: act?.rawLogs || [],
        sessionUrl: buildSessionUrl(scope.scopedId, scope.deviceId, digest?.sessionUrl, sessionIndexCache.map.get(scope.scopedId)?.sessionUrl),
        generatedAt: Date.now(),
      },
    };
  }

  function cleanFeedUserText(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/<cindy-(?:library-native-read|directory-grants-update|extra-writable-directories)>[\s\S]*?<\/cindy-(?:library-native-read|directory-grants-update|extra-writable-directories)>/gi, '')
      .replace(/^\s*\[(?:From Orca Lead|From Orca Worker[^\]]*|Auto-bridged[^\]]*)\]\s*/gim, '')
      .replace(/^\s*〔来自伙伴「[^」]+」〕\s*/gm, '')
      .replace(/\n---\n\(Bridge note:[\s\S]*$/i, '')
      .replace(/\n---\n\(Steer note:[\s\S]*$/i, '')
      .replace(/^\s*Full access is enabled\.[^\n]*\n(?:[^\n]*Never write the plugin library root\.\s*)?/gim, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  function cleanFeedAssistantText(raw) {
    if (typeof raw !== 'string') return '';
    return raw
      .replace(/```cindy-ui[\s\S]*?```/gi, '')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  // Only called on an explicit navigation action. Never infer "archived" from a failed jump.
  async function handleFlowOpenSession(args = {}) {
    const c = getCindy();
    const en = String(args.locale || '').toLowerCase().startsWith('en');
    const result = fields => ({ ok: true, payload: { ok: true, opened: false, ...fields } });
    const feed = (reason, zh, english) => result({ reason, fallback: 'feed', message: en ? english : zh });
    const normalize = (sid, device) => {
      const parsed = parseScopedSessionId(sid);
      const id = parsed.rawSessionId;
      const dev = (parsed.deviceId || device || '').trim();
      if (!SESSION_SEGMENT.test(id) || (dev && !SESSION_SEGMENT.test(dev))) return null;
      const deviceId = dev && dev !== 'local' && dev !== localDeviceId ? dev : '';
      return { id, deviceId, scoped: scopeSessionId(deviceId, id) };
    };
    // list_sessions and list_history_devices normally populate this on canvas/menu load.
    // An orphaned scoped link may precede both, so resolve the computer only on click.
    const requestedDevice = parseScopedSessionId(args.sessionId).deviceId || args.deviceId?.trim();
    if (!localDeviceId && requestedDevice && requestedDevice !== 'local' && c?.host?.call) {
      try {
        const devices = await hostCall('cindy_helper', 'list_history_devices', {});
        localDeviceId = devices.data?.devices?.find(d => d.local && d.deviceId !== 'local')?.deviceId || '';
      } catch { /* The native router also recognizes its own device ID. */ }
    }
    const target = normalize(args.sessionId, args.deviceId);
    if (!target) return { ok: false, message: en ? 'Invalid session.' : '会话地址无效。' };
    const idx = sessionIndexCache.map.get(target.scoped);
    const digest = digestCache.get(target.scoped)?.data;
    const worker = args.kind === 'worker' || isOrcaMember(idx) || isOrcaMember(digest);
    let dest = target;
    if (worker) {
      const parentId = idx?.parentSessionId || digest?.leadSessionId || childToParentMap.get(target.scoped) || args.leadSessionId;
      dest = normalize(parentId, target.deviceId);
      if (!dest || dest.scoped === target.scoped || dest.scoped === normalize(foregroundSession.sessionId)?.scoped) {
        return feed(dest ? 'orca_worker_same_lead' : 'orca_worker',
          dest ? '常驻协同成员挂在当前主会话下，已为你打开实时进展窗口' : '已为你打开协同成员的实时进展窗口',
          'This team member is available in the live progress window.');
      }
    }

    const openLink = () => result({
      reason: 'fallback_openlink', fallback: 'openLink', redirectedToLead: worker,
      sessionUrl: buildSessionUrl(dest.id, dest.deviceId, worker ? '' : args.sessionUrl),
    });
    const unavailable = () => feed('unavailable', '该会话暂不可直接切入主窗口，已为你打开完整对话记录',
      'This chat cannot open in the main window. Showing conversation history.');
    let status = '';
    if (!worker && !dest.deviceId && /^[a-z0-9-]{1,64}$/i.test(dest.id) && typeof c?.sessionStates === 'function') {
      try {
        const states = await c.sessionStates({ sessionIds: [dest.id] });
        if (states?.ok) status = states.sessions?.find(s => s.sessionId === dest.id)?.status || '';
      } catch { /* A state-query failure does not imply a navigation failure. */ }
    }
    if (typeof c?.observe?.openSession !== 'function') return openLink();
    let failure;
    try {
      const receipt = await c.observe.openSession({ sessionId: dest.id, ...(dest.deviceId ? { deviceId: dest.deviceId } : {}) });
      if (receipt?.opened === true) {
        return result({ opened: true, method: 'observe.openSession', redirectedToLead: worker,
          message: worker ? (en ? 'Opened the team’s main chat.' : '已切换至该协同成员所属主会话')
            : (en ? 'Opened conversation.' : '已切换至目标会话') });
      }
      failure = receipt;
    } catch (err) { failure = err; }
    const code = String(failure?.code || failure?.errorCode || failure?.message || failure || '');
    if (/\b(PERMISSION_DENIED|UNSUPPORTED_CAPABILITY)\b/.test(code)) return openLink();
    if (/\bREMOTE_UNAVAILABLE\b/.test(code)) {
      return feed('remote_unavailable', '目标电脑暂未在线，已为你打开已同步的对话记录',
        'The remote computer is offline. Showing synced history.');
    }
    if (!/\bTARGET_UNAVAILABLE\b/.test(code)) return unavailable();
    if (!worker && status === 'deleted') {
      return feed('deleted', '该会话已删除，正在查看可用的对话记录。', 'This chat was deleted. Checking available history.');
    }
    if (!worker && (status === 'archived' || (status !== 'active' && (idx?.archived || args.archived)))) {
      return feed('archived', '该子工单已归档，主窗口无法直接跳入，已为你打开完整对话记录',
        'This ticket is archived. Showing conversation history.');
    }
    return unavailable();
  }

  async function handleFlowNodeFeed(args = {}) {
    const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';
    if (!sessionId) return { ok: false, message: 'Missing sessionId' };
    const workingDir = typeof args.workingDir === 'string' ? args.workingDir : '';
    const locale = typeof args.locale === 'string' ? args.locale : 'zh-CN';
    const isEn = String(locale || '').toLowerCase().startsWith('en');
    const limit = Math.min(Math.max(Number(args.limit || 16), 5), 40);
    const knownFeedRevision = typeof args.knownFeedRevision === 'number' ? args.knownFeedRevision : -1;
    const force = Boolean(args.force);
    const scope = parseScopedSessionId(sessionId);
    const now = getNow();
    const currentRev = revisionFor(scope.scopedId);
    const cursor = typeof args.cursor === 'string' ? args.cursor : '';
    const variant = JSON.stringify([workingDir, locale, limit]);
    const cached = feedCacheBySession.get(scope.scopedId) || null;

    // Pure-memory event-driven short-circuit: ZERO host RPCs when no new event arrived!
    const isFreshEnough = Boolean(
      cached
      && cached.variant === variant && cached.feedRevision === currentRev
      && (
        !scope.isRemote
        || ((now - cached.fetchedAt) < FEED_IDLE_CACHE_TTL_MS)
      )
    );
    if (!cursor && !force && isFreshEnough) {
      if (knownFeedRevision >= 0 && knownFeedRevision === currentRev) {
        return {
          ok: true,
          payload: {
            changed: false,
            feedRevision: currentRev,
            sessionId: scope.scopedId,
          },
        };
      }
      return {
        ok: true,
        payload: {
          ...cached.payload,
          changed: true,
          feedRevision: currentRev,
        },
      };
    }

    // Only 1 lightweight get_chat_history call — NEVER force get_task_digest when cache/index exists!
    const [histRes] = await Promise.all([
      hostCall('cindy_helper', 'get_chat_history', {
        session_ids: [scope.scopedId],
        roles: ['user', 'assistant', 'tool_use', 'error'],
        order: 'desc',
        ...(cursor ? { cursor } : {}),
        limit,
        include_rewound: false,
        include_full_history: false,
      }).catch(() => ({ ok: false, data: null })),
      (companionsState.lastListAt === 0 && hasCompanionsApi() && !companionsState.denied)
        ? ensureCompanionsWatch().catch(() => {})
        : Promise.resolve(),
    ]);

    if (!histRes.ok || !Array.isArray(histRes.data?.messages)) {
      if (scope.isRemote && !cursor && cached?.variant === variant) {
        return { ok: true, payload: { ...cached.payload, offline: true } };
      }
      return {
        ok: false,
        message: isEn ? 'Unable to sync conversation right now. Please retry.' : '暂时未能同步该节点对话，请点击重试。',
      };
    }

    const idxMeta = sessionIndexCache.map.get(scope.scopedId) || null;
    const digest = digestCache.get(scope.scopedId)?.data || null;
    const isArchived = Boolean(idxMeta?.archived || String(digest?.status || '').toLowerCase() === 'archived' || digest?.archived === true);

    const localRaw = !scope.isRemote ? scope.rawSessionId : null;
    const liveSt = localRaw ? (liveTaskState.get(localRaw) || null) : null;
    const liveTool = localRaw ? (liveToolActivity.get(localRaw) || null) : null;

    let phase = normalizePhase(extractExplicitPhaseFromRecord(digest) || extractExplicitPhaseFromRecord(idxMeta), isArchived ? null : liveSt);
    let outcome = normalizeExplicitOutcome(digest?.outcome || (digest?.error ? 'failed' : '') || (!isArchived && liveSt?.stickyOutcome ? liveSt.stickyOutcome : ''));
    if (!isArchived && outcome === 'failed' && (phase === 'idle' || phase === 'done')) phase = 'error';
    if (!isArchived && liveTool?.inFlight && (phase === 'idle' || phase === 'done') && outcome !== 'failed') phase = 'running';
    if (isArchived && ['running', 'idle', 'waiting', 'queued'].includes(phase)) {
      phase = outcome === 'failed' ? 'error' : ((outcome === 'interrupted' || outcome === 'cancelled') ? 'interrupted' : 'done');
      if (phase === 'done') outcome = 'succeeded';
    }

    const liveCompName = resolveCompanionDisplayName(idxMeta, digest);
    const rawTitle = liveCompName || digest?.title || idxMeta?.title || '';
    const parsedT = parseWorkerTitle(rawTitle);
    const kind = (digest?.orcaRole === 'lead' || idxMeta?.orcaRole === 'lead')
      ? 'lead'
      : ((isOrcaMember(digest) || isOrcaMember(idxMeta)) ? 'worker' : 'ticket');
    const role = rawTitle ? clipChars(sanitizeHumanText(parsedT.role || rawTitle, 24) || parsedT.role || rawTitle, 20) : '';
    const modelDisplay = formatModelDisplay(
      digest?.current_route?.model || digest?.currentRoute?.model || digest?.model || idxMeta?.model || ''
    );
    const sessionUrl = buildSessionUrl(scope.scopedId, scope.deviceId, digest?.sessionUrl, idxMeta?.sessionUrl);

    const rawMsgs = Array.isArray(histRes.data?.messages)
      ? histRes.data.messages.slice().reverse()
      : [];

    const items = [];
    const docPaths = [];
    const docSeen = new Set();
    const pushDoc = (dp) => {
      if (dp && !docSeen.has(dp) && docPaths.length < 6) {
        docSeen.add(dp);
        docPaths.push(dp);
      }
    };

    let earliestTs = 0;
    let latestUserTs = 0;
    let userRoundCount = 0;
    const tree = sessionCaches.get(scope.scopedId)?.lastSnapshot;
    const ownLead = tree?.lead?.sessionId===scope.scopedId && !tree.upstreamSession ? tree.lead : null;
    const countInput = ownLead ? isRealHumanUserMessage : isDispatchTurn;

    for (let i = 0; i < rawMsgs.length; i++) {
      const m = rawMsgs[i];
      if (!m) continue;
      const tsMs = parseTimestampMs(m.createdAt);
      if (tsMs > 0 && (!earliestTs || tsMs < earliestTs)) earliestTs = tsMs;
      const mid = String(m.id || `m-${i}`);

      if (m.role === 'user') {
        if (countInput(m)) userRoundCount += 1;
        const rawTxt = typeof m.content === 'string'
          ? m.content
          : (typeof m.content?.content === 'string' ? m.content.content : (typeof m.content?.text === 'string' ? m.content.text : ''));
        const cleaned = visibleText(cleanFeedUserText(rawTxt));
        if (!cleaned) continue;
        if (tsMs > latestUserTs) latestUserTs = tsMs;
        const fullText = cleaned;
        const truncated = fullText.length > 260;
        const preview = truncated ? `${fullText.slice(0, 260).trim()}…` : fullText;
        items.push({ id: mid, kind: 'user', preview, fullText, truncated, tsMs });
      } else if (m.role === 'assistant') {
        const rawTxt = typeof m.content === 'string' ? m.content : (typeof m.content?.text === 'string' ? m.content.text : '');
        const cleaned = visibleText(cleanFeedAssistantText(rawTxt));
        if (!cleaned) continue;
        const msgDocs = extractDocPathsFromText(cleaned, workingDir);
        for (const dp of msgDocs) pushDoc(dp);
        items.push({ id: mid, kind: 'assistant', text: cleaned, docPaths: msgDocs.slice(0, 3), tsMs });
      } else if (m.role === 'tool_use') {
        const rawName = m.content?.mcpToolName || m.content?.toolName || m.content?.name || m.toolName || 'tool';
        const inp = toolInput(m.content);
        if (!inp.toolSummary) inp.toolSummary = m.toolSummary || m.agentMeta?.toolSummary;
        const human = humanizeToolAction(rawName, inp, locale);
        const pCand = inp.path || inp.Path || inp.file_path || inp.TargetFile || '';
        if (safeBase(pCand)) for (const dp of extractDocPathsFromText(String(pCand), workingDir)) pushDoc(dp);
        const step = { label: human.short, action:human.action || human.short, detail: human.detail, tsMs };
        const prev = items[items.length - 1];
        if (prev && prev.kind === 'tools') {
          prev.steps.push(step);
          prev.count = prev.steps.length;
          prev.latestShort = step.action;
          prev.latestDetail = step.detail;
          prev.tsMs = tsMs || prev.tsMs;
        } else {
          items.push({
            id: `tools-${mid}`,
            kind: 'tools',
            count: 1,
            latestShort: step.action,
            latestDetail: step.detail,
            steps: [step],
            tsMs,
          });
        }
      } else if (m.role === 'error') {
        const errStr = typeof m.content === 'string' ? m.content : (m.content?.message || '');
        const cleanErr = sanitizeHumanText(visibleText(errStr), 260) || (isEn ? 'Execution encountered an issue.' : '执行遇到异常，建议直达会话查看。');
        items.push({ id: mid, kind: 'error', text: cleanErr, tsMs });
      }
    }

    const startedAt = latestUserTs || earliestTs || parseTimestampMs(digest?.lastActivityAt || idxMeta?.lastActivityAt || '') || 0;
    const liveAction = !isArchived && phase === 'running'
      ? (liveTool?.inFlight ? liveTool.human.detail : (isEn ? 'Generating response…' : '正在生成回复…'))
      : '';
    // Catch equal-length edits and changes to older feed items, including remote history.
    let contentStamp = 0;
    for (const ch of JSON.stringify(items)) contentStamp = ((contentStamp * 31) + ch.charCodeAt(0)) | 0;
    const pendingQuestion = isArchived ? '' : visibleText(extractPendingQuestion(digest, liveSt));
    const runtime = liveSt?.state;
    const reason = visibleText([runtime?.error?.message,runtime?.error,runtime?.blockedReason,
      runtime?.blocked_reason,digest?.error?.message,digest?.error,digest?.blocked_reason,
      digest?.blockedReason].find(value=>typeof value==='string' && value.trim())).slice(0,240);
    const blocked = [digest?.phase,runtime?.phase,runtime?.activity?.phase,runtime?.status,digest?.receipt_status]
      .some(value=>String(value || '').toLowerCase()==='blocked');
    const activeAction = liveTool?.inFlight ? liveTool.human.action || liveTool.human.short : '';
    const pendingInteractions = isArchived ? [] : resolvePendingInteractionsForSession(scope.scopedId, { role, title: rawTitle })
      .map(item=>({...item,title:visibleText(item.title)}));
    const effectivePhase = blocked ? 'blocked' : (!isArchived && pendingInteractions.length > 0 && phase !== 'error' && phase !== 'stopped' && phase !== 'interrupted') ? 'waiting' : phase;
    const effectiveRuntimeState = ['running', 'waiting', 'queued', 'stopped', 'interrupted'].includes(effectivePhase) ? effectivePhase : 'idle';
    // The feed only loads the newest 16 mixed messages. Reuse an already
    // counted tree instead of reporting the visible tail as the whole session.
    const knownRounds = ownLead?.roundCount ?? roundsBySession.get(scope.scopedId);
    const feedRoundCount = Math.max(1, knownRounds || 0, userRoundCount);
    const feedRoundCountAtLeast = Boolean(
      (ownLead ? ownLead.roundCountAtLeast : roundsAtLeastBySession.get(scope.scopedId))
      || (knownRounds == null && histRes.data.hasMore === true)
    );
    const feedSignature = [
      role, modelDisplay?.name, feedRoundCount, feedRoundCountAtLeast ? '1' : '0', sessionUrl,
      effectivePhase, reason, blocked, activeAction,
      outcome || '',
      liveAction,
      items.length,
      contentStamp,
      docPaths.join('|'),
      pendingInteractions.map((x) => `${x.companionId}:${x.ref}`).join(','),
      pendingQuestion,
    ].join('::');

    const payload = {
      changed: true,
      feedRevision: currentRev,
      sessionId: scope.scopedId,
      nextCursor: histRes.data.hasMore !== false && typeof histRes.data.nextCursor === 'string' ? histRes.data.nextCursor : '',
      archived: isArchived,
      title: rawTitle || role,
      role, label: parsedT.label,
      kind: digest || idxMeta ? kind : '',
      phase: liveSt || liveTool?.inFlight || digest || idxMeta || pendingInteractions.length > 0 ? effectivePhase : '',
      runtimeState: effectiveRuntimeState,
      outcome,
      reviewStatus: null,
      roundCount: feedRoundCount,
      roundCountAtLeast: feedRoundCountAtLeast,
      modelDisplay,
      startedAt,
      liveAction, reason, blocked, activeAction,
      sessionUrl,
      docPaths,
      items,
      pendingQuestion,
      pendingInteractions,
      feedSignature,
      updatedAt: now,
    };

    if (!cursor && currentRev === revisionFor(scope.scopedId)) feedCacheBySession.set(scope.scopedId, { payload, variant, feedRevision: currentRev, fetchedAt: now });
    if (feedCacheBySession.size > 24) {
      const oldest = feedCacheBySession.keys().next().value;
      feedCacheBySession.delete(oldest);
    }

    return { ok: true, payload };
  }

  async function handleFlowSessions(args = {}) {
    const limit = Math.min(Math.max(Number(args.limit || 40), 5), 80);
    const currentSessionId = typeof args.sessionId === 'string' && args.sessionId.trim()
      ? args.sessionId.trim()
      : (typeof args.currentSessionId === 'string' ? args.currentSessionId.trim() : '');
    const currentScope = parseScopedSessionId(currentSessionId);

    let devices = [{ deviceId: 'local', deviceName: '本机', local: true, available: true }];
    const [dRes, sRes, , overview] = await Promise.all([
      hostCall('cindy_helper', 'list_history_devices', {}).catch(() => ({ ok: false, data: null })),
      hostCall('cindy_helper', 'list_sessions', {
        device: 'all',
        time_field: 'activity',
        order: 'desc',
        include_deleted: false,
        limit: Math.max(limit, SESSION_INDEX_PAGE_LIMIT),
      }).catch(() => ({ ok: false, data: null })),
      ensureCompanionsWatch().catch(() => {}),
      overviewHandler({action:'read',force:true}).catch(()=>null),
    ]);
    const localView=overview?.payload?.nodes ? overview.payload : null;

    if (dRes.ok && Array.isArray(dRes.data?.devices) && dRes.data.devices.length > 0) {
      const local = dRes.data.devices.find(d => d.local && d.deviceId && d.deviceId !== 'local');
      if (local) localDeviceId = local.deviceId;
      devices = dRes.data.devices.map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName || d.deviceId,
        local: Boolean(d.local),
        available: d.available !== false,
      }));
    }

    const probeIndex = new Map();
    const rootCandidates = [];
    const secondaryCandidates = [];
    const seen = new Set();

    if (sRes.ok && sRes.data) {
      const groups = Array.isArray(sRes.data.groups)
        ? sRes.data.groups.map((g) => (g && Array.isArray(g.sessions) ? { ...g, sessions: g.sessions.slice() } : g))
        : (Array.isArray(sRes.data.sessions) ? [{ ok: true, deviceId: 'local', deviceName: '本机', local: true, sessions: sRes.data.sessions.slice(), hasMore: sRes.data.hasMore, has_more: sRes.data.has_more, nextCursor: sRes.data.nextCursor, next_cursor: sRes.data.next_cursor }] : []);
      await mapLimited(groups.filter((g) => g && g.ok !== false && Array.isArray(g.sessions)), async (grp) => {
        const isLocal = Boolean(grp.local);
        // When localView is already built by overviewHandler (which exhausts all local pages),
        // only paginate local groups when localView is missing or for remote devices.
        if (isLocal && localView) return;
        const maxPages = isLocal ? MAX_SESSION_INDEX_PAGES : MAX_REMOTE_SWITCHER_PAGES;
        const seenCursors = new Set();
        let page = grp;
        let pages = 1;
        while (page) {
          const hasMore = Boolean(page.hasMore || page.has_more);
          const cursor = typeof (page.nextCursor || page.next_cursor) === 'string'
            ? String(page.nextCursor || page.next_cursor).trim()
            : '';
          if ((!hasMore && !cursor) || !cursor || seenCursors.has(cursor) || pages >= maxPages) break;
          seenCursors.add(cursor);
          pages += 1;
          const nextRes = await hostCall('cindy_helper', 'list_sessions', {
            device: isLocal ? 'local' : (grp.deviceId || 'local'),
            time_field: 'activity',
            order: 'desc',
            include_deleted: false,
            limit: Math.max(limit, SESSION_INDEX_PAGE_LIMIT),
            cursor,
          }).catch(() => ({ ok: false, data: null }));
          const nextPage = nextRes?.ok && nextRes.data
            ? (Array.isArray(nextRes.data.groups)
              ? nextRes.data.groups.find((g) => g && g.ok !== false && (isLocal ? (g.local || g.deviceId === 'local') : (!g.local && g.deviceId === grp.deviceId)))
              : (isLocal ? nextRes.data : null))
            : null;
          if (!nextPage || !Array.isArray(nextPage.sessions)) break;
          grp.sessions.push(...nextPage.sessions);
          page = nextPage;
        }
      }, MAX_ACTIVE_ENRICH_CONCURRENCY);
      for (const grp of groups) {
        if (!grp || grp.ok === false || !Array.isArray(grp.sessions)) continue;
        const isLocal = Boolean(grp.local);
        if (isLocal && grp.deviceId && grp.deviceId !== 'local') localDeviceId = grp.deviceId;
        const devName = grp.deviceName || (isLocal ? '本机' : grp.deviceId);
        const devIdForScope = isLocal ? null : (grp.deviceId || null);

        for (const s of grp.sessions) {
          if (!s || !s.id) continue;
          const scopedId = scopeSessionId(devIdForScope || parseScopedSessionId(s.id).deviceId, s.id);
          if (seen.has(scopedId)) continue;
          seen.add(scopedId);
          const liveCompName = resolveCompanionDisplayName(s);
          probeIndex.set(scopedId, {
            ...s,
            id: scopedId,
            deviceId: devIdForScope,
            rawTitle: s.title || '',
            title: liveCompName || s.title || '',
            companionName: liveCompName || s.companionName || s.botName || s.companion?.name || '',
          });

          const status = String(s.status || '').toLowerCase();
          const source = String(s.source || '').toLowerCase();
          const titleStr = String(liveCompName || s.title || '').trim();
          // Layer 1 hard exclusions: schedulers, plugin pages, Orca workers, archived sessions
          if (
            source === 'scheduler'
            || source === 'plugin-page'
            || status === 'archived' || status === 'deleted'
            || s.archived === true
            || /^\[Schedule\]/i.test(titleStr)
          ) {
            continue;
          }

          const parsed = parseScopedSessionId(s.id);
          const rawId = parsed.rawSessionId;
          const explicitParentRaw = s.parentSessionId || s.parent_session_id || s.leadSessionId || '';
          const explicitParent = explicitParentRaw
            ? scopeSessionId(parsed.deviceId || devIdForScope, explicitParentRaw)
            : '';
          if (explicitParent) {
            childToParentMap.set(scopedId, explicitParent);
            if (isLocal) linkWorkerToLead(rawId, explicitParent);
          }

          const isKnownChild = Boolean(
            explicitParent
            || (isLocal && workerToLeads.has(rawId))
            || childToParentMap.has(scopedId)
          );
          const isCanonicalCompanion = isCompanionRoot(s);
          const isOrcaLead = s.orcaRole === 'lead';
          const isWorker = isOrcaMember(s);
          const hasUserSend = Boolean(s.userSendAt || s.user_send_at);

          const rootCandidateObj = {
            id: scopedId,
            scopedId,
            rawId,
            title: liveCompName || s.title || s.id,
            isOrcaLead,
            isLocal,
            deviceId: grp.deviceId || 'local',
            deviceName: devName,
            workingDir: s.workingDir || '',
            lastActivityMs: parseTimestampMs(s.lastActivityAt || s.updatedAt || s.createdAt || ''),
            sessionUrl: buildSessionUrl(s.id, devIdForScope, s.sessionUrl),
          };

          // Probe upstream origin for ALL Orca members, ALL non-companion orcaRole==='lead' sessions (even when userSendAt
          // is non-empty after user chime-in!), and ALL unparented non-userSend secondary tickets.
          // Any unparented orcaRole==='lead' or user-initiated chat with no upstream origin promotes cleanly back to rootCandidates!
          if (isWorker || (!isCanonicalCompanion && (isKnownChild || isOrcaLead || !hasUserSend))) {
            secondaryCandidates.push({
              id: s.id,
              scopedId,
              rawId,
              deviceIdForScope: parsed.deviceId || devIdForScope,
              isLocal,
              explicitParent,
              isWorker,
              hasUserSend,
              confirmedIndependent: false,
              rootFallback: (!explicitParent && !isWorker && ((isOrcaLead && !isKnownChild) || hasUserSend))
                ? rootCandidateObj
                : null,
            });
            continue;
          }

          rootCandidates.push(rootCandidateObj);
        }
      }
    }

    // Reverse-resolve active tickets & potential nested Orca Leads with bounded concurrency. Failed probes can retry.
    const toProbe = [];
    for (const sec of secondaryCandidates) {
      const verifyUnparentedHuman = !sec.explicitParent && !sec.isWorker && sec.hasUserSend;
      if (verifyUnparentedHuman && openingBySession.has(sec.scopedId)) {
        const first = openingBySession.get(sec.scopedId);
        if (first) {
          const verifiedParent = detectUpstreamParent(
            [first], null, probeIndex.get(sec.scopedId), false,
            parseScopedSessionId(sec.scopedId), probeIndex
          );
          if (!verifiedParent) {
            childToParentMap.delete(sec.scopedId);
            if (sec.isLocal) workerToLeads.delete(sec.rawId);
            probedNoParentSet.set(sec.scopedId, true);
            sec.confirmedIndependent = true;
            continue;
          }
        }
      }
      const hasCached = Boolean(
        sec.explicitParent
        || (!verifyUnparentedHuman && (
          childToParentMap.has(sec.scopedId)
          || probedNoParentSet.has(sec.scopedId)
          || (sec.isLocal && workerToLeads.get(sec.rawId)?.size > 0)
        ))
        || (verifyUnparentedHuman && openingBySession.has(sec.scopedId))
      );
      if (!hasCached) {
        toProbe.push(sec);
      }
    }

    await mapLimited(toProbe, sec => probeChildParent(sec.scopedId, probeIndex));

    // Re-check human-initiated roots whose opening message was just fetched so stale handoff links cannot demote them
    for (const sec of secondaryCandidates) {
      if (sec.confirmedIndependent || sec.explicitParent || sec.isWorker || !sec.hasUserSend) continue;
      if (!openingBySession.has(sec.scopedId)) continue;
      const first = openingBySession.get(sec.scopedId);
      if (!first) continue;
      const verifiedParent = detectUpstreamParent(
        [first], null, probeIndex.get(sec.scopedId), false,
        parseScopedSessionId(sec.scopedId), probeIndex
      );
      if (!verifiedParent) {
        childToParentMap.delete(sec.scopedId);
        if (sec.isLocal) workerToLeads.delete(sec.rawId);
        probedNoParentSet.set(sec.scopedId, true);
        sec.confirmedIndependent = true;
      }
    }

    // Aggregate active secondary child count per Tier-1 parent root
    const activeChildrenByParent = new Map();
    const recordParentChild = (parentId, childId) => {
      if (!parentId || !childId) return;
      const pParsed = parseScopedSessionId(parentId);
      for (const key of [pParsed.scopedId]) {
        if (!key) continue;
        let set = activeChildrenByParent.get(key);
        if (!set) {
          set = new Set();
          activeChildrenByParent.set(key, set);
        }
        set.add(childId);
      }
    };

    for (const sec of secondaryCandidates) {
      if (sec.confirmedIndependent) {
        if (sec.rootFallback) rootCandidates.push(sec.rootFallback);
        continue;
      }
      let parentId = sec.explicitParent
        || childToParentMap.get(sec.scopedId)
        || '';
      if (!parentId) {
        const leads = sec.isLocal && workerToLeads.get(sec.rawId);
        if (leads && leads.size > 0) parentId = [...leads][0];
      }
      if (parentId) {
        recordParentChild(parentId, sec.scopedId);
      } else if (sec.rootFallback) {
        rootCandidates.push(sec.rootFallback);
      }
    }

    // Resolve effective current Tier-1 root (if currently viewing a secondary ticket, highlight its Tier-1 root!)
    let effectiveCurrentRootId = '';
    if (currentScope.scopedId) {
      const mappedParent = childToParentMap.get(currentScope.scopedId)
        || (!currentScope.isRemote && workerToLeads.get(currentScope.rawSessionId)?.size > 0 ? [...workerToLeads.get(currentScope.rawSessionId)][0] : '');
      if (mappedParent && !rootCandidates.some(r => r.scopedId === currentScope.scopedId)) {
        const visited = new Set([currentScope.scopedId]);
        let candidate = mappedParent;
        while (candidate && !visited.has(candidate)) {
          if (rootCandidates.some(r => r.scopedId === candidate)) {
            effectiveCurrentRootId = candidate;
            break;
          }
          visited.add(candidate);
          candidate = childToParentMap.get(candidate);
        }
      } else if (rootCandidates.some((r) => r.scopedId === currentScope.scopedId)) {
        effectiveCurrentRootId = currentScope.scopedId;
      }
    }


    // Local rows come from the global inbox projection. Resolve remote and legacy runtimes separately.
    const sessions=localView ? menuRoots(localView,currentScope.scopedId) : [];
    const excludedIds=menuExclusions.get(localView);
    const canKeepCurrent=row=>row && !scheduled(row) && !excluded(row) && !excludedIds?.has(row.id) &&
      !isCompanionRoot(row) && !ownerId(row) && !isOrcaMember(row) && !row.parentSessionId;
    const selected=sessions.find(r=>r.selected);
    if (selected) effectiveCurrentRootId=selected.id;
    const known=new Set(sessions.map(r=>r.id));
    const fallback=rootCandidates.filter(r=>!localView || !r.isLocal);
    const runtime=new Map();
    const probes=new Set();
    function descendants(root) {
      const ids=new Set([root]);
      for (const id of ids) for (const child of activeChildrenByParent.get(id)||[]) ids.add(child);
      return ids;
    }
    for (const r of fallback) for (const id of descendants(r.id)) probes.add(id);
    await mapLimited([...probes],async id=>{
      const meta=probeIndex.get(id);
      if (!meta || excluded(meta) || scheduled(meta)) return;
      let row=meta;
      if (!row.phase && !row.queuedCount) {
        const result=await hostCall('cindy_helper','get_task_digest',{session_id:id}).catch(()=>null);
        if (!result?.ok || result.data?.ok===false || excluded(result.data)) return;
        row={...meta,...result.data};
      }
      const phase=mapPhaseString(row.phase);
      if (['running','queued','waiting'].includes(phase) || row.phase==='waiting_interaction' ||
          row.queuedCount>0 || row.queued_count>0 || row.pending_question) runtime.set(id,'active');
      else if (phase==='error' || phase==='needs_fix') runtime.set(id,'error');
      else if (listed(row) && !ownerId(meta) && !isCompanionRoot(meta) && !isOrcaMember(meta) && !meta.parentSessionId) runtime.set(id,'pending');
    });
    for (const r of rootCandidates) {
      if (known.has(r.id)) continue;
      const current=r.id===effectiveCurrentRootId && canKeepCurrent(probeIndex.get(r.id));
      if (scheduled(probeIndex.get(r.id))) continue;
      if (localView && r.isLocal && !current) continue;
      const ids=[...descendants(r.id)];
      const activeChildCount=ids.filter(id=>id!==r.id && runtime.get(id)==='active').length;
      const pendingCount=ids.filter(id=>runtime.get(id)==='error' || (id===r.id && runtime.get(id)==='pending')).length;
      if (!current && !activeChildCount && !pendingCount && !runtime.has(r.id)) continue;
      sessions.push({...r,activeChildCount,pendingCount,hasCollab:activeChildCount>0,
        phase:runtime.get(r.id)==='active'?'running':'idle',isPartner:isCompanionRoot(probeIndex.get(r.id))});
    }
    if (currentScope.scopedId && !effectiveCurrentRootId && !known.has(currentScope.scopedId)) {
      const row=probeIndex.get(currentScope.scopedId);
      if (canKeepCurrent(row) && !['deleted','archived'].includes(row.status)) {
        effectiveCurrentRootId=currentScope.scopedId;
        sessions.push({id:row.id,title:row.title || row.id,isLocal:!currentScope.isRemote,
          isPartner:isCompanionRoot(row),workingDir:row.workingDir,activeChildCount:0});
      }
    }
    sessions.sort((a,b)=>Number(!!b.isPartner)-Number(!!a.isPartner));

    return {
      ok: true,
      payload: {
        devices,
        sessions,
        activeRootSessionId: effectiveCurrentRootId,
        generatedAt: getNow(),
      },
    };
  }

  async function readKv(strict = false) {
    const f = getFetch();
    if (!f) return {};
    try {
      const res = await f('/kv');
      if (!res?.ok) throw new Error('KV read failed');
      const parsed = await res.json();
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid KV response');
      return parsed;
    } catch (err) {
      if (strict) throw err;
      return {};
    }
  }

  async function patchKv(updater) {
    const f = getFetch();
    if (!f) return false;
    kvWriteChain = kvWriteChain.then(async () => {
      const kv = await readKv(true);
      const nextPatch = typeof updater === 'function' ? updater(kv) : updater;
      const merged = { ...kv, ...nextPatch };
      const res = await f('/kv', { method: 'PUT', body: JSON.stringify(merged) });
      return Boolean(res?.ok);
    }).catch(() => false);
    return kvWriteChain;
  }

  async function handleFlowTeamOptions(args = {}) {
    const kv = await readKv();
    const savedPresets = Array.isArray(kv[FLOW_PRESETS_KV_KEY])
      ? kv[FLOW_PRESETS_KV_KEY].map((p, i) => normalizeTeamPreset(p, i)).filter(Boolean)
      : [];
    const presets = savedPresets.length > 0 ? savedPresets : DEFAULT_FLOW_PRESETS;
    const personalRoles = Array.isArray(kv[FLOW_ROLES_KV_KEY])
      ? kv[FLOW_ROLES_KV_KEY].map((r, i) => normalizeTeamRole(r, i)).filter(Boolean)
      : [];

    const c = getCindy();
    const canPickModel = typeof c?.pickModel === 'function';
    const canLaunchExisting = typeof c?.targets?.send === 'function' && typeof c?.targets?.resolve === 'function';
    const canLaunchNew = typeof c?.tasks?.create === 'function' && typeof c?.tasks?.send === 'function';
    return {
      ok: true,
      payload: {
        presets,
        personalRoles,
        canPickModel,
        canLaunchExisting,
        canLaunchNew,
        sessionId: typeof args.sessionId === 'string' ? args.sessionId : '',
      },
    };
  }

  async function handleFlowSavePresets(args = {}) {
    if (args.saveRole || args.removeRoleId) {
      const role = args.saveRole ? normalizeTeamRole(args.saveRole, 0) : null;
      if (args.saveRole && !role) return { ok: false, message: '角色名称不能为空' };
      let nextRoles = [];
      const ok = await patchKv((kv) => {
        const cur = Array.isArray(kv[FLOW_ROLES_KV_KEY])
          ? kv[FLOW_ROLES_KV_KEY].map((r, i) => normalizeTeamRole(r, i)).filter(Boolean)
          : [];
        nextRoles = cur.filter((r) => r.id !== (role ? role.id : args.removeRoleId));
        if (role) nextRoles.unshift(role);
        nextRoles = nextRoles.slice(0, 40);
        return { [FLOW_ROLES_KV_KEY]: nextRoles };
      });
      return ok ? { ok: true, payload: { personalRoles: nextRoles } } : { ok: false, message: '保存角色库失败' };
    }
    if (args.resetDefault) {
      const ok = await patchKv({ [FLOW_PRESETS_KV_KEY]: DEFAULT_FLOW_PRESETS });
      if (!ok) return { ok: false, message: '保存模板失败' };
      return { ok: true, payload: { presets: DEFAULT_FLOW_PRESETS } };
    }
    const presets = Array.isArray(args.presets)
      ? args.presets.map((p, i) => normalizeTeamPreset(p, i)).filter(Boolean).slice(0, 16)
      : [];
    if (presets.length === 0) return { ok: false, message: '至少需要一个有效模板' };
    const ok = await patchKv({ [FLOW_PRESETS_KV_KEY]: presets });
    return ok ? { ok: true, payload: { presets } } : { ok: false, message: '保存模板失败' };
  }

  async function handleFlowLaunchTeam(args = {}) {
    const c = getCindy();
    const roles = (Array.isArray(args.roles) ? args.roles : [])
      .map((r, i) => normalizeTeamRole(r, i))
      .filter((r) => r && r.enabled !== false)
      .slice(0, 12);
    if (roles.length === 0) return { ok: false, message: '请至少指定 1 位协同角色' };

    const presetName = typeof args.presetName === 'string' && args.presetName.trim() ? args.presetName.trim().slice(0, 60) : '协同成员';
    const taskPrompt = typeof args.taskPrompt === 'string' ? args.taskPrompt.trim().slice(0, 8000) : '';
    const sourceSessionId = typeof args.sourceSessionId === 'string' ? args.sourceSessionId.trim() : '';
    const requestKey = (typeof args.requestKey === 'string' && args.requestKey.trim())
      ? args.requestKey.trim().slice(0, 100)
      : `studio-flow-${Date.now()}`;

    const roleLines = roles.map((r, i) => {
      const modelNote = r.modelRoute?.model ? `（模型偏好：${r.modelRoute.model}）` : (r.modelHint ? `（模型偏好：${r.modelHint}）` : '');
      return `${i + 1}. **${r.role}**${modelNote}：${r.prompt || '按主控指派目标推进并回报结论'}`;
    });
    const text = [
      taskPrompt || `请在当前任务按「${presetName}」添加 ${roles.length} 位协同成员并立即推进。`,
      '',
      '成员清单（请先用 list_workers 核对已有团队，若未开启团队先 start_team，再仅创建缺失角色）：',
      ...roleLines,
      '',
      '打回返修时请在派单开头标注 `[flow <模块名> return <轮次>]`，便于工作流画布自动绘制返修回环。',
    ].join('\n');

    // Prefer targeting existing local session when available
    if (sourceSessionId && typeof c?.targets?.send === 'function' && typeof c?.targets?.resolve === 'function') {
      const scope = parseScopedSessionId(sourceSessionId);
      if (!scope.isRemote && scope.rawSessionId) {
        const resolved = await c.targets.resolve({ session: scope.rawSessionId }).catch(() => null);
        if (resolved && resolved.kind === 'task' && resolved.id === scope.rawSessionId) {
          const sent = await c.targets.send({
            target: { kind: 'task', id: resolved.id },
            requestKey: `${requestKey}:send`,
            text,
            delivery: 'queue',
          });
          if (!sent?.taskId || sent.accepted !== true) {
            return { ok: false, message: sent?.message || '未能向当前会话提交协同请求' };
          }
          bumpRelatedLeads(scope.rawSessionId, true);
          return {
            ok: true,
            payload: {
              taskId: sent.taskId,
              sessionUrl: buildSessionUrl(sent.taskId),
              roleCount: roles.length,
              targetMode: 'existing',
            },
          };
        }
      }
    }

    // Fallback: create a new task if host supports tasks.create
    if (typeof c?.tasks?.create === 'function' && typeof c?.tasks?.send === 'function') {
      const created = await c.tasks.create({
        requestKey: `${requestKey}:create`,
        title: clipChars(taskPrompt || `协同 · ${presetName}`, 64),
      });
      if (!created?.taskId) return { ok: false, message: created?.message || '新建协同任务失败' };
      if (typeof c.tasks.startTeam === 'function') {
        try { await c.tasks.startTeam({ taskId: created.taskId }); } catch {}
      }
      await c.tasks.send({
        taskId: created.taskId,
        requestKey: `${requestKey}:send`,
        text,
      });
      return {
        ok: true,
        payload: {
          taskId: created.taskId,
          sessionUrl: buildSessionUrl(created.taskId),
          roleCount: roles.length,
          targetMode: 'new',
        },
      };
    }

    return { ok: false, message: '当前 Cindy 宿主不支持直接投递协同配置' };
  }

  async function handleFlowPickModel(args = {}) {
    const c = getCindy();
    if (typeof c?.pickModel !== 'function') {
      return { ok: false, message: '当前 Cindy 版本暂不支持原生模型选择器' };
    }
    const res = await c.pickModel({
      ...(args.initial ? { initial: args.initial } : {}),
      allowRemote: Boolean(args.allowRemote),
    });
    return {
      ok: true,
      payload: {
        ok: Boolean(res?.ok),
        cleared: Boolean(res?.cleared),
        route: res?.route || null,
      },
    };
  }

  async function handleFlowInteractionDetail(args = {}) {
    const isEn = String(args.locale || '').toLowerCase().startsWith('en');
    const companionId = typeof args.companionId === 'string' ? args.companionId.trim() : '';
    const interactionRef = typeof args.interactionRef === 'string' ? args.interactionRef.trim() : '';
    if (!companionId || !interactionRef) {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'INVALID_PARAMS',
          message: isEn ? 'Missing interaction identifier.' : '缺少待处理请求标识。',
        },
      };
    }
    const c = getCindy();
    if (!c?.companions || typeof c.companions.interaction !== 'function') {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'UNSUPPORTED_CAPABILITY',
          message: isEn ? 'This Cindy version does not support in-panel companion approvals yet.' : '当前 Cindy 版本暂不支持在侧栏读取伙伴请求详情。',
        },
      };
    }
    if (companionsState.denied) {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          message: isEn ? 'Companion permission was denied. Enable it in plugin details.' : '未授予伙伴查看权限，可在插件详情页重新确认授权。',
        },
      };
    }
    try {
      const res = await c.companions.interaction({ companionId, interactionRef });
      const raw = res?.interaction || null;
      if (!raw || typeof raw !== 'object') {
        pruneCompanionInteraction(companionId, interactionRef);
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'TARGET_UNAVAILABLE',
            cleared: true,
            message: isEn ? 'This request is no longer waiting.' : '该请求已被处理或不再等待。',
          },
        };
      }
      const kind = ['question', 'permission', 'plan', 'other'].includes(raw.kind) ? raw.kind : 'other';
      const sanitized = {
        companionId,
        interactionRef,
        kind,
        title: typeof raw.title === 'string' ? raw.title : null,
      };
      if (kind === 'question') {
        sanitized.questions = Array.isArray(raw.questions)
          ? raw.questions.map((q) => ({
            question: typeof q?.question === 'string' ? q.question : '',
            header: typeof q?.header === 'string' ? q.header : '',
            multiSelect: Boolean(q?.multiSelect),
            options: Array.isArray(q?.options)
              ? q.options
                .filter((o) => o && typeof o.label === 'string' && o.label.trim())
                .map((o) => ({
                  label: o.label,
                  description: typeof o.description === 'string' ? o.description : '',
                }))
              : [],
          }))
          : [];
      } else if (kind === 'permission') {
        sanitized.action = typeof raw.action === 'string' ? raw.action : 'tool';
        sanitized.tool = typeof raw.tool === 'string' ? raw.tool : '';
        sanitized.subject = typeof raw.subject === 'string' ? raw.subject : '';
        sanitized.preview = typeof raw.preview === 'string' ? raw.preview.slice(0, 4000) : '';
        sanitized.allowHere = raw.allowHere === true;
      } else if (kind === 'plan') {
        sanitized.plan = typeof raw.plan === 'string' ? raw.plan.slice(0, 20000) : '';
        sanitized.truncated = Boolean(raw.truncated);
        sanitized.allowHere = raw.allowHere === true;
      }
      return { ok: true, payload: { ok: true, interaction: sanitized } };
    } catch (err) {
      const code = parseCompanionErrorCode(err);
      if (code === 'PERMISSION_DENIED') {
        companionsState.denied = true;
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            message: isEn ? 'Companion permission was denied. Enable it in plugin details.' : '未授予伙伴查看权限，可在插件详情页重新确认授权。',
          },
        };
      }
      if (code === 'TARGET_UNAVAILABLE') {
        pruneCompanionInteraction(companionId, interactionRef);
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'TARGET_UNAVAILABLE',
            cleared: true,
            message: isEn ? 'This request was already handled or is no longer waiting.' : '该请求已被处理或不再等待。',
          },
        };
      }
      if (code === 'HOST_NOT_READY') {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'HOST_NOT_READY',
            message: isEn ? 'Cindy is still starting up. Please try again shortly.' : 'Cindy 服务暂未就绪，请稍后再试。',
          },
        };
      }
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: code || 'INVALID_PARAMS',
          message: isEn ? 'Unable to load request details.' : '暂时未能读取该待处理请求的详情。',
        },
      };
    }
  }

  async function handleFlowInteractionAnswer(args = {}) {
    const isEn = String(args.locale || '').toLowerCase().startsWith('en');
    const companionId = typeof args.companionId === 'string' ? args.companionId.trim() : '';
    const interactionRef = typeof args.interactionRef === 'string' ? args.interactionRef.trim() : '';
    const openInCindy = Boolean(args.openInCindy);
    const answer = args.answer && typeof args.answer === 'object' ? args.answer : null;

    if (!companionId || !interactionRef) {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'INVALID_PARAMS',
          message: isEn ? 'Missing interaction identifier.' : '缺少待处理请求标识。',
        },
      };
    }
    const c = getCindy();
    if (!c?.companions) {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'UNSUPPORTED_CAPABILITY',
          message: isEn ? 'This Cindy version does not support companion approvals.' : '当前 Cindy 版本暂不支持伙伴原位审批。',
        },
      };
    }
    if (companionsState.denied) {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'PERMISSION_DENIED',
          message: isEn ? 'Companion permission was denied. Enable it in plugin details.' : '未授予伙伴查看或作答权限，可在插件详情页重新授权。',
        },
      };
    }

    if (openInCindy || answer?.kind === 'other') {
      if (typeof c.companions.open !== 'function') {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'UNSUPPORTED_CAPABILITY',
            message: isEn ? 'Unable to open companion task in Cindy.' : '当前版本无法直接拉起伙伴任务窗口。',
          },
        };
      }
      try {
        const openRes = await c.companions.open({ companionId, interactionRef });
        return {
          ok: true,
          payload: {
            ok: true,
            opened: openRes?.opened !== false,
            method: 'companions.open',
            message: isEn ? 'Opened in Cindy.' : '已在 Cindy 主窗口打开该请求。',
          },
        };
      } catch (err) {
        const code = parseCompanionErrorCode(err);
        if (code === 'PERMISSION_DENIED') companionsState.denied = true;
        if (code === 'TARGET_UNAVAILABLE') pruneCompanionInteraction(companionId, interactionRef);
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: code || 'TARGET_UNAVAILABLE',
            cleared: code === 'TARGET_UNAVAILABLE',
            message: code === 'TARGET_UNAVAILABLE'
              ? (isEn ? 'This request was already handled.' : '该请求已被处理或不再等待。')
              : (isEn ? 'Unable to open in Cindy right now.' : '暂时无法在主窗口打开该请求。'),
          },
        };
      }
    }

    if (typeof c.companions.answer !== 'function') {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'UNSUPPORTED_CAPABILITY',
          message: isEn ? 'In-panel answers are not supported on this Cindy version.' : '当前 Cindy 版本暂不支持在侧栏提交回答。',
        },
      };
    }

    // Validate answer payload per §4.11.9
    let cleanAnswer = null;
    if (answer?.kind === 'question' && Array.isArray(answer.answers) && answer.answers.length > 0) {
      const normalizedAnswers = answer.answers.map((item) => {
        const choices = Array.isArray(item?.choices)
          ? item.choices.filter((x) => typeof x === 'string' && x.trim()).map((x) => x.trim())
          : [];
        const text = typeof item?.text === 'string' ? item.text.trim() : '';
        return text ? { choices, text } : { choices };
      });
      if (normalizedAnswers.some((a) => a.choices.length === 0 && !a.text)) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'INVALID_PARAMS',
            message: isEn ? 'Please answer every question before submitting.' : '请先完成每一道题的选择或填写再提交。',
          },
        };
      }
      cleanAnswer = { kind: 'question', answers: normalizedAnswers };
    } else if (answer?.kind === 'permission' && (answer.decision === 'allow' || answer.decision === 'deny')) {
      cleanAnswer = { kind: 'permission', decision: answer.decision };
    } else if (answer?.kind === 'plan' && (answer.decision === 'allow' || answer.decision === 'deny')) {
      const fb = typeof answer.feedback === 'string' ? answer.feedback.trim() : '';
      cleanAnswer = answer.decision === 'deny' && fb
        ? { kind: 'plan', decision: 'deny', feedback: fb }
        : { kind: 'plan', decision: answer.decision };
    } else {
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: 'INVALID_PARAMS',
          message: isEn ? 'Invalid answer payload.' : '提交的审批或回答参数无效。',
        },
      };
    }

    try {
      const res = await c.companions.answer({ companionId, interactionRef, answer: cleanAnswer });
      if (res?.answered === true) {
        pruneCompanionInteraction(companionId, interactionRef);
        void refreshCompanions(true);
        return {
          ok: true,
          payload: {
            ok: true,
            answered: true,
            message: isEn ? 'Submitted.' : (cleanAnswer.decision === 'deny' ? '已拒绝并同步给伙伴' : '已提交处理结果'),
          },
        };
      }
      return {
        ok: true,
        payload: {
          ok: true,
          answered: false,
          cancelled: true,
          message: isEn ? 'Cancelled.' : '已取消确认',
        },
      };
    } catch (err) {
      const code = parseCompanionErrorCode(err);
      if (code === 'ALLOW_IN_CINDY') {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'ALLOW_IN_CINDY',
            allowInCindy: true,
            message: isEn ? 'This request must be allowed in Cindy.' : '该请求内容较长或涉及写文件，请改用「去 Cindy 里允许」。',
          },
        };
      }
      if (code === 'TASK_BUSY') {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'TASK_BUSY',
            message: isEn ? 'Another confirmation dialog is open. Finish it first.' : '当前已有另一条确认框正在等待处理，请先完成后再试。',
          },
        };
      }
      if (code === 'TARGET_UNAVAILABLE') {
        pruneCompanionInteraction(companionId, interactionRef);
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'TARGET_UNAVAILABLE',
            cleared: true,
            message: isEn ? 'This request was already handled or is no longer waiting.' : '该请求已被处理或不再等待。',
          },
        };
      }
      if (code === 'PERMISSION_DENIED') {
        companionsState.denied = true;
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'PERMISSION_DENIED',
            message: isEn ? 'Companion permission was denied. Re-enable it in plugin details.' : '未获得伙伴查看或作答权限，可在插件详情页重新授权。',
          },
        };
      }
      if (code === 'HOST_NOT_READY') {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: 'HOST_NOT_READY',
            message: isEn ? 'Cindy host is not ready yet. Please try again shortly.' : 'Cindy 服务暂未就绪，请稍后再试。',
          },
        };
      }
      return {
        ok: true,
        payload: {
          ok: false,
          errorCode: code || 'INVALID_PARAMS',
          message: isEn ? 'Submission failed. Please check your answer and retry.' : '提交失败，请检查内容后重试。',
        },
      };
    }
  }

  // Global cards do not share the current tree's worker instances. Count only
  // visible sessions, reuse results until the host's user/message stamp changes,
  // and never load a companion's older history beyond the first page.
  const overviewRoundCache = new BoundedMap(256);
  async function overviewRounds(node, meta, force) {
    const sid = node.sessionId;
    // Card layout can change with the latest sender. Counting identity cannot.
    const human = !node.ticketOrigin && !meta.parentSessionId && !isOrcaMember(meta);
    const stamp = JSON.stringify([human,meta.latestInputId ||
      [meta.userSendAt,meta.messageCount,meta.lastActivityAt,revisionFor(sid)]]);
    const old = overviewRoundCache.get(sid);
    if (!force && old?.stamp === stamp && !old.result.roundCountAtLeast) return old.result;
    const seen = new Set(), cursors = new Set();
    let cursor, truncated = false;
    const matches = human ? isRealHumanUserMessage : isDispatchTurn;
    try {
      do {
        const r = await hostCall('cindy_helper','get_chat_history',{
          session_ids:[sid], roles:['user'], order:'desc', limit:120,
          include_rewound:false, include_full_history:false, ...(cursor ? {cursor} : {}),
        });
        if (!r.ok || !Array.isArray(r.data?.messages)) throw Error('Incomplete history');
        for (const m of r.data.messages) {
          if (matches(m)) seen.add(m.id || m.clientId || m);
        }
        cursor = r.data.nextCursor || r.data.next_cursor;
        if (r.data.hasMore === false || (!r.data.hasMore && !cursor)) break;
        if (isCompanionRoot(meta) || !cursor || cursors.has(cursor) || cursors.size+1>=MAX_TURN_COUNT_PAGES) {
          truncated = true;
          break;
        }
        cursors.add(cursor);
      } while (cursor);
    } catch { truncated = true; }
    const prior = human ? sessionCaches.get(sid)?.maxObservedLeadRounds : roundsBySession.get(sid);
    const result = { roundCount:Math.max(1,seen.size,prior || 0), roundCountAtLeast:truncated };
    overviewRoundCache.set(sid,{stamp,result});
    return result;
  }

  const canvasState=createCanvasState(readKv,patchKv);
  async function handleFlowOverview(args) {
    if (args?.action==='canvas') {
      const result=await canvasState({id:args.id,canvas:args.canvas});
      if (!args.canvas && Array.isArray(args.visible) && result?.payload) {
        const rows=await overviewHandler({action:'activity',ids:args.visible});
        return {...result,payload:{...result.payload,activity:rows.payload}};
      }
      return result;
    }
    const result=await overviewHandler(args);
    const completed=result.payload?.done || (result.payload?.mode ? [args.target] : []);
    if (completed?.length) await canvasState({completed}).catch(()=>{});
    return result;
  }
  // Ownership alone does not duplicate approval cards, but every owner of
  // a checked descendant must be known and have no outstanding decisions.
  function ownerBlocked(t) {
    const ids=extractCompanionIdsFromMeta({companion:t.companion,companionId:t.companionId,botId:t.botId},
      {botId:t.ownerBotId},{botId:t.owner_bot_id});
    return !!(t.companion && !ids.length) || ids.some(id=>!companionsState.verified || companionsState.denied ||
      !companionsState.map.has(id) || companionsState.map.get(id).interactions.length);
  }
  const menuExclusions=new WeakMap();
  const overviewHandler = createOverview({
    activity,
    rememberMenu:(view,ids)=>menuExclusions.set(view,ids),
    humanOpening:async id=>isRealHumanUserMessage(await openingMessage(id)),
    ownerBlocked,
    overviewRounds, completionConflict,
    reconcile: (nodes,at)=>canvasState({reconcile:{ids:new Set(nodes.map(n=>n.id)),at}}).catch(()=>{}),
    inboxProtected(t) {
      if (isOrcaMember(t) || isCompanionRoot(t) || t.isCanonicalCompanion ||
          t.kind==='companion' || (t.companion && t.companion.role!=='clone') ||
          (t.source && !allowedTaskSource(t.source)) || t.remote || t.deviceId || t.orcaRemoteLead) return true;
      return ownerBlocked(t);
    },
    orphanProtected(t) {
      return deps.isVisible?.(t.id) || isCompanionRoot(t) || !hasCompanionsApi() ||
        companionsState.denied || !companionsState.verified || ownerBlocked(t);
    },
    partnerName(t) {
      if (isOrcaMember(t) || t.companion?.role==='clone') return '';
      if (!isCompanionRoot(t) && !(t.kind==='companion' && !t.parentSessionId)) return '';
      return resolveCompanionDisplayName({...t,taskKind:'companion'}) || t.title || t.id;
    },
    async firstDispatch(id, force=false) {
      const first = await openingMessage(id,force);
      if (first?.agentMeta?.origin?.kind==='orca') return dispatchSource(first);
      if (!force && !excludedTurn(first)) {
        const parent=reviewEnvelope(first.agentMeta)?.request?.sessionId;
        if (parent) return parent;
      }
      if (!isDispatchTurn(first) || !['session','ticket'].includes(first.agentMeta?.origin?.kind)) return '';
      return dispatchSource(first);
    },
    read: (tool,args) => hostCall('cindy_helper',tool,args),
    write: (tool,args) => getCindy().host.call('cindy_helper',tool,args),
    phase: mapPhaseString, limited: mapLimited, now: getNow,
    foreground: () => foregroundSession.sessionId,
    epochGuard: {
      capture() {
        return {
          dropped: droppedGeneration,
          companionChange: companionChangeGeneration,
          verifiedCompanionChange: companionChangeGeneration,
          eventSeq: sessionEventSeq,
          visibleSeq: deps.visibleSeq?.() ?? 0,
          visibleFallback: deps.visibleRevisionFor ? null : (deps.visibleRevision?.() ?? null),
        };
      },
      hasScopeChanged(epoch, ids, allowCurrentId = '') {
        if (!epoch) return true;
        if (droppedGeneration !== epoch.dropped) return true;
        if (evictedSessionEventSeq > epoch.eventSeq) return true;
        if (evictedForegroundTouchSeq > epoch.eventSeq) return true;
        if (deps.visibleRevisionFor && (deps.visibleEvictedSeq?.() || 0) > epoch.visibleSeq) return true;
        let hasProtectedId = false;
        for (const id of ids) {
          if (!id) continue;
          if ((sessionEventSeqById.get(id) || 0) > epoch.eventSeq) return true;
          if (id !== allowCurrentId) {
            hasProtectedId = true;
            if ((foregroundTouchSeqById.get(id) || 0) > epoch.eventSeq) return true;
            if (deps.visibleRevisionFor && (deps.visibleRevisionFor(id) || 0) > epoch.visibleSeq) return true;
          }
        }
        if (hasProtectedId && !deps.visibleRevisionFor && deps.visibleRevision &&
            deps.visibleRevision() !== epoch.visibleFallback) return true;
        return false;
      },
      hasCompanionChanged(epoch) {
        return !epoch || companionChangeGeneration !== epoch.verifiedCompanionChange;
      },
      companionsUnverified() {
        return hasCompanionsApi() && !companionsState.denied && !companionsState.verified;
      },
      markCompanionsVerified(epoch) {
        if (epoch) epoch.verifiedCompanionChange = companionChangeGeneration;
      },
    },
    protectedRoot: (t, opts) => (!opts?.allowCurrent && deps.isVisible?.(t.id)) || isOrcaMember(t) || isCompanionRoot(t) || !!t.companion || !!t.ownerBotId,
    refresh: strict => refreshCompanions(strict),
    pending(t) {
      // A creator bot may own many unrelated tasks. Only use explicit membership.
      const comp = findCompanionMatch(extractCompanionIdsFromMeta({
        companion:t.companion, companionId:t.companionId, botId:t.botId
      }));
      return comp ? formatPendingInteractionsForCompanion(comp) : [];
    },
  });
  return {
    handleFlowOverview,
    handleHostEvent,
    handleCompanionsChanged,
    patchKv,
    updateForegroundSession,
    getForegroundSession,
    handleFlowSnapshot,
    handleFlowCompleteSession,
    handleFlowWorkerDetail,
    handleFlowNodeFeed,
    handleFlowOpenSession,
    handleFlowInteractionDetail,
    handleFlowInteractionAnswer,
    handleFlowSessions,
    handleFlowTeamOptions,
    handleFlowSavePresets,
    handleFlowLaunchTeam,
    handleFlowPickModel,
    buildFlowSnapshotModel,
  };
}
