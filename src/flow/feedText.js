// Deterministic local extraction. Never execute a command, inspect an output file,
// or interpolate a raw shell line, tool payload, URL or credential into the UI.
const sensitive = /(?:(?:\b|_)(?:[tmh]?otp|2fa|mfa|pin)(?:\b|_)|one[-_ ]?time[-_ ]?(?:pass(?:code|word)?|code)|(?:security|verification|login|sms|confirmation|authentication|authorization)[-_ ]?code|passcode|动态码|校验码|安全码|短信码|二次验证|登录码|认证码|授权口令|授权码|验证码|授权密钥|authorization|proxy-authorization|bearer\b|basic\s+[a-z0-9+/]+=*|cookie\b|api[-_ ]?key|access[-_ ]?key|token(?:\b|[_-])|auth[-_ ]?(?:key|code)|(?:^|[?&\s])(?:key|pwd)\s*[:=]|pass(?:word|wd)|secret|credential|private[-_ ]?key|签名参数|密码|口令|密钥|秘钥|令牌|凭据|(?:sk|rk|gh[pousr]|xox[baprs])[-_][\w-]{5,}|github_pat_|AKIA[A-Z0-9]{12,}|eyJ[\w-]+\.[\w.-]+|[\w-]{32,}|[a-z]+:\/\/[^\s/]*@|[?&](?:key|sig|auth|code)=)/i;
// Use the same credential test for message lines, filenames, tool hints and search terms.
function normalizedValue(value) {
  return String(value || '').normalize('NFKC').replace(/[\u200b-\u200f\ufeff]/g,'');
}
function privateValue(value) {
  const normalized=normalizedValue(value);
  return sensitive.test(normalized) || /^\s*["'\x60*]*(?:\d[ -]?){4,8}["'\x60*.，。]*\s*$/.test(normalized);
}
const str = value => typeof value === 'string' ? value.trim() : '';
const cut = (text,n) => {
  const chars=Array.from(text);
  return chars.length>n ? chars.slice(0,n-1).join('').trimEnd()+'…' : text;
};

export function visibleText(input) {
  // Redact before extracting sentences. Blank lines, Markdown fences and
  // punctuation between a credential label and its value do not end the field.
  let maskNext=false, numericTail=false;
  return str(input)
    .replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g,'[•••]')
    .split(/\r\n|[\n\r\u2028\u2029]/).map(line=>{
      const normalized=normalizedValue(line);
      const marked=privateValue(normalized);
      if ((maskNext || numericTail) && /^\s*(?:\x60{3}|~{3})\w*\s*$/.test(normalized)) return normalized.trim().slice(0,3);
      if ((maskNext || numericTail) && !/[\p{L}\p{N}]/u.test(normalized)) return '[•••]';
      // Text following a colon can describe the value on the next line.
      // Keep numeric fragments masked across separators, even with a suffix.
      const continuation=maskNext || (numericTail && /\p{N}/u.test(normalized));
      maskNext=sensitive.test(normalized);
      numericTail=continuation && /\p{N}/u.test(normalized);
      if (continuation) return '[•••]';
      if (!marked) return line;
      const first=line.match(/^.*?[。！？]/)?.[0];
      return first && !privateValue(first) ? first+' [•••]' : '[•••]';
    }).join('\n');
}

