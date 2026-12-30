import { sharedCanvas } from './sharedCanvas.js';
import { workerName } from '../flow/workerName.js';
import { GLOBAL_KEY, globalCanvas, revealAncestors, branchSummary, mergeRootOrder, expandedParents, fitForest } from '../flow/globalCanvas.js';
import { summarizeFeed } from '../flow/feedText.js';
import { createOverviewView, overviewWires } from './overviewView.js';
// Sidecar Studio v3.1.0 — Responsive Orthogonal Bus-Tree Workflow View.
// Crisp HTML/CSS node cards + live-measured orthogonal rounded SVG bus wires.
// Zero wire-through-card intersections, zero red spiderweb loops, zero code jargon.

import {
  buildWorkflowTiers,
  computeOrthogonalWires,
  computeRecursiveTreeWires,
  isSubtreeExpanded,
  resolveColumnCount,
  walkWorkflowTree,
} from '../flow/layout.js';
import { completionTree } from '../flow/completion.js';
import { createDismissStore } from '../flow/dismissStore.js';

const FLOW_TEXT = {
  'zh-CN': {
    tabFlow: '工作流',
    tabDoc: '文档',
    currentTask: '当前任务',
    switchTaskTitle: '切换协同任务（本机与跨设备）',
    localDev: '本机',
    orcaTag: '协同中',
    collabCountTag: (n) => `协同中 · ${n}`,
    emptySessions: '暂无进行中的一级协同任务',
    fitBtn: '居中',
    addNodeBtn: '加节点',
    emptyTitle: '随时组建你的协作团队',
    emptyDesc: '支持并行团队、独立工单与跨伙伴协作，进度一目了然。',
    allWrappedTitle: '手头协同已全部收尾',
    allWrappedDesc: (n) => `近期 ${n} 项完工协同已自动收纳，画布保持清爽。`,
    launchBtnShort: '+ 发起协同',
    viewWrappedBtn: (n) => `查看已收尾 (${n})`,
    dockWrappedBtn: (n) => `已收尾 ${n}`,
    wrappedDrawerTitle: (n) => `已收尾记录 (${n})`,
    emptyLaunchBtn: '+ 发起协同',
    emptySwitchBtn: '切换其他协同',
    quickLaunchTitle: '一键快捷起团',
    cardDblTip: '单击看详情，双击实时看对话',
    wrappedDblTip: '双击实时看对话',
    lockTipLocked: '锁定排序（点击解锁可拖拽调整节点顺序）',
    lockTipUnlocked: '排序已解锁（拖拽卡片换顺序，再次点击锁定）',
    orderUnlockedToast: '已解锁排序，拖拽卡片可调换顺序',
    orderLockedToast: '已锁定节点排序',
    feedLoading: '正在同步实时对话进展…',
    feedEmpty: '暂未产生新的对话记录',
    feedError: '暂时未能同步该节点对话，请点击重试',
    feedRetryBtn: '重新同步',
    feedUserLabel: '派发指令',
    feedExpandPrompt: '展开完整指令 ▾',
    feedCollapsePrompt: '收起指令 ▴',
    feedToolsSummary: (cnt, short) => `已执行 ${cnt} 步 · ${short}`,
    feedLiveDefault: '正在生成回复…',
    loadingFlow: '正在同步实时工作流…',
    statusWait: '待确认',
    statusRun: '推进中',
    statusCoordinating: '统筹中',
    statusCoordWait: '统筹待确认',
    statusCoordErr: '下级异常',
    statusCoordNeedsFix: '下级待返修',
    statusCoordQueued: '下级排队中',
    statusCoordInterrupted: '下级已中断',
    statusQueued: '排队中',
    statusWrapUp: '待收尾',
    statusDone: '已交付',
    statusNeedsFix: '待返修',
    statusRejected: '未通过',
    statusInterrupted: '已中断',
    statusCancelled: '已取消',
    statusStopped: '已停止',
    statusErr: '需处理',
    statusIdle: '待命',
    statusLead: '主控',
    subtreePrefix: (n) => `子层 ${n}`,
    subtreeAllDone: '全部已交付',
    subtreeExpandTip: '展开子层协同',
    subtreeCollapseTip: '收起子层协同',
    levelsTag: (d) => `${d} 层`,
    degradedNotice: '会话索引暂不可用，已保留当前画面并正在自动重试…',
    degradedRetryBtn: '立即重试',
    kindWorker: '协同',
    kindTicket: '工单',
    kindSession: '跨会话', kindMain: '总控', kindPartner: '伙伴',
    kindSubagent: '子任务',
    kindWorkflow: '工作流',
    kindSwarm: '蜂群',
    tagCurrent: '当前',
    tagArchived: '已归档',
    tagManualDismissed: '手动收起',
    btnDismiss: '收起',
    btnDismissTip: '收起至已收尾。已完工独立工单同时标记收件箱完成，其他任务继续运行',
    archivedToast: '已收起，左侧栏工单已归档',
    handledToast: '已收起并移出左侧待处理，未归档',
    changedToast: '任务状态有变化，已保留卡片并请求刷新',
    localToast: '已收起至已收尾，未能确认左侧栏结果',
    unsupportedToast: '仅在画布收起，当前版本不支持联动',
    remoteToast: '已在画布收起，远程结果未确认，请先核对左侧栏',
    deniedToast: '仅在画布收起，未获得任务控制权限',
    restoreArchived: '恢复到画布，保留归档',
    restoredArchived: '已恢复到画布，左侧栏仍归档',
    btnRestore: '恢复显示',
    dismissedToast: '已收起至已收尾，不中断后台任务；有新待确认/报错会自动恢复',
    restoredToast: '已恢复显示到工作流画布',
    dismissedSubCount: (n) => `含 ${n} 项子层`,
    upstreamParentView: '已回到主会话全局 · 直达主会话',
    upstreamMiddlePrefix: '来自主会话：',
    roundBadge: (n) => `第 ${n} 轮`,
    roundBadgeAtLeast: (n) => `至少 ${n} 轮`,
    elapsedPrefix: '已跑 ',
    docTag: '文档',
    detailLink: '详情 ›',
    reworkPrefix: '返修说明：',
    btnConfirm: '去确认拍板',
    btnJump: '直达会话',
    openProgress: '查看实时进展',
    belongsHere: '属于当前主会话协同栏',
    openLead: '前往所属主会话',
    opened: '已切换至目标会话',
    older: '查看更早的对话',
    linkSent: '已请求打开会话，若未切换，可在此查看对话记录。',
    jumpFailed: '未能打开该会话，请在主会话的协同页查看。',
    approveSealText: '批',
    approveSealTip: '待你拍板，点击原地审批或回答',
    approvalHeading: '等你拍板',
    approvalLoading: '正在读取待确认详情…',
    approvalRetry: '重试读取',
    approvalAllowBtn: '允许',
    approvalDenyBtn: '拒绝',
    approvalAllowInCindyBtn: '去 Cindy 里允许',
    approvalPlanApproveBtn: '批准计划',
    approvalPlanDenyBtn: '提意见拒绝',
    approvalPlanInCindyBtn: '去 Cindy 里批准',
    approvalPlanFeedbackPh: '填写修改意见（拒绝时附带，可选）…',
    approvalPlanTruncated: '计划较长已节选展示，如需全文可前往 Cindy 查看。',
    approvalSubmitAnswerBtn: '提交回答',
    approvalQuestionCustomPh: '自定义补充回答（可选）…',
    approvalQuestionNeedAll: '请先为每一道题选择选项或填写回答',
    approvalOpenCindyBtn: '去 Cindy 处理',
    approvalOtherFallback: '该操作需要在 Cindy 主窗口确认处理',
    approvalWaitingMainTitle: '等待你在主窗口拍板',
    approvalWaitingMainBtn: '去主窗口审批',
    approvalKindPermission: '工具确认',
    approvalKindPlan: '计划审阅',
    approvalKindQuestion: '待回答',
    approvalKindOther: '主窗口确认',
    approvalActionLabels: {
      command: '执行命令',
      'file-read': '读取文件',
      'file-write': '修改文件',
      browser: '浏览器操作',
      plugin: '插件工具',
      tool: '工具调用',
    },
    btnOpenDoc: '看文档',
    btnAddMember: '+ 添加成员',
    rawLogsOpen: '收起底层日志 ▾',
    rawLogsClosed: '查看底层日志 ▸',
    noRawLogs: '暂无可展示的底层执行记录',
    addDrawerTitle: '添加协同成员 / 团队模板',
    addTabSingle: '单个成员',
    addTabTemplate: '团队模板',
    savedRolesLabel: '常用角色',
    roleNameLabel: '角色称呼',
    roleNamePlaceholder: '例如：视觉设计师、测试、逻辑核查',
    roleTaskLabel: '职责或一句话任务',
    roleTaskPlaceholder: '用自然语言说明交给 TA 的目标与交付标准…',
    pickModelBtn: '选择模型',
    defaultModelLabel: '跟随当前任务模型',
    saveRoleBtn: '存入角色库',
    submitSingleBtn: '加入当前协同',
    applyTemplateBtn: '一键拉起',
    submitting: '正在提交…',
    centeredToast: '已适配居中画布',
    roleSavedToast: '已保存到个人角色库',
    launchedToast: '已向当前会话提交协同请求',
    noSessionUrl: '该节点暂无独立会话入口',
    justNow: '刚刚',
    minsAgo: (m) => `${m}分钟前`,
    hoursAgo: (h) => `${h}小时前`,
    daysAgo: (d) => `${d}天前`,
  },
  en: {
    tabFlow: 'Flow',
    tabDoc: 'Docs',
    currentTask: 'Current Task',
    switchTaskTitle: 'Switch session (local & remote)',
    localDev: 'Local',
    orcaTag: 'Team',
    collabCountTag: (n) => `Active · ${n}`,
    emptySessions: 'No active top-level workflows',
    fitBtn: 'Center',
    addNodeBtn: 'Add Node',
    emptyTitle: 'Build your team anytime',
    emptyDesc: 'Track teams, independent tickets, and partner handoffs in one clean view.',
    allWrappedTitle: 'All tasks wrapped up',
    allWrappedDesc: (n) => `${n} completed task(s) are tucked away to keep your canvas clear.`,
    launchBtnShort: '+ Launch Team',
    viewWrappedBtn: (n) => `Wrapped Up (${n})`,
    dockWrappedBtn: (n) => `Wrapped ${n}`,
    wrappedDrawerTitle: (n) => `Wrapped-Up History (${n})`,
    emptyLaunchBtn: '+ Launch Team',
    emptySwitchBtn: 'Switch Workflow',
    quickLaunchTitle: 'Quick-Start Templates',
    cardDblTip: 'Click for details, double-click for live progress',
    wrappedDblTip: 'Double-click for live progress',
    lockTipLocked: 'Order locked (click to unlock and reorder cards)',
    lockTipUnlocked: 'Order unlocked (drag cards to reorder, click to lock)',
    orderUnlockedToast: 'Order unlocked — drag cards to swap slots',
    orderLockedToast: 'Card order locked',
    feedLoading: 'Loading live progress…',
    feedEmpty: 'No conversation messages yet.',
    feedError: 'Unable to sync conversation right now.',
    feedRetryBtn: 'Retry',
    feedUserLabel: 'Assignment',
    feedExpandPrompt: 'Show full prompt ▾',
    feedCollapsePrompt: 'Hide full prompt ▴',
    feedToolsSummary: (cnt, short) => `${cnt} step(s) · ${short}`,
    feedLiveDefault: 'Generating response…',
    loadingFlow: 'Syncing live workflow…',
    statusWait: 'Review',
    statusRun: 'Running',
    statusCoordinating: 'Coordinating',
    statusCoordWait: 'Subtree Review',
    statusCoordErr: 'Subtree Error',
    statusCoordNeedsFix: 'Subtree Fix',
    statusCoordQueued: 'Subtree Queued',
    statusCoordInterrupted: 'Subtree Stopped',
    statusQueued: 'Queued',
    statusWrapUp: 'To Wrap Up',
    statusDone: 'Delivered',
    statusNeedsFix: 'Needs Fix',
    statusRejected: 'Rejected',
    statusInterrupted: 'Interrupted',
    statusCancelled: 'Cancelled',
    statusStopped: 'Stopped',
    statusErr: 'Blocked',
    statusIdle: 'Idle',
    statusLead: 'Lead',
    subtreePrefix: (n) => `${n} sub`,
    subtreeAllDone: 'all delivered',
    subtreeExpandTip: 'Expand child subtree',
    subtreeCollapseTip: 'Collapse child subtree',
    levelsTag: (d) => `${d} levels`,
    degradedNotice: 'Session index temporarily unavailable — keeping last view and retrying…',
    degradedRetryBtn: 'Retry Now',
    kindWorker: 'Team',
    kindTicket: 'Ticket',
    kindSession: 'Session', kindMain: 'Coordinator', kindPartner: 'Partner',
    kindSubagent: 'Subtask',
    kindWorkflow: 'Workflow',
    kindSwarm: 'Swarm',
    tagCurrent: 'Current',
    tagArchived: 'Archived',
    tagManualDismissed: 'Hidden',
    btnDismiss: 'Hide',
    btnDismissTip: 'Hide in Completed. Finished tickets also complete in the inbox. Other tasks keep running.',
    archivedToast: 'Hidden and archived in the sidebar',
    handledToast: 'Hidden and removed from pending items without archiving',
    changedToast: 'Task changed. Keeping the card and refreshing.',
    localToast: 'Hidden on canvas. Sidebar result unconfirmed.',
    unsupportedToast: 'Hidden on canvas only. Inbox completion is unsupported.',
    remoteToast: 'Hidden on canvas. Check the remote inbox before retrying.',
    deniedToast: 'Hidden on canvas only. Task control permission missing.',
    restoreArchived: 'Restore to canvas only',
    restoredArchived: 'Restored to canvas. Still archived in the sidebar.',
    btnRestore: 'Restore',
    dismissedToast: 'Hidden to Completed (runs in background); auto-restores on new approval/error',
    restoredToast: 'Restored to workflow canvas',
    dismissedSubCount: (n) => `+${n} sub`,
    upstreamParentView: 'Viewing Lead workflow · Open Lead',
    upstreamMiddlePrefix: 'From Lead: ',
    roundBadge: (n) => `Round ${n}`,
    roundBadgeAtLeast: (n) => `${n}+ rounds`,
    elapsedPrefix: '',
    docTag: 'Doc',
    detailLink: 'Details ›',
    reworkPrefix: 'Rework note: ',
    btnConfirm: 'Review & Confirm',
    btnJump: 'Open Chat',
    openProgress: 'View live progress',
    belongsHere: 'Member of this chat’s team',
    openLead: 'Open main chat',
    opened: 'Opened conversation',
    older: 'Show earlier messages',
    linkSent: 'Requested navigation. If the chat does not open, read its history here.',
    jumpFailed: 'Could not open this chat. Check the team in the main conversation.',
    approveSealText: '!',
    approveSealTip: 'Action needed — click to review or answer here',
    approvalHeading: 'Action Needed',
    approvalLoading: 'Loading request details…',
    approvalRetry: 'Retry',
    approvalAllowBtn: 'Allow',
    approvalDenyBtn: 'Deny',
    approvalAllowInCindyBtn: 'Allow in Cindy',
    approvalPlanApproveBtn: 'Approve Plan',
    approvalPlanDenyBtn: 'Request Changes',
    approvalPlanInCindyBtn: 'Approve in Cindy',
    approvalPlanFeedbackPh: 'Optional feedback when declining…',
    approvalPlanTruncated: 'Plan preview truncated. Open in Cindy for the full text.',
    approvalSubmitAnswerBtn: 'Submit Answer',
    approvalQuestionCustomPh: 'Optional custom reply…',
    approvalQuestionNeedAll: 'Please answer every question before submitting.',
    approvalOpenCindyBtn: 'Handle in Cindy',
    approvalOtherFallback: 'This confirmation must be handled in Cindy.',
    approvalWaitingMainTitle: 'Waiting for your decision in main chat',
    approvalWaitingMainBtn: 'Review in Main Chat',
    approvalKindPermission: 'Tool Approval',
    approvalKindPlan: 'Plan Review',
    approvalKindQuestion: 'Question',
    approvalKindOther: 'Host Confirm',
    approvalActionLabels: {
      command: 'Run Command',
      'file-read': 'Read File',
      'file-write': 'Write File',
      browser: 'Browser Action',
      plugin: 'Plugin Tool',
      tool: 'Tool Call',
    },
    btnOpenDoc: 'Open Doc',
    btnAddMember: '+ Add Member',
    rawLogsOpen: 'Hide raw logs ▾',
    rawLogsClosed: 'View raw logs ▸',
    noRawLogs: 'No raw execution logs recorded yet.',
    addDrawerTitle: 'Add Member / Team Templates',
    addTabSingle: 'Single Role',
    addTabTemplate: 'Templates',
    savedRolesLabel: 'Quick Roles',
    roleNameLabel: 'Role Name',
    roleNamePlaceholder: 'e.g. Reviewer, Designer, QA',
    roleTaskLabel: 'Goal / Responsibilities',
    roleTaskPlaceholder: 'Describe what this member owns in plain language…',
    pickModelBtn: 'Pick Model',
    defaultModelLabel: 'Follow task default',
    saveRoleBtn: 'Save Role',
    submitSingleBtn: 'Add to Session',
    applyTemplateBtn: 'Launch',
    submitting: 'Submitting…',
    centeredToast: 'Canvas centered',
    roleSavedToast: 'Saved to personal role library',
    launchedToast: 'Submitted team request to session',
    noSessionUrl: 'No separate chat link for this node',
    justNow: 'Just now',
    minsAgo: (m) => `${m}m ago`,
    hoursAgo: (h) => `${h}h ago`,
    daysAgo: (d) => `${d}d ago`,
  },
};

const QUICK_LAUNCH_CARDS = {
  'zh-CN': [
    {
      id: 'agile-trio',
      icon: 'workflow',
      name: '研发三人组',
      sub: '开发测试审查',
      roles: [
        { id: 'developer', role: '开发', label: 'developer', prompt: '承接具体功能开发与自测修复，完成后按改动清单和验证结果向主控汇报。' },
        { id: 'tester', role: '测试', label: 'tester', prompt: '独立验证功能闭环与边界异常，编写并运行自动化测试，发现问题给出清晰复现与打回建议。' },
        { id: 'reviewer', role: '审查', label: 'reviewer', prompt: '只读核查代码质量、安全边界与需求一致性，给出明确通过或需修改结论。' },
      ],
    },
    {
      id: 'content-studio',
      icon: 'design',
      name: '内容制作组',
      sub: '策划文案核查',
      roles: [
        { id: 'planner', role: '策划分镜', label: 'planner', prompt: '梳理结构方案与画面定调，给出清晰备选方向供拍板。' },
        { id: 'writer', role: '文案撰写', label: 'writer', prompt: '按确认方向撰写正文、标题与配套说明，保持自然人话风格。' },
        { id: 'checker', role: '逻辑核查', label: 'checker', prompt: '只读复核事实、时间线与细节一致性，标出需修正项或签发通过。' },
      ],
    },
    {
      id: 'doc-review-duo',
      icon: 'doc',
      name: '公文校审组',
      sub: '主笔格式复核',
      roles: [
        { id: 'drafter', role: '材料主笔', label: 'drafter', prompt: '按要求起草或修订正式文档，保留清晰结构与准确数据。' },
        { id: 'proofreader', role: '格式校审', label: 'proofreader', prompt: '逐项核对格式规范、口径一致与算术加总，标出修正项或确认可定稿。' },
      ],
    },
  ],
  en: [
    {
      id: 'agile-trio',
      icon: 'workflow',
      name: 'Dev Trio',
      sub: 'Build · QA · Review',
      roles: [
        { id: 'developer', role: 'Developer', label: 'developer', prompt: 'Implement the feature and verify locally before reporting.' },
        { id: 'tester', role: 'QA Tester', label: 'tester', prompt: 'Independently verify edge cases and automated tests.' },
        { id: 'reviewer', role: 'Reviewer', label: 'reviewer', prompt: 'Read-only review of quality, safety, and requirements.' },
      ],
    },
    {
      id: 'content-studio',
      icon: 'design',
      name: 'Content Team',
      sub: 'Plan · Copy · Fact',
      roles: [
        { id: 'planner', role: 'Planner', label: 'planner', prompt: 'Outline structure and creative direction.' },
        { id: 'writer', role: 'Writer', label: 'writer', prompt: 'Draft clear, natural copy aligned with the approved direction.' },
        { id: 'checker', role: 'Fact Checker', label: 'checker', prompt: 'Verify consistency, facts, and timeline accuracy.' },
      ],
    },
    {
      id: 'doc-review-duo',
      icon: 'doc',
      name: 'Doc Review',
      sub: 'Draft · Proofread',
      roles: [
        { id: 'drafter', role: 'Drafter', label: 'drafter', prompt: 'Draft or revise the document with clear structure.' },
        { id: 'proofreader', role: 'Proofreader', label: 'proofreader', prompt: 'Audit formatting, numbers, and wording consistency.' },
      ],
    },
  ],
};

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function uiIcon(name, size = 13) {
  const icons = {
    fit: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10"/></svg>`,
    plus: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>`,
    close: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6"/></svg>`,
    arrow: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 10.8 10.8 5.2M6 5.2h4.8V10"/></svg>`,
    doc: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="M4 2.2h5.2L12.8 5.8v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10.6a1 1 0 0 1 1-1Z"/><path d="M9 2.2V6h3.8"/><path d="M5.5 9h5M5.5 11.5h3.4"/></svg>`,
    spark: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="3.2" r="1.7"/><circle cx="3.5" cy="12.4" r="1.7"/><circle cx="12.5" cy="12.4" r="1.7"/><path d="M8 4.9v2.4c0 1.3-4.5 1.1-4.5 3.4M8 7.3c0 1.3 4.5 1.1 4.5 3.4"/></svg>`,
    lead: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"><circle cx="8" cy="8" r="2.7"/><path d="M8 2v1.8M8 12.2V14M2 8h1.8M12.2 8H14"/></svg>`,
    design: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.2" y="3" width="11.6" height="10" rx="2"/><path d="M2.2 10.2l3.1-2.7 2.8 2.3 2-1.6 3.7 3"/></svg>`,
    check: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="8" r="5.5"/><path d="m5.5 8.1 1.7 1.7 3.4-3.6"/></svg>`,
    audio: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"><path d="M3 9.2V6.8M6.3 12V4M9.7 10.8V5.2M13 9.2V6.8"/></svg>`,
    ticket: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 5.2a1.2 1.2 0 0 1 1.2-1.2h8.6a1.2 1.2 0 0 1 1.2 1.2v1.6a1.2 1.2 0 0 0 0 2.4v1.6a1.2 1.2 0 0 1-1.2 1.2H3.7a1.2 1.2 0 0 1-1.2-1.2V9.2a1.2 1.2 0 0 0 0-2.4V5.2Z"/><path d="M6.2 6.8h3.6M6.2 9.2h2.4"/></svg>`,
    session: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6.4 9.6 9.6 6.4"/><path d="M5.2 7.2 3.8 8.6a2.3 2.3 0 0 0 3.3 3.3l1.4-1.4"/><path d="M10.8 8.8l1.4-1.4a2.3 2.3 0 0 0-3.3-3.3L7.5 5.5"/></svg>`,
    subagent: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="4.5" cy="4" r="1.5"/><circle cx="4.5" cy="12" r="1.5"/><circle cx="11.5" cy="10.5" r="1.5"/><path d="M4.5 5.5v5M4.5 6.5c0 2 7 1.2 7 2.5"/></svg>`,
    workflow: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/><path d="M7 4.75h2.2a2 2 0 0 1 2 2V9"/></svg>`,
    member: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><circle cx="8" cy="5.4" r="2.4"/><path d="M3.5 13.2a4.7 4.7 0 0 1 9 0"/></svg>`,
    'model-gemini': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M8 1.4c.55 3.7 2.9 6.05 6.6 6.6-3.7.55-6.05 2.9-6.6 6.6-.55-3.7-2.9-6.05-6.6-6.6 3.7-.55 6.05-2.9 6.6-6.6Z"/></svg>`,
    'model-openai': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="2.1"/><path d="M8 1.9v2.3M8 11.8v2.3M2.7 4.9l2 1.2M11.3 9.9l2 1.2M13.3 4.9l-2 1.2M4.7 9.9l-2 1.2"/></svg>`,
    'model-claude': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" aria-hidden="true"><path d="M8 1.8v12.4M1.8 8h12.4M3.7 3.7l8.6 8.6M12.3 3.7l-8.6 8.6"/></svg>`,
    'model-deepseek': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.2 10.1c2.1-4.3 5.9-5.7 11.4-4-1.3 3.4-3.8 5.4-7.4 5.5-1.6.1-3-.4-4-1.5Z"/><circle cx="9.6" cy="7.4" r=".7" fill="currentColor" stroke="none"/></svg>`,
    'model-qwen': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><path d="M8 1.9 13.4 8 8 14.1 2.6 8 8 1.9Z"/><circle cx="8" cy="8" r="1.7"/></svg>`,
    'model-generic': `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4.2" y="4.2" width="7.6" height="7.6" rx="1.6"/><path d="M6.5 2v2.2M9.5 2v2.2M6.5 11.8V14M9.5 11.8V14M2 6.5h2.2M2 9.5h2.2M11.8 6.5H14M11.8 9.5H14"/></svg>`,
    lock: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.8" rx="1.8"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 5 0V7"/></svg>`,
    unlock: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.8" rx="1.8"/><path d="M5.5 7V5.2a2.5 2.5 0 0 1 4.7-1.2"/></svg>`,
    grip: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><circle cx="6" cy="4" r="1.15"/><circle cx="10" cy="4" r="1.15"/><circle cx="6" cy="8" r="1.15"/><circle cx="10" cy="8" r="1.15"/><circle cx="6" cy="12" r="1.15"/><circle cx="10" cy="12" r="1.15"/></svg>`,
    gear: `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="2.2"/><path d="M8 2.2v1.6M8 12.2v1.6M2.2 8h1.6M12.2 8h1.6M3.9 3.9l1.1 1.1M11 11l1.1 1.1M12.1 3.9 11 5M5 11l-1.1 1.1"/></svg>`,
  };
  return icons[name] || '';
}

function renderLightMarkdown(rawText) {
  const safe = esc(String(rawText || '').trim());
  if (!safe) return '';
  const blocks = safe.split(/\n{2,}/);
  return blocks.map((blk) => {
    const lines = blk.split('\n');
    const isList = lines.length > 0 && lines.every((l) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(l));
    const fmtInline = (s) => s
      .replace(/`([^`\n]{1,120})`/g, '<code>$1</code>')
      .replace(/\*\*([^*\n]{1,160})\*\*/g, '<strong>$1</strong>');
    if (isList) {
      return `<ul>${lines.map((l) => `<li>${fmtInline(l.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, ''))}</li>`).join('')}</ul>`;
    }
    return `<p>${lines.map((l) => fmtInline(l)).join('<br>')}</p>`;
  }).join('');
}

