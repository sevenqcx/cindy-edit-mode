// Human-readable translation, substantive deliverable extraction & noise-stripping layer
// for Sidecar Studio Workflow v3.1.0.
// Strictly removes tool/function names, JSON blobs, UUIDs, CLI commands, and model codes
// from primary workflow cards and drawer summaries.

export const DOC_EXT_RE = /\.(?:docx|md|markdown|txt|srt|html|htm|pdf)$/i;

const UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const SHORT_ID_RE = /\b(?:worker_id|session_id|conversationId|toolUseId|requestKey|queue_id|queued_message_id|workflow_id|task_id)\s*[:：=]?\s*[a-zA-Z0-9_-]{4,}/gi;
const QUEUE_ID_ZH_RE = /(?:[，,、；;：:\s]*)(?:队列|消息|任务|工单|会话|成员|批处理)\s*ID\s*[:：=]?\s*[a-zA-Z0-9_-]{6,}/gi;
const MODEL_CODE_RE = /\b(?:claude-[a-z0-9._-]+|gpt-[a-z0-9._-]+|gemini-[a-z0-9._-]+|o[134]-[a-z0-9._-]+|deepseek-[a-z0-9._-]+|qwen[0-9a-z._-]+|glm-[a-z0-9._-]+)\b/gi;
const RAW_TOOL_TOKEN_RE = /\b(?:read_file|write_file|edit_file|run_command|exec_command|grep_search|find_by_name|list_dir|view_file|apply_patch|replace_file_content|multi_replace_file_content|search_web|send_to_lead|send_to_worker|send_to_session|create_worker|create_workers|list_workers|start_team|invoke_subagent|spawn_agent|run_workflow|get_chat_history|get_task_digest|mcp_[a-z0-9_]+|cindy_[a-z0-9_]+)\b/gi;
const BRACKET_TAG_RE = /\[(?:From Orca Worker[^\]]*|From Subagent[^\]]*|Subagent[^\]]*|Auto-bridged[^\]]*|flow [^\]]*|af-launch [^\]]*)\]|〔来自伙伴「[^」]+」〕/gi;