export function safeBase(value) {
  const path=str(value);
  if (!path || privateValue(path) || /[:][/][/]|[?#\r\n]/.test(path)) return '';
  const base=path.split(/[\\/]/).filter(Boolean).pop() || '';
  if (!/^[\p{L}\p{N}_.@()（） -]+$/u.test(base) || /^\.{1,2}$|^\.env\b|^id_(rsa|ed25519)/i.test(base)) return '';
  return cut(base,36);
}

export function sentence(input,limit=62) {
  const body=visibleText(str(input).slice(0,16000))
    .replace(/(?:\x60{3}|~{3})[\s\S]*?(?:\x60{3}|~{3}|$)/g,'\n');
  const lines=body.split(/\n+/);
  const hasBody=lines.some(x=>x.trim() && !/^\s*#/.test(x));
  for (let line of lines) {
    if (/^\s*#{1,6}\s/.test(line) && !/[。！？]/.test(line) && hasBody) continue;
    line=line.replace(/!?\[([^\]]{1,100})\]\([^)]+\)/g,'$1')
      .replace(/(?:https?|cindy|file):\/\/[^\s，。！？)]+/gi,'')
      .replace(/(?:[a-z]:[\\/]|(?:\.{1,2}\/)|~\/|(?<!\d)\/)[^\s\x60，。！？；）)]+/gi,'')
      .replace(/(?:receipt_status|errorCode|error_code|session_id|worker_id|task_id|status_code)\s*[:=：]\s*["']?[\w-]+["']?/gi,'')
      .replace(/\b(?:[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+|EACCES|ENOENT|ETIMEDOUT|ECONNREFUSED)\b/g,'')
      .replace(/^(?:\[?\s*(?:HTTP\s+)?[45]\d\d\]?|Error|错误|异常)\s*[:：-]\s*/i,'')
      .replace(/(?:\[•••\]|[#*\x60>]|^\s*(?:[-•+]|[0-9]+[.)、])\s*)/g,' ')
      .replace(/\s+/g,' ').trim()
      .replace(/^(?:(?:好的|收到|明白了?|没问题|辛苦了|大七|感谢|任务已完成|已完成交付|结论|结果如下|核心结论|最终结论|汇报如下|sure|thank you|thanks|done\b|summary\b|result\b)[,，。.!！:：\s]*)+/i,'')
      .replace(/^[\s，,：:；;、。-]+/,'').trim();
    if (!line || /^(?:[\[{}]|npm |node |git |curl |python3? |at \w+|Traceback)/i.test(line)) continue;
    for (const part of line.split(/[。！？!?]|[.](?=\s|$)/)) {
      const s=part.trim();
      if (/^(?:正在生成回复|正在处理新消息|已交付\s*[·•]\s*待处理|正在统筹下级任务|统筹中|待处理|推进中|进行中|已排队|待拍板|运行中|delivered\s*[·•]\s*pending|coordinating assignments|processing (?:a )?new message|(?:上次)?运行已正常结束|(?:正在)?推进当前任务|generating (?:a )?response|(?:last )?run (?:has )?(?:ended normally|completed successfully))[.…。\s]*$/i.test(s)) continue;
      if (s.length<2 || /^(?:OK|已完成|完成|已交付|已处理|执行中|正在处理|(?:正在)?推进(?:当前)?任务|processing|working on task)$/i.test(s)) continue;
      return cut(s,limit);
    }
  }
  return '';
}

export function summarizeFeed(data,locale='zh-CN') {
  const en=String(locale).startsWith('en');
  const items=data.items || [];
  const lastUser=items.findLastIndex(x=>x.kind==='user');
  const turn=items.slice(lastUser+1).reverse();
  const reply=turn.filter(x=>x.kind==='assistant').map(x=>sentence(x.text)).find(Boolean);
  const error=data.reason || turn.find(x=>x.kind==='error')?.text || '';
  const reason=sentence(error) || (/ENOENT|not found/i.test(error) ? (en?'File or directory not found.':'找不到所需文件或目录。') :
    /EACCES|PERMISSION_DENIED/i.test(error) ? (en?'Access denied.':'没有访问权限。') :
    /ETIMEDOUT|TIMEOUT/i.test(error) ? (en?'The request timed out.':'请求超时。') : '');
  const p=data.blocked ? 'blocked' : data.phase;
  if (['error','errored','failed','blocked','needs_fix'].includes(p) || data.outcome==='failed') {
    return reason || (en?'No specific failure reason was reported.':'未提供具体原因，请查看会话记录。');
  }
  if (!data.archived && p==='waiting') {
    const question=sentence(data.pendingQuestion) || sentence(data.pendingInteractions?.[0]?.title) || reply;
    return question ? cut((en?'Confirm · ':'待确认 · ')+question,62) : (en?'Waiting for a decision.':'等待确认，请查看下方待办。');
  }
  if (!data.archived && p==='running') {
    if (reply) return reply;
    const tools=turn.filter(x=>x.kind==='tools');
    const count=tools.reduce((n,x)=>n+Number(x.count || x.steps?.length || 0),0);
    const labels=tools.flatMap(x=>x.steps?.length ? [...x.steps].reverse().map(s=>s.action || s.label) : [x.latestShort]);
    if (data.activeAction) labels.unshift(data.activeAction);
    const actions=[...new Set(labels.map(x=>sentence(x,28)).filter(Boolean))].slice(0,2).reverse();
    if (actions.length) {
      const text=cut(actions.join(en?' · ':'，'),42);
      return (en || /^(?:正在|已|等待)/.test(text)?'':'正在')+text+(count ? (en?' ('+count+' steps)':'（已执行 '+count+' 步）'):'');
    }
    return en?'Waiting for the first progress update.':'尚无可显示的步骤或阶段说明。';
  }
  if (p==='queued') return en?'Queued for execution.':'正在排队，尚未开始执行。';
  return reply || reason || (en?'No conclusion in the latest messages.':'最近的记录中暂无结论。');
}

// Only unwrap known transport envelopes. Do not recurse into arbitrary data.
export function toolInput(content={}) {
  const raw=content?.input ?? content?.arguments ?? content?.args ?? content?.params ?? content?.toolInput ?? content?.rawInput;
  let input=raw;
  if (typeof raw==='string' && raw.length<64000 && raw.trimStart().startsWith('{')) {
    try { input=JSON.parse(raw); } catch {}
  }
  return { ...(typeof input==='object' && input ? input : {code:str(input)}),
    toolSummary:content?.toolSummary || input?.toolSummary || content?.summary || '' };
}

export function toolPhrase(rawKey,inp,en) {
  const pick=(zh,english)=>en?english:zh;
  let key=str(rawKey).replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase()
    .split(/__|[:/.]/).pop().replace(/^(?:(?:mcp|functions|codex|acp|cindy|tools)[_-])+/,'').replace(/-/g,'_');
  for (let i=0;i<3 && /^(?:call_tool|run_tool|ghost_call|tool_call|invoke|call)$/.test(key);i++) {
    const inner=str(inp.tool || inp.name || inp.toolName);
    if (!inner) break;
    key=inner.split(/__|[:/.]/).pop().toLowerCase().replace(/-/g,'_');
    inp=toolInput(inp);
  }
  const code=str(inp.code || inp.patch || inp.diff || inp.input || inp.patchText).slice(0,16000);
  if (key==='exec' && code) {
    const inner=code.match(/\btools\.([\w]+)\s*\(/)?.[1];
    if (inner) key=inner.split('__').pop().toLowerCase();
  }
  const cmd=str((Array.isArray(inp.command) ? inp.command.join(' ') : inp.command) || inp.cmd || inp.CommandLine || inp.commandLine ||
    code.match(/\b(?:cmd|command)\s*:\s*["'\x60]([^"'\x60]+)/)?.[1] || code).slice(0,16000);
  const file=safeBase(inp.path || inp.Path || inp.file_path || inp.filePath || inp.TargetFile ||
    inp.AbsolutePath || inp.filename || inp.file || inp.payload?.path || inp.fileName || inp.targetPath ||
    code.match(/\*\*\* (?:Update|Add|Delete) File:\s*([^\r\n]+)/)?.[1]);
  const query=str(inp.query || inp.Query || inp.keyword || inp.pattern || inp.search_query?.[0]?.q || inp.q);
  const term=v=>!privateValue(v) && /^[\p{L}\p{N}_. -]{2,42}$/u.test(v)?'「'+cut(v,22)+'」':'';
  const action=str(inp.action || inp.op || inp.method).toLowerCase();
  const operation=key+'_'+action;
  if (privateValue(str(rawKey))) return pick('调用受保护工具','Run protected tool');
  if (/^(?:send_to_|invoke_subagent|spawn_agent|create_workers?|start_team|run_workflow|swarm|task$|agent$|subtask$)/.test(key)) {
    if (rawKey===key) return '';
    return pick(({send_to_session:'派发独立工单',send_to_worker:'分派协同任务',send_to_lead:'提交进展报告',
      start_team:'组建协同团队',create_worker:'创建协同成员',create_workers:'创建协同成员'})[key] || '分派协同任务','Coordinate team tasks');
  }
  if (/^(?:exec|bash|exec_command|run_command|run_terminal_command|shell|shell_command|terminal_start|execute_command|terminal|command|run_in_terminal|shell_tool|cli|execute)$/.test(key)) {
    const search=cmd.match(/(?:^|[;&|]\s*)(?:rg|grep)\s+(?:-[\w-]+\s+)*["']?([^"'\s|;&]+)/);
    if (search) return pick('搜索','Search ')+(!privateValue(cmd) && term(search[1]) || pick('项目内容','project files'));
    const read=cmd.match(/(?:^|[;&|]\s*)(?:cat|head|tail|sed)\s+(?:-[\w-]+\s+)*(?:['"][^'"]+['"]\s+)?["']?([^"'\s;|&]+)/);
    if (read) return pick('读取文件','Read file')+(safeBase(read[1])?' '+safeBase(read[1]):'');
    // Match command verbs and script positions, never an arbitrary argument or URL.
    const types=new Set();
    for (const part of cmd.split(/&&|\|\||[;\n|]/).slice(0,24)) {
      const words=part.trim().replace(/^(?:(?:env|sudo|command|[\w]+=\S+)\s+)+/,'').split(/\s+/);
      const exe=words.shift().split('/').pop().toLowerCase();
      const sub=words[0] || '';
      if (exe==='git') {
        if (['diff','show'].includes(sub)) types.add(pick('比对代码改动','Compare changes'));
        else if (sub==='status') types.add(pick('检查工作区状态','Check working tree'));
        else if (sub==='log') types.add(pick('查看提交记录','Inspect commits'));
        else types.add(pick('执行版本管理命令','Run version control command'));
        continue;
      }
      if (/^(?:ls|pwd|find|tree)$/.test(exe)) { types.add(pick('查看项目目录','Inspect project files')); continue; }
      if (/^(?:curl|wget|http|httpie)$/.test(exe)) { types.add(pick('请求网络资源','Request web resource')); continue; }
      const npm=/^(?:npm|npx|yarn|pnpm|bun|bunx)$/.test(exe);
      const script=npm ? (/^(?:run|run-script|exec)$/.test(sub)?words[1]:sub) :
        /^(?:make|cargo|go|gradle|mvn|dotnet)$/.test(exe)?sub:exe;
      const runner=/^(?:node|python3?|ruby|sh|zsh|bash)$/.test(exe);
      const fileName=(sub==='-m'?words[1]:sub)?.split('/').pop() || '';
      if (/^(?:build|bundle|pack|compile|esbuild)(?::|$)/.test(script)) types.add(pick('构建项目','Build project'));
      else if (/^(?:test|pytest|vitest|jest|mocha|unittest)(?::|$)/.test(script) ||
          (runner && /^(?:--test|pytest|unittest|test[-_.].+|.+\.test\.\w+)$/.test(fileName))) types.add(pick('运行测试','Run tests'));
      else if (/^(?:lint|check|eslint|tsc|typecheck)(?::|$)/.test(script)) types.add(pick('检查代码','Check code'));
      else if (/^(?:playwright|ego-browser|chromium|screenshot)$/.test(script)) types.add(pick('核验浏览器页面','Check browser view'));
      else if (/^(?:ffmpeg|render)$/.test(script)) types.add(pick('渲染预览','Render preview'));
      else if (runner) types.add(pick('运行本地脚本','Run local script'));
    }
    if (types.size) return [...types].slice(0,3).join(pick('并',' and '));
  }
  if (/(?:screenshot|capture_screen)/.test(operation)) return pick('截取页面预览','Capture screenshot');
  if (/(?:browser|playwright|page|navigate|click)/.test(operation)) {
    if (/click/.test(operation)) return pick('点击页面控件','Click page control');
    if (/navigate|open|goto/.test(operation)) return pick('打开网页','Open webpage');
    if (/snapshot|inspect|evaluate/.test(operation)) return pick('检查页面内容','Inspect page');
    if (/fill|type/.test(operation)) return pick('填写页面表单','Fill form');
  }
  const names={
    list_sessions:['查看会话列表','List conversations'],list_tasks:['查看活跃任务','List active tasks'],
    get_task_digest:['核对任务进度','Check progress'],get_chat_history:['读取会话记录','Read messages'],
    list_session_queue:['核对排队顺序','Check queue'],list_workers:['查看协同成员','List team'],
    read_report:['查看验收报告','Read report'],write_stdin:['查看命令输出','Read command output'],
    update_plan:['更新执行计划','Update plan'],ghost_info:['核对插件能力','Check plugin capabilities'],
    list_tools:['查看可用工具','List tools'],wait:['等待操作结果','Wait for results'],
    list_dir:['查看文件目录','List directory'],list_directory:['查看文件目录','List directory'],
    view_image:['查看图片','View image'],file_search:['查找文件','Find files']
  };
  if (Object.hasOwn(names,key)) return pick(...names[key])+(file?' '+file:'');
  if (/search|grep|find|glob/.test(operation) || query) return pick('搜索','Search ')+(term(query)||pick('相关资料','references'));
  const verbs=[
    [/delete|remove/, '移除','Remove'],[/patch|edit|change|replace|update|modify/,'修改','Edit'],
    [/write|create|add_file|save/,'写入','Write'],[/read|view|open|inspect|load/,'读取','Read'],
    [/export/,'导出','Export'],[/validate|check|verify/,'检查','Check'],[/convert/,'转换','Convert']
  ];
  const verb=verbs.find(([re])=>re.test(operation));
  if (file) return (verb?pick(verb[1],verb[2]):pick('处理','Process'))+' '+file;
  const rawHint=str(inp.toolSummary || inp.description || inp.Description);
  const hint=privateValue(rawHint)?'':sentence(rawHint,32);
  if (hint && !/[{}=;$]|^[-/]|(?:mcp__|functions\.|tool_call)/i.test(hint)) return hint;
  if (/audio|sound/.test(key)) return pick('处理音频','Process audio');
  if (/image|design/.test(key)) return pick('处理图像','Process image');
  if (verb) return pick(verb[1]+'文件',verb[2]+' file');
  if (/^(?:browser|fetch|web)$/.test(key)) return pick('查看网页内容','Inspect webpage');
  if (key==='exec' || key==='exec_command' || key==='bash') return pick('运行本地命令','Run local command');
  if (/^[a-z][a-z0-9_-]{1,26}$/.test(action) && !privateValue(action)) return pick('执行 ','Run ')+action.replace(/[_-]/g,' ');
  if (/^(?:tool|call_tool|ghost_call|unknown)?$/.test(key) || privateValue(key) || !/^[a-z][a-z0-9_]{1,40}$/i.test(key)) {
    return pick('调用未命名工具','Run unnamed tool');
  }
  return pick('调用 ','Run ')+key.replace(/_/g,' ');
}