const ORDER_STORAGE_PREFIX = 'sidecarStudioFlowOrder:';

function readSavedOrder(sessionKey) {
  if (!sessionKey) return [];
  try {
    const raw = window.localStorage?.getItem(`${ORDER_STORAGE_PREFIX}${sessionKey}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string' && x) : [];
  } catch {
    return [];
  }
}

function writeSavedOrder(sessionKey, ids) {
  if (!sessionKey || !Array.isArray(ids)) return;
  try {
    window.localStorage?.setItem(`${ORDER_STORAGE_PREFIX}${sessionKey}`, JSON.stringify(ids));
  } catch {}
}

function applySavedWorkerOrder(workers, sessionKey) {
  if (!Array.isArray(workers) || workers.length <= 1 || !sessionKey) return workers;
  const saved = readSavedOrder(sessionKey);
  if (saved.length === 0) return workers;
  const rank = new Map(saved.map((id, idx) => [id, idx]));
  return workers
    .map((w, idx) => ({ w, idx, r: rank.has(w.id) ? rank.get(w.id) : 100000 + idx }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.w);
}

function renderModelChip(modelDisplay, extraClass = '') {
  if (!modelDisplay || typeof modelDisplay.name !== 'string' || !modelDisplay.name.trim()) return '';
  const brand = ['gemini', 'openai', 'claude', 'deepseek', 'qwen'].includes(modelDisplay.brand)
    ? modelDisplay.brand
    : 'generic';
  const name = modelDisplay.name.trim();
  return `<span class="wf-model-chip brand-${brand} ${extraClass}" title="${esc(name)}">${uiIcon(`model-${brand}`, 11)}<span>${esc(name)}</span></span>`;
}

function roleIconName(node) {
  if (node?.kind === 'lead') return 'lead';
  if (node?.kind === 'ticket') return 'ticket';
  if (node?.kind === 'session') return 'session';
  if (node?.kind === 'subagent') return 'subagent';
  if (node?.kind === 'workflow' || node?.kind === 'swarm') return 'workflow';
  const text = `${node?.role || ''} ${node?.label || ''}`.toLowerCase();
  if (/(核查|审查|测试|质检|验收|校审|review|qa|test|check|uat)/.test(text)) return 'check';
  if (/(声音|音频|后期|配乐|sound|audio|music)/.test(text)) return 'audio';
  if (/(分镜|视觉|设计|美术|方案|原型|ui|design|board)/.test(text)) return 'design';
  return 'member';
}

function kindBadgeLabel(kind, txt, global=false, depth=0) {
  if (kind === 'partner') return txt.kindPartner;
  if (global && depth===1 && kind!=='worker') return txt.kindMain;
  if (global && kind === 'session') return txt.kindMain;
  if (kind === 'ticket') return txt.kindTicket;
  if (kind === 'session') return txt.kindSession;
  if (kind === 'subagent') return txt.kindSubagent;
  if (kind === 'workflow') return txt.kindWorkflow;
  if (kind === 'swarm') return txt.kindSwarm;
  return txt.kindWorker;
}

const POLL_BACKOFF_MS = [700, 1500, 3000, 6000, 10000];

function formatRoundLabel(count, atLeast, txt) {
  const n = Math.max(1, Number(count || 1));
  return atLeast ? txt.roundBadgeAtLeast(n) : txt.roundBadge(n);
}

function getCalmVisualState(node) {
  if (!node) return 'done';
  if (node.archived) {
    if (node.outcome === 'failed' || node.phase === 'error') return 'error';
    if (node.outcome === 'interrupted' || node.outcome === 'cancelled' || node.phase === 'interrupted') return 'interrupted';
    if (node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected' || node.phase === 'needs_fix') return 'needs_fix';
    return 'done';
  }
  if (node.phase === 'error' || (node.outcome === 'failed' && !['waiting', 'running'].includes(node.phase))) return 'error';
  if (node.phase === 'waiting' || node.runtimeState === 'waiting') return 'waiting';
  if (node.phase === 'running' || node.runtimeState === 'running') return 'running';
  if (node.phase === 'queued' || node.runtimeState === 'queued') return 'queued';
  if (node.phase === 'needs_fix' || node.reviewStatus === 'needs_fix' || node.reviewStatus === 'rejected') return 'needs_fix';
  if (node.phase === 'interrupted' || node.runtimeState === 'interrupted' || node.outcome === 'interrupted' || node.outcome === 'cancelled') return 'interrupted';
  if (node.phase === 'stopped' || node.runtimeState === 'stopped') return node.outcome === 'failed' ? 'error' : 'stopped';
  if (node.isCoordinating) return 'running';
  if (node.phase === 'done' || (node.phase === 'idle' && Number(node.reportCount || 0) > 0 && node.outcome !== 'failed')) return 'done';
  return 'idle';
}

function formatFriendlyTime(tsMs, txt) {
  if (!tsMs || !Number.isFinite(tsMs) || tsMs <= 0) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - tsMs) / 1000));
  if (diffSec < 60) return txt.justNow;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return txt.minsAgo(mins);
  const hours = Math.floor(mins / 60);
  if (hours < 24) return txt.hoursAgo(hours);
  return txt.daysAgo(Math.floor(hours / 24));
}

function formatElapsedDuration(startedAtMs, txt) {
  const base = Number(startedAtMs);
  const elapsedSec = base > 0 && Number.isFinite(base)
    ? Math.max(0, Math.floor((Date.now() - base) / 1000))
    : 0;
  const hrs = Math.floor(elapsedSec / 3600);
  const mins = Math.floor((elapsedSec % 3600) / 60);
  const secs = elapsedSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  const clock = hrs > 0 ? `${hrs}:${pad(mins)}:${pad(secs)}` : `${pad(mins)}:${pad(secs)}`;
  return `${txt.elapsedPrefix || ''}${clock}`;
}

function formatShortDocName(rawPath, maxLen = 14) {
  const base = String(rawPath || '').replace(/\\/g, '/').split('/').filter(Boolean).pop() || '';
  if (!base) return '';
  if (base.length <= maxLen) return base;
  const dot = base.lastIndexOf('.');
  if (dot > 0 && base.length - dot <= 6) {
    const ext = base.slice(dot);
    const stemKeep = Math.max(2, maxLen - ext.length - 1);
    return `${base.slice(0, stemKeep)}…${ext}`;
  }
  return `${base.slice(0, Math.max(3, maxLen - 1))}…`;
}

function measureRelativeBox(el, ancestor) {
  let x = 0;
  let y = 0;
  let cur = el;
  while (cur && cur !== ancestor) {
    x += cur.offsetLeft;
    y += cur.offsetTop;
    cur = cur.offsetParent;
  }
  return { x, y, w: el.offsetWidth, h: el.offsetHeight };
}

export function createFlowViewController({
  stageEl,
  globalOnly = false,
  onOverview,
  taskBtnEl,
  taskLabelEl,
  taskDotEl,
  taskPopEl,
  lockBtnEl,
  refreshBtnEl,
  tabAlertDotEl,
  callTool,
  openLink,
  onOpenDoc,
  onForegroundSession,
  getForegroundSeq,
  onToast,
  getLocale,
}) {
  const uid = `sfw_${Math.random().toString(36).slice(2, 6)}`;
  const snapshotCacheBySession = new Map();
  const feedCacheBySession = new Map();
  const cardElById = new Map();
  const subtreeElById = new Map();
  const manualCollapsedMap = new Map();
  const dismissStore = createDismissStore();
  let leadCardEl = null;
  let lastWireGeometryKey = '';
  let lastWireStyleKey = '';
  let lastOverlayHtml = '';
  let wirePaintCount = 0;
  const state = {
    globalOnly,
    global: globalOnly,
    globalExpanded: new Set(),
    foldedParents: new Set(),
    autoFit: globalOnly,
    active: false,
    sessionId: '',
    selectedSessionId: '',
    workingDir: '',
    snapshot: null,
    loading: false,
    revision: -1,
    sessions: [],
    activeRootSessionId: '',
    taskMenuOpen: false,
    selectedNodeId: null,
    selectedDetail: null,
    traceOpen: false,
    addDrawerOpen: false,
    wrappedDrawerOpen: false,
    mergeTarget: '',
    orderLocked: true,
    feedOpen: false,
    feedSessionId: '',
    feedMeta: null,
    feedData: null,
    feedSignature: '',
    feedLoading: false,
    feedExpandedUsers: new Set(),
    feedExpandedTools: new Set(),
    addTab: 'single',
    teamOptions: null,
    draftRole: '',
    draftPrompt: '',
    draftModelRoute: null,
    submitting: false,
    panX: 0,
    panY: 0,
    scale: 1,
    containerWidth: 400,
    pollTimer: null,
    idleStreak: 0,
    currentPollDelayMs: POLL_BACKOFF_MS[0],
    feedPollTimer: null,
    elapsedTimer: null,
    inFlight: false,
    inFlightPromise: null,
    inFlightForce: false,
    inFlightSid: '',
    feedInFlight: false,
    feedFirstScrollPending: false,
    pendingRefresh: false,
    pendingForce: false,
    pendingRefreshPromise: null,
    interactionDetails: new Map(), // `${companionId}:${ref}` -> { loading, detail, error, errorCode }
    interactionDrafts: new Map(),  // `${companionId}:${ref}` -> { choicesByQ, textByQ, planFeedback, submitting, allowInCindy, inlineError }
    interactionActiveIdx: new Map(), // nodeIdOrSessionId -> number
  };
  let snapshotReqGen = 0;
  let feedGeneration = 0;
  let contextGeneration = 0;
  let detailTimer, detailGeneration = 0;
  let jumping = false;
  const listeners = new AbortController();
  const listen = (target, type, fn, options) =>
    target.addEventListener(type, fn, { ...options, signal: listeners.signal });
  const overview = createOverviewView({state,esc,jumpAttrs,uiIcon,
    roundLabel:n=>formatRoundLabel(n.roundCount,Boolean(n.roundCountAtLeast),tr()),callTool,onToast,render,getLocale,refreshSnapshot,listen,stageEl,clearDetail,watchCanvas});
  function visibleActivity() {
    const raw=state.overview, nodes=currentTiers?.overview?.nodes;
    if (!raw || !nodes) return null;
    // Folded branches display up to two running children in their summary.
    const ids=[...new Set(nodes.flatMap(n=>[n.id,...n.children
      .filter(c=>c.phase==='running' && !c.isCoordinating).slice(0,2).map(c=>c.id)]))];
    return {ids,apply(rows) {
      if (raw!==state.overview || nodes!==currentTiers?.overview?.nodes) return;
      const updates=new Map(rows.map(row=>[row.id,row]));
      let changed=false;
      for (const n of raw.nodes) {
        const row=updates.get(n.id);
        if (row && row.phase===n.phase && row.summary!==n.cardSummary) {
          n.cardSummary=row.summary;
          changed=true;
        }
      }
      if (!changed) return;
      // Preserve focus, drag state, drawers and fold controls on progress ticks.
      const forest=stageEl.querySelector('.wf-global .wf-forest');
      if (!forest) return;
      const byId=new Map(nodes.map(n=>[n.id,n]));
      const en=String(getLocale?.()).startsWith('en');
      for (const n of nodes) for (const item of [n,...n.children]) {
        const row=updates.get(item.id);
        if (row?.phase===item.phase) item.cardSummary=row.summary;
      }
      for (const el of forest.querySelectorAll('[data-node-id]')) {
        const node=byId.get(el.dataset.nodeId);
        if (!node) continue;
        const summary=el.querySelector('.wf-card-summary');
        const text=node.cardSummary || node.humanSummary || node.branchGoal || '';
        if (summary && !node.approvalGroup && summary.textContent!==text) summary.textContent=text;
        const detail=el.querySelector('.wf-branch-detail');
        if (detail) {
          const text=branchSummary(node,en).detail;
          if (detail.textContent!==text) detail.textContent=text;
        }
      }
      forest._rendered=null;
      paintWires(currentTiers,{topologyKey:currentTopologyKey});
      fitChancery();
    }};
  }
  const syncCanvas=sharedCanvas({activity:visibleActivity,callTool,store:dismissStore,key:GLOBAL_KEY,source:globalOnly?'main':'sidebar',
    readOrder:readSavedOrder,writeOrder:writeSavedOrder,render,refresh:()=>overview.read(true),
    visible:()=>state.global && state.active && !document.hidden,
    onError:()=>onToast(overview.t('全局画布同步失败，请刷新重试','Canvas sync failed. Refresh to retry.'))});
  let canvasTimer;
  function watchCanvas() {
    clearInterval(canvasTimer);
    if (!state.global || !state.active || document.hidden) return;
    void syncCanvas();
    canvasTimer=setInterval(()=>syncCanvas(),900);
  }
  function clearDetail() {
    clearTimeout(detailTimer);
    detailGeneration++;
    state.selectedDetail = null;
  }
  function invalidateContext() {
    contextGeneration++;
    snapshotReqGen++;
    state.inFlight = false;
    state.inFlightPromise = null;
    state.inFlightForce = false;
    state.inFlightSid = '';
    state.pendingRefresh = state.pendingForce = false;
    state.pendingRefreshPromise = null;
    state.idleStreak = 0;
    state.currentPollDelayMs = POLL_BACKOFF_MS[0];
    manualCollapsedMap.clear();
    setRefreshSpinning(false);
    lastNodeClick = { id: '', ts: 0 };
    clearDetail();
    closeFeedModal();
    state.activeRootSessionId = '';
  }

  function allTreeWorkers(workers = state.snapshot?.workers) {
    const out = [];
    walkWorkflowTree(workers || [], (n) => out.push(n));
    return out;
  }

  function computeTreeMaxDepth(workers = state.snapshot?.workers) {
    let maxD = 0;
    const visit = (list, d) => {
      if (!Array.isArray(list)) return;
      for (const n of list) {
        if (!n) continue;
        const nd = typeof n.depth === 'number' && n.depth > 0 ? n.depth : d;
        if (nd > maxD) maxD = nd;
        if (Array.isArray(n.children) && n.children.length > 0) visit(n.children, nd + 1);
      }
    };
    visit(workers, 1);
    return maxD;
  }
  let dragSourceId = null;

  function syncLockButtonUi() {
    if (!lockBtnEl) return;
    const txt = tr();
    const unlocked = !state.orderLocked;
    lockBtnEl.classList.toggle('is-unlocked', unlocked);
    lockBtnEl.setAttribute('aria-pressed', unlocked ? 'true' : 'false');
    lockBtnEl.title = unlocked ? txt.lockTipUnlocked : txt.lockTipLocked;
    lockBtnEl.innerHTML = uiIcon(unlocked ? 'unlock' : 'lock', 13);
  }

  function orderSessionKey() {
    return displayedRootSessionId() || state.snapshot?.sessionId || effectiveSessionId() || '';
  }

  function dismissRootKey() {
    if (state.snapshot?.upstreamSession?.mode === 'parent-view' && state.snapshot?.parentSessionId) {
      return state.snapshot.parentSessionId;
    }
    return state.snapshot?.lead?.sessionId || state.snapshot?.sessionId || displayedRootSessionId() || 'default';
  }

  function getProjectedSnapshot() {
    if (!state.snapshot) return null;
    const key = dismissRootKey();
    let snap = state.snapshot;
    if (!snap.isRemote && state.overview?.merges.length && snap.lead) {
      const known = new Set([...allTreeWorkers(snap.workers),...(snap.wrappedWorkers||[])].map(n=>n.sessionId));
      const extra = state.overview.nodes.filter(n=>!known.has(n.sessionId) && n.sessionId!==snap.lead.sessionId &&
        overview.mergeFor(n.sessionId)?.rows.some(r=>r.source===snap.lead.sessionId));
      if (extra.length) snap={...snap,workers:[...snap.workers,...extra]};
    }
    const res = dismissStore.applyToSnapshot(key, snap, { manualCollapsedMap });
    return res.snapshot;
  }

  let manualGeneration=0;
  async function manualRefresh() {
    const gen=++manualGeneration;
    const stop=()=>{if (gen===manualGeneration) setRefreshSpinning(false);};
    const feedbackTimer=setTimeout(stop,1200);
    setRefreshSpinning(true);
    try {
      // Manual feedback tracks this request only, never chained invalidations.
      if (state.global) await overview.read(true);
      else await refreshSnapshot(true);
    } finally {
      clearTimeout(feedbackTimer);
      stop();
    }
  }
  function setRefreshSpinning(spinning) {
    if (refreshBtnEl) refreshBtnEl.classList.toggle('is-spinning', Boolean(spinning));
  }

  function cacheSnapshotFor(sid, snapshot, revision) {
    if (!sid || !snapshot) return;
    snapshotCacheBySession.set(sid, { snapshot, revision });
    if (snapshotCacheBySession.size > 24) {
      const oldest = snapshotCacheBySession.keys().next().value;
      snapshotCacheBySession.delete(oldest);
    }
  }

  function restoreCachedSnapshot(sid) {
    const hit = sid ? snapshotCacheBySession.get(sid) : null;
    if (hit && hit.snapshot) {
      state.snapshot = hit.snapshot;
      state.revision = hit.revision ?? -1;
      state.loading = false;
      return true;
    }
    state.snapshot = null;
    state.revision = -1;
    return false;
  }

  function tr() {
    const loc = typeof getLocale === 'function' ? getLocale() : 'zh-CN';
    return String(loc || '').toLowerCase().startsWith('en') ? FLOW_TEXT.en : FLOW_TEXT['zh-CN'];
  }

  function effectiveSessionId() {
    return state.selectedSessionId || state.sessionId || '';
  }

  function displayedRootSessionId() {
    if (state.snapshot?.upstreamSession?.mode === 'parent-view' && state.snapshot?.parentSessionId) {
      return state.snapshot.parentSessionId;
    }
    if (state.activeRootSessionId) return state.activeRootSessionId;
    return effectiveSessionId();
  }

  function updateHeaderIndicators(projectedSnap = null) {
    const txt = tr();
    const snap = projectedSnap || getProjectedSnapshot() || state.snapshot;
    const allWorkers = allTreeWorkers(snap?.workers);
    const activeWaitingCnt = allWorkers.length > 0
      ? allWorkers.filter((w) => !w.archived && (getCalmVisualState(w) === 'waiting' || (Array.isArray(w.pendingInteractions) && w.pendingInteractions.length > 0))).length
      : (Array.isArray(snap?.workers) ? 0 : Number(snap?.stats?.treeWaitingNodes ?? snap?.stats?.waitingWorkers ?? 0));
    if (tabAlertDotEl) tabAlertDotEl.hidden = activeWaitingCnt <= 0;

    if (taskLabelEl) {
      const rootId = displayedRootSessionId();
      const title = (snap?.upstreamSession?.mode === 'parent-view' && snap?.lead?.title)
        || snap?.lead?.title
        || state.sessions.find((s) => s.id === rootId)?.title
        || txt.currentTask;
      const maxTitleChars = (state.containerWidth || 400) >= 600 ? 24 : 14;
      taskLabelEl.textContent = title.length > maxTitleChars ? `${title.slice(0, maxTitleChars)}…` : title;
      if (taskBtnEl) taskBtnEl.title = title;
    }
    if (taskDotEl) {
      const isRemote = Boolean(snap?.isRemote || displayedRootSessionId().includes('::'));
      taskDotEl.classList.toggle('remote', isRemote);
    }
  }

  function renderTaskPopover() {
    if (!taskPopEl) return;
    taskPopEl.hidden = !state.taskMenuOpen;
    if (taskBtnEl) taskBtnEl.setAttribute('aria-expanded', state.taskMenuOpen ? 'true' : 'false');
    if (!state.taskMenuOpen) return;

    const txt = tr();
    const curRootId = displayedRootSessionId();
    const items = state.sessions;

    taskPopEl.innerHTML = `
      <div class="flow-pop-head">${esc(txt.switchTaskTitle)}</div>
      <div class="flow-pop-list">
        ${items.length > 0 ? items.map((s) => {
          const childCnt = Number(s.activeChildCount || 0);
          const badge = childCnt > 0
            ? `<span class="flow-pop-badge">${esc(txt.collabCountTag(childCnt))}</span>`
            : (s.pendingCount && !(s.isPartner && ['running','queued'].includes(s.phase))) || s.phase==='waiting'
              ? `<span class="flow-pop-badge pending">${esc(overview.t('待处理','Pending'))}</span>`
              : ['running','queued'].includes(s.phase) || s.section==='working'
                ? `<span class="flow-pop-badge">${esc(overview.t('进行中','Working'))}</span>` : '';
          return `
            <button type="button" class="flow-pop-item ${s.id === curRootId ? 'active' : ''}" data-flow-action="pick-session" data-session-id="${esc(s.id)}" data-working-dir="${esc(s.workingDir || '')}">
              <div class="flow-pop-main">
                ${s.isPartner ? `<span class="flow-pop-badge partner">${esc(overview.t('伙伴','Partner'))}</span>` : ''}
                <div class="flow-pop-title">${esc(s.title)}</div>
                ${badge}
              </div>
              <span class="flow-dev-chip ${s.isLocal ? '' : 'remote'}">${esc(s.isLocal ? txt.localDev : (s.deviceName || 'Remote'))}</span>
            </button>
          `;
        }).join('') : `<div class="flow-pop-empty">${esc(txt.emptySessions)}</div>`}
      </div>
    `;
  }

  function statusBadgeLabel(vState, node = null) {
    const txt = tr();
    const isPromotedCoord = Boolean(node?.isCoordinating && (!node?.ownPhase || ['done', 'idle'].includes(node.ownPhase)));
    if (state.global && ['idle','done'].includes(vState)) {
      if (node?.inbox || node?.attention || node?.unread || node?.hasPendingTasks || node?.section==='needs_attention')
        return vState==='done' && node?.inbox ? overview.t('已交付 · 待处理','Delivered · Pending') : overview.t('待处理','Pending');
      if (node?.section==='working') return overview.t('进行中','Working');
    }
    if (vState === 'running') return node?.isCoordinating ? txt.statusCoordinating : txt.statusRun;
    if (vState === 'queued') return isPromotedCoord ? txt.statusCoordQueued : txt.statusQueued;
    if (vState === 'waiting') return isPromotedCoord ? txt.statusCoordWait : txt.statusWait;
    if (vState === 'needs_fix') return isPromotedCoord ? txt.statusCoordNeedsFix : (node?.reviewStatus === 'rejected' ? txt.statusRejected : txt.statusNeedsFix);
    if (vState === 'interrupted') return isPromotedCoord ? txt.statusCoordInterrupted : (node?.outcome === 'cancelled' ? txt.statusCancelled : txt.statusInterrupted);
    if (vState === 'stopped') return txt.statusStopped;
    if (vState === 'error') return isPromotedCoord ? txt.statusCoordErr : txt.statusErr;
    if (vState === 'done') return node?.needsWrapUp ? txt.statusWrapUp : txt.statusDone;
    return txt.statusIdle;
  }

  function interactionKey(companionId, ref) {
    return `${companionId || ''}::${ref || ''}`;
  }

  function getInteractionDraft(key) {
    let draft = state.interactionDrafts.get(key);
    if (!draft) {
      draft = {
        choicesByQ: new Map(),
        textByQ: new Map(),
        planFeedback: '',
        submitting: false,
        allowInCindy: false,
        inlineError: '',
      };
      state.interactionDrafts.set(key, draft);
    }
    return draft;
  }

  function getPendingInteractionsFor(node, extraSource = null) {
    const fromExtra = Array.isArray(extraSource?.pendingInteractions) ? extraSource.pendingInteractions : [];
    const fromNode = Array.isArray(node?.pendingInteractions) ? node.pendingInteractions : [];
    // A worker-detail lookup can include the entire companion's approval inbox.
    // It must not override explicit grouping or reattach shared refs to a chat.
    const grouped = state.overview?.nodes.filter(n=>n.approvalGroup) || [];
    if (node?.approvalGroup) return fromNode;
    const merged = (fromExtra.length > 0 && !state.global ? fromExtra : fromNode)
      .filter(x=>!grouped.some(g=>g.pendingInteractions.some(y=>x?.companionId===y.companionId && x.ref===y.ref)));
    return merged.filter((it) => it && it.companionId && it.ref);
  }

  function removeInteractionLocally(companionId, interactionRef) {
    const key = interactionKey(companionId, interactionRef);
    state.interactionDetails.delete(key);
    state.interactionDrafts.delete(key);
    const pruneArr = (arr) => (Array.isArray(arr) ? arr.filter((x) => !(x.companionId === companionId && x.ref === interactionRef)) : arr);
    for (const n of state.overview?.nodes || []) n.pendingInteractions=pruneArr(n.pendingInteractions);
    if (state.snapshot) {
      if (state.snapshot.lead) {
        const nextLeadInts = pruneArr(state.snapshot.lead.pendingInteractions);
        state.snapshot.lead = { ...state.snapshot.lead, pendingInteractions: nextLeadInts };
      }
      if (Array.isArray(state.snapshot.workers)) {
        const pruneTree = (list) => list.map((w) => {
          const nextInts = pruneArr(w.pendingInteractions);
          const nextKids = Array.isArray(w.children) ? pruneTree(w.children) : w.children;
          const intsChanged = Array.isArray(w.pendingInteractions) && nextInts.length !== w.pendingInteractions.length;
          if (intsChanged || nextKids !== w.children) {
            return {
              ...w,
              ...(intsChanged ? {
                pendingInteractions: nextInts,
                phase: nextInts.length === 0 && w.phase === 'waiting' ? (w.archived ? 'done' : 'running') : w.phase,
              } : {}),
              ...(nextKids !== w.children ? { children: nextKids } : {}),
            };
          }
          return w;
        });
        state.snapshot.workers = pruneTree(state.snapshot.workers);
      }
    }
    if (state.selectedDetail && Array.isArray(state.selectedDetail.pendingInteractions)) {
      state.selectedDetail = {
        ...state.selectedDetail,
        pendingInteractions: pruneArr(state.selectedDetail.pendingInteractions),
      };
    }
    if (state.feedData && Array.isArray(state.feedData.pendingInteractions)) {
      const nextFeedInts = pruneArr(state.feedData.pendingInteractions);
      state.feedData = {
        ...state.feedData,
        pendingInteractions: nextFeedInts,
        phase: nextFeedInts.length === 0 && state.feedData.phase === 'waiting' ? (state.feedData.archived ? 'done' : 'running') : state.feedData.phase,
      };
    }
  }

  async function loadInteractionDetail(item, force = false) {
    const companionId = item?.companionId || '';
    const ref = item?.ref || item?.interactionRef || '';
    if (!companionId || !ref) return;
    const key = interactionKey(companionId, ref);
    const existing = state.interactionDetails.get(key);
    if (!force && existing && (existing.loading || existing.detail || existing.errorCode === 'PERMISSION_DENIED')) {
      return;
    }
    if (item.kind === 'other' && !force) {
      state.interactionDetails.set(key, {
        loading: false,
        detail: { companionId, interactionRef: ref, kind: 'other', title: item.title || null },
        error: '',
        errorCode: '',
      });
      render();
      return;
    }
    state.interactionDetails.set(key, { loading: true, detail: existing?.detail || null, error: '', errorCode: '' });
    render();
    try {
      const res = await callTool('flow_interaction_detail', {
        companionId,
        interactionRef: ref,
        locale: typeof getLocale === 'function' ? getLocale() : 'zh-CN',
      });
      if (res?.ok && res.interaction) {
        state.interactionDetails.set(key, { loading: false, detail: res.interaction, error: '', errorCode: '' });
      } else if (res?.errorCode === 'TARGET_UNAVAILABLE' || res?.cleared) {
        removeInteractionLocally(companionId, ref);
        onToast(res.message || tr().approvalOtherFallback);
        void refreshSnapshot(true);
      } else {
        state.interactionDetails.set(key, {
          loading: false,
          detail: null,
          error: res?.message || tr().approvalOtherFallback,
          errorCode: res?.errorCode || 'ERROR',
        });
      }
    } catch (err) {
      state.interactionDetails.set(key, {
        loading: false,
        detail: null,
        error: err instanceof Error ? err.message : tr().approvalOtherFallback,
        errorCode: 'ERROR',
      });
    }
    render();
  }

  function ensureNodeInteractionsLoaded(node, extraSource = null) {
    const items = getPendingInteractionsFor(node, extraSource);
    if (items.length === 0) return;
    const ownerKey = node?.id || node?.sessionId || extraSource?.sessionId || 'active';
    const rawIdx = Number(state.interactionActiveIdx.get(ownerKey) || 0);
    const idx = Math.min(Math.max(0, rawIdx), items.length - 1);
    void loadInteractionDetail(items[idx], false);
  }

  function renderApprovalBlock(node, { inModal = false, extraSource = null, sessionUrl = '' } = {}) {
    if (node?.archived || extraSource?.archived) return '';
    const txt = tr();
    const items = getPendingInteractionsFor(node, extraSource);
    const vState = node ? getCalmVisualState(node) : 'idle';
    const isWaiting = vState === 'waiting' || extraSource?.phase === 'waiting';

    if (items.length === 0) {
      if (!isWaiting || node?.groupedApproval) return '';
      const qText = extraSource?.pendingQuestion || node?.pendingQuestion || node?.cardSummary || node?.humanSummary || '';
      const targetUrl = sessionUrl || node?.sessionUrl || '';
      return `
        <div class="wf-approval-card is-waiting-fallback ${inModal ? 'is-in-modal' : ''}" data-flow-stop="1">
          <div class="wf-approval-head">
            <span class="wf-approval-badge">${esc(txt.approveSealText)}</span>
            <span class="wf-approval-title">${esc(txt.approvalWaitingMainTitle)}</span>
          </div>
          ${qText ? `<div class="wf-approval-desc">${esc(qText)}</div>` : ''}
          ${targetUrl && !workerHere(node) ? `
            <div class="wf-approval-actions">
              <button type="button" class="flow-act-btn primary warn-act" ${jumpAttrs(node, targetUrl)}>
                <span>${esc(txt.approvalWaitingMainBtn)}</span>
                ${uiIcon('arrow', 12)}
              </button>
            </div>
          ` : ''}
        </div>
      `;
    }

    const ownerKey = node?.id || node?.sessionId || extraSource?.sessionId || 'active';
    const rawIdx = Number(state.interactionActiveIdx.get(ownerKey) || 0);
    const activeIdx = Math.min(Math.max(0, rawIdx), items.length - 1);
    const activeItem = items[activeIdx];
    const key = interactionKey(activeItem.companionId, activeItem.ref);
    const entry = state.interactionDetails.get(key) || { loading: true, detail: null, error: '', errorCode: '' };
    const draft = getInteractionDraft(key);
    const detail = entry.detail;
    const kind = detail?.kind || activeItem.kind || 'other';
    const kindTag = kind === 'permission'
      ? txt.approvalKindPermission
      : (kind === 'plan' ? txt.approvalKindPlan : (kind === 'question' ? txt.approvalKindQuestion : txt.approvalKindOther));

    let bodyHtml = '';
    if (entry.loading && !detail) {
      bodyHtml = `<div class="wf-approval-loading">${esc(txt.approvalLoading)}</div>`;
    } else if (entry.error && !detail) {
      bodyHtml = `
        <div class="wf-approval-error">
          <span>${esc(entry.error)}</span>
          ${entry.errorCode !== 'PERMISSION_DENIED' ? `
            <button type="button" class="wf-approval-mini-btn" data-flow-action="interaction-retry" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}">${esc(txt.approvalRetry)}</button>
          ` : ''}
        </div>
      `;
    } else if (kind === 'permission') {
      const actionLabel = txt.approvalActionLabels?.[detail?.action] || txt.approvalActionLabels?.tool || '工具调用';
      const allowHere = detail?.allowHere === true && !draft.allowInCindy;
      const metaLine = [detail?.tool, detail?.subject].filter(Boolean).join(' · ');
      bodyHtml = `
        <div class="wf-approval-meta-row">
          <span class="wf-approval-action-chip">${esc(actionLabel)}</span>
          ${metaLine ? `<span class="wf-approval-subject">${esc(metaLine)}</span>` : ''}
        </div>
        ${detail?.preview ? `<pre class="wf-approval-preview">${esc(detail.preview)}</pre>` : ''}
        ${draft.inlineError ? `<div class="wf-approval-inline-err">${esc(draft.inlineError)}</div>` : ''}
        <div class="wf-approval-actions">
          ${allowHere ? `
            <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-allow" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" data-interaction-kind="permission" ${draft.submitting ? 'disabled' : ''}>
              <span>${esc(draft.submitting ? txt.submitting : txt.approvalAllowBtn)}</span>
            </button>
          ` : `
            <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-open-cindy" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" ${draft.submitting ? 'disabled' : ''}>
              <span>${esc(txt.approvalAllowInCindyBtn)}</span>
              ${uiIcon('arrow', 12)}
            </button>
          `}
          <button type="button" class="flow-act-btn" data-flow-action="interaction-deny" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" data-interaction-kind="permission" ${draft.submitting ? 'disabled' : ''}>
            <span>${esc(txt.approvalDenyBtn)}</span>
          </button>
        </div>
      `;
    } else if (kind === 'plan') {
      const allowHere = detail?.allowHere === true && !draft.allowInCindy;
      bodyHtml = `
        ${detail?.plan ? `<div class="wf-approval-plan-box">${renderLightMarkdown(detail.plan)}</div>` : ''}
        ${detail?.truncated ? `<div class="wf-approval-hint">${esc(txt.approvalPlanTruncated)}</div>` : ''}
        <input type="text" class="wf-approval-input" data-flow-field="plan-feedback" data-interaction-key="${esc(key)}" value="${esc(draft.planFeedback || '')}" placeholder="${esc(txt.approvalPlanFeedbackPh)}" ${draft.submitting ? 'disabled' : ''}>
        ${draft.inlineError ? `<div class="wf-approval-inline-err">${esc(draft.inlineError)}</div>` : ''}
        <div class="wf-approval-actions">
          ${allowHere ? `
            <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-allow" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" data-interaction-kind="plan" ${draft.submitting ? 'disabled' : ''}>
              <span>${esc(draft.submitting ? txt.submitting : txt.approvalPlanApproveBtn)}</span>
            </button>
          ` : `
            <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-open-cindy" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" ${draft.submitting ? 'disabled' : ''}>
              <span>${esc(txt.approvalPlanInCindyBtn)}</span>
              ${uiIcon('arrow', 12)}
            </button>
          `}
          <button type="button" class="flow-act-btn" data-flow-action="interaction-deny" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" data-interaction-kind="plan" ${draft.submitting ? 'disabled' : ''}>
            <span>${esc(txt.approvalPlanDenyBtn)}</span>
          </button>
        </div>
      `;
    } else if (kind === 'question') {
      const qs = Array.isArray(detail?.questions) ? detail.questions : [];
      bodyHtml = `
        <div class="wf-approval-questions">
          ${qs.map((q, qIdx) => {
            const picked = draft.choicesByQ.get(qIdx) || new Set();
            const customVal = draft.textByQ.get(qIdx) || '';
            return `
              <div class="wf-approval-q-block">
                ${q.header ? `<div class="wf-approval-q-header">${esc(q.header)}</div>` : ''}
                <div class="wf-approval-q-text">${esc(q.question || activeItem.title || '')}</div>
                ${Array.isArray(q.options) && q.options.length > 0 ? `
                  <div class="wf-approval-options">
                    ${q.options.map((opt) => {
                      const isSel = picked.has(opt.label);
                      return `
                        <button type="button" class="wf-approval-opt ${isSel ? 'is-picked' : ''}" data-flow-action="interaction-toggle-opt" data-interaction-key="${esc(key)}" data-q-idx="${qIdx}" data-multi="${q.multiSelect ? '1' : '0'}" data-opt-label="${esc(opt.label)}" ${draft.submitting ? 'disabled' : ''}>
                          <span class="wf-approval-opt-mark" aria-hidden="true">${q.multiSelect ? (isSel ? '☑' : '☐') : (isSel ? '●' : '○')}</span>
                          <span class="wf-approval-opt-body">
                            <span class="wf-approval-opt-label">${esc(opt.label)}</span>
                            ${opt.description ? `<span class="wf-approval-opt-desc">${esc(opt.description)}</span>` : ''}
                          </span>
                        </button>
                      `;
                    }).join('')}
                  </div>
                ` : ''}
                <input type="text" class="wf-approval-input" data-flow-field="question-text" data-interaction-key="${esc(key)}" data-q-idx="${qIdx}" value="${esc(customVal)}" placeholder="${esc(txt.approvalQuestionCustomPh)}" ${draft.submitting ? 'disabled' : ''}>
              </div>
            `;
          }).join('')}
        </div>
        ${draft.inlineError ? `<div class="wf-approval-inline-err">${esc(draft.inlineError)}</div>` : ''}
        <div class="wf-approval-actions">
          <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-submit-question" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" ${draft.submitting ? 'disabled' : ''}>
            <span>${esc(draft.submitting ? txt.submitting : txt.approvalSubmitAnswerBtn)}</span>
          </button>
        </div>
      `;
    } else {
      bodyHtml = `
        <div class="wf-approval-desc">${esc(detail?.title || activeItem.title || txt.approvalOtherFallback)}</div>
        <div class="wf-approval-actions">
          <button type="button" class="flow-act-btn primary warn-act" data-flow-action="interaction-open-cindy" data-companion-id="${esc(activeItem.companionId)}" data-interaction-ref="${esc(activeItem.ref)}" ${draft.submitting ? 'disabled' : ''}>
            <span>${esc(txt.approvalOpenCindyBtn)}</span>
            ${uiIcon('arrow', 12)}
          </button>
        </div>
      `;
    }

    return `
      <div class="wf-approval-card ${inModal ? 'is-in-modal' : ''}" data-flow-stop="1" data-interaction-kind="${esc(kind)}">
        <div class="wf-approval-head">
          <span class="wf-approval-badge">${esc(txt.approveSealText)}</span>
          <span class="wf-approval-title">${esc(txt.approvalHeading)}</span>
          <span class="wf-approval-kind-chip">${esc(kindTag)}</span>
          ${items.length > 1 ? `
            <div class="wf-approval-pager">
              ${items.map((_, i) => `
                <button type="button" class="wf-approval-page-btn ${i === activeIdx ? 'active' : ''}" data-flow-action="interaction-switch" data-owner-key="${esc(ownerKey)}" data-idx="${i}" data-companion-id="${esc(items[i].companionId)}" data-interaction-ref="${esc(items[i].ref)}">${i + 1}</button>
              `).join('')}
            </div>
          ` : ''}
        </div>
        ${bodyHtml}
      </div>
    `;
  }

  function computeSubtreeToggleProps(node, txt) {
    const children = Array.isArray(node?.children) ? node.children : [];
    if (children.length === 0) return null;
    const expanded = state.global ? state.globalExpanded.has(node.id) : isSubtreeExpanded(node, manualCollapsedMap);
    const dc = node.descendantCounts || (() => {
      const sub = [];
      walkWorkflowTree(children, (n) => sub.push(n));
      const c = { running: 0, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, total: sub.length };
      for (const n of sub) {
        const vs = getCalmVisualState(n);
        if (vs === 'running') c.running += 1;
        else if (vs === 'waiting') c.waiting += 1;
        else if (vs === 'queued') c.queued += 1;
        else if (vs === 'error') c.failed += 1;
        else if (vs === 'needs_fix') c.needsFix += 1;
        else if (vs === 'interrupted') c.interrupted += 1;
        else if (vs === 'stopped') c.stopped += 1;
        else if (vs === 'done') c.done += 1;
      }
      return c;
    })();
    const isEn = String(typeof getLocale === 'function' ? getLocale() : 'zh-CN').toLowerCase().startsWith('en');
    const total = Math.max(children.length, Number(dc.total || 0));
    const segs = [];
    if ((dc.running || 0) > 0) segs.push(isEn ? `${dc.running} active` : `${dc.running} 推进中`);
    if ((dc.waiting || 0) > 0) segs.push(isEn ? `${dc.waiting} review` : `${dc.waiting} 待确认`);
    if ((dc.queued || 0) > 0) segs.push(isEn ? `${dc.queued} queued` : `${dc.queued} 排队`);
    if ((dc.failed || 0) > 0) segs.push(isEn ? `${dc.failed} failed` : `${dc.failed} 失败`);
    if ((dc.needsFix || 0) > 0) segs.push(isEn ? `${dc.needsFix} fix` : `${dc.needsFix} 待返修`);
    if (segs.length === 0 && (dc.done || 0) >= total && total > 0) {
      segs.push(txt.subtreeAllDone);
    }
    if (state.global) {
      const {label,detail,live,kinds,suffix}=branchSummary(node,isEn);
      const toneCls=dc.failed?'has-error':dc.waiting?'has-attention':live?'has-live':'';
      return {label,detail,units:isEn?null:[kinds,suffix].filter(Boolean),toneCls,expanded,caret:expanded?'▾':'▸',
        tip:expanded?overview.t('收起分支','Collapse branches'):overview.t('展开各路详情','Expand branches'),
        key:expanded+'|'+label+'|'+detail};
    }
    const label = segs.length > 0 ? `${txt.subtreePrefix(total)} · ${segs.slice(0, state.global ? 3 : 2).join(' · ')}` : txt.subtreePrefix(total);
    const toneCls = (dc.failed || 0) > 0 || (dc.needsFix || 0) > 0
      ? 'has-error'
      : ((dc.waiting || 0) > 0 ? 'has-attention' : ((dc.running || 0) > 0 || (dc.queued || 0) > 0 ? 'has-live' : ''));
    return {
      expanded,
      caret: expanded ? '▾' : '▸',
      label,
      toneCls,
      tip: expanded ? txt.subtreeCollapseTip : txt.subtreeExpandTip,
      key: `${expanded ? 1 : 0}|${toneCls}|${label}`,
    };
  }

  const displayName = node => workerName(node,getLocale?.());
  const nameTip = node => node.kind==='worker' && node.title ? node.title : displayName(node);

  function renderMemberCard(node, hasBottomPort, isNarrow) {
    const txt = tr();
    const vState = getCalmVisualState(node);
    const pendingList = node.archived ? [] : (Array.isArray(node.pendingInteractions) ? node.pendingInteractions : []);
    const isPromotedWaitingOnly = Boolean(node.isCoordinating && node.ownPhase && node.ownPhase !== 'waiting' && pendingList.length === 0);
    const hasApproval = !node.archived && (pendingList.length > 0 || (vState === 'waiting' && !isPromotedWaitingOnly && !node.groupedApproval));
    // Only the global root pill is promoted. Keep pending approval controls
    // and the drawer tied to this session's own state.
    const visualState = node.activeBranch ? 'running' : hasApproval ? 'waiting' : vState;
    const selected = state.selectedNodeId === node.id;
    const summary = node.approvalGroup
      ? overview.t('多个对话共用此伙伴，按伙伴汇总待拍板事项。','Requests across this companion’s chats.')
      : node.cardSummary || node.humanSummary || node.shortStatus || '';
    const progress=summary || (state.global ? node.branchGoal || '' : '');
    const isRunning = visualState === 'running';
    const startedAt = Number(node.startedAt || node.lastActivityAt || 0) || Date.now();
    const relTime = formatFriendlyTime(node.lastActivityAt, txt);
    const roundCount = Math.max(1, Number(node.roundCount || node.dispatchCount || 1));
    const roundText = formatRoundLabel(roundCount, Boolean(node.roundCountAtLeast), txt);
    const kindTag = node.approvalGroup ? overview.t('伙伴待拍板','Companion requests') : kindBadgeLabel(node.kind, txt, state.global, node.depth);
    const sUrl = node.sessionUrl || '';
    const sId = node.sessionId || '';
    const unlocked = !state.orderLocked && (!node.depth || node.depth <= 1) && !currentTiers?.isDeepTree;
    const sealText = pendingList.length > 1 ? String(pendingList.length) : txt.approveSealText;
    const depthNum = Number(node.depth || 1);
    const subToggle = computeSubtreeToggleProps(node, txt);

    const iconName = roleIconName(node);
    const pillCls = `wf-state-pill state-${visualState} ${node.needsWrapUp ? 'is-wrapup' : ''} ${node.isCoordinating && visualState === 'running' ? 'is-coordinating' : ''}`.replace(/\s+/g, ' ').trim();
    const pillLabel = statusBadgeLabel(visualState, node);
    const pillKey = `${pillCls}|${isRunning ? 1 : 0}|${pillLabel}`;
    const tagKey = [
      node.kind || 'worker',
      kindTag,
      !state.global && depthNum >= 2 ? `L${depthNum}` : '',
      node.isCurrentSession ? '1' : '0',
      node.archived ? '1' : '0',
      node.modelDisplay ? `${node.modelDisplay.brand}:${node.modelDisplay.name}` : '',
    ].join('|');

    return `
      <article class="wf-card state-${visualState} ${node.kind==='partner' ? 'is-partner' : ''} ${hasApproval ? 'has-approval-seal' : ''} ${selected ? 'is-selected' : ''} ${node.isCurrentSession ? 'is-current' : ''} ${unlocked ? 'is-reorderable' : ''}" data-flow-card="1" data-flow-action="select-node" data-node-id="${esc(node.id)}" data-depth="${depthNum}" ${unlocked ? 'draggable="true"' : ''} ${sId ? `data-feed-session="${esc(sId)}"` : ''} ${sUrl ? `data-session-url="${esc(sUrl)}"` : ''} ${!unlocked && (sId || sUrl) ? `title="${esc(txt.cardDblTip)}"` : ''}>
        ${hasApproval ? `
          <button type="button" class="wf-approve-seal" data-flow-action="open-approval" data-approval-node-id="${esc(node.id)}" title="${esc(txt.approveSealTip)}" aria-label="${esc(txt.approveSealTip)}">
            <span class="wf-approve-seal-label">${esc(sealText)}</span>
          </button>
        ` : ''}
        ${isRunning ? '<span class="wf-running-bar" aria-hidden="true"></span>' : ''}
        <span class="wf-port wf-port-top state-${visualState}" aria-hidden="true"></span>
        ${hasBottomPort ? `<span class="wf-port wf-port-bottom state-${visualState}" aria-hidden="true"></span>` : ''}
        <div class="wf-card-head">
          <div class="wf-card-identity">
            ${unlocked ? `<span class="wf-drag-grip" aria-hidden="true">${uiIcon('grip', 12)}</span>` : ''}
            <span class="wf-role-icon state-${visualState}" data-icon-name="${esc(iconName)}">${uiIcon(iconName, 13)}</span>
            <h4 class="wf-role-name" title="${esc(nameTip(node))}">${esc(displayName(node))}</h4>
          </div>
          ${hasApproval && !node.activeBranch ? '' : `
            <span class="${pillCls}" data-pill-key="${esc(pillKey)}">
              ${isRunning ? '<span class="wf-live-dot"></span>' : ''}
              ${esc(pillLabel)}
            </span>
          `}
        </div>
        <div class="wf-card-tags" data-tag-key="${esc(tagKey)}">
          ${!state.global && depthNum >= 2 ? `<span class="wf-depth-chip">L${depthNum}</span>` : ''}
          <span class="wf-kind-chip kind-${esc(node.kind || 'worker')}">${esc(kindTag)}</span>
          ${node.isCurrentSession ? `<span class="wf-current-chip">${esc(txt.tagCurrent)}</span>` : ''}
          ${node.archived ? `<span class="wf-archived-chip">${esc(txt.tagArchived)}</span>` : ''}
          ${renderModelChip(node.modelDisplay)}
        </div>
        <p class="wf-card-summary">${esc(progress)}</p>
        ${subToggle ? `
          <button type="button" class="wf-subtree-toggle ${subToggle.toneCls}" data-flow-action="toggle-subtree" data-toggle-node-id="${esc(node.id)}" data-flow-stop="1" data-toggle-key="${esc(subToggle.key)}" aria-expanded="${subToggle.expanded ? 'true' : 'false'}" title="${esc(subToggle.tip)}">
            <span class="wf-subtree-caret" aria-hidden="true">${subToggle.caret}</span>
            <span class="wf-subtree-toggle-text">${subToggle.units
              ? subToggle.units.map(text=>`<span class="wf-branch-unit">${esc(text)}</span>`).join('<wbr>')
              : esc(subToggle.label)}${subToggle.detail ?
                `<span class="wf-branch-detail">${esc(subToggle.detail)}</span>` : ''}</span>
          </button>
        ` : ''}
        <div class="wf-card-foot">
          <div class="wf-foot-meta">
            ${isRunning
              ? `<span class="wf-elapsed-live" data-started-at="${startedAt}">${esc(formatElapsedDuration(startedAt, txt))}</span>`
              : (relTime ? `<span class="wf-rel-time">${esc(relTime)}</span>` : '')
            }
            <span class="wf-meta-pill">${esc(roundText)}</span>
          </div>
          <div class="wf-foot-right">
            <span class="wf-foot-more">${esc(txt.detailLink)}</span>
          </div>
        </div>
      </article>
    `;
  }

  function computeLeadViewProps(lead, tiers) {
    const txt = tr();
    const workers = tiers.isDeepTree
      ? allTreeWorkers(tiers.primaryWorkers)
      : [...tiers.primaryWorkers, ...tiers.reviewWorkers];
    const maxDepth = tiers.isDeepTree
      ? Math.max(Number(lead?.maxDepth || 0), computeTreeMaxDepth(tiers.primaryWorkers))
      : 1;
    // Exclude promoted intermediate coordinators (ownPhase done/idle) from leaf status counts so we never double-count or falsely count them as delivered
    const states = workers
      .filter((w) => !(w.isCoordinating && (!w.ownPhase || ['done', 'idle'].includes(w.ownPhase))))
      .map((w) => ({ w, vs: getCalmVisualState(w) }));
    const running = states.filter(({ vs }) => vs === 'running').length;
    const queued = states.filter(({ vs }) => vs === 'queued').length;
    const waiting = states.filter(({ w, vs }) => !w.archived && (vs === 'waiting' || (Array.isArray(w.pendingInteractions) && w.pendingInteractions.length > 0))).length;
    const needsFix = states.filter(({ vs }) => vs === 'needs_fix').length;
    const failed = states.filter(({ vs }) => vs === 'error').length;
    const interrupted = states.filter(({ vs }) => vs === 'interrupted' || vs === 'stopped').length;
    const wrapUp = states.filter(({ w, vs }) => w.needsWrapUp && vs === 'done').length;
    const done = states.filter(({ w, vs }) => !w.needsWrapUp && vs === 'done').length;
    const leadPending = Array.isArray(lead.pendingInteractions) ? lead.pendingInteractions : [];
    const leadHasApproval = leadPending.length > 0 || (lead.phase === 'waiting' && (!lead.ownPhase || lead.ownPhase === 'waiting'));
    // Priority: error > waiting > running > queued > needs_fix > interrupted > done
    const leadVisual = (failed > 0 || lead.phase === 'error')
      ? 'error'
      : ((leadHasApproval || waiting > 0)
        ? 'waiting'
        : (running > 0 ? 'running' : (queued > 0 ? 'queued' : (needsFix > 0 ? 'needs_fix' : (interrupted > 0 ? 'interrupted' : 'done')))));
    const selected = state.selectedNodeId === lead.id;

    const isEn = String(typeof getLocale === 'function' ? getLocale() : 'zh-CN').toLowerCase().startsWith('en');
    const parts = [];
    if (maxDepth > 1) parts.push(txt.levelsTag(maxDepth));
    if (running > 0) parts.push(isEn ? `${running} running` : `${running} 进行中`);
    if (queued > 0) parts.push(isEn ? `${queued} queued` : `${queued} 排队中`);
    if (waiting > 0) parts.push(isEn ? `${waiting} to review` : `${waiting} 待确认`);
    if (needsFix > 0) parts.push(isEn ? `${needsFix} needs fix` : `${needsFix} 待返修`);
    if (failed > 0) parts.push(isEn ? `${failed} failed` : `${failed} 失败`);
    if (interrupted > 0) parts.push(isEn ? `${interrupted} stopped` : `${interrupted} 已中断`);
    if (wrapUp > 0) parts.push(isEn ? `${wrapUp} to wrap up` : `${wrapUp} 待收尾`);
    if (done > 0) parts.push(isEn ? `${done} delivered` : `${done} 已交付`);
    const overview = parts.length > 0
      ? parts.join(' · ')
      : (lead.cardSummary || lead.shortStatus || (isEn ? `${workers.length} members` : `${workers.length} 位成员`));

    const leadUrl = lead.sessionUrl || '';
    const leadSid = lead.sessionId || '';
    const leadSealText = leadPending.length > 1 ? String(leadPending.length) : txt.approveSealText;
    const roundText = formatRoundLabel(Math.max(1, Number(lead.roundCount || 1)), Boolean(lead.roundCountAtLeast), txt);
    return { txt, leadVisual, leadHasApproval, selected, overview, leadUrl, leadSid, leadSealText, roundText };
  }

  function renderLeadCard(lead, tiers) {
    const { txt, leadVisual, leadHasApproval, selected, overview, leadUrl, leadSid, leadSealText, roundText } = computeLeadViewProps(lead, tiers);
    return `
      <article class="wf-lead-card state-${leadVisual} ${leadHasApproval ? 'has-approval-seal' : ''} ${selected ? 'is-selected' : ''}" data-flow-action="select-node" data-node-id="${esc(lead.id)}" ${leadSid ? `data-feed-session="${esc(leadSid)}"` : ''} ${leadUrl ? `data-session-url="${esc(leadUrl)}"` : ''} ${state.orderLocked && (leadSid || leadUrl) ? `title="${esc(txt.cardDblTip)}"` : ''}>
        ${leadHasApproval ? `
          <button type="button" class="wf-approve-seal" data-flow-action="open-approval" data-approval-node-id="${esc(lead.id)}" title="${esc(txt.approveSealTip)}" aria-label="${esc(txt.approveSealTip)}">
            <span class="wf-approve-seal-label">${esc(leadSealText)}</span>
          </button>
        ` : ''}
        <span class="wf-port wf-port-bottom state-${leadVisual}" aria-hidden="true"></span>
        <div class="wf-lead-top">
          <span class="wf-role-icon state-${leadVisual}">${uiIcon('lead', 13)}</span>
          <span class="wf-lead-title">${esc(lead.title || lead.role || txt.currentTask)}</span>
          <span class="wf-meta-pill">${esc(roundText)}</span>
          <span class="wf-lead-dot state-${leadVisual}" aria-hidden="true"></span>
        </div>
        <div class="wf-lead-sub-row" data-model-key="${esc(lead.modelDisplay ? `${lead.modelDisplay.brand}:${lead.modelDisplay.name}` : '')}">
          <div class="wf-lead-sub">${esc(overview)}</div>
          ${renderModelChip(lead.modelDisplay, 'in-lead')}
        </div>
      </article>
    `;
  }

  function htmlToElement(htmlStr) {
    const tpl = document.createElement('template');
    tpl.innerHTML = htmlStr.trim();
    return tpl.content.firstElementChild;
  }

  function setAttrIfChanged(el, name, val) {
    if (val === null || val === undefined || val === '') {
      if (el.hasAttribute(name)) el.removeAttribute(name);
    } else {
      const s = String(val);
      if (el.getAttribute(name) !== s) el.setAttribute(name, s);
    }
  }

  function setTextIfChanged(el, text) {
    if (!el) return;
    const s = String(text ?? '');
    if (el.textContent !== s) el.textContent = s;
  }

  function patchLeadCardEl(el, lead, tiers) {
    const { txt, leadVisual, leadHasApproval, selected, overview, leadUrl, leadSid, leadSealText, roundText } = computeLeadViewProps(lead, tiers);
    const nextClass = `wf-lead-card state-${leadVisual} ${leadHasApproval ? 'has-approval-seal' : ''} ${selected ? 'is-selected' : ''}`.replace(/\s+/g, ' ').trim();
    if (el.className !== nextClass) el.className = nextClass;
    setAttrIfChanged(el, 'data-node-id', lead.id);
    setAttrIfChanged(el, 'data-feed-session', leadSid);
    setAttrIfChanged(el, 'data-session-url', leadUrl);
    setAttrIfChanged(el, 'title', state.orderLocked && (leadSid || leadUrl) ? txt.cardDblTip : '');

    let seal = el.querySelector(':scope > .wf-approve-seal');
    if (leadHasApproval) {
      if (!seal) {
        seal = htmlToElement(`<button type="button" class="wf-approve-seal" data-flow-action="open-approval" data-approval-node-id="${esc(lead.id)}" title="${esc(txt.approveSealTip)}" aria-label="${esc(txt.approveSealTip)}"><span class="wf-approve-seal-label">${esc(leadSealText)}</span></button>`);
        el.insertBefore(seal, el.firstChild);
      } else {
        setAttrIfChanged(seal, 'data-approval-node-id', lead.id);
        setAttrIfChanged(seal, 'title', txt.approveSealTip);
        setAttrIfChanged(seal, 'aria-label', txt.approveSealTip);
        setTextIfChanged(seal.querySelector('.wf-approve-seal-label'), leadSealText);
      }
    } else if (seal) {
      seal.remove();
    }

    const portBottom = el.querySelector(':scope > .wf-port-bottom');
    if (portBottom) {
      const pCls = `wf-port wf-port-bottom state-${leadVisual}`;
      if (portBottom.className !== pCls) portBottom.className = pCls;
    }

    const roleIcon = el.querySelector('.wf-lead-top > .wf-role-icon');
    if (roleIcon) {
      const iCls = `wf-role-icon state-${leadVisual}`;
      if (roleIcon.className !== iCls) roleIcon.className = iCls;
    }
    setTextIfChanged(el.querySelector('.wf-lead-top > .wf-lead-title'), lead.title || lead.role || txt.currentTask);
    setTextIfChanged(el.querySelector('.wf-lead-top > .wf-meta-pill'), roundText);
    const dot = el.querySelector('.wf-lead-top > .wf-lead-dot');
    if (dot) {
      const dCls = `wf-lead-dot state-${leadVisual}`;
      if (dot.className !== dCls) dot.className = dCls;
    }

    setTextIfChanged(el.querySelector('.wf-lead-sub-row > .wf-lead-sub'), overview);
    const subRow = el.querySelector('.wf-lead-sub-row');
    if (subRow) {
      const nextModelHtml = renderModelChip(lead.modelDisplay, 'in-lead');
      const prevModelKey = subRow.dataset.modelKey || '';
      const nextModelKey = lead.modelDisplay ? `${lead.modelDisplay.brand}:${lead.modelDisplay.name}` : '';
      if (prevModelKey !== nextModelKey) {
        subRow.dataset.modelKey = nextModelKey;
        const oldChip = subRow.querySelector('.wf-model-chip');
        if (oldChip) oldChip.remove();
        if (nextModelHtml) subRow.appendChild(htmlToElement(nextModelHtml));
      }
    }
  }

  function patchMemberCardEl(el, node, hasBottomPort) {
    const txt = tr();
    const vState = getCalmVisualState(node);
    const pendingList = node.archived ? [] : (Array.isArray(node.pendingInteractions) ? node.pendingInteractions : []);
    const isPromotedWaitingOnly = Boolean(node.isCoordinating && node.ownPhase && node.ownPhase !== 'waiting' && pendingList.length === 0);
    const hasApproval = !node.archived && (pendingList.length > 0 || (vState === 'waiting' && !isPromotedWaitingOnly && !node.groupedApproval));
    const visualState = hasApproval ? 'waiting' : vState;
    const selected = state.selectedNodeId === node.id;
    const summary = node.cardSummary || node.humanSummary || node.shortStatus || '';
    const isRunning = visualState === 'running';
    const startedAt = Number(node.startedAt || node.lastActivityAt || 0) || Date.now();
    const relTime = formatFriendlyTime(node.lastActivityAt, txt);
    const roundCount = Math.max(1, Number(node.roundCount || node.dispatchCount || 1));
    const roundText = formatRoundLabel(roundCount, Boolean(node.roundCountAtLeast), txt);
    const kindTag = kindBadgeLabel(node.kind, txt, state.global, node.depth);
    const sUrl = node.sessionUrl || '';
    const sId = node.sessionId || '';
    const unlocked = !state.orderLocked && (!node.depth || node.depth <= 1) && !currentTiers?.isDeepTree;
    const sealText = pendingList.length > 1 ? String(pendingList.length) : txt.approveSealText;
    const depthNum = Number(node.depth || 1);
    const subToggle = computeSubtreeToggleProps(node, txt);

    const nextClass = `wf-card state-${visualState} ${hasApproval ? 'has-approval-seal' : ''} ${selected ? 'is-selected' : ''} ${node.isCurrentSession ? 'is-current' : ''} ${unlocked ? 'is-reorderable' : ''}`.replace(/\s+/g, ' ').trim();
    if (el.className !== nextClass) el.className = nextClass;
    setAttrIfChanged(el, 'data-node-id', node.id);
    setAttrIfChanged(el, 'data-depth', depthNum);
    setAttrIfChanged(el, 'draggable', unlocked ? 'true' : null);
    setAttrIfChanged(el, 'data-feed-session', sId);
    setAttrIfChanged(el, 'data-session-url', sUrl);
    setAttrIfChanged(el, 'title', !unlocked && (sId || sUrl) ? txt.cardDblTip : '');

    // Corner approval seal
    let seal = el.querySelector(':scope > .wf-approve-seal');
    if (hasApproval) {
      if (!seal) {
        seal = htmlToElement(`<button type="button" class="wf-approve-seal" data-flow-action="open-approval" data-approval-node-id="${esc(node.id)}" title="${esc(txt.approveSealTip)}" aria-label="${esc(txt.approveSealTip)}"><span class="wf-approve-seal-label">${esc(sealText)}</span></button>`);
        el.insertBefore(seal, el.firstChild);
      } else {
        setAttrIfChanged(seal, 'data-approval-node-id', node.id);
        setAttrIfChanged(seal, 'title', txt.approveSealTip);
        setAttrIfChanged(seal, 'aria-label', txt.approveSealTip);
        setTextIfChanged(seal.querySelector('.wf-approve-seal-label'), sealText);
      }
    } else if (seal) {
      seal.remove();
    }

    // Running bar
    let runBar = el.querySelector(':scope > .wf-running-bar');
    if (isRunning && !runBar) {
      runBar = htmlToElement('<span class="wf-running-bar" aria-hidden="true"></span>');
      const topPort = el.querySelector(':scope > .wf-port-top');
      el.insertBefore(runBar, topPort || el.firstChild);
    } else if (!isRunning && runBar) {
      runBar.remove();
    }

    // Ports
    const topPort = el.querySelector(':scope > .wf-port-top');
    if (topPort) {
      const topCls = `wf-port wf-port-top state-${visualState}`;
      if (topPort.className !== topCls) topPort.className = topCls;
    }
    let botPort = el.querySelector(':scope > .wf-port-bottom');
    if (hasBottomPort) {
      if (!botPort) {
        botPort = htmlToElement(`<span class="wf-port wf-port-bottom state-${visualState}" aria-hidden="true"></span>`);
        const head = el.querySelector(':scope > .wf-card-head');
        el.insertBefore(botPort, head || null);
      } else {
        const botCls = `wf-port wf-port-bottom state-${visualState}`;
        if (botPort.className !== botCls) botPort.className = botCls;
      }
    } else if (botPort) {
      botPort.remove();
    }

    // Card header (drag grip, icon, role name, state pill)
    const headEl = el.querySelector(':scope > .wf-card-head');
    if (headEl) {
      const ident = headEl.querySelector('.wf-card-identity');
      if (ident) {
        let grip = ident.querySelector('.wf-drag-grip');
        if (unlocked && !grip) {
          grip = htmlToElement(`<span class="wf-drag-grip" aria-hidden="true">${uiIcon('grip', 12)}</span>`);
          ident.insertBefore(grip, ident.firstChild);
        } else if (!unlocked && grip) {
          grip.remove();
        }
        const iconEl = ident.querySelector('.wf-role-icon');
        if (iconEl) {
          const iCls = `wf-role-icon state-${visualState}`;
          if (iconEl.className !== iCls) iconEl.className = iCls;
          const nextIconName = roleIconName(node);
          if (iconEl.dataset.iconName !== nextIconName) {
            iconEl.dataset.iconName = nextIconName;
            iconEl.innerHTML = uiIcon(nextIconName, 13);
          }
        }
        const heading=ident.querySelector('.wf-role-name');
        setTextIfChanged(heading, displayName(node));
        setAttrIfChanged(heading, 'title', nameTip(node));
      }
      let pill = headEl.querySelector(':scope > .wf-state-pill');
      if (hasApproval) {
        if (pill) pill.remove();
      } else {
        const nextPillCls = `wf-state-pill state-${visualState} ${node.needsWrapUp ? 'is-wrapup' : ''} ${node.isCoordinating && visualState === 'running' ? 'is-coordinating' : ''}`.replace(/\s+/g, ' ').trim();
        const nextPillLabel = statusBadgeLabel(visualState, node);
        const nextPillKey = `${nextPillCls}|${isRunning ? 1 : 0}|${nextPillLabel}`;
        if (!pill) {
          pill = htmlToElement(`<span class="${nextPillCls}">${isRunning ? '<span class="wf-live-dot"></span>' : ''}${esc(nextPillLabel)}</span>`);
          pill.dataset.pillKey = nextPillKey;
          headEl.appendChild(pill);
        } else if (pill.dataset.pillKey !== nextPillKey) {
          pill.className = nextPillCls;
          pill.innerHTML = `${isRunning ? '<span class="wf-live-dot"></span>' : ''}${esc(nextPillLabel)}`;
          pill.dataset.pillKey = nextPillKey;
        }
      }
    }

    // Card tags (depth, kind, current, archived, model chip)
    const tagsEl = el.querySelector(':scope > .wf-card-tags');
    if (tagsEl) {
      const tagKey = [
        node.kind || 'worker',
        kindTag,
        !state.global && depthNum >= 2 ? `L${depthNum}` : '',
        node.isCurrentSession ? '1' : '0',
        node.archived ? '1' : '0',
        node.modelDisplay ? `${node.modelDisplay.brand}:${node.modelDisplay.name}` : '',
      ].join('|');
      if (tagsEl.dataset.tagKey !== tagKey) {
        tagsEl.dataset.tagKey = tagKey;
        tagsEl.innerHTML = `
          ${!state.global && depthNum >= 2 ? `<span class="wf-depth-chip">L${depthNum}</span>` : ''}
          <span class="wf-kind-chip kind-${esc(node.kind || 'worker')}">${esc(kindTag)}</span>
          ${node.isCurrentSession ? `<span class="wf-current-chip">${esc(txt.tagCurrent)}</span>` : ''}
          ${node.archived ? `<span class="wf-archived-chip">${esc(txt.tagArchived)}</span>` : ''}
          ${renderModelChip(node.modelDisplay)}
        `;
      }
    }

    // Summary (textContent only when changed -> preserves text selection!)
    setTextIfChanged(el.querySelector(':scope > .wf-card-summary'), summary);

    // Subtree summary & collapse/expand toggle (for any node with children)
    let toggleBtn = el.querySelector(':scope > .wf-subtree-toggle');
    const footEl = el.querySelector(':scope > .wf-card-foot');
    if (subToggle) {
      if (!toggleBtn) {
        toggleBtn = htmlToElement(`<button type="button" class="wf-subtree-toggle ${subToggle.toneCls}" data-flow-action="toggle-subtree" data-toggle-node-id="${esc(node.id)}" data-flow-stop="1" data-toggle-key="${esc(subToggle.key)}" aria-expanded="${subToggle.expanded ? 'true' : 'false'}" title="${esc(subToggle.tip)}"><span class="wf-subtree-caret" aria-hidden="true">${subToggle.caret}</span><span class="wf-subtree-toggle-text">${esc(subToggle.label)}</span></button>`);
        el.insertBefore(toggleBtn, footEl || null);
      } else if (toggleBtn.dataset.toggleKey !== subToggle.key) {
        toggleBtn.className = `wf-subtree-toggle ${subToggle.toneCls}`.trim();
        setAttrIfChanged(toggleBtn, 'data-toggle-node-id', node.id);
        setAttrIfChanged(toggleBtn, 'aria-expanded', subToggle.expanded ? 'true' : 'false');
        setAttrIfChanged(toggleBtn, 'title', subToggle.tip);
        setTextIfChanged(toggleBtn.querySelector('.wf-subtree-caret'), subToggle.caret);
        setTextIfChanged(toggleBtn.querySelector('.wf-subtree-toggle-text'), subToggle.label);
        toggleBtn.dataset.toggleKey = subToggle.key;
      }
    } else if (toggleBtn) {
      toggleBtn.remove();
    }

    // Footer (elapsed/time + round pill + detail link)
    const footMeta = el.querySelector(':scope > .wf-card-foot > .wf-foot-meta');
    if (footMeta) {
      const liveSpan = footMeta.querySelector('.wf-elapsed-live');
      const relSpan = footMeta.querySelector('.wf-rel-time');
      const pillSpan = footMeta.querySelector('.wf-meta-pill');
      if (isRunning) {
        if (relSpan) relSpan.remove();
        if (!liveSpan) {
          const ns = htmlToElement(`<span class="wf-elapsed-live" data-started-at="${startedAt}">${esc(formatElapsedDuration(startedAt, txt))}</span>`);
          footMeta.insertBefore(ns, pillSpan || null);
        } else {
          setAttrIfChanged(liveSpan, 'data-started-at', startedAt);
          setTextIfChanged(liveSpan, formatElapsedDuration(startedAt, txt));
        }
      } else {
        if (liveSpan) liveSpan.remove();
        if (relTime) {
          if (!relSpan) {
            const ns = htmlToElement(`<span class="wf-rel-time">${esc(relTime)}</span>`);
            footMeta.insertBefore(ns, pillSpan || null);
          } else {
            setTextIfChanged(relSpan, relTime);
          }
        } else if (relSpan) {
          relSpan.remove();
        }
      }
      setTextIfChanged(pillSpan, roundText);
    }
    setTextIfChanged(el.querySelector('.wf-foot-more'), txt.detailLink);
  }

  function leadSessionId() {
    return state.snapshot?.lead?.sessionId || state.snapshot?.sessionId || '';
  }

  function workerHere(node) {
    const lead = leadSessionId();
    return node?.kind === 'worker' && (state.global || (node.depth === undefined || node.depth <= 1) && (!lead || lead === state.sessionId));
  }

  function jumpLabel(node) {
    const txt = tr();
    return workerHere(node) ? txt.openProgress : node?.kind === 'worker' ? txt.openLead : txt.btnJump;
  }

  function jumpAttrs(node, url) {
    return `data-flow-action="jump-session" data-target-session="${esc(node?.sessionId || '')}" data-url="${esc(url)}"`;
  }

  function renderSelectedDrawer(tiers) {
    const txt = tr();
    if (!state.selectedNodeId) return '';
    const allNodes = [tiers.lead, ...(tiers.isDeepTree ? allTreeWorkers(tiers.primaryWorkers) : [...tiers.primaryWorkers, ...tiers.reviewWorkers])].filter(Boolean);
    const node = allNodes.find((n) => n.id === state.selectedNodeId) ||
      state.snapshot?.wrappedWorkers?.find(n=>n.id===state.selectedNodeId && overview.mergeFor(n.sessionId)?.done);
    if (!node) return '';

    const detail = state.selectedDetail && state.selectedDetail.sessionId === node.sessionId ? state.selectedDetail : null;
    const vState = node.kind === 'lead'
      ? (allTreeWorkers(tiers.primaryWorkers).some((w) => !w.archived && w.phase === 'running') ? 'running' : 'done')
      : getCalmVisualState(node);
    const summary = detail?.humanSummary || node.humanSummary || node.cardSummary || node.shortStatus || '';
    const relatedDoc = detail?.relatedDocPath || node.relatedDocPath || null;
    const rawLogs = detail?.rawLogs || node.rawLogs || [];
    const sessionUrl = detail?.sessionUrl || node.sessionUrl || '';
    const reworkNote = node.reworkSummary || '';
    const roundCount = Math.max(1, Number(node.roundCount || node.dispatchCount || 1));
    const roundText = formatRoundLabel(roundCount, Boolean(node.roundCountAtLeast), txt);

    return `
      <div class="flow-drawer" data-flow-stop="1">
        <div class="flow-drawer-head">
          <div class="flow-drawer-title-row">
            <span class="flow-drawer-role" title="${esc(nameTip(node))}">${esc(displayName(node))}</span>
            ${overview.chip(node.sessionId)}
            ${node.kind !== 'lead' ? `<span class="wf-kind-chip kind-${esc(node.kind || 'worker')}">${esc(kindBadgeLabel(node.kind, txt, state.global, node.depth))}</span>` : ''}
            <span class="wf-meta-pill">${esc(roundText)}</span>
            ${node.isCurrentSession ? `<span class="wf-current-chip">${esc(txt.tagCurrent)}</span>` : ''}
            ${node.archived ? `<span class="wf-archived-chip">${esc(txt.tagArchived)}</span>` : ''}
            ${renderModelChip(detail?.modelDisplay || node.modelDisplay)}
            <span class="wf-state-pill state-${vState} ${node.needsWrapUp ? 'is-wrapup' : ''}">${esc(node.kind === 'lead' ? txt.statusLead : statusBadgeLabel(vState, node))}</span>
          </div>
          <button type="button" class="flow-icon-btn" data-flow-action="close-drawer" aria-label="Close">${uiIcon('close', 13)}</button>
        </div>
        ${renderApprovalBlock(node, { inModal: false, extraSource: detail, sessionUrl })}
        <div class="flow-drawer-desc">${esc(summary)}</div>
        ${reworkNote ? `<div class="flow-drawer-note"><strong>${esc(txt.reworkPrefix)}</strong>${esc(reworkNote)}</div>` : ''}
        <div class="flow-drawer-actions">
          ${node.kind === 'lead' ? `
            <button type="button" class="flow-act-btn primary" data-flow-action="open-add">
              <span>${esc(txt.btnAddMember)}</span>
            </button>
          ` : ''}
          ${sessionUrl ? `
            <button type="button" class="flow-act-btn ${node.kind === 'lead' ? '' : 'primary'} ${vState === 'waiting' ? 'warn-act' : ''}" ${jumpAttrs(node, sessionUrl)}>
              <span>${esc(jumpLabel(node))}</span>
              ${workerHere(node) ? '' : uiIcon('arrow', 12)}
            </button>
          ` : ''}
          ${!globalOnly && relatedDoc ? `
            <button type="button" class="flow-act-btn" data-flow-action="open-doc" data-doc-path="${esc(relatedDoc)}">
              ${uiIcon('doc', 12)}<span>${esc(txt.btnOpenDoc)}</span>
            </button>
          ` : ''}
          ${node.kind !== 'lead' && !node.approvalGroup ? `
            <button type="button" class="flow-act-btn wf-drawer-dismiss-btn" data-flow-action="dismiss-node" data-dismiss-node-id="${esc(node.id)}" title="${esc(state.global ? (node.inbox && ['session','ticket'].includes(node.kind) ? overview.t('将此待处理任务及名下已完工子工单同步标为已处理；若存在运行中、待拍板或受保护冲突，将保留卡片并提示原因','Complete this inbox task and finished tickets in the sidebar; keeps the card and explains if blocked.') : overview.t('核验通过时同步归档，否则仅在画布隐藏','Archive when verified, otherwise hide on the canvas only.')) : txt.btnDismissTip)}">
              <span>${esc(state.global && node.inbox && node.phase==='done' && ['session','ticket'].includes(node.kind) ?
                (node.kind==='session' ? overview.t('收起主对话及子工单','Close conversation and tickets') :
                  overview.t('收起并标为已处理','Hide and mark handled')) : txt.btnDismiss)}</span>
            </button>
          ` : ''}
        </div>
        <button type="button" class="flow-trace-toggle" data-flow-action="toggle-trace">
          ${esc(state.traceOpen ? txt.rawLogsOpen : txt.rawLogsClosed)}
        </button>
        <div class="flow-trace-box" ${state.traceOpen ? '' : 'hidden'}>
          ${rawLogs.length > 0
            ? rawLogs.map((l) => `<div class="flow-trace-row"><span class="flow-trace-tag">${esc(l.label || 'step')}</span><span>${esc(l.raw || l.text || '')}</span></div>`).join('')
            : `<div>${esc(txt.noRawLogs)}</div>`
          }
        </div>
      </div>
    `;
  }

  function renderWrappedDrawer(projectedSnap = null) {
    const queue=state.mergeTarget ? overview.queueContent() : null;
    if (!queue && !state.wrappedDrawerOpen) return '';
    const txt = tr();
    const snap = projectedSnap || getProjectedSnapshot() || state.snapshot;
    const list = Array.isArray(snap?.wrappedWorkers) ? snap.wrappedWorkers : [];
    return `
      <div class="flow-drawer flow-wrapped-drawer" data-flow-stop="1" ${queue ? `data-merge-queue="1" role="dialog" aria-label="${esc(queue.title)}"` : ''}>
        <div class="flow-drawer-head">
          <div class="flow-drawer-title-row">
            <span class="flow-drawer-role">${esc(queue?.title || txt.wrappedDrawerTitle(list.length))}</span>
            ${queue?.trigger || ''}
          </div>
          <button type="button" class="flow-icon-btn" data-flow-action="close-drawer" aria-label="Close">${uiIcon('close', 13)}</button>
        </div>
        <div class="wf-wrapped-list">
          ${queue ? queue.rows : list.map((w) => {
            const rel = formatFriendlyTime(w.lastActivityAt, txt);
            const kTag = kindBadgeLabel(w.kind, txt, state.global);
            const wRounds = Math.max(1, Number(w.roundCount || 1));
            const subHint = w.manuallyDismissed && Number(w.descendantCount || 0) > 0
              ? `<span class="wf-dismissed-sub">${esc(txt.dismissedSubCount(w.descendantCount))}</span>`
              : '';
            return `
              <div class="wf-wrapped-row ${w.manuallyDismissed ? 'is-manually-dismissed' : ''}" data-wrapped-id="${esc(w.id)}" ${w.sessionId ? `data-feed-session="${esc(w.sessionId)}" data-feed-role="${esc(w.role || '')}" data-feed-kind="${esc(w.kind || 'ticket')}"` : ''} ${w.sessionUrl ? `data-session-url="${esc(w.sessionUrl)}"` : ''} ${(w.sessionId || w.sessionUrl) ? `title="${esc(txt.wrappedDblTip)}"` : ''}>
                <div class="wf-wrapped-main">
                  <span class="wf-kind-chip kind-${esc(w.kind || 'ticket')}">${esc(kTag)}</span>
                  ${w.manuallyDismissed ? `<span class="wf-dismissed-chip">${esc(txt.tagManualDismissed)}</span>` : ''}
                  ${w.archived ? `<span class="wf-archived-chip">${esc(txt.tagArchived)}</span>` : ''}
                  <span class="wf-wrapped-title" title="${esc(nameTip(w))}">${esc(displayName(w))}</span>
                  ${subHint}
                </div>
                <div class="wf-wrapped-right">
                  ${overview.mergeFor(w.sessionId)?.done ? overview.chip(w.sessionId) : ''}
                  ${w.manuallyDismissed ? `
                    <button type="button" class="wf-restore-btn" data-flow-action="restore-node" data-restore-node-id="${esc(w.id)}" data-flow-stop="1">${esc(w.archived ? txt.restoreArchived : txt.btnRestore)}</button>
                  ` : ''}
                  <span class="wf-meta-pill">${esc(txt.roundBadge(wRounds))}</span>
                  ${rel ? `<span class="wf-wrapped-time">${esc(rel)}</span>` : ''}
                  ${!globalOnly && w.relatedDocPath ? `
                    <button type="button" class="wf-wrapped-act" data-flow-action="open-doc" data-doc-path="${esc(w.relatedDocPath)}" title="${esc(w.relatedDocPath)}">${uiIcon('doc', 11)}</button>
                  ` : ''}
                  ${w.sessionUrl ? `
                    <button type="button" class="wf-wrapped-act" ${jumpAttrs(w, w.sessionUrl)} title="${esc(jumpLabel(w))}" aria-label="${esc(jumpLabel(w))}">${uiIcon(workerHere(w) ? 'session' : 'arrow', 11)}</button>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
        </div>
        ${queue?.footer || ''}
      </div>
    `;
  }

  function renderFeedModal() {
    if (!state.feedOpen) return '';
    const txt = tr();
    const projected = getProjectedSnapshot();
    const meta = [projected?.lead, ...allTreeWorkers(projected?.workers), ...(projected?.wrappedWorkers || [])]
      .find(w => w?.sessionId === state.feedSessionId) || state.feedMeta || {};
    const data = state.feedData;
    const identity={...meta,kind:meta.kind==='worker' ? 'worker' : data?.kind || meta.kind,
      role:data?.role || meta.role, label:meta.label || data?.label, title:meta.title || data?.title};
    if (identity.kind==='partner') identity.role=meta.role;
    const role=displayName(identity) || txt.currentTask;
    const feedNode = { ...meta, kind: meta.kind === 'worker' || data?.kind === 'worker' ? 'worker' : meta.kind || data?.kind };
    const feedArchived = Boolean(meta.archived || state.feedMeta?.archived || data?.archived);
    const blocked = data?.blocked || data?.phase==='blocked' || (!data?.phase && meta.phase==='blocked');
    const phase = blocked ? 'blocked' : feedArchived
      ? ((data?.outcome === 'failed' || meta.outcome === 'failed' || data?.phase === 'error' || meta.phase === 'error') ? 'error' : 'done')
      : (data?.phase || meta.phase || 'idle');
    const roundCount = Math.max(1, Number(meta.roundCount || 1), Number(
      ['lead','session','partner'].includes(meta.kind) ? 1 : data?.roundCount || 1));
    const roundAtLeast = Boolean(meta.roundCountAtLeast || data?.roundCountAtLeast);
    const vState = blocked ? 'needs_fix' : getCalmVisualState({
      archived: feedArchived,
      phase,
      runtimeState: data?.runtimeState || meta.runtimeState,
      outcome: data?.outcome || meta.outcome,
      reviewStatus: data?.reviewStatus || meta.reviewStatus,
      reportCount: data?.items?.length || 0,
    });
    const isRunning = vState === 'running';
    const startedAt = Number(data?.startedAt || meta.startedAt || 0) || Date.now();
    const modelDisp = data?.modelDisplay || meta.modelDisplay || null;
    const sessionUrl = data?.sessionUrl || meta.sessionUrl || '';
    const docPaths = (Array.isArray(data?.docPaths) && data.docPaths.length > 0)
      ? data.docPaths
      : (meta.relatedDocPath ? [meta.relatedDocPath] : []);
    const primaryDoc = docPaths[0] || '';
    const items = [...state.olderItems, ...(Array.isArray(data?.items) ? data.items : [])];
    const liveAction = data?.liveAction || txt.feedLiveDefault;
    const summary = data && !state.feedError ? summarizeFeed({
      ...data, archived:feedArchived, phase:phase==='idle' && meta.phase ? meta.phase : phase,
      pendingQuestion:data.pendingQuestion || meta.pendingQuestion,
      pendingInteractions:getPendingInteractionsFor(feedNode,data),
    },getLocale?.()) : '';

    let bodyHtml = '';
    if (state.feedLoading && !data) {
      bodyHtml = `
        <div class="wf-feed-loading">
          <div class="flow-skel-line w-60"></div>
          <div class="flow-skel-line w-40"></div>
          <span>${esc(txt.feedLoading)}</span>
        </div>
      `;
    } else if (state.feedError && !items.length) {
      bodyHtml = `
        <div class="wf-feed-empty wf-feed-error-state">
          <span>${esc(state.feedError || txt.feedError)}</span>
          <button type="button" class="wf-feed-retry-btn" data-flow-action="retry-feed">${esc(txt.feedRetryBtn)}</button>
        </div>
      `;
    } else if (items.length === 0) {
      bodyHtml = `<div class="wf-feed-empty">${esc(txt.feedEmpty)}</div>`;
    } else {
      bodyHtml = items.map((it) => {
        if (it.kind === 'user') {
          const expanded = state.feedExpandedUsers.has(it.id);
          const retry = /^\s*\[UI_ACTION_TRIGGER\]\s*The previous turn errored partway through\b/i.test(it.fullText);
          const textToShow = expanded ? it.fullText : retry
            ? overview.t('系统自动续跑重试（上轮中途异常）','Automatic retry after an interrupted turn') : it.preview;
          return `
            <div class="wf-feed-item wf-feed-user">
              <div class="wf-feed-user-tag">${esc(txt.feedUserLabel)}</div>
              <div class="wf-feed-user-text ${expanded ? 'is-expanded' : ''}">${esc(textToShow)}</div>
              ${it.truncated || retry ? `
                <button type="button" class="wf-feed-expand-btn" data-flow-action="toggle-feed-user" data-item-id="${esc(it.id)}">
                  ${esc(expanded ? txt.feedCollapsePrompt : txt.feedExpandPrompt)}
                </button>
              ` : ''}
            </div>
          `;
        }
        if (it.kind === 'tools') {
          const expanded = state.feedExpandedTools.has(it.id);
          return `
            <div class="wf-feed-item wf-feed-tools">
              <button type="button" class="wf-feed-tools-chip ${expanded ? 'is-open' : ''}" data-flow-action="toggle-feed-tools" data-item-id="${esc(it.id)}">
                ${uiIcon('gear', 12)}
                <span class="wf-feed-tools-text">${esc(txt.feedToolsSummary(it.count || 1, it.latestShort || ''))}</span>
                <span class="wf-feed-tools-caret">${expanded ? '▴' : '▾'}</span>
              </button>
              ${expanded ? `
                <div class="wf-feed-tools-list">
                  ${(it.steps || []).map((st) => `
                    <div class="wf-feed-tool-step">
                      <span class="wf-feed-tool-label">${esc(st.label || '')}</span>
                      <span class="wf-feed-tool-detail">${esc(st.detail || '')}</span>
                    </div>
                  `).join('')}
                </div>
              ` : ''}
            </div>
          `;
        }
        if (it.kind === 'error') {
          return `<div class="wf-feed-item wf-feed-error">${esc(it.text || '')}</div>`;
        }
        return `<div class="wf-feed-item wf-feed-assistant">${renderLightMarkdown(it.text || '')}</div>`;
      }).join('');
    }

    return `
      <div class="wf-feed-overlay" data-flow-action="close-feed-backdrop" data-flow-stop="1">
        <div class="wf-feed-modal" role="dialog" aria-modal="true" aria-label="${esc(role)}" data-flow-stop="1">
          <div class="wf-feed-head">
            <div class="wf-feed-head-main">
              ${meta.archived || state.feedMeta?.archived || data?.archived ? `<span class="wf-archived-chip">${esc(txt.tagArchived)}</span>` : ''}
              <span class="wf-feed-title" title="${esc(nameTip(identity))}">${esc(role)}</span>
              <span class="wf-state-pill state-${vState}">
                ${isRunning ? '<span class="wf-live-dot"></span>' : ''}
                ${esc(blocked ? overview.t('需处理','Blocked') : statusBadgeLabel(vState, feedNode))}
              </span>
            <span class="wf-meta-pill">${esc(formatRoundLabel(roundCount, roundAtLeast, txt))}</span>
              ${isRunning ? `<span class="wf-elapsed-live wf-feed-elapsed" data-started-at="${startedAt}">${esc(formatElapsedDuration(startedAt, txt))}</span>` : ''}
              ${renderModelChip(modelDisp)}
            </div>
            <button type="button" class="flow-icon-btn" data-flow-action="close-feed" aria-label="Close">${uiIcon('close', 14)}</button>
          </div>
          ${summary ? `<div class="wf-feed-summary"><span>${esc(overview.t('一句话总结','Summary'))}</span> ${esc(summary)}</div>` : ''}
          <div class="wf-feed-body" id="wf-feed-scroll-body">
            ${state.olderCursor ? `<button type="button" class="wf-feed-expand-btn" data-flow-action="older-feed">${esc(txt.older)}</button>` : ''}
            ${bodyHtml}
            ${state.feedError && items.length ? `<div class="wf-feed-error-state"><span>${esc(state.feedError)}</span>
              <button type="button" class="wf-feed-retry-btn" data-flow-action="retry-feed">${esc(txt.feedRetryBtn)}</button></div>` : ''}
          </div>
          ${isRunning ? `
            <div class="wf-feed-live-bar">
              <span class="wf-live-dot"></span>
              <span>${esc(liveAction)}</span>
            </div>
          ` : ''}
          ${renderApprovalBlock(feedNode, { inModal: true, extraSource: data, sessionUrl })}
          <div class="wf-feed-foot">
            <div class="wf-feed-foot-left">
              ${!globalOnly && primaryDoc ? `
                <button type="button" class="wf-doc-link-btn wf-feed-doc-btn" data-flow-action="feed-open-doc" data-doc-path="${esc(primaryDoc)}" title="${esc(primaryDoc)}">
                  ${uiIcon('doc', 12)}<span>${esc(formatShortDocName(primaryDoc, 18))}</span>
                </button>
              ` : ''}
            </div>
            ${workerHere(feedNode) ? `<span class="wf-feed-owner">${esc(txt.belongsHere)}</span>` : sessionUrl ? `
              <button type="button" class="flow-act-btn primary wf-feed-jump-btn" ${jumpAttrs(feedNode, sessionUrl)}>
                <span>${esc(jumpLabel(feedNode))}</span>
                ${uiIcon('arrow', 12)}
              </button>
            ` : ''}
          </div>
        </div>
      </div>
    `;
  }

  function renderAddDrawer() {
    if (!state.addDrawerOpen) return '';
    const txt = tr();
    const opts = state.teamOptions || { presets: [], personalRoles: [], canPickModel: false };
    const presets = Array.isArray(opts.presets) ? opts.presets : [];
    const personalRoles = Array.isArray(opts.personalRoles) ? opts.personalRoles : [];
    const builtinQuick = [
      { id: 'q-rev', role: '审查', prompt: '只读核查产出质量、边界问题与需求一致性，给出清晰结论。' },
      { id: 'q-qa', role: '测试', prompt: '独立验证核心流程与异常边界，发现缺陷给出最小复现。' },
      { id: 'q-copy', role: '文案', prompt: '按目标受众润色正文、标题与摘要，保持自然人话表达。' },
      { id: 'q-design', role: '视觉设计', prompt: '把关界面层次、明暗对比度与视觉落地细节。' },
    ];
    const quickRoles = [...personalRoles, ...builtinQuick.filter((b) => !personalRoles.some((p) => p.role === b.role))].slice(0, 8);
    const modelLabel = state.draftModelRoute?.model || txt.defaultModelLabel;

    return `
      <div class="flow-drawer flow-add-drawer" data-flow-stop="1">
        <div class="flow-drawer-head">
          <span class="flow-drawer-role">${esc(txt.addDrawerTitle)}</span>
          <button type="button" class="flow-icon-btn" data-flow-action="close-drawer">${uiIcon('close', 13)}</button>
        </div>
        <div class="flow-add-tabs">
          <button type="button" class="flow-add-tab ${state.addTab === 'single' ? 'active' : ''}" data-flow-action="add-tab-single">${esc(txt.addTabSingle)}</button>
          <button type="button" class="flow-add-tab ${state.addTab === 'template' ? 'active' : ''}" data-flow-action="add-tab-template">${esc(txt.addTabTemplate)}</button>
        </div>
        ${state.addTab === 'single' ? `
          <div class="flow-add-body">
            <div class="flow-field">
              <div class="flow-field-label">${esc(txt.savedRolesLabel)}</div>
              <div class="flow-quick-chips">
                ${quickRoles.map((r) => `
                  <button type="button" class="flow-quick-chip ${state.draftRole === r.role ? 'active' : ''}" data-flow-action="pick-quick-role" data-role="${esc(r.role)}" data-prompt="${esc(r.prompt || '')}">${esc(r.role)}</button>
                `).join('')}
              </div>
            </div>
            <div class="flow-field">
              <label class="flow-field-label">${esc(txt.roleNameLabel)}</label>
              <input class="flow-input" data-flow-field="role" placeholder="${esc(txt.roleNamePlaceholder)}" value="${esc(state.draftRole)}">
            </div>
            <div class="flow-field">
              <label class="flow-field-label">${esc(txt.roleTaskLabel)}</label>
              <textarea class="flow-textarea" data-flow-field="prompt" rows="2" placeholder="${esc(txt.roleTaskPlaceholder)}">${esc(state.draftPrompt)}</textarea>
            </div>
            <div class="flow-add-foot-row">
              ${opts.canPickModel ? `
                <button type="button" class="flow-mini-btn" data-flow-action="pick-model" title="${esc(modelLabel)}">${esc(txt.pickModelBtn)} · ${esc(modelLabel.slice(0, 14))}</button>
              ` : ''}
              <button type="button" class="flow-mini-btn" data-flow-action="save-personal-role">${esc(txt.saveRoleBtn)}</button>
            </div>
            <button type="button" class="flow-act-btn primary" data-flow-action="submit-single" ${state.submitting ? 'disabled' : ''}>
              ${esc(state.submitting ? txt.submitting : txt.submitSingleBtn)}
            </button>
          </div>
        ` : `
          <div class="flow-add-body flow-tpl-list">
            ${presets.map((p) => `
              <div class="flow-tpl-card">
                <div class="flow-tpl-head">
                  <span class="flow-tpl-name">${esc(p.name)}</span>
                  <button type="button" class="flow-tpl-btn" data-flow-action="launch-preset" data-preset-id="${esc(p.id)}" ${state.submitting ? 'disabled' : ''}>${esc(txt.applyTemplateBtn)}</button>
                </div>
                <div class="flow-tpl-desc">${esc(p.description || '')}</div>
                <div class="flow-tpl-roles">
                  ${(p.roles || []).map((r) => `<span class="flow-tpl-tag">${esc(r.role)}</span>`).join('')}
                </div>
              </div>
            `).join('')}
          </div>
        `}
      </div>
    `;
  }

  function renderDegradedBannerHtml() {
    if (!state.snapshot?.degraded && !state.snapshot?.indexRetryPending) return '';
    const txt = tr();
    return `
      <div class="wf-degraded-banner" role="status" data-flow-stop="1">
        <span class="wf-degraded-text">${esc(txt.degradedNotice)}</span>
        <button type="button" class="wf-degraded-btn" data-flow-action="retry-index">${esc(txt.degradedRetryBtn)}</button>
      </div>
    `;
  }

  function paintWires(tiers, { force = false, topologyKey = '' } = {}) {
    const world = stageEl.querySelector('.wf-world');
    const svg = stageEl.querySelector('.wf-wires-svg');
    if (!world || !svg || !tiers || tiers.empty) return false;

    const boxesById = {};
    const boxSigParts = [];
    world.querySelectorAll('[data-node-id]').forEach((el) => {
      const id = el.getAttribute('data-node-id');
      if (id) {
        const box = measureRelativeBox(el, world);
        boxesById[id] = box;
        boxSigParts.push(`${id}:${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.w)},${Math.round(box.h)}`);
      }
    });

    const w = Math.max(world.scrollWidth, world.offsetWidth, 320);
    const h = Math.max(world.scrollHeight, world.offsetHeight, 320);
    const allWorkers = tiers.isDeepTree
      ? allTreeWorkers(tiers.primaryWorkers)
      : [...tiers.primaryWorkers, ...tiers.reviewWorkers];
    const geometryKey = `${topologyKey}|${w}x${h}|${boxSigParts.join(';')}`;
    const styleKey = allWorkers.map((n) => `${n.id}:${n.archived ? 'a' : ''}${n.phase}:${n.isCoordinating ? 'c' : ''}:${n.outcome || ''}:${n.reviewStatus || ''}`).join(';');

    if (!force && svg.childNodes.length > 0 && geometryKey === lastWireGeometryKey && styleKey === lastWireStyleKey) {
      return false;
    }
    lastWireGeometryKey = geometryKey;
    lastWireStyleKey = styleKey;
    wirePaintCount += 1;

    svg.setAttribute('width', String(w));
    svg.setAttribute('height', String(h));
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);

    const wires = tiers.overview ? overviewWires(tiers.overview,boxesById) : tiers.isDeepTree
      ? computeRecursiveTreeWires(tiers.lead, tiers.primaryWorkers, boxesById, manualCollapsedMap)
      : computeOrthogonalWires(tiers, boxesById);
    svg.innerHTML = wires.map((wire, idx) => {
      const wid = `${uid}_w_${idx}`;
      if (wire.tone === 'active') {
        return `
          <g class="wf-wire">
            <path d="${wire.d}" fill="none" stroke="var(--wf-wire-active-soft)" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
            <path id="${wid}" d="${wire.d}" fill="none" stroke="var(--accent)" stroke-width="1.75" class="wf-wire-flow" stroke-linecap="round" stroke-linejoin="round"/>
            <circle r="2.7" fill="var(--accent)">
              <animateMotion dur="2.6s" begin="${-0.6 - (idx % 3) * 0.55}s" repeatCount="indefinite">
                <mpath href="#${wid}"/>
              </animateMotion>
            </circle>
          </g>
        `;
      }
      if (wire.tone === 'warn') {
        return `<path d="${wire.d}" fill="none" stroke="var(--flow-warn-stroke)" stroke-width="1.5" stroke-dasharray="4 4" stroke-opacity="0.72" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      if (wire.tone === 'error') {
        return `<path d="${wire.d}" fill="none" stroke="var(--flow-rev-stroke)" stroke-width="1.5" stroke-dasharray="4 4" stroke-opacity="0.65" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      if (wire.tone === 'muted') {
        return `<path d="${wire.d}" fill="none" stroke="var(--wf-wire-calm)" stroke-width="1.5" stroke-dasharray="3 4" stroke-opacity="0.6" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      if (wire.tone === 'queued') {
        return `<path d="${wire.d}" fill="none" stroke="var(--accent)" stroke-width="1.5" stroke-dasharray="2 4" stroke-opacity="0.65" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      // Calm delivered/idle wire: clean quiet 1.5px neutral solid line, zero blinking!
      return `<path d="${wire.d}" fill="none" stroke="var(--wf-wire-calm)" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`;
    }).join('');
    return true;
  }

  let currentTiers = null;
  let currentTopologyKey = '';

  function resetCanvasDomRefs() {
    cardElById.clear();
    subtreeElById.clear();
    leadCardEl = null;
    lastWireGeometryKey = '';
    lastWireStyleKey = '';
    lastOverlayHtml = '';
  }

  function reconcileSubtreeEl(node, isNarrow, visibleIds, topoTokens) {
    visibleIds.add(node.id);
    const expanded = isSubtreeExpanded(node, manualCollapsedMap);
    topoTokens.push(`${node.id}:${expanded ? 'E' : 'C'}`);

    let subEl = subtreeElById.get(node.id);
    if (!subEl) {
      subEl = document.createElement('div');
      subEl.className = 'wf-subtree';
      subEl.setAttribute('data-subtree-id', node.id);
      const headWrap = document.createElement('div');
      headWrap.className = 'wf-subtree-head';
      subEl.appendChild(headWrap);
      subtreeElById.set(node.id, subEl);
    }

    const headWrap = subEl.querySelector(':scope > .wf-subtree-head');
    let cardEl = cardElById.get(node.id);
    if (!cardEl) {
      cardEl = htmlToElement(renderMemberCard(node, expanded, isNarrow));
      cardElById.set(node.id, cardEl);
    } else {
      patchMemberCardEl(cardEl, node, expanded);
    }
    if (headWrap && headWrap.children[0] !== cardEl) {
      headWrap.insertBefore(cardEl, headWrap.firstChild);
    }

    let kidsWrap = subEl.querySelector(':scope > .wf-subtree-children');
    const children = Array.isArray(node.children) ? node.children : [];
    if (expanded && children.length > 0) {
      if (!kidsWrap) {
        kidsWrap = document.createElement('div');
        kidsWrap.className = 'wf-subtree-children';
        subEl.appendChild(kidsWrap);
      }
      for (let i = 0; i < children.length; i++) {
        const childSubEl = reconcileSubtreeEl(children[i], isNarrow, visibleIds, topoTokens);
        if (kidsWrap.children[i] !== childSubEl) {
          kidsWrap.insertBefore(childSubEl, kidsWrap.children[i] || null);
        }
      }
      while (kidsWrap.children.length > children.length) {
        kidsWrap.lastElementChild.remove();
      }
    } else if (kidsWrap) {
      kidsWrap.remove();
    }

    return subEl;
  }

  function fitChancery() {
    if (!state.global || !state.autoFit) return;
    const viewport=stageEl.querySelector('.wf-global .wf-viewport');
    const forest=viewport?.querySelector('.wf-forest');
    if (!forest || !forest.querySelector('.wf-card')) return;
    const fit=fitForest(viewport.clientWidth,viewport.clientHeight,forest.offsetWidth,forest.offsetHeight,
      !!stageEl.querySelector('.flow-dock'));
    if (!fit) return;
    Object.assign(state,fit);
    applyWorldTransform();
  }

  function applyWorldTransform() {
    const reset=state.global && stageEl.querySelector('.wf-fit-reset');
    if (reset) reset.hidden=state.autoFit;
    const world = stageEl.querySelector('.wf-world');
    if (world) {
      world.style.transform = `translate(${state.panX}px, ${state.panY}px) scale(${state.scale})`;
    }
  }

  function captureOverlayFocus(overlayHost) {
    if (!overlayHost || typeof document === 'undefined') return null;
    const active = document.activeElement;
    if (!active || !overlayHost.contains(active)) return null;
    const field = active.getAttribute?.('data-flow-field');
    if (!field) return null;
    return {
      field,
      interactionKey: active.getAttribute('data-interaction-key') || '',
      qIdx: active.getAttribute('data-q-idx') || '',
      selStart: typeof active.selectionStart === 'number' ? active.selectionStart : null,
      selEnd: typeof active.selectionEnd === 'number' ? active.selectionEnd : null,
    };
  }

  function restoreOverlayFocus(overlayHost, saved) {
    if (!overlayHost || !saved) return;
    let selector = `[data-flow-field="${saved.field}"]`;
    if (saved.interactionKey) selector += `[data-interaction-key="${saved.interactionKey}"]`;
    if (saved.qIdx) selector += `[data-q-idx="${saved.qIdx}"]`;
    const target = overlayHost.querySelector(selector);
    if (target && typeof target.focus === 'function') {
      target.focus({ preventScroll: true });
      if (saved.selStart !== null && typeof target.setSelectionRange === 'function') {
        try { target.setSelectionRange(saved.selStart, saved.selEnd ?? saved.selStart); } catch {}
      }
    }
  }

  function reconcileTierRows(tierEl, rowGroups, colWidthCss, hasBottomPortFn, isNarrow) {
    while (tierEl.children.length > rowGroups.length) {
      tierEl.lastElementChild.remove();
    }
    for (let rIdx = 0; rIdx < rowGroups.length; rIdx++) {
      const rowItems = rowGroups[rIdx];
      let rowEl = tierEl.children[rIdx];
      if (!rowEl) {
        rowEl = document.createElement('div');
        tierEl.appendChild(rowEl);
      }
      const nextRowCls = `wf-card-row cols-${rowItems.length}`;
      if (rowEl.className !== nextRowCls) rowEl.className = nextRowCls;
      if (rowEl.style.getPropertyValue('--wf-card-w') !== colWidthCss) {
        rowEl.style.setProperty('--wf-card-w', colWidthCss);
      }
      const hasBottom = hasBottomPortFn(rIdx, rowGroups.length);
      for (let cIdx = 0; cIdx < rowItems.length; cIdx++) {
        const w = rowItems[cIdx];
        let cardEl = cardElById.get(w.id);
        if (!cardEl) {
          cardEl = htmlToElement(renderMemberCard(w, hasBottom, isNarrow));
          cardElById.set(w.id, cardEl);
        } else {
          patchMemberCardEl(cardEl, w, hasBottom);
        }
        // Only move in DOM when position actually changed (preserves focus & text selection!)
        if (rowEl.children[cIdx] !== cardEl) {
          rowEl.insertBefore(cardEl, rowEl.children[cIdx] || null);
        }
      }
      while (rowEl.children.length > rowItems.length) {
        rowEl.lastElementChild.remove();
      }
    }
  }

  function renderGlobal(width) {
    const raw=state.overview;
    onOverview?.(raw);
    const previous=dismissStore.readMap(GLOBAL_KEY);
    if (raw && !raw.partial) {
      const visible=new Set(raw.nodes.map(n=>n.id));
      for (const [id,r] of Object.entries(previous)) {
        if (!visible.has(id) || r.card?.archived) delete previous[id];
      }
      dismissStore.writeMap(GLOBAL_KEY,previous);
    }
    const {snapshot,wokenIds,nextDismissedMap,watermarkUpdated}=dismissStore.applyToSnapshot(GLOBAL_KEY,{workers:raw?.nodes || [],wrappedWorkers:[]});
    if (wokenIds.length || watermarkUpdated) {
      const observed={},dismissed={},wake={};
      for (const [id,r] of Object.entries(previous)) {
        if (!nextDismissedMap[id]) wake[id]=r.dismissedAt;
        else if (JSON.stringify(r)!==JSON.stringify(nextDismissedMap[id])) {
          observed[id]=r.dismissedAt;
          dismissed[id]=nextDismissedMap[id];
        }
      }
      void syncCanvas({wake,dismissed,observed});
    }
    state.globalExpanded=expandedParents(raw?.links || [],state.foldedParents);
    const view=raw && globalCanvas(raw,snapshot.workers,state.globalExpanded,readSavedOrder(GLOBAL_KEY));
    const nodes=view?.nodes || [];
    if (view && state.selectedNodeId && !nodes.some(n=>n.id===state.selectedNodeId)) {
      state.selectedNodeId=null;
      clearDetail();
    }
    let shell=stageEl.querySelector('.wf-global');
    if (!shell) {
      resetCanvasDomRefs();
      stageEl.innerHTML='<div class="flow-canvas-shell wf-global" data-flow-canvas="1"><div class="wf-viewport"><div class="wf-world"><svg class="wf-wires-svg" aria-hidden="true"></svg><div class="wf-forest"></div></div></div><div class="wf-overlays-host"></div></div>';
      shell=stageEl.querySelector('.wf-global');
      if (state.global) {
        const fit=document.createElement('button');
        fit.className='flow-dock-btn wf-fit-reset';
        fit.type='button';
        fit.dataset.flowAction='fit-view';
        fit.hidden=true;
        fit.innerHTML=uiIcon('fit',14)+'<span>'+esc(tr().fitBtn)+'</span>';
        shell.append(fit);
      }
    }
    shell.classList.toggle('is-narrow',width<540);
    shell.classList.toggle('is-wide',width>=540);
    const tiers={overview:view,primaryWorkers:nodes,reviewWorkers:[],empty:!nodes.length};
    currentTiers=tiers;
    if (view?.partial) {
      const warning=overview.t('部分对话未同步，请刷新','Some chats unavailable. Refresh to retry.');
      shell.title=warning;
    } else shell.removeAttribute('title');
    const forest=shell.querySelector('.wf-forest');
    const byId=new Map(nodes.map(n=>[n.id,n]));
    const parents=new Set(view?.links.map(([from])=>from));
    const markup=view?.groups.map(rows=>'<div class="wf-line">'+rows.map(layer=>
      '<div class="wf-layer">'+layer.map(id=>renderMemberCard(byId.get(id),parents.has(id),width<540)).join('')+'</div>').join('')+'</div>').join('');
    const empty=state.overviewError || view?.partial ? overview.t('未能读取全部任务，请刷新','Some tasks unavailable. Refresh to retry.') :
      view ? overview.t('暂无活跃对话','No active conversations') : tr().loadingFlow;
    const html=markup || '<div class="flow-empty-desc">'+esc(empty)+'</div>';
    if (forest._rendered!==html) { forest.innerHTML=html; forest._rendered=html; }
    for (const el of forest.querySelectorAll('[data-node-id]')) overview.decorate(el,byId.get(el.dataset.nodeId).sessionId);
    if (!nodes.length) shell.querySelector('svg').innerHTML='';
    currentTopologyKey=JSON.stringify([view?.links,view?.merges]);
    paintWires(tiers,{topologyKey:currentTopologyKey});
    const host=shell.querySelector('.wf-overlays-host');
    const count=snapshot.wrappedWorkers.length;
    const dock=count && !(state.selectedNodeId || state.mergeTarget || state.wrappedDrawerOpen || state.feedOpen)
      ? `<div class="flow-dock"><button type="button" class="flow-dock-btn subtle-wrapped" data-flow-action="open-wrapped">${esc(tr().dockWrappedBtn(count))}</button></div>` : '';
    const overlay=dock+renderSelectedDrawer(tiers)+renderWrappedDrawer(snapshot)+renderFeedModal();
    if (overlay!==lastOverlayHtml) {
      const saved=captureOverlayFocus(host);
      lastOverlayHtml=overlay;
      host.innerHTML=overlay;
      restoreOverlayFocus(host,saved);
    }
    if (!nodes.length) shell.querySelector('.wf-world').style.transform='';
    else fitChancery();
    syncElapsedTicker(tiers);
  }

  function render() {
    if (!stageEl) return;
    const projectedSnap = getProjectedSnapshot();
    updateHeaderIndicators(projectedSnap);
    syncLockButtonUi();
    renderTaskPopover();

    const prevFeedBody = stageEl.querySelector('#wf-feed-scroll-body');
    const hadFeedBody = Boolean(prevFeedBody);
    const prevFeedNearBottom = hadFeedBody
      ? ((prevFeedBody.scrollHeight - prevFeedBody.scrollTop - prevFeedBody.clientHeight) < 48)
      : true;
    const prevFeedScrollTop = hadFeedBody ? prevFeedBody.scrollTop : 0;

    const txt = tr();
    const measuredW = stageEl.clientWidth || state.containerWidth || 400;
    state.containerWidth = measuredW;
    overview.header(new Set([projectedSnap?.lead,...allTreeWorkers(projectedSnap?.workers)].map(n=>n?.sessionId)));
    if (lockBtnEl) lockBtnEl.hidden=false;
    if (taskBtnEl) taskBtnEl.hidden=!!state.global;
    if (state.global) {
      renderGlobal(measuredW);
      restoreFeedScroll(hadFeedBody,prevFeedNearBottom,prevFeedScrollTop);
      return;
    }

    if (state.loading && !state.snapshot) {
      resetCanvasDomRefs();
      stageEl.innerHTML = `
        <div class="flow-canvas-shell" data-flow-canvas="1" data-wf-mode="loading">
          <div class="flow-empty-wrap">
            <div class="flow-skeleton-card">
              <div class="flow-skel-line w-60"></div>
              <div class="flow-skel-line w-40"></div>
              <div class="flow-empty-desc">${esc(txt.loadingFlow)}</div>
            </div>
          </div>
        </div>
      `;
      return;
    }

    const orderedSnapshot = projectedSnap
      ? { ...projectedSnap, workers: applySavedWorkerOrder(projectedSnap.workers, orderSessionKey()) }
      : null;
    const tiers = buildWorkflowTiers(orderedSnapshot);
    currentTiers = tiers;
    const wrappedWorkers = Array.isArray(projectedSnap?.wrappedWorkers) ? projectedSnap.wrappedWorkers : [];
    const wrappedCount = wrappedWorkers.length;
    const hasDrawer = Boolean(state.selectedNodeId || state.addDrawerOpen || state.wrappedDrawerOpen || state.mergeTarget || state.feedOpen);

    if (tiers.empty) {
      resetCanvasDomRefs();
      const allWrapped = wrappedCount > 0;
      const isEnLoc = String(typeof getLocale === 'function' ? getLocale() : 'zh-CN').toLowerCase().startsWith('en');
      const quickCards = isEnLoc ? QUICK_LAUNCH_CARDS.en : QUICK_LAUNCH_CARDS['zh-CN'];
      stageEl.innerHTML = `
        <div class="flow-canvas-shell" data-flow-canvas="1" data-wf-mode="empty">
          ${renderDegradedBannerHtml()}
          <div class="flow-empty-wrap">
            <div class="flow-hero-stage">
              <div class="flow-hero-badge ${allWrapped ? 'is-calm-done' : ''}">
                ${uiIcon(allWrapped ? 'check' : 'spark', 22)}
              </div>
              <div class="flow-hero-copy">
                <h3 class="flow-empty-title">${esc(allWrapped ? txt.allWrappedTitle : txt.emptyTitle)}</h3>
                <p class="flow-empty-desc">${esc(allWrapped ? txt.allWrappedDesc(wrappedCount) : txt.emptyDesc)}</p>
              </div>
              <div class="flow-empty-actions">
                <button type="button" class="flow-hero-btn primary" data-flow-action="open-add">${esc(allWrapped ? txt.launchBtnShort : txt.emptyLaunchBtn)}</button>
                ${allWrapped
                  ? `<button type="button" class="flow-hero-btn secondary" data-flow-action="open-wrapped">${esc(txt.viewWrappedBtn(wrappedCount))}</button>`
                  : `<button type="button" class="flow-hero-btn secondary" data-flow-action="open-task-pop">${esc(txt.emptySwitchBtn)}</button>`
                }
              </div>
              ${!allWrapped ? `
                <div class="flow-quick-section">
                  <div class="flow-quick-head">${esc(txt.quickLaunchTitle)}</div>
                  <div class="flow-quick-grid">
                    ${quickCards.map((q) => `
                      <button type="button" class="flow-quick-card" data-flow-action="quick-launch-preset" data-preset-id="${esc(q.id)}" ${state.submitting ? 'disabled' : ''}>
                        <span class="flow-quick-card-icon">${uiIcon(q.icon, 14)}</span>
                        <span class="flow-quick-card-name">${esc(q.name)}</span>
                        <span class="flow-quick-card-sub">${esc(q.sub)}</span>
                      </button>
                    `).join('')}
                  </div>
                </div>
              ` : ''}
            </div>
          </div>
          ${renderWrappedDrawer(projectedSnap)}
          ${renderAddDrawer()}
          ${renderFeedModal()}
        </div>
      `;
      restoreFeedScroll(hadFeedBody, prevFeedNearBottom, prevFeedScrollTop);
      return;
    }

    const primaryCols = resolveColumnCount(measuredW, tiers.primaryWorkers.length);
    const reviewCols = tiers.hasReviewTier ? resolveColumnCount(measuredW, tiers.reviewWorkers.length) : 1;
    const isNarrow = measuredW < 460;

    // Split primaryWorkers into explicit visual rows so last row centers cleanly (e.g. 2+1 on 400px!)
    const primaryRows = [];
    for (let i = 0; i < tiers.primaryWorkers.length; i += primaryCols) {
      primaryRows.push(tiers.primaryWorkers.slice(i, i + primaryCols));
    }
    const reviewRows = [];
    if (tiers.hasReviewTier) {
      for (let i = 0; i < tiers.reviewWorkers.length; i += reviewCols) {
        reviewRows.push(tiers.reviewWorkers.slice(i, i + reviewCols));
      }
    }

    const widthFor = (cols) => isNarrow
      ? (cols === 1 ? 'min(300px, calc(100% - 8px))' : 'calc((100% - 12px) / 2)')
      : (cols === 3 ? 'minmax(196px, 232px)' : (cols === 2 ? 'minmax(204px, 264px)' : '288px'));

    const upstream = state.snapshot?.upstreamSession || tiers.lead?.upstreamSession || null;
    const upstreamBarHtml = upstream && upstream.sessionUrl ? `
      <button type="button" class="wf-upstream-bar" ${jumpAttrs({ sessionId: upstream.id }, upstream.sessionUrl)} title="${esc(upstream.title || '')}">
        <span class="wf-upstream-arrow" aria-hidden="true">↑</span>
        <span class="wf-upstream-text">${esc(upstream.mode === 'parent-view' ? txt.upstreamParentView : `${txt.upstreamMiddlePrefix}${upstream.title || ''}`)}</span>
        ${uiIcon('arrow', 11)}
      </button>
    ` : '';

    // Incremental Canvas Shell (Optimization-3): preserve viewport, scroll, focus, text selection & card DOM refs!
    let shell = stageEl.querySelector(':scope > .flow-canvas-shell[data-wf-mode="canvas"]');
    if (!shell) {
      resetCanvasDomRefs();
      stageEl.innerHTML = `
        <div class="flow-canvas-shell ${isNarrow ? 'is-narrow' : 'is-wide'}" data-flow-canvas="1" data-wf-mode="canvas">
          <div class="wf-degraded-slot"></div>
          <div class="wf-viewport">
            <div class="wf-world">
              <svg class="wf-wires-svg" aria-hidden="true"></svg>
              <div class="wf-tree">
                <div class="wf-lead-row"></div>
                <div class="wf-tier-block" data-tier="primary"></div>
              </div>
            </div>
          </div>
          <div class="flow-dock"></div>
          <div class="wf-overlays-host"></div>
        </div>
      `;
      shell = stageEl.querySelector(':scope > .flow-canvas-shell[data-wf-mode="canvas"]');
    }

    const nextShellCls = `flow-canvas-shell ${isNarrow ? 'is-narrow' : 'is-wide'} ${tiers.isDeepTree ? 'is-deep-tree' : ''}`.replace(/\s+/g, ' ').trim();
    if (shell.className !== nextShellCls) shell.className = nextShellCls;

    const degradedSlot = shell.querySelector(':scope > .wf-degraded-slot');
    if (degradedSlot) {
      const nextDegradedHtml = renderDegradedBannerHtml();
      if (degradedSlot.dataset.degradedHtml !== nextDegradedHtml) {
        degradedSlot.dataset.degradedHtml = nextDegradedHtml;
        degradedSlot.innerHTML = nextDegradedHtml;
      }
    }

    const world = shell.querySelector('.wf-world');
    const nextTransform = `translate(${state.panX}px, ${state.panY}px) scale(${state.scale})`;
    if (world && world.style.transform !== nextTransform) {
      world.style.transform = nextTransform;
    }

    const treeEl = shell.querySelector('.wf-tree');
    const nextTreeCls = `wf-tree ${tiers.isDeepTree ? 'is-recursive' : ''}`.trim();
    if (treeEl && treeEl.className !== nextTreeCls) treeEl.className = nextTreeCls;

    // Ensure structural mode inside .wf-tree matches flat vs recursive without replacing .wf-viewport
    if (treeEl) {
      const curMode = treeEl.dataset.treeMode || 'flat';
      const nextMode = tiers.isDeepTree ? 'recursive' : 'flat';
      if (curMode !== nextMode) {
        treeEl.dataset.treeMode = nextMode;
        subtreeElById.clear();
        if (nextMode === 'recursive') {
          treeEl.innerHTML = '<div class="wf-subtree wf-root-subtree"><div class="wf-subtree-head wf-lead-row"></div><div class="wf-subtree-children" data-tier="root-children"></div></div>';
        } else {
          treeEl.innerHTML = '<div class="wf-lead-row"></div><div class="wf-tier-block" data-tier="primary"></div>';
        }
        lastWireGeometryKey = '';
      }
    }

    // Reconcile Lead row (upstream bar + Lead card reused by ID)
    const leadRow = shell.querySelector('.wf-lead-row');
    if (leadRow) {
      const prevUpKey = leadRow.dataset.upstreamKey || '';
      const nextUpKey = upstream && upstream.sessionUrl ? `${upstream.id}|${upstream.mode || ''}|${upstream.title || ''}|${upstream.sessionUrl}` : '';
      if (prevUpKey !== nextUpKey) {
        leadRow.dataset.upstreamKey = nextUpKey;
        const oldBar = leadRow.querySelector(':scope > .wf-upstream-bar');
        if (oldBar) oldBar.remove();
        if (upstreamBarHtml) {
          leadRow.insertBefore(htmlToElement(upstreamBarHtml), leadRow.firstChild);
        }
      }

      if (!leadCardEl || leadCardEl.getAttribute('data-node-id') !== tiers.lead.id || !leadRow.contains(leadCardEl)) {
        const oldLead = leadRow.querySelector(':scope > .wf-lead-card');
        if (oldLead) oldLead.remove();
        leadCardEl = htmlToElement(renderLeadCard(tiers.lead, tiers));
        leadRow.appendChild(leadCardEl);
      } else {
        patchLeadCardEl(leadCardEl, tiers.lead, tiers);
      }
    }

    if (tiers.isDeepTree) {
      // Arbitrary-depth N-level recursive tree reconciliation (reuses DOM refs across all depths!)
      const visibleIds = new Set();
      const topoTokens = [];
      const rootKidsWrap = treeEl?.querySelector('.wf-subtree-children[data-tier="root-children"]');
      if (rootKidsWrap) {
        for (let i = 0; i < tiers.primaryWorkers.length; i++) {
          const childSubEl = reconcileSubtreeEl(tiers.primaryWorkers[i], isNarrow, visibleIds, topoTokens);
          if (rootKidsWrap.children[i] !== childSubEl) {
            rootKidsWrap.insertBefore(childSubEl, rootKidsWrap.children[i] || null);
          }
        }
        while (rootKidsWrap.children.length > tiers.primaryWorkers.length) {
          rootKidsWrap.lastElementChild.remove();
        }
      }
      for (const [id, el] of cardElById.entries()) {
        if (!visibleIds.has(id)) {
          el.remove();
          cardElById.delete(id);
        }
      }
      for (const [id, el] of subtreeElById.entries()) {
        if (!visibleIds.has(id)) {
          el.remove();
          subtreeElById.delete(id);
        }
      }
      currentTopologyKey = `recursive|${tiers.lead.id}|${isNarrow ? 'n' : 'w'}|${topoTokens.join(',')}`;
    } else {
      // Classic 1-level responsive orthogonal bus-tree reconciliation
      const liveWorkerIds = new Set([
        ...tiers.primaryWorkers.map((w) => w.id),
        ...tiers.reviewWorkers.map((w) => w.id),
      ]);
      for (const [id, el] of cardElById.entries()) {
        if (!liveWorkerIds.has(id)) {
          el.remove();
          cardElById.delete(id);
        }
      }

      const primaryTierEl = treeEl?.querySelector(':scope > .wf-tier-block[data-tier="primary"]');
      if (primaryTierEl) {
        reconcileTierRows(
          primaryTierEl,
          primaryRows,
          widthFor(primaryCols),
          (rIdx, totalRows) => tiers.hasReviewTier && rIdx === totalRows - 1,
          isNarrow
        );
      }

      let reviewTierEl = treeEl?.querySelector(':scope > .wf-tier-block[data-tier="review"]');
      if (tiers.hasReviewTier) {
        if (!reviewTierEl && treeEl) {
          reviewTierEl = document.createElement('div');
          reviewTierEl.className = 'wf-tier-block wf-tier-review';
          reviewTierEl.setAttribute('data-tier', 'review');
          treeEl.appendChild(reviewTierEl);
        }
        if (reviewTierEl) {
          reconcileTierRows(reviewTierEl, reviewRows, widthFor(reviewCols), () => false, isNarrow);
        }
      } else if (reviewTierEl) {
        reviewTierEl.remove();
      }

      currentTopologyKey = [
        tiers.lead.id,
        primaryCols,
        reviewCols,
        isNarrow ? 'n' : 'w',
        primaryRows.map((r) => r.map((w) => w.id).join(',')).join('/'),
        reviewRows.map((r) => r.map((w) => w.id).join(',')).join('/'),
      ].join('|');
    }

    for (const [id,el] of cardElById) overview.decorate(el,el.getAttribute('data-feed-session'));
    // Reconcile Dock in place
    const dockEl = shell.querySelector(':scope > .flow-dock');
    if (dockEl) {
      const nextDockCls = `flow-dock ${hasDrawer ? 'shifted' : ''}`.trim();
      if (dockEl.className !== nextDockCls) dockEl.className = nextDockCls;
      const dockKey = `${txt.fitBtn}|${txt.addNodeBtn}|${wrappedCount}|${state.wrappedDrawerOpen ? 1 : 0}`;
      if (dockEl.dataset.dockKey !== dockKey) {
        dockEl.dataset.dockKey = dockKey;
        dockEl.innerHTML = `
          <button type="button" class="flow-dock-btn" data-flow-action="fit-view">${uiIcon('fit', 12)}<span>${esc(txt.fitBtn)}</span></button>
          <span class="flow-dock-sep"></span>
          <button type="button" class="flow-dock-btn primary" data-flow-action="open-add">${uiIcon('plus', 12)}<span>${esc(txt.addNodeBtn)}</span></button>
          ${wrappedCount > 0 ? `
            <span class="flow-dock-sep"></span>
            <button type="button" class="flow-dock-btn subtle-wrapped ${state.wrappedDrawerOpen ? 'active' : ''}" data-flow-action="open-wrapped">${esc(txt.dockWrappedBtn(wrappedCount))}</button>
          ` : ''}
        `;
      }
    }

    // Reconcile Overlays (drawers & feed modal) separately without touching canvas viewport!
    const overlayHost = shell.querySelector(':scope > .wf-overlays-host');
    if (overlayHost) {
      const nextOverlayHtml = `${renderSelectedDrawer(tiers)}${renderWrappedDrawer(projectedSnap)}${renderAddDrawer()}${renderFeedModal()}`;
      if (nextOverlayHtml !== lastOverlayHtml) {
        const savedFocus = captureOverlayFocus(overlayHost);
        lastOverlayHtml = nextOverlayHtml;
        overlayHost.innerHTML = nextOverlayHtml;
        restoreOverlayFocus(overlayHost, savedFocus);
      }
    }

    // Only recompute & repaint SVG wires when topology, column count, card geometry or wire tone changed!
    paintWires(tiers, { topologyKey: currentTopologyKey });
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => {
        if (currentTiers && !currentTiers.empty) {
          paintWires(currentTiers, { topologyKey: currentTopologyKey });
        }
      });
    }
    syncElapsedTicker(tiers);
    restoreFeedScroll(hadFeedBody, prevFeedNearBottom, prevFeedScrollTop);
  }

  function restoreFeedScroll(hadFeedBody, wasNearBottom, prevScrollTop) {
    if (!state.feedOpen) return;
    const el = stageEl.querySelector('#wf-feed-scroll-body');
    if (!el) return;
    if (state.feedFirstScrollPending && state.feedData) {
      // Small overflows used to leave only half the first prompt tag visible.
      const first=el.querySelector('.wf-feed-user-tag');
      const overflow=el.scrollHeight-el.clientHeight;
      const tagBottom=first && first.getBoundingClientRect().bottom-el.getBoundingClientRect().top+el.scrollTop;
      el.scrollTop = first && overflow<tagBottom ? 0 : el.scrollHeight;
      state.feedFirstScrollPending = false;
    } else if (hadFeedBody) {
      el.scrollTop = wasNearBottom ? el.scrollHeight : prevScrollTop;
    }
  }

  function stopFeedPolling() {
    feedGeneration++;
    state.feedInFlight = false;
    if (state.feedPollTimer) {
      clearInterval(state.feedPollTimer);
      state.feedPollTimer = null;
    }
  }

  // History pages are user-driven. Keep their cursor and scroll independent of live revisions.
  async function loadEarlierMessages() {
    const cursor = state.olderCursor;
    if (!cursor || state.olderBusy || state.feedInFlight) return;
    const gen = feedGeneration;
    state.olderBusy = true;
    try {
      const page = await callTool('flow_node_feed', {
        sessionId: state.feedSessionId, workingDir: state.workingDir || '',
        locale: getLocale?.() || 'zh-CN', cursor, limit: 40,
      });
      if (gen !== feedGeneration) return;
      if (!Array.isArray(page?.items) || page.sessionId !== state.feedSessionId) throw Error();
      const prev = stageEl.querySelector('#wf-feed-scroll-body');
      const offset = prev ? prev.scrollHeight - prev.scrollTop : 0;
      const seen = new Set([...state.olderItems, ...(state.feedData?.items || [])].map(it => it.id));
      state.olderItems = [...page.items.filter(it => !seen.has(it.id)), ...state.olderItems];
      state.olderCursor = page.nextCursor !== cursor ? page.nextCursor : '';
      render();
      const next = stageEl.querySelector('#wf-feed-scroll-body');
      if (next) next.scrollTop = next.scrollHeight - offset;
    } catch {
      if (gen === feedGeneration) onToast(tr().feedError);
    } finally {
      if (gen === feedGeneration) state.olderBusy = false;
    }
  }

  async function refreshFeedModal(force = false) {
    if (!state.feedOpen || !state.feedSessionId || state.feedInFlight || state.olderBusy) return;
    const targetSid = state.feedSessionId;
    const gen = feedGeneration;
    const valid = () => gen === feedGeneration && state.feedOpen && state.feedSessionId === targetSid;
    state.feedInFlight = true;
    try {
      const loc = typeof getLocale === 'function' ? getLocale() : 'zh-CN';
      const data = await callTool('flow_node_feed', {
        sessionId: targetSid,
        workingDir: state.workingDir || '',
        locale: loc,
        limit: 16,
        knownFeedRevision: force ? -1 : (typeof state.feedRevision === 'number' ? state.feedRevision : -1),
        ...(force ? { force: true } : {}),
      });
      if (!valid()) return;
      if (data?.sessionId && data.sessionId !== targetSid) throw new Error(tr().feedError);
      if (data && data.changed === false && state.feedData) {
        if (typeof data.feedRevision === 'number') state.feedRevision = data.feedRevision;
        const wasLoading = state.feedLoading || Boolean(state.feedError);
        state.feedLoading = false;
        state.feedError = '';
        if (wasLoading) render();
        return;
      }
      if (Array.isArray(data?.items)) {
        const nextSig = data.feedSignature || '';
        const nextRev = typeof data.feedRevision === 'number' ? data.feedRevision : -1;
        const changed = force || state.feedError || data.offline || nextRev !== state.feedRevision || !state.feedData || !nextSig || nextSig !== state.feedSignature;
        state.feedLoading = false;
        state.feedError = '';
        state.feedRevision = nextRev;
        feedCacheBySession.set(targetSid, { data, signature: nextSig, feedRevision: nextRev });
        if (feedCacheBySession.size > 24) {
          const oldest = feedCacheBySession.keys().next().value;
          feedCacheBySession.delete(oldest);
        }
        if (changed) {
          if (data.offline) state.feedError = tr().feedError;
          if (nextRev !== state.feedData?.feedRevision || nextSig !== state.feedSignature || !state.olderItems.length) {
            state.olderItems = [];
            state.olderCursor = data.nextCursor;
          }
          state.feedData = data;
          state.feedSignature = nextSig;
          render();
          ensureNodeInteractionsLoaded(state.feedMeta, data);
        }
      } else {
        throw new Error(tr().feedError);
      }
    } catch (err) {
      if (!valid()) return;
      state.feedLoading = false;
      state.feedError = (err instanceof Error && err.message) ? err.message : tr().feedError;
      render();
    } finally {
      if (valid()) state.feedInFlight = false;
    }
  }

  function openFeedModal(meta) {
    if (!meta || !meta.sessionId) return;
    overview.clear();
    stopFeedPolling();
    clearDetail();
    state.selectedNodeId = null;
    state.selectedDetail = null;
    state.traceOpen = false;
    state.addDrawerOpen = false;
    state.wrappedDrawerOpen = false;
    state.taskMenuOpen = false;
    state.feedOpen = true;
    state.feedSessionId = meta.sessionId;
    state.feedMeta = meta;
    const cached = feedCacheBySession.get(meta.sessionId) || null;
    state.olderItems = [];
    state.olderBusy = false;
    state.olderCursor = cached?.data?.nextCursor;
    state.feedData = cached ? cached.data : null;
    state.feedSignature = cached ? cached.signature : '';
    state.feedRevision = cached ? cached.feedRevision : -1;
    state.feedLoading = !cached;
    state.feedError = cached?.data.offline ? tr().feedError : '';
    state.feedFirstScrollPending = true;
    state.feedExpandedUsers = new Set();
    state.feedExpandedTools = new Set();
    render();
    ensureNodeInteractionsLoaded(meta, cached?.data || null);
    void refreshFeedModal(false);
    state.feedPollTimer = setInterval(() => {
      if (!state.active || !state.feedOpen || state.feedError || document.hidden) return;
      void refreshFeedModal(false);
    }, 1500);
  }

  function closeFeedModal() {
    if (!state.feedOpen) return;
    stopFeedPolling();
    state.olderItems = [];
    state.feedOpen = false;
    state.feedSessionId = '';
    state.feedMeta = null;
    state.feedData = null;
    state.feedSignature = '';
    state.feedRevision = -1;
    state.feedLoading = false;
    state.feedError = '';
    render();
  }

  function reorderWorkerSlots(sourceId, targetId) {
    if (state.global) {
      if (!currentTiers?.overview) return;
      const ids=currentTiers.overview.roots.map(n=>n.id);
      const from=ids.indexOf(sourceId), to=ids.indexOf(targetId);
      if (from<0 || to<0 || from===to) return;
      ids.splice(to,0,...ids.splice(from,1));
      const order=mergeRootOrder(readSavedOrder(GLOBAL_KEY),ids);
      writeSavedOrder(GLOBAL_KEY,order);
      void syncCanvas({order});
      render();
      return;
    }
    if (!sourceId || !targetId || sourceId === targetId || !state.snapshot?.workers) return;
    const key = orderSessionKey();
    const cur = applySavedWorkerOrder(state.snapshot.workers, key).slice();
    const fromIdx = cur.findIndex((w) => w.id === sourceId);
    const toIdx = cur.findIndex((w) => w.id === targetId);
    if (fromIdx < 0 || toIdx < 0 || fromIdx === toIdx) return;
    const [moved] = cur.splice(fromIdx, 1);
    cur.splice(toIdx, 0, moved);
    writeSavedOrder(key, cur.map((w) => w.id));
    state.snapshot = { ...state.snapshot, workers: cur };
    render();
  }

  function stopElapsedTicker() {
    if (state.elapsedTimer) {
      clearInterval(state.elapsedTimer);
      state.elapsedTimer = null;
    }
  }

  function syncElapsedTicker(tiers) {
    const allVis = tiers && !tiers.empty
      ? (tiers.isDeepTree ? allTreeWorkers(tiers.primaryWorkers) : [...tiers.primaryWorkers, ...tiers.reviewWorkers])
      : [];
    const hasRunning = Boolean(
      state.active
      && (
        (state.feedOpen && (state.feedData?.phase || state.feedMeta?.phase) === 'running')
        || allVis.some((w) => !w.archived && (w.phase === 'running' || w.isCoordinating))
      )
    );
    if (!hasRunning) {
      stopElapsedTicker();
      return;
    }
    if (state.elapsedTimer) return;
    state.elapsedTimer = setInterval(() => {
      if (!state.active || document.hidden) return;
      const els = stageEl.querySelectorAll('.wf-elapsed-live[data-started-at]');
      if (els.length === 0) {
        stopElapsedTicker();
        return;
      }
      const txt = tr();
      els.forEach((el) => {
        const ts = Number(el.getAttribute('data-started-at') || 0);
        if (ts > 0) el.textContent = formatElapsedDuration(ts, txt);
      });
    }, 1000);
  }

  // Re-layout & redraw wires seamlessly whenever the sidebar is resized (400px <-> 720px)
  let resizeObserver = null;
  if (typeof ResizeObserver !== 'undefined' && stageEl) {
    resizeObserver = new ResizeObserver((entries) => {
      const nextW = Math.round(entries[0]?.contentRect?.width || 0);
      if (nextW > 0 && Math.abs(nextW - state.containerWidth) >= 4) {
        state.containerWidth = nextW;
        if (state.active) render();
      } else if (state.active && currentTiers && !currentTiers.empty) {
        paintWires(currentTiers, { topologyKey: currentTopologyKey });
        fitChancery();
      }
    });
    resizeObserver.observe(stageEl);
  }

  function hasActiveRunningWork() {
    const snap = state.snapshot;
    if (!snap) return false;
    return allTreeWorkers(snap.workers).some((w) => !w.archived && (w.phase === 'running' || w.phase === 'queued'));
  }

  function computeNextPollDelayMs() {
    if (state.global || state.taskMenuOpen) return 5100;
    if (state.snapshot?.indexRetryPending && state.snapshot?.indexRetryAt) {
      const untilRetry = Number(state.snapshot.indexRetryAt) - Date.now() + 60;
      return Math.max(POLL_BACKOFF_MS[0], Math.min(3000, untilRetry));
    }
    const activeWork = hasActiveRunningWork();
    const effectiveIdx = activeWork
      ? Math.max(0, state.idleStreak - 1)
      : state.idleStreak;
    return POLL_BACKOFF_MS[Math.min(effectiveIdx, POLL_BACKOFF_MS.length - 1)];
  }

  function stopPolling() {
    if (state.pollTimer) {
      clearTimeout(state.pollTimer);
      state.pollTimer = null;
    }
  }

  function scheduleNextPoll(delayOverride = null) {
    stopPolling();
    if (!state.active) return;
    const delay = typeof delayOverride === 'number' && delayOverride > 0
      ? delayOverride
      : computeNextPollDelayMs();
    state.currentPollDelayMs = delay;
    state.pollTimer = setTimeout(() => {
      state.pollTimer = null;
      if (!state.active) return;
      if (typeof document !== 'undefined' && document.hidden) {
        scheduleNextPoll(POLL_BACKOFF_MS[POLL_BACKOFF_MS.length - 1]);
        return;
      }
      if (state.inFlight) {
        void checkForegroundWhileBusy();
        scheduleNextPoll(POLL_BACKOFF_MS[0]);
      } else {
        void refreshSnapshot(false, { isPollTick: true });
      }
    }, delay);
  }

  function startPolling() {
    state.idleStreak = 0;
    state.currentPollDelayMs = POLL_BACKOFF_MS[0];
    scheduleNextPoll(POLL_BACKOFF_MS[0]);
  }

  function resetPollBackoff({ immediate = false, force = false } = {}) {
    state.idleStreak = 0;
    state.currentPollDelayMs = POLL_BACKOFF_MS[0];
    if (!state.active || (typeof document !== 'undefined' && document.hidden)) return;
    if (immediate) {
      void refreshSnapshot(force);
      scheduleNextPoll(POLL_BACKOFF_MS[0]);
    } else {
      scheduleNextPoll(POLL_BACKOFF_MS[0]);
    }
  }

  function refreshSnapshot(force = false, { isPollTick = false } = {}) {
    if (globalOnly) {
      // No foreground context, document polling or session snapshots in Chancery.
      if (state.inFlightPromise) {
        if (force) state.pendingForce = true;
        return state.inFlightPromise;
      }
      state.inFlightPromise = overview.read(force).finally(() => {
        state.inFlightPromise = null;
        if (!state.active) return;
        if (state.pendingForce) {
          state.pendingForce = false;
          return refreshSnapshot(true);
        }
        scheduleNextPoll(5100);
      });
      return state.inFlightPromise;
    }
    const sid = effectiveSessionId();
    // In-flight dedupe: merge concurrent flow_snapshot queries for the same session!
    if (state.inFlight && state.inFlightPromise && state.inFlightSid === sid) {
      if (!force || state.inFlightForce) {
        return state.inFlightPromise;
      }
      state.pendingRefresh = true;
      state.pendingForce = true;
      if (!state.pendingRefreshPromise) {
        state.pendingRefreshPromise = state.inFlightPromise.then(() => {
          state.pendingRefreshPromise = null;
          if (!state.active) return undefined;
          return refreshSnapshot(true);
        });
      }
      return state.pendingRefreshPromise;
    }

    if (state.taskMenuOpen) void refreshSessions();
    void overview.read(force);
    const reqGen = ++snapshotReqGen;
    state.inFlight = true;
    state.inFlightForce = Boolean(force);
    state.inFlightSid = sid;
    state.pendingRefresh = false;
    state.pendingForce = false;
    if (force) {
      state.idleStreak = 0;
    }
    if (!state.snapshot) {
      state.loading = true;
      render();
    }

    const runPromise = (async () => {
      try {
        const loc = typeof getLocale === 'function' ? getLocale() : 'zh-CN';
        const data = await callTool('flow_snapshot', {
          sessionId: sid,
          workingDir: state.workingDir || '',
          knownRevision: force ? -1 : state.revision,
          knownForegroundSeq: getForegroundSeq?.() ?? 0,
          forceRefresh: force,
          locale: loc,
        });
        if (reqGen !== snapshotReqGen || (sid && effectiveSessionId() !== sid)) return data;
        if (data?.foregroundSession && typeof onForegroundSession === 'function') {
          onForegroundSession(data.foregroundSession);
        }
        if (reqGen !== snapshotReqGen) return data;
        if (sid && effectiveSessionId() !== sid) return data;
        if (!sid && data?.sessionId && !state.sessionId) {
          state.sessionId = data.sessionId;
        }
        if (data && data.changed !== false && (data.lead !== undefined || Array.isArray(data.workers))) {
          const activeSid = effectiveSessionId() || data.sessionId || '';
          const prevRev = state.revision;
          const nextRev = typeof data.revision === 'number' ? data.revision : state.revision + 1;
          state.snapshot = data;
          state.revision = nextRev;
          if (nextRev !== prevRev || force) {
            state.idleStreak = 0;
          }
          if (activeSid) cacheSnapshotFor(activeSid, state.snapshot, state.revision);
          render();
          if (state.selectedNodeId) {
            const selNode = findNodeMetaById(state.selectedNodeId);
            if (selNode) ensureNodeInteractionsLoaded(selNode, state.selectedDetail);
          } else if (state.feedOpen && state.feedSessionId) {
            const modalNode = [data.lead, ...allTreeWorkers(data.workers)].find((w) => w?.sessionId === state.feedSessionId) || state.feedMeta;
            if (modalNode) ensureNodeInteractionsLoaded(modalNode, state.feedData);
          }
        } else if (data && data.changed === false && !force) {
          if (isPollTick) {
            state.idleStreak = Math.min(state.idleStreak + 1, POLL_BACKOFF_MS.length + 2);
          } else {
            state.idleStreak = 0;
          }
        }
        return data;
      } catch {
        if (reqGen === snapshotReqGen) {
          if (!state.snapshot) { state.loading = false; render(); }
          state.idleStreak = Math.min(state.idleStreak + 1, POLL_BACKOFF_MS.length + 2);
        }
        return null;
      } finally {
        if (reqGen === snapshotReqGen) {
          state.loading = false;
          state.inFlight = false;
          state.inFlightPromise = null;
          state.inFlightForce = false;
          state.inFlightSid = '';
          if (state.pendingRefresh && state.active) {
            const nextForce = state.pendingForce;
            state.pendingRefresh = false;
            state.pendingForce = false;
            if (!state.pendingRefreshPromise) {
              void refreshSnapshot(nextForce);
            }
          } else if (state.active) {
            scheduleNextPoll();
          }
        }
      }
    })();

    state.inFlightPromise = runPromise;
    return runPromise;
  }

  let menuGen=0;
  async function refreshSessions() {
    const request=++menuGen;
    const gen = contextGeneration;
    try {
      const data = await callTool('flow_sessions', { limit: 40, sessionId: effectiveSessionId() });
      if (request===menuGen && gen === contextGeneration && data && Array.isArray(data.sessions)) {
        state.sessions = data.sessions;
        if (typeof data.activeRootSessionId === 'string') {
          state.activeRootSessionId = data.activeRootSessionId;
        }
        renderTaskPopover();
        updateHeaderIndicators();
      }
    } catch {}
  }

  async function loadTeamOptions() {
    try {
      const data = await callTool('flow_team_options', { sessionId: effectiveSessionId() });
      if (data) {
        state.teamOptions = data;
        render();
      }
    } catch {}
  }

  async function loadSelectedWorkerDetail(node) {
    const gen = detailGeneration;
    if (!node || !node.sessionId || node.kind === 'lead') return;
    try {
      const loc = typeof getLocale === 'function' ? getLocale() : 'zh-CN';
      const data = await callTool('flow_worker_detail', {
        sessionId: node.sessionId,
        workingDir: state.workingDir || '',
        locale: loc,
      });
      if (data && gen === detailGeneration && state.selectedNodeId === node.id) {
        state.selectedDetail = data;
        render();
      }
    } catch {}
  }

  let checkingForeground = false;
  async function checkForegroundWhileBusy() {
    if (checkingForeground) return;
    const gen = contextGeneration;
    checkingForeground = true;
    try {
      const data = await callTool('studio_read', { op: 'pollOpenFile', payload: { foregroundOnly: true } });
      if (gen === contextGeneration && state.active && data?.foregroundSession) onForegroundSession?.(data.foregroundSession);
    } catch { /* The next visible tick retries. */ }
    finally { checkingForeground = false; }
  }

  // Smooth pan & zoom
  let dragging = false;
  let sx = 0, sy = 0, ox = 0, oy = 0;

  listen(stageEl, 'pointerdown', (e) => {
    const shell = e.target.closest('[data-flow-canvas="1"]');
    if (!shell) return;
    if (e.target.closest('[draggable="true"], [data-flow-action], [data-flow-stop], .flow-dock, .flow-drawer, .wf-feed-overlay, .flow-empty-card')) return;
    dragging = true;
    sx = e.clientX;
    sy = e.clientY;
    ox = state.panX;
    oy = state.panY;
    shell.classList.add('dragging');
  });

  listen(window, 'pointermove', (e) => {
    if (!dragging) return;
    state.autoFit=false;
    state.panX = ox + (e.clientX - sx);
    state.panY = oy + (e.clientY - sy);
    applyWorldTransform();
  });

  listen(window, 'pointerup', () => {
    if (!dragging) return;
    dragging = false;
    const shell = stageEl.querySelector('[data-flow-canvas="1"]');
    if (shell) shell.classList.remove('dragging');
  });

  listen(stageEl, 'wheel', (e) => {
    if (!state.active || !e.target.closest('[data-flow-canvas="1"]')) return;
    if (e.target.closest('.flow-drawer, .wf-feed-modal')) return;
    e.preventDefault();
    if (state.global) {
      // Scale around the pointer so even a wide tree can be inspected in place.
      const viewport=stageEl.querySelector('.wf-viewport').getBoundingClientRect();
      const scale=Math.max(0.01,Math.min(2,state.scale*(e.deltaY<0?1.14:1/1.14)));
      const ratio=scale/state.scale;
      state.panX+=(e.clientX-viewport.left-state.panX)*(1-ratio);
      state.panY+=(e.clientY-viewport.top-state.panY)*(1-ratio);
      state.scale=scale;
      state.autoFit=false;
      applyWorldTransform();
      return;
    }
    const step = e.deltaY < 0 ? 0.08 : -0.08;
    state.scale = Math.max(0.68, Math.min(1.45, Number((state.scale + step).toFixed(2))));
    applyWorldTransform();
  }, { passive: false });

  listen(stageEl, 'input', (e) => {
    const f = e.target.getAttribute('data-flow-field');
    if (f === 'role') state.draftRole = e.target.value;
    if (f === 'prompt') state.draftPrompt = e.target.value;
    if (f === 'plan-feedback') {
      const k = e.target.getAttribute('data-interaction-key') || '';
      if (k) getInteractionDraft(k).planFeedback = e.target.value;
    }
    if (f === 'question-text') {
      const k = e.target.getAttribute('data-interaction-key') || '';
      const qIdx = Number(e.target.getAttribute('data-q-idx') || 0);
      if (k) {
        const d = getInteractionDraft(k);
        d.textByQ.set(qIdx, e.target.value);
        d.inlineError = '';
      }
    }
  });

  // Slot-only drag & drop reordering when order lock is unlocked (strictly preserves orthogonal grid)
  listen(stageEl, 'dragstart', (e) => {
    if (state.orderLocked) return;
    if (e.target.closest('button')) { e.preventDefault(); return; }
    const card = e.target.closest('[data-flow-card="1"][draggable="true"]');
    if (!card) return;
    dragSourceId = card.getAttribute('data-node-id') || null;
    if (!dragSourceId) return;
    card.classList.add('is-dragging');
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', dragSourceId); } catch {}
    }
  });

  listen(stageEl, 'dragover', (e) => {
    if (state.orderLocked || !dragSourceId) return;
    const targetCard = e.target.closest('[data-flow-card="1"][draggable="true"]');
    if (!targetCard) return;
    const tid = targetCard.getAttribute('data-node-id');
    if (!tid || tid === dragSourceId) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
    stageEl.querySelectorAll('.wf-card.is-drop-target').forEach((el) => {
      if (el !== targetCard) el.classList.remove('is-drop-target');
    });
    targetCard.classList.add('is-drop-target');
  });

  listen(stageEl, 'dragleave', (e) => {
    const targetCard = e.target.closest('[data-flow-card="1"][draggable="true"]');
    if (targetCard && !targetCard.contains(e.relatedTarget)) {
      targetCard.classList.remove('is-drop-target');
    }
  });

  listen(stageEl, 'drop', (e) => {
    if (state.orderLocked) return;
    const targetCard = e.target.closest('[data-flow-card="1"][draggable="true"]');
    const srcId = dragSourceId;
    const tid = targetCard?.getAttribute('data-node-id') || '';
    stageEl.querySelectorAll('.wf-card.is-drop-target, .wf-card.is-dragging').forEach((el) => {
      el.classList.remove('is-drop-target', 'is-dragging');
    });
    dragSourceId = null;
    if (!targetCard || !srcId || !tid || srcId === tid) return;
    e.preventDefault();
    e.stopPropagation();
    reorderWorkerSlots(srcId, tid);
  });

  listen(stageEl, 'dragend', () => {
    dragSourceId = null;
    stageEl.querySelectorAll('.wf-card.is-drop-target, .wf-card.is-dragging').forEach((el) => {
      el.classList.remove('is-drop-target', 'is-dragging');
    });
  });

  let lastNodeClick = { id: '', ts: 0 };

  function findNodeMetaById(nid) {
    if (state.global) return currentTiers?.overview?.nodes.find(n=>n.id===nid);
    const all = [state.snapshot?.lead, ...allTreeWorkers(getProjectedSnapshot()?.workers)].filter(Boolean);
    return all.find((n) => n.id === nid) || null;
  }

  const dismissing = new Set();

  async function handleAction(el) {
    const act = el.getAttribute('data-flow-action');
    const txt = tr();
    if (act !== 'select-node') {
      lastNodeClick = { id: '', ts: 0 };
    }
    if (act?.startsWith('merge-')) return overview.action(el,act.slice(6));
    if (['select-node','close-drawer','open-approval','open-wrapped','open-add'].includes(act)) overview.clear();
    if (act === 'retry-index') {
      resetPollBackoff({ immediate: true, force: true });
      return;
    }
    if (act === 'toggle-subtree') {
      const nid = el.getAttribute('data-toggle-node-id') || el.getAttribute('data-node-id') || '';
      const node = nid ? findNodeMetaById(nid) : null;
      if (node && Array.isArray(node.children) && node.children.length > 0) {
        if (state.global) {
          const focused=document.activeElement===el;
          if (!state.foldedParents.delete(nid)) state.foldedParents.add(nid);
          render();
          if (focused) stageEl.querySelector('[data-toggle-node-id="'+CSS.escape(nid)+'"]')?.focus({preventScroll:true});
          return;
        }
        const curExpanded = isSubtreeExpanded(node, manualCollapsedMap);
        manualCollapsedMap.set(nid, curExpanded);
        render();
      }
      return;
    }
    if (act === 'dismiss-node') {
      const nid = el.getAttribute('data-dismiss-node-id') || '';
      const node = nid ? findNodeMetaById(nid) : null;
      if (!node || node.kind === 'lead') return;
      const key = dismissRootKey();
      const target = node.sessionId;
      if (dismissing.has(target)) return;
      if (state.global) {
        const original=state.overview?.nodes.find(n=>n.id===nid) || {...node,children:[]};
        if (!target || original.approvalGroup) return;
        const at=Date.now();
        let mode, result, message=txt.dismissedToast;
        const isInboxTask=original.inbox===true && ['session','ticket'].includes(original.kind);
        const orphan=['error','interrupted','stopped'].includes(original.phase) &&
          ['worker','session','ticket'].includes(original.kind);
        if (orphan && !isInboxTask) message=overview.t('仅在画布收起，未能确认已无上级和待处理事项','Hidden only. Could not verify orphan status and inactivity.');
        const canRequestDismiss=!state.overview?.partial && !original.archived && original.lastActivityAt &&
          (orphan || isInboxTask || (original.phase==='done' && ['ticket','session'].includes(original.kind)));
        if (canRequestDismiss) {
          dismissing.add(target);
          try {
            result=await callTool('flow_overview',{action:'dismiss',target,id:String(original.lastActivityAt)});
            if (['archived','handled'].includes(result?.mode)) mode=result.mode;
          } catch {
            result={code:'NO_RECEIPT',total:1};
          } finally { dismissing.delete(target); }
        }
        if (result?.code==='PARTIAL' || (result?.code==='NO_RECEIPT' && result.total>1)) {
          const count=result.done?.length || 0;
          onToast(overview.t('仅确认处理 '+count+'/'+result.total+' 项，请核对左侧收件箱',
            'Confirmed '+count+'/'+result.total+' items. Check the inbox.'),5000);
          void overview.read(true);
          return;
        }
        if (mode) {
          if (result?.total>1) {
            const count=result.total, archived=result.archivedCount;
            message=archived===count
              ? overview.t('主对话和 '+(count-1)+' 个子工单已全部归档','Archived the conversation and '+(count-1)+' tickets.')
              : overview.t('已归档 '+archived+' 项，另有 '+(count-archived)+' 项仅标为已处理',archived+' archived, '+(count-archived)+' marked handled only.');
          } else if (mode==='archived') message=orphan ? overview.t('已收起并自动归档无主停摆任务','Hidden and archived the stopped orphan task.') : txt.archivedToast;
          else message=txt.handledToast;
        } else if (isInboxTask) {
          // Never hide a sidebar inbox task into local 已收尾 if complete_sessions did not succeed.
          const reason=result?.reason || result?.code || (state.overview?.partial ? 'STALE' : 'UNVERIFIED');
          if (reason==='ACTIVE_CHILDREN') message=overview.t('仍有子任务在运行，暂不能标为已处理','Subtasks are still running. Cannot mark handled yet.');
          else if (reason==='RUNNING') message=overview.t('任务仍在运行中，暂不能标为已处理','Task is still running. Cannot mark handled yet.');
          else if (reason==='PENDING_APPROVAL') message=overview.t('仍有待拍板事项，暂不能标为已处理','Pending approvals or questions remain. Cannot mark handled yet.');
          else if (reason==='PINNED') message=overview.t('已置顶任务暂不能归档','Pinned tasks cannot be archived.');
          else if (reason==='PROTECTED') message=overview.t('受保护或特殊类型任务，请到左侧栏处理','Protected or special task. Please handle it in the sidebar.');
          else if (reason==='CHILD_CONFLICT') message=overview.t('存在异常或未核验子工单，暂不能联动归档','Unverified or failed child tickets found. Cannot archive together.');
          else if (reason==='STALE' || reason==='PRECONDITION_FAILED') message=overview.t('任务状态刚有变化，已保留卡片并刷新','Task state just changed. Keeping card and refreshing.');
          else if (reason==='CURRENT') message=overview.t('宿主暂不支持归档当前会话，请到左侧栏处理','Host declined archiving the current chat. Please handle it in the sidebar.');
          else if (reason==='NO_RECEIPT') message=overview.t('未收到宿主归档回执，已保留卡片，请刷新核对左侧栏','No archival receipt from host. Card kept; refresh to verify.');
          else if (result?.code && result.code!=='UNVERIFIED') message=overview.t('宿主未确认归档，已保留卡片以与左侧栏保持一致','Host declined archival. Keeping card in sync with sidebar.');
          else message=overview.t('未通过安全核验，已保留卡片以与左侧栏保持一致','Safety check did not pass. Keeping card in sync with sidebar.');
          onToast(message,4000);
          if (['STALE','PRECONDITION_FAILED','NO_RECEIPT','HOST_REFUSED','UNKNOWN'].includes(reason) ||
              (result?.code && result.code!=='UNVERIFIED')) void overview.read(true);
          return;
        } else if (result?.code==='CURRENT') message=overview.t('仅在画布收起，当前对话请到左侧标为已处理','Hidden only. Handle the current chat in the sidebar.');
        else if (result?.code==='UNVERIFIED' && !orphan) message=overview.t('仅在画布收起，未通过安全核验，左侧状态不变','Hidden only. Safety checks did not pass.');
        else if (result?.code==='HOST_REFUSED') message=overview.t('已收起，宿主未确认归档','Hidden. Host did not confirm archival.');
        else if (result && (!orphan || result.code!=='UNVERIFIED')) message=txt.localToast;
        if (mode) {
          const removed=new Set(result.done || [target]);
          const map=dismissStore.readMap(GLOBAL_KEY);
          for (const id of removed) delete map['global-'+id];
          dismissStore.writeMap(GLOBAL_KEY,map);
          if (state.overview) state.overview.nodes=state.overview.nodes.filter(n=>!removed.has(n.sessionId));
          void syncCanvas();
        } else {
          const record=dismissStore.dismissNode(GLOBAL_KEY,original,at,null,true);
          void syncCanvas({dismissed:{[nid]:record}});
        }
        if (!state.global) return;
        if (state.selectedNodeId===nid) { clearDetail(); state.selectedNodeId=null; }
        render();
        onToast(message);
        if (mode) void overview.read(true);
        return;
      }
      // Use the unfiltered node so hidden descendants still block completion.
      const original = allTreeWorkers(state.snapshot.workers).find(n => n.id === nid) || node;
      const viewer = state.snapshot.viewedFromSessionId || state.snapshot.sessionId;
      let toast = txt.dismissedToast;
      let mode = null;
      if (!node.archived && completionTree(state.snapshot, original, effectiveSessionId())) {
        dismissing.add(target);
        let res;
        try {
          res = await callTool('flow_complete_session', { sessionId: viewer, target, nodeId: nid });
        } catch (e) {
          res = { code: e?.code || e?.message };
        } finally {
          dismissing.delete(target);
        }
        const code = String(res?.code || '');
        if (/PRECONDITION_FAILED/.test(code)) {
          if (key === dismissRootKey()) {
            onToast(txt.changedToast);
            void refreshSnapshot(true);
          }
          return;
        }
        if (!code && ['archived', 'handled'].includes(res?.mode)) mode = res.mode;
        toast = mode === 'archived' ? txt.archivedToast : mode === 'handled' ? txt.handledToast
          : /UNSUPPORTED_CAPABILITY/.test(code) ? txt.unsupportedToast
          : /REMOTE_/.test(code) ? txt.remoteToast
          : /DENIED|FORBIDDEN|UNAUTHORIZED|NOT_APPROVED|PERMISSION|NOT_GRANTED/i.test(code) ? txt.deniedToast : txt.localToast;
      }
      dismissStore.dismissNode(key, original, Date.now(), mode || (toast === txt.remoteToast ? 'unknown' : null));
      if (key !== dismissRootKey()) return;
      if (state.selectedNodeId === nid) {
        clearDetail();
        state.selectedNodeId = null;
        state.traceOpen = false;
      }
      render();
      onToast(toast);
      if (mode || toast !== txt.dismissedToast) void refreshSnapshot(true);
      return;
    }
    if (act === 'restore-node') {
      const nid = el.getAttribute('data-restore-node-id') || '';
      if (state.global) {
        const archived=dismissStore.readMap(GLOBAL_KEY)[nid]?.card?.archived;
        if (dismissStore.restoreNode(GLOBAL_KEY,nid)) {
          void syncCanvas({dismissed:{[nid]:dismissStore.readMap(GLOBAL_KEY)[nid]}});
          const ancestors=new Set();
          revealAncestors(nid,state.overview?.links || [],ancestors);
          for (const id of ancestors) state.foldedParents.delete(id);
          state.wrappedDrawerOpen=false;
          render();
          onToast(archived ? txt.restoredArchived : txt.restoredToast,1700);
        }
        return;
      }
      const archived = getProjectedSnapshot()?.wrappedWorkers?.find(w => w.id === nid)?.archived;
      if (nid && dismissStore.restoreNode(dismissRootKey(), nid, { snapshot: state.snapshot, manualCollapsedMap })) {
        const afterSnap = getProjectedSnapshot();
        if (state.wrappedDrawerOpen && (!afterSnap?.wrappedWorkers || afterSnap.wrappedWorkers.length === 0)) {
          state.wrappedDrawerOpen = false;
        }
        render();
        onToast(archived ? txt.restoredArchived : txt.restoredToast, 1700);
      }
      return;
    }
    // Any explicit user interaction resets idle poll backoff to high-responsiveness mode
    resetPollBackoff({ immediate: false });

    if (act === 'close-feed' || act === 'close-feed-backdrop') {
      closeFeedModal();
      return;
    }

    if (act === 'older-feed') {
      await loadEarlierMessages();
      return;
    }

    if (act === 'retry-feed') {
      state.feedError = '';
      state.feedLoading = true;
      render();
      void refreshFeedModal(true);
      return;
    }

    if (act === 'toggle-feed-user') {
      const iid = el.getAttribute('data-item-id') || '';
      if (iid) {
        if (state.feedExpandedUsers.has(iid)) state.feedExpandedUsers.delete(iid);
        else state.feedExpandedUsers.add(iid);
        render();
      }
      return;
    }

    if (act === 'toggle-feed-tools') {
      const iid = el.getAttribute('data-item-id') || '';
      if (iid) {
        if (state.feedExpandedTools.has(iid)) state.feedExpandedTools.delete(iid);
        else state.feedExpandedTools.add(iid);
        render();
      }
      return;
    }

    if (act === 'feed-open-doc') {
      const docPath = el.getAttribute('data-doc-path') || '';
      closeFeedModal();
      if (docPath && typeof onOpenDoc === 'function') onOpenDoc(docPath);
      return;
    }

    if (act === 'open-approval') {
      const nid = el.getAttribute('data-approval-node-id') || el.getAttribute('data-node-id') || '';
      if (!nid) return;
      state.selectedNodeId = nid;
      state.addDrawerOpen = false;
      state.wrappedDrawerOpen = false;
      state.traceOpen = false;
      state.selectedDetail = null;
      render();
      const found = findNodeMetaById(nid);
      if (found) {
        ensureNodeInteractionsLoaded(found);
        clearDetail();
        void loadSelectedWorkerDetail(found);
      }
      return;
    }

    if (act === 'interaction-retry') {
      const cid = el.getAttribute('data-companion-id') || '';
      const ref = el.getAttribute('data-interaction-ref') || '';
      if (cid && ref) void loadInteractionDetail({ companionId: cid, ref }, true);
      return;
    }

    if (act === 'interaction-switch') {
      const ownerKey = el.getAttribute('data-owner-key') || '';
      const idx = Number(el.getAttribute('data-idx') || 0);
      const cid = el.getAttribute('data-companion-id') || '';
      const ref = el.getAttribute('data-interaction-ref') || '';
      if (ownerKey) state.interactionActiveIdx.set(ownerKey, idx);
      render();
      if (cid && ref) void loadInteractionDetail({ companionId: cid, ref }, false);
      return;
    }

    if (act === 'interaction-toggle-opt') {
      const key = el.getAttribute('data-interaction-key') || '';
      const qIdx = Number(el.getAttribute('data-q-idx') || 0);
      const multi = el.getAttribute('data-multi') === '1';
      const label = el.getAttribute('data-opt-label') || '';
      if (!key || !label) return;
      const draft = getInteractionDraft(key);
      let set = draft.choicesByQ.get(qIdx);
      if (!set) {
        set = new Set();
        draft.choicesByQ.set(qIdx, set);
      }
      if (multi) {
        if (set.has(label)) set.delete(label);
        else set.add(label);
      } else {
        if (set.has(label)) set.clear();
        else { set.clear(); set.add(label); }
      }
      draft.inlineError = '';
      render();
      return;
    }

    if (act === 'interaction-allow' || act === 'interaction-deny' || act === 'interaction-open-cindy' || act === 'interaction-submit-question') {
      const cid = el.getAttribute('data-companion-id') || '';
      const ref = el.getAttribute('data-interaction-ref') || '';
      if (!cid || !ref) return;
      const key = interactionKey(cid, ref);
      const draft = getInteractionDraft(key);
      if (draft.submitting) return;
      const detail = state.interactionDetails.get(key)?.detail || null;
      const loc = typeof getLocale === 'function' ? getLocale() : 'zh-CN';

      let toolArgs = { companionId: cid, interactionRef: ref, locale: loc };
      if (act === 'interaction-open-cindy') {
        toolArgs.openInCindy = true;
      } else if (act === 'interaction-allow' || act === 'interaction-deny') {
        const iKind = el.getAttribute('data-interaction-kind') || detail?.kind || 'permission';
        const decision = act === 'interaction-allow' ? 'allow' : 'deny';
        const ans = { kind: iKind, decision };
        if (iKind === 'plan' && decision === 'deny' && draft.planFeedback.trim()) {
          ans.feedback = draft.planFeedback.trim();
        }
        toolArgs.answer = ans;
      } else if (act === 'interaction-submit-question') {
        const qs = Array.isArray(detail?.questions) ? detail.questions : [];
        const answers = qs.map((_, qIdx) => {
          const choices = [...(draft.choicesByQ.get(qIdx) || [])];
          const text = (draft.textByQ.get(qIdx) || '').trim();
          return text ? { choices, text } : { choices };
        });
        if (answers.length === 0 || answers.some((a) => a.choices.length === 0 && !a.text)) {
          draft.inlineError = txt.approvalQuestionNeedAll;
          render();
          return;
        }
        toolArgs.answer = { kind: 'question', answers };
      }

      draft.submitting = true;
      draft.inlineError = '';
      render();
      try {
        const res = await callTool('flow_interaction_answer', toolArgs);
        if (res?.ok && (res.answered === true || res.opened === true)) {
          if (res.answered === true) {
            removeInteractionLocally(cid, ref);
            void refreshSnapshot(true);
          }
          onToast(res.message || txt.opened);
        } else if (res?.ok && res.cancelled) {
          onToast(res.message || '');
        } else if (res?.errorCode === 'ALLOW_IN_CINDY' || res?.allowInCindy) {
          draft.allowInCindy = true;
          draft.inlineError = res.message || '';
          onToast(res.message || '');
        } else if (res?.errorCode === 'TARGET_UNAVAILABLE' || res?.cleared) {
          removeInteractionLocally(cid, ref);
          onToast(res.message || '');
          void refreshSnapshot(true);
        } else {
          draft.inlineError = res?.message || '';
          if (res?.message) onToast(res.message);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        draft.inlineError = msg;
        onToast(msg);
      } finally {
        draft.submitting = false;
        render();
      }
      return;
    }

    if (act === 'select-node') {
      if (!state.orderLocked && !state.global) return;
      const nid = el.getAttribute('data-node-id');
      const feedSid = el.getAttribute('data-feed-session') || '';
      const now = Date.now();
      if (nid && feedSid && lastNodeClick.id === nid && (now - lastNodeClick.ts) <= 360) {
        lastNodeClick = { id: '', ts: 0 };
        const found = findNodeMetaById(nid);
        openFeedModal({
          sessionId: feedSid,
          role: found?.role || txt.currentTask, title:found?.title, label:found?.label,
          kind: found?.kind || 'worker',
          phase: found?.phase || 'idle',
          roundCount: Math.max(1, Number(found?.roundCount || found?.dispatchCount || 1)),
          modelDisplay: found?.modelDisplay || null,
          startedAt: found?.startedAt || found?.lastActivityAt || 0,
          sessionUrl: found?.sessionUrl || el.getAttribute('data-session-url') || '',
          relatedDocPath: found?.relatedDocPath || null,
          pendingQuestion: found?.pendingQuestion || '',
          pendingInteractions: found?.pendingInteractions || [],
        });
        return;
      }
      lastNodeClick = { id: nid || '', ts: now };
      state.selectedNodeId = state.selectedNodeId === nid ? null : nid;
      state.addDrawerOpen = false;
      state.wrappedDrawerOpen = false;
      state.traceOpen = false;
      state.selectedDetail = null;
      render();
      if (state.selectedNodeId) {
        const found = findNodeMetaById(state.selectedNodeId);
        if (found) {
          ensureNodeInteractionsLoaded(found);
          clearDetail();
          detailTimer = setTimeout(() => {
            if (state.selectedNodeId === found.id) void loadSelectedWorkerDetail(found);
          }, 365);
        }
      }
      return;
    }

    if (act === 'close-drawer') {
      state.selectedNodeId = null;
      state.addDrawerOpen = false;
      state.wrappedDrawerOpen = false;
      state.traceOpen = false;
      render();
      return;
    }

    if (act === 'open-wrapped') {
      state.wrappedDrawerOpen = !state.wrappedDrawerOpen;
      state.selectedNodeId = null;
      state.addDrawerOpen = false;
      state.traceOpen = false;
      render();
      return;
    }

    if (act === 'toggle-trace') {
      state.traceOpen = !state.traceOpen;
      render();
      return;
    }

    if (act === 'fit-view') {
      if (state.global) {
        state.autoFit=true;
        fitChancery();
        return;
      }
      state.panX = 0;
      state.panY = 0;
      state.scale = 1;
      applyWorldTransform();
      onToast(txt.centeredToast, 1700);
      return;
    }

    if (act === 'open-add') {
      state.addDrawerOpen = true;
      state.selectedNodeId = null;
      state.wrappedDrawerOpen = false;
      render();
      if (!state.teamOptions) void loadTeamOptions();
      return;
    }

    if (act === 'open-task-pop') {
      state.taskMenuOpen = true;
      renderTaskPopover();
      void refreshSessions();
      return;
    }

    if (act === 'add-tab-single') {
      state.addTab = 'single';
      render();
      return;
    }

    if (act === 'add-tab-template') {
      state.addTab = 'template';
      render();
      return;
    }

    if (act === 'pick-quick-role') {
      state.draftRole = el.getAttribute('data-role') || '';
      state.draftPrompt = el.getAttribute('data-prompt') || '';
      render();
      return;
    }

    if (act === 'pick-model') {
      try {
        const res = await callTool('flow_pick_model', { initial: state.draftModelRoute || undefined });
        if (res?.ok) {
          state.draftModelRoute = res.cleared ? null : (res.route || null);
          render();
        }
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    if (act === 'save-personal-role') {
      const role = state.draftRole.trim();
      if (!role) return;
      try {
        const res = await callTool('flow_save_presets', {
          saveRole: {
            id: `role-${Date.now()}`,
            role,
            prompt: state.draftPrompt.trim(),
            modelRoute: state.draftModelRoute || null,
          },
        });
        if (res?.personalRoles && state.teamOptions) {
          state.teamOptions.personalRoles = res.personalRoles;
        }
        onToast(txt.roleSavedToast);
        render();
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err));
      }
      return;
    }

    if (act === 'submit-single') {
      const role = state.draftRole.trim();
      if (!role || state.submitting) return;
      state.submitting = true;
      render();
      try {
        await callTool('flow_launch_team', {
          requestKey: `studio-add-${Date.now()}`,
          sourceSessionId: effectiveSessionId(),
          presetName: role,
          roles: [{
            role,
            prompt: state.draftPrompt.trim(),
            modelRoute: state.draftModelRoute || null,
          }],
        });
        state.addDrawerOpen = false;
        state.draftRole = '';
        state.draftPrompt = '';
        state.draftModelRoute = null;
        onToast(txt.launchedToast);
        void refreshSnapshot(true);
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err));
      } finally {
        state.submitting = false;
        render();
      }
      return;
    }

    if (act === 'launch-preset' || act === 'quick-launch-preset') {
      const pid = el.getAttribute('data-preset-id');
      const isEnLoc = String(typeof getLocale === 'function' ? getLocale() : 'zh-CN').toLowerCase().startsWith('en');
      const fallbackCards = isEnLoc ? QUICK_LAUNCH_CARDS.en : QUICK_LAUNCH_CARDS['zh-CN'];
      const preset = (state.teamOptions?.presets || []).find((p) => p.id === pid)
        || fallbackCards.find((p) => p.id === pid);
      if (!preset || state.submitting) return;
      state.submitting = true;
      render();
      try {
        await callTool('flow_launch_team', {
          requestKey: `studio-tpl-${Date.now()}`,
          sourceSessionId: effectiveSessionId(),
          presetName: preset.name,
          roles: preset.roles || [],
        });
        state.addDrawerOpen = false;
        onToast(txt.launchedToast);
        void refreshSnapshot(true);
      } catch (err) {
        onToast(err instanceof Error ? err.message : String(err));
      } finally {
        state.submitting = false;
        render();
      }
      return;
    }

    if (act === 'jump-session') {
      if (jumping) return;
      const url = el.getAttribute('data-url') || '';
      const link = /^cindy:\/\/session\/([a-z0-9_-]{1,128})(?:\?([^#]*))?$/i.exec(url);
      const device = new URLSearchParams(link?.[2]).get('device') || '';
      const raw = el.getAttribute('data-target-session') || link?.[1] || '';
      if (!raw) { onToast(txt.noSessionUrl); return; }
      const sid = device && !raw.includes('::') ? device + '::' + raw : raw;
      const upstream = state.snapshot?.upstreamSession;
      const projected = getProjectedSnapshot();
      const target = [...(state.global ? state.overview?.nodes || [] : []), projected?.lead, ...allTreeWorkers(projected?.workers), ...(projected?.wrappedWorkers || []), state.feedMeta]
        .find(w => w?.sessionId === raw || w?.sessionId === sid) ||
        { kind: 'lead', role: upstream?.title || txt.currentTask };
      const parentNode = target?.parentId ? findNodeMetaById(target.parentId) : null;
      const targetLeadSid = parentNode?.sessionId || leadSessionId();
      const meta = { ...target, sessionId: sid, sessionUrl: url };
      const showFeed = archived => {
        if (archived) meta.archived = true;
        if (!state.feedOpen || state.feedSessionId !== sid) openFeedModal(meta);
        else if (archived) { state.feedMeta = meta; render(); }
      };
      if (workerHere(meta)) { showFeed(false); return; }
      const context = contextGeneration;
      const feed = feedGeneration;
      const node = state.selectedNodeId;
      const wrapped = state.wrappedDrawerOpen;
      const merge = state.mergeTarget;
      const current = () => context === contextGeneration && feed === feedGeneration &&
        node === state.selectedNodeId && wrapped === state.wrappedDrawerOpen && merge===state.mergeTarget;
      jumping = true;
      el.disabled = true;
      el.setAttribute('aria-busy', 'true');
      try {
        const res = await callTool('flow_open_session', {
          sessionId: sid, sessionUrl: url, kind: meta.kind || 'ticket', archived: !!meta.archived,
          leadSessionId: targetLeadSid, locale: getLocale?.() || 'zh-CN',
        });
        if (!current()) return;
        if (res?.opened === true) {
          overview.clear();
          clearDetail();
          state.selectedNodeId = null;
          state.wrappedDrawerOpen = false;
          if (state.feedOpen) closeFeedModal();
          else render();
          onToast(res.message || txt.opened);
        } else if (res?.fallback === 'openLink') {
          const receipt = await openLink(res.sessionUrl || url);
          if (!current()) return;
          if (receipt?.isError) throw Error();
          // Old SDK only acknowledges the link request. Keep the conversation accessible.
          showFeed(false);
          onToast(txt.linkSent);
        } else {
          showFeed(res?.reason === 'archived');
          onToast(res?.message || txt.jumpFailed);
        }
      } catch {
        if (current()) {
          showFeed(false);
          onToast(txt.jumpFailed);
        }
      } finally {
        jumping = false;
        el.disabled = false;
        el.removeAttribute('aria-busy');
      }
      return;
    }

    if (act === 'open-doc') {
      const docPath = el.getAttribute('data-doc-path') || '';
      if (docPath && typeof onOpenDoc === 'function') {
        onOpenDoc(docPath);
      }
    }
  }

  listen(stageEl, 'dblclick', (e) => {
    if (e.target.closest('button.wf-merge-label') || (!state.orderLocked && !e.target.closest('[data-merge-queue]'))) return;
    // Ignore double-clicks on direct document buttons, corner seal, subtree toggle, dismiss button, or action buttons so they never trigger modal
    if (e.target.closest('.wf-approve-seal, .wf-subtree-toggle, .wf-restore-btn, .wf-doc-link-btn, .wf-wrapped-act, .flow-dock, .flow-add-drawer, .flow-hero-stage, .wf-feed-overlay')) return;
    const targetEl = e.target.closest('[data-feed-session]');
    if (!targetEl) return;
    const feedSid = targetEl.getAttribute('data-feed-session') || '';
    if (!feedSid) return;
    e.preventDefault();
    e.stopPropagation();
    const nid = targetEl.getAttribute('data-node-id') || '';
    const found = nid ? findNodeMetaById(nid) : null;
    const wrappedHit = !found
      ? (state.global ? state.overview?.nodes || [] : getProjectedSnapshot()?.wrappedWorkers || []).find((w) => w.sessionId === feedSid)
      : null;
    const source = targetEl.closest('[data-merge-queue]') && state.overview?.nodes.find(n=>n.sessionId===feedSid);
    const src = source || found || wrappedHit || {};
    openFeedModal({
      sessionId: feedSid,
      title:src.title || targetEl.querySelector('.wf-wrapped-title')?.title, label:src.label,
      role: src.role || targetEl.getAttribute('data-feed-role') || tr().currentTask,
      kind: src.kind || targetEl.getAttribute('data-feed-kind') || 'ticket',
      phase: src.phase || 'done',
      roundCount: Math.max(1, Number(src.roundCount || src.dispatchCount || 1)),
      modelDisplay: src.modelDisplay || null,
      startedAt: src.startedAt || src.lastActivityAt || 0,
      sessionUrl: src.sessionUrl || targetEl.getAttribute('data-session-url') || '',
      relatedDocPath: src.relatedDocPath || null,
      pendingQuestion: src.pendingQuestion || '',
      pendingInteractions: src.pendingInteractions || [],
    });
  });

  listen(stageEl, 'click', (e) => {
    const actEl = e.target.closest('[data-flow-action]');
    if (actEl && actEl.getAttribute('data-flow-action') === 'close-feed-backdrop' && e.target !== actEl) {
      return;
    }
    if (!actEl) {
      if (state.taskMenuOpen) {
        state.taskMenuOpen = false;
        renderTaskPopover();
      } else if (!e.target.closest('.flow-drawer, .flow-dock, .flow-empty-card')) {
        if (state.selectedNodeId || state.addDrawerOpen || state.wrappedDrawerOpen || state.mergeTarget) {
          overview.clear();
          state.selectedNodeId = null;
          state.addDrawerOpen = false;
          state.wrappedDrawerOpen = false;
          state.traceOpen = false;
          render();
        }
      }
      return;
    }
    e.stopPropagation();
    void handleAction(actEl);
  });

  if (lockBtnEl) {
    listen(lockBtnEl, 'click', (e) => {
      e.stopPropagation();
      state.orderLocked = !state.orderLocked;
      if (!state.orderLocked) {
        state.selectedNodeId = null;
        state.addDrawerOpen = false;
        state.wrappedDrawerOpen = false;
        closeFeedModal();
      }
      syncLockButtonUi();
      render();
      const txt = tr();
      onToast(state.orderLocked ? txt.orderLockedToast : txt.orderUnlockedToast, 1700);
    });
  }

  if (taskBtnEl) {
    listen(taskBtnEl, 'click', (e) => {
      e.stopPropagation();
      state.taskMenuOpen = !state.taskMenuOpen;
      renderTaskPopover();
      if (state.taskMenuOpen) void refreshSessions();
    });
  }

  if (taskPopEl) {
    listen(taskPopEl, 'click', (e) => {
      const pick = e.target.closest('[data-flow-action="pick-session"]');
      if (!pick) return;
      e.stopPropagation();
      const nextSid = pick.getAttribute('data-session-id') || '';
      const nextDir = pick.getAttribute('data-working-dir') || '';
      overview.clear();
      state.selectedSessionId = nextSid;
      state.workingDir = nextDir;
      state.taskMenuOpen = false;
      state.selectedNodeId = null;
      state.wrappedDrawerOpen = false;
      state.addDrawerOpen = false;
      state.panX = 0;
      state.panY = 0;
      state.scale = 1;
      invalidateContext();
      const hadCache = restoreCachedSnapshot(nextSid);
      render();
      resetPollBackoff({ immediate: true, force: !hadCache });
    });
  }

  listen(document, 'click', (e) => {
    if (state.taskMenuOpen && !e.target.closest('#flow-task-btn, #flow-task-popover')) {
      state.taskMenuOpen = false;
      renderTaskPopover();
    }
  });

  function onGlobalKeydown(e) {
    if (!state.active || e.key !== 'Escape') return;
    lastNodeClick = { id: '', ts: 0 };
    if (state.feedOpen) {
      e.preventDefault();
      closeFeedModal();
      return;
    }
    if (state.taskMenuOpen) {
      e.preventDefault();
      state.taskMenuOpen = false;
      renderTaskPopover();
      return;
    }
    if (state.wrappedDrawerOpen || state.mergeTarget) {
      overview.clear();
      e.preventDefault();
      state.wrappedDrawerOpen = false;
      render();
      return;
    }
    if (state.addDrawerOpen) {
      e.preventDefault();
      state.addDrawerOpen = false;
      render();
      return;
    }
    if (state.selectedNodeId) {
      e.preventDefault();
      state.selectedNodeId = null;
      state.traceOpen = false;
      render();
    }
  }
  listen(document, 'keydown', onGlobalKeydown);

  function onVisibilityOrFocus() {
    watchCanvas();
    if (!state.active || document.hidden) return;
    resetPollBackoff({ immediate: true, force: false });
  }
  listen(document, 'visibilitychange', onVisibilityOrFocus);
  listen(window, 'focus', onVisibilityOrFocus);

  return {
    setActive(isActive) {
      state.active = Boolean(isActive);
      watchCanvas();
      stageEl.hidden = !state.active;
      if (!state.active) {
        overview.clear();
        state.taskMenuOpen = false;
        renderTaskPopover();
        stopPolling();
        invalidateContext();
        stopElapsedTicker();
        return;
      }
      render();
      resetPollBackoff({ immediate: true, force: false });
    },
    setContext(sessionId, workingDir) {
      if (globalOnly) return;
      const nextSid = typeof sessionId === 'string' ? sessionId.trim() : '';
      const nextDir = typeof workingDir === 'string' ? workingDir.trim() : '';
      const changed = nextSid && nextSid !== state.sessionId;
      state.sessionId = nextSid;
      if (changed || (nextDir && !state.selectedSessionId)) state.workingDir = nextDir;
      if (changed) {
        state.global=false;
        watchCanvas();
        overview.clear();
        state.selectedSessionId = '';
        state.activeRootSessionId = '';
        state.taskMenuOpen = false;
        renderTaskPopover();
        state.selectedNodeId = null;
        state.selectedDetail = null;
        state.addDrawerOpen = false;
        state.wrappedDrawerOpen = false;
        state.panX = 0;
        state.panY = 0;
        state.scale = 1;
        invalidateContext();
        const hadCache = restoreCachedSnapshot(nextSid);
        if (state.active) {
          render();
          resetPollBackoff({ immediate: true, force: !hadCache });
        }
      }
      updateHeaderIndicators();
    },
    followForegroundSession(sessionId, workingDir = '') {
      if (globalOnly) return;
      const nextSid = typeof sessionId === 'string' ? sessionId.trim() : '';
      const nextDir = typeof workingDir === 'string' ? workingDir.trim() : '';
      if (!nextSid) return;
      const hadOverride = Boolean(state.selectedSessionId);
      const changed = nextSid !== state.sessionId || hadOverride;
      state.sessionId = nextSid;
      state.selectedSessionId = '';
      state.activeRootSessionId = '';
      if (changed || (nextDir && !state.selectedSessionId)) state.workingDir = nextDir;
      if (changed) {
        state.global=false;
        watchCanvas();
        overview.clear();
        state.selectedNodeId = null;
        state.selectedDetail = null;
        state.addDrawerOpen = false;
        state.wrappedDrawerOpen = false;
        state.taskMenuOpen = false;
        renderTaskPopover();
        state.panX = 0;
        state.panY = 0;
        state.scale = 1;
        invalidateContext();
        const hadCache = restoreCachedSnapshot(nextSid);
        if (state.active) {
          render();
          resetPollBackoff({ immediate: true, force: !hadCache });
        }
      }
      updateHeaderIndicators();
    },
    manualRefresh,
    syncActivity:()=>syncCanvas(),
    refresh(force = true) {
      state.idleStreak = 0;
      state.currentPollDelayMs = POLL_BACKOFF_MS[0];
      const p = refreshSnapshot(force);
      if (state.active) scheduleNextPoll(POLL_BACKOFF_MS[0]);
      return p;
    },
    getPollStateForTest() {
      return {
        delayMs: state.currentPollDelayMs,
        idleStreak: state.idleStreak,
        inFlight: state.inFlight,
      };
    },
    getRenderStatsForTest() {
      return {
        wirePaintCount,
        cachedCardCount: cardElById.size,
      };
    },
    injectSnapshotForTest(snapshot, opts = {}) {
      state.snapshot = snapshot;
      state.revision = snapshot?.revision ?? 1;
      state.loading = false;
      if (opts.selectedNodeId !== undefined) state.selectedNodeId = opts.selectedNodeId;
      if (opts.wrappedDrawerOpen !== undefined) state.wrappedDrawerOpen = Boolean(opts.wrappedDrawerOpen);
      if (opts.taskMenuOpen !== undefined) state.taskMenuOpen = Boolean(opts.taskMenuOpen);
      if (opts.activeRootSessionId !== undefined) state.activeRootSessionId = opts.activeRootSessionId;
      if (opts.sessions) state.sessions = opts.sessions;
      render();
    },
    dispose() {
      clearInterval(canvasTimer);
      state.active = false;
      listeners.abort();
      invalidateContext();
      stopPolling();
      stopFeedPolling();
      stopElapsedTicker();
      resetCanvasDomRefs();
      document.removeEventListener('keydown', onGlobalKeydown);
      document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      window.removeEventListener('focus', onVisibilityOrFocus);
      if (resizeObserver) resizeObserver.disconnect();
    },
  };
}