export function clipChars(str, maxLen) {
  const clean = String(str || '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1)).trim()}…`;
}

export function sanitizeHumanText(raw, maxLen = 110) {
  if (typeof raw !== 'string') return '';
  let s = raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(BRACKET_TAG_RE, ' ')
    .replace(/\breceipt_status\s*[:=]\s*["']?[a-z_]+["']?/gi, ' ')
    .replace(/\[([^\]]{1,60})\]\((?:file:\/\/|https?:\/\/|\/)[^)]+\)/g, '$1')
    .replace(QUEUE_ID_ZH_RE, '')
    .replace(SHORT_ID_RE, '')
    .replace(UUID_RE, ' ')
    .replace(MODEL_CODE_RE, ' ')
    .replace(RAW_TOOL_TOKEN_RE, ' ')
    .replace(/\{[\s\S]{0,600}?"[a-zA-Z0-9_]+"[\s\S]{0,600}?\}/g, ' ')
    .replace(/`([^`]{1,80})`/g, '$1')
    .replace(/(?:\/Users\/|\/Volumes\/|\/home\/|\/var\/)[^\s"'<>|`\r\n,;，；。！？]+/g, (p) => {
      const base = p.split('/').filter(Boolean).pop() || '';
      return DOC_EXT_RE.test(base) ? `《${base.replace(DOC_EXT_RE, '')}》` : '';
    })
    .replace(/[#*_>]+/g, ' ')
    .replace(/[（(]\s*[，,、；;：:\s]*[）)]/g, '')
    .replace(/([（(])\s*[，,、；;：:\s]+/g, '$1')
    .replace(/[，,、；;：:\s]+([）)])/g, '$1')
    .replace(/[，,]\s*[，,]+/g, '，')
    .replace(/[，,;；、]+\s*([。！？.!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:：,，;；\-—·•]+/, '')
    .replace(/[\s,，;；：:]+$/, '')
    .trim();

  if (!s) return '';
  if (/^(?:npm|node|python3?|git|bash|zsh|sh|cd|ls|cat|curl|rg|grep|find|mkdir|rm|cp|mv)\s+/i.test(s)) {
    return '';
  }
  return clipChars(s, maxLen);
}

const BOILERPLATE_PREFIX_RE = /^(?:好的|收到|明白|汇报如下|总结如下|任务已完成|已完成交付|已通过\s*向\s*Lead\s*汇报|向\s*Lead\s*汇报|核心结论|最终结论|结果如下|以下为|以下是|汇报|结论)[：:，,。\s]*/i;
const GENERIC_ONLY_RE = /^(?:已完成|已完成交付|完成|已交付|处理完成|已处理|已收口|OK|Done|Completed|Finished)[。！!.\s]*$/i;

/**
 * Extract a genuinely informative 1–2 line plain-language outcome summary from a worker's
 * latest report or assistant message (never repeats an empty "已完成交付").
 */
export function extractSubstantiveSummary(rawText, fallbackBrief = '', maxLen = 56, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');

  const tryPickFrom = (source) => {
    if (typeof source !== 'string' || !source.trim()) return '';
    // Split into candidate lines first so headings / bullets with concrete deliverables win
    const lines = source
      .replace(/```[\s\S]*?```/g, '\n')
      .replace(BRACKET_TAG_RE, '\n')
      .split(/\r?\n+/)
      .map((line) => line.replace(/^\s*(?:[-*•+]|\d+[.)、])\s*/, '').trim())
      .filter(Boolean);

    let best = '';
    for (const line of lines) {
      let clean = sanitizeHumanText(line, maxLen + 24);
      if (!clean) continue;
      clean = clean.replace(BOILERPLATE_PREFIX_RE, '').trim();
      if (!clean || clean.length < 6 || GENERIC_ONLY_RE.test(clean)) continue;
      // Skip lines that are just bare filenames or byte counts
      if (/^[A-Za-z0-9_.-]+\.(?:html|png|js|ts|json|md|docx)\b\s*(?:\(\d+.*\))?$/i.test(clean)) continue;
      // Prefer first concrete sentence of reasonable length
      const firstSentence = clean.split(/[。！？\n]/).map((x) => x.trim()).find((x) => x.length >= 8 && !GENERIC_ONLY_RE.test(x)) || clean;
      if (firstSentence.length >= 10) {
        return clipChars(firstSentence, maxLen);
      }
      if (!best) best = firstSentence;
    }
    return best ? clipChars(best, maxLen) : '';
  };

  const fromReport = tryPickFrom(rawText);
  if (fromReport) return fromReport;

  const fromBrief = tryPickFrom(fallbackBrief);
  if (fromBrief) {
    return isEn ? clipChars(`Goal: ${fromBrief}`, maxLen) : clipChars(`负责：${fromBrief}`, maxLen);
  }
  return '';
}

export function shortToolKey(rawToolName) {
  const cleaned = String(rawToolName || '').trim();
  if (!cleaned) return '';
  const parts = cleaned.split(/[:/]|__/).filter(Boolean);
  return (parts[parts.length - 1] || cleaned).toLowerCase();
}

function isDocPath(p) {
  return typeof p === 'string' && DOC_EXT_RE.test(p.trim());
}

/**
 * Translate a raw tool invocation into a clean plain-language action phrase & drawer detail.
 */
export function humanizeToolAction(rawToolName, inputObj = {}, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  const key = shortToolKey(rawToolName);
  const inp = inputObj && typeof inputObj === 'object' ? inputObj : {};

  const targetPath = String(
    inp.path || inp.Path || inp.file_path || inp.TargetFile || inp.AbsolutePath || ''
  ).trim();
  const baseName = targetPath ? targetPath.replace(/\\/g, '/').split('/').filter(Boolean).pop() || '' : '';
  const docTarget = isDocPath(targetPath);

  if (key === 'read' || key === 'read_file' || key === 'view_file' || key === 'view_file_outline' || key === 'view_code_item') {
    return {
      short: isEn ? 'Reviewing files' : (docTarget ? '审阅文稿细节' : '核对文件细节'),
      detail: isEn
        ? (baseName ? `Reviewing ${baseName} to align details.` : 'Reviewing project files and references.')
        : (baseName ? `正在查阅《${baseName}》，核对关键内容与上下文。` : '正在查阅相关资料与文件细节。'),
    };
  }

  if (
    key === 'edit' || key === 'edit_file' || key === 'write' || key === 'write_file'
    || key === 'apply_patch' || key === 'replace_file_content' || key === 'multi_replace_file_content'
    || key === 'patch_document'
  ) {
    const isWrite = key.includes('write');
    if (docTarget) {
      return {
        short: isEn ? (isWrite ? 'Drafting doc' : 'Revising doc') : (isWrite ? '撰写新文稿' : '修订文稿内容'),
        detail: isEn
          ? `${isWrite ? 'Drafting' : 'Revising'} ${baseName}.`
          : `正在${isWrite ? '撰写' : '修订'}《${baseName}》的内容与排版。`,
      };
    }
    return {
      short: isEn ? (isWrite ? 'Creating file' : 'Updating work') : (isWrite ? '生成产出文件' : '调整实现细节'),
      detail: isEn
        ? (baseName ? `Updating ${baseName}.` : 'Updating project deliverables.')
        : (baseName ? `正在更新《${baseName}》的改动内容。` : '正在修改并完善当前产出内容。'),
    };
  }

  if (
    key === 'bash' || key === 'run_command' || key === 'exec_command'
    || key === 'shell' || key === 'terminal_start' || key === 'terminal_write'
  ) {
    const cmd = String(inp.command || inp.CommandLine || inp.cmd || '').toLowerCase();
    if (/\b(?:test|pytest|vitest|jest|mocha|check)\b/.test(cmd)) {
      return {
        short: isEn ? 'Running checks' : '执行测试验收',
        detail: isEn ? 'Running automated checks to verify quality.' : '正在运行自动化检查，确认改动稳定无回归。',
      };
    }
    if (/\b(?:build|bundle|pack|compile|tsc|vite|esbuild)\b/.test(cmd)) {
      return {
        short: isEn ? 'Building output' : '执行校验构建',
        detail: isEn ? 'Building and validating the deliverable package.' : '正在编译打包并核验最新产物。',
      };
    }
    if (/\b(?:screenshot|playwright|chrome|ffmpeg|render)\b/.test(cmd)) {
      return {
        short: isEn ? 'Rendering preview' : '渲染预览核验',
        detail: isEn ? 'Rendering preview assets for visual inspection.' : '正在渲染最新预览效果以便复核检查。',
      };
    }
    return {
      short: isEn ? 'Running check' : '执行本地核验',
      detail: isEn ? 'Executing verification steps in the workspace.' : '正在本地执行校验与环境检查步骤。',
    };
  }

  if (
    key === 'grep' || key === 'grep_search' || key === 'find'
    || key === 'glob' || key === 'find_by_name' || key === 'ls' || key === 'list_dir'
  ) {
    return {
      short: isEn ? 'Searching repo' : '检索项目资料',
      detail: isEn ? 'Searching the workspace for relevant files and clues.' : '正在梳理目录结构并定位关联文件。',
    };
  }

  if (key === 'search_web' || key === 'browser' || key === 'fetch') {
    return {
      short: isEn ? 'Researching web' : '检索参考资料',
      detail: isEn ? 'Gathering external references and live information.' : '正在联网检索外部参考资料与最新信息。',
    };
  }

  if (key === 'invoke_subagent' || key === 'spawn_agent' || key === 'agent' || key === 'task' || key === 'subtask') {
    return {
      short: isEn ? 'Splitting subtask' : '拆分并行子活',
      detail: isEn ? 'Delegating parallel helper subtasks to speed up delivery.' : '正在拆分独立子任务并行加速推进。',
    };
  }

  if (key === 'send_to_session') {
    return {
      short: isEn ? 'Dispatching ticket' : '派发独立工单',
      detail: isEn ? 'Handing off work to an independent ticket or collaborator session.' : '正在派发独立工单或跨会话协同任务。',
    };
  }

  if (key === 'run_workflow') {
    return {
      short: isEn ? 'Running workflow' : '运行编排流程',
      detail: isEn ? 'Running a multi-step automated workflow script.' : '正在运行多阶段编排工作流脚本。',
    };
  }

  if (key === 'swarm') {
    return {
      short: isEn ? 'Coordinating swarm' : '拉起并行蜂群',
      detail: isEn ? 'Spawning parallel swarm workers to divide the workload.' : '正在拉起并行蜂群成员分片推进。',
    };
  }

  if (key === 'create_worker' || key === 'create_workers' || key === 'start_team' || key === 'send_to_worker') {
    return {
      short: isEn ? 'Coordinating team' : '拆派成员推进',
      detail: isEn ? 'Assigning and coordinating team members across stages.' : '正在统筹分工并向成员派发执行任务。',
    };
  }

  if (key === 'send_to_lead') {
    return {
      short: isEn ? 'Submitting report' : '汇总提交进展',
      detail: isEn ? 'Organizing deliverables and reporting back to Lead.' : '正在汇总阶段产出与验证结果并提交汇报。',
    };
  }

  if (key.includes('sound') || key.includes('audio')) {
    return {
      short: isEn ? 'Tuning audio' : '筛选调校音频',
      detail: isEn ? 'Selecting and balancing audio tracks.' : '正在筛选素材并精细调校音频层次。',
    };
  }

  if (key.includes('image') || key.includes('design')) {
    return {
      short: isEn ? 'Crafting visuals' : '打磨视觉方案',
      detail: isEn ? 'Refining visual layout and design output.' : '正在生成与打磨视觉呈现方案。',
    };
  }

  return {
    short: isEn ? 'Working on task' : '推进当前任务',
    detail: isEn ? 'Actively processing the assigned task.' : '正在按目标稳步推进当前任务。',
  };
}

/**
 * Derive a concise <=10-char short status tag (used in compact indicators/tests).
 */
function formatDescendantOverview(dc, locale = 'zh-CN', prefix = true) {
  if (!dc || Number(dc.total || 0) <= 0) return '';
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  const running = Number(dc.running || 0);
  const queued = Number(dc.queued || 0);
  const waiting = Number(dc.waiting || 0);
  const needsFix = Number(dc.needsFix || 0);
  const failed = Number(dc.failed || 0);
  const interrupted = Number(dc.interrupted || 0) + Number(dc.stopped || 0);
  const done = Number(dc.done || 0);
  const total = Number(dc.total || 0);

  const parts = [];
  if (running > 0) parts.push(isEn ? `${running} running` : `${running} 推进中`);
  if (queued > 0) parts.push(isEn ? `${queued} queued` : `${queued} 排队中`);
  if (waiting > 0) parts.push(isEn ? `${waiting} to review` : `${waiting} 待确认`);
  if (needsFix > 0) parts.push(isEn ? `${needsFix} needs fix` : `${needsFix} 待返修`);
  if (failed > 0) parts.push(isEn ? `${failed} failed` : `${failed} 失败`);
  if (interrupted > 0) parts.push(isEn ? `${interrupted} stopped` : `${interrupted} 已中断`);
  if (done > 0) parts.push(isEn ? `${done} done` : `${done} 已完成`);
  const body = parts.join(' / ') || (isEn ? `${total} subtasks` : `${total} 项下属`);
  if (!prefix) return body;
  const hasActive = running + queued + waiting + needsFix + failed > 0;
  if (hasActive) {
    return isEn ? `Coordinating · ${body}` : `统筹中 · 下属 ${body}`;
  }
  if (done === total && total > 0) {
    return isEn ? `Subtree delivered (${total})` : `下属 ${total} 项全部已交付`;
  }
  return isEn ? `Subtree · ${body}` : `下属 ${body}`;
}

export function buildNodeShortStatus(node, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  const phase = String(node?.phase || 'idle').toLowerCase();
  const runtimeState = String(node?.runtimeState || '').toLowerCase();
  const outcome = String(node?.outcome || '').toLowerCase();
  const reviewStatus = String(node?.reviewStatus || '').toLowerCase();
  const archived = Boolean(node?.archived);

  if (node?.kind === 'lead') {
    const dc = node?.descendantCounts;
    const isMultiLevel = Number(node?.maxDepth || 0) > 1 && dc && Number(dc.total || 0) > 0;
    const total = isMultiLevel ? Number(dc.total || 0) : Number(node?.workerCount || 0);
    const active = isMultiLevel ? Number(dc.running || 0) : Number(node?.runningWorkerCount || 0);
    const queued = isMultiLevel ? Number(dc.queued || 0) : Number(node?.queuedWorkerCount || 0);
    const waiting = isMultiLevel ? Number(dc.waiting || 0) : Number(node?.waitingWorkerCount || 0);
    const needsFix = isMultiLevel ? Number(dc.needsFix || 0) : Number(node?.needsFixWorkerCount || 0);
    const failed = isMultiLevel ? Number(dc.failed || 0) : Number(node?.failedWorkerCount || 0);
    const interrupted = isMultiLevel
      ? (Number(dc.interrupted || 0) + Number(dc.stopped || 0))
      : Number(node?.interruptedWorkerCount || 0);
    const done = isMultiLevel ? Number(dc.done || 0) : Number(node?.doneWorkerCount || 0);
    if (total === 0) return isEn ? 'Ready to coordinate' : '等待发起协同';
    if (active === 0 && queued === 0 && waiting === 0 && needsFix === 0 && failed === 0 && interrupted === 0 && done === total) {
      return isEn ? `${total} members · All delivered` : `${total} 位成员 · 全部已交付`;
    }
    const parts = [];
    if (isMultiLevel) parts.push(isEn ? `${node.maxDepth} levels` : `${node.maxDepth} 层协同`);
    if (active > 0) parts.push(isEn ? `${active} active` : `${active} 进行中`);
    if (queued > 0) parts.push(isEn ? `${queued} queued` : `${queued} 排队中`);
    if (waiting > 0) parts.push(isEn ? `${waiting} to review` : `${waiting} 待确认`);
    if (needsFix > 0) parts.push(isEn ? `${needsFix} needs fix` : `${needsFix} 待返修`);
    if (failed > 0) parts.push(isEn ? `${failed} failed` : `${failed} 失败`);
    if (interrupted > 0) parts.push(isEn ? `${interrupted} stopped` : `${interrupted} 已中断`);
    if (done > 0) parts.push(isEn ? `${done} delivered` : `${done} 已交付`);
    return parts.join(' · ') || (isEn ? `${total} members` : `共 ${total} 位成员`);
  }

  if (!archived && node?.isCoordinating && (!node?.ownPhase || ['done', 'idle'].includes(String(node.ownPhase).toLowerCase()))) {
    if (phase === 'error') return isEn ? 'Subtree error' : '统筹异常待看';
    if (phase === 'waiting') return isEn ? 'Subtree review' : '统筹待确认';
    if (phase === 'needs_fix') return isEn ? 'Subtree fix' : '下属待返修';
    if (phase === 'interrupted') return isEn ? 'Subtree stopped' : '下属已中断';
    if (phase === 'queued') return isEn ? 'Subtree queued' : '下属排队中';
    return isEn ? 'Coordinating' : '统筹推进中';
  }
  if (!archived && (phase === 'waiting' || runtimeState === 'waiting')) {
    return isEn ? 'Needs sign-off' : '等你确认拍板';
  }
  if (!archived && node?.isCoordinating && phase !== 'error' && phase !== 'interrupted' && phase !== 'stopped' && phase !== 'needs_fix') {
    return isEn ? 'Coordinating' : '统筹推进中';
  }
  if (!archived && (phase === 'running' || runtimeState === 'running')) {
    if (node?.liveToolHuman?.short) return clipChars(node.liveToolHuman.short, isEn ? 18 : 10);
    return isEn ? 'In progress' : '正在推进任务';
  }
  if (phase === 'interrupted' || runtimeState === 'interrupted' || outcome === 'interrupted' || outcome === 'cancelled') {
    return outcome === 'cancelled'
      ? (isEn ? 'Cancelled' : '已取消')
      : (isEn ? 'Interrupted' : '已中断');
  }
  if (phase === 'stopped' || runtimeState === 'stopped') {
    if (outcome === 'failed') return isEn ? 'Needs attention' : '遇到卡点待看';
    return isEn ? 'Stopped' : '已停止';
  }
  if (phase === 'error' || outcome === 'failed') return isEn ? 'Needs attention' : '遇到卡点待看';
  if (!archived && (phase === 'queued' || runtimeState === 'queued')) return isEn ? 'Queued' : '排队等待中';
  if (phase === 'needs_fix' || reviewStatus === 'needs_fix' || reviewStatus === 'rejected') {
    return reviewStatus === 'rejected'
      ? (isEn ? 'Rejected' : '验收未通过')
      : (isEn ? 'Needs fix' : '待返修');
  }
  if (phase === 'done' || (Number(node?.reportCount || 0) > 0 && outcome !== 'failed')) {
    return isEn ? 'Delivered' : '已完成交付';
  }
  if (Number(node?.dispatchCount || 0) > 0) {
    return isEn ? 'Preparing work' : '接单准备中';
  }
  return isEn ? 'Standing by' : '就位待派单';
}

/**
 * Derive the 2-line substantive card body copy (24–46 chars) showing WHAT this member
 * is actually doing or WHAT they actually delivered — never generic filler.
 */
export function buildNodeCardSummary(node, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  const phase = String(node?.phase || 'idle').toLowerCase();
  const runtimeState = String(node?.runtimeState || '').toLowerCase();
  const outcome = String(node?.outcome || '').toLowerCase();
  const reviewStatus = String(node?.reviewStatus || '').toLowerCase();
  const archived = Boolean(node?.archived);

  if (node?.kind === 'lead') {
    return buildNodeShortStatus(node, locale);
  }

  if (!archived && node?.isCoordinating && node?.descendantCounts?.total > 0) {
    const ownP = String(node?.ownPhase || '').toLowerCase();
    const isSelfHigherAlert = ownP && ['waiting', 'error', 'interrupted', 'stopped', 'needs_fix'].includes(ownP);
    if (!isSelfHigherAlert) {
      const coord = formatDescendantOverview(node.descendantCounts, locale, true);
      if (coord) return clipChars(coord, 56);
    }
  }

  if (!archived && (phase === 'running' || runtimeState === 'running')) {
    const goal = extractSubstantiveSummary(node?.latestDispatchRaw || '', '', 40, locale);
    if (node?.liveToolHuman?.short && goal) {
      return clipChars(isEn ? `${node.liveToolHuman.short} · ${goal}` : `${node.liveToolHuman.short}，${goal}`, 48);
    }
    if (node?.liveToolHuman?.detail) return clipChars(node.liveToolHuman.detail, 48);
    if (goal) return clipChars(isEn ? `Working on: ${goal}` : `正在推进：${goal}`, 48);
    return isEn ? 'Working on assigned deliverables.' : '正在按分工目标推进当前产出。';
  }

  if (!archived && (phase === 'waiting' || runtimeState === 'waiting')) {
    const out = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 48, locale);
    if (out) return out;
    return isEn ? 'Paused and waiting for your confirmation.' : '阶段成果已整理好，正在等你确认拍板。';
  }

  if (phase === 'interrupted' || runtimeState === 'interrupted' || outcome === 'interrupted' || outcome === 'cancelled') {
    const reason = extractSubstantiveSummary(node?.interruptReasonRaw || node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 48, locale);
    if (reason) return reason;
    return outcome === 'cancelled'
      ? (isEn ? 'Task was cancelled before completion.' : '任务已取消，尚未继续执行。')
      : (isEn ? 'Execution was interrupted by Lead.' : '执行已被主控中断，等待进一步指令。');
  }

  if (phase === 'stopped' || runtimeState === 'stopped') {
    if (outcome === 'failed') {
      const err = sanitizeHumanText(node?.errorText || node?.latestOutputRaw || '', 48);
      if (err) return err;
      return isEn ? 'Stopped after an execution error.' : '执行失败并已停止，建议查看会话。';
    }
    const out = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 48, locale);
    if (out) return out;
    return isEn ? 'Stopped and not running.' : '当前已停止，不会继续推进。';
  }

  if (phase === 'error' || outcome === 'failed') {
    const err = sanitizeHumanText(node?.errorText || node?.latestOutputRaw || '', 48);
    if (err) return err;
    return isEn ? 'Execution hit a blocker; open chat to review.' : '执行遇到异常卡点，建议点进会话查看处理。';
  }

  if (!archived && (phase === 'queued' || runtimeState === 'queued')) {
    const goal = extractSubstantiveSummary(node?.latestDispatchRaw || '', '', 44, locale);
    if (goal) return clipChars(isEn ? `Queued: ${goal}` : `排队中：${goal}`, 48);
    return isEn ? 'Queued and waiting to start.' : '已进入任务队列，等待顺序执行。';
  }

  if (phase === 'needs_fix' || reviewStatus === 'needs_fix' || reviewStatus === 'rejected') {
    const reviewNote = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 48, locale);
    if (reviewNote) return reviewNote;
    return reviewStatus === 'rejected'
      ? (isEn ? 'Review did not pass; rework required.' : '验收未通过，需按意见调整后再复核。')
      : (isEn ? 'Changes requested; pending rework.' : '存在待返修项，需修改后重新验收。');
  }

  // Done or idle: extract real substantive deliverable outcome!
  const outcomeSummary = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 48, locale);
  if (outcomeSummary) return outcomeSummary;

  if (node?.relatedDocPath) {
    const docName = String(node.relatedDocPath).split('/').pop();
    return isEn ? `Delivered document ${docName}` : `已整理并产出文稿《${docName}》`;
  }
  return isEn ? 'Ready for the next assignment.' : '已就位待命，等待主控派发下一步任务。';
}

/**
 * Derive a fuller 1–2 sentence human-readable summary for the bottom detail drawer.
 */
export function buildNodeHumanSummary(node, locale = 'zh-CN') {
  const isEn = String(locale || '').toLowerCase().startsWith('en');
  const phase = String(node?.phase || 'idle').toLowerCase();
  const runtimeState = String(node?.runtimeState || '').toLowerCase();
  const outcome = String(node?.outcome || '').toLowerCase();
  const reviewStatus = String(node?.reviewStatus || '').toLowerCase();
  const archived = Boolean(node?.archived);

  if (node?.kind === 'lead') {
    const total = Number(node?.descendantCounts?.total || node?.workerCount || 0);
    if (total === 0) {
      return isEn
        ? 'No collaboration members yet. Add roles or launch a team template below.'
        : '当前会话尚未拆派协同成员，可在底部快捷添加角色或套用团队模板。';
    }
    const maxDepth = Number(node?.maxDepth || 1);
    if (maxDepth > 1) {
      const overview = formatDescendantOverview(node.descendantCounts, locale, false);
      return isEn
        ? `Coordinating ${total} node(s) across ${maxDepth} level(s) (${overview}). Click any node to inspect or jump.`
        : `当前统筹 ${maxDepth} 层共 ${total} 个协同节点（${overview}），点击任意层卡片均可查看产出或直达会话。`;
    }
    return isEn
      ? `Coordinating ${total} team member(s). Select any card to inspect deliverables or jump to its chat.`
      : `当前统筹 ${total} 位协同成员，点击任意卡片可查看具体产出、文档或直达对应会话。`;
  }

  if (!archived && node?.isCoordinating && node?.descendantCounts?.total > 0) {
    const coord = formatDescendantOverview(node.descendantCounts, locale, true);
    const goal = extractSubstantiveSummary(node?.latestDispatchRaw || '', '', 56, locale);
    if (coord && goal) return isEn ? `${coord} (Goal: ${goal})` : `${coord}（目标：${goal}）`;
    if (coord) return coord;
  }

  if (!archived && (phase === 'running' || runtimeState === 'running') && node?.liveToolHuman?.detail) {
    const goal = extractSubstantiveSummary(node?.latestDispatchRaw || '', '', 64, locale);
    return goal ? `${node.liveToolHuman.detail}（当前目标：${goal}）` : node.liveToolHuman.detail;
  }

  if (phase === 'interrupted' || runtimeState === 'interrupted' || outcome === 'interrupted' || outcome === 'cancelled') {
    const reason = extractSubstantiveSummary(node?.interruptReasonRaw || node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 110, locale);
    if (reason) return reason;
    return outcome === 'cancelled'
      ? (isEn ? 'Task was cancelled before finishing.' : '任务已取消，未继续推进。')
      : (isEn ? 'Task execution was interrupted by Lead.' : '当前执行已被中断，等待主控进一步指示。');
  }

  if (phase === 'stopped' || runtimeState === 'stopped') {
    if (outcome === 'failed') {
      return sanitizeHumanText(node?.errorText || node?.latestOutputRaw || '', 100)
        || (isEn ? 'Execution failed and stopped.' : '执行失败并已停止，建议直达会话排查。');
    }
    const substantiveStop = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 110, locale);
    return substantiveStop || (isEn ? 'Member is currently stopped.' : '当前成员已停止执行。');
  }

  if (phase === 'error' || outcome === 'failed') {
    return sanitizeHumanText(node?.errorText || node?.latestOutputRaw || '', 100) || (isEn ? 'Hit an execution issue.' : '执行遇到异常卡点，建议直达会话查看。');
  }

  if (phase === 'needs_fix' || reviewStatus === 'needs_fix' || reviewStatus === 'rejected') {
    const substantiveRev = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 110, locale);
    if (substantiveRev) return substantiveRev;
    return reviewStatus === 'rejected'
      ? (isEn ? 'Review rejected; requires revision before acceptance.' : '验收未通过，请按返修意见修改后重新提交。')
      : (isEn ? 'Needs fix before final delivery.' : '存在待返修问题，修复完成前不计入已交付。');
  }

  if (!archived && (phase === 'queued' || runtimeState === 'queued')) {
    const goal = extractSubstantiveSummary(node?.latestDispatchRaw || '', '', 100, locale);
    return goal
      ? (isEn ? `Queued task: ${goal}` : `排队待执行：${goal}`)
      : (isEn ? 'Queued and waiting to start.' : '已进入执行队列，等待开始。');
  }

  const substantive = extractSubstantiveSummary(node?.latestOutputRaw || '', node?.latestDispatchRaw || '', 110, locale);
  if (substantive) return substantive;

  return isEn ? 'Standing by and ready for assignment.' : '已就位待命，随时可接收派单。';
}

/**
 * Classify a worker into workflow stage bands:
 * - 0: lead (主控)
 * - 1: main execution (并行执行)
 * - 2: dedicated review / QA / verification (独立审校/核查)
 */
export function classifyNodeStage(node) {
  if (!node) return 1;
  if (node.kind === 'lead') return 0;
  const text = `${node.role || ''} ${node.label || ''}`.toLowerCase();
  if (/(核查|审查|审阅|测试|质检|巡检|验收|终审|复核|校审|review|audit|qa|test|verify|uat|accept|check)/.test(text)) {
    return 2;
  }
  return 1;
}

/**
 * Extract readable workspace document paths touched or mentioned by a worker.
 */
export function extractDocPathsFromText(text, workingDir = '') {
  if (typeof text !== 'string' || !text.trim()) return [];
  const normWorkdir = String(workingDir || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const found = [];
  const seen = new Set();

  const patterns = [
    /<((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^<>\r\n]{3,360}\.(?:docx|md|markdown|txt|srt|html|htm|pdf))>/gi,
    /\]\(((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)(?:[^()\r\n]|\([^()\r\n]*\)){3,360}\.(?:docx|md|markdown|txt|srt|html|htm|pdf))\)/gi,
    /["'`]((?:\/Users\/|\/Volumes\/|\/home\/|~\/|[A-Za-z0-9_\u4e00-\u9fff./-]+)[^"'`\r\n]{1,320}\.(?:docx|md|markdown|txt|srt|html|htm|pdf))["'`]/gi,
    /((?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^\s"'<>|`\r\n,;，；。！？)\]}）】》]{2,320}\.(?:docx|md|markdown|txt|srt|html|htm|pdf))/gi,
  ];

  const pushPath = (raw) => {
    let p = String(raw || '').trim().replace(/^file:\/\//i, '').replace(/\\+$/, '');
    if (!p || !DOC_EXT_RE.test(p)) return;
    if (p.includes('%')) {
      try { p = decodeURIComponent(p); } catch {}
    }
    if (/[\x00-\x1f\x7f]|(?:^|[\\/])\.\.(?:[\\/]|$)|^[a-z][\w+.-]*:|^\/\//i.test(p)) return;
    if (p.includes('/Library/Application Support/Cindy') || p.includes('/.agents/')) return;
    if (normWorkdir && p.startsWith(`${normWorkdir}/`)) {
      p = p.slice(normWorkdir.length + 1);
    }
    if (!seen.has(p)) {
      seen.add(p);
      found.push(p);
    }
  };

  for (const re of patterns) {
    let m;
    while ((m = re.exec(text)) !== null) {
      pushPath(m[1] || m[0]);
      if (found.length >= 6) return found;
    }
  }
  return found;
}

/**
 * Format a raw model identifier into a minimalist { brand, name } pair for UI display.
 * Strips provider prefixes, effort/thinking suffixes, and internal codenames.
 */
export function formatModelDisplay(rawModel) {
  if (typeof rawModel !== 'string') return null;
  let clean = rawModel.trim();
  if (!clean) return null;
  clean = clean.replace(/\s*\([^)]*\)\s*$/g, '').trim();
  const stripped = clean.includes('/') ? clean.split('/').pop().trim() : clean;
  const low = stripped.toLowerCase();
  if (!low || low === 'auto' || low === 'default' || low === 'inherit') return null;

  // 1. Gemini family
  if (low.includes('gemini') || /^(?:neon|carbon|helium|hydrogen|argon)\b/.test(low)) {
    if (low.includes('neon')) return { brand: 'gemini', name: 'Gemini Neon' };
    if (low.includes('carbon')) return { brand: 'gemini', name: 'Gemini Carbon' };
    if (low.includes('helium')) return { brand: 'gemini', name: 'Gemini Helium' };
    if (low.includes('hydrogen')) return { brand: 'gemini', name: 'Gemini Hydrogen' };
    if (low.includes('argon')) return { brand: 'gemini', name: 'Gemini Argon' };
    const verMatch = stripped.match(/gemini[-_\s]*(\d+(?:\.\d+)?)[-_\s]*(pro|flash[-_\s]*lite|flash|ultra)?/i);
    if (verMatch) {
      const ver = verMatch[1];
      const tier = verMatch[2]
        ? ' ' + verMatch[2].replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
        : '';
      return { brand: 'gemini', name: clipChars(`Gemini ${ver}${tier}`, 16) };
    }
    return { brand: 'gemini', name: 'Gemini' };
  }

  // 2. OpenAI / GPT / o1/o3/o4 family
  if (/(?:^|[-_/])gpt[-_\s]*\d|^o[134](?:[-_]|$)|^chatgpt/i.test(low)) {
    const gptVer = stripped.match(/gpt[-_\s]*(\d+(?:\.\d+)?)(?:[-_\s]*(mini|nano|turbo))?/i);
    if (gptVer) {
      const tier = gptVer[2] ? ` ${gptVer[2].toLowerCase()}` : '';
      return { brand: 'openai', name: clipChars(`GPT-${gptVer[1]}${tier}`, 16) };
    }
    const oVer = stripped.match(/^(o[134])(?:[-_\s]*(mini|pro))?/i);
    if (oVer) {
      const tier = oVer[2] ? ` ${oVer[2].toLowerCase()}` : '';
      return { brand: 'openai', name: clipChars(`${oVer[1].toLowerCase()}${tier}`, 16) };
    }
    return { brand: 'openai', name: 'GPT' };
  }

  // 3. Claude family
  if (low.includes('claude')) {
    if (low.includes('opus')) return { brand: 'claude', name: 'Claude Opus' };
    if (low.includes('sonnet')) return { brand: 'claude', name: 'Claude Sonnet' };
    if (low.includes('haiku')) return { brand: 'claude', name: 'Claude Haiku' };
    return { brand: 'claude', name: 'Claude' };
  }

  // 4. DeepSeek family
  if (low.includes('deepseek')) {
    if (low.includes('flash')) return { brand: 'deepseek', name: 'DeepSeek Flash' };
    const dsVer = stripped.match(/deepseek[-_\s]*([vr]\d+(?:\.\d+)?)/i);
    if (dsVer) return { brand: 'deepseek', name: `DeepSeek ${dsVer[1].toUpperCase()}` };
    return { brand: 'deepseek', name: 'DeepSeek' };
  }

  // 5. Qwen family
  if (low.includes('qwen')) {
    const qVer = stripped.match(/qwen[-_\s]*(\d+(?:\.\d+)?)/i);
    if (qVer) return { brand: 'qwen', name: `Qwen ${qVer[1]}` };
    return { brand: 'qwen', name: 'Qwen' };
  }

  // 6. Generic fallback (strip provider prefix, prettify tokens, <= 16 chars)
  const pretty = stripped
    .replace(/[-_]+/g, ' ')
    .replace(/\b([a-z])([a-z]*)/g, (_, a, b) => a.toUpperCase() + b)
    .trim();
  return pretty ? { brand: 'generic', name: clipChars(pretty, 16) } : null;
}

/**
 * Pure check used by unit tests to ensure no raw developer jargon leaks into canvas labels.
 */
export function hasCodeJargon(str) {
  if (typeof str !== 'string' || !str) return false;
  return (
    RAW_TOOL_TOKEN_RE.test(str)
    || UUID_RE.test(str)
    || MODEL_CODE_RE.test(str)
    || /\{[^{}]*"[^"]+"\s*:/.test(str)
  );
}
