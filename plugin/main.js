(() => {
  // src/main/chanceryBridge.js
  function serveChancery(engine, channel) {
    const routes = /* @__PURE__ */ new Map([
      ["flow_overview", engine.handleFlowOverview],
      ["flow_worker_detail", engine.handleFlowWorkerDetail],
      ["flow_node_feed", engine.handleFlowNodeFeed],
      ["flow_open_session", engine.handleFlowOpenSession],
      ["flow_interaction_detail", engine.handleFlowInteractionDetail],
      ["flow_interaction_answer", engine.handleFlowInteractionAnswer]
    ]);
    const seen = /* @__PURE__ */ new Map();
    channel.onmessage = async ({ data }) => {
      const { type, id, tool, args } = data || {};
      if (type !== "request" || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id) || !routes.has(tool) || !args || Object.getPrototypeOf(args) !== Object.prototype || tool === "flow_overview" && !["read", "canvas", "preview", "dismiss", "cancel", "complete"].includes(args.action)) return;
      const now = Date.now();
      for (const [key2, expiry] of seen) if (expiry < now) seen.delete(key2);
      channel.postMessage({ type: "ack", id });
      if (seen.has(id)) return;
      if (seen.size >= 1024) {
        channel.postMessage({ type: "reply", id, error: "Busy" });
        return;
      }
      seen.set(id, now + 9e4);
      try {
        const result = await routes.get(tool)(args);
        if (!result?.ok) throw Error(result?.message || "Unavailable");
        channel.postMessage({ type: "reply", id, payload: result.payload });
      } catch (e) {
        channel.postMessage({ type: "reply", id, error: String(e?.message || "Unavailable") });
      }
    };
    let scheduled2 = false, refresh = false;
    return function notify(type = "invalidate") {
      if (type === "locale") return channel.postMessage({ type });
      if (type !== "activity") refresh = true;
      if (scheduled2) return;
      scheduled2 = true;
      setTimeout(() => {
        scheduled2 = false;
        channel.postMessage({ type: refresh ? "invalidate" : "activity" });
        refresh = false;
      }, 800);
    };
  }

  // src/flow/feedText.js
  var sensitive = /(?:(?:\b|_)(?:[tmh]?otp|2fa|mfa|pin)(?:\b|_)|one[-_ ]?time[-_ ]?(?:pass(?:code|word)?|code)|(?:security|verification|login|sms|confirmation|authentication|authorization)[-_ ]?code|passcode|动态码|校验码|安全码|短信码|二次验证|登录码|认证码|授权口令|授权码|验证码|授权密钥|authorization|proxy-authorization|bearer\b|basic\s+[a-z0-9+/]+=*|cookie\b|api[-_ ]?key|access[-_ ]?key|token(?:\b|[_-])|auth[-_ ]?(?:key|code)|(?:^|[?&\s])(?:key|pwd)\s*[:=]|pass(?:word|wd)|secret|credential|private[-_ ]?key|签名参数|密码|口令|密钥|秘钥|令牌|凭据|(?:sk|rk|gh[pousr]|xox[baprs])[-_][\w-]{5,}|github_pat_|AKIA[A-Z0-9]{12,}|eyJ[\w-]+\.[\w.-]+|[\w-]{32,}|[a-z]+:\/\/[^\s/]*@|[?&](?:key|sig|auth|code)=)/i;
  function normalizedValue(value) {
    return String(value || "").normalize("NFKC").replace(/[\u200b-\u200f\ufeff]/g, "");
  }
  function privateValue(value) {
    const normalized = normalizedValue(value);
    return sensitive.test(normalized) || /^\s*["'\x60*]*(?:\d[ -]?){4,8}["'\x60*.，。]*\s*$/.test(normalized);
  }
  var str = (value) => typeof value === "string" ? value.trim() : "";
  var cut = (text, n) => {
    const chars = Array.from(text);
    return chars.length > n ? chars.slice(0, n - 1).join("").trimEnd() + "\u2026" : text;
  };
  function visibleText(input) {
    let maskNext = false, numericTail = false;
    return str(input).replace(/-----BEGIN [^-\r\n]*PRIVATE KEY-----[\s\S]*?(?:-----END [^-\r\n]*PRIVATE KEY-----|$)/g, "[\u2022\u2022\u2022]").split(/\r\n|[\n\r\u2028\u2029]/).map((line2) => {
      const normalized = normalizedValue(line2);
      const marked = privateValue(normalized);
      if ((maskNext || numericTail) && /^\s*(?:\x60{3}|~{3})\w*\s*$/.test(normalized)) return normalized.trim().slice(0, 3);
      if ((maskNext || numericTail) && !/[\p{L}\p{N}]/u.test(normalized)) return "[\u2022\u2022\u2022]";
      const continuation = maskNext || numericTail && /\p{N}/u.test(normalized);
      maskNext = sensitive.test(normalized);
      numericTail = continuation && /\p{N}/u.test(normalized);
      if (continuation) return "[\u2022\u2022\u2022]";
      if (!marked) return line2;
      const first2 = line2.match(/^.*?[。！？]/)?.[0];
      return first2 && !privateValue(first2) ? first2 + " [\u2022\u2022\u2022]" : "[\u2022\u2022\u2022]";
    }).join("\n");
  }
  function safeBase(value) {
    const path = str(value);
    if (!path || privateValue(path) || /[:][/][/]|[?#\r\n]/.test(path)) return "";
    const base = path.split(/[\\/]/).filter(Boolean).pop() || "";
    if (!/^[\p{L}\p{N}_.@()（） -]+$/u.test(base) || /^\.{1,2}$|^\.env\b|^id_(rsa|ed25519)/i.test(base)) return "";
    return cut(base, 36);
  }
  function sentence(input, limit = 62) {
    const body2 = visibleText(str(input).slice(0, 16e3)).replace(/(?:\x60{3}|~{3})[\s\S]*?(?:\x60{3}|~{3}|$)/g, "\n");
    const lines = body2.split(/\n+/);
    const hasBody = lines.some((x) => x.trim() && !/^\s*#/.test(x));
    for (let line2 of lines) {
      if (/^\s*#{1,6}\s/.test(line2) && !/[。！？]/.test(line2) && hasBody) continue;
      line2 = line2.replace(/!?\[([^\]]{1,100})\]\([^)]+\)/g, "$1").replace(/(?:https?|cindy|file):\/\/[^\s，。！？)]+/gi, "").replace(/(?:[a-z]:[\\/]|(?:\.{1,2}\/)|~\/|(?<!\d)\/)[^\s\x60，。！？；）)]+/gi, "").replace(/(?:receipt_status|errorCode|error_code|session_id|worker_id|task_id|status_code)\s*[:=：]\s*["']?[\w-]+["']?/gi, "").replace(/\b(?:[A-Z][A-Z0-9]+(?:_[A-Z0-9]+)+|EACCES|ENOENT|ETIMEDOUT|ECONNREFUSED)\b/g, "").replace(/^(?:\[?\s*(?:HTTP\s+)?[45]\d\d\]?|Error|错误|异常)\s*[:：-]\s*/i, "").replace(/(?:\[•••\]|[#*\x60>]|^\s*(?:[-•+]|[0-9]+[.)、])\s*)/g, " ").replace(/\s+/g, " ").trim().replace(/^(?:(?:好的|收到|明白了?|没问题|辛苦了|感谢|任务已完成|已完成交付|结论|结果如下|核心结论|最终结论|汇报如下|sure|thank you|thanks|done\b|summary\b|result\b)[,，。.!！:：\s]*)+/i, "").replace(/^[\s，,：:；;、。-]+/, "").trim();
      if (!line2 || /^(?:[\[{}]|npm |node |git |curl |python3? |at \w+|Traceback)/i.test(line2)) continue;
      for (const part of line2.split(/[。！？!?]|[.](?=\s|$)/)) {
        const s = part.trim();
        if (/^(?:正在生成回复|正在处理新消息|已交付\s*[·•]\s*待处理|正在统筹下级任务|统筹中|待处理|推进中|进行中|已排队|待拍板|运行中|delivered\s*[·•]\s*pending|coordinating assignments|processing (?:a )?new message|(?:上次)?运行已正常结束|(?:正在)?推进当前任务|generating (?:a )?response|(?:last )?run (?:has )?(?:ended normally|completed successfully))[.…。\s]*$/i.test(s)) continue;
        if (s.length < 2 || /^(?:OK|已完成|完成|已交付|已处理|执行中|正在处理|(?:正在)?推进(?:当前)?任务|processing|working on task)$/i.test(s)) continue;
        return cut(s, limit);
      }
    }
    return "";
  }
  function toolInput(content = {}) {
    const raw = content?.input ?? content?.arguments ?? content?.args ?? content?.params ?? content?.toolInput ?? content?.rawInput;
    let input = raw;
    if (typeof raw === "string" && raw.length < 64e3 && raw.trimStart().startsWith("{")) {
      try {
        input = JSON.parse(raw);
      } catch {
      }
    }
    return {
      ...typeof input === "object" && input ? input : { code: str(input) },
      toolSummary: content?.toolSummary || input?.toolSummary || content?.summary || ""
    };
  }
  function toolPhrase(rawKey, inp, en) {
    const pick = (zh, english) => en ? english : zh;
    let key2 = str(rawKey).replace(/([a-z])([A-Z])/g, "$1_$2").toLowerCase().split(/__|[:/.]/).pop().replace(/^(?:(?:mcp|functions|codex|acp|cindy|tools)[_-])+/, "").replace(/-/g, "_");
    for (let i = 0; i < 3 && /^(?:call_tool|run_tool|ghost_call|tool_call|invoke|call)$/.test(key2); i++) {
      const inner = str(inp.tool || inp.name || inp.toolName);
      if (!inner) break;
      key2 = inner.split(/__|[:/.]/).pop().toLowerCase().replace(/-/g, "_");
      inp = toolInput(inp);
    }
    const code = str(inp.code || inp.patch || inp.diff || inp.input || inp.patchText).slice(0, 16e3);
    if (key2 === "exec" && code) {
      const inner = code.match(/\btools\.([\w]+)\s*\(/)?.[1];
      if (inner) key2 = inner.split("__").pop().toLowerCase();
    }
    const cmd = str((Array.isArray(inp.command) ? inp.command.join(" ") : inp.command) || inp.cmd || inp.CommandLine || inp.commandLine || code.match(/\b(?:cmd|command)\s*:\s*["'\x60]([^"'\x60]+)/)?.[1] || code).slice(0, 16e3);
    const file = safeBase(inp.path || inp.Path || inp.file_path || inp.filePath || inp.TargetFile || inp.AbsolutePath || inp.filename || inp.file || inp.payload?.path || inp.fileName || inp.targetPath || code.match(/\*\*\* (?:Update|Add|Delete) File:\s*([^\r\n]+)/)?.[1]);
    const query = str(inp.query || inp.Query || inp.keyword || inp.pattern || inp.search_query?.[0]?.q || inp.q);
    const term = (v) => !privateValue(v) && /^[\p{L}\p{N}_. -]{2,42}$/u.test(v) ? "\u300C" + cut(v, 22) + "\u300D" : "";
    const action = str(inp.action || inp.op || inp.method).toLowerCase();
    const operation = key2 + "_" + action;
    if (privateValue(str(rawKey))) return pick("\u8C03\u7528\u53D7\u4FDD\u62A4\u5DE5\u5177", "Run protected tool");
    if (/^(?:send_to_|invoke_subagent|spawn_agent|create_workers?|start_team|run_workflow|swarm|task$|agent$|subtask$)/.test(key2)) {
      if (rawKey === key2) return "";
      return pick({
        send_to_session: "\u6D3E\u53D1\u72EC\u7ACB\u5DE5\u5355",
        send_to_worker: "\u5206\u6D3E\u534F\u540C\u4EFB\u52A1",
        send_to_lead: "\u63D0\u4EA4\u8FDB\u5C55\u62A5\u544A",
        start_team: "\u7EC4\u5EFA\u534F\u540C\u56E2\u961F",
        create_worker: "\u521B\u5EFA\u534F\u540C\u6210\u5458",
        create_workers: "\u521B\u5EFA\u534F\u540C\u6210\u5458"
      }[key2] || "\u5206\u6D3E\u534F\u540C\u4EFB\u52A1", "Coordinate team tasks");
    }
    if (/^(?:exec|bash|exec_command|run_command|run_terminal_command|shell|shell_command|terminal_start|execute_command|terminal|command|run_in_terminal|shell_tool|cli|execute)$/.test(key2)) {
      const search = cmd.match(/(?:^|[;&|]\s*)(?:rg|grep)\s+(?:-[\w-]+\s+)*["']?([^"'\s|;&]+)/);
      if (search) return pick("\u641C\u7D22", "Search ") + (!privateValue(cmd) && term(search[1]) || pick("\u9879\u76EE\u5185\u5BB9", "project files"));
      const read = cmd.match(/(?:^|[;&|]\s*)(?:cat|head|tail|sed)\s+(?:-[\w-]+\s+)*(?:['"][^'"]+['"]\s+)?["']?([^"'\s;|&]+)/);
      if (read) return pick("\u8BFB\u53D6\u6587\u4EF6", "Read file") + (safeBase(read[1]) ? " " + safeBase(read[1]) : "");
      const types = /* @__PURE__ */ new Set();
      for (const part of cmd.split(/&&|\|\||[;\n|]/).slice(0, 24)) {
        const words = part.trim().replace(/^(?:(?:env|sudo|command|[\w]+=\S+)\s+)+/, "").split(/\s+/);
        const exe = words.shift().split("/").pop().toLowerCase();
        const sub = words[0] || "";
        if (exe === "git") {
          if (["diff", "show"].includes(sub)) types.add(pick("\u6BD4\u5BF9\u4EE3\u7801\u6539\u52A8", "Compare changes"));
          else if (sub === "status") types.add(pick("\u68C0\u67E5\u5DE5\u4F5C\u533A\u72B6\u6001", "Check working tree"));
          else if (sub === "log") types.add(pick("\u67E5\u770B\u63D0\u4EA4\u8BB0\u5F55", "Inspect commits"));
          else types.add(pick("\u6267\u884C\u7248\u672C\u7BA1\u7406\u547D\u4EE4", "Run version control command"));
          continue;
        }
        if (/^(?:ls|pwd|find|tree)$/.test(exe)) {
          types.add(pick("\u67E5\u770B\u9879\u76EE\u76EE\u5F55", "Inspect project files"));
          continue;
        }
        if (/^(?:curl|wget|http|httpie)$/.test(exe)) {
          types.add(pick("\u8BF7\u6C42\u7F51\u7EDC\u8D44\u6E90", "Request web resource"));
          continue;
        }
        const npm = /^(?:npm|npx|yarn|pnpm|bun|bunx)$/.test(exe);
        const script = npm ? /^(?:run|run-script|exec)$/.test(sub) ? words[1] : sub : /^(?:make|cargo|go|gradle|mvn|dotnet)$/.test(exe) ? sub : exe;
        const runner = /^(?:node|python3?|ruby|sh|zsh|bash)$/.test(exe);
        const fileName = (sub === "-m" ? words[1] : sub)?.split("/").pop() || "";
        if (/^(?:build|bundle|pack|compile|esbuild)(?::|$)/.test(script)) types.add(pick("\u6784\u5EFA\u9879\u76EE", "Build project"));
        else if (/^(?:test|pytest|vitest|jest|mocha|unittest)(?::|$)/.test(script) || runner && /^(?:--test|pytest|unittest|test[-_.].+|.+\.test\.\w+)$/.test(fileName)) types.add(pick("\u8FD0\u884C\u6D4B\u8BD5", "Run tests"));
        else if (/^(?:lint|check|eslint|tsc|typecheck)(?::|$)/.test(script)) types.add(pick("\u68C0\u67E5\u4EE3\u7801", "Check code"));
        else if (/^(?:playwright|ego-browser|chromium|screenshot)$/.test(script)) types.add(pick("\u6838\u9A8C\u6D4F\u89C8\u5668\u9875\u9762", "Check browser view"));
        else if (/^(?:ffmpeg|render)$/.test(script)) types.add(pick("\u6E32\u67D3\u9884\u89C8", "Render preview"));
        else if (runner) types.add(pick("\u8FD0\u884C\u672C\u5730\u811A\u672C", "Run local script"));
      }
      if (types.size) return [...types].slice(0, 3).join(pick("\u5E76", " and "));
    }
    if (/(?:screenshot|capture_screen)/.test(operation)) return pick("\u622A\u53D6\u9875\u9762\u9884\u89C8", "Capture screenshot");
    if (/(?:browser|playwright|page|navigate|click)/.test(operation)) {
      if (/click/.test(operation)) return pick("\u70B9\u51FB\u9875\u9762\u63A7\u4EF6", "Click page control");
      if (/navigate|open|goto/.test(operation)) return pick("\u6253\u5F00\u7F51\u9875", "Open webpage");
      if (/snapshot|inspect|evaluate/.test(operation)) return pick("\u68C0\u67E5\u9875\u9762\u5185\u5BB9", "Inspect page");
      if (/fill|type/.test(operation)) return pick("\u586B\u5199\u9875\u9762\u8868\u5355", "Fill form");
    }
    const names = {
      list_sessions: ["\u67E5\u770B\u4F1A\u8BDD\u5217\u8868", "List conversations"],
      list_tasks: ["\u67E5\u770B\u6D3B\u8DC3\u4EFB\u52A1", "List active tasks"],
      get_task_digest: ["\u6838\u5BF9\u4EFB\u52A1\u8FDB\u5EA6", "Check progress"],
      get_chat_history: ["\u8BFB\u53D6\u4F1A\u8BDD\u8BB0\u5F55", "Read messages"],
      list_session_queue: ["\u6838\u5BF9\u6392\u961F\u987A\u5E8F", "Check queue"],
      list_workers: ["\u67E5\u770B\u534F\u540C\u6210\u5458", "List team"],
      read_report: ["\u67E5\u770B\u9A8C\u6536\u62A5\u544A", "Read report"],
      write_stdin: ["\u67E5\u770B\u547D\u4EE4\u8F93\u51FA", "Read command output"],
      update_plan: ["\u66F4\u65B0\u6267\u884C\u8BA1\u5212", "Update plan"],
      ghost_info: ["\u6838\u5BF9\u63D2\u4EF6\u80FD\u529B", "Check plugin capabilities"],
      list_tools: ["\u67E5\u770B\u53EF\u7528\u5DE5\u5177", "List tools"],
      wait: ["\u7B49\u5F85\u64CD\u4F5C\u7ED3\u679C", "Wait for results"],
      list_dir: ["\u67E5\u770B\u6587\u4EF6\u76EE\u5F55", "List directory"],
      list_directory: ["\u67E5\u770B\u6587\u4EF6\u76EE\u5F55", "List directory"],
      view_image: ["\u67E5\u770B\u56FE\u7247", "View image"],
      file_search: ["\u67E5\u627E\u6587\u4EF6", "Find files"]
    };
    if (Object.hasOwn(names, key2)) return pick(...names[key2]) + (file ? " " + file : "");
    if (/search|grep|find|glob/.test(operation) || query) return pick("\u641C\u7D22", "Search ") + (term(query) || pick("\u76F8\u5173\u8D44\u6599", "references"));
    const verbs = [
      [/delete|remove/, "\u79FB\u9664", "Remove"],
      [/patch|edit|change|replace|update|modify/, "\u4FEE\u6539", "Edit"],
      [/write|create|add_file|save/, "\u5199\u5165", "Write"],
      [/read|view|open|inspect|load/, "\u8BFB\u53D6", "Read"],
      [/export/, "\u5BFC\u51FA", "Export"],
      [/validate|check|verify/, "\u68C0\u67E5", "Check"],
      [/convert/, "\u8F6C\u6362", "Convert"]
    ];
    const verb = verbs.find(([re]) => re.test(operation));
    if (file) return (verb ? pick(verb[1], verb[2]) : pick("\u5904\u7406", "Process")) + " " + file;
    const rawHint = str(inp.toolSummary || inp.description || inp.Description);
    const hint = privateValue(rawHint) ? "" : sentence(rawHint, 32);
    if (hint && !/[{}=;$]|^[-/]|(?:mcp__|functions\.|tool_call)/i.test(hint)) return hint;
    if (/audio|sound/.test(key2)) return pick("\u5904\u7406\u97F3\u9891", "Process audio");
    if (/image|design/.test(key2)) return pick("\u5904\u7406\u56FE\u50CF", "Process image");
    if (verb) return pick(verb[1] + "\u6587\u4EF6", verb[2] + " file");
    if (/^(?:browser|fetch|web)$/.test(key2)) return pick("\u67E5\u770B\u7F51\u9875\u5185\u5BB9", "Inspect webpage");
    if (key2 === "exec" || key2 === "exec_command" || key2 === "bash") return pick("\u8FD0\u884C\u672C\u5730\u547D\u4EE4", "Run local command");
    if (/^[a-z][a-z0-9_-]{1,26}$/.test(action) && !privateValue(action)) return pick("\u6267\u884C ", "Run ") + action.replace(/[_-]/g, " ");
    if (/^(?:tool|call_tool|ghost_call|unknown)?$/.test(key2) || privateValue(key2) || !/^[a-z][a-z0-9_]{1,40}$/i.test(key2)) {
      return pick("\u8C03\u7528\u672A\u547D\u540D\u5DE5\u5177", "Run unnamed tool");
    }
    return pick("\u8C03\u7528 ", "Run ") + key2.replace(/_/g, " ");
  }

  // src/flow/humanizer.js
  var DOC_EXT_RE = /\.(?:docx|md|markdown|txt|srt|pdf)$/i;
  var UUID_RE = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
  var SHORT_ID_RE = /\b(?:worker_id|session_id|conversationId|toolUseId|requestKey|queue_id|queued_message_id|workflow_id|task_id)\s*[:：=]?\s*[a-zA-Z0-9_-]{4,}/gi;
  var QUEUE_ID_ZH_RE = /(?:[，,、；;：:\s]*)(?:队列|消息|任务|工单|会话|成员|批处理)\s*ID\s*[:：=]?\s*[a-zA-Z0-9_-]{6,}/gi;
  var MODEL_CODE_RE = /\b(?:claude-[a-z0-9._-]+|gpt-[a-z0-9._-]+|gemini-[a-z0-9._-]+|o[134]-[a-z0-9._-]+|deepseek-[a-z0-9._-]+|qwen[0-9a-z._-]+|glm-[a-z0-9._-]+)\b/gi;
  var RAW_TOOL_TOKEN_RE = /\b(?:read_file|write_file|edit_file|run_command|exec_command|grep_search|find_by_name|list_dir|view_file|apply_patch|replace_file_content|multi_replace_file_content|search_web|send_to_lead|send_to_worker|send_to_session|create_worker|create_workers|list_workers|start_team|invoke_subagent|spawn_agent|run_workflow|get_chat_history|get_task_digest|mcp_[a-z0-9_]+|cindy_[a-z0-9_]+)\b/gi;
  var BRACKET_TAG_RE = /\[(?:From Orca Worker[^\]]*|From Subagent[^\]]*|Subagent[^\]]*|Auto-bridged[^\]]*|flow [^\]]*|af-launch [^\]]*)\]|〔来自伙伴「[^」]+」〕/gi;
  function clipChars(str2, maxLen) {
    const clean2 = String(str2 || "").replace(/\s+/g, " ").trim();
    if (!clean2) return "";
    if (clean2.length <= maxLen) return clean2;
    return `${clean2.slice(0, Math.max(1, maxLen - 1)).trim()}\u2026`;
  }
  function sanitizeHumanText(raw, maxLen = 110) {
    if (typeof raw !== "string") return "";
    let s = raw.replace(/```[\s\S]*?```/g, " ").replace(BRACKET_TAG_RE, " ").replace(/\breceipt_status\s*[:=]\s*["']?[a-z_]+["']?/gi, " ").replace(/\[([^\]]{1,60})\]\((?:file:\/\/|https?:\/\/|\/)[^)]+\)/g, "$1").replace(QUEUE_ID_ZH_RE, "").replace(SHORT_ID_RE, "").replace(UUID_RE, " ").replace(MODEL_CODE_RE, " ").replace(RAW_TOOL_TOKEN_RE, " ").replace(/\{[\s\S]{0,600}?"[a-zA-Z0-9_]+"[\s\S]{0,600}?\}/g, " ").replace(/`([^`]{1,80})`/g, "$1").replace(/(?:\/Users\/|\/Volumes\/|\/home\/|\/var\/)[^\s"'<>|`\r\n,;，；。！？]+/g, (p) => {
      const base = p.split("/").filter(Boolean).pop() || "";
      return DOC_EXT_RE.test(base) ? `\u300A${base.replace(DOC_EXT_RE, "")}\u300B` : "";
    }).replace(/[#*_>]+/g, " ").replace(/[（(]\s*[，,、；;：:\s]*[）)]/g, "").replace(/([（(])\s*[，,、；;：:\s]+/g, "$1").replace(/[，,、；;：:\s]+([）)])/g, "$1").replace(/[，,]\s*[，,]+/g, "\uFF0C").replace(/[，,;；、]+\s*([。！？.!?])/g, "$1").replace(/\s+/g, " ").replace(/^[\s:：,，;；\-—·•]+/, "").replace(/[\s,，;；：:]+$/, "").trim();
    if (!s) return "";
    if (/^(?:npm|node|python3?|git|bash|zsh|sh|cd|ls|cat|curl|rg|grep|find|mkdir|rm|cp|mv)\s+/i.test(s)) {
      return "";
    }
    return clipChars(s, maxLen);
  }
  var BOILERPLATE_PREFIX_RE = /^(?:好的|收到|明白|汇报如下|总结如下|任务已完成|已完成交付|已通过\s*向\s*Lead\s*汇报|向\s*Lead\s*汇报|核心结论|最终结论|结果如下|以下为|以下是|汇报|结论)[：:，,。\s]*/i;
  var GENERIC_ONLY_RE = /^(?:已完成|已完成交付|完成|已交付|处理完成|已处理|已收口|OK|Done|Completed|Finished)[。！!.\s]*$/i;
  function extractSubstantiveSummary(rawText, fallbackBrief = "", maxLen = 56, locale = "zh-CN") {
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const tryPickFrom = (source) => {
      if (typeof source !== "string" || !source.trim()) return "";
      const lines = source.replace(/```[\s\S]*?```/g, "\n").replace(BRACKET_TAG_RE, "\n").split(/\r?\n+/).map((line2) => line2.replace(/^\s*(?:[-*•+]|\d+[.)、])\s*/, "").trim()).filter(Boolean);
      let best = "";
      for (const line2 of lines) {
        let clean2 = sanitizeHumanText(line2, maxLen + 24);
        if (!clean2) continue;
        clean2 = clean2.replace(BOILERPLATE_PREFIX_RE, "").trim();
        if (!clean2 || clean2.length < 6 || GENERIC_ONLY_RE.test(clean2)) continue;
        if (/^[A-Za-z0-9_.-]+\.(?:html|png|js|ts|json|md|docx)\b\s*(?:\(\d+.*\))?$/i.test(clean2)) continue;
        const firstSentence = clean2.split(/[。！？\n]/).map((x) => x.trim()).find((x) => x.length >= 8 && !GENERIC_ONLY_RE.test(x)) || clean2;
        if (firstSentence.length >= 10) {
          return clipChars(firstSentence, maxLen);
        }
        if (!best) best = firstSentence;
      }
      return best ? clipChars(best, maxLen) : "";
    };
    const fromReport = tryPickFrom(rawText);
    if (fromReport) return fromReport;
    const fromBrief = tryPickFrom(fallbackBrief);
    if (fromBrief) {
      return isEn ? clipChars(`Goal: ${fromBrief}`, maxLen) : clipChars(`\u8D1F\u8D23\uFF1A${fromBrief}`, maxLen);
    }
    return "";
  }
  function shortToolKey(rawToolName) {
    const cleaned = String(rawToolName || "").trim();
    if (!cleaned) return "";
    const parts = cleaned.split(/[:/]|__/).filter(Boolean);
    return (parts[parts.length - 1] || cleaned).toLowerCase();
  }
  function humanizeToolAction(rawToolName, inputObj = {}, locale = "zh-CN") {
    const en = String(locale).toLowerCase().startsWith("en");
    const input = typeof inputObj === "string" ? { code: inputObj } : inputObj || {};
    const action = toolPhrase(rawToolName, input, en);
    if (action) {
      const detail = en ? action : /^(?:已|正在|等待)/.test(action) ? action : "\u6B63\u5728" + action;
      return { short: clipChars(action, en ? 28 : 10), detail, action: clipChars(action, 48) };
    }
    return teamAction(rawToolName, locale);
  }
  function teamAction(rawToolName, locale) {
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const key2 = shortToolKey(rawToolName);
    if (key2 === "invoke_subagent" || key2 === "spawn_agent" || key2 === "agent" || key2 === "task" || key2 === "subtask") {
      return {
        short: isEn ? "Splitting subtask" : "\u62C6\u5206\u5E76\u884C\u5B50\u6D3B",
        detail: isEn ? "Delegating parallel helper subtasks to speed up delivery." : "\u6B63\u5728\u62C6\u5206\u72EC\u7ACB\u5B50\u4EFB\u52A1\u5E76\u884C\u52A0\u901F\u63A8\u8FDB\u3002"
      };
    }
    if (key2 === "send_to_session") {
      return {
        short: isEn ? "Dispatching ticket" : "\u6D3E\u53D1\u72EC\u7ACB\u5DE5\u5355",
        detail: isEn ? "Handing off work to an independent ticket or collaborator session." : "\u6B63\u5728\u6D3E\u53D1\u72EC\u7ACB\u5DE5\u5355\u6216\u8DE8\u4F1A\u8BDD\u534F\u540C\u4EFB\u52A1\u3002"
      };
    }
    if (key2 === "run_workflow") {
      return {
        short: isEn ? "Running workflow" : "\u8FD0\u884C\u7F16\u6392\u6D41\u7A0B",
        detail: isEn ? "Running a multi-step automated workflow script." : "\u6B63\u5728\u8FD0\u884C\u591A\u9636\u6BB5\u7F16\u6392\u5DE5\u4F5C\u6D41\u811A\u672C\u3002"
      };
    }
    if (key2 === "swarm") {
      return {
        short: isEn ? "Coordinating swarm" : "\u62C9\u8D77\u5E76\u884C\u8702\u7FA4",
        detail: isEn ? "Spawning parallel swarm workers to divide the workload." : "\u6B63\u5728\u62C9\u8D77\u5E76\u884C\u8702\u7FA4\u6210\u5458\u5206\u7247\u63A8\u8FDB\u3002"
      };
    }
    if (key2 === "create_worker" || key2 === "create_workers" || key2 === "start_team" || key2 === "send_to_worker") {
      return {
        short: isEn ? "Coordinating team" : "\u62C6\u6D3E\u6210\u5458\u63A8\u8FDB",
        detail: isEn ? "Assigning and coordinating team members across stages." : "\u6B63\u5728\u7EDF\u7B79\u5206\u5DE5\u5E76\u5411\u6210\u5458\u6D3E\u53D1\u6267\u884C\u4EFB\u52A1\u3002"
      };
    }
    if (key2 === "send_to_lead") {
      return {
        short: isEn ? "Submitting report" : "\u6C47\u603B\u63D0\u4EA4\u8FDB\u5C55",
        detail: isEn ? "Organizing deliverables and reporting back to Lead." : "\u6B63\u5728\u6C47\u603B\u9636\u6BB5\u4EA7\u51FA\u4E0E\u9A8C\u8BC1\u7ED3\u679C\u5E76\u63D0\u4EA4\u6C47\u62A5\u3002"
      };
    }
    return {
      short: isEn ? "Team action" : "\u6267\u884C\u534F\u540C\u64CD\u4F5C",
      detail: isEn ? "Coordinating team activity." : "\u6B63\u5728\u534F\u8C03\u534F\u540C\u6210\u5458\u7684\u5DE5\u4F5C\u3002"
    };
  }
  function formatDescendantOverview(dc, locale = "zh-CN", prefix = true) {
    if (!dc || Number(dc.total || 0) <= 0) return "";
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const running2 = Number(dc.running || 0);
    const queued = Number(dc.queued || 0);
    const waiting = Number(dc.waiting || 0);
    const needsFix = Number(dc.needsFix || 0);
    const failed2 = Number(dc.failed || 0);
    const interrupted = Number(dc.interrupted || 0) + Number(dc.stopped || 0);
    const done = Number(dc.done || 0);
    const total = Number(dc.total || 0);
    const parts = [];
    if (running2 > 0) parts.push(isEn ? `${running2} running` : `${running2} \u63A8\u8FDB\u4E2D`);
    if (queued > 0) parts.push(isEn ? `${queued} queued` : `${queued} \u6392\u961F\u4E2D`);
    if (waiting > 0) parts.push(isEn ? `${waiting} to review` : `${waiting} \u5F85\u786E\u8BA4`);
    if (needsFix > 0) parts.push(isEn ? `${needsFix} needs fix` : `${needsFix} \u5F85\u8FD4\u4FEE`);
    if (failed2 > 0) parts.push(isEn ? `${failed2} failed` : `${failed2} \u5931\u8D25`);
    if (interrupted > 0) parts.push(isEn ? `${interrupted} stopped` : `${interrupted} \u5DF2\u4E2D\u65AD`);
    if (done > 0) parts.push(isEn ? `${done} done` : `${done} \u5DF2\u5B8C\u6210`);
    const body2 = parts.join(" / ") || (isEn ? `${total} subtasks` : `${total} \u9879\u4E0B\u5C5E`);
    if (!prefix) return body2;
    const hasActive = running2 + queued + waiting + needsFix + failed2 > 0;
    if (hasActive) {
      return isEn ? `Coordinating \xB7 ${body2}` : `\u7EDF\u7B79\u4E2D \xB7 \u4E0B\u5C5E ${body2}`;
    }
    if (done === total && total > 0) {
      return isEn ? `Subtree delivered (${total})` : `\u4E0B\u5C5E ${total} \u9879\u5168\u90E8\u5DF2\u4EA4\u4ED8`;
    }
    return isEn ? `Subtree \xB7 ${body2}` : `\u4E0B\u5C5E ${body2}`;
  }
  function buildNodeShortStatus(node, locale = "zh-CN") {
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const phase = String(node?.phase || "idle").toLowerCase();
    const runtimeState = String(node?.runtimeState || "").toLowerCase();
    const outcome = String(node?.outcome || "").toLowerCase();
    const reviewStatus = String(node?.reviewStatus || "").toLowerCase();
    const archived = Boolean(node?.archived);
    if (node?.kind === "lead") {
      const dc = node?.descendantCounts;
      const isMultiLevel = Number(node?.maxDepth || 0) > 1 && dc && Number(dc.total || 0) > 0;
      const total = isMultiLevel ? Number(dc.total || 0) : Number(node?.workerCount || 0);
      const active = isMultiLevel ? Number(dc.running || 0) : Number(node?.runningWorkerCount || 0);
      const queued = isMultiLevel ? Number(dc.queued || 0) : Number(node?.queuedWorkerCount || 0);
      const waiting = isMultiLevel ? Number(dc.waiting || 0) : Number(node?.waitingWorkerCount || 0);
      const needsFix = isMultiLevel ? Number(dc.needsFix || 0) : Number(node?.needsFixWorkerCount || 0);
      const failed2 = isMultiLevel ? Number(dc.failed || 0) : Number(node?.failedWorkerCount || 0);
      const interrupted = isMultiLevel ? Number(dc.interrupted || 0) + Number(dc.stopped || 0) : Number(node?.interruptedWorkerCount || 0);
      const done = isMultiLevel ? Number(dc.done || 0) : Number(node?.doneWorkerCount || 0);
      if (total === 0) return isEn ? "Ready to coordinate" : "\u7B49\u5F85\u53D1\u8D77\u534F\u540C";
      if (active === 0 && queued === 0 && waiting === 0 && needsFix === 0 && failed2 === 0 && interrupted === 0 && done === total) {
        return isEn ? `${total} members \xB7 All delivered` : `${total} \u4F4D\u6210\u5458 \xB7 \u5168\u90E8\u5DF2\u4EA4\u4ED8`;
      }
      const parts = [];
      if (isMultiLevel) parts.push(isEn ? `${node.maxDepth} levels` : `${node.maxDepth} \u5C42\u534F\u540C`);
      if (active > 0) parts.push(isEn ? `${active} active` : `${active} \u8FDB\u884C\u4E2D`);
      if (queued > 0) parts.push(isEn ? `${queued} queued` : `${queued} \u6392\u961F\u4E2D`);
      if (waiting > 0) parts.push(isEn ? `${waiting} to review` : `${waiting} \u5F85\u786E\u8BA4`);
      if (needsFix > 0) parts.push(isEn ? `${needsFix} needs fix` : `${needsFix} \u5F85\u8FD4\u4FEE`);
      if (failed2 > 0) parts.push(isEn ? `${failed2} failed` : `${failed2} \u5931\u8D25`);
      if (interrupted > 0) parts.push(isEn ? `${interrupted} stopped` : `${interrupted} \u5DF2\u4E2D\u65AD`);
      if (done > 0) parts.push(isEn ? `${done} delivered` : `${done} \u5DF2\u4EA4\u4ED8`);
      return parts.join(" \xB7 ") || (isEn ? `${total} members` : `\u5171 ${total} \u4F4D\u6210\u5458`);
    }
    if (!archived && node?.isCoordinating && (!node?.ownPhase || ["done", "idle"].includes(String(node.ownPhase).toLowerCase()))) {
      if (phase === "error") return isEn ? "Subtree error" : "\u7EDF\u7B79\u5F02\u5E38\u5F85\u770B";
      if (phase === "waiting") return isEn ? "Subtree review" : "\u7EDF\u7B79\u5F85\u786E\u8BA4";
      if (phase === "needs_fix") return isEn ? "Subtree fix" : "\u4E0B\u5C5E\u5F85\u8FD4\u4FEE";
      if (phase === "interrupted") return isEn ? "Subtree stopped" : "\u4E0B\u5C5E\u5DF2\u4E2D\u65AD";
      if (phase === "queued") return isEn ? "Subtree queued" : "\u4E0B\u5C5E\u6392\u961F\u4E2D";
      return isEn ? "Coordinating" : "\u7EDF\u7B79\u63A8\u8FDB\u4E2D";
    }
    if (!archived && (phase === "waiting" || runtimeState === "waiting")) {
      return isEn ? "Needs sign-off" : "\u7B49\u4F60\u786E\u8BA4\u62CD\u677F";
    }
    if (!archived && node?.isCoordinating && phase !== "error" && phase !== "interrupted" && phase !== "stopped" && phase !== "needs_fix") {
      return isEn ? "Coordinating" : "\u7EDF\u7B79\u63A8\u8FDB\u4E2D";
    }
    if (!archived && (phase === "running" || runtimeState === "running")) {
      if (node?.liveToolHuman?.short) return clipChars(node.liveToolHuman.short, isEn ? 18 : 10);
      return isEn ? "Running" : "\u6267\u884C\u4E2D";
    }
    if (phase === "interrupted" || runtimeState === "interrupted" || outcome === "interrupted" || outcome === "cancelled") {
      return outcome === "cancelled" ? isEn ? "Cancelled" : "\u5DF2\u53D6\u6D88" : isEn ? "Interrupted" : "\u5DF2\u4E2D\u65AD";
    }
    if (phase === "stopped" || runtimeState === "stopped") {
      if (outcome === "failed") return isEn ? "Needs attention" : "\u9047\u5230\u5361\u70B9\u5F85\u770B";
      return isEn ? "Stopped" : "\u5DF2\u505C\u6B62";
    }
    if (phase === "error" || outcome === "failed") return isEn ? "Needs attention" : "\u9047\u5230\u5361\u70B9\u5F85\u770B";
    if (!archived && (phase === "queued" || runtimeState === "queued")) return isEn ? "Queued" : "\u6392\u961F\u7B49\u5F85\u4E2D";
    if (phase === "needs_fix" || reviewStatus === "needs_fix" || reviewStatus === "rejected") {
      return reviewStatus === "rejected" ? isEn ? "Rejected" : "\u9A8C\u6536\u672A\u901A\u8FC7" : isEn ? "Needs fix" : "\u5F85\u8FD4\u4FEE";
    }
    if (phase === "done" || Number(node?.reportCount || 0) > 0 && outcome !== "failed") {
      return isEn ? "Delivered" : "\u5DF2\u5B8C\u6210\u4EA4\u4ED8";
    }
    if (Number(node?.dispatchCount || 0) > 0) {
      return isEn ? "Preparing work" : "\u63A5\u5355\u51C6\u5907\u4E2D";
    }
    return isEn ? "Standing by" : "\u5C31\u4F4D\u5F85\u6D3E\u5355";
  }
  function buildNodeCardSummary(node, locale = "zh-CN") {
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const phase = String(node?.phase || "idle").toLowerCase();
    const runtimeState = String(node?.runtimeState || "").toLowerCase();
    const outcome = String(node?.outcome || "").toLowerCase();
    const reviewStatus = String(node?.reviewStatus || "").toLowerCase();
    const archived = Boolean(node?.archived);
    if (node?.kind === "lead") {
      return buildNodeShortStatus(node, locale);
    }
    if (!archived && node?.isCoordinating && node?.descendantCounts?.total > 0) {
      const ownP = String(node?.ownPhase || "").toLowerCase();
      const isSelfHigherAlert = ownP && ["waiting", "error", "interrupted", "stopped", "needs_fix"].includes(ownP);
      if (!isSelfHigherAlert) {
        const coord = formatDescendantOverview(node.descendantCounts, locale, true);
        if (coord) return clipChars(coord, 56);
      }
    }
    if (!archived && (phase === "running" || runtimeState === "running")) {
      const goal = extractSubstantiveSummary(node?.latestDispatchRaw || "", "", 40, locale);
      if (node?.liveToolHuman?.short && goal) {
        return clipChars(isEn ? `${node.liveToolHuman.short} \xB7 ${goal}` : `${node.liveToolHuman.short}\uFF0C${goal}`, 48);
      }
      if (node?.liveToolHuman?.detail) return clipChars(node.liveToolHuman.detail, 48);
      if (goal) return clipChars(isEn ? `Working on: ${goal}` : `\u6B63\u5728\u63A8\u8FDB\uFF1A${goal}`, 48);
      return isEn ? "No progress update yet." : "\u5C1A\u65E0\u53EF\u663E\u793A\u7684\u9636\u6BB5\u8BF4\u660E\u3002";
    }
    if (!archived && (phase === "waiting" || runtimeState === "waiting")) {
      const out = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 48, locale);
      if (out) return out;
      return isEn ? "Paused and waiting for your confirmation." : "\u9636\u6BB5\u6210\u679C\u5DF2\u6574\u7406\u597D\uFF0C\u6B63\u5728\u7B49\u4F60\u786E\u8BA4\u62CD\u677F\u3002";
    }
    if (phase === "interrupted" || runtimeState === "interrupted" || outcome === "interrupted" || outcome === "cancelled") {
      const reason = extractSubstantiveSummary(node?.interruptReasonRaw || node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 48, locale);
      if (reason) return reason;
      return outcome === "cancelled" ? isEn ? "Task was cancelled before completion." : "\u4EFB\u52A1\u5DF2\u53D6\u6D88\uFF0C\u5C1A\u672A\u7EE7\u7EED\u6267\u884C\u3002" : isEn ? "Execution was interrupted by Lead." : "\u6267\u884C\u5DF2\u88AB\u4E3B\u63A7\u4E2D\u65AD\uFF0C\u7B49\u5F85\u8FDB\u4E00\u6B65\u6307\u4EE4\u3002";
    }
    if (phase === "stopped" || runtimeState === "stopped") {
      if (outcome === "failed") {
        const err = sanitizeHumanText(node?.errorText || node?.latestOutputRaw || "", 48);
        if (err) return err;
        return isEn ? "Stopped after an execution error." : "\u6267\u884C\u5931\u8D25\u5E76\u5DF2\u505C\u6B62\uFF0C\u5EFA\u8BAE\u67E5\u770B\u4F1A\u8BDD\u3002";
      }
      const out = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 48, locale);
      if (out) return out;
      return isEn ? "Stopped and not running." : "\u5F53\u524D\u5DF2\u505C\u6B62\uFF0C\u4E0D\u4F1A\u7EE7\u7EED\u63A8\u8FDB\u3002";
    }
    if (phase === "error" || outcome === "failed") {
      const err = sanitizeHumanText(node?.errorText || node?.latestOutputRaw || "", 48);
      if (err) return err;
      return isEn ? "Execution hit a blocker; open chat to review." : "\u6267\u884C\u9047\u5230\u5F02\u5E38\u5361\u70B9\uFF0C\u5EFA\u8BAE\u70B9\u8FDB\u4F1A\u8BDD\u67E5\u770B\u5904\u7406\u3002";
    }
    if (!archived && (phase === "queued" || runtimeState === "queued")) {
      const goal = extractSubstantiveSummary(node?.latestDispatchRaw || "", "", 44, locale);
      if (goal) return clipChars(isEn ? `Queued: ${goal}` : `\u6392\u961F\u4E2D\uFF1A${goal}`, 48);
      return isEn ? "Queued and waiting to start." : "\u5DF2\u8FDB\u5165\u4EFB\u52A1\u961F\u5217\uFF0C\u7B49\u5F85\u987A\u5E8F\u6267\u884C\u3002";
    }
    if (phase === "needs_fix" || reviewStatus === "needs_fix" || reviewStatus === "rejected") {
      const reviewNote = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 48, locale);
      if (reviewNote) return reviewNote;
      return reviewStatus === "rejected" ? isEn ? "Review did not pass; rework required." : "\u9A8C\u6536\u672A\u901A\u8FC7\uFF0C\u9700\u6309\u610F\u89C1\u8C03\u6574\u540E\u518D\u590D\u6838\u3002" : isEn ? "Changes requested; pending rework." : "\u5B58\u5728\u5F85\u8FD4\u4FEE\u9879\uFF0C\u9700\u4FEE\u6539\u540E\u91CD\u65B0\u9A8C\u6536\u3002";
    }
    const outcomeSummary = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 48, locale);
    if (outcomeSummary) return outcomeSummary;
    if (node?.relatedDocPath) {
      const docName = String(node.relatedDocPath).split("/").pop();
      return isEn ? `Delivered document ${docName}` : `\u5DF2\u6574\u7406\u5E76\u4EA7\u51FA\u6587\u7A3F\u300A${docName}\u300B`;
    }
    return isEn ? "Ready for the next assignment." : "\u5DF2\u5C31\u4F4D\u5F85\u547D\uFF0C\u7B49\u5F85\u4E3B\u63A7\u6D3E\u53D1\u4E0B\u4E00\u6B65\u4EFB\u52A1\u3002";
  }
  function buildNodeHumanSummary(node, locale = "zh-CN") {
    const isEn = String(locale || "").toLowerCase().startsWith("en");
    const phase = String(node?.phase || "idle").toLowerCase();
    const runtimeState = String(node?.runtimeState || "").toLowerCase();
    const outcome = String(node?.outcome || "").toLowerCase();
    const reviewStatus = String(node?.reviewStatus || "").toLowerCase();
    const archived = Boolean(node?.archived);
    if (node?.kind === "lead") {
      const total = Number(node?.descendantCounts?.total || node?.workerCount || 0);
      if (total === 0) {
        return isEn ? "No collaboration members yet. Add roles or launch a team template below." : "\u5F53\u524D\u4F1A\u8BDD\u5C1A\u672A\u62C6\u6D3E\u534F\u540C\u6210\u5458\uFF0C\u53EF\u5728\u5E95\u90E8\u5FEB\u6377\u6DFB\u52A0\u89D2\u8272\u6216\u5957\u7528\u56E2\u961F\u6A21\u677F\u3002";
      }
      const maxDepth = Number(node?.maxDepth || 1);
      if (maxDepth > 1) {
        const overview = formatDescendantOverview(node.descendantCounts, locale, false);
        return isEn ? `Coordinating ${total} node(s) across ${maxDepth} level(s) (${overview}). Click any node to inspect or jump.` : `\u5F53\u524D\u7EDF\u7B79 ${maxDepth} \u5C42\u5171 ${total} \u4E2A\u534F\u540C\u8282\u70B9\uFF08${overview}\uFF09\uFF0C\u70B9\u51FB\u4EFB\u610F\u5C42\u5361\u7247\u5747\u53EF\u67E5\u770B\u4EA7\u51FA\u6216\u76F4\u8FBE\u4F1A\u8BDD\u3002`;
      }
      return isEn ? `Coordinating ${total} team member(s). Select any card to inspect deliverables or jump to its chat.` : `\u5F53\u524D\u7EDF\u7B79 ${total} \u4F4D\u534F\u540C\u6210\u5458\uFF0C\u70B9\u51FB\u4EFB\u610F\u5361\u7247\u53EF\u67E5\u770B\u5177\u4F53\u4EA7\u51FA\u3001\u6587\u6863\u6216\u76F4\u8FBE\u5BF9\u5E94\u4F1A\u8BDD\u3002`;
    }
    if (!archived && node?.isCoordinating && node?.descendantCounts?.total > 0) {
      const coord = formatDescendantOverview(node.descendantCounts, locale, true);
      const goal = extractSubstantiveSummary(node?.latestDispatchRaw || "", "", 56, locale);
      if (coord && goal) return isEn ? `${coord} (Goal: ${goal})` : `${coord}\uFF08\u76EE\u6807\uFF1A${goal}\uFF09`;
      if (coord) return coord;
    }
    if (!archived && (phase === "running" || runtimeState === "running") && node?.liveToolHuman?.detail) {
      const goal = extractSubstantiveSummary(node?.latestDispatchRaw || "", "", 64, locale);
      return goal ? `${node.liveToolHuman.detail}\uFF08\u5F53\u524D\u76EE\u6807\uFF1A${goal}\uFF09` : node.liveToolHuman.detail;
    }
    if (phase === "interrupted" || runtimeState === "interrupted" || outcome === "interrupted" || outcome === "cancelled") {
      const reason = extractSubstantiveSummary(node?.interruptReasonRaw || node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 110, locale);
      if (reason) return reason;
      return outcome === "cancelled" ? isEn ? "Task was cancelled before finishing." : "\u4EFB\u52A1\u5DF2\u53D6\u6D88\uFF0C\u672A\u7EE7\u7EED\u63A8\u8FDB\u3002" : isEn ? "Task execution was interrupted by Lead." : "\u5F53\u524D\u6267\u884C\u5DF2\u88AB\u4E2D\u65AD\uFF0C\u7B49\u5F85\u4E3B\u63A7\u8FDB\u4E00\u6B65\u6307\u793A\u3002";
    }
    if (phase === "stopped" || runtimeState === "stopped") {
      if (outcome === "failed") {
        return sanitizeHumanText(node?.errorText || node?.latestOutputRaw || "", 100) || (isEn ? "Execution failed and stopped." : "\u6267\u884C\u5931\u8D25\u5E76\u5DF2\u505C\u6B62\uFF0C\u5EFA\u8BAE\u76F4\u8FBE\u4F1A\u8BDD\u6392\u67E5\u3002");
      }
      const substantiveStop = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 110, locale);
      return substantiveStop || (isEn ? "Member is currently stopped." : "\u5F53\u524D\u6210\u5458\u5DF2\u505C\u6B62\u6267\u884C\u3002");
    }
    if (phase === "error" || outcome === "failed") {
      return sanitizeHumanText(node?.errorText || node?.latestOutputRaw || "", 100) || (isEn ? "Hit an execution issue." : "\u6267\u884C\u9047\u5230\u5F02\u5E38\u5361\u70B9\uFF0C\u5EFA\u8BAE\u76F4\u8FBE\u4F1A\u8BDD\u67E5\u770B\u3002");
    }
    if (phase === "needs_fix" || reviewStatus === "needs_fix" || reviewStatus === "rejected") {
      const substantiveRev = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 110, locale);
      if (substantiveRev) return substantiveRev;
      return reviewStatus === "rejected" ? isEn ? "Review rejected; requires revision before acceptance." : "\u9A8C\u6536\u672A\u901A\u8FC7\uFF0C\u8BF7\u6309\u8FD4\u4FEE\u610F\u89C1\u4FEE\u6539\u540E\u91CD\u65B0\u63D0\u4EA4\u3002" : isEn ? "Needs fix before final delivery." : "\u5B58\u5728\u5F85\u8FD4\u4FEE\u95EE\u9898\uFF0C\u4FEE\u590D\u5B8C\u6210\u524D\u4E0D\u8BA1\u5165\u5DF2\u4EA4\u4ED8\u3002";
    }
    if (!archived && (phase === "queued" || runtimeState === "queued")) {
      const goal = extractSubstantiveSummary(node?.latestDispatchRaw || "", "", 100, locale);
      return goal ? isEn ? `Queued task: ${goal}` : `\u6392\u961F\u5F85\u6267\u884C\uFF1A${goal}` : isEn ? "Queued and waiting to start." : "\u5DF2\u8FDB\u5165\u6267\u884C\u961F\u5217\uFF0C\u7B49\u5F85\u5F00\u59CB\u3002";
    }
    const substantive = extractSubstantiveSummary(node?.latestOutputRaw || "", node?.latestDispatchRaw || "", 110, locale);
    if (substantive) return substantive;
    return isEn ? "Standing by and ready for assignment." : "\u5DF2\u5C31\u4F4D\u5F85\u547D\uFF0C\u968F\u65F6\u53EF\u63A5\u6536\u6D3E\u5355\u3002";
  }
  function classifyNodeStage(node) {
    if (!node) return 1;
    if (node.kind === "lead") return 0;
    const text = `${node.role || ""} ${node.label || ""}`.toLowerCase();
    if (/(核查|审查|审阅|测试|质检|巡检|验收|终审|复核|校审|review|audit|qa|test|verify|uat|accept|check)/.test(text)) {
      return 2;
    }
    return 1;
  }
  function extractDocPathsFromText(text, workingDir = "") {
    if (typeof text !== "string" || !text.trim()) return [];
    const normWorkdir = String(workingDir || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const found = [];
    const seen = /* @__PURE__ */ new Set();
    const patterns = [
      /<((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^<>\r\n]{3,360}\.(?:docx|md|markdown|txt|srt|pdf))>/gi,
      /\]\(((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)(?:[^()\r\n]|\([^()\r\n]*\)){3,360}\.(?:docx|md|markdown|txt|srt|pdf))\)/gi,
      /["'`]((?:\/Users\/|\/Volumes\/|\/home\/|~\/|[A-Za-z0-9_\u4e00-\u9fff./-]+)[^"'`\r\n]{1,320}\.(?:docx|md|markdown|txt|srt|pdf))["'`]/gi,
      /((?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^\s"'<>|`\r\n,;，；。！？)\]}）】》]{2,320}\.(?:docx|md|markdown|txt|srt|pdf))/gi
    ];
    const pushPath = (raw) => {
      let p = String(raw || "").trim().replace(/^file:\/\//i, "").replace(/\\+$/, "");
      if (!p || !DOC_EXT_RE.test(p)) return;
      if (p.includes("%")) {
        try {
          p = decodeURIComponent(p);
        } catch {
        }
      }
      if (/[\x00-\x1f\x7f]|(?:^|[\\/])\.\.(?:[\\/]|$)|^[a-z][\w+.-]*:|^\/\//i.test(p)) return;
      if (p.includes("/Library/Application Support/Cindy") || p.includes("/.agents/")) return;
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
  function formatModelDisplay(rawModel) {
    if (typeof rawModel !== "string") return null;
    let clean2 = rawModel.trim();
    if (!clean2) return null;
    clean2 = clean2.replace(/\s*\([^)]*\)\s*$/g, "").trim();
    const stripped = clean2.includes("/") ? clean2.split("/").pop().trim() : clean2;
    const low = stripped.toLowerCase();
    if (!low || low === "auto" || low === "default" || low === "inherit") return null;
    if (low.includes("gemini") || /^(?:neon|carbon|helium|hydrogen|argon)\b/.test(low)) {
      if (low.includes("neon")) return { brand: "gemini", name: "Gemini Neon" };
      if (low.includes("carbon")) return { brand: "gemini", name: "Gemini Carbon" };
      if (low.includes("helium")) return { brand: "gemini", name: "Gemini Helium" };
      if (low.includes("hydrogen")) return { brand: "gemini", name: "Gemini Hydrogen" };
      if (low.includes("argon")) return { brand: "gemini", name: "Gemini Argon" };
      const verMatch = stripped.match(/gemini[-_\s]*(\d+(?:\.\d+)?)[-_\s]*(pro|flash[-_\s]*lite|flash|ultra)?/i);
      if (verMatch) {
        const ver = verMatch[1];
        const tier = verMatch[2] ? " " + verMatch[2].replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()) : "";
        return { brand: "gemini", name: clipChars(`Gemini ${ver}${tier}`, 16) };
      }
      return { brand: "gemini", name: "Gemini" };
    }
    if (/(?:^|[-_/])gpt[-_\s]*\d|^o[134](?:[-_]|$)|^chatgpt/i.test(low)) {
      const gptVer = stripped.match(/gpt[-_\s]*(\d+(?:\.\d+)?)(?:[-_\s]*(mini|nano|turbo))?/i);
      if (gptVer) {
        const tier = gptVer[2] ? ` ${gptVer[2].toLowerCase()}` : "";
        return { brand: "openai", name: clipChars(`GPT-${gptVer[1]}${tier}`, 16) };
      }
      const oVer = stripped.match(/^(o[134])(?:[-_\s]*(mini|pro))?/i);
      if (oVer) {
        const tier = oVer[2] ? ` ${oVer[2].toLowerCase()}` : "";
        return { brand: "openai", name: clipChars(`${oVer[1].toLowerCase()}${tier}`, 16) };
      }
      return { brand: "openai", name: "GPT" };
    }
    if (low.includes("claude")) {
      if (low.includes("opus")) return { brand: "claude", name: "Claude Opus" };
      if (low.includes("sonnet")) return { brand: "claude", name: "Claude Sonnet" };
      if (low.includes("haiku")) return { brand: "claude", name: "Claude Haiku" };
      return { brand: "claude", name: "Claude" };
    }
    if (low.includes("deepseek")) {
      if (low.includes("flash")) return { brand: "deepseek", name: "DeepSeek Flash" };
      const dsVer = stripped.match(/deepseek[-_\s]*([vr]\d+(?:\.\d+)?)/i);
      if (dsVer) return { brand: "deepseek", name: `DeepSeek ${dsVer[1].toUpperCase()}` };
      return { brand: "deepseek", name: "DeepSeek" };
    }
    if (low.includes("qwen")) {
      const qVer = stripped.match(/qwen[-_\s]*(\d+(?:\.\d+)?)/i);
      if (qVer) return { brand: "qwen", name: `Qwen ${qVer[1]}` };
      return { brand: "qwen", name: "Qwen" };
    }
    const pretty = stripped.replace(/[-_]+/g, " ").replace(/\b([a-z])([a-z]*)/g, (_, a, b) => a.toUpperCase() + b).trim();
    return pretty ? { brand: "generic", name: clipChars(pretty, 16) } : null;
  }

  // src/flow/cardActivity.js
  var body = (x) => typeof x === "string" ? x : x?.text || x?.content || x?.message || x?.question || x?.title || x?.reason || x?.questions?.[0]?.question;
  var line = (x) => sentence(body(x));
  var first = (...items) => items.map(line).find(Boolean) || "";
  var running = (n) => n.phase === "running" && !n.isCoordinating && !n.hasActiveDescendants;
  var failed = (n) => ["error", "needs_fix", "blocked", "interrupted", "stopped"].includes(n.phase);
  function baseline(n, t, q = {}) {
    const action = first(t.action, q.current_action_summary);
    const preview = line(t.preview);
    if (n.phase === "waiting") return first(
      t.pendingQuestion,
      t.pending_question,
      q.pending_question,
      t.waitingReason,
      t.waiting_reason,
      t.pendingInteractions?.[0],
      t.pending_interactions?.[0],
      n.pendingInteractions?.[0],
      t.pendingApproval,
      t.pending_approval,
      q.queue_block
    ) || action || preview;
    if (failed(n)) return first(t.errorText, t.error, t.lastError, t.last_error, t.error_message, t.blockedReason, t.blocked_reason, t.reason, q.error, q.queue_block, q.queue_stall) || action || preview;
    return running(n) ? action || preview : preview || action;
  }
  function recentText(n, messages) {
    for (const m of messages.slice(0, 6)) {
      if (!m || m.sessionId && m.sessionId !== n.sessionId) continue;
      if (m.role === "user") break;
      if (m.role === "assistant" || failed(n) && m.role === "error") {
        const text = line(m.content);
        if (text) return text;
      }
      if (m.role === "tool_use" && running(n)) {
        const c = m.content;
        const name = c?.mcpToolName || c?.toolName || c?.name || m.toolName;
        if (typeof name !== "string" || !name) continue;
        const human = humanizeToolAction(name, toolInput(c));
        const text = line(human.detail);
        if (text && !text.includes("\u672A\u547D\u540D\u5DE5\u5177")) return text;
      }
    }
    return "";
  }
  function createCardActivity({ now, read, tools, cache, replies }) {
    const pending = /* @__PURE__ */ new Map();
    const key2 = (n) => [n.phase, !!n.isCoordinating, n.latestInputId || n.lastActivityAt].join("/");
    function clear(id) {
      for (const map of [cache, replies]) id ? map.delete(id) : map.clear();
      for (const [sid, request] of pending) if (!id || sid === id) request.stale = true;
    }
    function message(id, data) {
      if (data.role === "user") {
        clear(id);
        tools.delete(id);
      } else if (data.role === "assistant") {
        const text = line(data.content);
        if (text) replies.set(id, { text, at: now(), human: tools.get(id)?.human });
      }
    }
    function live2(n) {
      const tool = tools.get(n.sessionId), reply = replies.get(n.sessionId);
      if (running(n) && tool && now() - tool.updatedAt < (tool.inFlight ? 12e4 : 6e3) && (!reply || reply.human !== tool.human || tool.inFlight)) {
        const text = line(tool.human?.detail);
        if (text && !text.includes("\u672A\u547D\u540D\u5DE5\u5177")) return text;
      }
      if (reply && (!running(n) || !tool || reply.human === tool.human) && now() - reply.at < 3e4 && !failed(n) && n.phase !== "waiting") return reply.text;
      return "";
    }
    function summary(n, base) {
      const entry = cache.get(n.sessionId);
      const recent = entry?.key === key2(n) ? entry.text : "";
      const current = live2(n);
      if (running(n)) return current || recent || base || line(n.role) || "\u7B49\u5F85\u9996\u6761\u8FDB\u5C55";
      if (n.isCoordinating || n.hasActiveDescendants) return base || recent;
      return base || current || recent;
    }
    function updates(nodes, ids) {
      const wanted = new Set(ids);
      const visible = nodes.filter((n) => n.sessionId && wanted.has(n.id));
      const candidates = visible.filter((n) => (running(n) || !n.humanSummary && (n.isCoordinating || n.hasActiveDescendants || failed(n) || n.phase === "waiting" || n.phase === "done" || n.inbox)) && (n.phase !== "queued" || n.isCoordinating) && !live2(n) && !pending.has(n.sessionId));
      const age = (n) => {
        const entry = cache.get(n.sessionId);
        return entry?.key === key2(n) ? now() - entry.at : Infinity;
      };
      for (const n of candidates.sort((a, b) => age(b) - age(a))) {
        if (pending.size >= 3) break;
        if (age(n) < (running(n) ? 6500 : 3e4)) continue;
        const id = n.sessionId, request = { key: key2(n) };
        pending.set(id, request);
        void Promise.resolve().then(() => read("get_chat_history", {
          session_ids: [id],
          roles: ["user", "assistant", "tool_use", "error"],
          order: "desc",
          limit: 6,
          include_rewound: false,
          include_full_history: false
        })).then((r) => {
          if (r?.ok && Array.isArray(r.data?.messages)) request.text = recentText(n, r.data.messages);
        }).catch(() => {
        }).finally(() => {
          pending.delete(id);
          if (request.stale) return;
          cache.set(id, { ...request, at: now() });
        });
      }
      return visible.map((n) => ({ id: n.id, phase: n.phase, summary: summary(n, n.humanSummary) }));
    }
    return { clear, message, updates, seed: summary };
  }

  // src/flow/inbox.js
  var ownerId = (t) => t?.companion?.id || t?.companionId || t?.ownerBotId || t?.owner_bot_id || (typeof t?.companion === "string" ? t.companion : "");
  var excluded = (t) => ["archived", "handled", "snoozed"].includes(t?.section) || t?.archived || t?.handled || t?.snoozed || !!t?.snoozedUntil;
  var listed = (t) => !excluded(t) && (["inbox", "working", "needs_attention"].includes(t.section) || t.attention === true || t.unread === true);
  function groupOwners(index, nodes, active, edges, shared) {
    const roots = /* @__PURE__ */ new Map();
    for (const [id, t] of index) {
      if (nodes.get(id).kind !== "partner" || !ownerId(t)) continue;
      const old = roots.get(ownerId(t));
      if (!old || t.companion?.role === "canonical") roots.set(ownerId(t), id);
    }
    for (const [owner, refs] of shared) {
      const id = roots.get(owner);
      if (!id) continue;
      const root = nodes.get(id);
      root.pendingInteractions.push(...refs.values());
      root.phase = "waiting";
      root.groupedApproval = false;
      active.add(id);
      shared.delete(owner);
    }
    const children = new Set(edges.map(([, child]) => child));
    for (const id of active) {
      const t = index.get(id), n = nodes.get(id);
      const rootId = roots.get(ownerId(t));
      if (!rootId || id === rootId || n.kind === "partner" || children.has(n.id)) continue;
      const root = nodes.get(rootId);
      edges.push([root.id, n.id]);
      n.ownedTask = true;
      active.add(rootId);
      if (["idle", "done"].includes(root.phase)) {
        if (["running", "queued"].includes(n.phase)) {
          root.phase = n.phase;
          root.isCoordinating = true;
        } else root.hasPendingTasks = true;
      }
    }
  }
  function menuRoots(view, current) {
    const byId = new Map(view.nodes.map((n) => [n.id, n]));
    const children = /* @__PURE__ */ new Map(), nested = /* @__PURE__ */ new Set();
    for (const [parent, child] of view.links) {
      if (!children.has(parent)) children.set(parent, /* @__PURE__ */ new Set());
      children.get(parent).add(child);
      nested.add(child);
    }
    const roots = [];
    for (const n of byId.values()) {
      if (nested.has(n.id) || !n.sessionId) continue;
      const ids = /* @__PURE__ */ new Set([n.id]);
      let activeChildCount = 0, pendingCount = 0, selected = false;
      for (const id of ids) {
        const row = byId.get(id);
        if (!row) continue;
        if (row.sessionId === current) selected = true;
        for (const child of children.get(id) || []) ids.add(child);
        if (!row.isCoordinating && ["running", "queued", "waiting"].includes(row.phase)) {
          if (row !== n) activeChildCount++;
        } else if (row.inbox || row.attention || row.unread || row.section === "needs_attention" || ["error", "needs_fix", "interrupted", "stopped"].includes(row.phase)) pendingCount++;
      }
      roots.push({
        id: n.sessionId,
        title: n.role,
        isPartner: n.kind === "partner",
        sessionUrl: n.sessionUrl,
        isLocal: true,
        deviceId: "local",
        workingDir: n.workingDir || "",
        activeChildCount,
        pendingCount,
        selected,
        hasCollab: activeChildCount > 0,
        phase: n.phase,
        section: n.section
      });
    }
    return roots;
  }
  var scheduled = (t) => t?.source === "scheduler" || t?.taskKind === "scheduler" || [t?.title, t?.fullTitle, t?.rawTitle].some((title) => /^\s*\[Schedule\]/i.test(title || ""));
  var ALLOWED_TASK_SOURCES = /* @__PURE__ */ new Set(["desktop", "mobile", "plugin", "web", "ios", "android", "harmony"]);
  var allowedTaskSource = (s) => typeof s === "string" && ALLOWED_TASK_SOURCES.has(s);
  var actionable = (phase) => ["running", "queued", "waiting", "error", "needs_fix"].includes(phase);
  function projectBranches(index, nodes, active, edges, work) {
    const byKey = new Map([...nodes.values()].map((n) => [n.id, n]));
    const up = /* @__PURE__ */ new Map(), down = /* @__PURE__ */ new Map();
    for (const [a, b] of edges) {
      const parent = byKey.get(a)?.sessionId, child = byKey.get(b)?.sessionId;
      if (!parent || !child) continue;
      if (!up.has(child)) up.set(child, /* @__PURE__ */ new Set());
      if (!down.has(parent)) down.set(parent, /* @__PURE__ */ new Set());
      up.get(child).add(parent);
      down.get(parent).add(child);
    }
    const relevant = new Set(work);
    for (const id of relevant) for (const parent of up.get(id) || []) relevant.add(parent);
    const visible = /* @__PURE__ */ new Set();
    for (const id of active) {
      const t = index.get(id), n = nodes.get(id);
      const partner = n.kind === "partner";
      const derived = n.ticketOrigin || n.kind === "worker" || !!ownerId(t) || up.has(id);
      const human = t.userSendAt || t.user_send_at || t.humanOpening;
      n.canStandAlone = partner ? relevant.has(id) : work.has(id) || !derived && (human && listed(t) || relevant.has(id) && t.section !== null);
      if (n.canStandAlone) visible.add(id);
    }
    for (const parent of visible) for (const child of down.get(parent) || []) {
      if (active.has(child) && nodes.get(child).kind !== "partner") visible.add(child);
    }
    for (const id of active) if (!visible.has(id)) active.delete(id);
  }

  // src/flow/canvasState.js
  var field = "globalCanvasV1";
  var valid = (id) => typeof id === "string" && /^global-[\w-]{1,128}$/.test(id);
  var empty = () => ({ rev: 0, dismissed: {}, order: [], migrated: [] });
  function clean(map) {
    const result = {};
    for (const [id, r] of Object.entries(map || {})) {
      const n = r?.watermark?.nodes?.[id];
      if (valid(id) && r?.global === true && r.id === id && r.card?.id === id && "global-" + r.card.sessionId === id && Number.isFinite(r.dismissedAt) && typeof n?.phase === "string" && Array.isArray(n.childIds) && Array.isArray(n.pendingRefs)) result[id] = r;
    }
    return result;
  }
  var orderOf = (ids) => Array.isArray(ids) ? [...new Set(ids.filter(valid))] : [];
  async function pack(value) {
    const stream = new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream("deflate"));
    const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
    if (bytes.length > 48e3) throw Error("Canvas full");
    return btoa(String.fromCharCode(...bytes));
  }
  async function unpack(data) {
    if (!data) return empty();
    try {
      const bytes = Uint8Array.from(atob(data), (ch) => ch.charCodeAt(0));
      const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate"));
      const s = await new Response(stream).json();
      if (Number.isSafeInteger(s.rev) && Array.isArray(s.migrated))
        return { ...s, dismissed: clean(s.dismissed), order: orderOf(s.order) };
    } catch {
    }
    return empty();
  }
  function createCanvasState(readKv, patchKv) {
    let value, chain = Promise.resolve();
    async function run({ id, canvas, reconcile, completed }) {
      value ??= await unpack((await readKv(true))[field]);
      const next = { ...value, dismissed: { ...value.dismissed } };
      let dirty = false;
      if (reconcile || completed) {
        for (const [key2, r] of Object.entries(next.dismissed)) {
          if (completed?.includes(r.card.sessionId) || reconcile && r.dismissedAt <= reconcile.at && (r.card.archived || !reconcile.ids.has(key2))) {
            delete next.dismissed[key2];
            dirty = true;
          }
        }
        if (completed?.length) {
          next.receipt = (value.receipt || 0) + 1;
          dirty = true;
        }
      } else if (canvas?.migrate) {
        const source = canvas.migrate;
        if (["sidebar", "main"].includes(source) && !value.migrated.includes(source)) {
          next.migrated = [...value.migrated, source];
          next.dismissed = { ...clean(canvas.dismissed), ...value.dismissed };
          if (!value.order.length) next.order = orderOf(canvas.order);
          dirty = true;
        }
      } else if (canvas) {
        if (Array.isArray(canvas.order)) {
          next.order = orderOf(canvas.order);
          dirty = true;
        }
        for (const [key2, r] of Object.entries(clean(canvas.dismissed))) {
          if (canvas.observed && (!value.dismissed[key2] || value.dismissed[key2].dismissedAt !== canvas.observed[key2])) continue;
          const prior = value.dismissed[key2];
          next.dismissed[key2] = canvas.observed ? { ...prior, watermark: r.watermark } : r;
          dirty = true;
        }
        for (const key2 of Object.keys(canvas.wake || {})) {
          if (valid(key2) && value.dismissed[key2]?.dismissedAt === canvas.wake[key2]) {
            if (value.migrated.length < 2) next.dismissed[key2] = { ...value.dismissed[key2], restored: true };
            else delete next.dismissed[key2];
            dirty = true;
          }
        }
      }
      if (dirty) {
        next.rev++;
        if (!await patchKv({ [field]: await pack(next) })) throw Error("Canvas save failed");
        value = next;
      }
      return { ok: true, payload: !canvas && id === String(value.rev) ? { unchanged: true } : value };
    }
    return (args) => {
      const result = chain.then(() => run(args));
      chain = result.catch(() => {
      });
      return result;
    };
  }

  // src/flow/workerName.js
  function parseWorkerTitle(title) {
    if (typeof title !== "string") return { role: "", label: "" };
    const trimmed = title.trim();
    const parts = trimmed.split(/\s*[·|]\s*/).filter(Boolean);
    if (parts.length >= 3 && /^worker$/i.test(parts[0])) {
      return { role: parts[1], label: parts.slice(2).join(" \xB7 ") };
    }
    if (parts.length === 2 && /^worker$/i.test(parts[0])) {
      return { role: parts[1], label: parts[1] };
    }
    return { role: trimmed, label: "" };
  }
  var jobs = new Map(Object.entries({
    developer: "\u5F00\u53D1",
    reviewer: "\u9A8C\u6536",
    designer: "\u8BBE\u8BA1",
    researcher: "\u8C03\u7814",
    tester: "\u6D4B\u8BD5",
    writer: "\u6587\u6848"
  }));

  // src/flow/cascade.js
  var MAX_COMPLETIONS = 50;
  var valid2 = (id) => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
  var parentIds = (t) => [
    t?.parentSessionId,
    t?.parent_session_id,
    t?.originSessionId,
    t?.origin_session_id,
    t?.leadSessionId,
    t?.orcaLeadSessionId
  ].filter(Boolean);
  function isPinnedEntry(t) {
    if (!t || typeof t !== "object") return false;
    if ([t.activity, t.state].some((x) => x && typeof x === "object" && isPinnedEntry(x))) return true;
    return !!(t.pinned || t.pinnedAt || t.isPinned || t.is_pinned || t.pinned_at);
  }
  function protectedEntry(t, { allowCurrent = false } = {}) {
    if (!t || typeof t !== "object") return true;
    if ([t.activity, t.state].some((x) => x && typeof x === "object" && protectedEntry(x, { allowCurrent }))) return true;
    const currentBlocked = !allowCurrent && (t.isCurrent || t.is_current || t.isCurrentSession || t.is_current_session || t.isForeground || t.is_foreground);
    return ["working", "needs_attention"].includes(t.section) || excluded(t) || scheduled(t) || t.protected || t.isProtected || t.is_protected || isPinnedEntry(t) || currentBlocked || t.isCanonicalCompanion || t.kind === "companion" || t.taskKind === "companion" || t.task_kind === "companion" || t.companion || t.companionId || t.ownerBotId || t.owner_bot_id || t.orcaRole === "worker" || t.taskKind === "orca_worker" || t.task_kind === "orca_worker" || t.device || t.deviceId || t.remote || t.orcaRemoteLead || t.shared_task || t.shared || t.following || t.hasWorktree || t.worktreePath || t.imInboxBound || t.forkedAtMessageId || t.source && !allowedTaskSource(t.source);
  }
  function receiptFields(msg) {
    const meta = msg?.agentMeta, origin = meta?.origin;
    const statuses = [meta?.receipt_status, origin?.receipt_status, msg?.content?.receipt_status];
    for (const receipt of [meta?.dispatchReceipt, origin?.dispatchReceipt]) {
      if (receipt != null) statuses.push(receipt.status || "unknown");
    }
    return statuses.filter((v) => v != null);
  }
  function isOrcaWorkerReport(msg) {
    const origin = msg?.agentMeta?.origin;
    if (origin?.kind !== "orca") return false;
    if (origin.role === "lead" || origin.orcaRole === "lead" || msg?.content?.orcaSource === "lead") return false;
    return msg?.content?.orcaSource === "worker" || origin.role === "worker" || origin.orcaRole === "worker" || origin.reportOutcome != null || origin.reportSummary != null;
  }
  async function openingInfo(row, must, sender) {
    const h = await must("get_chat_history", {
      session_ids: [row.id],
      roles: ["user"],
      order: "asc",
      limit: 1,
      include_rewound: false,
      include_full_history: false
    });
    if (!Array.isArray(h.messages)) throw Error("Unverified opening");
    const first2 = h.messages[0];
    if (!first2) return { parent: "", human: false };
    if (first2.role !== "user" || first2.sessionId && first2.sessionId !== row.id) throw Error("Mismatched history");
    if (receiptFields(first2).length || isOrcaWorkerReport(first2)) return { parent: "", human: false };
    const parent = sender(first2) || first2.agentMeta?.autoReviewUserText?.request?.sessionId || "";
    const originKind = first2.agentMeta?.origin?.kind;
    const human = !parent && (!originKind || originKind === "user");
    return { parent, human };
  }
  async function openingParent(row, must, sender) {
    return (await openingInfo(row, must, sender)).parent;
  }
  async function cascadeLineage(index, evidence, limited, must, sender) {
    const parents = /* @__PURE__ */ new Map(), children = /* @__PURE__ */ new Map(), direct = /* @__PURE__ */ new Map(), bridges = /* @__PURE__ */ new Map();
    const add = (map, id, value) => {
      if (!map.has(id)) map.set(id, /* @__PURE__ */ new Set());
      map.get(id).add(value);
    };
    await limited([...index.values()], async (t) => {
      for (const id2 of parentIds(t)) add(direct, t.id, id2);
      if (t.inferredLead) add(direct, t.id, t.inferredLead);
      if (t.kind === "companion" || scheduled(t) || t.kind !== "task" && t.userSendAt) return;
      const id = await openingParent(t, must, sender);
      if (id) add(direct, t.id, id);
    });
    async function archivedLink(row) {
      const { parent: opening, human } = await openingInfo(row, must, sender);
      const ids = new Set([...parentIds(row), opening].filter(Boolean));
      if (ids.size > 1 || ids.size && !valid2([...ids][0])) {
        return { parent: "", ambiguous: true, candidates: [...ids], opening, metadata: parentIds(row) };
      }
      if (!ids.size && !row.userSendAt && !row.user_send_at && !human && !scheduled(row) && row.kind !== "companion") {
        return { parent: "", unknown: true, candidates: [], opening, metadata: parentIds(row) };
      }
      return { parent: [...ids][0] || "", opening, metadata: parentIds(row) };
    }
    let frontier = new Set([...direct.values()].flatMap((ids) => [...ids]));
    while (frontier.size) {
      const batch = [...frontier].filter((id) => !bridges.has(id) && evidence.get(id)?.status === "archived");
      frontier = /* @__PURE__ */ new Set();
      await limited(batch, async (id) => {
        const link = await archivedLink(evidence.get(id));
        bridges.set(id, link);
        const next = link.parent ? [link.parent] : (link.candidates || []).filter(valid2);
        for (const pid of next) frontier.add(pid);
      });
    }
    const ambiguous = /* @__PURE__ */ new Set();
    for (const [id, sources] of direct) {
      const stack = [...sources].map((p) => ({ p, seen: /* @__PURE__ */ new Set([id]), ambig: false }));
      while (stack.length) {
        const { p, seen, ambig } = stack.pop();
        if (!p) continue;
        if (bridges.has(p)) {
          if (seen.has(p)) {
            ambiguous.add(id);
            continue;
          }
          const nextSeen = new Set(seen);
          nextSeen.add(p);
          const link = bridges.get(p);
          if (link.parent) {
            stack.push({ p: link.parent, seen: nextSeen, ambig: ambig || !!link.ambiguous || !!link.unknown });
          } else if (link.candidates?.length) {
            for (const cand of link.candidates) {
              if (valid2(cand)) stack.push({ p: cand, seen: nextSeen, ambig: true });
            }
          }
        } else {
          add(children, p, id);
          add(parents, id, p);
          if (ambig) ambiguous.add(id);
        }
      }
    }
    async function recheck(rows, scope = null) {
      const latest = new Map(rows.map((r) => [r.id, r]));
      const entries = scope ? [...scope].filter((id) => bridges.has(id)).map((id) => [id, bridges.get(id)]) : [...bridges];
      await limited(entries, async ([id, old]) => {
        const row = latest.get(id);
        if (row?.status !== "archived" || JSON.stringify(await archivedLink(row)) !== JSON.stringify(old))
          throw Error("Archived parent changed");
      });
    }
    async function reportsTo(child, parent) {
      if (!valid2(child) || child === parent) return false;
      const ids = direct.get(child);
      if (ids) return ids.size === 1 && ids.has(parent);
      const row = evidence.get(child);
      if (row?.status !== "archived") return false;
      const link = await archivedLink(row);
      return !link.ambiguous && !link.unknown && link.parent === parent;
    }
    return { parents, children, direct, bridges, ambiguous, recheck, reportsTo };
  }
  async function verifyTicket(id, parent, record, history, sender, reportsTo) {
    if (!valid2(id) || !valid2(parent) || id === parent) return false;
    const first2 = sender(history[0]);
    if (!parentIds(record).includes(parent) && first2 !== parent) return false;
    if (history.length && first2 !== parent) return false;
    for (const msg of history) {
      if (msg?.role !== "user" || msg.sessionId && msg.sessionId !== id) return false;
      const origin = msg.agentMeta?.origin;
      const statuses = receiptFields(msg);
      if (statuses.length) {
        if (statuses.some((s) => !["done", "passed", "succeeded"].includes(s)) || !await reportsTo(origin?.senderSessionId, id)) return false;
        continue;
      }
      if (isOrcaWorkerReport(msg)) {
        const outcome = origin?.reportOutcome;
        const workerSender = origin?.senderSessionId || msg?.content?.senderSessionId || "";
        if (outcome != null && !["done", "passed", "succeeded", "completed"].includes(String(outcome).toLowerCase()) || origin?.leadSessionId && origin.leadSessionId !== id || !await reportsTo(workerSender, id)) return false;
        continue;
      }
      const source = sender(msg);
      if (source && source !== parent || origin?.leadSessionId && origin.leadSessionId !== parent || origin?.senderSessionId && origin.senderSessionId !== parent) return false;
    }
    return true;
  }
  function batchReceipt(raw, ids) {
    let r = raw?.structuredContent;
    if (!r) try {
      r = JSON.parse(raw?.content?.find((b) => b.type === "text")?.text);
    } catch {
    }
    const failed2 = raw?.isError || r?.ok !== true;
    const changed = failed2 ? r?.data?.changed : r?.changed;
    const unknown = { code: "NO_RECEIPT", total: ids.length };
    if (failed2 && (!Array.isArray(changed) || changed.length === 0) && !r?.data?.partial) {
      const code = r?.errorCode || raw?.errorCode;
      if (code) return { code, total: ids.length };
    }
    if (!Array.isArray(changed) || changed.length > ids.length || changed.some((c, i) => c?.session_id !== ids[i] || !["handled", "archived"].includes(c.mode))) return unknown;
    const done = changed.map((c) => c.session_id);
    if (failed2) return r?.data?.partial === true && done.length && done.length < ids.length ? { code: "PARTIAL", done, total: ids.length } : unknown;
    if (r.count !== ids.length || done.length !== ids.length || r.partial) return unknown;
    return { mode: changed.at(-1).mode, done, total: ids.length, archivedCount: changed.filter((c) => c.mode === "archived").length };
  }

  // src/flow/completion.js
  function isFinishedNode(n) {
    return !(n.phase !== "done" || n.ownPhase && n.ownPhase !== "done" || n.runtimeState && !["idle", "done"].includes(n.runtimeState) || n.outcome && n.outcome !== "succeeded" || n.reviewStatus && !["passed", "approved"].includes(n.reviewStatus) || n.pendingQuestion || n.pendingInteractions?.length || Number(n.queuedCount || 0) !== 0 || n.hasChildren && !n.children?.length);
  }
  function completionTree(snapshot, target, foreground = "") {
    const root = snapshot?.lead?.sessionId;
    const sid = target?.sessionId;
    const valid3 = (id) => typeof id === "string" && /^(?:[\w-]+::)?[\w-]+$/.test(id);
    const device = (id) => id.includes("::") ? id.split("::")[0] : "";
    if (!valid3(root) || !valid3(sid) || device(root) !== device(sid) || ["local", "all"].includes(device(sid)) || snapshot.degraded || snapshot.indexRetryPending || [
      root,
      snapshot.sessionId,
      snapshot.viewedFromSessionId,
      snapshot.foregroundSession?.sessionId,
      foreground
    ].includes(sid) || target.isCurrentSession || target.archived || !["ticket", "session"].includes(target.kind) || target.orcaRole === "worker" || target.isCanonicalCompanion || target.taskKind === "orca_worker") return null;
    const stack = [target], nodes = /* @__PURE__ */ new Map(), seen = /* @__PURE__ */ new Set();
    while (stack.length) {
      const n = stack.pop();
      if (!n || seen.has(n)) return null;
      seen.add(n);
      if (!n.archived) {
        if (!valid3(n.sessionId) || device(n.sessionId) !== device(root) || nodes.has(n.sessionId) || n.sessionId === root || !isFinishedNode(n)) return null;
        nodes.set(n.sessionId, n);
      }
      for (const child of n.children || []) stack.push(child);
    }
    return nodes;
  }
  function completionReceipt(raw, sid) {
    let result = raw?.structuredContent;
    if (!result) {
      try {
        result = JSON.parse(raw?.content?.find((b) => b.type === "text")?.text);
      } catch {
      }
    }
    if (raw?.isError || result?.ok !== true) {
      return { code: result?.errorCode || raw?.errorCode || "UNKNOWN" };
    }
    const row = result.changed?.[0];
    if (result.count !== 1 || result.changed?.length !== 1 || row?.session_id !== sid || !["handled", "archived"].includes(row.mode)) return { code: "UNKNOWN" };
    return { mode: row.mode };
  }
  var stopped = /* @__PURE__ */ new Set(["errored", "error", "failed", "stopped", "interrupted", "terminated", "aborted", "cancelled", "canceled"]);
  function unsafe(r) {
    if (!r || typeof r !== "object" || Array.isArray(r)) return true;
    return r.device || r.remote || r.orcaRemoteLead || r.orcaRemoteWorker || r.deviceId || r.isCanonicalCompanion || r.companion?.role === "canonical" || r.taskKind === "companion" || r.task_kind === "companion" || r.kind === "companion" || r.isCurrent || r.is_current || r.isCurrentSession || r.archived || r.deleted || r.shared_task || r.running || r.active || r.currentTurnActive || r.current_turn_active || r.toolInFlight || r.tool_in_flight || r.waiting || r.pending_question || r.pendingQuestion || r.pendingApprovals?.length || r.pending_approvals?.length || r.pendingApproval || r.pending_approval || r.pendingInteractions?.length || r.pending_interactions?.length || r.queue_block || r.queue_stall || r.queue_paused || r.queuePaused || r.graceful_stop_state || r.status && !["active", "idle"].includes(r.status) && !stopped.has(r.status) || r.hasChildren || r.children?.length || r.active_children || r.queuedCount || r.queued_count || [r.phase, r.ownPhase, r.own_phase, r.runtimeState, r.runtime_state].some((p) => p && p !== "idle" && !stopped.has(p)) || [r.activity, r.state].some((x) => x && unsafe(x));
  }
  function safeOrphanRuntime(id, digest, queue) {
    return digest?.session_id === id && queue?.session_id === id && stopped.has(digest.phase) && digest.pending_question === null && digest.queued_count === 0 && queue.active === false && !!queue.phase && queue.queued_count === 0 && Array.isArray(queue.queue) && !queue.queue.length && !unsafe(digest) && !unsafe(queue);
  }
  function safeOrphanIdentity(row) {
    return !unsafe(row) && row.status === "active" && !row.remote && !row.deviceId && (row.source === "desktop" || row.source === "bot" && row.companion?.role === "clone");
  }

  // src/flow/overview.js
  var incomplete = (data, tool) => data?.truncated && !(tool === "list_tasks" && data.hasMore === true && typeof data.nextCursor === "string" && data.nextCursor.trim() && Array.isArray(data.tasks) && data.tasks.length) || ["partial", "cloud_incomplete", "cloud_failed"].some((k) => Array.isArray(data?.[k]) ? data[k].length > 0 : !!data?.[k]);
  var local = (id) => typeof id === "string" && /^[\w-]{1,128}$/.test(id);
  var available = (x) => x && !x.archived && !["deleted", "archived"].includes(x.status);
  var key = (n) => "global-" + n;
  var workerSession = (t) => t.orcaRole === "worker" || (t.taskKind || t.task_kind) === "orca_worker";
  var stampMs = (value) => typeof value === "number" ? value : Date.parse(value) || 0;
  var rowStampMs = (t) => Math.max(stampMs(t?.lastActivityAt), stampMs(t?.sessionStamp));
  var live = (p) => ["running", "queued", "waiting", "error", "needs_fix", "stopped", "interrupted"].includes(p);
  function dispatchSource(message) {
    const meta = message?.agentMeta, o = meta?.origin;
    if (!["session", "orca", "ticket"].includes(o?.kind) || meta.scheduled || meta.isScheduled || meta.cron || meta.timer || meta.receipt_status || o.receipt_status || message.content?.receipt_status || meta.dispatchReceipt || o.dispatchReceipt || o.reportOutcome || o.reportSummary || message.content?.orcaSource === "worker" || o.role === "worker" || o.orcaRole === "worker") return "";
    return o.senderSessionId || o.leadSessionId || o.sessionId || "";
  }
  function queueRows(q, index) {
    if (!Array.isArray(q?.queue) || q.ok === false || q.queued_count !== q.queue.length) return null;
    const ids = new Set(q.queue.map((x) => x.queued_message_id));
    if (ids.size !== q.queue.length || q.queue.some((x) => !x.queued_message_id)) return null;
    return [...q.queue].sort((a, b) => a.position - b.position).map((x, i) => {
      const source = x.source === "session" ? x.source_label : "";
      const known = local(source) && index.has(source) && source !== q.session_id;
      const valid3 = x.position === i && x.consuming === false && !x.protected && !x.held && typeof x.queued_message_id === "string" && !!x.queued_message_id;
      const canCancel = !!(known && valid3 && !q.queue_block && !q.queue_paused && !q.queue_stall && x.can_cancel !== false);
      return {
        source: known ? source : "",
        title: known ? index.get(source).title : "",
        id: x.queued_message_id,
        rank: i + 1,
        canCancel
      };
    });
  }
  function overviewLayout(nodes, edges) {
    const children = new Map(nodes.map((n) => [n.id, /* @__PURE__ */ new Set()]));
    const parents = new Map(nodes.map((n) => [n.id, /* @__PURE__ */ new Set()]));
    const links = [];
    for (const [a, b] of edges) {
      if (!children.has(a) || !children.has(b) || children.get(a).has(b)) continue;
      const seen = /* @__PURE__ */ new Set([b]);
      for (const id of seen) for (const child of children.get(id)) seen.add(child);
      if (seen.has(a)) continue;
      children.get(a).add(b);
      parents.get(b).add(a);
      links.push([a, b]);
    }
    const groups = [], levels = /* @__PURE__ */ new Map();
    for (const { id } of nodes) {
      if (levels.has(id)) continue;
      const part = /* @__PURE__ */ new Set([id]), rows = [];
      for (const k of part) for (const other of [...children.get(k), ...parents.get(k)]) part.add(other);
      while (part.size) {
        const ready = [...part].filter((k) => [...parents.get(k)].every((p) => levels.has(p)));
        for (const k of ready) {
          const depth = Math.max(0, ...[...parents.get(k)].map((p) => levels.get(p) + 1));
          levels.set(k, depth);
          (rows[depth] ||= []).push(k);
          part.delete(k);
        }
      }
      groups.push(rows);
    }
    return { groups, links };
  }
  function createOverview({ activity, humanOpening, rememberMenu, ownerBlocked, reconcile, inboxProtected, orphanProtected, completionConflict, partnerName, overviewRounds, firstDispatch, read, write, phase, pending, refresh, limited, foreground, generation, epochGuard, protectedRoot, now }) {
    let cached, updating, busy = false;
    const recent = /* @__PURE__ */ new Map(), approvals = /* @__PURE__ */ new Map();
    const captureEpoch = () => epochGuard ? epochGuard.capture() : { legacy: generation?.() };
    const hasScopeChanged = (epoch, ids, allowCurrentId = "") => epochGuard ? epochGuard.hasScopeChanged(epoch, ids, allowCurrentId) : generation ? generation() !== epoch?.legacy : false;
    const hasCompanionChanged = (epoch) => epochGuard ? epochGuard.hasCompanionChanged(epoch) : false;
    const companionsUnverified = () => epochGuard ? epochGuard.companionsUnverified() : false;
    const markCompanionsVerified = (epoch) => epochGuard?.markCompanionsVerified(epoch);
    const planSnapshot = (p) => JSON.stringify({
      target: p.target,
      choices: p.choices,
      stamp: p.stamp,
      rawStamp: p.rawStamp,
      ids: p.ids,
      proof: p.proof
    });
    const must = async (tool, args) => {
      const r = await read(tool, args);
      if (!r?.ok || !r.data || r.data.ok === false || incomplete(r.data, tool)) throw Error("Unavailable");
      return r.data;
    };
    async function list(tool, field2, args) {
      const rows = [], cursors = /* @__PURE__ */ new Set();
      let expected = 0;
      let cursor;
      do {
        const page = await must(tool, { ...args, ...cursor ? { cursor } : {} });
        if (!Array.isArray(page[field2])) throw Error("Missing index");
        rows.push(...page[field2]);
        if (Number.isSafeInteger(page.totalMatching)) expected = Math.max(expected, page.totalMatching);
        cursor = page.nextCursor || page.next_cursor;
        if (cursors.size >= 50 || (page.hasMore || page.has_more) && !cursor || cursor && cursors.has(cursor) || !cursor && expected > rows.length) throw Error("Incomplete index");
        cursors.add(cursor);
      } while (cursor);
      return rows;
    }
    const isStaleArchivedRow = (r) => !!(r && !r.kind && !workerSession(r) && !partnerName(r) && !r.companion && !r.queuedCount);
    const sessionQuery = { limit: 200, time_field: "activity", order: "desc", include_deleted: false };
    async function collect(strict = false, display = false) {
      await refresh(strict);
      const tasks = await list("list_tasks", "tasks", { view: "all", limit: 100 });
      const suppressed = new Set(tasks.filter(excluded).map((t) => t.id));
      const schedules = new Set(tasks.filter(scheduled).map((t) => t.id));
      const index = new Map(tasks.filter((t) => local(t.id) && available(t) && ["task", "companion"].includes(t.kind)).map((t) => [t.id, t]));
      let partial = false;
      const missing = new Set(index.keys());
      const evidence = /* @__PURE__ */ new Map();
      for (const s of await list("list_sessions", "sessions", sessionQuery)) {
        if (!local(s.id)) continue;
        if (strict) {
          if (evidence.has(s.id)) throw Error("Duplicate session");
          evidence.set(s.id, s);
        }
        if (scheduled(s)) schedules.add(s.id);
        missing.delete(s.id);
        if (!available(s)) {
          index.delete(s.id);
          continue;
        }
        if (strict || index.has(s.id) || s.queuedCount || workerSession(s) || s.companion || partnerName(s)) {
          const task = index.get(s.id);
          index.set(s.id, {
            ...s,
            ...task,
            createdAt: s.createdAt || task?.createdAt,
            fullTitle: s.title,
            companion: s.companion || task?.companion,
            orcaRole: s.orcaRole || task?.orcaRole,
            parentSessionId: s.parentSessionId || s.parent_session_id || task?.parentSessionId,
            verified: true,
            taskStamp: task?.lastActivityAt,
            sessionStamp: s.lastActivityAt
          });
        }
      }
      if (strict && missing.size) throw Error("Incomplete sessions");
      partial = missing.size > 0;
      if (display) {
        for (const id of [...suppressed, ...schedules]) index.delete(id);
      }
      const unlinked = [...index.values()].filter((t) => workerSession(t) && !t.parentSessionId);
      await limited(unlinked, async (t) => {
        const parent = await firstDispatch(t.id, strict);
        if (local(parent) && parent !== t.id) t.inferredLead = parent;
      });
      if (display && schedules.size) {
        await limited([...index.values()].filter((t) => !t.parentSessionId && !workerSession(t) && !partnerName(t) && (listed(t) || live(phase(t.phase)) || t.queuedCount)), async (t) => {
          t.displayParent = await firstDispatch(t.id);
        });
        const children2 = /* @__PURE__ */ new Map();
        for (const t of index.values()) {
          const parent = t.parentSessionId || t.inferredLead || t.displayParent;
          if (!parent) continue;
          if (!children2.has(parent)) children2.set(parent, []);
          children2.get(parent).push(t.id);
        }
        for (const id of schedules) for (const child of children2.get(id) || []) schedules.add(child);
        for (const id of schedules) index.delete(id);
      }
      const queues = /* @__PURE__ */ new Map(), nodes = /* @__PURE__ */ new Map(), edges = [], merges = [];
      const owners = /* @__PURE__ */ new Map(), shared = /* @__PURE__ */ new Map();
      for (const t of index.values()) {
        for (const x of pending(t)) {
          if (!owners.has(x.companionId)) owners.set(x.companionId, /* @__PURE__ */ new Set());
          owners.get(x.companionId).add(t.id);
        }
      }
      for (const t of index.values()) {
        const requests = pending(t);
        const interactions = requests.filter((x) => {
          if (owners.get(x.companionId).size === 1) return true;
          if (!shared.has(x.companionId)) shared.set(x.companionId, /* @__PURE__ */ new Map());
          shared.get(x.companionId).set(x.ref, x);
          return false;
        });
        const p = interactions.length || t.waiting || t.pendingQuestion || t.pending_question || t.pendingApproval || t.pending_approval || t.pendingInteractions?.length || t.pending_interactions?.length || t.pendingApprovals?.length || t.pending_approvals?.length || t.phase === "waiting_interaction" ? "waiting" : t.errored ? "error" : phase(t.phase);
        const state = !actionable(p) && (t.queuedCount || t.queued_count) ? "queued" : t.phase === "blocked" && !live(p) ? "error" : p;
        const partner = partnerName(t);
        const worker = workerSession(t);
        nodes.set(t.id, {
          id: key(t.id),
          sessionId: t.id,
          createdAt: stampMs(t.createdAt),
          role: partner || t.fullTitle || t.title || t.id,
          sessionUrl: "cindy://session/" + t.id,
          ...worker && t.title ? { ...parseWorkerTitle(t.title), title: t.title } : {},
          // A shared request is actionable only on the companion group. Keep
          // this chat's waiting state, without a second fallback approval.
          ...requests.length && !interactions.length ? { groupedApproval: true } : {},
          inbox: t.section === "inbox",
          section: t.section,
          unread: !!t.unread,
          attention: !!t.attention,
          ownerId: ownerId(t),
          workingDir: t.workingDir,
          current: !!t.isCurrent || t.id === foreground(),
          phase: state || "idle",
          messageCount: t.messageCount,
          kind: partner ? "partner" : worker ? "worker" : "ticket",
          pendingInteractions: interactions,
          lastActivityAt: rowStampMs(t)
        });
      }
      const active = new Set([...nodes.keys()].filter((id) => live(nodes.get(id).phase)));
      const candidates = [...index.values()].filter((t) => active.has(t.id) || !t.phase && (workerSession(t) || partnerName(t)));
      const details = await limited(candidates, async (t) => {
        try {
          const q = await must("list_session_queue", { session_id: t.id });
          if (q.session_id !== t.id) throw Error();
          const rows = queueRows(q, index);
          if (!rows) throw Error();
          const n = nodes.get(t.id);
          if (display) queues.set(t.id, q);
          if (!t.phase && !n.pendingInteractions.length) {
            n.phase = phase(q.phase) || n.phase;
            if (q.active && !live(n.phase)) n.phase = "running";
            if (rows.length && !live(n.phase)) n.phase = "queued";
            if (workerSession(t)) {
              t.workerPhase = n.phase || (q.active === false ? "idle" : "");
            }
          }
          if (!live(n.phase) && !rows.length) return null;
          active.add(t.id);
          const history = await must("get_chat_history", {
            session_ids: [t.id],
            roles: ["user"],
            order: "desc",
            limit: 1,
            include_rewound: false,
            include_full_history: false
          });
          const latest = history.messages?.[0];
          t.latestInputId = latest?.id || latest?.clientId;
          n.latestInputId = t.latestInputId;
          const sender = dispatchSource(latest);
          const src = sender || (workerSession(t) ? t.parentSessionId : "");
          if (index.has(src) && src !== t.id && n.phase !== "queued") {
            rows.unshift({ source: src, title: index.get(src).title, rank: 0 });
          }
          const detailSources = new Set(rows.map((x) => x.source).filter(Boolean));
          if (display && detailSources.size === 1 && !partnerName(t) && !workerSession(t) && !t.parentSessionId && !t.inferredLead && !ownerId(t) && t.displayParent === void 0) {
            t.displayParent = await firstDispatch(t.id);
          }
          return { target: t.id, rows, anchor: latest?.id || latest?.clientId };
        } catch {
          partial = true;
          return null;
        }
      });
      if (strict && partial) throw Error("Incomplete");
      const work = new Set([...nodes].filter(([, n]) => actionable(n.phase)).map(([id]) => id));
      for (const item of details.filter(Boolean)) {
        const { target, rows, anchor } = item;
        const targetRow = index.get(target);
        const targetNode = nodes.get(target);
        const targetLiveOrWaiting = ["running", "queued", "waiting"].includes(targetNode.phase);
        const sources = new Set(rows.map((x) => x.source).filter(Boolean));
        const isIndependentHumanRoot = display && sources.size < 2 && targetNode.kind !== "partner" && !workerSession(targetRow) && !targetRow.parentSessionId && !targetRow.inferredLead && !ownerId(targetRow) && !targetRow.displayParent;
        for (const s of sources) {
          if (isIndependentHumanRoot) continue;
          const parent = nodes.get(s);
          const queuedLink = !!rows.find((r) => r.source === s)?.rank;
          if (workerSession(targetRow) && isStaleArchivedRow(index.get(s)) && !targetLiveOrWaiting && !queuedLink) continue;
          if (display && !live(parent.phase) && !targetLiveOrWaiting && !queuedLink) parent.hasPendingTasks = true;
          else if (!live(parent.phase)) {
            parent.phase = queuedLink ? "queued" : "running";
            parent.isCoordinating = true;
          }
          active.add(s);
          if (!display || targetNode.kind !== "partner") edges.push([key(s), key(target)]);
        }
        if (sources.size >= 2) {
          merges.push(item);
          const previous = recent.get(target);
          if (!strict && rows[0]?.rank === 0 && anchor) {
            if (previous?.sources.has(rows[0].source)) {
              for (const sid of sources) previous.sources.add(sid);
            } else recent.set(target, { sources, anchor, at: now() });
          }
        } else if (!strict && (!rows[0]?.source || !recent.get(target)?.sources.has(rows[0].source))) recent.delete(target);
      }
      for (const [target, m] of recent) {
        if (!index.has(target) || now() - m.at > 18e5) {
          recent.delete(target);
          continue;
        }
        if (active.has(target) || nodes.get(target).phase !== "done") continue;
        const history = await must("get_chat_history", {
          session_ids: [target],
          roles: ["user"],
          order: "desc",
          limit: 100,
          include_rewound: false,
          include_full_history: false
        });
        const end = history.messages?.findIndex((x) => (x.id || x.clientId) === m.anchor);
        if (!(end >= 0)) continue;
        const sent = new Set(history.messages.slice(0, end + 1).map(dispatchSource));
        if ([...sent].some((id) => !m.sources.has(id))) continue;
        const rows = [...sent].filter((id) => index.has(id)).reverse().map((source) => ({ source, title: index.get(source).title, done: true }));
        if (rows.length >= 2 || strict && sent.size >= 2) merges.push({ target, rows, done: true });
      }
      if (display) {
        for (const [id, t] of index) if (listed(t)) active.add(id);
        const incoming = new Set(edges.map(([, child]) => child));
        let frontier = [...active];
        while (frontier.length) {
          const ancestry = await limited(frontier, async (id) => {
            const t = index.get(id);
            if (nodes.get(id).kind === "partner") return null;
            const parent = t.parentSessionId || t.inferredLead || (t.displayParent ?? (!workerSession(t) && await firstDispatch(id)));
            if (!parent && !workerSession(t) && !t.userSendAt && !t.user_send_at && listed(t))
              t.humanOpening = await humanOpening(id);
            return local(parent) && parent !== id ? { id, parent, explicit: !!t.parentSessionId } : null;
          });
          frontier = [];
          for (const { id, parent, explicit } of ancestry.filter(Boolean)) {
            const n = nodes.get(id);
            n.ticketOrigin = true;
            if (!index.has(parent) || !explicit && incoming.has(n.id)) continue;
            const p = nodes.get(parent);
            edges.push([p.id, n.id]);
            if (active.has(parent)) continue;
            active.add(parent);
            frontier.push(parent);
            if (["running", "queued", "waiting"].includes(n.phase)) {
              p.phase = n.phase === "queued" ? "queued" : "running";
              p.isCoordinating = true;
            } else p.hasPendingTasks = true;
          }
        }
      }
      if (display) {
        groupOwners(index, nodes, active, edges, shared);
        for (const n of nodes.values()) if (n.pendingInteractions.length) work.add(n.sessionId);
        projectBranches(index, nodes, active, edges, work);
        const edgeSet = new Set(edges.map(([a, b]) => a + "\0" + b));
        let residentAdded = true;
        while (residentAdded) {
          residentAdded = false;
          for (const [id, t] of index) {
            if (active.has(id) || !workerSession(t) || excluded(t) || scheduled(t)) continue;
            const parent = t.parentSessionId || t.inferredLead;
            if (!parent || parent === id || !active.has(parent)) continue;
            const pRow = index.get(parent);
            if (!pRow || pRow.orcaRole !== "lead" || isStaleArchivedRow(pRow) || excluded(pRow) || scheduled(pRow)) continue;
            const n = nodes.get(id), p = nodes.get(parent);
            if (!n || !p) continue;
            n.ticketOrigin = true;
            active.add(id);
            const ek = p.id + "\0" + n.id;
            if (!edgeSet.has(ek)) {
              edgeSet.add(ek);
              edges.push([p.id, n.id]);
            }
            residentAdded = true;
          }
        }
      }
      const visible = [...active].map((id) => nodes.get(id));
      for (const refs of shared.values()) {
        const items = [...refs.values()];
        visible.push({
          id: "companion-group-" + encodeURIComponent(items[0].companionId),
          sessionId: "",
          role: items[0].companionName || "Companion",
          kind: "session",
          phase: "waiting",
          approvalGroup: true,
          pendingInteractions: items
        });
      }
      if (display) {
        const down = /* @__PURE__ */ new Map();
        for (const [from, to] of edges) {
          if (!down.has(from)) down.set(from, []);
          down.get(from).push(to);
        }
        const byKey = new Map(visible.map((n) => [n.id, n]));
        for (const n of visible) {
          const seen = new Set(down.get(n.id) || []);
          for (const cid of seen) {
            const child = byKey.get(cid);
            if (!child) continue;
            if (["running", "queued"].includes(child.phase)) {
              n.hasActiveDescendants = true;
              break;
            }
            for (const sub of down.get(cid) || []) seen.add(sub);
          }
        }
        for (const n of visible) if (n.sessionId) {
          const base = baseline(n, index.get(n.sessionId), queues.get(n.sessionId));
          n.humanSummary = base;
          n.cardSummary = activity?.seed(n, base) ?? base;
        }
      }
      const children = new Set(edges.map(([, child]) => child));
      for (const n of visible) if (!n.ticketOrigin && !children.has(n.id) && n.kind === "ticket") n.kind = "session";
      const view = { nodes: visible, merges, partial, ...overviewLayout(visible, edges) };
      if (display) rememberMenu(view, /* @__PURE__ */ new Set([...schedules, ...suppressed, ...[...nodes].filter(([id, n]) => n.kind === "partner" || n.kind === "worker" || n.ticketOrigin || ownerId(index.get(id))).map(([id]) => id)]));
      return { index, active, view, evidence, nodes };
    }
    async function blockActiveAncestors(index, active, nodes) {
      const waitingAncestors = new Set([...active].filter((id) => {
        const r = index.get(id);
        return r && (nodes?.get(id)?.phase === "waiting" || phase(r.phase) === "waiting" || hasPendingSignal(r) || pending(r).length);
      }));
      let frontier = [...active];
      while (frontier.length) {
        const pairs = await limited(frontier, async (id) => {
          const row = index.get(id);
          if (!row || partnerName(row)) return [];
          const history = await must("get_chat_history", {
            session_ids: [id],
            roles: ["user"],
            order: "asc",
            limit: 1,
            include_rewound: false,
            include_full_history: false
          });
          if (!Array.isArray(history.messages)) throw Error("Missing dispatch history");
          const isWaiting = waitingAncestors.has(id);
          const curPhase = nodes?.get(id)?.phase || phase(row.phase);
          const liveOrWaiting = isWaiting || ["running", "queued", "waiting"].includes(curPhase) || hasLiveWorkerSignal(row) || hasWaitingWorkerSignal(row);
          return [row.parentSessionId, row.inferredLead, dispatchSource(history.messages[0])].filter(Boolean).map((parent) => ({ childId: id, childRow: row, parent, isWaiting, liveOrWaiting }));
        });
        frontier = [];
        for (const { childRow, parent, isWaiting, liveOrWaiting } of pairs.flat()) {
          if (!index.has(parent)) continue;
          if (!liveOrWaiting && (isStaleArchivedRow(childRow) || workerSession(childRow) && isStaleArchivedRow(index.get(parent)))) continue;
          const newlyWaiting = isWaiting && !waitingAncestors.has(parent);
          if (newlyWaiting) waitingAncestors.add(parent);
          if (active.has(parent) && !newlyWaiting) continue;
          active.add(parent);
          frontier.push(parent);
        }
      }
      return waitingAncestors;
    }
    const reject = (reason, code = "UNVERIFIED") => Object.assign(Error(reason || code), { code, reason: reason || code });
    const hasPendingSignal = (x, depth = 0) => {
      if (!x || typeof x !== "object" || depth > 4) return false;
      return !!(x.waiting || x.pendingQuestion || x.pending_question || x.pendingApproval || x.pending_approval || x.pendingApprovals?.length || x.pending_approvals?.length || x.pendingInteractions?.length || x.pending_interactions?.length || x.section === "needs_attention" || x.attention && !x.unread || [x.activity, x.state].some((n) => hasPendingSignal(n, depth + 1)));
    };
    const hasRunningSignal = (x, depth = 0) => {
      if (!x || typeof x !== "object" || depth > 4) return false;
      return !!(x.running || x.active || x.currentTurnActive || x.current_turn_active || x.toolInFlight || x.tool_in_flight || Number(x.queuedCount || x.queued_count || 0) !== 0 || x.section === "working" || ["running", "queued"].includes(phase(x.phase || x.activity?.phase)) || [x.activity, x.state].some((n) => hasRunningSignal(n, depth + 1)));
    };
    const hasLiveWorkerSignal = (r, q) => !!(hasRunningSignal(r) || q && hasRunningSignal(q) || q && (q.active !== false || Number(q.queued_count) !== 0 || !Array.isArray(q.queue) || q.queue.length > 0 || q.graceful_stop_state) || Number(r?.queuedCount || r?.queued_count || 0) !== 0 || r?.tool_in_flight || r?.toolInFlight || r?.currentTurnActive || r?.current_turn_active || r?.active || r?.running || ["running", "queued"].includes(phase(r?.phase)) || ["running", "queued"].includes(phase(r?.activity?.phase)) || ["running", "queued"].includes(phase(q?.phase)));
    const badWorkerPhase = (p) => {
      if (!p) return false;
      const m = phase(p);
      return ["error", "needs_fix", "stopped", "interrupted"].includes(m) || String(p).toLowerCase().trim() === "blocked";
    };
    const hasErrorWorkerSignal = (r, q) => !!(r?.errored || r?.error || r?.activity?.errored || r?.activity?.error || r?.state?.errored || r?.state?.error || badWorkerPhase(r?.phase) || badWorkerPhase(r?.activity?.phase) || badWorkerPhase(r?.state?.phase) || q && (q.errored || q.error || q.queue_block || q.queue_stall || q.queue_paused || badWorkerPhase(q.phase)));
    const hasWaitingWorkerSignal = (r, q) => !!(hasPendingSignal(r) || q && hasPendingSignal(q) || r && pending(r).length > 0 || r && ownerBlocked(r) || phase(r?.phase) === "waiting" || phase(r?.activity?.phase) === "waiting" || phase(q?.phase) === "waiting" || r?.pending_question || r?.pendingQuestion || r?.pending_approval || r?.pendingApproval || r?.pending_approvals?.length || r?.pendingApprovals?.length || r?.pending_interactions?.length || r?.pendingInteractions?.length);
    async function verifyEpoch(epoch, scope, { allowCurrentId = "", orphan = false } = {}) {
      const ids = scope?.ids || [];
      const rows = scope?.rows || [];
      if (hasScopeChanged(epoch, ids, allowCurrentId)) throw reject("STALE");
      if (hasCompanionChanged(epoch)) {
        await refresh(true);
        if (hasScopeChanged(epoch, ids, allowCurrentId)) throw reject("STALE");
        for (const row of rows) {
          if (!row) continue;
          if (orphan && orphanProtected(row)) {
            throw reject(pending(row).length || ownerBlocked(row) ? "PENDING_APPROVAL" : "UNVERIFIED");
          }
          if (pending(row).length || ownerBlocked(row)) throw reject("PENDING_APPROVAL");
        }
        if (companionsUnverified()) throw reject("STALE");
        markCompanionsVerified(epoch);
      }
    }
    async function safePlan(target, lastId = "", single = false) {
      const epoch = captureEpoch();
      if (!single && !local(foreground())) throw reject("STALE");
      const { index, view, active, evidence, nodes } = await collect(true);
      const waitingAncestors = await blockActiveAncestors(index, active, nodes);
      const merge = view.merges.find((m) => m.target === target && m.done);
      if (!single && !merge) throw reject("STALE");
      const selected = single ? cached?.view.nodes.find((n) => n.sessionId === target) : null;
      const inbox = selected?.inbox === true;
      const cascade = single && selected?.kind === "session" && !selected.ownerId && !selected.ticketOrigin;
      const lineage = cascade ? await cascadeLineage(index, evidence, limited, must, dispatchSource) : null;
      if (lineage?.parents.has(target)) throw reject("STALE");
      const verifiedParent = /* @__PURE__ */ new Map();
      const eligible = (id, t) => {
        const allowCurrent = single && id === target;
        return local(id) && (allowCurrent || id !== foreground()) && !protectedRoot({ id }, { allowCurrent }) && !protectedEntry(t, { allowCurrent }) && !completionConflict(t) && !ownerBlocked(t);
      };
      const protect = (t) => inbox ? inboxProtected(t) : protectedRoot(t, { allowCurrent: single && t?.id === target });
      if (single) {
        const item = index.get(target);
        if (!item) throw reject("STALE");
        if (isPinnedEntry(item)) throw reject("PINNED");
        if (scheduled(item) || excluded(item) || partnerName(item) || protect(item) || !allowedTaskSource(item.source))
          throw reject(ownerBlocked(item) ? "PENDING_APPROVAL" : "PROTECTED");
        if (inbox && (item.section !== "inbox" || item.kind !== "task" || ownerId(item) !== selected.ownerId || item.attention && !item.unread)) {
          throw reject(item.attention && !item.unread ? "PENDING_APPROVAL" : "STALE");
        }
        if (item.parentSessionId || selected?.kind === "ticket" && !selected.ownedTask) {
          const sender = await firstDispatch(target, true);
          if (!local(sender) || sender === target || item.parentSessionId && sender !== item.parentSessionId) throw reject("PROTECTED");
        }
      }
      if (!rowStampMs(index.get(target))) throw reject("STALE");
      const checked = /* @__PURE__ */ new Set(), verifiedWorkers = /* @__PURE__ */ new Set(), archivedWorkers = /* @__PURE__ */ new Set(), verifiedBridges = /* @__PURE__ */ new Set(), verifiedLeads = /* @__PURE__ */ new Set();
      let denyReason = "";
      const note = (r) => {
        if (!denyReason && r) denyReason = r;
      };
      const isHistoricalBridgeParent = (pid) => !!(pid && (lineage?.bridges.has(pid) || verifiedBridges.has(pid)));
      const safe = async (id, path = /* @__PURE__ */ new Set()) => {
        const isChild = id !== target;
        const t = index.get(id);
        const isCascadeLeadParent = (pid) => !!(pid && (pid === target || path.has(pid) || checked.has(pid)) && (verifiedLeads.has(pid) || index.get(pid)?.orcaRole === "lead" || evidence.get(pid)?.orcaRole === "lead"));
        const directParents = cascade && isChild ? lineage.direct.get(id) : null;
        const archivedWorker = !!(cascade && isChild && t && workerSession(t) && (isHistoricalBridgeParent(verifiedParent.get(id)) || directParents?.size > 0 && [...directParents].every(isHistoricalBridgeParent)));
        const liveLeadWorker = !!(cascade && isChild && t && workerSession(t) && !archivedWorker && isCascadeLeadParent(verifiedParent.get(id)) && (!directParents?.size || [...directParents].every((pid) => isHistoricalBridgeParent(pid) || isCascadeLeadParent(pid))));
        const staleArchivedBridge = !!(cascade && isChild && isStaleArchivedRow(t));
        if (path.has(id)) {
          note(isChild ? "CHILD_CONFLICT" : "UNVERIFIED");
          return false;
        }
        if (archivedWorker || liveLeadWorker) {
          if (verifiedWorkers.has(id)) return true;
          if (isPinnedEntry(t)) {
            note("PINNED");
            return false;
          }
          if (hasWaitingWorkerSignal(t)) {
            note("PENDING_APPROVAL");
            return false;
          }
          if (hasLiveWorkerSignal(t)) {
            note("ACTIVE_CHILDREN");
            return false;
          }
          if (liveLeadWorker && (hasErrorWorkerSignal(t) || t.device || t.deviceId || t.remote || t.shared_task)) {
            note("CHILD_CONFLICT");
            return false;
          }
          const d2 = await must("get_task_digest", { session_id: id });
          const q = await must("list_session_queue", { session_id: id });
          if (d2.session_id !== id || q.session_id !== id) {
            note("CHILD_CONFLICT");
            return false;
          }
          if (isPinnedEntry(d2)) {
            note("PINNED");
            return false;
          }
          if (hasWaitingWorkerSignal(d2, q)) {
            note("PENDING_APPROVAL");
            return false;
          }
          if (hasLiveWorkerSignal(d2, q)) {
            note("ACTIVE_CHILDREN");
            return false;
          }
          if (liveLeadWorker && (hasErrorWorkerSignal(d2, q) || d2.device || d2.deviceId || d2.remote || d2.shared_task || d2.phase && !["done", "idle"].includes(phase(d2.phase)) || d2.activity?.phase && !["done", "idle"].includes(phase(d2.activity.phase)) || q.phase && !["done", "idle"].includes(phase(q.phase)))) {
            note("CHILD_CONFLICT");
            return false;
          }
          const children2 = await list("list_tasks", "tasks", { view: "all", origin_session_id: id, limit: 100 });
          const descIds = /* @__PURE__ */ new Set([
            ...children2.filter(available).map((c) => c.id),
            ...[...index.values()].filter((c) => c.parentSessionId === id || c.inferredLead === id).map((c) => c.id),
            ...lineage.children.get(id) || []
          ]);
          if (descIds.size > 0) {
            const anyWaiting = [...descIds].some((cid) => {
              const c = index.get(cid) || children2.find((x) => x.id === cid);
              return c && (hasWaitingWorkerSignal(c) || waitingAncestors.has(cid));
            });
            note(anyWaiting ? "PENDING_APPROVAL" : "ACTIVE_CHILDREN");
            return false;
          }
          if (archivedWorker) archivedWorkers.add(id);
          verifiedWorkers.add(id);
          return true;
        }
        if (staleArchivedBridge) {
          if (verifiedBridges.has(id)) return true;
          if (isPinnedEntry(t)) {
            note("PINNED");
            return false;
          }
          if (hasWaitingWorkerSignal(t)) {
            note("PENDING_APPROVAL");
            return false;
          }
          if (hasLiveWorkerSignal(t)) {
            note("ACTIVE_CHILDREN");
            return false;
          }
          const d2 = await must("get_task_digest", { session_id: id });
          const q = await must("list_session_queue", { session_id: id });
          if (d2.session_id !== id || q.session_id !== id) {
            note("CHILD_CONFLICT");
            return false;
          }
          if (isPinnedEntry(d2)) {
            note("PINNED");
            return false;
          }
          if (hasWaitingWorkerSignal(d2, q)) {
            note("PENDING_APPROVAL");
            return false;
          }
          if (hasLiveWorkerSignal(d2, q)) {
            note("ACTIVE_CHILDREN");
            return false;
          }
          verifiedBridges.add(id);
          const children2 = await list("list_tasks", "tasks", { view: "all", origin_session_id: id, limit: 100 });
          const descendants2 = new Set([...index.values()].filter((c) => c.parentSessionId === id || c.inferredLead === id).map((c) => c.id));
          for (const child of lineage.children.get(id) || []) descendants2.add(child);
          for (const c of children2.filter(available)) descendants2.add(c.id);
          for (const child of descendants2) {
            const origins = lineage.parents.get(child);
            const direct = lineage.direct.get(child);
            const childRow = index.get(child);
            const archivedWorkerMulti = childRow && workerSession(childRow) && direct?.size > 0 && [...direct].every(isHistoricalBridgeParent);
            if (!archivedWorkerMulti && (origins?.size !== 1 || !origins.has(id) || direct?.size !== 1 || lineage.ambiguous?.has(child))) {
              note("CHILD_CONFLICT");
              return false;
            }
            verifiedParent.set(child, direct?.size ? [...direct][0] : id);
            if (!await safe(child, /* @__PURE__ */ new Set([...path, id]))) return false;
          }
          return true;
        }
        if (cascade && checked.size + path.size >= MAX_COMPLETIONS && !checked.has(id)) {
          note("CHILD_CONFLICT");
          return false;
        }
        if (checked.has(id)) return true;
        if (!t || active.has(id) || t.errored || t.waiting || pending(t).length || ownerBlocked(t)) {
          if (!t) note("STALE");
          else if (t.waiting || pending(t).length || ownerBlocked(t) || waitingAncestors.has(id)) note("PENDING_APPROVAL");
          else if (active.has(id) || hasRunningSignal(t)) {
            note(isChild || !hasRunningSignal(t) && !live(phase(t.phase)) ? "ACTIVE_CHILDREN" : "RUNNING");
          } else note(isChild ? "CHILD_CONFLICT" : "UNVERIFIED");
          return false;
        }
        if (cascade) {
          const session = evidence.get(id);
          if (!session || session.status !== "active" || !allowedTaskSource(session.source) || !t.verified || t.kind !== "task" || !rowStampMs(t) || !eligible(id, t) || !eligible(id, session) || t.attention && !t.unread) {
            if (isPinnedEntry(t) || isPinnedEntry(session)) note("PINNED");
            else if (hasPendingSignal(t) || hasPendingSignal(session)) note("PENDING_APPROVAL");
            else if (hasRunningSignal(t) || hasRunningSignal(session)) note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
            else note(isChild ? "CHILD_CONFLICT" : "PROTECTED");
            return false;
          }
        }
        const d = await must("get_task_digest", { session_id: id });
        if (cascade && (!eligible(id, d) || parentIds(d).some((x) => x !== verifiedParent.get(id)))) {
          if (isPinnedEntry(d)) note("PINNED");
          else if (hasPendingSignal(d) || ownerBlocked(d)) note("PENDING_APPROVAL");
          else if (hasRunningSignal(d)) note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
          else note(isChild ? "CHILD_CONFLICT" : "PROTECTED");
          return false;
        }
        if (workerSession(t) && !t.phase) {
          if (!["idle", "done"].includes(t.workerPhase) || phase(d.phase) !== "done") {
            note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
            return false;
          }
          t.phase = "done";
        }
        const allowCurrent = single && id === target;
        if (ownerBlocked(d) || isPinnedEntry(d) || !allowCurrent && (d.isCurrent || d.is_current) || completionConflict(d) || completionConflict(t)) {
          if (isPinnedEntry(d) || isPinnedEntry(t)) note("PINNED");
          else if (ownerBlocked(d) || hasPendingSignal(d) || hasPendingSignal(t)) note("PENDING_APPROVAL");
          else if (hasRunningSignal(d) || hasRunningSignal(t)) note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
          else note(isChild ? "CHILD_CONFLICT" : "UNVERIFIED");
          return false;
        }
        if (single && id === target && (workerSession(d) || partnerName(d))) {
          note("PROTECTED");
          return false;
        }
        if (![t, d].every((n) => isFinishedNode({
          ...n,
          phase: phase(n.phase),
          queuedCount: n.queuedCount ?? n.queued_count,
          reviewStatus: n.reviewStatus || n.review_status,
          pendingQuestion: n.pendingQuestion || n.pending_question,
          pendingInteractions: n.pendingInteractions || n.pending_interactions
        }))) {
          if (hasPendingSignal(d) || hasPendingSignal(t)) note("PENDING_APPROVAL");
          else if (hasRunningSignal(d) || hasRunningSignal(t)) note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
          else note(isChild ? "CHILD_CONFLICT" : "UNVERIFIED");
          return false;
        }
        if (inbox || cascade && (id !== target || lineage.children.has(id))) {
          const q = await must("list_session_queue", { session_id: id });
          if (cascade && !eligible(id, { ...q, phase: void 0 }) || q.session_id !== id || q.active !== false || q.queued_count !== 0 || !Array.isArray(q.queue) || q.queue.length || q.queue_block || q.queue_stall || q.queue_paused || q.graceful_stop_state || !["idle", "done"].includes(phase(q.phase)) || d.device || d.tool_in_flight || d.currentTurnActive || d.active || d.running || d.pending_question !== null || d.queue_block || d.shared_task || d.pending_approval || d.pendingApproval || d.pending_approvals?.length) {
            if (hasPendingSignal(d) || hasPendingSignal(q)) note("PENDING_APPROVAL");
            else if (q.active || q.queued_count || q.queue?.length || hasRunningSignal(d) || hasRunningSignal(q)) note(isChild ? "ACTIVE_CHILDREN" : "RUNNING");
            else note(isChild ? "CHILD_CONFLICT" : "PROTECTED");
            return false;
          }
        }
        const history = await must("get_chat_history", {
          session_ids: [id],
          roles: ["user"],
          order: "desc",
          limit: 1,
          include_rewound: false,
          include_full_history: false
        });
        if (!Array.isArray(history.messages)) return false;
        const msg = history.messages[0], origin = msg?.agentMeta?.origin;
        const outcome = msg?.agentMeta?.receipt_status || origin?.receipt_status || origin?.dispatchReceipt?.status || msg?.agentMeta?.dispatchReceipt?.status || msg?.content?.receipt_status;
        if (outcome && !["done", "passed", "succeeded"].includes(outcome)) {
          note(isChild ? "CHILD_CONFLICT" : "UNVERIFIED");
          return false;
        }
        if (d.session_id !== id || !available(d) || d.error || d.queued_count !== 0 || d.activity?.phase && phase(d.activity.phase) !== "done" || d.queue_paused) {
          note(isChild ? "CHILD_CONFLICT" : "RUNNING");
          return false;
        }
        if (cascade && id !== target) {
          const messages = await list("get_chat_history", "messages", {
            session_ids: [id],
            roles: ["user"],
            order: "asc",
            limit: 100,
            include_rewound: false,
            include_full_history: false
          });
          if (!await verifyTicket(id, verifiedParent.get(id), t, messages, dispatchSource, lineage.reportsTo)) {
            note("CHILD_CONFLICT");
            return false;
          }
        }
        if (t.orcaRole === "lead" || evidence.get(id)?.orcaRole === "lead" || d.orcaRole === "lead") {
          verifiedLeads.add(id);
        }
        const children = await list("list_tasks", "tasks", { view: "all", origin_session_id: id, limit: 100 });
        const descendants = new Set([...index.values()].filter((c) => c.parentSessionId === id || c.inferredLead === id).map((c) => c.id));
        for (const child of lineage?.children.get(id) || []) descendants.add(child);
        if (single) {
          for (const [from, to] of cached.view.links) {
            if (from !== key(id)) continue;
            const child = cached.view.nodes.find((n) => n.id === to);
            if (!child?.sessionId || child.phase !== "done" && !(child.kind === "worker" && child.phase === "idle")) {
              note(child?.phase === "waiting" || child?.pendingInteractions?.length ? "PENDING_APPROVAL" : "ACTIVE_CHILDREN");
              return false;
            }
            descendants.add(child.sessionId);
          }
        }
        for (const c of children.filter(available)) {
          if (cascade && workerSession(c)) {
            descendants.add(c.id);
            continue;
          }
          if (cascade && (!eligible(c.id, c) || parentIds(c).some((p) => p !== id))) {
            if (isPinnedEntry(c)) note("PINNED");
            else if (hasPendingSignal(c)) note("PENDING_APPROVAL");
            else if (hasRunningSignal(c)) note("ACTIVE_CHILDREN");
            else note("CHILD_CONFLICT");
            return false;
          }
          if (!index.has(c.id) || phase(c.phase) !== "done" || completionConflict(c) || ownerBlocked(c)) {
            if (hasPendingSignal(c) || ownerBlocked(c)) note("PENDING_APPROVAL");
            else if (hasRunningSignal(c) || ["running", "queued"].includes(phase(c.phase))) note("ACTIVE_CHILDREN");
            else note("CHILD_CONFLICT");
            return false;
          }
          descendants.add(c.id);
        }
        for (const child of descendants) {
          if (cascade) {
            const origins = lineage.parents.get(child);
            const direct = lineage.direct.get(child);
            const childRow = index.get(child);
            const archivedWorkerMulti = childRow && workerSession(childRow) && direct?.size > 0 && [...direct].every(isHistoricalBridgeParent);
            if (!archivedWorkerMulti && (origins?.size !== 1 || !origins.has(id) || direct?.size !== 1 || lineage.ambiguous?.has(child))) {
              note("CHILD_CONFLICT");
              return false;
            }
            verifiedParent.set(child, direct?.size ? [...direct][0] : id);
          }
          if (!await safe(child, /* @__PURE__ */ new Set([...path, id]))) return false;
        }
        checked.add(id);
        return true;
      };
      if (!await safe(target)) throw reject(denyReason || "UNVERIFIED");
      const choices = [];
      const ordered = single ? [{ source: target, title: index.get(target).title }] : merge.rows.slice().sort((a, b) => Number(a.source === lastId) - Number(b.source === lastId));
      for (const { source: id, title } of ordered) {
        const t = index.get(id);
        const allowCurrent = single && id === target;
        if (!rowStampMs(t) || !t.title || !allowCurrent && (id === foreground() || t.isCurrent) || isPinnedEntry(t) || !single && t.parentSessionId || workerSession(t) || protect(t) || !allowedTaskSource(t.source) || !await safe(id)) continue;
        choices.push({ id, title, stamp: rowStampMs(t) });
      }
      const connectedBridges = new Set(verifiedBridges);
      if (lineage) {
        const bridgeQueue = [...verifiedParent.values()];
        for (const wid of verifiedWorkers) {
          for (const dp of lineage.direct.get(wid) || []) bridgeQueue.push(dp);
        }
        while (bridgeQueue.length) {
          const parent = bridgeQueue.pop();
          if (!lineage.bridges.has(parent) || connectedBridges.has(parent)) continue;
          connectedBridges.add(parent);
          const link = lineage.bridges.get(parent);
          if (link?.parent) bridgeQueue.push(link.parent);
          for (const cand of link?.candidates || []) bridgeQueue.push(cand);
        }
      }
      if (lastId) {
        const finalRows = await list("list_sessions", "sessions", sessionQuery);
        const finalIndex = new Map(finalRows.filter(available).map((s) => [s.id, s]));
        if (cascade) await lineage.recheck(finalRows, new Set([...connectedBridges].filter((id) => lineage.bridges.has(id))));
        for (const id of checked) {
          const s = finalIndex.get(id);
          if (cascade && (!s || !eligible(id, s) || s.status !== "active" || !allowedTaskSource(s.source) || JSON.stringify(parentIds(s)) !== JSON.stringify(parentIds(evidence.get(id))))) {
            throw reject(isPinnedEntry(s) ? "PINNED" : "STALE");
          }
          if (!s || ownerBlocked(s) || single && id === target && (partnerName(s) || protect(s)) || isPinnedEntry(s) || completionConflict(s) || s.lastActivityAt !== index.get(id).sessionStamp || s.parentSessionId !== index.get(id).parentSessionId) {
            throw reject(isPinnedEntry(s) ? "PINNED" : ownerBlocked(s) ? "PENDING_APPROVAL" : "STALE");
          }
        }
        for (const id of [...verifiedWorkers, ...verifiedBridges]) {
          const s = finalIndex.get(id);
          const liveErr = !!(s && verifiedWorkers.has(id) && !archivedWorkers.has(id) && hasErrorWorkerSignal(s));
          if (s && (ownerBlocked(s) || isPinnedEntry(s) || hasWaitingWorkerSignal(s) || hasLiveWorkerSignal(s) || liveErr || s.lastActivityAt !== index.get(id).sessionStamp || (s.parentSessionId || s.parent_session_id) !== index.get(id).parentSessionId)) {
            throw reject(isPinnedEntry(s) ? "PINNED" : hasWaitingWorkerSignal(s) ? "PENDING_APPROVAL" : liveErr ? "CHILD_CONFLICT" : "ACTIVE_CHILDREN");
          }
        }
        for (const s of finalIndex.values()) {
          if (parentIds(s).some((parent) => checked.has(parent) || connectedBridges.has(parent)) && !checked.has(s.id) && !verifiedWorkers.has(s.id) && !verifiedBridges.has(s.id))
            throw reject("ACTIVE_CHILDREN");
          if (inbox && workerSession(s) && !s.parentSessionId && !checked.has(s.id) && !verifiedWorkers.has(s.id)) {
            const prior = index.get(s.id);
            if (!prior) {
              const owner = await firstDispatch(s.id, true);
              if (!owner || checked.has(owner) || connectedBridges.has(owner))
                throw reject("ACTIVE_CHILDREN");
            } else if (prior.inferredLead && (checked.has(prior.inferredLead) || connectedBridges.has(prior.inferredLead))) {
              throw reject("ACTIVE_CHILDREN");
            } else if (prior.sessionStamp !== s.lastActivityAt) {
              const owner = await firstDispatch(s.id, true);
              if (owner && (checked.has(owner) || connectedBridges.has(owner)))
                throw reject("ACTIVE_CHILDREN");
              if (prior.inferredLead && owner !== prior.inferredLead) throw reject("STALE");
            }
          }
        }
        const children = await list("list_tasks", "tasks", { view: "all", origin_session_id: lastId, limit: 100 });
        if (children.some((c) => available(c) && (verifiedWorkers.has(c.id) ? ownerBlocked(c) || isPinnedEntry(c) || hasWaitingWorkerSignal(c) || hasLiveWorkerSignal(c) || !archivedWorkers.has(c.id) && hasErrorWorkerSignal(c) : !checked.has(c.id) || phase(c.phase) !== "done" || completionConflict(c)))) throw reject("ACTIVE_CHILDREN");
      }
      if (inbox) {
        const rows = await list("list_tasks", "tasks", { view: "all", limit: 100 });
        for (const child of rows) {
          if (checked.has(child.id) && (ownerBlocked(child) || phase(child.phase) !== "done" || completionConflict(child) || child.lastActivityAt !== index.get(child.id).taskStamp)) {
            throw reject(ownerBlocked(child) ? "PENDING_APPROVAL" : "STALE");
          }
        }
        if (cascade) {
          for (const id of checked) {
            const match = rows.filter((t2) => t2.id === id);
            if (match.length !== 1 || !eligible(id, match[0]) || match[0].kind !== "task" || match[0].section !== index.get(id).section || match[0].attention && !match[0].unread)
              throw reject(isPinnedEntry(match[0]) ? "PINNED" : "STALE");
          }
          if (rows.some((t2) => !checked.has(t2.id) && !verifiedWorkers.has(t2.id) && parentIds(t2).some((x) => checked.has(x)))) throw reject("ACTIVE_CHILDREN");
        }
        const matches = rows.filter((t2) => t2.id === target), t = matches[0];
        if (matches.length !== 1 || t.kind !== "task" || t.section !== "inbox" || excluded(t) || isPinnedEntry(t) || t.lastActivityAt !== index.get(target).taskStamp || ownerId(t) !== selected.ownerId || phase(t.phase) !== "done" || completionConflict(t) || protect(t) || t.attention && !t.unread) {
          throw reject(isPinnedEntry(t) ? "PINNED" : ownerBlocked(t) || t.attention && !t.unread ? "PENDING_APPROVAL" : "STALE");
        }
      }
      const scopeIds = /* @__PURE__ */ new Set([target, ...checked, ...verifiedWorkers, ...verifiedBridges, ...connectedBridges]);
      if (lastId) scopeIds.add(lastId);
      for (const pid of verifiedParent.values()) if (pid) scopeIds.add(pid);
      for (const r of merge?.rows || []) if (r?.source) scopeIds.add(r.source);
      for (const id of [...scopeIds]) {
        const row = index.get(id);
        if (row?.parentSessionId) scopeIds.add(row.parentSessionId);
        if (row?.inferredLead) scopeIds.add(row.inferredLead);
      }
      const scope = {
        ids: [...scopeIds],
        rows: [.../* @__PURE__ */ new Set([target, ...checked, ...verifiedWorkers, ...verifiedBridges])].map((id) => index.get(id)).filter(Boolean)
      };
      await verifyEpoch(epoch, scope, { allowCurrentId: single ? target : "" });
      const ids = cascade ? [...checked] : [target];
      const targetRow = index.get(target);
      return {
        target,
        choices,
        stamp: rowStampMs(targetRow),
        rawStamp: [targetRow.taskStamp, targetRow.sessionStamp],
        ids,
        scope,
        proof: [
          ...ids.map((id) => [id, verifiedParent.get(id), index.get(id).taskStamp, index.get(id).sessionStamp]),
          ...[...verifiedWorkers].sort().map((id) => ["worker", id, verifiedParent.get(id), index.get(id).sessionStamp]),
          ...[...verifiedBridges].sort().map((id) => ["bridge", id, verifiedParent.get(id), index.get(id).sessionStamp])
        ]
      };
    }
    async function dismissOrphan(node) {
      const target = node.sessionId, epoch = captureEpoch();
      const blocked = { code: "UNVERIFIED" };
      const args = { session_id: target };
      let orphanParent = "";
      const orphanScopeIds = () => orphanParent ? [target, orphanParent] : [target];
      const current = () => foreground() !== target && (!orphanParent || foreground() !== orphanParent) && !hasScopeChanged(epoch, orphanScopeIds(), "");
      if (!current() || node.groupedApproval || node.pendingInteractions?.length || node.isCoordinating || cached.view.links.some((pair) => pair.includes(node.id))) return blocked;
      const [sessions, tasks, children, history] = await Promise.all([
        list("list_sessions", "sessions", sessionQuery),
        list("list_tasks", "tasks", { view: "all", limit: 100 }),
        list("list_tasks", "tasks", { view: "all", origin_session_id: target, limit: 100 }),
        list("get_chat_history", "messages", {
          session_ids: [target],
          roles: ["user"],
          order: "asc",
          limit: 100,
          include_rewound: false,
          include_full_history: false
        }),
        refresh(true)
      ]);
      const matches = sessions.filter((x) => x.id === target);
      const t = matches[0], task = tasks.find((x) => x.id === target);
      const validListing = (rows) => {
        const found = rows.filter((x) => x.id === target);
        if (!found.length) return node.kind === "worker" && workerSession(t) && !task;
        const row = found[0];
        return found.length === 1 && !scheduled(row) && !excluded(row) && available(row) && !excluded(t) && row.section === node.section && ownerId(row) === node.ownerId && !orphanProtected(row) && !partnerName(row) && safeOrphanIdentity({ ...t, ...row }) && Math.max(stampMs(t.lastActivityAt), stampMs(row.lastActivityAt)) === node.lastActivityAt;
      };
      if (matches.length !== 1 || scheduled(t) || !validListing(tasks) || excluded(t) || !safeOrphanIdentity(t) || orphanProtected(t) || pending(t).length || task && (!safeOrphanIdentity({ ...t, ...task }) || orphanProtected(task) || pending(task).length || partnerName(task)) || Math.max(stampMs(t.lastActivityAt), stampMs(task?.lastActivityAt)) !== node.lastActivityAt || children.some(available) || tasks.filter((x) => x.id === target).length > 1) return blocked;
      const parents = (x) => [
        x?.parentSessionId,
        x?.parent_session_id,
        x?.orcaLeadSessionId,
        x?.originSessionId,
        x?.origin_session_id,
        x?.leadSessionId
      ].filter(Boolean);
      const ids = /* @__PURE__ */ new Set([...parents(t), ...parents(task)]);
      if (!ids.size && !dispatchSource(history[0])) return blocked;
      for (const msg of history) {
        if (msg?.role !== "user" || msg.sessionId && msg.sessionId !== target) return blocked;
        const origin = msg.agentMeta?.origin;
        const sender = dispatchSource(msg);
        if (sender) ids.add(sender);
        else if (origin?.senderSessionId || origin?.leadSessionId) return blocked;
        if (origin?.leadSessionId) ids.add(origin.leadSessionId);
      }
      const [parent] = ids;
      if (ids.size !== 1 || !local(parent) || [target, foreground()].includes(parent)) return blocked;
      orphanParent = parent;
      if (!current()) return blocked;
      const all = [...sessions, ...tasks];
      if (all.some((x) => available(x) && (x.id === parent || parents(x).includes(target)))) return blocked;
      const unlinked = sessions.filter((x) => x.id !== target && available(x) && workerSession(x) && !parents(x).length);
      const linked = await limited(unlinked, async (x) => {
        const h = await must("get_chat_history", {
          session_ids: [x.id],
          roles: ["user"],
          order: "asc",
          limit: 1,
          include_rewound: false,
          include_full_history: false
        });
        const owner = dispatchSource(h.messages?.[0]);
        return !Array.isArray(h.messages) || !local(owner) || owner === target || owner === x.id;
      });
      if (linked.some(Boolean)) return blocked;
      const parentResult = await read("get_task_digest", { session_id: parent });
      const d = parentResult?.data;
      const gone = parentResult?.ok === false && parentResult.errorCode === "NOT_FOUND";
      const archived = parentResult?.ok && d?.ok !== false && d?.session_id === parent && !incomplete(d) && !d.device && !d.active && !d.running && !d.waiting && !d.tool_in_flight && !d.currentTurnActive && !d.queue_block && !d.queue_paused && d.queued_count === 0 && d.pending_question === null && !d.pendingApproval && !d.pendingInteractions?.length && !!phase(d.phase) && !["running", "waiting", "queued"].includes(phase(d.phase)) && d.archived !== false && (!d.status || d.status === "archived") && (d.archived === true || d.status === "archived" || d.archived == null && !d.status && sessions.some((x) => x.id === parent && x.status === "archived"));
      if (!gone && !archived) return blocked;
      const [digest, q] = await Promise.all([must("get_task_digest", args), must("list_session_queue", args)]);
      if (!safeOrphanRuntime(target, digest, q) || parents(digest).some((x) => x !== parent) || !current() || orphanProtected(t) || pending(t).length) return blocked;
      const [latestTasks, latest, dispatched] = await Promise.all([
        list("list_tasks", "tasks", { view: "all", limit: 100 }),
        list("list_sessions", "sessions", sessionQuery),
        list("list_tasks", "tasks", { view: "all", origin_session_id: target, limit: 100 })
      ]);
      const known = new Map(unlinked.map((x) => [x.id, JSON.stringify(x)]));
      const final = latest.filter((x) => x.id === target);
      if (!validListing(latestTasks) || final.length !== 1 || JSON.stringify(final[0]) !== JSON.stringify(t) || dispatched.some(available) || !current() || orphanProtected(t) || latest.some((x) => available(x) && (x.id === parent || parents(x).includes(target) || x.id !== target && workerSession(x) && !parents(x).length && known.get(x.id) !== JSON.stringify(x)))) return blocked;
      if (hasCompanionChanged(epoch)) {
        await refresh(true);
        if (!current() || orphanProtected(t) || pending(t).length || task && (orphanProtected(task) || pending(task).length) || companionsUnverified()) return blocked;
        markCompanionsVerified(epoch);
      }
      try {
        const receipt = completionReceipt(await write("complete_sessions", { session_ids: [target] }), target);
        return receipt.mode ? receipt : { code: "HOST_REFUSED" };
      } catch {
        return { code: "NO_RECEIPT" };
      }
    }
    async function handle(args = {}) {
      const { action, target, id } = args;
      const reply = (payload) => ({ ok: true, payload });
      const fail = (reason) => reply(reason ? { code: "UNVERIFIED", reason } : { code: "UNVERIFIED" });
      if (action === "activity") return reply(activity && cached && Array.isArray(args.ids) ? activity.updates(cached.view.nodes, args.ids) : []);
      if (action === "read") {
        if (busy) return cached ? reply(cached.view) : fail();
        if (!args.force && cached && now() - cached.at < 5e3) return reply(cached.view);
        const started = now();
        if (!updating) updating = collect(false, true).then(async ({ view, index }) => {
          const prior = cached?.view.nodes.find((n) => n.id === id);
          const finished = index.get(prior?.sessionId);
          if (prior && prior.kind !== "worker" && !prior.ownerId && (!prior.ticketOrigin || view.nodes.some((n) => n.sessionId === finished?.parentSessionId)) && prior.section === void 0 && prior.kind !== "partner" && finished && !excluded(finished) && phase(finished.phase) === "done" && !finished.errored && !view.nodes.some((n) => n.id === id)) {
            view.nodes.push({
              ...prior,
              phase: "done",
              isCoordinating: false,
              pendingInteractions: [],
              lastActivityAt: rowStampMs(finished)
            });
            const node = view.nodes.at(-1);
            const base = baseline(node, finished);
            node.humanSummary = base;
            node.cardSummary = activity?.seed(node, base) ?? base;
            view.groups.push([[prior.id]]);
          }
          await limited(view.nodes.filter((n) => n.sessionId), async (node) => {
            Object.assign(node, await overviewRounds(node, index.get(node.sessionId), args.force));
          });
          if (!view.partial) await reconcile?.(view.nodes, started);
          cached = { at: now(), view };
          return view;
        }).finally(() => {
          updating = null;
        });
        try {
          return reply(await updating);
        } catch {
          cached = null;
          return fail();
        }
      }
      if (!local(target) || busy) return fail();
      busy = true;
      try {
        if (updating) await updating;
        if (action === "dismiss") {
          const node = cached?.view.nodes.find((n) => n.sessionId === target);
          if (!node || cached.view.partial || !node.lastActivityAt || String(node.lastActivityAt) !== id) return fail("STALE");
          if (["error", "stopped", "interrupted"].includes(node.phase) && ["ticket", "session", "worker"].includes(node.kind)) {
            const result2 = await dismissOrphan(node);
            if (result2.mode) {
              cached.at = -Infinity;
              cached.view.nodes = cached.view.nodes.filter((n) => n !== node);
            }
            return reply(result2);
          }
          if (node.kind === "partner") return fail("PROTECTED");
          if (node.phase !== "done") {
            let hasWaitingChild = false;
            if (node.isCoordinating && cached?.view?.links?.length) {
              const seen = /* @__PURE__ */ new Set([node.id]);
              for (const cur of seen) {
                for (const [from, to] of cached.view.links) if (from === cur && !seen.has(to)) seen.add(to);
              }
              seen.delete(node.id);
              for (const child of cached.view.nodes) {
                if (seen.has(child.id) && (child.phase === "waiting" || child.pendingInteractions?.length || child.groupedApproval)) {
                  hasWaitingChild = true;
                  break;
                }
              }
            }
            const reason = node.phase === "waiting" || node.pendingInteractions?.length || node.groupedApproval || hasWaitingChild ? "PENDING_APPROVAL" : node.isCoordinating ? "ACTIVE_CHILDREN" : "RUNNING";
            return fail(reason);
          }
          if (!["ticket", "session"].includes(node.kind)) return fail("PROTECTED");
          if (node.section !== void 0 && !node.inbox) return fail("PROTECTED");
          const epoch = captureEpoch(), started = now();
          const plan = await safePlan(target, target, true);
          await verifyEpoch(epoch, plan.scope, { allowCurrentId: target });
          if (plan.choices.length !== 1 || (node.inbox ? inboxProtected : (t) => protectedRoot(t, { allowCurrent: true }))(plan.choices[0]) || stampMs(plan.stamp) !== node.lastActivityAt) return fail("STALE");
          const ids = plan.ids;
          if (ids.length > 1) {
            const fresh2 = await safePlan(target, target, true);
            await verifyEpoch(epoch, fresh2.scope, { allowCurrentId: target });
            if (planSnapshot(fresh2) !== planSnapshot(plan) || ids.length > MAX_COMPLETIONS || ids.at(-1) !== target || ids.slice(0, -1).some((cid) => cid === foreground() || protectedRoot({ id: cid })) || protectedRoot({ id: target }, { allowCurrent: true })) return fail("STALE");
          }
          if (now() - started > 25e3) return fail("STALE");
          cached = null;
          try {
            const raw2 = await write("complete_sessions", { session_ids: ids });
            return reply(ids.length > 1 ? batchReceipt(raw2, ids) : completionReceipt(raw2, target));
          } catch {
            return reply({ code: "NO_RECEIPT", total: ids.length });
          }
        }
        if (action === "preview" || action === "complete") {
          const old2 = approvals.get(target);
          approvals.delete(target);
          const plan = await safePlan(target);
          if (action === "preview") {
            approvals.set(target, { plan, at: now() });
            return reply({ choices: plan.choices });
          }
          if (!old2 || now() - old2.at > 6e4 || !plan.choices.length || planSnapshot(plan) !== planSnapshot(old2.plan) || JSON.stringify(args.choices) !== JSON.stringify(plan.choices) || plan.choices.some((x) => x.id === foreground())) return fail();
          const done = [];
          for (const item of plan.choices) {
            try {
              const epoch = captureEpoch();
              const latest = await safePlan(target, item.id);
              await verifyEpoch(epoch, latest.scope, { allowCurrentId: "" });
              if (!latest.choices.some((x) => JSON.stringify(x) === JSON.stringify(item)) || latest.stamp !== plan.stamp || JSON.stringify(latest.rawStamp) !== JSON.stringify(plan.rawStamp) || protectedRoot(item) || foreground() === item.id || now() - old2.at > 6e4) break;
              const raw2 = await write("complete_sessions", { session_ids: [item.id] });
              if (!completionReceipt(raw2, item.id).mode) break;
              done.push(item.id);
            } catch {
              break;
            }
          }
          if (done.length === plan.choices.length) recent.delete(target);
          return reply({ done });
        }
        if (action !== "cancel" || !local(args.source) || !id) return fail();
        const old = cached?.view.merges.find((m) => m.target === target)?.rows.find((x) => x.id === id);
        if (!old || old.source !== args.source || old.rank !== args.rank) return fail();
        const { view, index } = await collect();
        if (view.partial || !index.get(target)?.verified) return fail();
        const row = view.merges.find((m) => m.target === target)?.rows.find((x) => x.id === id);
        if (!row || row.source !== old.source || row.rank !== old.rank || !row.canCancel) return fail();
        const fresh = await must("list_session_queue", { session_id: target });
        const control = queueRows(fresh, index)?.find((x) => x.id === id);
        if (fresh.session_id !== target || !control || control.source !== old.source || control.rank !== old.rank || !control.canCancel) return fail();
        const raw = await write("cancel_session_queued_message", { session_id: target, queued_message_id: id });
        const result = raw?.structuredContent || JSON.parse(raw?.content?.[0]?.text || "{}");
        return !raw?.isError && result.ok !== false && result.cancelled === true ? reply({ changed: true }) : fail();
      } catch (err) {
        return err?.code ? reply({ code: err.code, ...err.reason ? { reason: err.reason } : {} }) : fail();
      } finally {
        busy = false;
        if (action !== "dismiss") cached = null;
      }
    }
    return handle;
  }

  // src/flow/flowEngine.js
  var ORCA_ACTIONS = /* @__PURE__ */ new Set([
    "start_team",
    "end_team",
    "create_worker",
    "create_workers",
    "send_to_worker",
    "interrupt_worker",
    "stop_worker",
    "cancel_worker",
    "kill_worker",
    "list_workers",
    "read_worker",
    "worker_status",
    "update_worker",
    "set_worker_runtime",
    "get_workspace_info",
    "archive_worker",
    "delete_worker",
    "remove_worker",
    "get_worker_queue_status",
    "update_queued_message",
    "cancel_queued_message",
    "merge_queued_messages"
  ]);
  var SUBAGENT_ACTIONS = /* @__PURE__ */ new Set([
    "invoke_subagent",
    "send_message",
    "spawn_agent",
    "Agent",
    "Task"
  ]);
  var FLOW_PRESETS_KV_KEY = "studioFlowTeamPresets";
  var FLOW_ROLES_KV_KEY = "studioFlowPersonalRoles";
  var DIGEST_TTL_MS = 6e3;
  var SESSION_INDEX_TTL_MS = 12e3;
  var WORKER_ACT_ACTIVE_TTL_MS = 5e3;
  var WORKER_ACT_IDLE_TTL_MS = 3e4;
  var LIVE_POLL_BYPASS_MS = 12e3;
  var REMOTE_LIVE_POLL_BYPASS_MS = 6e3;
  var FEED_IDLE_CACHE_TTL_MS = 6e3;
  var RECENT_ARCHIVE_GRACE_MS = 3 * 60 * 1e3;
  var CROSS_SESSION_GRACE_MS = 15 * 60 * 1e3;
  var INBOX_IDLE_WRAP_MS = 24 * 3600 * 1e3;
  var MAX_STANDALONE_HISTORY_MESSAGES = 2e3;
  var MAX_STANDALONE_HISTORY_PAGES = Math.ceil(MAX_STANDALONE_HISTORY_MESSAGES / 120);
  var MAX_ACTIVE_ENRICH_CONCURRENCY = 6;
  var INDEX_BACKOFF_STEPS_MS = [2e3, 4e3, 8e3, 15e3];
  var SESSION_INDEX_PAGE_LIMIT = 200;
  var MAX_SESSION_INDEX_PAGES = 50;
  var MAX_REMOTE_SWITCHER_PAGES = 10;
  var MAX_BACKFILL_CHILDREN = 24;
  var MAX_TURN_COUNT_PAGES = 12;
  var MAX_TREE_NODES = 2e3;
  var DEFAULT_FLOW_PRESETS = [
    {
      id: "agile-trio",
      name: "\u7814\u53D1\u534F\u540C\u4E09\u4EBA\u7EC4",
      description: "\u5F00\u53D1\u5B9E\u73B0 \u2192 \u72EC\u7ACB\u6D4B\u8BD5 \u2192 \u4EE3\u7801\u5BA1\u67E5\u8F7B\u91CF\u95ED\u73AF\uFF0C\u9002\u5408\u529F\u80FD\u5F00\u53D1\u4E0E\u5FEB\u901F\u8FED\u4EE3\u3002",
      builtin: true,
      roles: [
        { id: "developer", role: "\u5F00\u53D1", label: "developer", prompt: "\u627F\u63A5\u5177\u4F53\u529F\u80FD\u5F00\u53D1\u4E0E\u81EA\u6D4B\u4FEE\u590D\uFF0C\u5B8C\u6210\u540E\u6309\u6539\u52A8\u6E05\u5355\u548C\u9A8C\u8BC1\u7ED3\u679C\u5411\u4E3B\u63A7\u6C47\u62A5\u3002" },
        { id: "tester", role: "\u6D4B\u8BD5", label: "tester", prompt: "\u72EC\u7ACB\u9A8C\u8BC1\u529F\u80FD\u95ED\u73AF\u4E0E\u8FB9\u754C\u5F02\u5E38\uFF0C\u7F16\u5199\u5E76\u8FD0\u884C\u81EA\u52A8\u5316\u6D4B\u8BD5\uFF0C\u53D1\u73B0\u95EE\u9898\u7ED9\u51FA\u6E05\u6670\u590D\u73B0\u4E0E\u6253\u56DE\u5EFA\u8BAE\u3002" },
        { id: "reviewer", role: "\u5BA1\u67E5", label: "reviewer", prompt: "\u53EA\u8BFB\u6838\u67E5\u4EE3\u7801\u8D28\u91CF\u3001\u5B89\u5168\u8FB9\u754C\u4E0E\u9700\u6C42\u4E00\u81F4\u6027\uFF0C\u7ED9\u51FA\u660E\u786E\u901A\u8FC7\u6216\u9700\u4FEE\u6539\u7ED3\u8BBA\u3002" }
      ]
    },
    {
      id: "content-studio",
      name: "\u5185\u5BB9\u4E0E\u5F71\u89C6\u5236\u4F5C\u7EC4",
      description: "\u7B56\u5212/\u5206\u955C \u2192 \u6587\u6848\u64B0\u5199 \u2192 \u5BA1\u6821\u6838\u67E5\u5E76\u884C\u63A8\u8FDB\uFF0C\u9002\u5408\u4E13\u9898\u7A3F\u4EF6\u4E0E\u77ED\u7247\u5236\u7247\u3002",
      builtin: true,
      roles: [
        { id: "planner", role: "\u7B56\u5212\u5206\u955C", label: "planner", prompt: "\u68B3\u7406\u7ED3\u6784\u65B9\u6848\u4E0E\u753B\u9762\u5B9A\u8C03\uFF0C\u7ED9\u51FA\u6E05\u6670\u5907\u9009\u65B9\u5411\u4F9B\u62CD\u677F\u3002" },
        { id: "writer", role: "\u6587\u6848\u64B0\u5199", label: "writer", prompt: "\u6309\u786E\u8BA4\u65B9\u5411\u64B0\u5199\u6B63\u6587\u3001\u6807\u9898\u4E0E\u914D\u5957\u8BF4\u660E\uFF0C\u4FDD\u6301\u81EA\u7136\u4EBA\u8BDD\u98CE\u683C\u3002" },
        { id: "checker", role: "\u903B\u8F91\u6838\u67E5", label: "checker", prompt: "\u53EA\u8BFB\u590D\u6838\u4E8B\u5B9E\u3001\u65F6\u95F4\u7EBF\u4E0E\u7EC6\u8282\u4E00\u81F4\u6027\uFF0C\u6807\u51FA\u9700\u4FEE\u6B63\u9879\u6216\u7B7E\u53D1\u901A\u8FC7\u3002" }
      ]
    },
    {
      id: "doc-review-duo",
      name: "\u516C\u6587\u4E0E\u6750\u6599\u590D\u6838\u7EC4",
      description: "\u4E3B\u7B14\u64B0\u5199 \u2192 \u683C\u5F0F\u4E0E\u6570\u636E\u6821\u5BA1\u53CC\u4EBA\u534F\u4F5C\uFF0C\u4EA7\u51FA\u76F4\u63A5\u8FDB\u300C\u6587\u6863\u300D\u9875\u7B7E\u5BA1\u6539\u3002",
      builtin: true,
      roles: [
        { id: "drafter", role: "\u6750\u6599\u4E3B\u7B14", label: "drafter", prompt: "\u6309\u8981\u6C42\u8D77\u8349\u6216\u4FEE\u8BA2\u6B63\u5F0F\u6587\u6863\uFF0C\u4FDD\u7559\u6E05\u6670\u7ED3\u6784\u4E0E\u51C6\u786E\u6570\u636E\u3002" },
        { id: "proofreader", role: "\u683C\u5F0F\u6821\u5BA1", label: "proofreader", prompt: "\u9010\u9879\u6838\u5BF9\u683C\u5F0F\u89C4\u8303\u3001\u53E3\u5F84\u4E00\u81F4\u4E0E\u7B97\u672F\u52A0\u603B\uFF0C\u6807\u51FA\u4FEE\u6B63\u9879\u6216\u786E\u8BA4\u53EF\u5B9A\u7A3F\u3002" }
      ]
    }
  ];
  function safeJsonParse(str2) {
    if (typeof str2 !== "string") return null;
    try {
      return JSON.parse(str2);
    } catch {
      return null;
    }
  }
  function parseScopedSessionId(input) {
    if (typeof input !== "string") return { scopedId: "", deviceId: null, rawSessionId: "", isRemote: false };
    const trimmed = input.trim();
    if (!trimmed) return { scopedId: "", deviceId: null, rawSessionId: "", isRemote: false };
    const idx = trimmed.indexOf("::");
    if (idx > 0 && idx < trimmed.length - 2) {
      const deviceId = trimmed.slice(0, idx).trim();
      const rawSessionId = trimmed.slice(idx + 2).trim();
      return { scopedId: `${deviceId}::${rawSessionId}`, deviceId, rawSessionId, isRemote: true };
    }
    return { scopedId: trimmed, deviceId: null, rawSessionId: trimmed, isRemote: false };
  }
  function scopeSessionId(deviceId, rawSessionId) {
    const raw = parseScopedSessionId(rawSessionId).rawSessionId;
    if (!raw) return "";
    return deviceId ? `${deviceId}::${raw}` : raw;
  }
  var SESSION_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/;
  function buildSessionUrl(sessionId, deviceId, ...candidates) {
    const parsed = parseScopedSessionId(sessionId);
    const raw = parsed.rawSessionId;
    const dev = parsed.deviceId || deviceId || "";
    if (!SESSION_SEGMENT.test(raw) || dev && !SESSION_SEGMENT.test(dev)) return "";
    const target = dev && dev !== "local" ? dev : "";
    for (const url of candidates) {
      if (typeof url !== "string") continue;
      const match = /^cindy:\/\/session\/([A-Za-z0-9_-]{1,128})(?:\?((?:device|message)=[A-Za-z0-9_-]{1,128}(?:&(?:device|message)=[A-Za-z0-9_-]{1,128})?))?$/.exec(url);
      if (!match || match[1] !== raw) continue;
      const pairs = match[2]?.split("&").map((x) => x.split("=")) || [];
      const params = Object.fromEntries(pairs);
      if (Object.keys(params).length !== pairs.length || params.device === "local") continue;
      if ((params.device || "") === target) return url;
    }
    return "cindy://session/" + raw + (target ? "?device=" + target : "");
  }
  function isSessionIdLike(v) {
    if (typeof v !== "string") return false;
    const raw = parseScopedSessionId(v).rawSessionId;
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(raw) || /^[a-z0-9_-]{20,}$/i.test(raw);
  }
  function parseTimestampMs(val) {
    if (typeof val === "number" && Number.isFinite(val)) return val;
    if (typeof val === "string" && val.trim()) {
      const ms = Date.parse(val);
      if (Number.isFinite(ms)) return ms;
    }
    return 0;
  }
  function unpackHostCall(raw) {
    if (!raw) return { ok: false, data: null, error: "Empty host response" };
    if (raw.isError) {
      const text2 = raw.content?.find((b) => b?.type === "text")?.text || "Host call failed";
      return { ok: false, data: null, error: text2, errorCode: (raw.structuredContent || safeJsonParse(text2))?.errorCode };
    }
    if (raw.structuredContent && typeof raw.structuredContent === "object") {
      return { ok: true, data: raw.structuredContent };
    }
    const text = raw.content?.find((b) => b?.type === "text")?.text || "";
    if (!text) return { ok: true, data: {} };
    const parsed = safeJsonParse(text);
    return { ok: true, data: parsed && typeof parsed === "object" ? parsed : { rawText: text } };
  }
  function mapPhaseString(phase) {
    const p = String(phase || "").toLowerCase().trim();
    if (p === "running" || p === "working" || p === "streaming" || p === "active" || p === "provisioning") return "running";
    if (p === "queued" || p === "pending" || p === "enqueued") return "queued";
    if (p === "waiting-permission" || p === "waiting-answer" || p === "waiting" || p === "approval" || p === "needs-interaction" || p === "awaiting") return "waiting";
    if (p === "interrupted" || p === "cancelled" || p === "canceled" || p === "aborted") return "interrupted";
    if (p === "stopped" || p === "halted" || p === "terminated" || p === "paused") return "stopped";
    if (p === "error" || p === "failed" || p === "errored" || p === "usage-limit") return "error";
    if (p === "needs_fix" || p === "needs-fix" || p === "rework" || p === "changes_requested" || p === "changes-requested" || p === "rejected") return "needs_fix";
    if (p === "done" || p === "completed" || p === "finished" || p === "succeeded") return "done";
    if (p === "idle" || p === "ready") return "idle";
    return "";
  }
  function extractExplicitReviewStatusFromRecord(rec) {
    if (!rec || typeof rec !== "object") return "";
    const act = rec.activity && typeof rec.activity === "object" ? rec.activity : null;
    const candidates = [
      rec.reviewStatus,
      rec.review_status,
      act?.reviewStatus,
      act?.review_status,
      act?.phase,
      act?.status,
      rec.phase,
      rec.status
    ];
    for (const raw of candidates) {
      const s = String(raw || "").toLowerCase().trim();
      if (!s) continue;
      if (s === "rejected") return "rejected";
      if (s === "needs_fix" || s === "needs-fix" || s === "rework" || s === "changes_requested" || s === "changes-requested") return "needs_fix";
      if (s === "passed" || s === "approved") return "passed";
    }
    return "";
  }
  function extractExplicitPhaseFromRecord(rec) {
    if (!rec || typeof rec !== "object") return "";
    const act = rec.activity && typeof rec.activity === "object" ? rec.activity : null;
    const fromAct = mapPhaseString(act?.phase || act?.status || "");
    if (fromAct) return fromAct;
    const fromPhase = mapPhaseString(rec.phase || "");
    if (fromPhase) return fromPhase;
    const st = String(rec.status || "").toLowerCase().trim();
    if (st && st !== "active") {
      return mapPhaseString(st);
    }
    return "";
  }
  function normalizePhase(rawPhase, liveStateEntry) {
    if (liveStateEntry && liveStateEntry.state) {
      const norm = extractExplicitPhaseFromRecord(liveStateEntry.state);
      if (norm) return norm;
    }
    return mapPhaseString(rawPhase) || "idle";
  }
  function normalizeExplicitOutcome(raw) {
    const s = String(raw || "").toLowerCase().trim();
    if (s === "failed" || s === "error" || s === "errored") return "failed";
    if (s === "cancelled" || s === "canceled" || s === "aborted") return "cancelled";
    if (s === "interrupted") return "interrupted";
    if (s === "succeeded" || s === "done" || s === "completed" || s === "finished" || s === "ok" || s === "passed") return "succeeded";
    return null;
  }
  function stripQuotedSpansForVerdict(line2) {
    return String(line2 || "").replace(/「[^」]*」|『[^』]*』|《[^》]*》|“[^”]*”|‘[^’]*’|"[^"]*"|`[^`]*`/g, " ").replace(/（[^）]*）|\([^)]*\)/g, " ");
  }
  var ZERO_OR_NEGATED_VALUE_RE = /^(?:0+(?:\s*(?:条|项|个|处|例|篇|份|次|件|篇笔记|条笔记))?(?:\s|$|[，,。；;、）)])|(?:均)?无(?:\s|$|[，,。；;、）)项条个处例篇份笔])|(?:没有|暂无|不存在|未发现)(?:\s|$|[，,。；;、）)项条个处例篇份]|问题|异常|笔记)|状态正常|全部正常|均正常|已清零|为\s*0\b)/i;
  var LINE_NEGATION_RE = /(?:均无|无(?:未通过|不通过|需修复|待修复|待返修|异常|问题|笔记)|(?:未发现|没有|暂无|不存在)(?:需修复|待修复|待返修|未通过|不通过|问题|异常)?|(?:^|[\s，,；;（(])0+\s*(?:条|项|个|处|例|篇|份|次|件)|状态正常|全部正常|均正常)/i;
  function classifyReportReview(text, receiptStatus = "", explicitReview = "") {
    const rev = String(explicitReview || "").toLowerCase().trim();
    if (rev === "passed" || rev === "approved") return "passed";
    if (rev === "needs_fix" || rev === "needs-fix" || rev === "rework" || rev === "changes_requested" || rev === "changes-requested") return "needs_fix";
    if (rev === "rejected") return "rejected";
    const st = String(receiptStatus || "").toLowerCase().trim();
    if (st === "rejected") return "rejected";
    if (st === "needs_fix" || st === "needs-fix" || st === "rework" || st === "changes_requested" || st === "changes-requested") return "needs_fix";
    if (st === "passed" || st === "approved") return "passed";
    const head = String(text || "").slice(0, 500);
    const lines = head.split(/\r?\n/);
    let foundNeedsFix = false;
    let foundPassed = false;
    for (const rawLine of lines) {
      const line2 = String(rawLine || "").trim();
      if (!line2) continue;
      const conclMatch = line2.match(/^(?:[#>*\-•]+\s*)*(?:\*{1,2}|__)?(?:复审|最终|审查|复查|验收)?结论(?:\*{1,2}|__)?\s*[：:]\s*(?:\*{1,2}|__|`|[「『“"])?\s*(.+)$/);
      if (conclMatch) {
        const val = conclMatch[1].trim();
        if (/^(?:驳回|拒绝|否决|REJECTED\b)/i.test(val)) return "rejected";
        if (/^(?:需修复|待修复|待返修|不通过|未通过|打回|CHANGES_REQUESTED\b)/i.test(val)) return "needs_fix";
        if (/^(?:通过|验收通过|审查通过|批准|PASSED\b|APPROVED\b|LGTM\b)/i.test(val)) foundPassed = true;
        continue;
      }
      const bracketMatch = line2.match(/^(?:[#>*\-•]+\s*)*[【\[]\s*(?:(?:复审|最终|审查|复查|验收)\s*)?(驳回|拒绝|否决|REJECTED|需修复|待修复|待返修|不通过|未通过|打回返修|CHANGES_REQUESTED)\s*[】\]]/i);
      if (bracketMatch) {
        if (/^(?:驳回|拒绝|否决|REJECTED)$/i.test(bracketMatch[1])) return "rejected";
        foundNeedsFix = true;
        continue;
      }
      const cleaned = stripQuotedSpansForVerdict(line2).replace(/^(?:[#>*\-•]+\s*)+/, "").trim();
      if (!cleaned) continue;
      if (/^(?:\*{1,2}|__)?REJECTED(?:\*{1,2}|__)?(?:\s*[：:,\-—–!]|$)/i.test(cleaned)) {
        return "rejected";
      }
      if (/^(?:\*{1,2}|__)?CHANGES_REQUESTED(?:\*{1,2}|__)?(?:\s*[：:,\-—–!]|$)/i.test(cleaned)) {
        foundNeedsFix = true;
        continue;
      }
      const zhMatch = cleaned.match(/^(?:\*{1,2}|__)?(?:(?:复审|最终|审查|复查|验收)?(?:需修复|待修复|待返修|打回返修)|(?:复审|最终|审查|复查|验收)?(?:不通过|未通过))(?:\*{1,2}|__)?(?:\s*([：:])\s*(.*)|(?:\s*[，,。!！]|$))/);
      if (zhMatch) {
        if (zhMatch[1]) {
          const afterColon = (zhMatch[2] || "").trim();
          if (afterColon && ZERO_OR_NEGATED_VALUE_RE.test(afterColon)) continue;
          foundNeedsFix = true;
        } else if (!LINE_NEGATION_RE.test(cleaned)) {
          foundNeedsFix = true;
        }
      }
    }
    if (foundNeedsFix) return "needs_fix";
    if (foundPassed) return "passed";
    return null;
  }
  function extractNormalizedToolCall(content) {
    if (!content || typeof content !== "object") return null;
    const rawNames = [content.mcpToolName, content.toolName, content.name].filter((s) => typeof s === "string" && s.trim());
    if (rawNames.length === 0) return null;
    let input = content.input && typeof content.input === "object" ? content.input : {};
    let channel = null;
    let action = null;
    for (const raw of rawNames) {
      const trimmed = raw.trim();
      if (/(?:^|[:_/.])cindy_orca[:_/.]+(?:run_tool|call_tool)$/i.test(trimmed) || /^(?:run_tool|call_tool)$/.test(trimmed)) {
        const innerName = typeof input.name === "string" ? input.name.trim() : "";
        if (ORCA_ACTIONS.has(innerName)) {
          channel = "orca";
          action = innerName;
          input = input.args && typeof input.args === "object" ? input.args : input.arguments && typeof input.arguments === "object" ? input.arguments : {};
          break;
        }
      }
      const orcaMatch = trimmed.match(/(?:^|[:_/.])cindy_orca(?:[:_/.]+|__+)([a-z0-9_]+)$/i);
      if (orcaMatch && ORCA_ACTIONS.has(orcaMatch[1])) {
        channel = "orca";
        action = orcaMatch[1];
        break;
      }
      if (ORCA_ACTIONS.has(trimmed)) {
        channel = "orca";
        action = trimmed;
        break;
      }
      if (/(?:^|[:_/.])cindy_helper(?:[:_/.]+|__+)(?:call_tool|run_tool)$/i.test(trimmed) || trimmed === "call_tool" || trimmed === "run_tool") {
        const innerName = typeof input.name === "string" ? input.name.trim() : "";
        if (innerName === "send_to_session") {
          channel = "session";
          action = "send_to_session";
          const innerArgs = input.args && typeof input.args === "object" ? input.args : input.arguments && typeof input.arguments === "object" ? input.arguments : {};
          input = innerArgs;
          break;
        }
      }
      if (/(?:^|[:_/.]|__)send_to_session$/i.test(trimmed)) {
        channel = "session";
        action = "send_to_session";
        break;
      }
      if (/(?:^|[:_/.]|__)run_workflow$/i.test(trimmed)) {
        channel = "workflow";
        action = "run_workflow";
        break;
      }
      if (/(?:^|[:_/.]|__)swarm$/i.test(trimmed)) {
        if (String(input.action || "").toLowerCase() === "add") {
          channel = "swarm";
          action = "add";
          break;
        }
        return null;
      }
      const lastSeg = trimmed.split(/[:/]/).pop();
      if (SUBAGENT_ACTIONS.has(trimmed) || SUBAGENT_ACTIONS.has(lastSeg)) {
        channel = "subagent";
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
    if (typeof content === "object") {
      if (content.structuredContent) return content.structuredContent;
      if (content.output && typeof content.output === "object") return parseToolResultPayload(content.output);
      if (typeof content.output === "string") {
        const parsed = safeJsonParse(content.output);
        return parsed && typeof parsed === "object" ? parseToolResultPayload(parsed) : { text: content.output };
      }
      if (Array.isArray(content.content)) {
        const text = content.content.filter((b) => b && b.type === "text").map((b) => b.text).join("\n");
        return safeJsonParse(text) || { text };
      }
      return content;
    }
    if (typeof content === "string") return safeJsonParse(content) || { text: content };
    return null;
  }
  function isCompactedToolResult(resMsg, payload) {
    return resMsg?.content?.type === "tool_result_compacted" || payload?.type === "tool_result_compacted";
  }
  function extractWorkerRecordFields(rec) {
    if (!rec || typeof rec !== "object") return null;
    const rawSid = rec.session_id || rec.sessionId || rec.target_session_id || rec.worker_session_id || "";
    const sessionId = isSessionIdLike(rawSid) ? parseScopedSessionId(rawSid).rawSessionId : "";
    const workerId = typeof rec.worker_id === "string" ? rec.worker_id.trim() : typeof rec.workerId === "string" ? rec.workerId.trim() : "";
    const role = typeof rec.role === "string" ? rec.role.trim() : "";
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    const title = typeof rec.title === "string" ? rec.title.trim() : "";
    const status = typeof rec.status === "string" ? rec.status.trim().toLowerCase() : "";
    const model = typeof rec.model === "string" ? rec.model.trim() : typeof rec.current_route?.model === "string" ? rec.current_route.model.trim() : "";
    return { sessionId, workerId, role, label, title, status, model };
  }
  function flowStamp(text) {
    const body2 = String(text || "").replace(/^\[From Orca Worker[^\]\n]+\]\s*/i, "").trimStart();
    const match = /^\[flow ([^\s\[\]]{1,64})(?: (handoff|return) ([A-Za-z0-9_.:-]{1,64}))?\](?=\s|$)/u.exec(body2);
    if (!match) return null;
    return { feature: match[1], kind: match[2] || "", ref: match[3] || "" };
  }
  function structuredReceiptStatus(msg) {
    return msg?.agentMeta?.receipt_status || msg?.agentMeta?.origin?.receipt_status || msg?.content?.receipt_status;
  }
  function extractWorkerReportInfos(msg) {
    if (!msg || msg.role !== "user") return [];
    const origin = msg.agentMeta && typeof msg.agentMeta === "object" ? msg.agentMeta.origin : null;
    const contentObj = msg.content && typeof msg.content === "object" ? msg.content : null;
    let text = "";
    if (typeof msg.content === "string") text = msg.content;
    else if (contentObj) text = typeof contentObj.content === "string" ? contentObj.content : typeof contentObj.text === "string" ? contentObj.text : "";
    const wireContent = msg.agentMeta?.agentFacingWireContent?.content;
    const wireText = typeof wireContent === "string" ? wireContent : text;
    const batchMatch = wireText.match(/^\[Auto-bridged batch:\s*\d+\s*worker reports?\]\s*/i);
    if (batchMatch) {
      const body2 = wireText.slice(batchMatch[0].length);
      const segments = body2.split(/\r?\n\s*---+\s*\r?\n/).map((s) => s.trim()).filter(Boolean);
      const parsedBatch = [];
      for (const seg of segments) {
        const hm = seg.match(/^\[From Orca Worker\s+([^\(\]\n]+?)(?:\s*\(worker_id:\s*([^)\s]+)\))?\]/i);
        if (!hm) continue;
        const rawWid = hm[2]?.trim() || "";
        parsedBatch.push({
          senderSessionId: "",
          workerId: rawWid,
          senderLabel: hm[1]?.trim() || "",
          text: seg,
          failed: /^(?:\[From Orca Worker[^\]\n]+\]\s*)?(?:FAILED\b|ERROR\b|任务失败|执行失败)/i.test(seg.trimStart()),
          stamp: flowStamp(seg)
        });
      }
      if (parsedBatch.length > 0) return parsedBatch;
    }
    const headerMatch = wireText.match(/^\[From Orca Worker\s+([^\(\]\n]+?)(?:\s*\(worker_id:\s*([^)\s]+)\))?\]/i);
    const isFromOrcaLead = Boolean(
      /^\[From Orca Lead\]/i.test((wireText || text || "").trimStart()) || origin?.orcaRole === "lead" || origin?.role === "lead" || contentObj?.orcaSource === "lead"
    );
    const isOrcaOrigin = origin && origin.kind === "orca" && !isFromOrcaLead;
    const isOrcaContent = contentObj && contentObj.orcaSource === "worker";
    if (isOrcaOrigin || isOrcaContent || headerMatch) {
      const rawSenderSid = origin && typeof origin.senderSessionId === "string" && origin.senderSessionId || contentObj && typeof contentObj.senderSessionId === "string" && contentObj.senderSessionId || "";
      const workerId = headerMatch?.[2]?.trim() || origin?.workerId || contentObj?.workerId || "";
      const senderSessionId = parseScopedSessionId(rawSenderSid).rawSessionId;
      const senderLabel = origin && typeof origin.senderLabel === "string" && origin.senderLabel.trim() || (headerMatch?.[1] ? headerMatch[1].trim() : "");
      const explicitStatus = String(
        structuredReceiptStatus(msg) || origin?.outcome || contentObj?.outcome || msg.agentMeta?.outcome || origin?.status || ""
      ).toLowerCase();
      const explicitReview = String(
        origin?.reviewStatus || origin?.review_status || contentObj?.reviewStatus || contentObj?.review_status || msg.agentMeta?.reviewStatus || msg.agentMeta?.review_status || ""
      ).toLowerCase();
      const failed2 = Boolean(msg.isError || contentObj?.isError) || ["failed", "error"].includes(explicitStatus);
      const interrupted = ["interrupted", "cancelled", "canceled"].includes(explicitStatus);
      const blocked = explicitStatus === "blocked";
      return [{
        senderSessionId,
        workerId,
        senderLabel,
        text: text || wireText,
        failed: failed2,
        interrupted,
        blocked,
        hasReceipt: true,
        receiptStatus: explicitStatus || (failed2 ? "failed" : "done"),
        reviewStatus: explicitReview || "",
        reportKind: "worker",
        stamp: flowStamp(text) || flowStamp(wireText)
      }];
    }
    const receipt = msg.agentMeta && typeof msg.agentMeta.dispatchReceipt === "object" && msg.agentMeta.dispatchReceipt || origin && typeof origin.dispatchReceipt === "object" && origin.dispatchReceipt || null;
    const isSessionOrigin = Boolean(origin && (origin.kind === "session" || origin.kind === "ticket" || origin.kind === "partner"));
    const combinedText = text || wireText || "";
    const partnerMatch = partnerHeader(combinedText) || partnerHeader(wireText);
    const receiptTextMatch = receiptHeader(combinedText);
    const statusField = structuredReceiptStatus(msg);
    if (isSessionOrigin || receipt || partnerMatch || receiptTextMatch || statusField) {
      const rawSenderSid = origin && typeof origin.senderSessionId === "string" && origin.senderSessionId || origin && typeof origin.sessionId === "string" && origin.sessionId || receipt && typeof receipt.senderSessionId === "string" && receipt.senderSessionId || receipt && typeof receipt.sessionId === "string" && receipt.sessionId || contentObj && typeof contentObj.senderSessionId === "string" && contentObj.senderSessionId || "";
      const senderSessionId = parseScopedSessionId(rawSenderSid).rawSessionId;
      const senderLabel = origin && typeof origin.senderSessionTitle === "string" && origin.senderSessionTitle.trim() || origin && typeof origin.senderLabel === "string" && origin.senderLabel.trim() || origin && typeof origin.senderBotName === "string" && origin.senderBotName.trim() || origin && typeof origin.partnerName === "string" && origin.partnerName.trim() || receipt && typeof receipt.senderTitle === "string" && receipt.senderTitle.trim() || (partnerMatch?.[1] ? partnerMatch[1].trim() : "");
      const receiptStatus = String(
        receipt?.status || statusField || origin?.status || receiptTextMatch?.[1] || ""
      ).toLowerCase();
      const explicitReview = String(
        receipt?.reviewStatus || receipt?.review_status || origin?.reviewStatus || origin?.review_status || msg.agentMeta?.reviewStatus || msg.agentMeta?.review_status || ""
      ).toLowerCase();
      const failed2 = Boolean(msg.isError || contentObj?.isError) || receiptStatus === "failed" || receiptStatus === "error";
      const interrupted = ["interrupted", "cancelled", "canceled"].includes(receiptStatus);
      const blocked = receiptStatus === "blocked";
      const displayText = typeof msg.agentMeta?.displayText === "string" && msg.agentMeta.displayText.trim() ? msg.agentMeta.displayText.trim() : typeof contentObj?.displayText === "string" && contentObj.displayText.trim() ? contentObj.displayText.trim() : combinedText;
      return [{
        senderSessionId,
        workerId: senderSessionId || "",
        senderLabel,
        text: displayText,
        failed: failed2,
        interrupted,
        blocked,
        hasReceipt: Boolean(receipt || receiptTextMatch || statusField),
        hasPartnerTag: Boolean(partnerMatch),
        receiptStatus: receiptStatus || (failed2 ? "failed" : "done"),
        reviewStatus: explicitReview || "",
        reportKind: "session",
        stamp: flowStamp(displayText)
      }];
    }
    const isSubOrigin = Boolean(origin && (origin.kind === "subagent" || origin.kind === "agent"));
    const subHeaderMatch = combinedText.match(/^\[(?:From\s+)?Subagent\s+([^\(\]\n]+?)(?:\s*\((?:conversationId|id):\s*([^)\s]+)\))?\]/i);
    const subSenderRaw = origin && (origin.conversationId || origin.senderSessionId || origin.subagentId) || msg.agentMeta?.senderConversationId || contentObj?.conversationId || subHeaderMatch?.[2] || "";
    if (isSubOrigin || subHeaderMatch || msg.agentMeta?.senderConversationId) {
      const subId = String(subSenderRaw || "").trim();
      const senderSessionId = isSessionIdLike(subId) ? parseScopedSessionId(subId).rawSessionId : "";
      const senderLabel = (origin?.senderLabel || origin?.role || subHeaderMatch?.[1] || "\u5B50\u4EFB\u52A1").trim();
      const failed2 = Boolean(msg.isError || origin?.outcome === "failed" || origin?.outcome === "error");
      return [{
        senderSessionId,
        workerId: subId,
        senderLabel,
        text: combinedText,
        failed: failed2,
        blocked: false,
        receiptStatus: failed2 ? "failed" : "done",
        reportKind: "subagent",
        stamp: null
      }];
    }
    return [];
  }
  function extractResultText(payload) {
    if (!payload) return "";
    if (typeof payload === "string") return payload.trim();
    if (typeof payload !== "object") return "";
    const candidates = [
      payload.result,
      payload.output,
      payload.summary,
      payload.displayText,
      payload.text,
      payload.message,
      payload.error
    ];
    for (const c of candidates) {
      if (typeof c === "string" && c.trim()) return c.trim();
    }
    return "";
  }
  function reviewEnvelope(meta) {
    const value = meta?.autoReviewUserText;
    return value !== null && typeof value === "object" ? value : null;
  }
  function excludedTurn(msg) {
    if (msg?.role !== "user") return true;
    const meta = msg.agentMeta;
    const origin = meta?.origin;
    const review = reviewEnvelope(meta);
    const body2 = typeof msg.content === "string" ? msg.content : msg.content?.text || msg.content?.content || "";
    return Boolean(
      structuredReceiptStatus(msg) || meta?.dispatchReceipt || origin?.dispatchReceipt || origin?.reportOutcome || origin?.reportSummary || meta?.senderConversationId || meta?.scheduled || meta?.isScheduled || meta?.cron || meta?.timer || ["scheduler", "scheduled", "cron", "timer", "subagent", "agent", "system", "hook", "automation"].includes(origin?.kind) || review?.kind === "scheduled-continuation" || review?.interrupted || origin?.role === "worker" || origin?.orcaRole === "worker" || msg.content?.orcaSource === "worker" || receiptHeader(body2) || /^\s*\[(?:From Orca Worker|(?:From )?Subagent|Auto-bridged|Scheduled|Cron|Timer|UI_ACTION_TRIGGER|System)\b/i.test(body2)
    );
  }
  function isRealHumanUserMessage(msg) {
    if (excludedTurn(msg) || reviewEnvelope(msg.agentMeta) || extractWorkerReportInfos(msg).length) return false;
    const originKind = String(msg.agentMeta?.origin?.kind || "").toLowerCase();
    if (originKind && !["user", "human", "chat", "im", "feishu", "wechat", "discord", "desktop", "mobile"].includes(originKind)) return false;
    const body2 = typeof msg.content === "string" ? msg.content : msg.content?.text || msg.content?.content || "";
    return msg.content?.orcaSource !== "lead" && !/^\s*\[From Orca\b/i.test(body2);
  }
  function isNodeWrappedUp(node, { lastRealUserTurnAt = 0, nowMs = Date.now(), protectedIds = null } = {}) {
    if (!node || node.kind === "lead") return false;
    if (node.isCoordinating) return false;
    if (protectedIds && (protectedIds.has(node.id) || node.sessionId && protectedIds.has(node.sessionId) || node.rawSessionId && protectedIds.has(node.rawSessionId))) {
      return false;
    }
    const ts = Number(node.lastActivityAt || node.startedAt || 0);
    const isCollabPermanent = node.kind === "worker" || Boolean(node.isNestedOrcaLead) || String(node.orcaRole || "").toLowerCase() === "lead";
    const isIndependentSession = !isCollabPermanent && (node.kind === "ticket" || node.kind === "session" && (Boolean(node.sessionIndexMatched) || Boolean(node.archived)) && !node.isCanonicalCompanion);
    const isStaleCompletedInboxTicket = Boolean(
      isIndependentSession && !node.archived && !node.isCurrentSession && node.phase === "done" && Number(node.queuedCount || 0) === 0 && (!Array.isArray(node.pendingInteractions) || node.pendingInteractions.length === 0) && node.outcome !== "failed" && node.outcome !== "interrupted" && node.outcome !== "cancelled" && node.reviewStatus !== "needs_fix" && node.reviewStatus !== "rejected" && !["blocked", "needs_fix", "rejected", "error"].includes(node.lastReportStatus) && ts > 0 && nowMs - ts > INBOX_IDLE_WRAP_MS
    );
    const hasNewerActiveDispatch = !node.archived && !isStaleCompletedInboxTicket && Number(node.lastDispatchAt || 0) > Number(node.lastReportAt || 0) && Number(node.lastDispatchAt || 0) > Number(node.lastInterruptAt || 0) && !["stopped", "interrupted", "error"].includes(node.phase);
    if (hasNewerActiveDispatch) {
      return false;
    }
    if (!node.archived && (node.phase === "running" || node.phase === "queued" || Number(node.queuedCount || 0) > 0)) return false;
    if (!node.archived && Array.isArray(node.pendingInteractions) && node.pendingInteractions.length > 0) return false;
    if (!node.archived && node.phase === "waiting" || node.phase === "error" || !node.archived && node.phase === "needs_fix" || !node.archived && (node.phase === "interrupted" || node.phase === "stopped") || node.outcome === "failed" || !node.archived && node.reviewStatus === "needs_fix" || !node.archived && node.reviewStatus === "rejected" || !node.archived && node.lastReportStatus === "blocked" || !node.archived && node.lastReportStatus === "needs_fix" || !node.archived && node.lastReportStatus === "rejected") {
      return false;
    }
    if (node.isCurrentSession) return false;
    if (isCollabPermanent) {
      return Boolean(node.archived);
    }
    if (isIndependentSession) {
      if (!node.archived) {
        if (ts > 0 && nowMs - ts > INBOX_IDLE_WRAP_MS) {
          return true;
        }
        return false;
      }
      if (ts > 0 && ts >= lastRealUserTurnAt && nowMs - ts <= RECENT_ARCHIVE_GRACE_MS) {
        return false;
      }
      return true;
    }
    if (Number(node.reportCount || 0) === 0 && node.phase !== "done") {
      return false;
    }
    if (ts > 0 && (lastRealUserTurnAt > 0 && ts >= lastRealUserTurnAt || nowMs - ts <= CROSS_SESSION_GRACE_MS)) {
      return false;
    }
    return true;
  }
  function isOrcaMember(meta) {
    return meta?.orcaRole === "worker" || (meta?.taskKind || meta?.task_kind) === "orca_worker";
  }
  function isCompanionRoot(meta) {
    if (!meta || isOrcaMember(meta) || meta.companion?.role === "clone") return false;
    return meta.companion?.role === "canonical" || meta.source === "bot" && typeof meta.companion === "string" && !!meta.companion && !meta.parentSessionId && !meta.parent_session_id || (meta.task_kind || meta.taskKind) === "companion" && !meta.parentSessionId && !meta.parent_session_id;
  }
  function partnerHeader(text) {
    return String(text || "").match(/^\s*〔来自伙伴「([^」\n]+)」〕/);
  }
  function receiptHeader(text) {
    return String(text || "").match(/^\s*(?:〔来自伙伴「[^」\n]+」〕\s*)?receipt_status\s*[:=]\s*["']?(done|failed|blocked|error|needs_fix|rejected|cancelled|interrupted|passed)\b/i);
  }
  function companionKey(name) {
    return String(name || "").normalize("NFKC").replace(/[\s\uFE0F]/g, "").toLowerCase();
  }
  function findCanonical(index, scope, botId, name) {
    if (!index || !botId && !name) return null;
    const matches = /* @__PURE__ */ new Map();
    for (const s of index.values()) {
      if (!isCompanionRoot(s) || s.status === "deleted" || !s.id) continue;
      const parsed = parseScopedSessionId(s.id);
      if ((parsed.deviceId || s.deviceId || null) !== scope.deviceId) continue;
      const ids = [s.companion?.id, s.botId, s.companionId, typeof s.companion === "string" && s.companion].filter(Boolean);
      const names = [s.companion?.name, s.companionName, s.title, s.rawTitle];
      if (botId && ids.length ? ids.includes(botId) : name && names.some((n) => companionKey(n) === companionKey(name))) {
        matches.set(s.id, s);
      }
    }
    return matches.size === 1 ? matches.values().next().value : null;
  }
  function partnerOfMessage(msg, index, scope) {
    const origin = msg?.agentMeta?.origin;
    const text = typeof msg?.content === "string" ? msg.content : msg?.content?.text || msg?.content?.content;
    const name = origin?.senderBotName || origin?.partnerName || origin?.senderSessionTitle || partnerHeader(text)?.[1] || partnerHeader(msg?.agentMeta?.agentFacingWireContent?.content)?.[1];
    const botId = origin?.senderBotId || origin?.botId || origin?.companionId;
    return findCanonical(index, scope, botId, name);
  }
  function isRootSession(meta) {
    if (!meta) return false;
    if (isCompanionRoot(meta)) return true;
    const hasExplicitParent = Boolean(meta.parentSessionId || meta.parent_session_id || meta.leadSessionId || meta.lead_session_id);
    if (hasExplicitParent) return false;
    return meta.source === "bot" && meta.companion?.role !== "clone" && !hasExplicitParent;
  }
  function sessionTarget(input, payload, index, scope) {
    const sid = payload?.target_session_id || payload?.session_id || payload?.sessionId || input.target_session_id || input.session_id || input.sessionId;
    if (sid) return parseScopedSessionId(sid).rawSessionId;
    const partner = findCanonical(index, scope, input.partner_id || input.bot_id || input.companion_id, input.partner_name);
    return partner?.rawId || parseScopedSessionId(partner?.id).rawSessionId;
  }
  function priorDispatches(messages, index, scope) {
    const outgoing = /* @__PURE__ */ new Set();
    const receipts = new Map(messages.filter((m) => m?.role === "tool_result" && m.toolUseId).map((m) => [m.toolUseId, m]));
    for (const m of messages) {
      if (m?.role === "user") break;
      if (m?.role !== "tool_use") continue;
      const tool = extractNormalizedToolCall(m.content);
      if (!tool) continue;
      const result = receipts.get(m.toolUseId);
      const payload = parseToolResultPayload(result?.content);
      if (result?.isError || payload?.ok === false) continue;
      if (tool.channel === "session" && !tool.input.receipt_status) {
        outgoing.add(sessionTarget(tool.input, payload, index, scope));
      } else if (tool.channel === "orca" && ["create_workers", "create_worker", "send_to_worker"].includes(tool.action)) {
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
    const parent = (id, label2) => {
      const parsed = parseScopedSessionId(id);
      if (!SESSION_SEGMENT.test(parsed.rawSessionId)) return null;
      const parentScopedId = scopeSessionId(parsed.deviceId || scope.deviceId, parsed.rawSessionId);
      if (parentScopedId === scope.scopedId) return null;
      const idxEntry = index?.get(parentScopedId);
      const liveCompTitle = idxEntry && isCompanionRoot(idxEntry) ? idxEntry.companionName || idxEntry.title || "" : "";
      const title = liveCompTitle || label2 || idxEntry?.title || "";
      return {
        parentRawSid: parsed.rawSessionId,
        parentScopedId,
        title: clipChars(sanitizeHumanText(title, 36) || String(title), 32)
      };
    };
    for (const src of [self, digest]) {
      const hit = parent(src?.parentSessionId || src?.parent_session_id || src?.leadSessionId || src?.lead_session_id || src?.originSessionId, src?.parentTitle || src?.parent_title || src?.leadTitle);
      if (hit) return hit;
    }
    if (isRootSession(self) || isRootSession(digest)) return null;
    const first2 = messages.find((m) => m?.role === "user");
    const meta = first2?.agentMeta;
    const origin = meta?.origin;
    const content = first2?.content;
    const body2 = typeof content === "string" ? content : content?.content || content?.text || "";
    const auto = reviewEnvelope(meta)?.request;
    const prior = priorDispatches(messages, index, scope);
    const creator = findCanonical(index, scope, digest?.creator_bot_id || self?.creatorBotId);
    const creatorHit = creator && parent(creator.id, creator.title);
    const inferred = (value) => value && !prior.has(value.parentRawSid) ? value : null;
    if (!first2 || historyHasMore || structuredReceiptStatus(first2) || meta?.dispatchReceipt || origin?.dispatchReceipt || receiptHeader(body2) || /^\s*\[(?:From Orca Worker|Auto-bridged)\b/i.test(body2) || content?.orcaSource === "worker" || origin?.reportOutcome || origin?.reportSummary || origin?.kind === "groupThread" || origin?.kind === "groupRequest") return inferred(creatorHit);
    const label = origin?.senderSessionTitle || origin?.senderBotName || origin?.partnerName || origin?.senderLabel || auto?.sessionTitle || auto?.title || partnerHeader(body2)?.[1];
    const fromSession = ["session", "partner", "ticket", "orca"].includes(origin?.kind);
    const workerReport = origin?.kind === "orca" && (origin.orcaRole === "worker" || origin.role === "worker");
    if (workerReport) return inferred(creatorHit);
    const directId = fromSession && (origin.senderSessionId || origin.sessionId || origin.leadSessionId || origin.parentSessionId) || auto?.sessionId || auto?.senderSessionId;
    const direct = parent(directId, label);
    if (direct) return inferred(direct);
    const partner = partnerOfMessage(first2, index, scope);
    return inferred(partner && parent(partner.id, label || partner.title) || creatorHit);
  }
  function classifyReportStatus(text, isError, receiptStatus = "", explicitReview = "") {
    const st = String(receiptStatus || "").toLowerCase().trim();
    if (isError || st === "failed" || st === "error") return "error";
    if (st === "cancelled" || st === "canceled") return "cancelled";
    if (st === "interrupted") return "interrupted";
    if (st === "blocked") return "blocked";
    const head = String(text || "").slice(0, 400);
    if (/\[Auto-bridged:\s*worker\s*异常终止\]|FAILED_PRECONDITION|status is now error/i.test(head)) return "error";
    const review = classifyReportReview(text, st, explicitReview);
    if (review === "rejected") return "rejected";
    if (review === "needs_fix") return "needs_fix";
    return "ok";
  }
  function normalizeRoleKey(value) {
    return String(value || "").normalize("NFKC").trim().toLowerCase().replace(/[\s_·•\-]+/g, "");
  }
  function slugifyRoleLabel(role, idx = 0) {
    const ascii = String(role || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24);
    return ascii || `member-${idx + 1}`;
  }
  function normalizeTeamRole(raw, idx = 0) {
    const role = typeof raw?.role === "string" ? raw.role.trim().slice(0, 40) : "";
    if (!role) return null;
    const id = typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 64) : `role-${Date.now()}-${idx}`;
    const label = typeof raw?.label === "string" && raw.label.trim() ? raw.label.trim().slice(0, 32) : slugifyRoleLabel(role, idx);
    const prompt = typeof raw?.prompt === "string" ? raw.prompt.trim().slice(0, 4e3) : "";
    const modelRoute = raw?.modelRoute && typeof raw.modelRoute === "object" && !Array.isArray(raw.modelRoute) ? raw.modelRoute : null;
    const modelHint = typeof raw?.modelHint === "string" ? raw.modelHint.trim().slice(0, 120) : "";
    return { id, role, label, enabled: raw?.enabled !== false, prompt, modelRoute, modelHint };
  }
  function normalizeTeamPreset(raw, idx = 0) {
    const name = typeof raw?.name === "string" ? raw.name.trim().slice(0, 60) : "";
    const roles = Array.isArray(raw?.roles) ? raw.roles.map((r, i) => normalizeTeamRole(r, i)).filter(Boolean).slice(0, 16) : [];
    if (!name || roles.length === 0) return null;
    const id = typeof raw?.id === "string" && raw.id.trim() ? raw.id.trim().slice(0, 64) : `preset-${idx + 1}`;
    const description = typeof raw?.description === "string" ? raw.description.trim().slice(0, 180) : "";
    return { id, name, description, builtin: Boolean(raw?.builtin), roles };
  }
  function isDispatchTurn(m) {
    if (excludedTurn(m)) return false;
    const origin = m.agentMeta?.origin;
    const review = reviewEnvelope(m.agentMeta);
    const body2 = typeof m.content === "string" ? m.content : m.content?.text || m.content?.content || "";
    if (origin?.role === "lead" || origin?.orcaRole === "lead" || m.content?.orcaSource === "lead" || /^\s*\[From Orca Lead\]/i.test(body2)) return true;
    if (origin?.workerId) return false;
    if (review) {
      if (review.request?.delegatedText) return true;
      return review.kind === "agent-request" && !review.request && ["session", "ticket", "partner"].includes(origin?.kind) && !!origin.senderSessionId;
    }
    return !origin?.kind || ["session", "ticket", "partner", "orca", "user", "human", "chat", "im", "feishu", "wechat", "discord", "desktop", "mobile"].includes(origin.kind);
  }
  var BoundedMap = class extends Map {
    constructor(limit = 256) {
      super();
      this.limit = limit;
    }
    set(key2, value) {
      this.delete(key2);
      super.set(key2, value);
      if (this.size > this.limit) this.delete(this.keys().next().value);
      return this;
    }
  };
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
  function createFlowEngine(deps = {}) {
    const getCindy = () => deps.cindy || (typeof cindy !== "undefined" ? cindy : null);
    const getFetch = () => deps.fetch || (typeof fetch === "function" ? fetch : null);
    const getNow = () => typeof deps.now === "function" ? deps.now() : Date.now();
    let localDeviceId = deps.localDeviceId || "";
    const sessionCaches = /* @__PURE__ */ new Map();
    const workerToLeads = new BoundedMap(512);
    const childToParentMap = new BoundedMap(2048);
    const openingBySession = new BoundedMap(1024);
    const probedNoParentSet = new BoundedMap(1024);
    const roundsBySession = new BoundedMap(512);
    const roundsAtLeastBySession = new BoundedMap(512);
    const reads = new BoundedMap(128);
    let serial = getNow();
    let droppedAt = ++serial;
    const revisionFor = (sid) => feedRevisionBySession.get(sid) ?? droppedAt;
    const digestCache = new BoundedMap(512);
    const workerActCache = new BoundedMap(512);
    const feedRevisionBySession = new BoundedMap(512);
    const feedCacheBySession = /* @__PURE__ */ new Map();
    const liveToolActivity = new BoundedMap(512);
    const activity = createCardActivity({
      now: getNow,
      tools: liveToolActivity,
      cache: new BoundedMap(),
      replies: new BoundedMap(),
      read: (tool, args) => hostCall("cindy_helper", tool, args)
    });
    const liveTaskState = new BoundedMap(512);
    const liveWorkerTrail = new BoundedMap(512);
    let indexGeneration = 0;
    let droppedGeneration = 0;
    let companionChangeGeneration = 0;
    let sessionEventSeq = 0;
    let evictedSessionEventSeq = 0;
    let evictedForegroundTouchSeq = 0;
    const sessionEventSeqById = /* @__PURE__ */ new Map();
    const foregroundTouchSeqById = /* @__PURE__ */ new Map();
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
      if (data && typeof data === "object") {
        const origin = data.agentMeta?.origin;
        const state = data.state && typeof data.state === "object" ? data.state : null;
        for (const rel of [
          data.parentSessionId,
          data.parent_session_id,
          data.originSessionId,
          data.origin_session_id,
          data.leadSessionId,
          data.orcaLeadSessionId,
          state?.parentSessionId,
          state?.parent_session_id,
          state?.originSessionId,
          state?.origin_session_id,
          state?.leadSessionId,
          state?.orcaLeadSessionId,
          origin?.senderSessionId,
          origin?.leadSessionId
        ]) {
          if (typeof rel === "string" && rel.trim()) touchSessionEvent(rel);
        }
      }
    }
    let sessionIndexCache = {
      map: /* @__PURE__ */ new Map(),
      fetchedAt: 0,
      hasEverSucceeded: false,
      complete: false,
      degraded: false,
      failCount: 0,
      nextRetryAt: 0,
      lastError: ""
    };
    function invalidateIndex() {
      indexGeneration++;
      sessionIndexCache.fetchedAt = 0;
      sessionIndexCache.nextRetryAt = 0;
    }
    let foregroundSession = { sessionId: "", workingDir: "", seq: deps.foregroundSeqBase ?? 0, updatedAt: 0 };
    let kvWriteChain = Promise.resolve();
    function bumpFeedRevision(rawSid) {
      if (!rawSid) return;
      feedRevisionBySession.set(rawSid, ++serial);
    }
    function updateForegroundSession(nextSessionId, nextWorkingDir = "") {
      const sid = typeof nextSessionId === "string" ? nextSessionId.trim() : "";
      const dir = typeof nextWorkingDir === "string" ? nextWorkingDir.trim().replace(/[\\/]+$/, "") : "";
      if (!sid) return foregroundSession;
      const sidChanged = sid !== foregroundSession.sessionId;
      const dirUpdated = Boolean(dir && dir !== foregroundSession.workingDir);
      if (sidChanged || dirUpdated) {
        foregroundSession = {
          sessionId: sid,
          workingDir: sidChanged ? dir : dir || foregroundSession.workingDir,
          seq: foregroundSession.seq + 1,
          updatedAt: getNow()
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
          observedHumanMsgIds: /* @__PURE__ */ new Set(),
          maxObservedLeadRounds: 0,
          indexDegraded: false,
          lastLiveRefreshAt: 0,
          messagesById: /* @__PURE__ */ new Map(),
          lastSnapshot: null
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
        set = /* @__PURE__ */ new Set();
        workerToLeads.set(rawWorkerId, set);
      }
      set.add(scopedLeadId);
      if (set.size > 32) set.delete(set.values().next().value);
    }
    function bumpRelatedLeads(rawSessionId, markDirty) {
      if (!rawSessionId) return;
      const targets = /* @__PURE__ */ new Set();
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
    const COMPANION_LIST_COOLDOWN_MS = 1500;
    const COMPANION_HEARTBEAT_DELAY_MS = 3e4;
    const companionsState = {
      map: /* @__PURE__ */ new Map(),
      // companionId -> { id, name, description, status, activity, interactions, lastReplyAt, home }
      subscriptionId: null,
      watching: false,
      denied: false,
      lastListAt: 0,
      lastSignature: "",
      heartbeatTimer: null,
      listInFlight: null,
      lastFetchGen: -1
    };
    function hasCompanionsApi() {
      const c = getCindy();
      return Boolean(c?.companions && typeof c.companions.list === "function");
    }
    function extractCompanionIdsFromMeta(...metas) {
      const ids = [];
      for (const m of metas) {
        if (!m || typeof m !== "object") continue;
        for (const cand of [
          m.companion?.id,
          m.companionId,
          m.botId,
          m.creatorBotId,
          m.creator_bot_id,
          typeof m.companion === "string" ? m.companion : ""
        ]) {
          if (typeof cand === "string" && cand.trim() && !ids.includes(cand.trim())) {
            ids.push(cand.trim());
          }
        }
      }
      return ids;
    }
    function extractPendingQuestion(...sources) {
      for (const src of sources) {
        if (!src || typeof src !== "object") continue;
        const cand = src.pendingQuestion || src.pending_question || src.state?.pendingQuestion || src.state?.question || src.waitingReason || src.waiting_reason || src.promptTitle || "";
        if (typeof cand === "string" && cand.trim()) {
          return sanitizeHumanText(cand.trim(), 140);
        }
      }
      return "";
    }
    function completionConflict(record) {
      const records = /* @__PURE__ */ new Set([record]);
      for (const r of records) {
        if (!r || typeof r !== "object" || Array.isArray(r)) return true;
        for (const nested of [r.activity, r.state]) {
          if (nested && typeof nested === "object") records.add(nested);
        }
        const status = r === record && r.status === "active" ? "" : r.status;
        const phases = [r.phase, status, r.ownPhase, r.own_phase];
        if (r.running || r.active || r.currentTurnActive || r.current_turn_active || r.toolInFlight || r.tool_in_flight || r.pendingApproval || r.pending_approval || r.pendingApprovals?.length || r.pending_approvals?.length || r.waiting || r.errored || r.error || r.queue_paused || r.queuePaused || r.pendingInteractions?.length || r.pending_interactions?.length || r.pendingQuestion || r.pending_question || extractPendingQuestion(r) || r !== record && r.question || [r.queuedCount, r.queued_count].some((n) => n != null && Number(n) !== 0) || [r.runtimeState, r.runtime_state].some((v) => v && !["idle", "done"].includes(mapPhaseString(v))) || r.outcome && normalizeExplicitOutcome(r.outcome) !== "succeeded" || phases.some((v) => v && mapPhaseString(v) !== "done") || [r.reviewStatus, r.review_status].some((v) => v && !["passed", "approved"].includes(v)) || ["needs_fix", "rejected"].includes(extractExplicitReviewStatusFromRecord(r))) return true;
      }
      return false;
    }
    function buildCompanionsSignature(list) {
      return list.map((item) => {
        const ints = Array.isArray(item.interactions) ? item.interactions.map((x) => `${x.ref}:${x.kind}:${x.title || ""}`).join(",") : "";
        return `${item.id}|${item.name || ""}|${item.status || ""}|${item.activity?.phase || ""}|${ints}`;
      }).sort().join("||");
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
        if (!m || typeof m !== "object") continue;
        if (isCompanionRoot(m)) hasRoot = true;
        for (const cand of [
          m.companion?.id,
          m.companionId,
          m.botId,
          typeof m.companion === "string" ? m.companion : ""
        ]) {
          if (typeof cand === "string" && cand.trim() && !ids.includes(cand.trim())) {
            ids.push(cand.trim());
          }
        }
      }
      if (!hasRoot) return "";
      const comp = ids.length > 0 ? findCompanionMatch(ids, []) : null;
      if (comp && comp.name) return comp.name;
      for (const m of metas) {
        if (!m || typeof m !== "object") continue;
        const cand = typeof m.companion?.name === "string" && m.companion.name.trim() || typeof m.companionName === "string" && m.companionName.trim() || typeof m.botName === "string" && m.botName.trim() || "";
        if (cand) return cand;
      }
      return "";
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
      return comp.interactions.filter((it) => it && typeof it.ref === "string" && it.ref.trim()).map((it) => ({
        companionId: comp.id,
        companionName: comp.name || "",
        ref: it.ref.trim(),
        kind: ["question", "permission", "plan", "other"].includes(it.kind) ? it.kind : "other",
        title: typeof it.title === "string" && it.title.trim() ? sanitizeHumanText(it.title.trim(), 90) : null
      }));
    }
    function parseCompanionErrorCode(err) {
      const raw = String(err?.code || err?.errorCode || err?.message || err || "");
      for (const code of ["ALLOW_IN_CINDY", "TASK_BUSY", "TARGET_UNAVAILABLE", "PERMISSION_DENIED", "INVALID_PARAMS", "HOST_NOT_READY"]) {
        if (new RegExp(`\\b${code}\\b`).test(raw)) return code;
      }
      return "";
    }
    async function refreshCompanions(force = false) {
      if (!hasCompanionsApi() || companionsState.denied) return false;
      const now = getNow();
      if (!force && companionsState.lastListAt > 0 && now - companionsState.lastListAt < COMPANION_LIST_COOLDOWN_MS) {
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
          companionsState.verified = Array.isArray(res?.companions) && res.ok !== false;
          companionsState.lastFetchGen = fetchGen;
          const rawList = Array.isArray(res?.companions) ? res.companions : [];
          const nextMap = /* @__PURE__ */ new Map();
          const normalized = [];
          for (const item of rawList) {
            if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
            const entry = {
              id: item.id.trim(),
              name: typeof item.name === "string" ? item.name.trim() : "",
              description: typeof item.description === "string" ? item.description.trim() : "",
              status: typeof item.status === "string" ? item.status : "",
              activity: item.activity && typeof item.activity === "object" ? { ...item.activity } : null,
              interactions: Array.isArray(item.interactions) ? item.interactions.filter((x) => x && typeof x.ref === "string" && x.ref.trim()).map((x) => ({
                ref: x.ref.trim(),
                kind: typeof x.kind === "string" ? x.kind : "other",
                title: typeof x.title === "string" ? x.title : null
              })) : [],
              lastReplyAt: item.lastReplyAt || null,
              home: item.home && typeof item.home === "object" ? { ...item.home } : null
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
          if (code === "PERMISSION_DENIED") {
            companionsState.denied = true;
            companionsState.map.clear();
            companionsState.lastSignature = "";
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
      if (!companionsState.watching && typeof c.companions.watch === "function") {
        companionsState.watching = true;
        try {
          const res = await c.companions.watch();
          if (res && typeof res.subscriptionId === "string" && res.subscriptionId.trim()) {
            companionsState.subscriptionId = res.subscriptionId.trim();
          }
        } catch (err) {
          companionsState.watching = false;
          if (parseCompanionErrorCode(err) === "PERMISSION_DENIED") {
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
      if (!msg || msg.type !== "companions-changed" || !hasCompanionsApi() || companionsState.denied) return;
      if (companionsState.subscriptionId && msg.subscriptionId && msg.subscriptionId !== companionsState.subscriptionId) {
        return;
      }
      if (msg.reason === "heartbeat") {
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
      const parentId = idxMeta?.parentSessionId || dg?.leadSessionId || childToParentMap.get(scopedId) || metaHints.leadSessionId || "";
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
      if (!c?.host || typeof c.host.call !== "function") {
        throw new Error("Host history capability unavailable.");
      }
      const key2 = JSON.stringify([server, toolName, args, toolName === "list_sessions" ? indexGeneration : revisionFor(args.session_id || args.session_ids?.[0])]);
      if (reads.has(key2)) return reads.get(key2);
      const request = Promise.resolve().then(() => c.host.call(server, toolName, args)).then(unpackHostCall);
      reads.set(key2, request);
      try {
        return await request;
      } finally {
        if (reads.get(key2) === request) reads.delete(key2);
      }
    }
    async function fetchDigest(scopedSessionId, force = false) {
      if (!scopedSessionId) return null;
      const now = getNow();
      const rev = revisionFor(scopedSessionId);
      const cached = digestCache.get(scopedSessionId);
      if (!force && cached && now - cached.fetchedAt < DIGEST_TTL_MS) return cached.data;
      try {
        const res = await hostCall("cindy_helper", "get_task_digest", { session_id: scopedSessionId });
        if (res.ok && res.data) {
          if (rev === revisionFor(scopedSessionId)) digestCache.set(scopedSessionId, { data: res.data, fetchedAt: now });
          return res.data;
        }
      } catch {
      }
      return cached?.data || null;
    }
    async function verifiedRows(first2, field2, nextPage) {
      let page = first2;
      const rows = [], seen = /* @__PURE__ */ new Set();
      while (page && page.ok !== false && Array.isArray(page[field2])) {
        rows.push(...page[field2]);
        const cursor = page.nextCursor || page.next_cursor;
        if (!page.hasMore && !page.has_more && !cursor) return rows;
        if (!cursor || seen.has(cursor) || seen.size >= 10) break;
        seen.add(cursor);
        page = await nextPage(cursor);
      }
      throw new Error("Incomplete verification history");
    }
    async function fetchWorkerActivity(scopedWorkerId, isActive, force, workingDir = "", verify = null) {
      const now = getNow();
      const rev = revisionFor(scopedWorkerId);
      const cached = workerActCache.get(scopedWorkerId);
      const ttl = isActive ? WORKER_ACT_ACTIVE_TTL_MS : WORKER_ACT_IDLE_TTL_MS;
      if (!force && cached && now - cached.fetchedAt < ttl) return cached;
      try {
        const query = {
          session_ids: [scopedWorkerId],
          roles: ["user", "tool_use", "tool_result", "assistant", "error"],
          order: "desc",
          limit: 60,
          include_rewound: false,
          include_full_history: false
        };
        const res = await hostCall("cindy_helper", "get_chat_history", query);
        if (res.ok && Array.isArray(res.data?.messages)) {
          const checking = verify?.tree.has(scopedWorkerId);
          const msgs = checking ? await verifiedRows(res.data, "messages", async (cursor) => {
            const next = await hostCall("cindy_helper", "get_chat_history", { ...query, cursor, limit: 120 });
            return next.ok ? next.data : null;
          }) : res.data.messages.slice();
          msgs.reverse();
          const rawLogs = [];
          let latestTool = null;
          let latestAssistant = "";
          let latestError = "";
          let userTurnCount = 0;
          let hasCollabDispatches = false;
          const docPaths = [];
          const docSeen = /* @__PURE__ */ new Set();
          for (const m of msgs) {
            if (!m) continue;
            if (m.role === "user") {
              if (isDispatchTurn(m)) userTurnCount += 1;
            } else if (m.role === "tool_use") {
              if (extractNormalizedToolCall(m.content)) hasCollabDispatches = true;
              const rawName = m.content?.mcpToolName || m.content?.toolName || m.content?.name || "tool";
              const inp = toolInput(m.content);
              const human = humanizeToolAction(rawName, inp);
              latestTool = { rawName, input: inp, human, tsMs: parseTimestampMs(m.createdAt) };
              const pCand = inp.path || inp.Path || inp.file_path || inp.TargetFile || "";
              for (const dp of extractDocPathsFromText(String(pCand), workingDir)) {
                if (!docSeen.has(dp)) {
                  docSeen.add(dp);
                  docPaths.push(dp);
                }
              }
              rawLogs.push({
                timestamp: m.createdAt || "",
                kind: "tool",
                label: shortToolKey(rawName) || "tool",
                text: human.detail,
                raw: `${rawName}${pCand ? ` (${pCand})` : ""}`
              });
            } else if (m.role === "assistant") {
              const txt = typeof m.content === "string" ? m.content : m.content?.text || "";
              if (txt.trim()) {
                latestAssistant = txt.trim();
                for (const dp of extractDocPathsFromText(txt, workingDir)) {
                  if (!docSeen.has(dp)) {
                    docSeen.add(dp);
                    docPaths.push(dp);
                  }
                }
              }
            } else if (m.role === "error") {
              const errStr = typeof m.content === "string" ? m.content : m.content?.message || JSON.stringify(m.content || "");
              if (errStr.trim()) {
                latestError = errStr.trim();
                rawLogs.push({ timestamp: m.createdAt || "", kind: "error", label: "error", text: sanitizeHumanText(errStr, 120) || "\u6267\u884C\u5F02\u5E38", raw: errStr.slice(0, 240) });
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
            complete: res.data.hasMore === false || !res.data.hasMore && !res.data.nextCursor && msgs.length < 40,
            docPaths: docPaths.slice(0, 4),
            rawLogs: rawLogs.slice(-8),
            fetchedAt: now
          };
          if (!checking && rev === revisionFor(scopedWorkerId)) workerActCache.set(scopedWorkerId, entry);
          return entry;
        }
      } catch {
      }
      if (verify?.tree.has(scopedWorkerId)) verify.failed = true;
      return cached || null;
    }
    async function fetchSessionIndexResult(force = false, remote = null, verify = null) {
      if (remote) force = true;
      const now = getNow();
      const generation = indexGeneration;
      if (!force && !sessionIndexCache.degraded && sessionIndexCache.fetchedAt > 0 && now - sessionIndexCache.fetchedAt < SESSION_INDEX_TTL_MS) {
        return {
          map: sessionIndexCache.map,
          complete: Boolean(sessionIndexCache.complete),
          degraded: false,
          indexRetryPending: false,
          nextRetryAt: 0,
          error: ""
        };
      }
      if (!force && sessionIndexCache.degraded && sessionIndexCache.nextRetryAt > now) {
        return {
          map: sessionIndexCache.map,
          complete: false,
          degraded: true,
          indexRetryPending: true,
          nextRetryAt: sessionIndexCache.nextRetryAt,
          error: sessionIndexCache.lastError || "list_sessions failed"
        };
      }
      let lastErr = "";
      try {
        const baseQuery = {
          ...remote ? { device: remote } : {},
          include_deleted: false,
          time_field: "activity",
          order: "desc",
          limit: SESSION_INDEX_PAGE_LIMIT
        };
        const res = await hostCall("cindy_helper", "list_sessions", baseQuery);
        if (res.ok && res.data) {
          const rawGroups = Array.isArray(res.data.groups) ? res.data.groups : null;
          const allGroupsFailed = Boolean(rawGroups && rawGroups.length > 0 && rawGroups.every((g) => !g || g.ok === false));
          if (!allGroupsFailed && (!remote || rawGroups?.some((g) => g?.ok !== false && !g.local && g.deviceId === remote))) {
            const ownPage = (data) => data?.groups?.find((g) => remote ? !g.local && g.deviceId === remote : g.local || g.deviceId === "local") || (!remote ? data : null);
            const groups = rawGroups ? rawGroups.map((g) => g && Array.isArray(g.sessions) ? { ...g, sessions: g.sessions.slice() } : g) : Array.isArray(res.data.sessions) ? [{ ok: true, local: true, deviceId: "local", sessions: res.data.sessions.slice(), hasMore: res.data.hasMore, has_more: res.data.has_more, nextCursor: res.data.nextCursor, next_cursor: res.data.next_cursor }] : [];
            const targetGroup = groups.find((g) => g && g.ok !== false && Array.isArray(g.sessions) && (remote ? !g.local && g.deviceId === remote : g.local || g.deviceId === "local")) || null;
            let complete = true;
            if (targetGroup) {
              let page = ownPage(res.data);
              const seenCursors = /* @__PURE__ */ new Set();
              let pages = 1;
              while (page) {
                const hasMore = Boolean(page.hasMore || page.has_more);
                const cursor = typeof (page.nextCursor || page.next_cursor) === "string" ? String(page.nextCursor || page.next_cursor).trim() : "";
                if (!hasMore && !cursor) break;
                if (!cursor || seenCursors.has(cursor) || pages >= MAX_SESSION_INDEX_PAGES) {
                  complete = false;
                  if (verify) throw new Error("Incomplete verification history");
                  break;
                }
                seenCursors.add(cursor);
                pages += 1;
                const nextRes = await hostCall("cindy_helper", "list_sessions", {
                  ...baseQuery,
                  cursor
                });
                const nextPage = nextRes?.ok ? ownPage(nextRes.data) : null;
                if (!nextPage || nextPage.ok === false || !Array.isArray(nextPage.sessions)) {
                  complete = false;
                  if (verify) throw new Error("Incomplete verification history");
                  break;
                }
                targetGroup.sessions.push(...nextPage.sessions);
                page = nextPage;
              }
            }
            if (verify && targetGroup) {
              for (const row of targetGroup.sessions) {
                const parent = row.parentSessionId || row.parent_session_id || row.leadSessionId;
                if (!parent || row.archived || ["archived", "deleted"].includes(row.status)) continue;
                if (verify.tree.has(scopeSessionId(remote, parent)) && !verify.tree.has(scopeSessionId(remote, row.id))) verify.failed = true;
              }
            }
            const nextMap = /* @__PURE__ */ new Map();
            for (const grp of groups) {
              if (!grp || grp.ok === false || !Array.isArray(grp.sessions)) continue;
              if (remote && (grp.local || grp.deviceId !== remote)) continue;
              if (grp.local && grp.deviceId && grp.deviceId !== "local") localDeviceId = grp.deviceId;
              const devId = grp.local || grp.deviceId === "local" ? null : grp.deviceId || null;
              for (const s of grp.sessions) {
                if (!s || !s.id) continue;
                const parsed = parseScopedSessionId(s.id);
                if (parsed.deviceId && parsed.deviceId !== grp.deviceId && parsed.deviceId !== devId) continue;
                const rawId = parsed.rawSessionId;
                if (!rawId) continue;
                const scopedEntryId = scopeSessionId(devId, rawId);
                if (nextMap.has(scopedEntryId)) continue;
                const status = String(s.status || "").toLowerCase();
                const liveCompName = resolveCompanionDisplayName(s);
                const entry = {
                  id: scopedEntryId,
                  queuedCount: Number(s.queuedCount || s.queued_count || 0),
                  rawId,
                  createdAt: s.createdAt || s.created_at || null,
                  rawTitle: s.title || "",
                  title: liveCompName || s.title || "",
                  status,
                  archived: status === "archived" || s.archived === true,
                  phase: s.phase || "",
                  reviewStatus: s.reviewStatus || s.review_status || "",
                  activity: s.activity || null,
                  source: s.source || "",
                  companion: s.companion || null,
                  companionId: s.companionId || s.botId || "",
                  companionName: liveCompName || s.companionName || s.botName || s.companion?.name || "",
                  creatorBotId: s.creator_bot_id || s.creatorBotId || "",
                  orcaRole: s.orcaRole || "",
                  taskKind: s.task_kind || s.taskKind || "",
                  parentSessionId: s.parentSessionId || s.parent_session_id || s.leadSessionId || "",
                  sessionUrl: buildSessionUrl(s.id, devId, s.sessionUrl),
                  model: s.model || s.currentModel || s.current_route?.model || s.route?.model || "",
                  workingDir: s.workingDir || s.workdir || "",
                  userSendAt: s.userSendAt || s.user_send_at || "",
                  isLocal: !devId,
                  deviceId: devId,
                  lastActivityAt: s.lastActivityAt || s.updatedAt || s.createdAt || ""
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
                lastError: ""
              };
            }
            return {
              map: nextMap,
              complete,
              degraded: false,
              indexRetryPending: false,
              nextRetryAt: 0,
              error: ""
            };
          }
          lastErr = "All session index groups unavailable";
        } else {
          lastErr = res?.error || "list_sessions unavailable";
        }
      } catch (err) {
        if (verify) verify.failed = true;
        lastErr = err?.message || "list_sessions failed";
      }
      if (remote) return { map: /* @__PURE__ */ new Map(), complete: false, degraded: true, error: lastErr };
      const failCount = sessionIndexCache.failCount + 1;
      const delayMs = INDEX_BACKOFF_STEPS_MS[Math.min(failCount - 1, INDEX_BACKOFF_STEPS_MS.length - 1)];
      const nextRetryAt = now + delayMs;
      sessionIndexCache = {
        ...sessionIndexCache,
        complete: false,
        degraded: true,
        failCount,
        nextRetryAt,
        lastError: lastErr || "list_sessions failed"
      };
      return {
        map: sessionIndexCache.map,
        complete: false,
        degraded: true,
        indexRetryPending: true,
        nextRetryAt,
        error: sessionIndexCache.lastError
      };
    }
    async function fetchSessionIndexMap(force = false) {
      const res = await fetchSessionIndexResult(force);
      return res.map;
    }
    function finalizeLeadHistoryCache(cache, receipts, maxCachedMessages = 600) {
      if (receipts && receipts.size > 0) {
        for (const row of cache.messagesById.values()) {
          if (row.role === "tool_use" && row.toolUseId && receipts.has(row.toolUseId)) {
            const rec = receipts.get(row.toolUseId);
            cache.messagesById.set(rec.id, rec);
          }
        }
      }
      if (cache.messagesById.size > maxCachedMessages) {
        const keepCount = Math.max(480, Math.floor(maxCachedMessages * 0.8));
        const recent = [...cache.messagesById.values()].sort((a, b) => parseTimestampMs(b.createdAt) - parseTimestampMs(a.createdAt)).slice(0, keepCount);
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
      const receipts = /* @__PURE__ */ new Map();
      const args = {
        session_ids: [cache.leadSessionId],
        roles: ["user", "tool_use", "tool_result"],
        order: "desc",
        limit: 120,
        include_rewound: false,
        include_full_history: false
      };
      const res = await hostCall("cindy_helper", "get_chat_history", args).catch((error) => ({ ok: false, error: error?.message }));
      if (cache.requestId !== requestId) return null;
      if (!res.ok) {
        cache.dirty = true;
        cache.retryAt = getNow() + LIVE_POLL_BYPASS_MS;
        throw new Error(res.error || "History unavailable");
      }
      cache.retryAt = 0;
      if (forceRefresh) {
        cache.messagesById.clear();
        cache.historyExhausted = false;
        cache.leadHistoryPruned = false;
      }
      let pageHasMore = false;
      let nextCursor = "";
      let page1RowsCount = 0;
      let page1TouchedExisting = false;
      if (res.ok) {
        const rows = Array.isArray(res.data?.messages) ? res.data.messages : [];
        page1RowsCount = rows.length;
        pageHasMore = Boolean(res.data?.hasMore);
        nextCursor = String(res.data?.nextCursor || res.data?.next_cursor || "").trim();
        for (const row of rows) {
          if (!row || !row.id) continue;
          if (cache.messagesById.has(row.id)) page1TouchedExisting = true;
          if (isRealHumanUserMessage(row)) {
            cache.observedHumanMsgIds.add(String(row.id));
          }
          if (row.role === "tool_result") {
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
      const seenCursors = /* @__PURE__ */ new Set([cursor]);
      while (pagesFetched < MAX_STANDALONE_HISTORY_PAGES && fetchedRowsTotal < MAX_STANDALONE_HISTORY_MESSAGES) {
        const remaining = MAX_STANDALONE_HISTORY_MESSAGES - fetchedRowsTotal;
        if (remaining <= 0) break;
        const pageLimit = Math.min(120, remaining);
        const res = await hostCall("cindy_helper", "get_chat_history", {
          session_ids: [cache.leadSessionId],
          roles: ["user", "tool_use", "tool_result"],
          order: "desc",
          limit: pageLimit,
          cursor,
          include_rewound: false,
          include_full_history: false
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
          if (row.role === "tool_result") {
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
        const nextCur = String(res.data?.nextCursor || res.data?.next_cursor || "").trim();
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
      if (!force && cached !== void 0) return cached;
      const res = await hostCall("cindy_helper", "get_chat_history", {
        session_ids: [id],
        roles: ["user"],
        order: "asc",
        limit: 1,
        include_rewound: false,
        include_full_history: false
      }).catch(() => null);
      if (!res?.ok || res.data?.ok === false) return null;
      const first2 = res.data?.messages?.[0];
      if (!first2 || first2.role !== "user") {
        openingBySession.set(id, null);
        return null;
      }
      openingBySession.set(id, first2);
      return first2;
    }
    async function probeChildParent(id, index) {
      const first2 = await openingMessage(id);
      const scope = parseScopedSessionId(id);
      const parent = detectUpstreamParent(first2 ? [first2] : [], null, index.get(id), false, scope, index);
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
      const seenRaw = /* @__PURE__ */ new Set();
      const candidates = [];
      for (const item of sessionIndexMap.values()) {
        if (!item || item.deviceId !== leadScope.deviceId || !item.rawId || seenRaw.has(item.rawId)) continue;
        seenRaw.add(item.rawId);
        if (item.rawId === leadScope.rawSessionId) continue;
        if (excludeIds && (excludeIds.has(item.id) || excludeIds.has(item.rawId))) continue;
        if (item.archived || ["archived", "deleted"].includes(item.status)) continue;
        const src = String(item.source || "").toLowerCase();
        if (src === "scheduler" || src === "plugin-page") continue;
        const isOrcaWorker = isOrcaMember(item);
        const isCanonicalCompanion = isCompanionRoot(item);
        const hasExplicitParent = Boolean(item.parentSessionId);
        if (isCanonicalCompanion) continue;
        if (hasExplicitParent) {
          const pScoped = scopeSessionId(item.deviceId, item.parentSessionId);
          childToParentMap.set(item.id, pScoped);
          if (item.isLocal) linkWorkerToLead(item.rawId, pScoped);
        }
        candidates.push({ item, isOrcaWorker });
      }
      candidates.sort(
        (a, b) => Number(b.isOrcaWorker) - Number(a.isOrcaWorker) || parseTimestampMs(b.item.lastActivityAt) - parseTimestampMs(a.item.lastActivityAt)
      );
      const toProbe = [];
      for (const c of candidates) {
        const { item } = c;
        const cachedParent = childToParentMap.get(item.id) || (item.isLocal && workerToLeads.get(item.rawId)?.size > 0 ? [...workerToLeads.get(item.rawId)][0] : "");
        if (!cachedParent && !probedNoParentSet.has(item.id)) {
          toProbe.push(item);
        }
      }
      await mapLimited(toProbe, (item) => probeChildParent(item.id, sessionIndexMap));
      const matched = [];
      for (const c of candidates) {
        const { item, isOrcaWorker } = c;
        let parentId = childToParentMap.get(item.id) || "";
        if (!parentId) {
          const leads = item.isLocal && workerToLeads.get(item.rawId);
          if (leads && leads.size > 0) parentId = [...leads][0];
        }
        if (!parentId) continue;
        if (!item.parentSessionId && !isOrcaWorker && !ownerId(item) && (probedNoParentSet.has(item.id) || item.userSendAt || item.user_send_at)) {
          if (probedNoParentSet.has(item.id)) {
            if (childToParentMap.get(item.id) === parentId) childToParentMap.delete(item.id);
            if (item.isLocal) {
              const ls = workerToLeads.get(item.rawId);
              if (ls) {
                ls.delete(parentId);
                if (!ls.size) workerToLeads.delete(item.rawId);
              }
            }
            continue;
          }
          const first2 = await openingMessage(item.id);
          if (first2) {
            const verifiedParent = detectUpstreamParent([first2], null, item, false, parseScopedSessionId(item.id), sessionIndexMap);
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
            title: item.title || "",
            createdAt: item.createdAt,
            kind: isOrcaWorker ? "worker" : "ticket",
            model: item.model || "",
            phase: item.phase || "",
            sessionUrl: item.sessionUrl || buildSessionUrl(item.id, item.deviceId),
            lastActivityAt: item.lastActivityAt || ""
          });
        }
      }
      return matched;
    }
    async function resolvePeerHandoffRawIds(parentScopedId, model, sessionIndexMap, digestsMap = null) {
      const excludedRawIds = /* @__PURE__ */ new Set();
      if (!model) return excludedRawIds;
      const parentScope = parseScopedSessionId(parentScopedId);
      const allNodes = [...model.workers || [], ...model.wrappedWorkers || []];
      const seen = /* @__PURE__ */ new Set();
      const humanCandidates = [];
      for (const w of allNodes) {
        if (!w || w.kind !== "session" || !w.sessionId) continue;
        const parsed = parseScopedSessionId(w.sessionId);
        const rawId = w.rawSessionId || parsed.rawSessionId;
        const scopedId = scopeSessionId(parsed.deviceId || parentScope.deviceId, rawId);
        if (!rawId || !scopedId || scopedId === parentScope.scopedId || seen.has(scopedId)) continue;
        seen.add(scopedId);
        const meta = sessionIndexMap?.get(scopedId) || null;
        const dg = digestsMap?.get(scopedId) || null;
        if (!meta && !dg) continue;
        if (isCompanionRoot(meta) || isCompanionRoot(dg)) {
          excludedRawIds.add(rawId);
          continue;
        }
        if (isOrcaMember(meta) || isOrcaMember(dg)) continue;
        const hasExplicitParent = Boolean(
          meta?.parentSessionId || meta?.parent_session_id || dg?.parentSessionId || dg?.parent_session_id || dg?.leadSessionId || dg?.lead_session_id
        );
        if (hasExplicitParent) continue;
        if (ownerId(meta) || ownerId(dg)) continue;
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
          const first2 = hasCachedOpening ? openingBySession.get(c.scopedId) : null;
          if (first2) {
            const verifiedParent = detectUpstreamParent(
              [first2],
              c.dg,
              c.meta,
              false,
              c.parsed,
              sessionIndexMap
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
    function buildFlowSnapshotModel(scopedLeadId, messages, digestsBySession, workerActBySession, workingDir, locale, sessionIndexMap = null, viewerSessionId = "", injectedChildren = [], upstream = void 0, leadRoundMeta = null, protectedAncestorIds = null, excludedPeerRawIds = null) {
      const scopeInfo = parseScopedSessionId(scopedLeadId);
      const viewerScope = viewerSessionId ? parseScopedSessionId(viewerSessionId) : null;
      const leadIndex = sessionIndexMap?.get(scopedLeadId) || null;
      const leadDigest = digestsBySession.get(scopedLeadId) || null;
      if (upstream === void 0) upstream = detectUpstreamParent(messages, leadDigest, leadIndex, false, scopeInfo, sessionIndexMap);
      const upstreamParentIds = new Set(upstream ? [upstream.parentRawSid] : []);
      const createdSessionIds = /* @__PURE__ */ new Set();
      const isExcludedPeer = (rawSid) => Boolean(rawSid && excludedPeerRawIds && excludedPeerRawIds.has(rawSid) && !createdSessionIds.has(rawSid));
      const leadLive = !scopeInfo.isRemote ? liveTaskState.get(scopeInfo.rawSessionId) || null : null;
      const leadTool = !scopeInfo.isRemote ? liveToolActivity.get(scopeInfo.rawSessionId) || null : null;
      const receiptCandidates = [];
      const toolResultsByUseId = /* @__PURE__ */ new Map();
      const aliasToCanonical = /* @__PURE__ */ new Map();
      const knownMetaBySid = /* @__PURE__ */ new Map();
      const nowMs = getNow();
      let lastRealUserTurnAt = 0;
      for (const msg of messages) {
        if (!msg) continue;
        if (msg.role === "tool_result" && msg.toolUseId) {
          toolResultsByUseId.set(msg.toolUseId, msg);
        } else if (isRealHumanUserMessage(msg)) {
          const ts = parseTimestampMs(msg.createdAt);
          if (ts > lastRealUserTurnAt) lastRealUserTurnAt = ts;
        }
      }
      for (const msg of messages) {
        if (!msg) continue;
        if (msg.role === "tool_use") {
          const norm = extractNormalizedToolCall(msg.content);
          if (!norm) continue;
          const resMsg = msg.toolUseId ? toolResultsByUseId.get(msg.toolUseId) : null;
          const payload = resMsg ? parseToolResultPayload(resMsg.content) : null;
          if (norm.channel === "orca") {
            const list = Array.isArray(payload?.workers) ? payload.workers : Array.isArray(payload?.results) ? payload.results : payload ? [payload] : [];
            for (const item of list) {
              const rec = extractWorkerRecordFields(item);
              if (!rec) continue;
              if (rec.sessionId) {
                if (rec.workerId) aliasToCanonical.set(rec.workerId, rec.sessionId);
                const prev = knownMetaBySid.get(rec.sessionId) || {};
                knownMetaBySid.set(rec.sessionId, {
                  sessionId: rec.sessionId,
                  workerId: rec.workerId || prev.workerId || "",
                  role: rec.role || prev.role || "",
                  label: rec.label || prev.label || "",
                  title: rec.title || prev.title || "",
                  model: rec.model || prev.model || "",
                  archived: rec.status === "archived" || rec.status === "deleted" || Boolean(prev.archived)
                });
              }
            }
          } else if (norm.channel === "session") {
            const sid = sessionTarget(norm.input, payload, sessionIndexMap, scopeInfo);
            if (norm.input.receipt_status || upstreamParentIds.has(sid)) continue;
            const wakeKindP1 = String(payload?.wake_kind || payload?.wakeKind || "").toLowerCase();
            const hasInputTargetP1 = Boolean(norm.input.target_session_id || norm.input.session_id || norm.input.sessionId || norm.input.partner_id || norm.input.bot_id || norm.input.recipient);
            if (sid && (wakeKindP1 === "created" || !hasInputTargetP1)) createdSessionIds.add(sid);
            if (isExcludedPeer(sid)) continue;
            if (sid) {
              const prev = knownMetaBySid.get(sid) || {};
              const tTitle = payload?.target_title || payload?.title || norm.input?.title || prev.title || "";
              knownMetaBySid.set(sid, {
                sessionId: sid,
                workerId: sid,
                role: tTitle || prev.role || "",
                label: prev.label || "",
                title: tTitle || prev.title || "",
                model: payload?.model || payload?.current_route?.model || norm.input?.model || prev.model || "",
                sessionUrl: payload?.sessionUrl || payload?.session_url || prev.sessionUrl || "",
                archived: String(payload?.status || "").toLowerCase() === "archived" || Boolean(prev.archived)
              });
            }
          }
        } else if (msg.role === "user") {
          for (const rep of extractWorkerReportInfos(msg)) {
            if (rep.senderSessionId && rep.hasReceipt && rep.senderLabel) {
              const sender = parseScopedSessionId(msg.agentMeta?.origin?.senderSessionId);
              if (!sender.deviceId || sender.deviceId === scopeInfo.deviceId) {
                receiptCandidates.push({
                  rawId: rep.senderSessionId,
                  title: rep.senderLabel,
                  kind: rep.reportKind,
                  receivedAt: parseTimestampMs(msg.createdAt)
                });
              }
            }
            if (rep.senderSessionId && rep.workerId && !upstreamParentIds.has(rep.senderSessionId)) {
              aliasToCanonical.set(rep.workerId, rep.senderSessionId);
            }
          }
        }
      }
      const recovered = /* @__PURE__ */ new Set();
      function recoverLaunch(spec, ts, worker = false) {
        const names = new Set([spec.title, spec.role, spec.label].map(normalizeRoleKey).filter(Boolean));
        if (!names.size || !ts) return "";
        const hits = /* @__PURE__ */ new Set();
        function consider(row, linked) {
          const id2 = row.rawId || parseScopedSessionId(row.id).rawSessionId;
          if (!id2 || id2 === scopeInfo.rawSessionId || upstreamParentIds.has(id2)) return;
          const meta = sessionIndexMap?.get(scopeSessionId(scopeInfo.deviceId, id2)) || row;
          if (isCompanionRoot(meta) || ["scheduler", "plugin-page"].includes(meta.source) || (row.kind === "worker" || isOrcaMember(meta)) !== worker) return;
          if (meta.parentSessionId) {
            const parent = parseScopedSessionId(meta.parentSessionId);
            if (scopeSessionId(parent.deviceId || scopeInfo.deviceId, parent.rawSessionId) !== scopedLeadId) return;
            linked = true;
          }
          const knownParent = childToParentMap.get(meta.id);
          if (knownParent && knownParent !== scopedLeadId) return;
          if (!linked && !meta.archived && knownParent !== scopedLeadId) return;
          const created = parseTimestampMs(meta.createdAt || row.createdAt);
          if (created ? Math.abs(created - ts) > 12e4 : !linked) return;
          if (row.receivedAt && row.receivedAt < ts) return;
          const title = row.rawTitle || row.title || "";
          const parsed = worker ? parseWorkerTitle(title) : {};
          if (worker && spec.label && parsed.label && parsed.label !== parsed.role && normalizeRoleKey(spec.label) !== normalizeRoleKey(parsed.label)) return;
          if ([title, parsed.role, parsed.label].some((v) => v && names.has(normalizeRoleKey(v)))) hits.add(id2);
        }
        for (const item of sessionIndexMap?.values() || []) {
          if (item.deviceId === scopeInfo.deviceId) consider(item, false);
        }
        for (const item of injectedChildren || []) consider(item, true);
        for (const item of receiptCandidates) consider(item, true);
        if (hits.size !== 1) return "";
        const [id] = hits;
        if (recovered.has(id)) return "";
        recovered.add(id);
        return id;
      }
      const nodesMap = /* @__PURE__ */ new Map();
      const events = [];
      const leadCompanionName = resolveCompanionDisplayName(leadIndex, leadDigest);
      const leadNode = {
        id: scopedLeadId,
        sessionId: scopedLeadId,
        rawSessionId: scopeInfo.rawSessionId,
        kind: "lead",
        stage: 0,
        role: String(locale || "").toLowerCase().startsWith("en") ? "Lead" : "\u4E3B\u63A7",
        title: leadCompanionName || leadDigest?.title || leadIndex?.title || (String(locale || "").toLowerCase().startsWith("en") ? "Current Task" : "\u5F53\u524D\u4EFB\u52A1"),
        phase: normalizePhase(leadDigest?.phase || leadIndex?.phase, leadLive),
        modelDisplay: formatModelDisplay(
          leadDigest?.current_route?.model || leadDigest?.currentRoute?.model || leadDigest?.model || leadIndex?.model || ""
        ),
        liveToolHuman: leadTool && leadTool.inFlight ? leadTool.human : null,
        sessionUrl: buildSessionUrl(scopedLeadId, scopeInfo.deviceId, leadDigest?.sessionUrl, leadIndex?.sessionUrl),
        dispatchCount: 0,
        reportCount: 0,
        reworkCount: 0,
        workerCount: 0,
        activeWorkerCount: 0,
        lastActivityAt: 0
      };
      nodesMap.set(leadNode.id, leadNode);
      function resolveCanonical(rawSid, workerId, role, label, kind) {
        if (rawSid) return aliasToCanonical.get(rawSid) || rawSid;
        if (workerId && aliasToCanonical.has(workerId)) return aliasToCanonical.get(workerId);
        if (workerId && isSessionIdLike(workerId)) return parseScopedSessionId(workerId).rawSessionId;
        if (workerId) return workerId;
        return `provisional:${kind}:${normalizeRoleKey(label || role) || "member"}`;
      }
      function ensureWorker({ sessionId, workerId, role, label, title, kind = "worker", sessionUrl = "" }) {
        const rawSid = sessionId ? parseScopedSessionId(sessionId).rawSessionId : "";
        let id = resolveCanonical(rawSid, workerId, role, label, kind);
        let node = nodesMap.get(id);
        if (!node && !rawSid && role && (kind !== "worker" || !workerId && !label)) {
          const rk = normalizeRoleKey(role);
          for (const cand of nodesMap.values()) {
            if (cand.kind === "lead") continue;
            if (rk && (normalizeRoleKey(cand.role) === rk || normalizeRoleKey(cand.title) === rk)) {
              node = cand;
              id = cand.id;
              break;
            }
          }
        }
        const effectiveRawSid = aliasToCanonical.get(rawSid || workerId) || rawSid || (kind !== "worker" && isSessionIdLike(id) ? parseScopedSessionId(id).rawSessionId : "");
        const scopedSid = effectiveRawSid ? scopeSessionId(scopeInfo.deviceId, effectiveRawSid) : null;
        const meta = effectiveRawSid ? knownMetaBySid.get(effectiveRawSid) : null;
        const parsedT = parseWorkerTitle(title || meta?.title || "");
        const defaultRoleByKind = {
          ticket: "\u72EC\u7ACB\u5DE5\u5355",
          session: "\u8DE8\u4F1A\u8BDD\u534F\u540C",
          subagent: "\u5B50\u4EFB\u52A1",
          workflow: "\u52A8\u6001\u5DE5\u4F5C\u6D41",
          swarm: "\u8702\u7FA4\u6210\u5458",
          worker: "\u6210\u5458"
        };
        if (!node) {
          const rawFinalRole = role || meta?.role || parsedT.role || label || meta?.label || defaultRoleByKind[kind] || "\u6210\u5458";
          const cleanFinalRole = sanitizeHumanText(rawFinalRole, 22) || rawFinalRole;
          const finalLabel = label || meta?.label || parsedT.label || "";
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
            phase: "idle",
            runtimeState: "idle",
            outcome: null,
            reviewStatus: null,
            syntheticPhase: "",
            syntheticRuntimeState: "",
            syntheticOutcome: null,
            queuedCount: 0,
            dispatchCount: 0,
            reportCount: 0,
            reworkCount: 0,
            lastReportStatus: "ok",
            lastReviewStatus: null,
            lastExplicitReviewStatus: null,
            latestDispatchRaw: "",
            latestOutputRaw: "",
            reworkReasonRaw: "",
            interruptReasonRaw: "",
            errorText: "",
            docPaths: [],
            relatedDocPath: null,
            milestones: [],
            rawLogs: [],
            liveToolHuman: null,
            sessionUrl: sessionUrl || meta?.sessionUrl || (scopedSid ? buildSessionUrl(scopedSid, scopeInfo.deviceId) : ""),
            archived: Boolean(meta?.archived),
            sessionIndexMatched: false,
            isCanonicalCompanion: false,
            isCurrentSession: false,
            startedAt: 0,
            lastDispatchAt: 0,
            lastReportAt: 0,
            lastInterruptAt: 0,
            lastActivityAt: 0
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
          if (kind === "ticket" && node.kind === "session") {
            node.kind = "ticket";
          }
          const genericNames = /* @__PURE__ */ new Set(["\u6210\u5458", "Worker", "\u72EC\u7ACB\u5DE5\u5355", "\u8DE8\u4F1A\u8BDD\u534F\u540C", "\u5B50\u4EFB\u52A1"]);
          if (role && genericNames.has(node.role)) {
            const cleanR = sanitizeHumanText(role, 22) || role;
            node.role = clipChars(cleanR, 18);
            node.stage = classifyNodeStage(node);
          }
          if (kind === "worker" && label && label !== role) {
            node.label = label;
            node.stage = classifyNodeStage(node);
          }
          if (meta?.archived) node.archived = true;
        }
        if (effectiveRawSid) aliasToCanonical.set(effectiveRawSid, id);
        return node;
      }
      const needsFixByWorker = /* @__PURE__ */ new Map();
      for (const msg of messages) {
        if (!msg) continue;
        const tsMs = parseTimestampMs(msg.createdAt);
        if (msg.role === "tool_use") {
          const norm = extractNormalizedToolCall(msg.content);
          if (!norm) continue;
          const { channel, action, input } = norm;
          const resMsg = msg.toolUseId ? toolResultsByUseId.get(msg.toolUseId) : null;
          const payload = resMsg ? parseToolResultPayload(resMsg.content) : null;
          const compacted = isCompactedToolResult(resMsg, payload);
          if (compacted && ["workflow", "swarm", "subagent"].includes(channel)) continue;
          if (channel === "orca") {
            if (action === "create_workers") {
              const specs = Array.isArray(input.workers) ? input.workers : [];
              const resArr = Array.isArray(payload?.workers) ? payload.workers : Array.isArray(payload?.results) ? payload.results : [];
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
                  role: spec.role || rec.role || spec.label || `\u6210\u5458${i + 1}`,
                  label: spec.label || rec.label || "",
                  title: rec.title
                });
                node.dispatchCount += 1;
                if (tsMs > 0) {
                  node.startedAt = tsMs;
                  node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
                }
                node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
                const brief = spec.initial_task || spec.task || spec.message || "";
                if (brief) node.latestDispatchRaw = brief;
                leadNode.dispatchCount += 1;
                events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(brief), text: brief });
              }
            } else if (action === "create_worker") {
              const rec = extractWorkerRecordFields(payload || {}) || {};
              if (compacted && !rec.sessionId) {
                rec.sessionId = recoverLaunch(input, tsMs, true);
                if (!rec.sessionId) continue;
              }
              if (rec.sessionId || rec.workerId || !(resMsg?.isError || payload?.ok === false)) {
                const node = ensureWorker({
                  sessionId: rec.sessionId,
                  workerId: rec.workerId,
                  role: input.role || rec.role || input.label || "\u6210\u5458",
                  label: input.label || rec.label || "",
                  title: rec.title
                });
                node.dispatchCount += 1;
                if (tsMs > 0) {
                  node.startedAt = tsMs;
                  node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
                }
                node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
                const brief = input.initial_task || input.task || input.message || "";
                if (brief) node.latestDispatchRaw = brief;
                leadNode.dispatchCount += 1;
                events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(brief), text: brief });
              }
            } else if (action === "send_to_worker") {
              const rec = extractWorkerRecordFields(payload || {}) || {};
              const rawTarget = input.target_session_id || payload?.target_session_id || "";
              const wid = rec.workerId || input.worker_id || "";
              const sid = rec.sessionId || aliasToCanonical.get(wid) || (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : "");
              if (!sid && (compacted || !wid)) continue;
              const node = ensureWorker({
                sessionId: sid,
                workerId: wid,
                role: rec.role || parseWorkerTitle(rec.title || payload?.target_title || "").role,
                label: rec.label,
                title: rec.title || payload?.target_title || ""
              });
              const body2 = typeof input.message === "string" ? input.message : "";
              const stamp = flowStamp(body2);
              const isExplicitRework = Boolean(
                stamp?.kind === "return" || needsFixByWorker.get(node.id)
              );
              if (isExplicitRework) {
                node.reworkCount += 1;
                node.reworkReasonRaw = body2;
                needsFixByWorker.delete(node.id);
              }
              node.dispatchCount += 1;
              if (tsMs > 0) {
                node.startedAt = tsMs;
                node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
              if (body2) node.latestDispatchRaw = body2;
              if (resMsg?.isError || payload?.ok === false) {
                node.syntheticPhase = "error";
                node.syntheticOutcome = "failed";
                node.errorText = extractResultText(payload) || "\u6D3E\u5355\u6267\u884C\u5931\u8D25";
              } else {
                node.syntheticPhase = "";
                node.syntheticRuntimeState = "";
                node.syntheticOutcome = null;
                node.lastReviewStatus = null;
              }
              leadNode.dispatchCount += 1;
              events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp, text: body2 });
            } else if (action === "interrupt_worker" || action === "stop_worker" || action === "cancel_worker" || action === "kill_worker") {
              const rec = extractWorkerRecordFields(payload || {}) || {};
              const rawTarget = input.target_session_id || payload?.target_session_id || "";
              const wid = rec.workerId || input.worker_id || "";
              const sid = rec.sessionId || aliasToCanonical.get(wid) || (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : "");
              if (!sid && !wid) continue;
              const node = ensureWorker({
                sessionId: sid,
                workerId: wid,
                role: rec.role || parseWorkerTitle(rec.title || payload?.target_title || "").role,
                label: rec.label,
                title: rec.title || payload?.target_title || ""
              });
              const reasonText = typeof input.reason === "string" ? input.reason : typeof input.message === "string" ? input.message : "";
              if (tsMs > 0) {
                node.lastInterruptAt = Math.max(node.lastInterruptAt || 0, tsMs);
                node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
              }
              if (reasonText) node.interruptReasonRaw = reasonText;
              const isStopOnly = action === "stop_worker" || action === "kill_worker";
              const isCancel = action === "cancel_worker";
              node.syntheticRuntimeState = isStopOnly ? "stopped" : "interrupted";
              node.syntheticOutcome = isCancel ? "cancelled" : "interrupted";
              node.syntheticPhase = isStopOnly ? "stopped" : "interrupted";
              events.push({ kind: "interrupt", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, text: reasonText });
            } else if (action === "archive_worker" || action === "delete_worker" || action === "remove_worker") {
              const rec = extractWorkerRecordFields(payload || {}) || {};
              const rawTarget = input.target_session_id || payload?.target_session_id || "";
              const wid = rec.workerId || input.worker_id || "";
              const sid = rec.sessionId || aliasToCanonical.get(wid) || (isSessionIdLike(rawTarget) ? parseScopedSessionId(rawTarget).rawSessionId : "");
              const existing = sid && nodesMap.get(aliasToCanonical.get(sid) || sid) || wid && nodesMap.get(aliasToCanonical.get(wid) || wid);
              if (existing && !(resMsg?.isError || payload?.ok === false)) {
                existing.archived = true;
              }
            }
          } else if (channel === "session") {
            let sid = sessionTarget(input, payload, sessionIndexMap, scopeInfo);
            if (compacted && !sid && !input.receipt_status) {
              sid = recoverLaunch(input, tsMs);
              if (!sid) continue;
            }
            if (input.receipt_status || upstreamParentIds.has(sid)) continue;
            const wakeKind = String(payload?.wake_kind || payload?.wakeKind || "").toLowerCase();
            const hasInputTarget = Boolean(input.target_session_id || input.session_id || input.sessionId || input.partner_id || input.bot_id || input.recipient);
            const kind = wakeKind === "created" || !hasInputTarget ? "ticket" : "session";
            if (sid && kind === "ticket") createdSessionIds.add(sid);
            if (kind === "session" && isExcludedPeer(sid)) continue;
            const dispatchBody = typeof input.message === "string" ? input.message : typeof input.prompt === "string" ? input.prompt : typeof input.task === "string" ? input.task : "";
            const rawRole = payload?.target_title || payload?.title || input.title || payload?.partner_name || input.partner_name || payload?.target_name || "";
            const fallbackRole = sanitizeHumanText(dispatchBody, 16) || (kind === "ticket" ? "\u72EC\u7ACB\u5DE5\u5355" : "\u8DE8\u4F1A\u8BDD\u534F\u540C");
            const node = ensureWorker({
              sessionId: sid,
              workerId: sid || msg.toolUseId || `${kind}-${events.length + 1}`,
              role: rawRole || fallbackRole,
              label: kind,
              title: payload?.target_title || input.title || rawRole || fallbackRole,
              kind,
              sessionUrl: payload?.sessionUrl || payload?.session_url || ""
            });
            node.dispatchCount += 1;
            if (tsMs > 0) {
              node.startedAt = tsMs;
              node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
            }
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (dispatchBody) node.latestDispatchRaw = dispatchBody;
            if (String(payload?.status || "").toLowerCase() === "archived") node.archived = true;
            if (resMsg?.isError || payload?.ok === false) {
              node.syntheticPhase = "error";
              node.syntheticOutcome = "failed";
              node.errorText = extractResultText(payload) || "\u6D3E\u5355\u6267\u884C\u5931\u8D25";
            } else {
              node.syntheticPhase = compacted ? "" : "running";
              node.syntheticOutcome = null;
              node.lastReviewStatus = null;
            }
            leadNode.dispatchCount += 1;
            events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: flowStamp(dispatchBody), text: dispatchBody });
          } else if (channel === "workflow") {
            const wfId = payload?.workflowId || payload?.taskId || msg.toolUseId || `wf-${events.length + 1}`;
            const desc = typeof input.Description === "string" ? input.Description : typeof input.description === "string" ? input.description : "";
            const node = ensureWorker({
              sessionId: isSessionIdLike(wfId) ? wfId : "",
              workerId: String(wfId),
              role: sanitizeHumanText(desc, 18) || "\u52A8\u6001\u5DE5\u4F5C\u6D41",
              label: "workflow",
              title: desc || "\u52A8\u6001\u5DE5\u4F5C\u6D41",
              kind: "workflow"
            });
            node.dispatchCount += 1;
            if (tsMs > 0) {
              node.startedAt = tsMs;
              node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
            }
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (desc) node.latestDispatchRaw = desc;
            if (!resMsg) {
              node.syntheticPhase = "running";
            } else {
              const resText = extractResultText(payload);
              const st = String(payload?.status || "").toLowerCase();
              const resTs = parseTimestampMs(resMsg.createdAt) || tsMs;
              if (resMsg.isError || payload?.ok === false || st === "failed" || st === "error") {
                node.reportCount += 1;
                if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
                node.syntheticPhase = "error";
                node.syntheticOutcome = "failed";
                node.errorText = resText || "\u5DE5\u4F5C\u6D41\u6267\u884C\u5931\u8D25";
              } else if (payload?.background === true || st === "running" || st === "started") {
                node.syntheticPhase = "running";
                node.syntheticOutcome = null;
              } else {
                node.reportCount += 1;
                if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
                node.syntheticPhase = "done";
                node.syntheticOutcome = "succeeded";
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
            events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: desc });
          } else if (channel === "swarm") {
            const baseName = typeof input.name === "string" && input.name.trim() ? input.name.trim() : "\u8702\u7FA4\u6210\u5458";
            const brief = typeof input.brief === "string" ? input.brief : "";
            const tasks = Array.isArray(input.tasks) && input.tasks.length > 0 ? input.tasks : null;
            const count = tasks ? tasks.length : Math.max(1, Math.min(12, Number(input.n || 1)));
            const resList = Array.isArray(payload?.workers) ? payload.workers : Array.isArray(payload?.members) ? payload.members : [];
            for (let i = 0; i < count; i++) {
              const shardName = count > 1 ? `${baseName}-${i + 1}` : baseName;
              const rec = extractWorkerRecordFields(resList[i] || (count === 1 ? payload : {}) || {}) || {};
              const sliceBrief = tasks ? `${brief}
${String(tasks[i] || "")}`.trim() : brief;
              const node = ensureWorker({
                sessionId: rec.sessionId,
                workerId: rec.workerId || `${msg.toolUseId || "swarm"}-${shardName}`,
                role: rec.role || shardName,
                label: shardName,
                title: rec.title || shardName,
                kind: "swarm"
              });
              node.dispatchCount += 1;
              if (tsMs > 0) {
                node.startedAt = tsMs;
                node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
              }
              node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
              if (sliceBrief) node.latestDispatchRaw = sliceBrief;
              if (resMsg?.isError || payload?.ok === false) {
                node.syntheticPhase = "error";
                node.errorText = extractResultText(payload) || "\u62C9\u8D77\u8702\u7FA4\u5931\u8D25";
              } else {
                node.syntheticPhase = "running";
              }
              leadNode.dispatchCount += 1;
              events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: sliceBrief });
            }
          } else if (channel === "subagent") {
            const subId = payload?.conversationId || payload?.sessionId || payload?.agentId || input.Recipient || input.conversationId || msg.toolUseId || `sub-${events.length + 1}`;
            const role = input.Role || input.TypeName || input.subagent_type || input.description || "\u5B50\u4EFB\u52A1";
            const prompt = input.Prompt || input.Message || input.prompt || input.description || "";
            const node = ensureWorker({
              sessionId: isSessionIdLike(subId) ? subId : "",
              workerId: String(subId),
              role,
              label: input.TypeName || "subagent",
              kind: "subagent"
            });
            node.dispatchCount += 1;
            if (tsMs > 0) {
              node.startedAt = tsMs;
              node.lastDispatchAt = Math.max(node.lastDispatchAt, tsMs);
            }
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (prompt) node.latestDispatchRaw = prompt;
            if (!resMsg) {
              node.syntheticPhase = "running";
            } else {
              const resText = extractResultText(payload);
              const st = String(payload?.status || "").toLowerCase();
              const resTs = parseTimestampMs(resMsg.createdAt) || tsMs;
              const isExplicitDone = st === "done" || st === "completed" || st === "finished" || payload?.done === true;
              const isExplicitRunning = st === "started" || st === "running" || st === "queued" || st === "pending" || payload?.background === true;
              const isAsyncLaunchTool = action === "invoke_subagent" || action === "spawn_agent";
              const looksLikeLaunchAck = isAsyncLaunchTool && !isExplicitDone && (isExplicitRunning || !resText || resText.length < 18 || /^(?:subagent|agent)\s+(?:started|launched|invoked|running)/i.test(resText));
              if (resMsg.isError || payload?.ok === false || st === "failed" || st === "error") {
                node.reportCount += 1;
                if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
                node.syntheticPhase = "error";
                node.syntheticOutcome = "failed";
                node.errorText = resText || "\u5B50\u4EFB\u52A1\u6267\u884C\u5931\u8D25";
              } else if (!looksLikeLaunchAck) {
                node.reportCount += 1;
                if (resTs > 0) node.lastReportAt = Math.max(node.lastReportAt, resTs);
                node.syntheticPhase = "done";
                node.syntheticOutcome = "succeeded";
                if (resText) {
                  node.latestOutputRaw = resText;
                  for (const dp of extractDocPathsFromText(resText, workingDir)) {
                    if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
                  }
                }
                node.lastActivityAt = Math.max(node.lastActivityAt, resTs);
              } else {
                node.syntheticPhase = "running";
              }
            }
            leadNode.dispatchCount += 1;
            events.push({ kind: "dispatch", fromId: leadNode.id, toId: node.id, workerId: node.id, tsMs, stamp: null, text: prompt });
          }
        } else if (msg.role === "user") {
          const reports = extractWorkerReportInfos(msg);
          for (const rep of reports) {
            if (upstreamParentIds.has(rep.senderSessionId)) continue;
            if (rep.reportKind === "session") {
              const partner = !rep.senderSessionId && partnerOfMessage(msg, sessionIndexMap, scopeInfo);
              const sid = rep.senderSessionId || partner?.rawId || parseScopedSessionId(partner?.id).rawSessionId;
              if (isExcludedPeer(sid)) continue;
              if (upstreamParentIds.has(sid) || !sid && upstream?.title && companionKey(rep.senderLabel) === companionKey(upstream.title)) continue;
              const known = sid ? nodesMap.get(sid) : null;
              const matched = !sid && rep.senderLabel && [...nodesMap.values()].find((n) => n.dispatchCount && companionKey(n.role) === companionKey(rep.senderLabel));
              if (!rep.hasReceipt && !known?.dispatchCount && !matched) continue;
              rep.senderSessionId = sid || matched?.rawSessionId || "";
            }
            const node = ensureWorker({
              sessionId: rep.senderSessionId,
              workerId: rep.workerId,
              role: rep.senderLabel || (rep.reportKind === "session" ? "\u72EC\u7ACB\u5DE5\u5355" : "\u6210\u5458"),
              kind: rep.reportKind || "worker"
            });
            const rStatus = rep.blocked ? "blocked" : classifyReportStatus(rep.text, rep.failed, rep.receiptStatus, rep.reviewStatus);
            const revStatus = classifyReportReview(rep.text, rep.receiptStatus, rep.reviewStatus);
            const explicitRevStatus = classifyReportReview("", rep.receiptStatus, rep.reviewStatus);
            node.reportCount += 1;
            node.lastReportStatus = rStatus;
            node.lastReviewStatus = revStatus;
            node.lastExplicitReviewStatus = explicitRevStatus;
            node.latestOutputRaw = rep.text;
            if (tsMs > 0) node.lastReportAt = Math.max(node.lastReportAt, tsMs);
            node.lastActivityAt = Math.max(node.lastActivityAt, tsMs);
            if (rStatus === "error") {
              node.syntheticPhase = "error";
              node.syntheticOutcome = "failed";
              node.errorText = rep.text;
            } else if (rStatus === "cancelled") {
              node.syntheticPhase = "interrupted";
              node.syntheticRuntimeState = "interrupted";
              node.syntheticOutcome = "cancelled";
            } else if (rStatus === "interrupted") {
              node.syntheticPhase = "interrupted";
              node.syntheticRuntimeState = "interrupted";
              node.syntheticOutcome = "interrupted";
            } else if (rStatus === "blocked") {
              node.syntheticPhase = "waiting";
              node.syntheticOutcome = null;
            } else if (rStatus === "needs_fix" || rStatus === "rejected") {
              node.syntheticPhase = "needs_fix";
              node.syntheticOutcome = "succeeded";
            } else {
              node.syntheticPhase = "done";
              node.syntheticOutcome = "succeeded";
              node.errorText = "";
            }
            for (const dp of extractDocPathsFromText(rep.text, workingDir)) {
              if (!node.docPaths.includes(dp)) node.docPaths.push(dp);
            }
            if (rStatus === "needs_fix" || rStatus === "rejected") {
              needsFixByWorker.set(node.id, rep.text);
            } else if (rStatus === "ok") {
              needsFixByWorker.delete(node.id);
            }
            leadNode.reportCount += 1;
            events.push({ kind: "report", fromId: node.id, toId: leadNode.id, workerId: node.id, tsMs, stamp: rep.stamp, text: rep.text, status: rStatus, reviewStatus: revStatus });
          }
        }
      }
      if (Array.isArray(injectedChildren) && injectedChildren.length > 0) {
        for (const ch of injectedChildren) {
          if (!ch || !ch.rawId || upstreamParentIds.has(ch.rawId) || isExcludedPeer(ch.rawId)) continue;
          const parsedT = parseWorkerTitle(ch.title || "");
          const existingMeta = knownMetaBySid.get(ch.rawId) || {};
          if (ch.model && !existingMeta.model) {
            knownMetaBySid.set(ch.rawId, { ...existingMeta, sessionId: ch.rawId, model: ch.model, title: ch.title || existingMeta.title || "" });
          }
          const existingNode = nodesMap.get(resolveCanonical(ch.rawId, ch.rawId, "", "", ch.kind || "worker"));
          const node = ensureWorker({
            sessionId: ch.id,
            workerId: ch.rawId,
            role: parsedT.role || ch.title || (ch.kind === "worker" ? "\u534F\u540C\u6210\u5458" : "\u72EC\u7ACB\u5DE5\u5355"),
            label: parsedT.label || "",
            title: ch.title || parsedT.role || "",
            kind: ch.kind === "worker" || !existingNode ? ch.kind || "worker" : existingNode.kind,
            sessionUrl: ch.sessionUrl || ""
          });
          if (node.dispatchCount === 0) node.dispatchCount = 1;
          const chTs = parseTimestampMs(ch.lastActivityAt || "");
          if (chTs > node.lastActivityAt) node.lastActivityAt = chTs;
          if (!node.startedAt && chTs > 0) node.startedAt = chTs;
        }
      }
      const returnPairs = /* @__PURE__ */ new Map();
      for (const ev of events) {
        if (!ev.stamp || !ev.stamp.ref || ev.stamp.kind !== "return" || !ev.workerId) continue;
        const key2 = `${ev.stamp.feature}::${ev.stamp.ref}`;
        if (!returnPairs.has(key2)) returnPairs.set(key2, { fromIds: /* @__PURE__ */ new Set(), toIds: /* @__PURE__ */ new Set() });
        const bucket = returnPairs.get(key2);
        if (ev.kind === "report") bucket.fromIds.add(ev.workerId);
        if (ev.kind === "dispatch") bucket.toIds.add(ev.workerId);
      }
      const roleLinksMap = /* @__PURE__ */ new Map();
      for (const bucket of returnPairs.values()) {
        if (bucket.fromIds.size === 1 && bucket.toIds.size === 1) {
          const fromId = [...bucket.fromIds][0];
          const toId = [...bucket.toIds][0];
          if (fromId !== toId && nodesMap.has(fromId) && nodesMap.has(toId)) {
            const lk = `${fromId}->${toId}`;
            const prev = roleLinksMap.get(lk) || { id: lk, kind: "return", fromId, toId, count: 0 };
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
      const workers = [];
      const wrappedWorkers = [];
      const allDownstreamIds = /* @__PURE__ */ new Set();
      for (const node of nodesMap.values()) {
        if (node.kind === "lead" || upstreamParentIds.has(node.rawSessionId)) continue;
        if (node.kind === "session" && isExcludedPeer(node.rawSessionId)) continue;
        if (node.rawSessionId) allDownstreamIds.add(node.rawSessionId);
        const idxMeta = sessionIndexMap ? sessionIndexMap.get(node.sessionId) || null : null;
        const dg = node.sessionId ? digestsBySession.get(node.sessionId) : null;
        const localRaw = !scopeInfo.isRemote ? node.rawSessionId : null;
        const liveSt = localRaw ? liveTaskState.get(localRaw) || null : null;
        const liveTool = localRaw ? liveToolActivity.get(localRaw) || null : null;
        const liveTrail = localRaw ? liveWorkerTrail.get(localRaw) || null : null;
        const histAct = node.sessionId ? workerActBySession.get(node.sessionId) || null : null;
        if (viewerScope && (node.sessionId === viewerScope.scopedId || node.rawSessionId && node.rawSessionId === viewerScope.rawSessionId || node.id === viewerScope.rawSessionId)) {
          node.isCurrentSession = true;
        }
        const genericNames = /* @__PURE__ */ new Set(["\u6210\u5458", "Worker", "\u72EC\u7ACB\u5DE5\u5355", "\u8DE8\u4F1A\u8BDD\u534F\u540C", "\u5B50\u4EFB\u52A1"]);
        if (idxMeta) {
          node.sessionIndexMatched = true;
          node.queuedCount = idxMeta.queuedCount || 0;
          if (isCompanionRoot(idxMeta)) {
            node.isCanonicalCompanion = true;
          }
          const parsedIdx = parseWorkerTitle(idxMeta.title || "");
          if (parsedIdx.role && genericNames.has(node.role)) {
            node.role = clipChars(sanitizeHumanText(parsedIdx.role, 22) || parsedIdx.role, 18);
            node.stage = classifyNodeStage(node);
          }
          if (idxMeta.title && (!node.title || genericNames.has(node.title))) node.title = idxMeta.title;
          if (idxMeta.archived) node.archived = true;
          if (idxMeta.sessionUrl && !node.sessionUrl) node.sessionUrl = idxMeta.sessionUrl;
          const idxTs = parseTimestampMs(idxMeta.lastActivityAt || "");
          if (idxTs > node.lastActivityAt) node.lastActivityAt = idxTs;
        }
        if (dg) {
          if (isCompanionRoot(dg)) {
            node.isCanonicalCompanion = true;
          }
          const parsed = parseWorkerTitle(dg.title || "");
          if (parsed.role && genericNames.has(node.role)) {
            node.role = clipChars(sanitizeHumanText(parsed.role, 22) || parsed.role, 18);
            node.stage = classifyNodeStage(node);
          }
          if (dg.title) node.title = dg.title;
          if (String(dg.status || "").toLowerCase() === "archived" || dg.archived === true) {
            node.archived = true;
          }
          node.queuedCount = Number(dg.queued_count ?? dg.queuedCount ?? node.queuedCount ?? 0);
          if (dg.error) node.errorText = typeof dg.error === "string" ? dg.error : dg.error.message || "";
          if (dg.sessionUrl) node.sessionUrl = dg.sessionUrl;
          const dgTs = parseTimestampMs(dg.lastActivityAt || dg.updatedAt || "");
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
        if (isOrcaMember(dg) || isOrcaMember(idxMeta)) node.kind = "worker";
        if (node.kind === "worker") {
          const original = [dg?.title, idxMeta?.rawTitle, idxMeta?.title, node.title].find((title) => {
            const { role, label } = parseWorkerTitle(title);
            return label && label !== role;
          });
          if (original) {
            Object.assign(node, parseWorkerTitle(original), { title: original });
            node.stage = classifyNodeStage(node);
          }
        }
        const resolvedOrcaRole = String(dg?.orcaRole || idxMeta?.orcaRole || node.orcaRole || "").toLowerCase();
        if (resolvedOrcaRole) node.orcaRole = resolvedOrcaRole;
        node.isNestedOrcaLead = Boolean(resolvedOrcaRole === "lead" && !node.isCanonicalCompanion);
        const liveRawPhase = !node.archived && liveSt?.state ? extractExplicitPhaseFromRecord(liveSt.state) : "";
        const digestRawPhase = extractExplicitPhaseFromRecord(dg);
        const indexRawPhase = extractExplicitPhaseFromRecord(idxMeta);
        const recordedPhase = digestRawPhase || indexRawPhase;
        const rawRuntime = liveRawPhase || recordedPhase;
        const latestTerminalTs = Math.max(Number(node.lastReportAt || 0), Number(node.lastInterruptAt || 0));
        const interruptedAfterDispatch = Number(node.lastInterruptAt || 0) > 0 && Number(node.lastInterruptAt || 0) >= Number(node.lastDispatchAt || 0) && Number(node.lastInterruptAt || 0) >= Number(node.lastReportAt || 0);
        const awaitingFollowUp = !node.archived && Number(node.lastDispatchAt || 0) > Number(node.lastReportAt || 0) && Number(node.lastDispatchAt || 0) > Number(node.lastInterruptAt || 0);
        const liveStartedNewTurn = Boolean(
          !node.archived && (liveRawPhase === "running" || liveTool && liveTool.inFlight || liveSt?.lastRunStartedAt && liveSt.lastRunStartedAt > latestTerminalTs)
        );
        node.pendingQuestion = node.archived ? "" : extractPendingQuestion(dg, liveSt);
        const nodeCompIds = extractCompanionIdsFromMeta(idxMeta, dg);
        const nodeCompNames = [idxMeta?.companionName, idxMeta?.title, dg?.title, node.role, node.title].filter(Boolean);
        const directComp = !node.archived && (node.isCanonicalCompanion || nodeCompIds.length > 0) ? findCompanionMatch(nodeCompIds, nodeCompNames) : null;
        const leadComp = !node.archived ? findCompanionMatch(
          extractCompanionIdsFromMeta(leadIndex, leadDigest),
          [leadIndex?.companionName, leadIndex?.title, leadDigest?.title, leadNode?.title].filter(Boolean)
        ) : null;
        let outcome = null;
        let reviewStatus = null;
        let runtimeState = "idle";
        if (interruptedAfterDispatch) {
          outcome = node.syntheticOutcome || "interrupted";
        } else if (awaitingFollowUp) {
          outcome = node.syntheticOutcome === "failed" ? "failed" : null;
        } else if (node.syntheticOutcome) {
          outcome = node.syntheticOutcome;
        } else if (node.lastReportStatus === "error") {
          outcome = "failed";
        } else if (node.lastReportStatus === "cancelled") {
          outcome = "cancelled";
        } else if (node.lastReportStatus === "interrupted") {
          outcome = "interrupted";
        } else if (node.reportCount > 0 && node.lastReportStatus !== "blocked") {
          outcome = "succeeded";
        }
        const explicitRecordReview = (!node.archived ? extractExplicitReviewStatusFromRecord(liveSt?.state) : "") || extractExplicitReviewStatusFromRecord(dg) || extractExplicitReviewStatusFromRecord(idxMeta) || "";
        const hasExplicitNeedsFix = explicitRecordReview === "needs_fix" || explicitRecordReview === "rejected" || node.lastExplicitReviewStatus === "needs_fix" || node.lastExplicitReviewStatus === "rejected";
        const liveStickyReview = !node.archived && liveSt?.stickyReviewStatus && !(Number(node.lastDispatchAt || 0) > Number(liveSt.stickyReviewAt || 0)) && !(Number(node.lastReportAt || 0) > Number(liveSt.stickyReviewAt || 0) && node.lastReportStatus === "ok") ? liveSt.stickyReviewStatus : "";
        if (!awaitingFollowUp && !liveStartedNewTurn && !interruptedAfterDispatch) {
          if (node.archived && !hasExplicitNeedsFix && (outcome === "succeeded" || rawRuntime === "done" || !node.lastReportStatus || ["ok", "needs_fix", "rejected"].includes(node.lastReportStatus))) {
            reviewStatus = explicitRecordReview || (node.lastReviewStatus === "passed" ? "passed" : null);
          } else {
            reviewStatus = explicitRecordReview || liveStickyReview || node.lastReviewStatus || (rawRuntime === "needs_fix" ? "needs_fix" : null);
          }
        }
        const explicitDigestOutcome = normalizeExplicitOutcome(dg?.outcome || dg?.resultStatus || (dg?.error ? "failed" : ""));
        const liveStickyOutcome = !node.archived && liveSt?.stickyOutcome && !(Number(node.lastDispatchAt || 0) > Number(liveSt.stickyOutcomeAt || 0)) && !(Number(node.lastReportAt || 0) > Number(liveSt.stickyOutcomeAt || 0) && node.lastReportStatus === "ok") ? liveSt.stickyOutcome : null;
        if (rawRuntime === "error" || liveStickyOutcome === "failed" || explicitDigestOutcome === "failed") {
          outcome = "failed";
        } else if (rawRuntime === "interrupted" || liveStickyOutcome === "interrupted" || liveStickyOutcome === "cancelled") {
          outcome = liveStickyOutcome || explicitDigestOutcome || (outcome === "cancelled" ? "cancelled" : "interrupted");
        } else if (liveStartedNewTurn && rawRuntime === "running") {
          outcome = null;
        } else if (rawRuntime === "done" && outcome !== "failed" && outcome !== "interrupted" && outcome !== "cancelled") {
          outcome = "succeeded";
        } else if (liveRawPhase === "done") {
          outcome = "succeeded";
        }
        let nodePendingInteractions = [];
        if (node.archived) {
          node.queuedCount = 0;
          node.liveToolHuman = null;
          node.pendingQuestion = "";
          nodePendingInteractions = [];
          if (outcome === "failed") {
            runtimeState = "stopped";
            node.phase = "error";
          } else if (outcome === "interrupted" || outcome === "cancelled") {
            runtimeState = "interrupted";
            node.phase = "interrupted";
          } else {
            outcome = outcome || "succeeded";
            runtimeState = "idle";
            node.phase = hasExplicitNeedsFix ? "needs_fix" : "done";
          }
        } else {
          if (directComp && directComp.interactions.length > 0) {
            nodePendingInteractions = formatPendingInteractionsForCompanion(directComp);
          }
          const isExplicitWaiting = rawRuntime === "waiting" || nodePendingInteractions.length > 0 && outcome !== "failed" && rawRuntime !== "stopped" && rawRuntime !== "interrupted" || node.lastReportStatus === "blocked" && !["running", "queued", "error", "stopped", "interrupted"].includes(rawRuntime);
          if (isExplicitWaiting) {
            runtimeState = "waiting";
            node.phase = "waiting";
          } else if (rawRuntime === "running" || liveTool && liveTool.inFlight && !["stopped", "interrupted", "error"].includes(rawRuntime)) {
            runtimeState = "running";
            node.phase = "running";
          } else if (rawRuntime === "interrupted" || interruptedAfterDispatch || outcome === "interrupted" || outcome === "cancelled") {
            runtimeState = node.syntheticRuntimeState === "stopped" ? "stopped" : "interrupted";
            outcome = outcome || "interrupted";
            node.phase = runtimeState === "stopped" ? "stopped" : "interrupted";
          } else if (rawRuntime === "stopped" || node.syntheticRuntimeState === "stopped" || node.syntheticPhase === "stopped") {
            runtimeState = "stopped";
            node.phase = outcome === "failed" ? "error" : "stopped";
          } else if (rawRuntime === "error" || outcome === "failed") {
            runtimeState = rawRuntime === "stopped" ? "stopped" : "idle";
            outcome = "failed";
            node.phase = "error";
          } else if (rawRuntime === "queued" || Number(node.queuedCount || 0) > 0) {
            runtimeState = "queued";
            node.phase = "queued";
          } else if (rawRuntime === "needs_fix" || reviewStatus === "needs_fix" || reviewStatus === "rejected") {
            runtimeState = "idle";
            outcome = outcome || "succeeded";
            reviewStatus = reviewStatus || "needs_fix";
            node.phase = "needs_fix";
          } else if (rawRuntime === "done") {
            runtimeState = "idle";
            outcome = "succeeded";
            node.phase = "done";
          } else if (awaitingFollowUp && (node.reportCount > 0 || node.syntheticPhase === "running")) {
            runtimeState = "running";
            outcome = null;
            node.phase = "running";
          } else if (node.reportCount > 0) {
            runtimeState = "idle";
            outcome = outcome || "succeeded";
            node.phase = "done";
          } else if (!rawRuntime && node.syntheticPhase) {
            node.phase = node.syntheticPhase;
            runtimeState = node.phase === "running" ? "running" : "idle";
          } else {
            runtimeState = "idle";
            node.phase = "idle";
          }
          if (nodePendingInteractions.length === 0 && leadComp && leadComp.interactions.length > 0 && node.phase === "waiting") {
            nodePendingInteractions = formatPendingInteractionsForCompanion(leadComp);
          }
          if (nodePendingInteractions.length > 0 && node.phase !== "error" && node.phase !== "stopped" && node.phase !== "interrupted") {
            runtimeState = "waiting";
            node.phase = "waiting";
          }
          if (liveTool && liveTool.inFlight && node.phase === "running") {
            node.liveToolHuman = liveTool.human;
          } else if (histAct?.latestTool && node.phase === "running") {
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
            kind: t.error ? "error" : "tool",
            label: t.label || "step",
            text: t.human?.detail || "",
            raw: t.raw || ""
          }));
          node.rawLogs = [...node.rawLogs, ...recentTrail].slice(-8);
        }
        node.relatedDocPath = node.docPaths[0] || null;
        node.shortStatus = buildNodeShortStatus(node, locale);
        node.cardSummary = buildNodeCardSummary(node, locale);
        node.humanSummary = buildNodeHumanSummary(node, locale);
        node.reworkSummary = node.reworkReasonRaw ? sanitizeHumanText(node.reworkReasonRaw, 88) : "";
        const histRounds = node.isCanonicalCompanion ? 0 : roundsBySession.get(node.sessionId) ?? histAct?.userTurnCount ?? 0;
        const roundCount = Math.max(1, node.dispatchCount || 0, histRounds);
        const roundCountAtLeast = Boolean(
          !node.isCanonicalCompanion && (roundsAtLeastBySession.get(node.sessionId) || histAct && !histAct.complete && !roundsBySession.has(node.sessionId))
        );
        const wrappedUp = isNodeWrappedUp(node, { lastRealUserTurnAt, nowMs, protectedIds: protectedAncestorIds });
        const isUnarchivedIndependent = !node.archived && (node.kind === "ticket" || node.kind === "session" && Boolean(node.sessionIndexMatched) && !node.isCanonicalCompanion);
        const needsWrapUp = !wrappedUp && isUnarchivedIndependent && !node.isNestedOrcaLead && !awaitingFollowUp && !node.queuedCount && node.phase === "done" && node.outcome !== "failed" && node.reviewStatus !== "needs_fix" && node.reviewStatus !== "rejected" && !["blocked", "needs_fix", "rejected", "error"].includes(node.lastReportStatus);
        const hasReportSummary = Boolean(node.latestOutputRaw && node.latestOutputRaw.trim().length >= 8);
        if (wrappedUp) {
          wrappedWorkers.push({
            id: node.id,
            sessionId: node.sessionId,
            rawSessionId: node.rawSessionId,
            kind: node.kind,
            role: node.role,
            label: node.label,
            title: node.title,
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
            wrappedUp: true
          });
          continue;
        }
        const rawModel = dg?.current_route?.model || dg?.currentRoute?.model || dg?.model || idxMeta?.model || (node.rawSessionId ? knownMetaBySid.get(node.rawSessionId)?.model : "") || "";
        const modelDisplay = formatModelDisplay(rawModel);
        workers.push({
          id: node.id,
          sessionId: node.sessionId,
          rawSessionId: node.rawSessionId,
          kind: node.kind,
          stage: node.stage,
          role: node.role,
          label: node.label,
          title: node.title,
          phase: node.phase,
          runtimeState: node.runtimeState,
          outcome: node.outcome,
          reviewStatus: node.reviewStatus,
          modelDisplay,
          orcaRole: node.orcaRole || "",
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
          pendingQuestion: node.pendingQuestion || "",
          pendingInteractions: nodePendingInteractions,
          relatedDocPath: node.relatedDocPath,
          docPaths: node.docPaths.slice(0, 4),
          sessionUrl: buildSessionUrl(node.sessionId, scopeInfo.deviceId, dg?.sessionUrl, idxMeta?.sessionUrl, node.sessionUrl),
          rawLogs: node.rawLogs,
          startedAt: node.startedAt || node.lastActivityAt || 0,
          lastActivityAt: node.lastActivityAt
        });
      }
      wrappedWorkers.sort((a, b) => (b.lastActivityAt || 0) - (a.lastActivityAt || 0));
      const leadCompObj = findCompanionMatch(
        extractCompanionIdsFromMeta(leadIndex, leadDigest),
        [leadIndex?.companionName, leadIndex?.title, leadDigest?.title, leadNode?.title].filter(Boolean)
      );
      const workerClaimedRefs = new Set(workers.flatMap((w) => (w.pendingInteractions || []).map((x) => x.ref)));
      const leadPendingInteractions = leadCompObj ? formatPendingInteractionsForCompanion(leadCompObj).filter((x) => !workerClaimedRefs.has(x.ref) || leadNode.phase === "waiting") : [];
      const leadPendingQuestion = extractPendingQuestion(leadDigest, leadLive);
      if (leadPendingInteractions.length > 0 && leadNode.phase !== "error") {
        leadNode.phase = "waiting";
      }
      const runningWorkers = workers.filter((w) => !w.archived && w.phase === "running").length;
      const queuedWorkers = workers.filter((w) => !w.archived && w.phase === "queued").length;
      const waitingWorkers = workers.filter((w) => !w.archived && w.phase === "waiting").length;
      const needsFixWorkers = workers.filter((w) => !w.archived && (w.phase === "needs_fix" || w.reviewStatus === "needs_fix" || w.reviewStatus === "rejected")).length;
      const failedWorkers = workers.filter((w) => w.phase === "error" || w.outcome === "failed").length;
      const interruptedWorkers = workers.filter((w) => w.phase === "interrupted" || w.phase === "stopped").length;
      const needsWrapCount = workers.filter((w) => w.needsWrapUp).length;
      const doneWorkers = workers.filter((w) => w.phase === "done" && w.outcome !== "failed" && w.outcome !== "cancelled" && w.outcome !== "interrupted" && w.reviewStatus !== "needs_fix" && w.reviewStatus !== "rejected").length;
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
      leadNode.runtimeState = ["running", "waiting", "stopped", "interrupted", "queued"].includes(leadNode.phase) ? leadNode.phase : "idle";
      leadNode.outcome = leadNode.phase === "error" ? "failed" : leadNode.phase === "interrupted" ? "interrupted" : leadNode.phase === "done" ? "succeeded" : null;
      leadNode.reviewStatus = null;
      leadNode.shortStatus = buildNodeShortStatus(leadNode, locale);
      leadNode.cardSummary = leadNode.shortStatus;
      leadNode.humanSummary = buildNodeHumanSummary(leadNode, locale);
      const windowHumanRounds = messages.filter(upstream ? isDispatchTurn : isRealHumanUserMessage).length;
      const leadRoundCount = Math.max(1, windowHumanRounds, Number(leadRoundMeta?.minRounds || 0));
      const leadRoundCountAtLeast = Boolean(leadRoundMeta?.atLeast);
      return {
        lead: {
          id: leadNode.id,
          sessionId: leadNode.sessionId,
          kind: "lead",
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
          wrappedCount: wrappedWorkers.length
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
          reworkTotal
        }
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
      const eventSid = [
        data.sessionId,
        data.session_id,
        data.companionSessionId,
        data.companion_session_id,
        data.taskId,
        data.task_id,
        data.id
      ].find((v) => typeof v === "string" && v.trim())?.trim() || "";
      if (msg.name === "did-session-switched") {
        const nextSid = eventSid;
        const nextDir = String(data.workdir || data.workingDir || data.working_dir || "").trim();
        if (nextSid && !data.deviceId) updateForegroundSession(nextSid, nextDir);
        return;
      }
      if (msg.name === "did-session-updated") {
        const updSid = eventSid;
        const updDir = String(data.workdir || data.workingDir || data.working_dir || "").trim();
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
      const sid = parseScopedSessionId(data.sessionId || data.session_id || "").rawSessionId;
      if (!sid) return;
      if (msg.name === "did-tool-execution") {
        touchSessionEventWithRelated(sid, data);
        const eventType = data.eventType || "";
        const payload = data.payload || {};
        const rawName = payload.mcpToolName || payload.toolName || payload.name || "";
        const toolKey = shortToolKey(rawName);
        const now = getNow();
        if (eventType === "tool_use" && rawName) {
          const human = humanizeToolAction(rawName, toolInput(payload));
          liveToolActivity.set(sid, { toolName: toolKey, human, inFlight: true, updatedAt: now });
          const trail = liveWorkerTrail.get(sid) || [];
          trail.push({ label: toolKey, human, raw: rawName, tsMs: now, error: false });
          if (trail.length > 8) trail.splice(0, trail.length - 8);
          liveWorkerTrail.set(sid, trail);
        } else if (eventType === "tool_result" || eventType === "tool_result_full" || eventType === "error") {
          const prev = liveToolActivity.get(sid);
          if (prev) liveToolActivity.set(sid, { ...prev, inFlight: false, updatedAt: now });
        }
        const wrappedName = typeof payload?.input?.name === "string" ? payload.input.name.trim() : "";
        const isCollabTool = ORCA_ACTIONS.has(toolKey) || SUBAGENT_ACTIONS.has(toolKey) || toolKey === "send_to_session" || toolKey === "run_workflow" || toolKey === "swarm" || wrappedName === "send_to_session" || ORCA_ACTIONS.has(wrappedName) || /cindy_orca|subagent|send_to_session|run_workflow/i.test(rawName);
        bumpFeedRevision(sid);
        if (isCollabTool) {
          workerActCache.delete(sid);
          if (eventType !== "tool_use") invalidateIndex();
        }
        bumpRelatedLeads(sid, isCollabTool);
        return;
      }
      if (msg.name === "did-session-archived") {
        touchSessionEventWithRelated(sid, data);
        liveTaskState.delete(sid);
        liveToolActivity.delete(sid);
        activity.clear(sid);
        digestCache.delete(sid);
        workerActCache.delete(sid);
        invalidateIndex();
        bumpFeedRevision(sid);
        bumpRelatedLeads(sid, false);
        return;
      }
      if (msg.name === "did-task-state-changed") {
        touchSessionEventWithRelated(sid, data);
        const stateArchived = Boolean(
          data.state && typeof data.state === "object" && (data.state.archived === true || ["archived", "deleted"].includes(String(data.state.status || "").toLowerCase()))
        );
        if (data.state && typeof data.state === "object" && ("archived" in data.state || "status" in data.state || "deleted" in data.state)) invalidateIndex();
        const now = getNow();
        const ph = stateArchived ? "done" : normalizePhase("", { state: data.state });
        if (stateArchived) {
          liveTaskState.delete(sid);
          liveToolActivity.delete(sid);
          activity.clear(sid);
        } else {
          const prevLive = liveTaskState.get(sid);
          let stickyOutcome = prevLive?.stickyOutcome || null;
          let stickyOutcomeAt = prevLive?.stickyOutcomeAt || 0;
          let stickyReviewStatus = prevLive?.stickyReviewStatus || null;
          let stickyReviewAt = prevLive?.stickyReviewAt || 0;
          let lastRunStartedAt = prevLive?.lastRunStartedAt || 0;
          if (ph === "error") {
            stickyOutcome = "failed";
            stickyOutcomeAt = now;
          } else if (ph === "interrupted") {
            const rawP = String(data.state?.activity?.phase || data.state?.phase || data.state?.status || "").toLowerCase();
            stickyOutcome = rawP === "cancelled" || rawP === "canceled" ? "cancelled" : "interrupted";
            stickyOutcomeAt = now;
          } else if (ph === "needs_fix") {
            stickyReviewStatus = extractExplicitReviewStatusFromRecord(data.state) || "needs_fix";
            stickyReviewAt = now;
          } else if (ph === "running") {
            stickyOutcome = null;
            stickyOutcomeAt = 0;
            stickyReviewStatus = null;
            stickyReviewAt = 0;
            lastRunStartedAt = now;
          } else if (ph === "done") {
            stickyOutcome = null;
            stickyOutcomeAt = 0;
            stickyReviewStatus = null;
            stickyReviewAt = 0;
          }
          liveTaskState.set(sid, {
            state: data.state || null,
            updatedAt: now,
            stickyOutcome,
            stickyOutcomeAt,
            stickyReviewStatus,
            stickyReviewAt,
            lastRunStartedAt
          });
        }
        digestCache.delete(sid);
        if (ph !== "running") {
          const prev = liveToolActivity.get(sid);
          if (prev && prev.inFlight) liveToolActivity.set(sid, { ...prev, inFlight: false, updatedAt: now });
        }
        bumpFeedRevision(sid);
        bumpRelatedLeads(sid, ["done", "error", "interrupted", "stopped", "needs_fix"].includes(ph));
        return;
      }
      if (msg.name === "did-message-created") {
        touchSessionEventWithRelated(sid, data);
        activity.message(sid, data);
        digestCache.delete(sid);
        workerActCache.delete(sid);
        if (!data.role || data.role === "user") {
          roundsBySession.delete(sid);
          roundsAtLeastBySession.delete(sid);
        }
        bumpFeedRevision(sid);
        bumpRelatedLeads(sid, true);
      }
    }
    async function countTurns(sid, activity2, force) {
      if (!force && !parseScopedSessionId(sid).isRemote && roundsBySession.has(sid)) return;
      const rev = revisionFor(sid);
      if (activity2?.complete) {
        roundsBySession.set(sid, Math.max(roundsBySession.get(sid) || 0, activity2.userTurnCount));
        roundsAtLeastBySession.set(sid, false);
        return;
      }
      const seen = /* @__PURE__ */ new Set(), inputs = /* @__PURE__ */ new Set();
      let cursor, pages = 0, truncated = false;
      try {
        do {
          pages += 1;
          const r = await hostCall("cindy_helper", "get_chat_history", {
            session_ids: [sid],
            roles: ["user"],
            order: "desc",
            limit: 200,
            include_rewound: false,
            include_full_history: false,
            ...cursor ? { cursor } : {}
          });
          if (!r.ok || !Array.isArray(r.data?.messages) || rev !== revisionFor(sid)) {
            truncated = true;
            break;
          }
          for (const m of r.data.messages) {
            if (isDispatchTurn(m)) inputs.add(m.id || m.clientId || m);
          }
          const hasMore = r.data.hasMore !== false;
          cursor = hasMore ? r.data.nextCursor || null : null;
          if (hasMore && !cursor) {
            truncated = true;
            break;
          }
          if (cursor && (seen.has(cursor) || pages >= MAX_TURN_COUNT_PAGES)) {
            truncated = true;
            break;
          }
          if (cursor) seen.add(cursor);
        } while (cursor);
        const prevMax = roundsBySession.get(sid) || 0;
        roundsBySession.set(sid, Math.max(prevMax, inputs.size, activity2?.userTurnCount || 0));
        roundsAtLeastBySession.set(sid, truncated);
      } catch {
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
        total: 0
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
      idle: 0
    };
    function resolveSubtreeAggregatePhase(dc) {
      if (!dc || typeof dc !== "object") return null;
      if (Number(dc.failed || 0) > 0) return "error";
      if (Number(dc.waiting || 0) > 0) return "waiting";
      if (Number(dc.running || 0) > 0) return "running";
      if (Number(dc.queued || 0) > 0) return "queued";
      if (Number(dc.needsFix || 0) > 0) return "needs_fix";
      if (Number(dc.interrupted || 0) > 0) return "interrupted";
      return null;
    }
    function addNodeToDescendantCounts(acc, node) {
      if (!node) return;
      acc.total += 1;
      const selfPhase = node.isCoordinating ? node.ownPhase || "idle" : node.phase;
      const isPromotedCoordinatorOnly = Boolean(node.isCoordinating && ["done", "idle"].includes(selfPhase));
      if (!isPromotedCoordinatorOnly) {
        if (!node.archived && selfPhase === "waiting") {
          acc.waiting += 1;
        } else if (!node.archived && selfPhase === "running") {
          acc.running += 1;
        } else if (!node.archived && selfPhase === "queued") {
          acc.queued += 1;
        } else if (selfPhase === "error" || node.outcome === "failed") {
          acc.failed += 1;
        } else if (!node.archived && (selfPhase === "needs_fix" || node.reviewStatus === "needs_fix" || node.reviewStatus === "rejected")) {
          acc.needsFix += 1;
        } else if (selfPhase === "interrupted" || node.outcome === "interrupted" || node.outcome === "cancelled") {
          acc.interrupted += 1;
        } else if (selfPhase === "stopped") {
          acc.stopped += 1;
        } else if (selfPhase === "done") {
          acc.done += 1;
        }
      }
      const dc = node.descendantCounts;
      if (dc && typeof dc === "object") {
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
    function finalizeNodeSubtree(rootNode, rootDepth, rootParentId, locale, treeIndex, seen = /* @__PURE__ */ new Set()) {
      if (!rootNode || seen.has(rootNode.id)) return rootDepth;
      const stack = [{ node: rootNode, depth: rootDepth, parentId: rootParentId, visited: false }];
      const subMaxByNode = /* @__PURE__ */ new Map();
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
          const subMax = subMaxByNode.get(ch.id) ?? depth + 1;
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
        if (node.kind !== "lead" && node.hasChildren && !node.archived && hasUnfinishedDescendants) {
          node.isCoordinating = true;
          node.needsWrapUp = false;
          const ownPrio = AGGREGATE_STATE_PRIORITY[ownPhase] ?? 0;
          const subPrio = AGGREGATE_STATE_PRIORITY[subtreePhase] ?? 0;
          if (subPrio > ownPrio) {
            node.phase = subtreePhase;
            if (["running", "queued", "waiting", "interrupted"].includes(subtreePhase)) {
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
          role: node.role,
          label: node.label,
          title: node.title,
          phase: node.phase,
          ownPhase: node.ownPhase,
          runtimeState: node.runtimeState || "idle",
          outcome: node.outcome ?? null,
          reviewStatus: node.reviewStatus ?? null,
          archived: Boolean(node.archived),
          hasChildren: node.hasChildren,
          isCoordinating: Boolean(node.isCoordinating),
          descendantCounts: dc
        };
      }
      return subMaxByNode.get(rootNode.id) ?? rootDepth;
    }
    function hasIndexChildrenCandidate(parentScopedId, sessionIndexMap, visitedSet) {
      if (!parentScopedId || !sessionIndexMap || sessionIndexMap.size === 0) return false;
      const pScope = parseScopedSessionId(parentScopedId);
      const parentMeta = sessionIndexMap.get(pScope.scopedId);
      if (parentMeta && !parentMeta.archived && String(parentMeta.orcaRole || "").toLowerCase() === "lead") {
        return true;
      }
      for (const item of sessionIndexMap.values()) {
        if (!item || item.archived || ["archived", "deleted"].includes(item.status)) continue;
        if (item.deviceId !== pScope.deviceId) continue;
        if (visitedSet && (visitedSet.has(item.id) || visitedSet.has(item.rawId))) continue;
        const mapped = item.parentSessionId ? scopeSessionId(item.deviceId, item.parentSessionId) : childToParentMap.get(item.id) || "";
        if (mapped && (mapped === pScope.scopedId || parseScopedSessionId(mapped).rawSessionId === pScope.rawSessionId)) {
          return true;
        }
      }
      return false;
    }
    async function handleFlowSnapshot(args = {}, verify = null) {
      if (typeof args.knownForegroundSeq === "number" && foregroundSession.sessionId && args.knownForegroundSeq < foregroundSession.seq && args.sessionId !== foregroundSession.sessionId) {
        return { ok: true, payload: { changed: false, foregroundSession: getForegroundSession() } };
      }
      let requestedSessionId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
      if (!requestedSessionId && foregroundSession.sessionId) {
        requestedSessionId = foregroundSession.sessionId;
      }
      let coldIndexRes = null;
      if (!requestedSessionId) {
        coldIndexRes = await fetchSessionIndexResult(Boolean(args.forceRefresh));
        for (const item of coldIndexRes.map.values()) {
          if (!item.archived && item.source !== "scheduler" && item.source !== "plugin-page" && !isOrcaMember(item)) {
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
            sessionId: "",
            foregroundSession: getForegroundSession(),
            degraded: Boolean(coldIndexRes?.degraded),
            indexRetryPending: Boolean(coldIndexRes?.indexRetryPending),
            indexRetryAt: coldIndexRes?.nextRetryAt || 0,
            degradedReason: coldIndexRes?.error || "",
            lead: null,
            workers: [],
            wrappedWorkers: [],
            roleLinks: [],
            stats: { workerCount: 0, wrappedCount: 0, activeWorkers: 0, waitingWorkers: 0, reworkTotal: 0 }
          }
        };
      }
      const scope = parseScopedSessionId(requestedSessionId);
      const cache = getOrCreateCache(scope.scopedId);
      const knownRevision = typeof args.knownRevision === "number" ? args.knownRevision : -1;
      const forceRefresh = Boolean(args.forceRefresh);
      const noParentHop = Boolean(args._noParentHop);
      const viewerSessionId = typeof args._viewerSessionId === "string" ? args._viewerSessionId : "";
      const workingDir = typeof args.workingDir === "string" ? args.workingDir : "";
      const locale = typeof args.locale === "string" ? args.locale : "zh-CN";
      const now = getNow();
      const variant = JSON.stringify([workingDir, locale, viewerSessionId]);
      const needsLivePoll = scope.isRemote && now - cache.lastLiveRefreshAt >= REMOTE_LIVE_POLL_BYPASS_MS;
      const indexRetryDue = Boolean((sessionIndexCache.degraded || cache.indexDegraded) && now >= sessionIndexCache.nextRetryAt);
      const parent = !noParentHop && cache.parentView && sessionCaches.get(cache.parentView);
      const source = parent || cache;
      if (!forceRefresh && !indexRetryDue && !cache.dirty && !source.dirty && cache.hasInitialLoad && !needsLivePoll && cache.variant === variant && cache.lastSnapshot && cache.renderedRevision === cache.revision && (!cache.parentView || parent && parent.revision === cache.lastSnapshot.revision)) {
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
          ...knownRevision === revision ? { changed: false, revision } : cache.lastSnapshot,
          foregroundSession: getForegroundSession(),
          generatedAt: now
        } };
      }
      if (!forceRefresh && !indexRetryDue && cache.retryAt > now) {
        return { ok: true, payload: { changed: false, foregroundSession: getForegroundSession() } };
      }
      const requestId = cache.requestId = ++serial;
      if (cache.variant !== variant) cache.revision = ++serial;
      const shouldSyncHist = forceRefresh || cache.dirty || !cache.hasInitialLoad || scope.isRemote && needsLivePoll;
      const indexAtStart = indexGeneration;
      const [syncPage1Info, indexResult] = await Promise.all([
        shouldSyncHist ? syncLeadHistory(cache, forceRefresh) : Promise.resolve(null),
        fetchSessionIndexResult(forceRefresh, scope.deviceId, verify),
        ensureCompanionsWatch().catch(() => {
        })
      ]);
      const sessionIndexMap = indexResult.map;
      syncCompanionNamesIntoIndex(sessionIndexMap);
      if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
      const selfIndexMeta = sessionIndexMap.get(scope.scopedId) || null;
      const wasIndexDegraded = Boolean(cache.indexDegraded || cache.lastSnapshot?.degraded);
      const isIndexDegraded = Boolean(indexResult.degraded);
      const selfDigest = await fetchDigest(scope.scopedId, forceRefresh);
      if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
      if (isCompanionRoot(selfIndexMeta) || isCompanionRoot(selfDigest)) {
        cache.lastKnownCompanionRoot = true;
      } else if (!isIndexDegraded && selfIndexMeta && !isCompanionRoot(selfIndexMeta) && !isCompanionRoot(selfDigest)) {
        cache.lastKnownCompanionRoot = false;
      }
      const isConfirmedStandalone = Boolean(
        !isIndexDegraded && selfIndexMeta && !isCompanionRoot(selfIndexMeta) && !isCompanionRoot(selfDigest) && cache.lastKnownCompanionRoot !== true
      );
      if (syncPage1Info) {
        if (isConfirmedStandalone) {
          if (!syncPage1Info.pageHasMore) {
            cache.historyExhausted = true;
            cache.historyHasMore = false;
            cache.leadHistoryPruned = false;
          } else if (!syncPage1Info.forceRefresh && cache.historyExhausted && !cache.leadHistoryPruned && syncPage1Info.page1TouchedExisting && Boolean(syncPage1Info.nextCursor)) {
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
          cache.historyExhausted = !syncPage1Info.pageHasMore && !cache.leadHistoryPruned;
          cache.historyHasMore = Boolean(syncPage1Info.pageHasMore || cache.leadHistoryPruned);
          finalizeLeadHistoryCache(cache, syncPage1Info.receipts, 600);
        }
      }
      if (!shouldSyncHist && needsLivePoll || wasIndexDegraded !== isIndexDegraded || isIndexDegraded && indexRetryDue) {
        cache.revision = ++serial;
      }
      const renderedRevision = cache.revision;
      if (!scope.isRemote && indexAtStart !== indexGeneration) cache.revision = ++serial;
      const orderedMessages = [...cache.messagesById.values()].sort((a, b) => parseTimestampMs(a.createdAt) - parseTimestampMs(b.createdAt) || String(a.id).localeCompare(String(b.id)));
      const leadRoundMeta = {
        minRounds: Math.max(cache.maxObservedLeadRounds, cache.observedHumanMsgIds.size),
        atLeast: Boolean(cache.historyHasMore || cache.leadHistoryPruned)
      };
      const cachedSelfOpening = openingBySession.has(scope.scopedId) ? openingBySession.get(scope.scopedId) : void 0;
      let upstream = cachedSelfOpening ? detectUpstreamParent([cachedSelfOpening], selfDigest, selfIndexMeta, false, scope, sessionIndexMap) : detectUpstreamParent(orderedMessages, selfDigest, selfIndexMeta, cache.historyHasMore, scope, sessionIndexMap);
      if (!upstream && !cachedSelfOpening && cache.historyHasMore && !isRootSession(selfIndexMeta) && !isRootSession(selfDigest)) {
        const first2 = await openingMessage(scope.scopedId);
        if (first2) upstream = detectUpstreamParent([first2], selfDigest, selfIndexMeta, false, scope, sessionIndexMap);
      }
      if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
      if (upstream) {
        childToParentMap.set(scope.scopedId, upstream.parentScopedId);
        if (!scope.isRemote) linkWorkerToLead(scope.rawSessionId, upstream.parentScopedId);
      }
      let effectiveSessionIndexMap = sessionIndexMap;
      const prelimFromHistory = buildFlowSnapshotModel(
        scope.scopedId,
        orderedMessages,
        /* @__PURE__ */ new Map(),
        /* @__PURE__ */ new Map(),
        workingDir,
        locale,
        effectiveSessionIndexMap,
        viewerSessionId,
        [],
        upstream,
        leadRoundMeta
      );
      const prelimWorkerKindByScopedId = /* @__PURE__ */ new Map();
      const prelimArchivedScopedIds = /* @__PURE__ */ new Set();
      const prelimWrappedNonWorkerIds = /* @__PURE__ */ new Set();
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
          else if (w.kind !== "worker") prelimWrappedNonWorkerIds.add(w.sessionId);
        }
      }
      for (const rawChildId of prelimFromHistory._allDownstreamIds || []) {
        const scopedChild = scopeSessionId(scope.deviceId, rawChildId);
        const childMeta = effectiveSessionIndexMap.get(scopedChild);
        if (isCompanionRoot(childMeta)) continue;
        if (prelimWorkerKindByScopedId.get(scopedChild) === "session" && !childMeta?.parentSessionId && !isOrcaMember(childMeta) && !ownerId(childMeta)) {
          const cachedOpening = openingBySession.has(scopedChild) ? openingBySession.get(scopedChild) : void 0;
          const confirmedParent = cachedOpening !== void 0 ? detectUpstreamParent(cachedOpening ? [cachedOpening] : [], null, childMeta, false, parseScopedSessionId(scopedChild), effectiveSessionIndexMap) : void 0;
          if (confirmedParent === null || confirmedParent === void 0 && Boolean(childMeta?.userSendAt || childMeta?.user_send_at)) {
            continue;
          }
        }
        childToParentMap.set(scopedChild, scope.scopedId);
        if (!scope.isRemote) linkWorkerToLead(rawChildId, scope.scopedId);
      }
      const backfilledDigests = /* @__PURE__ */ new Map();
      const missingKnownChildIds = /* @__PURE__ */ new Set();
      const considerMissingChild = (scopedChildId) => {
        if (!scopedChildId || scopedChildId === scope.scopedId || scopedChildId === upstream?.parentScopedId) return;
        if (effectiveSessionIndexMap.has(scopedChildId) || prelimArchivedScopedIds.has(scopedChildId)) return;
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
        if (pParsed.scopedId === scope.scopedId || !scope.isRemote && pParsed.rawSessionId === scope.rawSessionId) {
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
          const status = String(dg.status || (dg.archived ? "archived" : "active")).toLowerCase();
          const archived = status === "archived" || status === "deleted" || dg.archived === true;
          const liveCompName = resolveCompanionDisplayName(dg);
          const titleStr = String(dg.title || "");
          const inferredWorker = isOrcaMember(dg) || prelimWorkerKindByScopedId.get(sid) === "worker" || /^\s*Worker\s*·/i.test(titleStr);
          if (!clonedMap) clonedMap = new Map(effectiveSessionIndexMap);
          clonedMap.set(sid, {
            id: sid,
            queuedCount: Number(dg.queued_count ?? dg.queuedCount ?? 0),
            rawId: parsed.rawSessionId,
            createdAt: dg.createdAt || dg.created_at || null,
            rawTitle: titleStr,
            title: liveCompName || titleStr,
            status: archived ? status === "deleted" ? "deleted" : "archived" : "active",
            archived,
            phase: dg.phase || "",
            reviewStatus: dg.reviewStatus || dg.review_status || "",
            activity: dg.activity || null,
            source: dg.source || "",
            companion: dg.companion || null,
            companionId: dg.companionId || dg.botId || "",
            companionName: liveCompName || dg.companionName || dg.botName || dg.companion?.name || "",
            creatorBotId: dg.creator_bot_id || dg.creatorBotId || "",
            orcaRole: dg.orcaRole || (inferredWorker ? "worker" : ""),
            taskKind: dg.task_kind || dg.taskKind || "",
            parentSessionId: dg.parentSessionId || dg.parent_session_id || dg.leadSessionId || "",
            sessionUrl: buildSessionUrl(sid, parsed.deviceId, dg.sessionUrl),
            model: dg.current_route?.model || dg.currentRoute?.model || dg.model || "",
            workingDir: dg.workingDir || dg.workdir || "",
            userSendAt: dg.userSendAt || dg.user_send_at || "",
            isLocal: !parsed.isRemote,
            deviceId: parsed.deviceId || null,
            lastActivityAt: dg.lastActivityAt || dg.updatedAt || dg.createdAt || ""
          });
        }
        if (clonedMap) effectiveSessionIndexMap = clonedMap;
      }
      const excludedPeerRawIds = await resolvePeerHandoffRawIds(
        scope.scopedId,
        prelimFromHistory,
        effectiveSessionIndexMap,
        backfilledDigests
      );
      if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
      const excludedPeerIdsForResolve = /* @__PURE__ */ new Set();
      for (const rawId of excludedPeerRawIds) {
        excludedPeerIdsForResolve.add(rawId);
        excludedPeerIdsForResolve.add(scopeSessionId(scope.deviceId, rawId));
      }
      const injectedChildren = await resolveActiveChildrenForLead(scope.scopedId, effectiveSessionIndexMap, excludedPeerIdsForResolve);
      if (noParentHop && viewerSessionId && args._viewerChild?.id === viewerSessionId && !injectedChildren.some((ch) => ch.id === viewerSessionId) && !prelimFromHistory._allDownstreamIds.has(args._viewerChild.rawId)) {
        injectedChildren.push(args._viewerChild);
      }
      const hasNewInjected = backfilledDigests.size > 0 || excludedPeerRawIds.size > 0 || injectedChildren.some((ch) => !prelimFromHistory._allDownstreamIds?.has(ch.rawId));
      const prelim = hasNewInjected ? buildFlowSnapshotModel(
        scope.scopedId,
        orderedMessages,
        backfilledDigests,
        /* @__PURE__ */ new Map(),
        workingDir,
        locale,
        effectiveSessionIndexMap,
        viewerSessionId,
        injectedChildren,
        upstream,
        leadRoundMeta,
        null,
        excludedPeerRawIds
      ) : prelimFromHistory;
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
            id: scope.scopedId,
            rawId: scope.rawSessionId,
            title: selfDigest?.title || selfIndexMeta?.title || "",
            phase: selfDigest?.phase || selfIndexMeta?.phase || "",
            kind: isOrcaMember(selfIndexMeta) || isOrcaMember(selfDigest) ? "worker" : "ticket"
          }
        }, verify);
        if (parentRes?.ok && parentRes.payload && Array.isArray(parentRes.payload.workers) && treeContainsCurrentSession(parentRes.payload.workers)) {
          const pData = parentRes.payload;
          const upstreamSession2 = {
            id: upstream.parentScopedId,
            title: pData.lead?.title || upstream.title || "\u4E3B\u4F1A\u8BDD",
            sessionUrl: pData.lead?.sessionUrl || buildSessionUrl(upstream.parentScopedId, scope.deviceId),
            mode: "parent-view"
          };
          const enrichedPayload = {
            ...pData,
            viewedFromSessionId: scope.scopedId,
            parentSessionId: upstream.parentScopedId,
            upstreamSession: upstreamSession2
          };
          if (cache.requestId === requestId) Object.assign(cache, {
            lastSnapshot: enrichedPayload,
            renderedRevision,
            variant,
            parentView: upstream.parentScopedId,
            lastLiveRefreshAt: getNow()
          });
          return { ok: true, payload: enrichedPayload };
        }
      } else if (!upstream && hasAnyOwnDownstream) {
        childToParentMap.delete(scope.scopedId);
      }
      const digestTargets = [];
      const canvasWorkersToEnrich = [];
      for (const w of prelim.workers) {
        if (w.sessionId) {
          if (!scope.isRemote) linkWorkerToLead(parseScopedSessionId(w.sessionId).rawSessionId, scope.scopedId);
          canvasWorkersToEnrich.push(w);
          if (backfilledDigests.has(w.sessionId)) continue;
          const idxEntry = effectiveSessionIndexMap.get(w.sessionId) || null;
          const needsDigest = !w.archived && (w.phase === "running" || w.phase === "waiting" || w.phase === "queued" || !w.hasReportSummary || !idxEntry || !idxEntry.phase);
          if (needsDigest) digestTargets.push(w.sessionId);
        }
      }
      const digestEntries = await mapLimited(
        digestTargets,
        async (sid) => [sid, await fetchDigest(sid, forceRefresh)],
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      const displayDigest = args._parentTitle && !selfDigest?.title && !selfIndexMeta?.title ? { ...selfDigest, title: args._parentTitle } : selfDigest;
      const digestsBySession = new Map([[scope.scopedId, displayDigest], ...backfilledDigests, ...digestEntries]);
      const actTargets = canvasWorkersToEnrich.filter((w) => {
        if (w.archived) return false;
        if (verify?.tree.has(w.sessionId)) return true;
        const dg = digestsBySession.get(w.sessionId);
        const ph = normalizePhase(
          extractExplicitPhaseFromRecord(dg) || w.phase,
          !scope.isRemote ? liveTaskState.get(parseScopedSessionId(w.sessionId).rawSessionId) : null
        );
        return ph === "running" || ph === "waiting" || ph === "queued" || !w.hasReportSummary;
      });
      const actEntries = await mapLimited(
        actTargets,
        async (w) => {
          const dg = digestsBySession.get(w.sessionId);
          const ph = normalizePhase(
            extractExplicitPhaseFromRecord(dg) || w.phase,
            !scope.isRemote ? liveTaskState.get(parseScopedSessionId(w.sessionId).rawSessionId) : null
          );
          const act = await fetchWorkerActivity(w.sessionId, ph === "running" || ph === "waiting", forceRefresh, workingDir, verify);
          return [w.sessionId, act];
        },
        MAX_ACTIVE_ENRICH_CONCURRENCY
      );
      const workerActBySession = new Map(actEntries);
      const residents = injectedChildren.filter((ch) => !prelimFromHistory._allDownstreamIds.has(ch.rawId) || cache.historyHasMore && workerActBySession.has(ch.id));
      await mapLimited(residents, (ch) => countTurns(ch.id, workerActBySession.get(ch.id), forceRefresh));
      const discoveredByParent = /* @__PURE__ */ new Map();
      const visitedTreeKeys = /* @__PURE__ */ new Set([scope.scopedId, scope.rawSessionId]);
      let discoveredNodeCount = 0;
      const markVisitedNode = (n) => {
        if (!n) return;
        if (n.id) visitedTreeKeys.add(n.id);
        if (n.sessionId) visitedTreeKeys.add(n.sessionId);
        if (n.rawSessionId) visitedTreeKeys.add(n.rawSessionId);
      };
      const isNodeVisited = (n) => Boolean(
        !n || n.id && visitedTreeKeys.has(n.id) || n.sessionId && visitedTreeKeys.has(n.sessionId) || n.rawSessionId && visitedTreeKeys.has(n.rawSessionId)
      );
      const level1Snapshot = buildFlowSnapshotModel(
        scope.scopedId,
        orderedMessages,
        digestsBySession,
        workerActBySession,
        workingDir,
        locale,
        effectiveSessionIndexMap,
        viewerSessionId,
        injectedChildren,
        upstream,
        leadRoundMeta,
        null,
        excludedPeerRawIds
      );
      const wrappedActiveParentCandidates = level1Snapshot.wrappedWorkers.filter((w) => !w.archived && Boolean(w.sessionId) && hasIndexChildrenCandidate(w.sessionId, effectiveSessionIndexMap, visitedTreeKeys));
      for (const w of level1Snapshot.workers) markVisitedNode(w);
      for (const w of wrappedActiveParentCandidates) markVisitedNode(w);
      const parentIdByNodeId = /* @__PURE__ */ new Map();
      const sessionIdsByNodeId = /* @__PURE__ */ new Map();
      const registerNodeIds = (n, pId) => {
        if (!n) return;
        parentIdByNodeId.set(n.id, pId);
        const ids = [n.id, n.sessionId, n.rawSessionId].filter(Boolean);
        sessionIdsByNodeId.set(n.id, ids);
      };
      for (const w of level1Snapshot.workers) registerNodeIds(w, scope.scopedId);
      for (const w of wrappedActiveParentCandidates) registerNodeIds(w, scope.scopedId);
      const unfinishedLeafNodeIds = /* @__PURE__ */ new Set();
      const isNodeUnfinishedSelf = (n) => Boolean(
        n && !n.archived && (["running", "queued", "waiting", "error", "needs_fix", "interrupted"].includes(n.phase) || n.outcome === "failed" || n.outcome === "interrupted" || n.outcome === "cancelled" || n.reviewStatus === "needs_fix" || n.reviewStatus === "rejected" || Array.isArray(n.pendingInteractions) && n.pendingInteractions.length > 0)
      );
      let frontier = [
        ...level1Snapshot.workers.filter((w) => !w.archived && Boolean(w.sessionId)),
        ...wrappedActiveParentCandidates
      ].map((w) => ({ node: w, depth: 1, parentId: scope.scopedId }));
      discoveredNodeCount += frontier.length;
      let currentDepth = 1;
      while (frontier.length > 0 && discoveredNodeCount < MAX_TREE_NODES) {
        const nextDepth = currentDepth + 1;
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
          const pUpstream = pParentId ? { parentRawSid: parseScopedSessionId(pParentId).rawSessionId, parentScopedId: pParentId, title: "" } : null;
          const prelimSubRaw = buildFlowSnapshotModel(
            pNode.sessionId,
            pMessages,
            /* @__PURE__ */ new Map(),
            /* @__PURE__ */ new Map(),
            workingDir,
            locale,
            effectiveSessionIndexMap,
            viewerSessionId,
            pIndexChildren,
            pUpstream,
            null
          );
          const pExcludedPeerRawIds = await resolvePeerHandoffRawIds(
            pNode.sessionId,
            prelimSubRaw,
            effectiveSessionIndexMap,
            digestsBySession
          );
          if (requestId !== cache.requestId) return { ok: true, payload: { changed: false } };
          const prelimSub = pExcludedPeerRawIds.size > 0 ? buildFlowSnapshotModel(
            pNode.sessionId,
            pMessages,
            /* @__PURE__ */ new Map(),
            /* @__PURE__ */ new Map(),
            workingDir,
            locale,
            effectiveSessionIndexMap,
            viewerSessionId,
            pIndexChildren.filter((ch) => !pExcludedPeerRawIds.has(ch.rawId)),
            pUpstream,
            null,
            null,
            pExcludedPeerRawIds
          ) : prelimSubRaw;
          const filteredPIndexChildren = pExcludedPeerRawIds.size > 0 ? pIndexChildren.filter((ch) => !pExcludedPeerRawIds.has(ch.rawId)) : pIndexChildren;
          const subWrappedCandidates = prelimSub.wrappedWorkers.filter((ch) => !ch.archived && Boolean(ch.sessionId) && hasIndexChildrenCandidate(ch.sessionId, effectiveSessionIndexMap, visitedTreeKeys));
          const freshChildren = [...prelimSub.workers, ...subWrappedCandidates].filter((ch) => !isNodeVisited(ch));
          if (freshChildren.length === 0) continue;
          const allowedChildIds = /* @__PURE__ */ new Set();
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
            allowedChildIds
          };
          discoveredByParent.set(pNode.id, spec);
          waveParentSpecs.push(spec);
        }
        if (waveCandidates.length === 0) break;
        const waveDigestTargets = [];
        for (const ch of waveCandidates) {
          if (ch.archived || !ch.sessionId || digestsBySession.has(ch.sessionId)) continue;
          const idxEntry = effectiveSessionIndexMap.get(ch.sessionId) || null;
          const needsDigest = ch.phase === "running" || ch.phase === "waiting" || ch.phase === "queued" || !ch.hasReportSummary || !idxEntry || !idxEntry.phase;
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
          return ph === "running" || ph === "waiting" || ph === "queued" || !ch.hasReportSummary || hasIndexChildrenCandidate(ch.sessionId, effectiveSessionIndexMap, visitedTreeKeys);
        });
        const waveActEntries = await mapLimited(
          waveActTargets,
          async (ch) => {
            const dg = digestsBySession.get(ch.sessionId);
            const ph = normalizePhase(
              extractExplicitPhaseFromRecord(dg) || ch.phase,
              !scope.isRemote ? liveTaskState.get(parseScopedSessionId(ch.sessionId).rawSessionId) : null
            );
            const act = await fetchWorkerActivity(ch.sessionId, ph === "running" || ph === "waiting", forceRefresh, workingDir, verify);
            return [ch.sessionId, act];
          },
          MAX_ACTIVE_ENRICH_CONCURRENCY
        );
        for (const [sid, act] of waveActEntries) workerActBySession.set(sid, act);
        const nextFrontier = [];
        for (const spec of waveParentSpecs) {
          const subRes = buildFlowSnapshotModel(
            spec.parentSessionId,
            spec.parentMessages,
            digestsBySession,
            workerActBySession,
            workingDir,
            locale,
            effectiveSessionIndexMap,
            viewerSessionId,
            spec.injectedChildren,
            spec.parentUpstream,
            null,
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
      const protectedAncestorIds = /* @__PURE__ */ new Set();
      for (const leafId of unfinishedLeafNodeIds) {
        let cur = parentIdByNodeId.get(leafId);
        const guard = /* @__PURE__ */ new Set([leafId]);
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
          scope.scopedId,
          orderedMessages,
          digestsBySession,
          workerActBySession,
          workingDir,
          locale,
          effectiveSessionIndexMap,
          viewerSessionId,
          injectedChildren,
          upstream,
          leadRoundMeta,
          protectedAncestorIds,
          excludedPeerRawIds
        );
        const attachVisited = /* @__PURE__ */ new Set([scope.scopedId]);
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
            spec.parentSessionId,
            spec.parentMessages,
            digestsBySession,
            workerActBySession,
            workingDir,
            locale,
            effectiveSessionIndexMap,
            viewerSessionId,
            spec.injectedChildren,
            spec.parentUpstream,
            null,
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
        const treeIndex = {};
        const rootCounts = emptyDescendantCounts();
        let treeMaxDepth = 0;
        const seenFinalize = /* @__PURE__ */ new Set([result.lead.id]);
        for (const w of result.workers) {
          const subMax = finalizeNodeSubtree(w, 1, result.lead.id, locale, treeIndex, seenFinalize);
          if (subMax > treeMaxDepth) treeMaxDepth = subMax;
          addNodeToDescendantCounts(rootCounts, w);
        }
        const l1Running = result.workers.filter((w) => !w.archived && w.phase === "running").length;
        const l1Queued = result.workers.filter((w) => !w.archived && w.phase === "queued").length;
        const l1Waiting = result.workers.filter((w) => !w.archived && w.phase === "waiting").length;
        const l1NeedsFix = result.workers.filter((w) => !w.archived && (w.phase === "needs_fix" || w.reviewStatus === "needs_fix" || w.reviewStatus === "rejected")).length;
        const l1Failed = result.workers.filter((w) => w.phase === "error" || w.outcome === "failed").length;
        const l1Interrupted = result.workers.filter((w) => w.phase === "interrupted" || w.phase === "stopped").length;
        const l1NeedsWrap = result.workers.filter((w) => w.needsWrapUp).length;
        const l1Done = result.workers.filter((w) => !w.isCoordinating && w.phase === "done" && w.outcome !== "failed" && w.outcome !== "cancelled" && w.outcome !== "interrupted" && w.reviewStatus !== "needs_fix" && w.reviewStatus !== "rejected").length;
        const rootSubtreePhase = resolveSubtreeAggregatePhase(rootCounts);
        result.lead.ownPhase = result.lead.phase;
        if (rootSubtreePhase) {
          const ownLeadPrio = AGGREGATE_STATE_PRIORITY[result.lead.phase] ?? 0;
          const subLeadPrio = AGGREGATE_STATE_PRIORITY[rootSubtreePhase] ?? 0;
          if (subLeadPrio > ownLeadPrio) {
            result.lead.phase = rootSubtreePhase;
            if (["running", "queued", "waiting", "interrupted"].includes(rootSubtreePhase)) {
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
          kind: "lead",
          role: result.lead.role,
          phase: result.lead.phase,
          ownPhase: result.lead.ownPhase,
          runtimeState: result.lead.runtimeState || "idle",
          outcome: result.lead.outcome ?? null,
          reviewStatus: null,
          archived: false,
          hasChildren: result.lead.hasChildren,
          isCoordinating: false,
          descendantCounts: rootCounts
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
          treeDoneNodes: rootCounts.done
        };
        const t = getNow();
        const expiries = result.workers.flatMap((w) => [RECENT_ARCHIVE_GRACE_MS, CROSS_SESSION_GRACE_MS, INBOX_IDLE_WRAP_MS].map((delay) => w.lastActivityAt + delay + 1));
        if (cache.requestId === requestId) cache.nextExpiry = Math.min(Infinity, ...expiries.filter((x) => x > t));
        return result;
      };
      const model = recompute();
      delete model._allDownstreamIds;
      const preserveLastValid = Boolean(
        isIndexDegraded && cache.lastSnapshot && (Array.isArray(cache.lastSnapshot.workers) && cache.lastSnapshot.workers.length > 0 && model.workers.length === 0 || Array.isArray(cache.lastSnapshot.wrappedWorkers) && cache.lastSnapshot.wrappedWorkers.length > 0 && model.workers.length === 0 && model.wrappedWorkers.length === 0)
      );
      const finalModel = preserveLastValid ? {
        lead: cache.lastSnapshot.lead,
        workers: cache.lastSnapshot.workers,
        wrappedWorkers: cache.lastSnapshot.wrappedWorkers,
        roleLinks: cache.lastSnapshot.roleLinks,
        stats: cache.lastSnapshot.stats
      } : model;
      let upstreamSession = null;
      if (upstream) {
        const pIdx = effectiveSessionIndexMap.get(upstream.parentScopedId) || null;
        const pDg = upstream.title || pIdx?.title ? null : await fetchDigest(upstream.parentScopedId, false);
        const pCompName = resolveCompanionDisplayName(pIdx, pDg);
        upstreamSession = {
          id: upstream.parentScopedId,
          title: pCompName || upstream.title || pIdx?.title || pDg?.title || "\u4E3B\u4F1A\u8BDD",
          sessionUrl: buildSessionUrl(upstream.parentScopedId, scope.deviceId, pIdx?.sessionUrl, pDg?.sessionUrl),
          mode: "middle-tier"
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
        deviceId: scope.deviceId || "local",
        degraded: isIndexDegraded,
        indexRetryPending: Boolean(indexResult.indexRetryPending),
        indexRetryAt: indexResult.nextRetryAt || 0,
        degradedReason: isIndexDegraded ? indexResult.error || "" : "",
        generatedAt: getNow(),
        ...upstreamSession ? { upstreamSession } : {},
        ...finalModel
      };
      if (cache.requestId === requestId) Object.assign(cache, {
        completionIndex: effectiveSessionIndexMap,
        lastSnapshot: payload,
        renderedRevision,
        variant,
        recompute,
        parentView: null,
        indexDegraded: isIndexDegraded
      });
      return { ok: true, payload };
    }
    const completing = /* @__PURE__ */ new Set();
    function completionCandidate(snapshot, args) {
      const stack = (snapshot?.workers || []).map((node) => [node, snapshot.lead?.sessionId]);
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
      const reply = (payload) => ({ ok: true, payload });
      const stale = () => reply({ code: "PRECONDITION_FAILED" });
      const cache = sessionCaches.get(sessionId);
      const before = completionCandidate(cache?.lastSnapshot, args);
      if (!before || completing.has(target)) return stale();
      completing.add(target);
      try {
        const generation = indexGeneration;
        const fresh = await handleFlowSnapshot({ sessionId, forceRefresh: true }, before);
        if (before.failed) return reply({ code: "UNVERIFIED" });
        const snap = fresh.payload;
        if (snap?.degraded) return reply({ code: "INDEX_UNAVAILABLE" });
        const current = completionCandidate(snap, args);
        const source = sessionCaches.get(snap?.lead?.sessionId);
        const index = source?.completionIndex;
        if (!current || !index || before.parent !== current.parent || current.tree.size !== before.tree.size) return stale();
        for (const [sid, node] of current.tree) {
          const prev = before.tree.get(sid);
          if (!prev || prev.roundCount !== node.roundCount || node.lastActivityAt > prev.lastActivityAt) return stale();
        }
        const meta = index.get(target);
        const scope = parseScopedSessionId(target);
        if (!meta || scope.deviceId && scope.deviceId === localDeviceId || meta.archived || meta.status === "deleted" || isOrcaMember(meta) || isCompanionRoot(meta) || ["scheduler", "plugin-page", "review", "fork"].includes(meta.source)) {
          return reply({ code: "UNVERIFIED" });
        }
        const first2 = await openingMessage(target, true);
        const origin = first2?.agentMeta?.origin;
        const sender = parseScopedSessionId(origin?.senderSessionId || origin?.sessionId);
        if (!isDispatchTurn(first2) || !["session", "ticket"].includes(origin?.kind) || !sender.rawSessionId || scopeSessionId(sender.deviceId || scope.deviceId, sender.rawSessionId) !== current.parent || meta.parentSessionId && scopeSessionId(scope.deviceId, meta.parentSessionId) !== current.parent) {
          return reply({ code: "UNVERIFIED" });
        }
        for (const item of index.values()) {
          const parent = item.parentSessionId ? scopeSessionId(item.deviceId, item.parentSessionId) : childToParentMap.get(item.id);
          if (!item.archived && current.tree.has(parent) && !current.tree.has(item.id)) return stale();
        }
        const host = getCindy()?.host;
        if (!host?.call) return reply({ code: "UNSUPPORTED_CAPABILITY" });
        const checks = await mapLimited([...current.tree.keys()], async (sid) => {
          const res = unpackHostCall(await host.call("cindy_helper", "get_task_digest", { session_id: sid }));
          const d = res.data;
          const id = parseScopedSessionId(sid);
          if (!res.ok || !d || d.ok === false || !d.session_id || ![sid, id.rawSessionId].includes(d.session_id)) return "UNVERIFIED";
          if (d.archived || ["archived", "deleted"].includes(d.status) || sid === target && (isOrcaMember(d) || isCompanionRoot(d)) || mapPhaseString(d.phase) !== "done" || extractExplicitPhaseFromRecord(d) !== "done" || index.get(sid)?.queuedCount || completionConflict(d)) return "PRECONDITION_FAILED";
          return "";
        });
        if (checks.includes("PRECONDITION_FAILED") || generation !== indexGeneration || cache.lastSnapshot !== snap || cache.dirty || source.dirty || !completionCandidate(snap, args)) return stale();
        if (checks.some(Boolean)) return reply({ code: "UNVERIFIED" });
        const raw = await host.call("cindy_helper", "complete_sessions", { session_ids: [target] });
        return reply(completionReceipt(raw, target));
      } catch (err) {
        const reason = String(err?.code || err?.errorCode || err?.message || "");
        return reply({ code: reason.match(/PRECONDITION_FAILED|UNSUPPORTED_CAPABILITY|REMOTE_\w+|\w*(?:DENIED|FORBIDDEN|UNAUTHORIZED|NOT_APPROVED|PERMISSION|NOT_GRANTED)\w*/i)?.[0]?.toUpperCase() || "UNKNOWN" });
      } finally {
        completing.delete(target);
      }
    }
    async function handleFlowWorkerDetail(args = {}) {
      const sessionId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
      if (!sessionId) return { ok: false, message: "Missing worker sessionId" };
      const workingDir = typeof args.workingDir === "string" ? args.workingDir : "";
      const locale = typeof args.locale === "string" ? args.locale : "zh-CN";
      const scope = parseScopedSessionId(sessionId);
      const [digest, act] = await Promise.all([
        fetchDigest(scope.scopedId, false),
        fetchWorkerActivity(scope.scopedId, true, false, workingDir)
      ]);
      const idxMeta = sessionIndexCache.map.get(scope.scopedId) || null;
      const isArchived = Boolean(idxMeta?.archived || String(digest?.status || "").toLowerCase() === "archived" || digest?.archived === true);
      const localRaw = !scope.isRemote ? scope.rawSessionId : null;
      const liveSt = localRaw ? liveTaskState.get(localRaw) : null;
      const liveTool = localRaw ? liveToolActivity.get(localRaw) : null;
      let phase = normalizePhase(extractExplicitPhaseFromRecord(digest) || extractExplicitPhaseFromRecord(idxMeta), isArchived ? null : liveSt);
      let outcome = normalizeExplicitOutcome(digest?.outcome || (digest?.error ? "failed" : "") || (!isArchived && liveSt?.stickyOutcome ? liveSt.stickyOutcome : ""));
      let runtimeState = ["running", "waiting", "queued", "stopped", "interrupted"].includes(phase) ? phase : "idle";
      if (!isArchived && outcome === "failed" && (phase === "idle" || phase === "done")) {
        phase = "error";
      } else if (!isArchived && (outcome === "interrupted" || outcome === "cancelled") && phase === "idle") {
        phase = "interrupted";
        runtimeState = "interrupted";
      }
      if (isArchived && ["running", "idle", "waiting", "queued"].includes(phase)) {
        phase = outcome === "failed" ? "error" : outcome === "interrupted" || outcome === "cancelled" ? "interrupted" : "done";
        runtimeState = phase === "error" ? "stopped" : phase === "interrupted" ? "interrupted" : "idle";
        if (phase === "done") outcome = "succeeded";
      }
      const pendingQuestion = isArchived ? "" : extractPendingQuestion(digest, liveSt);
      const pendingInteractions = isArchived ? [] : resolvePendingInteractionsForSession(scope.scopedId, {
        role: digest?.title || "",
        title: digest?.title || ""
      });
      const finalPhase = !isArchived && pendingInteractions.length > 0 && phase !== "error" && phase !== "stopped" && phase !== "interrupted" ? "waiting" : phase;
      if (finalPhase === "waiting") runtimeState = "waiting";
      const pseudoNode = {
        kind: "worker",
        archived: isArchived,
        phase: finalPhase,
        runtimeState,
        outcome,
        reviewStatus: null,
        liveToolHuman: isArchived ? null : liveTool?.inFlight ? liveTool.human : act?.latestTool?.human || null,
        latestOutputRaw: act?.latestAssistant || "",
        errorText: act?.latestError || (typeof digest?.error === "string" ? digest.error : "")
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
          modelDisplay: formatModelDisplay(digest?.current_route?.model || digest?.currentRoute?.model || digest?.model || ""),
          shortStatus: buildNodeShortStatus(pseudoNode, locale),
          humanSummary: buildNodeHumanSummary(pseudoNode, locale),
          pendingQuestion,
          pendingInteractions,
          relatedDocPath: act?.docPaths?.[0] || null,
          docPaths: act?.docPaths || [],
          rawLogs: act?.rawLogs || [],
          sessionUrl: buildSessionUrl(scope.scopedId, scope.deviceId, digest?.sessionUrl, sessionIndexCache.map.get(scope.scopedId)?.sessionUrl),
          generatedAt: Date.now()
        }
      };
    }
    function cleanFeedUserText(raw) {
      if (typeof raw !== "string") return "";
      return raw.replace(/<cindy-(?:library-native-read|directory-grants-update|extra-writable-directories)>[\s\S]*?<\/cindy-(?:library-native-read|directory-grants-update|extra-writable-directories)>/gi, "").replace(/^\s*\[(?:From Orca Lead|From Orca Worker[^\]]*|Auto-bridged[^\]]*)\]\s*/gim, "").replace(/^\s*〔来自伙伴「[^」]+」〕\s*/gm, "").replace(/\n---\n\(Bridge note:[\s\S]*$/i, "").replace(/\n---\n\(Steer note:[\s\S]*$/i, "").replace(/^\s*Full access is enabled\.[^\n]*\n(?:[^\n]*Never write the plugin library root\.\s*)?/gim, "").replace(/\n{3,}/g, "\n\n").trim();
    }
    function cleanFeedAssistantText(raw) {
      if (typeof raw !== "string") return "";
      return raw.replace(/```cindy-ui[\s\S]*?```/gi, "").replace(/\n{3,}/g, "\n\n").trim();
    }
    async function handleFlowOpenSession(args = {}) {
      const c = getCindy();
      const en = String(args.locale || "").toLowerCase().startsWith("en");
      const result = (fields) => ({ ok: true, payload: { ok: true, opened: false, ...fields } });
      const feed = (reason, zh, english) => result({ reason, fallback: "feed", message: en ? english : zh });
      const normalize = (sid, device) => {
        const parsed = parseScopedSessionId(sid);
        const id = parsed.rawSessionId;
        const dev = (parsed.deviceId || device || "").trim();
        if (!SESSION_SEGMENT.test(id) || dev && !SESSION_SEGMENT.test(dev)) return null;
        const deviceId = dev && dev !== "local" && dev !== localDeviceId ? dev : "";
        return { id, deviceId, scoped: scopeSessionId(deviceId, id) };
      };
      const requestedDevice = parseScopedSessionId(args.sessionId).deviceId || args.deviceId?.trim();
      if (!localDeviceId && requestedDevice && requestedDevice !== "local" && c?.host?.call) {
        try {
          const devices = await hostCall("cindy_helper", "list_history_devices", {});
          localDeviceId = devices.data?.devices?.find((d) => d.local && d.deviceId !== "local")?.deviceId || "";
        } catch {
        }
      }
      const target = normalize(args.sessionId, args.deviceId);
      if (!target) return { ok: false, message: en ? "Invalid session." : "\u4F1A\u8BDD\u5730\u5740\u65E0\u6548\u3002" };
      const idx = sessionIndexCache.map.get(target.scoped);
      const digest = digestCache.get(target.scoped)?.data;
      const worker = args.kind === "worker" || isOrcaMember(idx) || isOrcaMember(digest);
      let dest = target;
      if (worker) {
        const parentId = idx?.parentSessionId || digest?.leadSessionId || childToParentMap.get(target.scoped) || args.leadSessionId;
        dest = normalize(parentId, target.deviceId);
        if (!dest || dest.scoped === target.scoped || dest.scoped === normalize(foregroundSession.sessionId)?.scoped) {
          return feed(
            dest ? "orca_worker_same_lead" : "orca_worker",
            dest ? "\u5E38\u9A7B\u534F\u540C\u6210\u5458\u6302\u5728\u5F53\u524D\u4E3B\u4F1A\u8BDD\u4E0B\uFF0C\u5DF2\u4E3A\u4F60\u6253\u5F00\u5B9E\u65F6\u8FDB\u5C55\u7A97\u53E3" : "\u5DF2\u4E3A\u4F60\u6253\u5F00\u534F\u540C\u6210\u5458\u7684\u5B9E\u65F6\u8FDB\u5C55\u7A97\u53E3",
            "This team member is available in the live progress window."
          );
        }
      }
      const openLink = () => result({
        reason: "fallback_openlink",
        fallback: "openLink",
        redirectedToLead: worker,
        sessionUrl: buildSessionUrl(dest.id, dest.deviceId, worker ? "" : args.sessionUrl)
      });
      const unavailable = () => feed(
        "unavailable",
        "\u8BE5\u4F1A\u8BDD\u6682\u4E0D\u53EF\u76F4\u63A5\u5207\u5165\u4E3B\u7A97\u53E3\uFF0C\u5DF2\u4E3A\u4F60\u6253\u5F00\u5B8C\u6574\u5BF9\u8BDD\u8BB0\u5F55",
        "This chat cannot open in the main window. Showing conversation history."
      );
      let status = "";
      if (!worker && !dest.deviceId && /^[a-z0-9-]{1,64}$/i.test(dest.id) && typeof c?.sessionStates === "function") {
        try {
          const states = await c.sessionStates({ sessionIds: [dest.id] });
          if (states?.ok) status = states.sessions?.find((s) => s.sessionId === dest.id)?.status || "";
        } catch {
        }
      }
      if (typeof c?.observe?.openSession !== "function") return openLink();
      let failure;
      try {
        const receipt = await c.observe.openSession({ sessionId: dest.id, ...dest.deviceId ? { deviceId: dest.deviceId } : {} });
        if (receipt?.opened === true) {
          return result({
            opened: true,
            method: "observe.openSession",
            redirectedToLead: worker,
            message: worker ? en ? "Opened the team\u2019s main chat." : "\u5DF2\u5207\u6362\u81F3\u8BE5\u534F\u540C\u6210\u5458\u6240\u5C5E\u4E3B\u4F1A\u8BDD" : en ? "Opened conversation." : "\u5DF2\u5207\u6362\u81F3\u76EE\u6807\u4F1A\u8BDD"
          });
        }
        failure = receipt;
      } catch (err) {
        failure = err;
      }
      const code = String(failure?.code || failure?.errorCode || failure?.message || failure || "");
      if (/\b(PERMISSION_DENIED|UNSUPPORTED_CAPABILITY)\b/.test(code)) return openLink();
      if (/\bREMOTE_UNAVAILABLE\b/.test(code)) {
        return feed(
          "remote_unavailable",
          "\u76EE\u6807\u7535\u8111\u6682\u672A\u5728\u7EBF\uFF0C\u5DF2\u4E3A\u4F60\u6253\u5F00\u5DF2\u540C\u6B65\u7684\u5BF9\u8BDD\u8BB0\u5F55",
          "The remote computer is offline. Showing synced history."
        );
      }
      if (!/\bTARGET_UNAVAILABLE\b/.test(code)) return unavailable();
      if (!worker && status === "deleted") {
        return feed("deleted", "\u8BE5\u4F1A\u8BDD\u5DF2\u5220\u9664\uFF0C\u6B63\u5728\u67E5\u770B\u53EF\u7528\u7684\u5BF9\u8BDD\u8BB0\u5F55\u3002", "This chat was deleted. Checking available history.");
      }
      if (!worker && (status === "archived" || status !== "active" && (idx?.archived || args.archived))) {
        return feed(
          "archived",
          "\u8BE5\u5B50\u5DE5\u5355\u5DF2\u5F52\u6863\uFF0C\u4E3B\u7A97\u53E3\u65E0\u6CD5\u76F4\u63A5\u8DF3\u5165\uFF0C\u5DF2\u4E3A\u4F60\u6253\u5F00\u5B8C\u6574\u5BF9\u8BDD\u8BB0\u5F55",
          "This ticket is archived. Showing conversation history."
        );
      }
      return unavailable();
    }
    async function handleFlowNodeFeed(args = {}) {
      const sessionId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
      if (!sessionId) return { ok: false, message: "Missing sessionId" };
      const workingDir = typeof args.workingDir === "string" ? args.workingDir : "";
      const locale = typeof args.locale === "string" ? args.locale : "zh-CN";
      const isEn = String(locale || "").toLowerCase().startsWith("en");
      const limit = Math.min(Math.max(Number(args.limit || 16), 5), 40);
      const knownFeedRevision = typeof args.knownFeedRevision === "number" ? args.knownFeedRevision : -1;
      const force = Boolean(args.force);
      const scope = parseScopedSessionId(sessionId);
      const now = getNow();
      const currentRev = revisionFor(scope.scopedId);
      const cursor = typeof args.cursor === "string" ? args.cursor : "";
      const variant = JSON.stringify([workingDir, locale, limit]);
      const cached = feedCacheBySession.get(scope.scopedId) || null;
      const isFreshEnough = Boolean(
        cached && cached.variant === variant && cached.feedRevision === currentRev && (!scope.isRemote || now - cached.fetchedAt < FEED_IDLE_CACHE_TTL_MS)
      );
      if (!cursor && !force && isFreshEnough) {
        if (knownFeedRevision >= 0 && knownFeedRevision === currentRev) {
          return {
            ok: true,
            payload: {
              changed: false,
              feedRevision: currentRev,
              sessionId: scope.scopedId
            }
          };
        }
        return {
          ok: true,
          payload: {
            ...cached.payload,
            changed: true,
            feedRevision: currentRev
          }
        };
      }
      const [histRes] = await Promise.all([
        hostCall("cindy_helper", "get_chat_history", {
          session_ids: [scope.scopedId],
          roles: ["user", "assistant", "tool_use", "error"],
          order: "desc",
          ...cursor ? { cursor } : {},
          limit,
          include_rewound: false,
          include_full_history: false
        }).catch(() => ({ ok: false, data: null })),
        companionsState.lastListAt === 0 && hasCompanionsApi() && !companionsState.denied ? ensureCompanionsWatch().catch(() => {
        }) : Promise.resolve()
      ]);
      if (!histRes.ok || !Array.isArray(histRes.data?.messages)) {
        if (scope.isRemote && !cursor && cached?.variant === variant) {
          return { ok: true, payload: { ...cached.payload, offline: true } };
        }
        return {
          ok: false,
          message: isEn ? "Unable to sync conversation right now. Please retry." : "\u6682\u65F6\u672A\u80FD\u540C\u6B65\u8BE5\u8282\u70B9\u5BF9\u8BDD\uFF0C\u8BF7\u70B9\u51FB\u91CD\u8BD5\u3002"
        };
      }
      const idxMeta = sessionIndexCache.map.get(scope.scopedId) || null;
      const digest = digestCache.get(scope.scopedId)?.data || null;
      const isArchived = Boolean(idxMeta?.archived || String(digest?.status || "").toLowerCase() === "archived" || digest?.archived === true);
      const localRaw = !scope.isRemote ? scope.rawSessionId : null;
      const liveSt = localRaw ? liveTaskState.get(localRaw) || null : null;
      const liveTool = localRaw ? liveToolActivity.get(localRaw) || null : null;
      let phase = normalizePhase(extractExplicitPhaseFromRecord(digest) || extractExplicitPhaseFromRecord(idxMeta), isArchived ? null : liveSt);
      let outcome = normalizeExplicitOutcome(digest?.outcome || (digest?.error ? "failed" : "") || (!isArchived && liveSt?.stickyOutcome ? liveSt.stickyOutcome : ""));
      if (!isArchived && outcome === "failed" && (phase === "idle" || phase === "done")) phase = "error";
      if (!isArchived && liveTool?.inFlight && (phase === "idle" || phase === "done") && outcome !== "failed") phase = "running";
      if (isArchived && ["running", "idle", "waiting", "queued"].includes(phase)) {
        phase = outcome === "failed" ? "error" : outcome === "interrupted" || outcome === "cancelled" ? "interrupted" : "done";
        if (phase === "done") outcome = "succeeded";
      }
      const liveCompName = resolveCompanionDisplayName(idxMeta, digest);
      const rawTitle = liveCompName || digest?.title || idxMeta?.title || "";
      const parsedT = parseWorkerTitle(rawTitle);
      const kind = digest?.orcaRole === "lead" || idxMeta?.orcaRole === "lead" ? "lead" : isOrcaMember(digest) || isOrcaMember(idxMeta) ? "worker" : "ticket";
      const role = rawTitle ? clipChars(sanitizeHumanText(parsedT.role || rawTitle, 24) || parsedT.role || rawTitle, 20) : "";
      const modelDisplay = formatModelDisplay(
        digest?.current_route?.model || digest?.currentRoute?.model || digest?.model || idxMeta?.model || ""
      );
      const sessionUrl = buildSessionUrl(scope.scopedId, scope.deviceId, digest?.sessionUrl, idxMeta?.sessionUrl);
      const rawMsgs = Array.isArray(histRes.data?.messages) ? histRes.data.messages.slice().reverse() : [];
      const items = [];
      const docPaths = [];
      const docSeen = /* @__PURE__ */ new Set();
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
      const ownLead = tree?.lead?.sessionId === scope.scopedId && !tree.upstreamSession ? tree.lead : null;
      const countInput = ownLead ? isRealHumanUserMessage : isDispatchTurn;
      for (let i = 0; i < rawMsgs.length; i++) {
        const m = rawMsgs[i];
        if (!m) continue;
        const tsMs = parseTimestampMs(m.createdAt);
        if (tsMs > 0 && (!earliestTs || tsMs < earliestTs)) earliestTs = tsMs;
        const mid = String(m.id || `m-${i}`);
        if (m.role === "user") {
          if (countInput(m)) userRoundCount += 1;
          const rawTxt = typeof m.content === "string" ? m.content : typeof m.content?.content === "string" ? m.content.content : typeof m.content?.text === "string" ? m.content.text : "";
          const cleaned = visibleText(cleanFeedUserText(rawTxt));
          if (!cleaned) continue;
          if (tsMs > latestUserTs) latestUserTs = tsMs;
          const fullText = cleaned;
          const truncated = fullText.length > 260;
          const preview = truncated ? `${fullText.slice(0, 260).trim()}\u2026` : fullText;
          items.push({ id: mid, kind: "user", preview, fullText, truncated, tsMs });
        } else if (m.role === "assistant") {
          const rawTxt = typeof m.content === "string" ? m.content : typeof m.content?.text === "string" ? m.content.text : "";
          const cleaned = visibleText(cleanFeedAssistantText(rawTxt));
          if (!cleaned) continue;
          const msgDocs = extractDocPathsFromText(cleaned, workingDir);
          for (const dp of msgDocs) pushDoc(dp);
          items.push({ id: mid, kind: "assistant", text: cleaned, docPaths: msgDocs.slice(0, 3), tsMs });
        } else if (m.role === "tool_use") {
          const rawName = m.content?.mcpToolName || m.content?.toolName || m.content?.name || m.toolName || "tool";
          const inp = toolInput(m.content);
          if (!inp.toolSummary) inp.toolSummary = m.toolSummary || m.agentMeta?.toolSummary;
          const human = humanizeToolAction(rawName, inp, locale);
          const pCand = inp.path || inp.Path || inp.file_path || inp.TargetFile || "";
          if (safeBase(pCand)) for (const dp of extractDocPathsFromText(String(pCand), workingDir)) pushDoc(dp);
          const step = { label: human.short, action: human.action || human.short, detail: human.detail, tsMs };
          const prev = items[items.length - 1];
          if (prev && prev.kind === "tools") {
            prev.steps.push(step);
            prev.count = prev.steps.length;
            prev.latestShort = step.action;
            prev.latestDetail = step.detail;
            prev.tsMs = tsMs || prev.tsMs;
          } else {
            items.push({
              id: `tools-${mid}`,
              kind: "tools",
              count: 1,
              latestShort: step.action,
              latestDetail: step.detail,
              steps: [step],
              tsMs
            });
          }
        } else if (m.role === "error") {
          const errStr = typeof m.content === "string" ? m.content : m.content?.message || "";
          const cleanErr = sanitizeHumanText(visibleText(errStr), 260) || (isEn ? "Execution encountered an issue." : "\u6267\u884C\u9047\u5230\u5F02\u5E38\uFF0C\u5EFA\u8BAE\u76F4\u8FBE\u4F1A\u8BDD\u67E5\u770B\u3002");
          items.push({ id: mid, kind: "error", text: cleanErr, tsMs });
        }
      }
      const startedAt = latestUserTs || earliestTs || parseTimestampMs(digest?.lastActivityAt || idxMeta?.lastActivityAt || "") || 0;
      const liveAction = !isArchived && phase === "running" ? liveTool?.inFlight ? liveTool.human.detail : isEn ? "Generating response\u2026" : "\u6B63\u5728\u751F\u6210\u56DE\u590D\u2026" : "";
      let contentStamp = 0;
      for (const ch of JSON.stringify(items)) contentStamp = contentStamp * 31 + ch.charCodeAt(0) | 0;
      const pendingQuestion = isArchived ? "" : visibleText(extractPendingQuestion(digest, liveSt));
      const runtime = liveSt?.state;
      const reason = visibleText([
        runtime?.error?.message,
        runtime?.error,
        runtime?.blockedReason,
        runtime?.blocked_reason,
        digest?.error?.message,
        digest?.error,
        digest?.blocked_reason,
        digest?.blockedReason
      ].find((value) => typeof value === "string" && value.trim())).slice(0, 240);
      const blocked = [digest?.phase, runtime?.phase, runtime?.activity?.phase, runtime?.status, digest?.receipt_status].some((value) => String(value || "").toLowerCase() === "blocked");
      const activeAction = liveTool?.inFlight ? liveTool.human.action || liveTool.human.short : "";
      const pendingInteractions = isArchived ? [] : resolvePendingInteractionsForSession(scope.scopedId, { role, title: rawTitle }).map((item) => ({ ...item, title: visibleText(item.title) }));
      const effectivePhase = blocked ? "blocked" : !isArchived && pendingInteractions.length > 0 && phase !== "error" && phase !== "stopped" && phase !== "interrupted" ? "waiting" : phase;
      const effectiveRuntimeState = ["running", "waiting", "queued", "stopped", "interrupted"].includes(effectivePhase) ? effectivePhase : "idle";
      const knownRounds = ownLead?.roundCount ?? roundsBySession.get(scope.scopedId);
      const feedRoundCount = Math.max(1, knownRounds || 0, userRoundCount);
      const feedRoundCountAtLeast = Boolean(
        (ownLead ? ownLead.roundCountAtLeast : roundsAtLeastBySession.get(scope.scopedId)) || knownRounds == null && histRes.data.hasMore === true
      );
      const feedSignature = [
        role,
        modelDisplay?.name,
        feedRoundCount,
        feedRoundCountAtLeast ? "1" : "0",
        sessionUrl,
        effectivePhase,
        reason,
        blocked,
        activeAction,
        outcome || "",
        liveAction,
        items.length,
        contentStamp,
        docPaths.join("|"),
        pendingInteractions.map((x) => `${x.companionId}:${x.ref}`).join(","),
        pendingQuestion
      ].join("::");
      const payload = {
        changed: true,
        feedRevision: currentRev,
        sessionId: scope.scopedId,
        nextCursor: histRes.data.hasMore !== false && typeof histRes.data.nextCursor === "string" ? histRes.data.nextCursor : "",
        archived: isArchived,
        title: rawTitle || role,
        role,
        label: parsedT.label,
        kind: digest || idxMeta ? kind : "",
        phase: liveSt || liveTool?.inFlight || digest || idxMeta || pendingInteractions.length > 0 ? effectivePhase : "",
        runtimeState: effectiveRuntimeState,
        outcome,
        reviewStatus: null,
        roundCount: feedRoundCount,
        roundCountAtLeast: feedRoundCountAtLeast,
        modelDisplay,
        startedAt,
        liveAction,
        reason,
        blocked,
        activeAction,
        sessionUrl,
        docPaths,
        items,
        pendingQuestion,
        pendingInteractions,
        feedSignature,
        updatedAt: now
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
      const currentSessionId = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : typeof args.currentSessionId === "string" ? args.currentSessionId.trim() : "";
      const currentScope = parseScopedSessionId(currentSessionId);
      let devices = [{ deviceId: "local", deviceName: "\u672C\u673A", local: true, available: true }];
      const [dRes, sRes, , overview] = await Promise.all([
        hostCall("cindy_helper", "list_history_devices", {}).catch(() => ({ ok: false, data: null })),
        hostCall("cindy_helper", "list_sessions", {
          device: "all",
          time_field: "activity",
          order: "desc",
          include_deleted: false,
          limit: Math.max(limit, SESSION_INDEX_PAGE_LIMIT)
        }).catch(() => ({ ok: false, data: null })),
        ensureCompanionsWatch().catch(() => {
        }),
        overviewHandler({ action: "read", force: true }).catch(() => null)
      ]);
      const localView = overview?.payload?.nodes ? overview.payload : null;
      if (dRes.ok && Array.isArray(dRes.data?.devices) && dRes.data.devices.length > 0) {
        const local2 = dRes.data.devices.find((d) => d.local && d.deviceId && d.deviceId !== "local");
        if (local2) localDeviceId = local2.deviceId;
        devices = dRes.data.devices.map((d) => ({
          deviceId: d.deviceId,
          deviceName: d.deviceName || d.deviceId,
          local: Boolean(d.local),
          available: d.available !== false
        }));
      }
      const probeIndex = /* @__PURE__ */ new Map();
      const rootCandidates = [];
      const secondaryCandidates = [];
      const seen = /* @__PURE__ */ new Set();
      if (sRes.ok && sRes.data) {
        const groups = Array.isArray(sRes.data.groups) ? sRes.data.groups.map((g) => g && Array.isArray(g.sessions) ? { ...g, sessions: g.sessions.slice() } : g) : Array.isArray(sRes.data.sessions) ? [{ ok: true, deviceId: "local", deviceName: "\u672C\u673A", local: true, sessions: sRes.data.sessions.slice(), hasMore: sRes.data.hasMore, has_more: sRes.data.has_more, nextCursor: sRes.data.nextCursor, next_cursor: sRes.data.next_cursor }] : [];
        await mapLimited(groups.filter((g) => g && g.ok !== false && Array.isArray(g.sessions)), async (grp) => {
          const isLocal = Boolean(grp.local);
          if (isLocal && localView) return;
          const maxPages = isLocal ? MAX_SESSION_INDEX_PAGES : MAX_REMOTE_SWITCHER_PAGES;
          const seenCursors = /* @__PURE__ */ new Set();
          let page = grp;
          let pages = 1;
          while (page) {
            const hasMore = Boolean(page.hasMore || page.has_more);
            const cursor = typeof (page.nextCursor || page.next_cursor) === "string" ? String(page.nextCursor || page.next_cursor).trim() : "";
            if (!hasMore && !cursor || !cursor || seenCursors.has(cursor) || pages >= maxPages) break;
            seenCursors.add(cursor);
            pages += 1;
            const nextRes = await hostCall("cindy_helper", "list_sessions", {
              device: isLocal ? "local" : grp.deviceId || "local",
              time_field: "activity",
              order: "desc",
              include_deleted: false,
              limit: Math.max(limit, SESSION_INDEX_PAGE_LIMIT),
              cursor
            }).catch(() => ({ ok: false, data: null }));
            const nextPage = nextRes?.ok && nextRes.data ? Array.isArray(nextRes.data.groups) ? nextRes.data.groups.find((g) => g && g.ok !== false && (isLocal ? g.local || g.deviceId === "local" : !g.local && g.deviceId === grp.deviceId)) : isLocal ? nextRes.data : null : null;
            if (!nextPage || !Array.isArray(nextPage.sessions)) break;
            grp.sessions.push(...nextPage.sessions);
            page = nextPage;
          }
        }, MAX_ACTIVE_ENRICH_CONCURRENCY);
        for (const grp of groups) {
          if (!grp || grp.ok === false || !Array.isArray(grp.sessions)) continue;
          const isLocal = Boolean(grp.local);
          if (isLocal && grp.deviceId && grp.deviceId !== "local") localDeviceId = grp.deviceId;
          const devName = grp.deviceName || (isLocal ? "\u672C\u673A" : grp.deviceId);
          const devIdForScope = isLocal ? null : grp.deviceId || null;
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
              rawTitle: s.title || "",
              title: liveCompName || s.title || "",
              companionName: liveCompName || s.companionName || s.botName || s.companion?.name || ""
            });
            const status = String(s.status || "").toLowerCase();
            const source = String(s.source || "").toLowerCase();
            const titleStr = String(liveCompName || s.title || "").trim();
            if (source === "scheduler" || source === "plugin-page" || status === "archived" || status === "deleted" || s.archived === true || /^\[Schedule\]/i.test(titleStr)) {
              continue;
            }
            const parsed = parseScopedSessionId(s.id);
            const rawId = parsed.rawSessionId;
            const explicitParentRaw = s.parentSessionId || s.parent_session_id || s.leadSessionId || "";
            const explicitParent = explicitParentRaw ? scopeSessionId(parsed.deviceId || devIdForScope, explicitParentRaw) : "";
            if (explicitParent) {
              childToParentMap.set(scopedId, explicitParent);
              if (isLocal) linkWorkerToLead(rawId, explicitParent);
            }
            const isKnownChild = Boolean(
              explicitParent || isLocal && workerToLeads.has(rawId) || childToParentMap.has(scopedId)
            );
            const isCanonicalCompanion = isCompanionRoot(s);
            const isOrcaLead = s.orcaRole === "lead";
            const isWorker = isOrcaMember(s);
            const hasUserSend = Boolean(s.userSendAt || s.user_send_at);
            const rootCandidateObj = {
              id: scopedId,
              scopedId,
              rawId,
              title: liveCompName || s.title || s.id,
              isOrcaLead,
              isLocal,
              deviceId: grp.deviceId || "local",
              deviceName: devName,
              workingDir: s.workingDir || "",
              lastActivityMs: parseTimestampMs(s.lastActivityAt || s.updatedAt || s.createdAt || ""),
              sessionUrl: buildSessionUrl(s.id, devIdForScope, s.sessionUrl)
            };
            if (isWorker || !isCanonicalCompanion && (isKnownChild || isOrcaLead || !hasUserSend)) {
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
                rootFallback: !explicitParent && !isWorker && (isOrcaLead && !isKnownChild || hasUserSend) ? rootCandidateObj : null
              });
              continue;
            }
            rootCandidates.push(rootCandidateObj);
          }
        }
      }
      const toProbe = [];
      for (const sec of secondaryCandidates) {
        const verifyUnparentedHuman = !sec.explicitParent && !sec.isWorker && sec.hasUserSend;
        if (verifyUnparentedHuman && openingBySession.has(sec.scopedId)) {
          const first2 = openingBySession.get(sec.scopedId);
          if (first2) {
            const verifiedParent = detectUpstreamParent(
              [first2],
              null,
              probeIndex.get(sec.scopedId),
              false,
              parseScopedSessionId(sec.scopedId),
              probeIndex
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
          sec.explicitParent || !verifyUnparentedHuman && (childToParentMap.has(sec.scopedId) || probedNoParentSet.has(sec.scopedId) || sec.isLocal && workerToLeads.get(sec.rawId)?.size > 0) || verifyUnparentedHuman && openingBySession.has(sec.scopedId)
        );
        if (!hasCached) {
          toProbe.push(sec);
        }
      }
      await mapLimited(toProbe, (sec) => probeChildParent(sec.scopedId, probeIndex));
      for (const sec of secondaryCandidates) {
        if (sec.confirmedIndependent || sec.explicitParent || sec.isWorker || !sec.hasUserSend) continue;
        if (!openingBySession.has(sec.scopedId)) continue;
        const first2 = openingBySession.get(sec.scopedId);
        if (!first2) continue;
        const verifiedParent = detectUpstreamParent(
          [first2],
          null,
          probeIndex.get(sec.scopedId),
          false,
          parseScopedSessionId(sec.scopedId),
          probeIndex
        );
        if (!verifiedParent) {
          childToParentMap.delete(sec.scopedId);
          if (sec.isLocal) workerToLeads.delete(sec.rawId);
          probedNoParentSet.set(sec.scopedId, true);
          sec.confirmedIndependent = true;
        }
      }
      const activeChildrenByParent = /* @__PURE__ */ new Map();
      const recordParentChild = (parentId, childId) => {
        if (!parentId || !childId) return;
        const pParsed = parseScopedSessionId(parentId);
        for (const key2 of [pParsed.scopedId]) {
          if (!key2) continue;
          let set = activeChildrenByParent.get(key2);
          if (!set) {
            set = /* @__PURE__ */ new Set();
            activeChildrenByParent.set(key2, set);
          }
          set.add(childId);
        }
      };
      for (const sec of secondaryCandidates) {
        if (sec.confirmedIndependent) {
          if (sec.rootFallback) rootCandidates.push(sec.rootFallback);
          continue;
        }
        let parentId = sec.explicitParent || childToParentMap.get(sec.scopedId) || "";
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
      let effectiveCurrentRootId = "";
      if (currentScope.scopedId) {
        const mappedParent = childToParentMap.get(currentScope.scopedId) || (!currentScope.isRemote && workerToLeads.get(currentScope.rawSessionId)?.size > 0 ? [...workerToLeads.get(currentScope.rawSessionId)][0] : "");
        if (mappedParent && !rootCandidates.some((r) => r.scopedId === currentScope.scopedId)) {
          const visited = /* @__PURE__ */ new Set([currentScope.scopedId]);
          let candidate = mappedParent;
          while (candidate && !visited.has(candidate)) {
            if (rootCandidates.some((r) => r.scopedId === candidate)) {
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
      const sessions = localView ? menuRoots(localView, currentScope.scopedId) : [];
      const excludedIds = menuExclusions.get(localView);
      const canKeepCurrent = (row) => row && !scheduled(row) && !excluded(row) && !excludedIds?.has(row.id) && !isCompanionRoot(row) && !ownerId(row) && !isOrcaMember(row) && !row.parentSessionId;
      const selected = sessions.find((r) => r.selected);
      if (selected) effectiveCurrentRootId = selected.id;
      const known = new Set(sessions.map((r) => r.id));
      const fallback = rootCandidates.filter((r) => !localView || !r.isLocal);
      const runtime = /* @__PURE__ */ new Map();
      const probes = /* @__PURE__ */ new Set();
      function descendants(root) {
        const ids = /* @__PURE__ */ new Set([root]);
        for (const id of ids) for (const child of activeChildrenByParent.get(id) || []) ids.add(child);
        return ids;
      }
      for (const r of fallback) for (const id of descendants(r.id)) probes.add(id);
      await mapLimited([...probes], async (id) => {
        const meta = probeIndex.get(id);
        if (!meta || excluded(meta) || scheduled(meta)) return;
        let row = meta;
        if (!row.phase && !row.queuedCount) {
          const result = await hostCall("cindy_helper", "get_task_digest", { session_id: id }).catch(() => null);
          if (!result?.ok || result.data?.ok === false || excluded(result.data)) return;
          row = { ...meta, ...result.data };
        }
        const phase = mapPhaseString(row.phase);
        if (["running", "queued", "waiting"].includes(phase) || row.phase === "waiting_interaction" || row.queuedCount > 0 || row.queued_count > 0 || row.pending_question) runtime.set(id, "active");
        else if (phase === "error" || phase === "needs_fix") runtime.set(id, "error");
        else if (listed(row) && !ownerId(meta) && !isCompanionRoot(meta) && !isOrcaMember(meta) && !meta.parentSessionId) runtime.set(id, "pending");
      });
      for (const r of rootCandidates) {
        if (known.has(r.id)) continue;
        const current = r.id === effectiveCurrentRootId && canKeepCurrent(probeIndex.get(r.id));
        if (scheduled(probeIndex.get(r.id))) continue;
        if (localView && r.isLocal && !current) continue;
        const ids = [...descendants(r.id)];
        const activeChildCount = ids.filter((id) => id !== r.id && runtime.get(id) === "active").length;
        const pendingCount = ids.filter((id) => runtime.get(id) === "error" || id === r.id && runtime.get(id) === "pending").length;
        if (!current && !activeChildCount && !pendingCount && !runtime.has(r.id)) continue;
        sessions.push({
          ...r,
          activeChildCount,
          pendingCount,
          hasCollab: activeChildCount > 0,
          phase: runtime.get(r.id) === "active" ? "running" : "idle",
          isPartner: isCompanionRoot(probeIndex.get(r.id))
        });
      }
      if (currentScope.scopedId && !effectiveCurrentRootId && !known.has(currentScope.scopedId)) {
        const row = probeIndex.get(currentScope.scopedId);
        if (canKeepCurrent(row) && !["deleted", "archived"].includes(row.status)) {
          effectiveCurrentRootId = currentScope.scopedId;
          sessions.push({
            id: row.id,
            title: row.title || row.id,
            isLocal: !currentScope.isRemote,
            isPartner: isCompanionRoot(row),
            workingDir: row.workingDir,
            activeChildCount: 0
          });
        }
      }
      sessions.sort((a, b) => Number(!!b.isPartner) - Number(!!a.isPartner));
      return {
        ok: true,
        payload: {
          devices,
          sessions,
          activeRootSessionId: effectiveCurrentRootId,
          generatedAt: getNow()
        }
      };
    }
    async function readKv(strict = false) {
      const f = getFetch();
      if (!f) return {};
      try {
        const res = await f("/kv");
        if (!res?.ok) throw new Error("KV read failed");
        const parsed = await res.json();
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Invalid KV response");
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
        const nextPatch = typeof updater === "function" ? updater(kv) : updater;
        const merged = { ...kv, ...nextPatch };
        const res = await f("/kv", { method: "PUT", body: JSON.stringify(merged) });
        return Boolean(res?.ok);
      }).catch(() => false);
      return kvWriteChain;
    }
    async function handleFlowTeamOptions(args = {}) {
      const kv = await readKv();
      const savedPresets = Array.isArray(kv[FLOW_PRESETS_KV_KEY]) ? kv[FLOW_PRESETS_KV_KEY].map((p, i) => normalizeTeamPreset(p, i)).filter(Boolean) : [];
      const presets = savedPresets.length > 0 ? savedPresets : DEFAULT_FLOW_PRESETS;
      const personalRoles = Array.isArray(kv[FLOW_ROLES_KV_KEY]) ? kv[FLOW_ROLES_KV_KEY].map((r, i) => normalizeTeamRole(r, i)).filter(Boolean) : [];
      const c = getCindy();
      const canPickModel = typeof c?.pickModel === "function";
      const canLaunchExisting = typeof c?.targets?.send === "function" && typeof c?.targets?.resolve === "function";
      const canLaunchNew = typeof c?.tasks?.create === "function" && typeof c?.tasks?.send === "function";
      return {
        ok: true,
        payload: {
          presets,
          personalRoles,
          canPickModel,
          canLaunchExisting,
          canLaunchNew,
          sessionId: typeof args.sessionId === "string" ? args.sessionId : ""
        }
      };
    }
    async function handleFlowSavePresets(args = {}) {
      if (args.saveRole || args.removeRoleId) {
        const role = args.saveRole ? normalizeTeamRole(args.saveRole, 0) : null;
        if (args.saveRole && !role) return { ok: false, message: "\u89D2\u8272\u540D\u79F0\u4E0D\u80FD\u4E3A\u7A7A" };
        let nextRoles = [];
        const ok2 = await patchKv((kv) => {
          const cur = Array.isArray(kv[FLOW_ROLES_KV_KEY]) ? kv[FLOW_ROLES_KV_KEY].map((r, i) => normalizeTeamRole(r, i)).filter(Boolean) : [];
          nextRoles = cur.filter((r) => r.id !== (role ? role.id : args.removeRoleId));
          if (role) nextRoles.unshift(role);
          nextRoles = nextRoles.slice(0, 40);
          return { [FLOW_ROLES_KV_KEY]: nextRoles };
        });
        return ok2 ? { ok: true, payload: { personalRoles: nextRoles } } : { ok: false, message: "\u4FDD\u5B58\u89D2\u8272\u5E93\u5931\u8D25" };
      }
      if (args.resetDefault) {
        const ok2 = await patchKv({ [FLOW_PRESETS_KV_KEY]: DEFAULT_FLOW_PRESETS });
        if (!ok2) return { ok: false, message: "\u4FDD\u5B58\u6A21\u677F\u5931\u8D25" };
        return { ok: true, payload: { presets: DEFAULT_FLOW_PRESETS } };
      }
      const presets = Array.isArray(args.presets) ? args.presets.map((p, i) => normalizeTeamPreset(p, i)).filter(Boolean).slice(0, 16) : [];
      if (presets.length === 0) return { ok: false, message: "\u81F3\u5C11\u9700\u8981\u4E00\u4E2A\u6709\u6548\u6A21\u677F" };
      const ok = await patchKv({ [FLOW_PRESETS_KV_KEY]: presets });
      return ok ? { ok: true, payload: { presets } } : { ok: false, message: "\u4FDD\u5B58\u6A21\u677F\u5931\u8D25" };
    }
    async function handleFlowLaunchTeam(args = {}) {
      const c = getCindy();
      const roles = (Array.isArray(args.roles) ? args.roles : []).map((r, i) => normalizeTeamRole(r, i)).filter((r) => r && r.enabled !== false).slice(0, 12);
      if (roles.length === 0) return { ok: false, message: "\u8BF7\u81F3\u5C11\u6307\u5B9A 1 \u4F4D\u534F\u540C\u89D2\u8272" };
      const presetName = typeof args.presetName === "string" && args.presetName.trim() ? args.presetName.trim().slice(0, 60) : "\u534F\u540C\u6210\u5458";
      const taskPrompt = typeof args.taskPrompt === "string" ? args.taskPrompt.trim().slice(0, 8e3) : "";
      const sourceSessionId = typeof args.sourceSessionId === "string" ? args.sourceSessionId.trim() : "";
      const requestKey = typeof args.requestKey === "string" && args.requestKey.trim() ? args.requestKey.trim().slice(0, 100) : `studio-flow-${Date.now()}`;
      const roleLines = roles.map((r, i) => {
        const modelNote = r.modelRoute?.model ? `\uFF08\u6A21\u578B\u504F\u597D\uFF1A${r.modelRoute.model}\uFF09` : r.modelHint ? `\uFF08\u6A21\u578B\u504F\u597D\uFF1A${r.modelHint}\uFF09` : "";
        return `${i + 1}. **${r.role}**${modelNote}\uFF1A${r.prompt || "\u6309\u4E3B\u63A7\u6307\u6D3E\u76EE\u6807\u63A8\u8FDB\u5E76\u56DE\u62A5\u7ED3\u8BBA"}`;
      });
      const text = [
        taskPrompt || `\u8BF7\u5728\u5F53\u524D\u4EFB\u52A1\u6309\u300C${presetName}\u300D\u6DFB\u52A0 ${roles.length} \u4F4D\u534F\u540C\u6210\u5458\u5E76\u7ACB\u5373\u63A8\u8FDB\u3002`,
        "",
        "\u6210\u5458\u6E05\u5355\uFF08\u8BF7\u5148\u7528 list_workers \u6838\u5BF9\u5DF2\u6709\u56E2\u961F\uFF0C\u82E5\u672A\u5F00\u542F\u56E2\u961F\u5148 start_team\uFF0C\u518D\u4EC5\u521B\u5EFA\u7F3A\u5931\u89D2\u8272\uFF09\uFF1A",
        ...roleLines,
        "",
        "\u6253\u56DE\u8FD4\u4FEE\u65F6\u8BF7\u5728\u6D3E\u5355\u5F00\u5934\u6807\u6CE8 `[flow <\u6A21\u5757\u540D> return <\u8F6E\u6B21>]`\uFF0C\u4FBF\u4E8E\u5DE5\u4F5C\u6D41\u753B\u5E03\u81EA\u52A8\u7ED8\u5236\u8FD4\u4FEE\u56DE\u73AF\u3002"
      ].join("\n");
      if (sourceSessionId && typeof c?.targets?.send === "function" && typeof c?.targets?.resolve === "function") {
        const scope = parseScopedSessionId(sourceSessionId);
        if (!scope.isRemote && scope.rawSessionId) {
          const resolved = await c.targets.resolve({ session: scope.rawSessionId }).catch(() => null);
          if (resolved && resolved.kind === "task" && resolved.id === scope.rawSessionId) {
            const sent = await c.targets.send({
              target: { kind: "task", id: resolved.id },
              requestKey: `${requestKey}:send`,
              text,
              delivery: "queue"
            });
            if (!sent?.taskId || sent.accepted !== true) {
              return { ok: false, message: sent?.message || "\u672A\u80FD\u5411\u5F53\u524D\u4F1A\u8BDD\u63D0\u4EA4\u534F\u540C\u8BF7\u6C42" };
            }
            bumpRelatedLeads(scope.rawSessionId, true);
            return {
              ok: true,
              payload: {
                taskId: sent.taskId,
                sessionUrl: buildSessionUrl(sent.taskId),
                roleCount: roles.length,
                targetMode: "existing"
              }
            };
          }
        }
      }
      if (typeof c?.tasks?.create === "function" && typeof c?.tasks?.send === "function") {
        const created = await c.tasks.create({
          requestKey: `${requestKey}:create`,
          title: clipChars(taskPrompt || `\u534F\u540C \xB7 ${presetName}`, 64)
        });
        if (!created?.taskId) return { ok: false, message: created?.message || "\u65B0\u5EFA\u534F\u540C\u4EFB\u52A1\u5931\u8D25" };
        if (typeof c.tasks.startTeam === "function") {
          try {
            await c.tasks.startTeam({ taskId: created.taskId });
          } catch {
          }
        }
        await c.tasks.send({
          taskId: created.taskId,
          requestKey: `${requestKey}:send`,
          text
        });
        return {
          ok: true,
          payload: {
            taskId: created.taskId,
            sessionUrl: buildSessionUrl(created.taskId),
            roleCount: roles.length,
            targetMode: "new"
          }
        };
      }
      return { ok: false, message: "\u5F53\u524D Cindy \u5BBF\u4E3B\u4E0D\u652F\u6301\u76F4\u63A5\u6295\u9012\u534F\u540C\u914D\u7F6E" };
    }
    async function handleFlowPickModel(args = {}) {
      const c = getCindy();
      if (typeof c?.pickModel !== "function") {
        return { ok: false, message: "\u5F53\u524D Cindy \u7248\u672C\u6682\u4E0D\u652F\u6301\u539F\u751F\u6A21\u578B\u9009\u62E9\u5668" };
      }
      const res = await c.pickModel({
        ...args.initial ? { initial: args.initial } : {},
        allowRemote: Boolean(args.allowRemote)
      });
      return {
        ok: true,
        payload: {
          ok: Boolean(res?.ok),
          cleared: Boolean(res?.cleared),
          route: res?.route || null
        }
      };
    }
    async function handleFlowInteractionDetail(args = {}) {
      const isEn = String(args.locale || "").toLowerCase().startsWith("en");
      const companionId = typeof args.companionId === "string" ? args.companionId.trim() : "";
      const interactionRef = typeof args.interactionRef === "string" ? args.interactionRef.trim() : "";
      if (!companionId || !interactionRef) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "INVALID_PARAMS",
            message: isEn ? "Missing interaction identifier." : "\u7F3A\u5C11\u5F85\u5904\u7406\u8BF7\u6C42\u6807\u8BC6\u3002"
          }
        };
      }
      const c = getCindy();
      if (!c?.companions || typeof c.companions.interaction !== "function") {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "UNSUPPORTED_CAPABILITY",
            message: isEn ? "This Cindy version does not support in-panel companion approvals yet." : "\u5F53\u524D Cindy \u7248\u672C\u6682\u4E0D\u652F\u6301\u5728\u4FA7\u680F\u8BFB\u53D6\u4F19\u4F34\u8BF7\u6C42\u8BE6\u60C5\u3002"
          }
        };
      }
      if (companionsState.denied) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "PERMISSION_DENIED",
            message: isEn ? "Companion permission was denied. Enable it in plugin details." : "\u672A\u6388\u4E88\u4F19\u4F34\u67E5\u770B\u6743\u9650\uFF0C\u53EF\u5728\u63D2\u4EF6\u8BE6\u60C5\u9875\u91CD\u65B0\u786E\u8BA4\u6388\u6743\u3002"
          }
        };
      }
      try {
        const res = await c.companions.interaction({ companionId, interactionRef });
        const raw = res?.interaction || null;
        if (!raw || typeof raw !== "object") {
          pruneCompanionInteraction(companionId, interactionRef);
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "TARGET_UNAVAILABLE",
              cleared: true,
              message: isEn ? "This request is no longer waiting." : "\u8BE5\u8BF7\u6C42\u5DF2\u88AB\u5904\u7406\u6216\u4E0D\u518D\u7B49\u5F85\u3002"
            }
          };
        }
        const kind = ["question", "permission", "plan", "other"].includes(raw.kind) ? raw.kind : "other";
        const sanitized = {
          companionId,
          interactionRef,
          kind,
          title: typeof raw.title === "string" ? raw.title : null
        };
        if (kind === "question") {
          sanitized.questions = Array.isArray(raw.questions) ? raw.questions.map((q) => ({
            question: typeof q?.question === "string" ? q.question : "",
            header: typeof q?.header === "string" ? q.header : "",
            multiSelect: Boolean(q?.multiSelect),
            options: Array.isArray(q?.options) ? q.options.filter((o) => o && typeof o.label === "string" && o.label.trim()).map((o) => ({
              label: o.label,
              description: typeof o.description === "string" ? o.description : ""
            })) : []
          })) : [];
        } else if (kind === "permission") {
          sanitized.action = typeof raw.action === "string" ? raw.action : "tool";
          sanitized.tool = typeof raw.tool === "string" ? raw.tool : "";
          sanitized.subject = typeof raw.subject === "string" ? raw.subject : "";
          sanitized.preview = typeof raw.preview === "string" ? raw.preview.slice(0, 4e3) : "";
          sanitized.allowHere = raw.allowHere === true;
        } else if (kind === "plan") {
          sanitized.plan = typeof raw.plan === "string" ? raw.plan.slice(0, 2e4) : "";
          sanitized.truncated = Boolean(raw.truncated);
          sanitized.allowHere = raw.allowHere === true;
        }
        return { ok: true, payload: { ok: true, interaction: sanitized } };
      } catch (err) {
        const code = parseCompanionErrorCode(err);
        if (code === "PERMISSION_DENIED") {
          companionsState.denied = true;
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "PERMISSION_DENIED",
              message: isEn ? "Companion permission was denied. Enable it in plugin details." : "\u672A\u6388\u4E88\u4F19\u4F34\u67E5\u770B\u6743\u9650\uFF0C\u53EF\u5728\u63D2\u4EF6\u8BE6\u60C5\u9875\u91CD\u65B0\u786E\u8BA4\u6388\u6743\u3002"
            }
          };
        }
        if (code === "TARGET_UNAVAILABLE") {
          pruneCompanionInteraction(companionId, interactionRef);
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "TARGET_UNAVAILABLE",
              cleared: true,
              message: isEn ? "This request was already handled or is no longer waiting." : "\u8BE5\u8BF7\u6C42\u5DF2\u88AB\u5904\u7406\u6216\u4E0D\u518D\u7B49\u5F85\u3002"
            }
          };
        }
        if (code === "HOST_NOT_READY") {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "HOST_NOT_READY",
              message: isEn ? "Cindy is still starting up. Please try again shortly." : "Cindy \u670D\u52A1\u6682\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002"
            }
          };
        }
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: code || "INVALID_PARAMS",
            message: isEn ? "Unable to load request details." : "\u6682\u65F6\u672A\u80FD\u8BFB\u53D6\u8BE5\u5F85\u5904\u7406\u8BF7\u6C42\u7684\u8BE6\u60C5\u3002"
          }
        };
      }
    }
    async function handleFlowInteractionAnswer(args = {}) {
      const isEn = String(args.locale || "").toLowerCase().startsWith("en");
      const companionId = typeof args.companionId === "string" ? args.companionId.trim() : "";
      const interactionRef = typeof args.interactionRef === "string" ? args.interactionRef.trim() : "";
      const openInCindy = Boolean(args.openInCindy);
      const answer = args.answer && typeof args.answer === "object" ? args.answer : null;
      if (!companionId || !interactionRef) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "INVALID_PARAMS",
            message: isEn ? "Missing interaction identifier." : "\u7F3A\u5C11\u5F85\u5904\u7406\u8BF7\u6C42\u6807\u8BC6\u3002"
          }
        };
      }
      const c = getCindy();
      if (!c?.companions) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "UNSUPPORTED_CAPABILITY",
            message: isEn ? "This Cindy version does not support companion approvals." : "\u5F53\u524D Cindy \u7248\u672C\u6682\u4E0D\u652F\u6301\u4F19\u4F34\u539F\u4F4D\u5BA1\u6279\u3002"
          }
        };
      }
      if (companionsState.denied) {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "PERMISSION_DENIED",
            message: isEn ? "Companion permission was denied. Enable it in plugin details." : "\u672A\u6388\u4E88\u4F19\u4F34\u67E5\u770B\u6216\u4F5C\u7B54\u6743\u9650\uFF0C\u53EF\u5728\u63D2\u4EF6\u8BE6\u60C5\u9875\u91CD\u65B0\u6388\u6743\u3002"
          }
        };
      }
      if (openInCindy || answer?.kind === "other") {
        if (typeof c.companions.open !== "function") {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "UNSUPPORTED_CAPABILITY",
              message: isEn ? "Unable to open companion task in Cindy." : "\u5F53\u524D\u7248\u672C\u65E0\u6CD5\u76F4\u63A5\u62C9\u8D77\u4F19\u4F34\u4EFB\u52A1\u7A97\u53E3\u3002"
            }
          };
        }
        try {
          const openRes = await c.companions.open({ companionId, interactionRef });
          return {
            ok: true,
            payload: {
              ok: true,
              opened: openRes?.opened !== false,
              method: "companions.open",
              message: isEn ? "Opened in Cindy." : "\u5DF2\u5728 Cindy \u4E3B\u7A97\u53E3\u6253\u5F00\u8BE5\u8BF7\u6C42\u3002"
            }
          };
        } catch (err) {
          const code = parseCompanionErrorCode(err);
          if (code === "PERMISSION_DENIED") companionsState.denied = true;
          if (code === "TARGET_UNAVAILABLE") pruneCompanionInteraction(companionId, interactionRef);
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: code || "TARGET_UNAVAILABLE",
              cleared: code === "TARGET_UNAVAILABLE",
              message: code === "TARGET_UNAVAILABLE" ? isEn ? "This request was already handled." : "\u8BE5\u8BF7\u6C42\u5DF2\u88AB\u5904\u7406\u6216\u4E0D\u518D\u7B49\u5F85\u3002" : isEn ? "Unable to open in Cindy right now." : "\u6682\u65F6\u65E0\u6CD5\u5728\u4E3B\u7A97\u53E3\u6253\u5F00\u8BE5\u8BF7\u6C42\u3002"
            }
          };
        }
      }
      if (typeof c.companions.answer !== "function") {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "UNSUPPORTED_CAPABILITY",
            message: isEn ? "In-panel answers are not supported on this Cindy version." : "\u5F53\u524D Cindy \u7248\u672C\u6682\u4E0D\u652F\u6301\u5728\u4FA7\u680F\u63D0\u4EA4\u56DE\u7B54\u3002"
          }
        };
      }
      let cleanAnswer = null;
      if (answer?.kind === "question" && Array.isArray(answer.answers) && answer.answers.length > 0) {
        const normalizedAnswers = answer.answers.map((item) => {
          const choices = Array.isArray(item?.choices) ? item.choices.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : [];
          const text = typeof item?.text === "string" ? item.text.trim() : "";
          return text ? { choices, text } : { choices };
        });
        if (normalizedAnswers.some((a) => a.choices.length === 0 && !a.text)) {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "INVALID_PARAMS",
              message: isEn ? "Please answer every question before submitting." : "\u8BF7\u5148\u5B8C\u6210\u6BCF\u4E00\u9053\u9898\u7684\u9009\u62E9\u6216\u586B\u5199\u518D\u63D0\u4EA4\u3002"
            }
          };
        }
        cleanAnswer = { kind: "question", answers: normalizedAnswers };
      } else if (answer?.kind === "permission" && (answer.decision === "allow" || answer.decision === "deny")) {
        cleanAnswer = { kind: "permission", decision: answer.decision };
      } else if (answer?.kind === "plan" && (answer.decision === "allow" || answer.decision === "deny")) {
        const fb = typeof answer.feedback === "string" ? answer.feedback.trim() : "";
        cleanAnswer = answer.decision === "deny" && fb ? { kind: "plan", decision: "deny", feedback: fb } : { kind: "plan", decision: answer.decision };
      } else {
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: "INVALID_PARAMS",
            message: isEn ? "Invalid answer payload." : "\u63D0\u4EA4\u7684\u5BA1\u6279\u6216\u56DE\u7B54\u53C2\u6570\u65E0\u6548\u3002"
          }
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
              message: isEn ? "Submitted." : cleanAnswer.decision === "deny" ? "\u5DF2\u62D2\u7EDD\u5E76\u540C\u6B65\u7ED9\u4F19\u4F34" : "\u5DF2\u63D0\u4EA4\u5904\u7406\u7ED3\u679C"
            }
          };
        }
        return {
          ok: true,
          payload: {
            ok: true,
            answered: false,
            cancelled: true,
            message: isEn ? "Cancelled." : "\u5DF2\u53D6\u6D88\u786E\u8BA4"
          }
        };
      } catch (err) {
        const code = parseCompanionErrorCode(err);
        if (code === "ALLOW_IN_CINDY") {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "ALLOW_IN_CINDY",
              allowInCindy: true,
              message: isEn ? "This request must be allowed in Cindy." : "\u8BE5\u8BF7\u6C42\u5185\u5BB9\u8F83\u957F\u6216\u6D89\u53CA\u5199\u6587\u4EF6\uFF0C\u8BF7\u6539\u7528\u300C\u53BB Cindy \u91CC\u5141\u8BB8\u300D\u3002"
            }
          };
        }
        if (code === "TASK_BUSY") {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "TASK_BUSY",
              message: isEn ? "Another confirmation dialog is open. Finish it first." : "\u5F53\u524D\u5DF2\u6709\u53E6\u4E00\u6761\u786E\u8BA4\u6846\u6B63\u5728\u7B49\u5F85\u5904\u7406\uFF0C\u8BF7\u5148\u5B8C\u6210\u540E\u518D\u8BD5\u3002"
            }
          };
        }
        if (code === "TARGET_UNAVAILABLE") {
          pruneCompanionInteraction(companionId, interactionRef);
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "TARGET_UNAVAILABLE",
              cleared: true,
              message: isEn ? "This request was already handled or is no longer waiting." : "\u8BE5\u8BF7\u6C42\u5DF2\u88AB\u5904\u7406\u6216\u4E0D\u518D\u7B49\u5F85\u3002"
            }
          };
        }
        if (code === "PERMISSION_DENIED") {
          companionsState.denied = true;
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "PERMISSION_DENIED",
              message: isEn ? "Companion permission was denied. Re-enable it in plugin details." : "\u672A\u83B7\u5F97\u4F19\u4F34\u67E5\u770B\u6216\u4F5C\u7B54\u6743\u9650\uFF0C\u53EF\u5728\u63D2\u4EF6\u8BE6\u60C5\u9875\u91CD\u65B0\u6388\u6743\u3002"
            }
          };
        }
        if (code === "HOST_NOT_READY") {
          return {
            ok: true,
            payload: {
              ok: false,
              errorCode: "HOST_NOT_READY",
              message: isEn ? "Cindy host is not ready yet. Please try again shortly." : "Cindy \u670D\u52A1\u6682\u672A\u5C31\u7EEA\uFF0C\u8BF7\u7A0D\u540E\u518D\u8BD5\u3002"
            }
          };
        }
        return {
          ok: true,
          payload: {
            ok: false,
            errorCode: code || "INVALID_PARAMS",
            message: isEn ? "Submission failed. Please check your answer and retry." : "\u63D0\u4EA4\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u5185\u5BB9\u540E\u91CD\u8BD5\u3002"
          }
        };
      }
    }
    const overviewRoundCache = new BoundedMap(256);
    async function overviewRounds(node, meta, force) {
      const sid = node.sessionId;
      const human = !node.ticketOrigin && !meta.parentSessionId && !isOrcaMember(meta);
      const stamp = JSON.stringify([human, meta.latestInputId || [meta.userSendAt, meta.messageCount, meta.lastActivityAt, revisionFor(sid)]]);
      const old = overviewRoundCache.get(sid);
      if (!force && old?.stamp === stamp && !old.result.roundCountAtLeast) return old.result;
      const seen = /* @__PURE__ */ new Set(), cursors = /* @__PURE__ */ new Set();
      let cursor, truncated = false;
      const matches = human ? isRealHumanUserMessage : isDispatchTurn;
      try {
        do {
          const r = await hostCall("cindy_helper", "get_chat_history", {
            session_ids: [sid],
            roles: ["user"],
            order: "desc",
            limit: 120,
            include_rewound: false,
            include_full_history: false,
            ...cursor ? { cursor } : {}
          });
          if (!r.ok || !Array.isArray(r.data?.messages)) throw Error("Incomplete history");
          for (const m of r.data.messages) {
            if (matches(m)) seen.add(m.id || m.clientId || m);
          }
          cursor = r.data.nextCursor || r.data.next_cursor;
          if (r.data.hasMore === false || !r.data.hasMore && !cursor) break;
          if (isCompanionRoot(meta) || !cursor || cursors.has(cursor) || cursors.size + 1 >= MAX_TURN_COUNT_PAGES) {
            truncated = true;
            break;
          }
          cursors.add(cursor);
        } while (cursor);
      } catch {
        truncated = true;
      }
      const prior = human ? sessionCaches.get(sid)?.maxObservedLeadRounds : roundsBySession.get(sid);
      const result = { roundCount: Math.max(1, seen.size, prior || 0), roundCountAtLeast: truncated };
      overviewRoundCache.set(sid, { stamp, result });
      return result;
    }
    const canvasState = createCanvasState(readKv, patchKv);
    async function handleFlowOverview(args) {
      if (args?.action === "canvas") {
        const result2 = await canvasState({ id: args.id, canvas: args.canvas });
        if (!args.canvas && Array.isArray(args.visible) && result2?.payload) {
          const rows = await overviewHandler({ action: "activity", ids: args.visible });
          return { ...result2, payload: { ...result2.payload, activity: rows.payload } };
        }
        return result2;
      }
      const result = await overviewHandler(args);
      const completed = result.payload?.done || (result.payload?.mode ? [args.target] : []);
      if (completed?.length) await canvasState({ completed }).catch(() => {
      });
      return result;
    }
    function ownerBlocked(t) {
      const ids = extractCompanionIdsFromMeta(
        { companion: t.companion, companionId: t.companionId, botId: t.botId },
        { botId: t.ownerBotId },
        { botId: t.owner_bot_id }
      );
      return !!(t.companion && !ids.length) || ids.some((id) => !companionsState.verified || companionsState.denied || !companionsState.map.has(id) || companionsState.map.get(id).interactions.length);
    }
    const menuExclusions = /* @__PURE__ */ new WeakMap();
    const overviewHandler = createOverview({
      activity,
      rememberMenu: (view, ids) => menuExclusions.set(view, ids),
      humanOpening: async (id) => isRealHumanUserMessage(await openingMessage(id)),
      ownerBlocked,
      overviewRounds,
      completionConflict,
      reconcile: (nodes, at) => canvasState({ reconcile: { ids: new Set(nodes.map((n) => n.id)), at } }).catch(() => {
      }),
      inboxProtected(t) {
        if (isOrcaMember(t) || isCompanionRoot(t) || t.isCanonicalCompanion || t.kind === "companion" || t.companion && t.companion.role !== "clone" || t.source && !allowedTaskSource(t.source) || t.remote || t.deviceId || t.orcaRemoteLead) return true;
        return ownerBlocked(t);
      },
      orphanProtected(t) {
        return deps.isVisible?.(t.id) || isCompanionRoot(t) || !hasCompanionsApi() || companionsState.denied || !companionsState.verified || ownerBlocked(t);
      },
      partnerName(t) {
        if (isOrcaMember(t) || t.companion?.role === "clone") return "";
        if (!isCompanionRoot(t) && !(t.kind === "companion" && !t.parentSessionId)) return "";
        return resolveCompanionDisplayName({ ...t, taskKind: "companion" }) || t.title || t.id;
      },
      async firstDispatch(id, force = false) {
        const first2 = await openingMessage(id, force);
        if (first2?.agentMeta?.origin?.kind === "orca") return dispatchSource(first2);
        if (!force && !excludedTurn(first2)) {
          const parent = reviewEnvelope(first2.agentMeta)?.request?.sessionId;
          if (parent) return parent;
        }
        if (!isDispatchTurn(first2) || !["session", "ticket"].includes(first2.agentMeta?.origin?.kind)) return "";
        return dispatchSource(first2);
      },
      read: (tool, args) => hostCall("cindy_helper", tool, args),
      write: (tool, args) => getCindy().host.call("cindy_helper", tool, args),
      phase: mapPhaseString,
      limited: mapLimited,
      now: getNow,
      foreground: () => foregroundSession.sessionId,
      epochGuard: {
        capture() {
          return {
            dropped: droppedGeneration,
            companionChange: companionChangeGeneration,
            verifiedCompanionChange: companionChangeGeneration,
            eventSeq: sessionEventSeq,
            visibleSeq: deps.visibleSeq?.() ?? 0,
            visibleFallback: deps.visibleRevisionFor ? null : deps.visibleRevision?.() ?? null
          };
        },
        hasScopeChanged(epoch, ids, allowCurrentId = "") {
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
          if (hasProtectedId && !deps.visibleRevisionFor && deps.visibleRevision && deps.visibleRevision() !== epoch.visibleFallback) return true;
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
        }
      },
      protectedRoot: (t, opts) => !opts?.allowCurrent && deps.isVisible?.(t.id) || isOrcaMember(t) || isCompanionRoot(t) || !!t.companion || !!t.ownerBotId,
      refresh: (strict) => refreshCompanions(strict),
      pending(t) {
        const comp = findCompanionMatch(extractCompanionIdsFromMeta({
          companion: t.companion,
          companionId: t.companionId,
          botId: t.botId
        }));
        return comp ? formatPendingInteractionsForCompanion(comp) : [];
      }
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
      buildFlowSnapshotModel
    };
  }

  // src/main/studioMain.js
  var visibleRevisionBySession = /* @__PURE__ */ new Map();
  var visibleChangeSeq = 0;
  var evictedVisibleSeq = 0;
  function touchVisibleRevision(sid) {
    if (!sid) return;
    visibleRevisionBySession.delete(sid);
    visibleRevisionBySession.set(sid, ++visibleChangeSeq);
    if (visibleRevisionBySession.size > 512) {
      const oldestKey = visibleRevisionBySession.keys().next().value;
      const oldestSeq = visibleRevisionBySession.get(oldestKey) || 0;
      visibleRevisionBySession.delete(oldestKey);
      if (oldestSeq > evictedVisibleSeq) evictedVisibleSeq = oldestSeq;
    }
  }
  var flowEngine = createFlowEngine({
    foregroundSeqBase: Date.now(),
    isVisible: (id) => activeConsumerSessions.has(id),
    visibleRevision: () => titlebarConsumerRevision,
    visibleSeq: () => visibleChangeSeq,
    visibleRevisionFor: (id) => visibleRevisionBySession.get(id) || 0,
    visibleEvictedSeq: () => evictedVisibleSeq
  });
  var notifyChancery = typeof BroadcastChannel === "function" ? serveChancery(flowEngine, new BroadcastChannel("sidecar.chancery.v1")) : null;
  function replyOk(callId, structuredContent, textSummary = "OK", extra = {}) {
    return cindy.send({
      type: "tool-result",
      callId,
      ok: true,
      result: {
        content: [{ type: "text", text: textSummary }],
        structuredContent,
        ...extra
      }
    });
  }
  function replyErr(callId, message) {
    return cindy.send({
      type: "tool-result",
      callId,
      ok: true,
      result: {
        isError: true,
        content: [{ type: "text", text: String(message || "Operation failed.") }]
      }
    });
  }
  async function callWorker(method, params, timeoutMs = 45e3) {
    const res = await cindy.node.request({ method, params, timeoutMs });
    if (!res || !res.ok) {
      throw new Error(res?.message || `Worker request failed: ${method}`);
    }
    return res.result;
  }
  function parseMcpJson(result) {
    if (!result || result.isError) {
      const errText = result?.content?.find((b) => b.type === "text")?.text || "Host tool failed";
      throw new Error(errText);
    }
    if (result.structuredContent && typeof result.structuredContent === "object") {
      return result.structuredContent;
    }
    const text = result.content?.find((b) => b.type === "text")?.text;
    if (!text) return {};
    try {
      return JSON.parse(text);
    } catch {
      return { rawText: text };
    }
  }
  var MAX_STORED_SESSIONS = 16;
  var MAX_DOCS_PER_SESSION = 12;
  var MAX_KV_STATE_BYTES = 44e3;
  var sessionStateStore = /* @__PURE__ */ new Map();
  var pickedDirsByScope = /* @__PURE__ */ new Map();
  var autoDirsByScope = /* @__PURE__ */ new Map();
  var autoFilesByScope = /* @__PURE__ */ new Map();
  var dismissedDirsByScope = /* @__PURE__ */ new Map();
  var uiHeartbeatByScope = /* @__PURE__ */ new Map();
  var activeConsumerSessions = /* @__PURE__ */ new Set();
  var lastActiveUiScopeKey = "";
  var pendingOpenFileRequest = null;
  var kvHydratePromise = null;
  var kvPersistTimer = null;
  var UI_HEARTBEAT_TTL_MS = 6500;
  function touchUiHeartbeat(scopeKey) {
    if (!scopeKey) return;
    const now = Date.now();
    uiHeartbeatByScope.set(scopeKey, now);
    if (uiHeartbeatByScope.size > 128) uiHeartbeatByScope.delete(uiHeartbeatByScope.keys().next().value);
    lastActiveUiScopeKey = scopeKey;
  }
  function hasActiveUiClient() {
    const now = Date.now();
    for (const [k, ts] of uiHeartbeatByScope.entries()) {
      if (now - ts <= UI_HEARTBEAT_TTL_MS) return true;
      uiHeartbeatByScope.delete(k);
    }
    return false;
  }
  function consumePendingOpenFile(scopeKey, openedPath = null) {
    const req = pendingOpenFileRequest;
    if (!req) return null;
    if (Date.now() - req.createdAt > 15e3) {
      pendingOpenFileRequest = null;
      try {
        req.resolve(false);
      } catch {
      }
      return null;
    }
    if (openedPath && openedPath !== req.path) {
      return null;
    }
    if (scopeKey) {
      getOrCreateSet(autoFilesByScope, scopeKey).add(req.path);
    }
    pendingOpenFileRequest = null;
    try {
      req.resolve(true);
    } catch {
    }
    return { id: req.id, path: req.path };
  }
  function normalizeSessionId(id) {
    if (typeof id !== "string") return "";
    const trimmed = id.trim();
    if (!trimmed) return "";
    const parts = trimmed.split("::");
    return parts[parts.length - 1].trim() || trimmed;
  }
  function resolveScopeKey(sessionId, workingDir) {
    const sid = normalizeSessionId(sessionId);
    if (sid) return `s:${sid}`;
    const dir = normalizeDirPath(workingDir);
    if (dir) return `d:${dir}`;
    return "__global__";
  }
  function getOrCreateSet(map, scopeKey) {
    const k = scopeKey || "__global__";
    let s = map.get(k);
    if (!s) {
      s = /* @__PURE__ */ new Set();
      map.set(k, s);
      if (map !== pickedDirsByScope && map.size > 128) map.delete(map.keys().next().value);
    }
    return s;
  }
  function isCindyInternalHostPath(p) {
    const norm = String(p || "").replace(/\\/g, "/");
    return norm.includes("/Library/Application Support/Cindy/") || norm.includes("/Library/Application Support/CindyGlobal/") || norm.includes("/.agents/") || norm.includes("/.claude/") || norm.includes("/.codex/") || norm.includes("/.gemini/") || norm.includes("/.config/magpie/");
  }
  var sessionCorpusCache = /* @__PURE__ */ new Map();
  var dirtyCorpus = /* @__PURE__ */ new Set();
  function getAuthPayload(sessionId, workingDir) {
    const k = resolveScopeKey(sessionId, workingDir);
    const picked = pickedDirsByScope.get(k);
    const autoD = autoDirsByScope.get(k);
    const autoF = autoFilesByScope.get(k);
    const dismissed = dismissedDirsByScope.get(k);
    const manualRoots = /* @__PURE__ */ new Set();
    if (picked) {
      for (const d of picked) manualRoots.add(d);
    }
    const autoRoots = /* @__PURE__ */ new Set();
    if (autoD) {
      for (const d of autoD) {
        if (isCindyInternalHostPath(d)) continue;
        if (!dismissed?.has(d) && !manualRoots.has(d)) autoRoots.add(d);
      }
    }
    const files = /* @__PURE__ */ new Set();
    if (autoF) {
      for (const f of autoF) {
        if (isCindyInternalHostPath(f)) continue;
        files.add(f);
      }
    }
    return {
      extraRoots: [...manualRoots],
      autoRoots: [...autoRoots],
      extraFiles: [...files]
    };
  }
  function hasBoundedMatch(haystack, needle) {
    if (!haystack || !needle) return false;
    const startsAscii = /^[A-Za-z0-9_]/.test(needle);
    let from = 0;
    while (true) {
      const idx = haystack.indexOf(needle, from);
      if (idx < 0) return false;
      const before = idx > 0 ? haystack[idx - 1] : "";
      const after = idx + needle.length < haystack.length ? haystack[idx + needle.length] : "";
      const beforeOk = !before || !(startsAscii && /[A-Za-z0-9_-]/.test(before));
      const afterOk = !after || !/[A-Za-z0-9_.-]/.test(after);
      if (beforeOk && afterOk) return true;
      from = idx + 1;
    }
  }
  function collectTextLeaves(value, out, depth = 0) {
    if (value === null || value === void 0 || depth > 8 || out.length >= 2e3) return;
    if (typeof value === "string") {
      if (value) out.push(value);
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) collectTextLeaves(item, out, depth + 1);
      return;
    }
    if (typeof value === "object") {
      for (const val of Object.values(value)) {
        collectTextLeaves(val, out, depth + 1);
      }
    }
  }
  function extractMessageCorpusText(messages) {
    const parts = [];
    for (const m of Array.isArray(messages) ? messages : []) {
      if (!m) continue;
      const content = m.content !== void 0 ? m.content : m;
      collectTextLeaves(content, parts, 0);
    }
    return parts.join("\n");
  }
  var DOC_EXT_TAIL_RE = /\.(?:docx|md|markdown|txt|srt|pdf|xlsx|pptx|csv)$/i;
  function extractCandidatePathsFromCorpus(corpus) {
    if (!corpus || typeof corpus !== "string") return [];
    const docCandidates = /* @__PURE__ */ new Set();
    const otherCandidates = /* @__PURE__ */ new Set();
    const MAX_TOTAL = 400;
    const pushCandidate = (rawVal) => {
      if (docCandidates.size + otherCandidates.size >= MAX_TOTAL) return;
      let val = String(rawVal || "").trim();
      val = val.replace(/\\+$/, "").trim();
      if (!val || val.length < 4) return;
      if (DOC_EXT_TAIL_RE.test(val)) {
        docCandidates.add(val);
      } else {
        otherCandidates.add(val);
      }
    };
    const patterns = [
      // 1. Angle-bracketed paths (standard Markdown links for paths with spaces: [name](</Users/...>))
      /<((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^<>\r\n]{3,420})>/gi,
      // 2. Markdown link targets without angle brackets (supports one level of balanced ASCII parens & CJK parens)
      /\]\(((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)(?:[^()\r\n]|\([^()\r\n]*\)){3,420})\)/gi,
      // 3. Backtick-quoted paths
      /`((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^`\r\n]{3,420})`/gi,
      // 4. Single/double-quoted paths (supports spaces & parens inside shell/Python commands)
      /["']((?:file:\/\/|\/Users\/|\/Volumes\/|\/home\/|~\/)[^"'\r\n]{3,420})["']/gi,
      // 5. Bare file:// URLs
      /file:\/\/[^\s"'<>|`\r\n,;，；。！？]+/gi,
      // 6. Bare paths with spaces ending in a known document extension
      /(?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^"'<>|`\r\n,;，；。！？]{2,360}\.(?:docx|md|markdown|txt|srt|pdf|xlsx|pptx|csv)(?=$|[\s"'<>|`\r\n,;，；。！？)\]}）】》])/gi,
      // 7. Generic bare path fallback (allows CJK parens inside folder/file names)
      /(?:\/Users\/|\/Volumes\/|\/home\/|~\/)[^\s"'<>|`\r\n,;，；。！？()\[\]【】]{3,320}/g
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(corpus)) !== null) {
        pushCandidate(m[1] || m[0] || "");
        if (docCandidates.size + otherCandidates.size >= MAX_TOTAL) break;
      }
    }
    return [...docCandidates, ...otherCandidates];
  }
  function normalizeDirPath(dir) {
    if (typeof dir !== "string") return "";
    const trimmed = dir.trim();
    if (!trimmed) return "";
    return trimmed.length > 1 ? trimmed.replace(/[\\/]+$/, "") : trimmed;
  }
  function utf8ByteLength(str2) {
    try {
      return new TextEncoder().encode(str2).length;
    } catch {
      return str2.length * 2;
    }
  }
  var ALLOWED_VIEW_MODES = /* @__PURE__ */ new Set(["word", "md", "txt", "srt", "pdf"]);
  var ALLOWED_SUB_MODES = /* @__PURE__ */ new Set(["read", "source", "preview"]);
  var EDITABLE_DOC_EXTS = /* @__PURE__ */ new Set([".docx", ".md", ".txt", ".srt"]);
  var EDITABLE_TEXT_EXTS = /* @__PURE__ */ new Set([".md", ".txt", ".srt"]);
  var UNSUPPORTED_HTML_EXTS = /* @__PURE__ */ new Set([".html", ".htm"]);
  var UNSUPPORTED_HTML_MSG = "\u534F\u540C\u7F16\u8F91\u53F0\u4E0D\u518D\u652F\u6301 HTML \u6587\u6863\u9884\u89C8\u4E0E\u7F16\u8F91\uFF0C\u8BF7\u4F7F\u7528 Cindy \u539F\u751F HTML \u9884\u89C8\uFF1B\u5F53\u524D\u652F\u6301 Word\uFF08.docx\uFF09\u3001Markdown\uFF08.md\uFF09\u3001TXT\uFF08.txt\uFF09\u3001SRT\uFF08.srt\uFF09\u4E0E PDF\uFF08.pdf\uFF09\u3002";
  function getLowerFileExt(filePath = "") {
    const raw = String(filePath || "").trim().replace(/\\/g, "/");
    const base = raw.slice(raw.lastIndexOf("/") + 1);
    const dotIdx = base.lastIndexOf(".");
    if (dotIdx <= 0) return "";
    return base.slice(dotIdx).toLowerCase();
  }
  function isUnsupportedHtmlPath(filePath = "") {
    return UNSUPPORTED_HTML_EXTS.has(getLowerFileExt(filePath));
  }
  function validateEditablePath(filePath, category = "any") {
    const ext = getLowerFileExt(filePath);
    if (UNSUPPORTED_HTML_EXTS.has(ext)) {
      return UNSUPPORTED_HTML_MSG;
    }
    if (ext === ".pdf") {
      return "PDF \u4E3A\u53EA\u8BFB\u6587\u6863\uFF0C\u7981\u6B62\u76F4\u63A5\u5199\u5165\u4FEE\u6539";
    }
    if (category === "docx") {
      if (ext !== ".docx") return `\u4EC5\u5141\u8BB8\u5411 .docx \u6587\u6863\u6267\u884C Word \u5199\u5165\uFF08\u5F53\u524D\u4E3A ${ext || "\u65E0\u6269\u5C55\u540D"}\uFF09`;
      return null;
    }
    if (category === "srt") {
      if (ext !== ".srt") return `\u4EC5\u5141\u8BB8\u5411 .srt \u6587\u6863\u6267\u884C\u5B57\u5E55\u5C40\u6539\uFF08\u5F53\u524D\u4E3A ${ext || "\u65E0\u6269\u5C55\u540D"}\uFF09`;
      return null;
    }
    if (category === "text") {
      if (!EDITABLE_TEXT_EXTS.has(ext)) {
        return `\u4E0D\u652F\u6301\u4EE5\u6587\u672C\u65B9\u5F0F\u5199\u5165 ${ext || "\u65E0\u6269\u5C55\u540D"} \u6587\u4EF6\uFF1B\u4EC5\u5141\u8BB8\u7F16\u8F91 .docx/.md/.txt/.srt`;
      }
      return null;
    }
    if (!EDITABLE_DOC_EXTS.has(ext)) {
      return `\u4E0D\u652F\u6301\u5199\u5165 ${ext || "\u65E0\u6269\u5C55\u540D"} \u6587\u4EF6\uFF1B\u4EC5\u5141\u8BB8\u7F16\u8F91 .docx/.md/.txt/.srt`;
    }
    return null;
  }
  function sanitizeDocState(raw) {
    if (!raw || typeof raw !== "object") return null;
    const viewMode = ALLOWED_VIEW_MODES.has(raw.viewMode) ? raw.viewMode : "word";
    const mdSub = ALLOWED_SUB_MODES.has(raw.mdSub) ? raw.mdSub : "read";
    const scrollTop = Number.isFinite(Number(raw.scrollTop)) ? Math.max(0, Math.round(Number(raw.scrollTop))) : 0;
    const baseMtimeMs = Number.isFinite(Number(raw.baseMtimeMs)) ? Number(raw.baseMtimeMs) : null;
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now();
    const docxParagraphEdits = Array.isArray(raw.docxParagraphEdits) ? raw.docxParagraphEdits.filter((e) => e && Number.isInteger(Number(e.pIndex)) && typeof e.text === "string").slice(0, 300).map((e) => ({ pIndex: Number(e.pIndex), text: e.text })) : [];
    const docxTableEdits = Array.isArray(raw.docxTableEdits) ? raw.docxTableEdits.filter((e) => e && typeof e.key === "string" && typeof e.text === "string").slice(0, 300).map((e) => ({
      key: e.key,
      tIndex: Number(e.tIndex) || 0,
      rowIndex: Number(e.rowIndex) || 0,
      colIndex: Number(e.colIndex) || 0,
      text: e.text
    })) : [];
    const mdDirty = Boolean(raw.mdDirty);
    const mdUndoStack = Array.isArray(raw.mdUndoStack) ? raw.mdUndoStack.map((item) => {
      if (typeof item === "string") return item;
      if (item && typeof item === "object" && typeof item.content === "string") {
        return {
          content: item.content,
          afterVersion: typeof item.afterVersion === "string" ? item.afterVersion : null,
          afterHash: typeof item.afterHash === "string" ? item.afterHash : null
        };
      }
      return null;
    }).filter(Boolean).slice(-20) : [];
    const mdDraft = (mdDirty || mdUndoStack.length > 0) && typeof raw.mdDraft === "string" ? raw.mdDraft : null;
    const stash = Array.isArray(raw.stash) ? raw.stash.filter((s) => s && typeof s.text === "string" && s.text.length > 0).slice(0, 60).map((s) => ({
      id: typeof s.id === "string" ? s.id : `stash-${Date.now()}`,
      text: s.text,
      location: typeof s.location === "string" ? s.location : "",
      context: typeof s.context === "string" ? s.context.slice(0, 800) : "",
      target: s.target && typeof s.target === "object" ? s.target : { kind: "md-read" },
      note: typeof s.note === "string" ? s.note : "",
      charOffset: Number.isInteger(Number(s.charOffset)) ? Number(s.charOffset) : -1,
      docPath: typeof s.docPath === "string" ? s.docPath : "",
      docHash: typeof s.docHash === "string" ? s.docHash : null,
      docVersion: typeof s.docVersion === "string" ? s.docVersion : null,
      stale: Boolean(s.stale),
      ...typeof s.lastError === "string" && s.lastError ? { lastError: s.lastError.slice(0, 240) } : {}
    })) : [];
    const stashGlobalNote = typeof raw.stashGlobalNote === "string" ? raw.stashGlobalNote.slice(0, 2e3) : "";
    return {
      updatedAt,
      viewMode,
      mdSub,
      scrollTop,
      baseMtimeMs,
      docxParagraphEdits,
      docxTableEdits,
      mdDraft,
      mdDirty,
      mdUndoStack,
      stash,
      stashGlobalNote
    };
  }
  function sanitizeSessionSnapshot(raw) {
    if (!raw || typeof raw !== "object") return null;
    const workingDir = normalizeDirPath(raw.workingDir);
    const activeDocPath = typeof raw.activeDocPath === "string" && raw.activeDocPath.trim() ? raw.activeDocPath.trim() : null;
    const consumedInputPath = typeof raw.consumedInputPath === "string" && raw.consumedInputPath.trim() ? raw.consumedInputPath.trim() : null;
    const sessionPaths = Array.isArray(raw.sessionPaths) ? [...new Set(raw.sessionPaths.filter((p) => typeof p === "string" && p.trim()).map((p) => p.trim()))].slice(0, 40) : [];
    const rawFilter = typeof raw.docFilter === "string" ? raw.docFilter.trim() : "all";
    const docFilter = rawFilter && rawFilter !== "session" ? rawFilter : "all";
    const showRepoDocs = Boolean(raw.showRepoDocs);
    const updatedAt = Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : Date.now();
    const manualEdits = {};
    if (raw.manualEdits && typeof raw.manualEdits === "object") {
      const mEntries = Object.entries(raw.manualEdits).filter(([k, v]) => typeof k === "string" && k.trim() && Number.isFinite(Number(v))).sort((a, b) => Number(b[1]) - Number(a[1])).slice(0, 60);
      for (const [k, v] of mEntries) {
        manualEdits[k.trim()] = Number(v);
      }
    }
    const docs = {};
    if (raw.docs && typeof raw.docs === "object") {
      const entries = Object.entries(raw.docs).filter(([k, v]) => typeof k === "string" && k.trim() && v && typeof v === "object").map(([k, v]) => [k.trim(), sanitizeDocState(v)]).filter(([, v]) => Boolean(v)).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, MAX_DOCS_PER_SESSION);
      for (const [k, v] of entries) {
        docs[k] = v;
      }
    }
    return {
      updatedAt,
      workingDir,
      activeDocPath,
      consumedInputPath,
      sessionPaths,
      docFilter,
      showRepoDocs,
      manualEdits,
      docs
    };
  }
  function pruneSessionStore() {
    if (sessionStateStore.size <= MAX_STORED_SESSIONS) return;
    const ordered = [...sessionStateStore.entries()].sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0));
    sessionStateStore.clear();
    for (const [k, v] of ordered.slice(0, MAX_STORED_SESSIONS)) {
      sessionStateStore.set(k, v);
    }
  }
  async function hydrateSessionStoreFromKv() {
    if (kvHydratePromise) return kvHydratePromise;
    kvHydratePromise = (async () => {
      try {
        if (typeof fetch !== "function") return;
        const res = await fetch("/kv");
        if (!res || !res.ok) return;
        const kv = await res.json();
        const saved = kv && typeof kv === "object" ? kv.studioSessionStates : null;
        if (saved && typeof saved === "object") {
          for (const [key2, raw] of Object.entries(saved)) {
            if (!key2 || typeof key2 !== "string") continue;
            const clean2 = sanitizeSessionSnapshot(raw);
            if (!clean2) continue;
            const existing = sessionStateStore.get(key2);
            if (!existing || (clean2.updatedAt || 0) > (existing.updatedAt || 0)) {
              sessionStateStore.set(key2, clean2);
            }
          }
          pruneSessionStore();
        }
        const savedDirs = kv && typeof kv === "object" ? kv.studioSessionPickedDirs : null;
        if (savedDirs && typeof savedDirs === "object") {
          for (const [scopeKey, list] of Object.entries(savedDirs)) {
            if (!scopeKey || !Array.isArray(list)) continue;
            const set = getOrCreateSet(pickedDirsByScope, scopeKey);
            for (const d of list) {
              if (typeof d === "string" && d.trim()) set.add(normalizeDirPath(d));
            }
          }
        }
      } catch {
      }
    })();
    return kvHydratePromise;
  }
  function buildCompactKvPayload() {
    const ordered = [...sessionStateStore.entries()].sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).slice(0, 10);
    const cloneWithLimits = (sessions, opts) => {
      const out = {};
      for (const [key2, snap] of sessions) {
        const docsOut = {};
        const docEntries = Object.entries(snap.docs || {}).sort((a, b) => {
          if (a[0] === snap.activeDocPath) return -1;
          if (b[0] === snap.activeDocPath) return 1;
          return (b[1].updatedAt || 0) - (a[1].updatedAt || 0);
        }).slice(0, opts.maxDocs);
        for (const [docPath, d] of docEntries) {
          const keepDraft = opts.maxDraftLen > 0 && typeof d.mdDraft === "string" && d.mdDraft.length <= opts.maxDraftLen;
          const keepUndo = opts.maxUndo > 0 && Array.isArray(d.mdUndoStack) ? d.mdUndoStack.slice(-opts.maxUndo).filter((item) => {
            const str2 = typeof item === "string" ? item : item?.content;
            return typeof str2 === "string" && str2.length <= opts.maxDraftLen;
          }) : [];
          docsOut[docPath] = {
            updatedAt: d.updatedAt,
            viewMode: d.viewMode,
            mdSub: d.mdSub,
            scrollTop: d.scrollTop,
            baseMtimeMs: d.baseMtimeMs,
            docxParagraphEdits: opts.keepEdits ? d.docxParagraphEdits : [],
            docxTableEdits: opts.keepEdits ? d.docxTableEdits : [],
            mdDraft: keepDraft ? d.mdDraft : null,
            mdDirty: keepDraft ? d.mdDirty : false,
            mdUndoStack: keepUndo,
            stash: d.stash,
            stashGlobalNote: d.stashGlobalNote
          };
        }
        out[key2] = {
          updatedAt: snap.updatedAt,
          workingDir: snap.workingDir,
          activeDocPath: snap.activeDocPath,
          consumedInputPath: snap.consumedInputPath || null,
          sessionPaths: snap.sessionPaths.slice(0, 20),
          docFilter: snap.docFilter,
          showRepoDocs: snap.showRepoDocs,
          manualEdits: snap.manualEdits || {},
          docs: docsOut
        };
      }
      return out;
    };
    const tiers = [
      { limit: 10, maxDocs: 6, maxDraftLen: 16e3, maxUndo: 3, keepEdits: true },
      { limit: 8, maxDocs: 4, maxDraftLen: 1e4, maxUndo: 0, keepEdits: true },
      { limit: 5, maxDocs: 3, maxDraftLen: 4e3, maxUndo: 0, keepEdits: true },
      { limit: 3, maxDocs: 2, maxDraftLen: 0, maxUndo: 0, keepEdits: true },
      { limit: 1, maxDocs: 1, maxDraftLen: 0, maxUndo: 0, keepEdits: false }
    ];
    for (const tier of tiers) {
      const candidate = cloneWithLimits(ordered.slice(0, tier.limit), tier);
      if (utf8ByteLength(JSON.stringify(candidate)) <= MAX_KV_STATE_BYTES) {
        return candidate;
      }
    }
    const minimal = {};
    for (const [key2, snap] of ordered.slice(0, 4)) {
      minimal[key2] = {
        updatedAt: snap.updatedAt,
        workingDir: snap.workingDir,
        activeDocPath: snap.activeDocPath,
        consumedInputPath: snap.consumedInputPath || null,
        sessionPaths: snap.sessionPaths.slice(0, 10),
        docFilter: snap.docFilter,
        showRepoDocs: snap.showRepoDocs,
        docs: {}
      };
    }
    return minimal;
  }
  function scheduleKvPersist() {
    if (typeof fetch !== "function") return;
    clearTimeout(kvPersistTimer);
    kvPersistTimer = setTimeout(async () => {
      kvPersistTimer = null;
      try {
        await hydrateSessionStoreFromKv();
        const pickedObj = {};
        for (const [scopeKey, set] of pickedDirsByScope.entries()) {
          if (set.size > 0) pickedObj[scopeKey] = [...set].slice(0, 12);
        }
        await flowEngine.patchKv({
          studioSessionStates: buildCompactKvPayload(),
          studioSessionPickedDirs: pickedObj
        });
      } catch {
      }
    }, 300);
  }
  cindy.onHostMessage(async (msg) => {
    if (msg.type !== "tool-call") return;
    const { callId, tool, args = {} } = msg;
    try {
      if (tool === "open_studio") {
        await hydrateSessionStoreFromKv();
        const ctx = args.session_context || null;
        const workingDir = ctx?.workdir_is_local ? ctx.workdir : null;
        const sessionId = ctx?.session_id || null;
        if (sessionId) flowEngine.updateForegroundSession(sessionId, workingDir || "");
        const scopeKey = resolveScopeKey(sessionId, workingDir);
        const initialPath = typeof args.path === "string" ? args.path.trim() : null;
        if (initialPath && isUnsupportedHtmlPath(initialPath)) {
          await replyErr(callId, UNSUPPORTED_HTML_MSG);
          return;
        }
        if (workingDir && initialPath && (initialPath.startsWith("/") || initialPath.startsWith("~/"))) {
          try {
            const disc = await callWorker("fs/discoverExternal", {
              workingDir,
              candidates: [initialPath]
            });
            const dSet = getOrCreateSet(autoDirsByScope, scopeKey);
            const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
            for (const d of disc?.dirs || []) dSet.add(d);
            for (const f of disc?.files || []) fSet.add(f);
          } catch {
          }
        }
        const payload = {
          workingDir,
          sessionId,
          readOnly: Boolean(ctx?.workdir_is_read_only),
          initialPath: initialPath || null,
          initialTab: initialPath ? "doc" : args.tab === "doc" || args.tab === "files" ? "doc" : "flow"
        };
        let fileMeta = null;
        if (workingDir && initialPath) {
          try {
            const st = await callWorker("fs/stat", {
              workingDir,
              path: initialPath,
              ...getAuthPayload(sessionId || "", workingDir)
            }, 1e4);
            if (st && typeof st.hash === "string" && typeof st.version === "string") {
              fileMeta = {
                path: st.path || initialPath,
                version: st.version,
                hash: st.hash,
                size: st.size,
                mtimeMs: st.mtimeMs,
                readOnly: Boolean(st.readOnly)
              };
            }
          } catch {
          }
        }
        const label = payload.initialPath ? fileMeta ? `\u5DF2\u6253\u5F00\u534F\u540C\u7F16\u8F91\u53F0\uFF1A${payload.initialPath}\uFF08version=${fileMeta.version}\uFF0Chash=${fileMeta.hash}\uFF09` : `\u5DF2\u6253\u5F00\u534F\u540C\u7F16\u8F91\u53F0\uFF1A${payload.initialPath}` : "\u5DF2\u6253\u5F00\u534F\u540C\u7F16\u8F91\u53F0\u3002";
        await replyOk(
          callId,
          {
            opened: true,
            initialPath: payload.initialPath,
            initialTab: payload.initialTab,
            ...fileMeta ? fileMeta : {}
          },
          label,
          { _meta: { studioInit: payload } }
        );
        return;
      }
      if (tool === "patch_document") {
        const ctx = args.session_context || null;
        if (!ctx?.workdir_is_local || !ctx.workdir) {
          await replyErr(callId, "\u5F53\u524D\u4EFB\u52A1\u6CA1\u6709\u53EF\u8BBF\u95EE\u7684\u672C\u5730\u5DE5\u4F5C\u76EE\u5F55\uFF0C\u65E0\u6CD5\u6267\u884C\u5C40\u90E8\u4FEE\u6539\u3002");
          return;
        }
        if (ctx.workdir_is_read_only) {
          await replyErr(callId, "\u5F53\u524D\u4EFB\u52A1\u76EE\u5F55\u4E3A\u53EA\u8BFB\u6A21\u5F0F\uFF0C\u65E0\u6CD5\u5199\u5165\u4FEE\u6539\u3002");
          return;
        }
        const relPath = typeof args.path === "string" ? args.path.trim() : "";
        const patches = Array.isArray(args.patches) ? args.patches : [];
        if (!relPath || patches.length === 0) {
          await replyErr(callId, "\u7F3A\u5C11\u6587\u6863\u8DEF\u5F84\u6216 patches \u66FF\u6362\u5217\u8868\u3002");
          return;
        }
        const extErr = validateEditablePath(relPath, "any");
        if (extErr) {
          await replyErr(callId, extErr);
          return;
        }
        const expectedVersion = typeof args.expectedVersion === "string" ? args.expectedVersion.trim() : "";
        const expectedHash = typeof args.expectedHash === "string" ? args.expectedHash.trim() : "";
        if (!expectedVersion && !expectedHash) {
          await replyErr(
            callId,
            "VERSION_REQUIRED: \u7F3A\u5C11\u76EE\u6807\u6587\u4EF6\u7248\u672C\u6821\u9A8C\u53C2\u6570\u3002Provide expectedHash (file SHA-256 hex) or expectedVersion (returned by open_studio({ path }))."
          );
          return;
        }
        const ext = getLowerFileExt(relPath);
        const workerMethod = ext === ".docx" ? "fs/patchDocx" : ext === ".srt" ? "fs/patchSrt" : "fs/patchText";
        const data = await callWorker(workerMethod, {
          workingDir: ctx.workdir,
          path: relPath,
          patches,
          ...expectedVersion ? { expectedVersion } : {},
          ...expectedHash ? { expectedHash } : {},
          ...getAuthPayload(ctx.session_id || "", ctx.workdir)
        });
        if (data?.conflict) {
          await replyErr(callId, data.message || "\u68C0\u6D4B\u5230\u6587\u6863\u5DF2\u88AB\u5916\u90E8\u4FEE\u6539\uFF0C\u5DF2\u963B\u6B62\u9759\u9ED8\u8986\u76D6\uFF0C\u8BF7\u91CD\u65B0\u8BFB\u53D6\u6700\u65B0\u7248\u672C\u540E\u518D\u63D0\u4EA4\u4FEE\u6539\u3002");
          return;
        }
        if (!data?.ok) {
          await replyErr(callId, data?.message || "\u672A\u80FD\u5728\u6587\u6863\u4E2D\u5339\u914D\u5230\u9700\u8981\u66FF\u6362\u7684\u539F\u6587\u3002");
          return;
        }
        await replyOk(
          callId,
          data,
          `\u5DF2\u5C40\u90E8\u66FF\u6362 ${relPath} \u4E2D\u7684 ${data.appliedCount} \u5904\u5185\u5BB9\uFF08\u5DF2\u4FDD\u7559\u539F\u6392\u7248\u5E76\u8BB0\u5F55\u64A4\u9500\u5FEB\u7167\uFF09\u3002`
        );
        return;
      }
      if (tool === "studio_read") {
        const op = args.op;
        const p = args.payload || {};
        if (op === "resolveSession") {
          const fg = flowEngine.getForegroundSession();
          const targetId = typeof p.sessionId === "string" && p.sessionId.trim() ? p.sessionId.trim() : fg.sessionId || "";
          if (!cindy.host || typeof cindy.host.call !== "function") {
            await replyOk(callId, {
              sessionId: targetId || null,
              workingDir: targetId && targetId === fg.sessionId && fg.workingDir ? fg.workingDir : null,
              title: null,
              foregroundSession: fg,
              foregroundSeq: fg.seq
            }, "Host history unavailable.");
            return;
          }
          if (targetId && targetId === fg.sessionId && fg.workingDir) {
            await replyOk(callId, {
              sessionId: fg.sessionId,
              workingDir: fg.workingDir,
              title: null,
              foregroundSession: fg,
              foregroundSeq: fg.seq
            }, `Resolved workspace: ${fg.workingDir}`);
            return;
          }
          let cursor;
          let found = null;
          for (let pageIdx = 0; pageIdx < 20 && !found; pageIdx++) {
            const listArgs = { device: "local", include_deleted: false, time_field: "activity", order: "desc", limit: 200 };
            if (cursor) listArgs.cursor = cursor;
            const raw = await cindy.host.call("cindy_helper", "list_sessions", listArgs);
            const data = parseMcpJson(raw);
            const sessions = Array.isArray(data.sessions) ? data.sessions : [];
            if (targetId) {
              found = sessions.find((s) => s.id === targetId || String(s.id).endsWith(`::${targetId}`)) || null;
            } else {
              found = sessions.find((s) => s.status === "active" && s.workingDir) || sessions.find((s) => s.workingDir) || null;
            }
            if (!data.hasMore || !data.nextCursor) break;
            cursor = data.nextCursor;
          }
          await replyOk(callId, {
            sessionId: found?.id || targetId || null,
            workingDir: found?.workingDir || null,
            title: found?.title || null,
            foregroundSession: fg,
            foregroundSeq: fg.seq
          }, found?.workingDir ? `Resolved workspace: ${found.workingDir}` : "Workspace not found.");
          return;
        }
        if (op === "listDocs") {
          await hydrateSessionStoreFromKv();
          const sessionId = typeof p.sessionId === "string" && p.sessionId.trim() || typeof args.session_context?.session_id === "string" && args.session_context.session_id.trim() || "";
          const scopeKey = resolveScopeKey(sessionId, p.workingDir);
          touchUiHeartbeat(scopeKey);
          const clientSessionPaths = new Set(
            Array.isArray(p.sessionPaths) ? p.sessionPaths.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()) : []
          );
          const savedSnap = sessionStateStore.get(scopeKey);
          if (savedSnap) {
            if (savedSnap.activeDocPath) clientSessionPaths.add(savedSnap.activeDocPath);
            if (Array.isArray(savedSnap.sessionPaths)) {
              for (const sp of savedSnap.sessionPaths) {
                if (typeof sp === "string" && sp.trim()) clientSessionPaths.add(sp.trim());
              }
            }
          }
          let decodedCorpus = "";
          if (sessionId && cindy.host && typeof cindy.host.call === "function") {
            const cachedCorpus = sessionCorpusCache.get(sessionId);
            const nowMs = Date.now();
            if (cachedCorpus && !p.forceHistory && !dirtyCorpus.has(sessionId)) {
              decodedCorpus = cachedCorpus.corpus;
            } else {
              try {
                dirtyCorpus.delete(sessionId);
                const [rawConv, rawTools] = await Promise.all([
                  cindy.host.call("cindy_helper", "get_chat_history", {
                    session_ids: [sessionId],
                    roles: ["user", "assistant"],
                    order: "desc",
                    limit: 80,
                    include_rewound: false,
                    include_full_history: false
                  }),
                  cindy.host.call("cindy_helper", "get_chat_history", {
                    session_ids: [sessionId],
                    roles: ["tool_use"],
                    order: "desc",
                    limit: 60,
                    include_rewound: false,
                    include_full_history: false
                  })
                ]);
                if (rawConv?.isError || rawTools?.isError) throw new Error("History unavailable");
                const convParsed = parseMcpJson(rawConv);
                const toolParsed = parseMcpJson(rawTools);
                const convMsgs = Array.isArray(convParsed?.messages) ? convParsed.messages : [];
                const toolMsgs = Array.isArray(toolParsed?.messages) ? toolParsed.messages : [];
                const rawCorpus = extractMessageCorpusText([...convMsgs, ...toolMsgs]);
                decodedCorpus = rawCorpus;
                if (rawCorpus.includes("%")) {
                  decodedCorpus = rawCorpus.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seg) => {
                    try {
                      return decodeURIComponent(seg);
                    } catch {
                      return seg;
                    }
                  });
                }
                sessionCorpusCache.set(sessionId, { corpus: decodedCorpus, fetchedAt: nowMs });
                if (sessionCorpusCache.size > 20) {
                  const oldestSid = sessionCorpusCache.keys().next().value;
                  sessionCorpusCache.delete(oldestSid);
                }
                const candidates = extractCandidatePathsFromCorpus(decodedCorpus);
                if (candidates.length > 0 && p.workingDir) {
                  const disc = await callWorker("fs/discoverExternal", {
                    workingDir: p.workingDir,
                    candidates,
                    allowBareDirs: false
                  });
                  const dSet = getOrCreateSet(autoDirsByScope, scopeKey);
                  const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
                  for (const d of disc?.dirs || []) dSet.add(d);
                  for (const f of disc?.files || []) fSet.add(f);
                }
              } catch {
                if (cachedCorpus) decodedCorpus = cachedCorpus.corpus;
                else {
                  sessionCorpusCache.set(sessionId, { corpus: "", fetchedAt: nowMs });
                  if (sessionCorpusCache.size > 20) sessionCorpusCache.delete(sessionCorpusCache.keys().next().value);
                }
              }
            }
          }
          const auth = getAuthPayload(sessionId, p.workingDir);
          const data = await callWorker("fs/listDocs", {
            workingDir: p.workingDir,
            maxDepth: p.maxDepth || 4,
            limit: p.limit || 200,
            ...auth
          });
          let docs = Array.isArray(data.docs) ? data.docs : [];
          let simEdges = Array.isArray(data.simEdges) ? data.simEdges : [];
          if (sessionId) {
            const directHitPaths = /* @__PURE__ */ new Set();
            const activeWorkspaceFolders = /* @__PURE__ */ new Set();
            for (const doc of docs) {
              const isDirect = Boolean(doc.isExternal) || clientSessionPaths.has(doc.path) || decodedCorpus && (hasBoundedMatch(decodedCorpus, doc.path) || !doc.isRepoDoc && doc.name.length >= 4 && hasBoundedMatch(decodedCorpus, doc.name));
              if (isDirect) {
                directHitPaths.add(doc.path);
                if (!doc.isExternal && doc.folder && !doc.isRepoDoc) {
                  activeWorkspaceFolders.add(doc.folder);
                }
              }
            }
            docs = docs.filter((doc) => {
              if (directHitPaths.has(doc.path)) return true;
              if (!doc.isExternal && !doc.isRepoDoc && doc.folder && activeWorkspaceFolders.has(doc.folder)) {
                return true;
              }
              return false;
            });
            const keptPaths = new Set(docs.map((d) => d.path));
            simEdges = simEdges.filter((e) => e && keptPaths.has(e.a) && keptPaths.has(e.b));
          }
          const pickedSet = pickedDirsByScope.get(scopeKey) || /* @__PURE__ */ new Set();
          const enrichedRoots = (Array.isArray(data.externalRoots) ? data.externalRoots : []).map((r) => ({
            ...r,
            source: pickedSet.has(normalizeDirPath(r.path)) ? "manual" : "auto"
          }));
          await replyOk(
            callId,
            { ...data, docs, simEdges, externalRoots: enrichedRoots },
            `Found ${docs.length} session documents.`
          );
          return;
        }
        if (op === "tree") {
          const data = await callWorker("fs/tree", {
            workingDir: p.workingDir,
            query: p.query || "",
            showHidden: Boolean(p.showHidden),
            maxDepth: p.maxDepth || 5
          });
          await replyOk(callId, data, `Loaded ${data.totalEntries} workspace entries.`);
          return;
        }
        if (op === "open") {
          if (isUnsupportedHtmlPath(p.path)) {
            await replyErr(callId, UNSUPPORTED_HTML_MSG);
            return;
          }
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const scopeKey = resolveScopeKey(sid, p.workingDir);
          touchUiHeartbeat(scopeKey);
          if (pendingOpenFileRequest && p.path === pendingOpenFileRequest.path) {
            consumePendingOpenFile(scopeKey, p.path);
          }
          const data = await callWorker("fs/open", {
            workingDir: p.workingDir,
            path: p.path,
            sheetName: p.sheetName || null,
            rowOffset: p.rowOffset || 0,
            ...getAuthPayload(sid, p.workingDir)
          }, 6e4);
          await replyOk(callId, data, `Opened ${data.path}`);
          return;
        }
        if (op === "openLocal") {
          if (isUnsupportedHtmlPath(p.path)) {
            await replyErr(callId, UNSUPPORTED_HTML_MSG);
            return;
          }
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const data = await callWorker("fs/openLocal", {
            workingDir: p.workingDir,
            path: p.path,
            mode: p.mode === "reveal" ? "reveal" : "open",
            ...getAuthPayload(sid, p.workingDir)
          }, 15e3);
          await replyOk(
            callId,
            data,
            data.mode === "reveal" ? `Revealed ${data.path} in file manager.` : `Opened ${data.path} with local app.`
          );
          return;
        }
        if (op === "stat") {
          if (isUnsupportedHtmlPath(p.path)) {
            await replyErr(callId, UNSUPPORTED_HTML_MSG);
            return;
          }
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const scopeKey = resolveScopeKey(sid, p.workingDir);
          touchUiHeartbeat(scopeKey);
          const pendingOpen = consumePendingOpenFile(scopeKey);
          const fg = flowEngine.getForegroundSession();
          const data = await callWorker("fs/stat", {
            workingDir: p.workingDir,
            path: p.path,
            ...getAuthPayload(sid, p.workingDir)
          }, 1e4);
          await replyOk(
            callId,
            {
              ...data,
              ...pendingOpen ? { pendingOpenFile: pendingOpen } : {},
              foregroundSession: fg,
              foregroundSeq: fg.seq
            },
            `Stat ${data.path}`
          );
          return;
        }
        if (op === "pollOpenFile") {
          if (p.foregroundOnly) {
            const fg2 = flowEngine.getForegroundSession();
            await replyOk(callId, {
              foregroundSession: fg2,
              foregroundSeq: fg2.seq,
              hasLocalConsumer: activeConsumerSessions.has(fg2.sessionId)
            }, "Foreground.");
            return;
          }
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const scopeKey = resolveScopeKey(sid, p.workingDir);
          touchUiHeartbeat(scopeKey);
          const pendingOpen = consumePendingOpenFile(scopeKey);
          const fg = flowEngine.getForegroundSession();
          await replyOk(
            callId,
            { pendingOpenFile: pendingOpen, foregroundSession: fg, foregroundSeq: fg.seq },
            pendingOpen ? "File open request ready." : "Idle."
          );
          return;
        }
        if (op === "getSessionState") {
          await hydrateSessionStoreFromKv();
          const key2 = typeof p.sessionKey === "string" ? p.sessionKey.trim() : "";
          const reqDir = normalizeDirPath(p.workingDir);
          const stored = key2 ? sessionStateStore.get(key2) || null : null;
          if (stored && (!reqDir || !stored.workingDir || stored.workingDir === reqDir)) {
            await replyOk(callId, { found: true, state: stored }, "Loaded saved session state.");
            return;
          }
          await replyOk(callId, { found: false, state: null }, "No saved session state.");
          return;
        }
        if (op === "docxMedia") {
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const data = await callWorker("fs/readDocxMediaChunk", {
            workingDir: p.workingDir,
            path: p.path,
            zipPath: p.zipPath,
            offset: p.offset || 0,
            length: p.length || 36e4,
            ...getAuthPayload(sid, p.workingDir)
          }, 3e4);
          await replyOk(callId, data, `Read docx media chunk at offset ${data.offset}`);
          return;
        }
        if (op === "readChunk" || op === "chunk") {
          await hydrateSessionStoreFromKv();
          const sid = p.sessionId || args.session_context?.session_id || "";
          const data = await callWorker("fs/readChunk", {
            workingDir: p.workingDir,
            path: p.path,
            offset: p.offset || 0,
            length: p.length || 36e4,
            ...getAuthPayload(sid, p.workingDir)
          }, 3e4);
          await replyOk(callId, data, `Read chunk at offset ${data.offset}`);
          return;
        }
        if (op === "trajectory") {
          if (!cindy.host || typeof cindy.host.call !== "function") {
            throw new Error("Host history capability is unavailable in this Cindy version.");
          }
          const queryArgs = {
            session_ids: [p.sessionId],
            roles: ["user", "assistant", "thinking", "tool_use", "tool_result", "error"],
            order: "asc",
            limit: Math.min(200, Math.max(1, Number(p.limit) || 120))
          };
          if (p.cursor) queryArgs.cursor = p.cursor;
          const raw = await cindy.host.call("cindy_helper", "get_chat_history", queryArgs);
          const page = parseMcpJson(raw);
          await replyOk(callId, {
            messages: Array.isArray(page.messages) ? page.messages : [],
            hasMore: Boolean(page.hasMore),
            nextCursor: page.nextCursor || null
          }, "Loaded trajectory page.");
          return;
        }
        throw new Error(`Unknown read op: ${op}`);
      }
      if (tool === "studio_write") {
        const op = args.op;
        if (args.session_context?.workdir_is_read_only && /^(?:saveText|saveDocx|patch|undo|importFile)/.test(op)) {
          await replyErr(callId, "\u5F53\u524D\u4EFB\u52A1\u76EE\u5F55\u4E3A\u53EA\u8BFB\u6A21\u5F0F\uFF0C\u65E0\u6CD5\u5199\u5165\u4FEE\u6539\u3002");
          return;
        }
        const p = args.payload || {};
        const sid = p.sessionId || args.session_context?.session_id || "";
        const scopeKey = resolveScopeKey(sid, p.workingDir);
        if (op === "saveText") {
          const extErr = validateEditablePath(p.path, "text");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/saveText", {
            workingDir: p.workingDir,
            path: p.path,
            content: p.content,
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            readToken: p.readToken,
            truncated: p.truncated,
            readOnly: p.readOnly,
            exclusive: Boolean(p.exclusive),
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Conflict detected." : `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        if (op === "saveDocx") {
          const extErr = validateEditablePath(p.path, "docx");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/saveDocx", {
            workingDir: p.workingDir,
            path: p.path,
            paragraphEdits: p.paragraphEdits || [],
            tableEdits: p.tableEdits || [],
            appendParagraphs: p.appendParagraphs || [],
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Conflict detected." : `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        if (op === "patchDocx") {
          const extErr = validateEditablePath(p.path, "docx");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/patchDocx", {
            workingDir: p.workingDir,
            path: p.path,
            patches: p.patches || [],
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Conflict detected." : `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
          return;
        }
        if (op === "undoDocx") {
          const extErr = validateEditablePath(p.path, "docx");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/undoDocx", {
            workingDir: p.workingDir,
            path: p.path,
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Undo conflict." : `Restored previous version of ${data.path}.`);
          return;
        }
        if (op === "patchText") {
          const extErr = validateEditablePath(p.path, "text");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/patchText", {
            workingDir: p.workingDir,
            path: p.path,
            patches: p.patches || [],
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            readToken: p.readToken,
            truncated: p.truncated,
            readOnly: p.readOnly,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Conflict detected." : `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
          return;
        }
        if (op === "patchSrt") {
          const extErr = validateEditablePath(p.path, "srt");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/patchSrt", {
            workingDir: p.workingDir,
            path: p.path,
            patches: p.patches || [],
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            readToken: p.readToken,
            truncated: p.truncated,
            readOnly: p.readOnly,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data.ok ? `Patched ${data.appliedCount || 0} subtitle cue(s) in ${data.path}.` : data.message || "SRT patch skipped.");
          return;
        }
        if (op === "undoText") {
          const extErr = validateEditablePath(p.path, "text");
          if (extErr) {
            await replyErr(callId, extErr);
            return;
          }
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/undoText", {
            workingDir: p.workingDir,
            path: p.path,
            expectedVersion: p.expectedVersion,
            expectedHash: p.expectedHash,
            readToken: p.readToken,
            truncated: p.truncated,
            readOnly: p.readOnly,
            ...getAuthPayload(sid, p.workingDir)
          });
          await replyOk(callId, data, data?.conflict ? data.message || "Undo conflict." : `Restored previous version of ${data.path}.`);
          return;
        }
        if (op === "pickFolder") {
          await hydrateSessionStoreFromKv();
          if (!cindy || typeof cindy.pick !== "function") {
            await replyErr(callId, "\u5F53\u524D Cindy \u7248\u672C\u6682\u4E0D\u652F\u6301\u7CFB\u7EDF\u76EE\u5F55\u9009\u62E9\u5668");
            return;
          }
          const picked = await cindy.pick({
            mode: "directory",
            title: "\u9009\u62E9\u5F53\u524D\u5BF9\u8BDD\u8981\u5173\u8054\u7684\u6587\u6863\u6587\u4EF6\u5939",
            callId
          });
          if (!picked || !picked.ok || !picked.path) {
            await replyOk(callId, { ok: false, cancelled: true }, "Cancelled folder picker.");
            return;
          }
          const normPath = normalizeDirPath(picked.path);
          const set = getOrCreateSet(pickedDirsByScope, scopeKey);
          set.add(normPath);
          const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
          dismissed.delete(normPath);
          scheduleKvPersist();
          await replyOk(
            callId,
            { ok: true, path: normPath, name: picked.name || normPath },
            `Added folder: ${picked.name || normPath}`
          );
          return;
        }
        if (op === "removeFolder") {
          await hydrateSessionStoreFromKv();
          const targetDir = normalizeDirPath(p.folderPath || "");
          if (targetDir) {
            pickedDirsByScope.get(scopeKey)?.delete(targetDir);
            autoDirsByScope.get(scopeKey)?.delete(targetDir);
            getOrCreateSet(dismissedDirsByScope, scopeKey).add(targetDir);
            scheduleKvPersist();
          }
          await replyOk(callId, { ok: true, removed: targetDir }, "Removed folder.");
          return;
        }
        if (op === "registerExternal") {
          await hydrateSessionStoreFromKv();
          const rawPaths = Array.isArray(p.paths) ? p.paths : p.path ? [p.path] : [];
          const disc = await callWorker("fs/discoverExternal", {
            workingDir: p.workingDir,
            candidates: rawPaths,
            allowBareDirs: !p.fileOnly
          });
          const pSet = getOrCreateSet(pickedDirsByScope, scopeKey);
          const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
          const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
          for (const d of p.fileOnly ? [] : disc?.dirs || []) {
            pSet.add(d);
            dismissed.delete(d);
          }
          for (const f of disc?.files || []) fSet.add(f);
          if (!p.fileOnly && disc?.dirs?.length) scheduleKvPersist();
          await replyOk(callId, { ok: true, dirs: p.fileOnly ? [] : disc?.dirs || [], files: disc?.files || [] }, "Registered external paths.");
          return;
        }
        if (op === "importFile") {
          await hydrateSessionStoreFromKv();
          const data = await callWorker("fs/importFile", {
            workingDir: p.workingDir,
            fileName: p.fileName,
            base64: p.base64,
            lastModified: Number(p.lastModified) || 0,
            targetDir: p.targetDir || "",
            targetSubdir: p.targetSubdir || "",
            ...getAuthPayload(sid, p.workingDir)
          }, 3e4);
          if (data?.boundOriginal && data.isExternal && data.dir) {
            const pSet = getOrCreateSet(pickedDirsByScope, scopeKey);
            const fSet = getOrCreateSet(autoFilesByScope, scopeKey);
            const dismissed = getOrCreateSet(dismissedDirsByScope, scopeKey);
            pSet.add(data.dir);
            dismissed.delete(data.dir);
            if (data.path) fSet.add(data.path);
            scheduleKvPersist();
          }
          await replyOk(
            callId,
            data,
            data?.boundOriginal ? `Bound original ${data.path}` : `Imported ${data.path}`
          );
          return;
        }
        if (op === "saveXlsx") {
          const data = await callWorker("fs/saveXlsx", {
            workingDir: p.workingDir,
            path: p.path,
            sheetName: p.sheetName,
            edits: p.edits || [],
            appendRows: p.appendRows || 0
          });
          await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        if (op === "savePptx") {
          const data = await callWorker("fs/savePptx", {
            workingDir: p.workingDir,
            path: p.path,
            slidePath: p.slidePath,
            shapeEdits: p.shapeEdits || [],
            notesPath: p.notesPath ?? null,
            notesText: p.notesText ?? null
          });
          await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        if (op === "writeBinary") {
          if (p.op === "begin") {
            const data = await callWorker("fs/writeBinaryBegin", { workingDir: p.workingDir, path: p.path });
            await replyOk(callId, data, "Upload started");
            return;
          }
          if (p.op === "chunk") {
            const data = await callWorker("fs/writeBinaryChunk", { uploadId: p.uploadId, base64: p.base64 });
            await replyOk(callId, data, "Chunk received");
            return;
          }
          if (p.op === "commit") {
            const data = await callWorker("fs/writeBinaryCommit", { uploadId: p.uploadId });
            await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
            return;
          }
          throw new Error("Unsupported binary write op");
        }
        if (op === "createFile") {
          const data = await callWorker("fs/createFile", {
            workingDir: p.workingDir,
            path: p.path,
            content: p.content || ""
          });
          await replyOk(callId, data, `Created ${data.path}`);
          return;
        }
        if (op === "saveSessionState") {
          await hydrateSessionStoreFromKv();
          const key2 = typeof p.sessionKey === "string" ? p.sessionKey.trim() : "";
          if (!key2) {
            await replyOk(callId, { ok: false }, "Missing sessionKey.");
            return;
          }
          const clean2 = sanitizeSessionSnapshot({
            ...p.state && typeof p.state === "object" ? p.state : {},
            workingDir: p.workingDir || p.state?.workingDir || "",
            updatedAt: Number.isFinite(Number(p.state?.updatedAt)) ? Number(p.state.updatedAt) : Date.now()
          });
          if (!clean2) {
            await replyOk(callId, { ok: false }, "Invalid session state.");
            return;
          }
          const prev = sessionStateStore.get(key2);
          if (!prev || clean2.updatedAt >= (prev.updatedAt || 0)) {
            sessionStateStore.set(key2, clean2);
            pruneSessionStore();
            scheduleKvPersist();
          }
          await replyOk(callId, { ok: true, updatedAt: clean2.updatedAt }, "Saved session state.");
          return;
        }
        throw new Error(`Unknown write op: ${op}`);
      }
      if (tool === "studio_ai_edit") {
        const items = Array.isArray(args.items) ? args.items.filter((it) => it && typeof it.selectedText === "string" && it.selectedText.length > 0) : [];
        if (items.length === 0) {
          await replyErr(callId, "\u6CA1\u6709\u9700\u8981\u4FEE\u6539\u7684\u9009\u4E2D\u6587\u5B57");
          return;
        }
        const globalInstruction = typeof args.globalInstruction === "string" ? args.globalInstruction.trim() : "";
        const includeSessionContext = Boolean(args.includeSessionContext);
        const sessionId = typeof args.sessionId === "string" ? args.sessionId.trim() : "";
        let chatContextBlock = "";
        if (includeSessionContext && sessionId && cindy.host && typeof cindy.host.call === "function") {
          try {
            const rawHist = await cindy.host.call("cindy_helper", "get_chat_history", {
              session_ids: [sessionId],
              roles: ["user", "assistant"],
              order: "desc",
              limit: 12,
              include_rewound: false,
              include_full_history: false
            });
            const hist = parseMcpJson(rawHist);
            const msgs = Array.isArray(hist?.messages) ? hist.messages.slice().reverse() : [];
            const snippets = [];
            let charBudget = 4500;
            for (const m of msgs) {
              const roleLabel = m.role === "user" ? "\u7528\u6237" : "\u52A9\u624B";
              const text = typeof m.content === "string" ? m.content : Array.isArray(m.content) ? m.content.map((b) => typeof b === "string" ? b : b?.text || "").join("\n") : String(m.text || "");
              const clean2 = text.replace(/\s+/g, " ").trim();
              if (!clean2) continue;
              const clipped = clean2.slice(0, 600);
              if (charBudget - clipped.length < 0) break;
              charBudget -= clipped.length;
              snippets.push(`${roleLabel}\uFF1A${clipped}`);
            }
            if (snippets.length > 0) {
              chatContextBlock = `
\u5F53\u524D\u5BF9\u8BDD\u8FD1\u671F\u4E0A\u4E0B\u6587\uFF08\u4EC5\u7528\u4E8E\u4FDD\u6301\u672F\u8BED\u3001\u8BED\u6C14\u548C\u80CC\u666F\u4E00\u81F4\uFF0C\u7EDD\u5BF9\u4E0D\u8981\u628A\u5BF9\u8BDD\u5185\u5BB9\u76F4\u63A5\u7167\u642C\u8FDB\u66FF\u6362\u7ED3\u679C\uFF09\uFF1A
${snippets.join("\n")}`;
            }
          } catch {
          }
        }
        const payloadForPrompt = items.map((it) => ({
          id: String(it.id),
          selectedText: it.selectedText,
          context: typeof it.context === "string" ? it.context.slice(0, 600) : "",
          instruction: typeof it.instruction === "string" && it.instruction.trim() ? it.instruction.trim() : "\u6DA6\u8272\u4FEE\u6539\uFF0C\u4F7F\u8868\u8FBE\u66F4\u81EA\u7136\u51C6\u786E"
        }));
        const prompt = [
          "\u4F60\u662F\u4E00\u4E2A\u7CBE\u51C6\u7684\u6587\u6863\u5C40\u90E8\u6821\u5BF9\u4E0E\u6DA6\u8272\u52A9\u624B\u3002\u8BF7\u4EC5\u9488\u5BF9\u6BCF\u4E00\u9879\u7684 selectedText \u751F\u6210\u5C40\u90E8\u66FF\u6362\u6587\u672C\uFF0C\u7EDD\u5BF9\u4E0D\u8981\u91CD\u5199\u6574\u6BB5\u6216\u590D\u8FF0\u4E0A\u4E0B\u6587\u3002",
          "\u4E25\u683C\u9075\u5B88\u4EE5\u4E0B\u89C4\u5219\uFF1A",
          "1. replacement \u53EA\u80FD\u5305\u542B\u66FF\u6362 selectedText \u7684\u5185\u5BB9\uFF0C\u4E0D\u80FD\u5305\u542B context \u4E2D\u4F4D\u4E8E selectedText \u524D\u540E\u7684\u672A\u9009\u4E2D\u6587\u5B57\u3002",
          "2. \u66FF\u6362\u540E\u76F4\u63A5\u62FC\u56DE context \u65F6\uFF0C\u8BED\u6CD5\u3001\u6807\u70B9\u3001\u8BED\u6C14\u548C\u7A7A\u683C\u5E94\u81EA\u7136\u8854\u63A5\u3002",
          "3. \u53EA\u8FD4\u56DE\u5408\u6CD5 JSON\uFF0C\u4E0D\u8981\u9644\u5E26\u4EFB\u4F55\u89E3\u91CA\u6216\u591A\u4F59\u6587\u5B57\uFF0C\u683C\u5F0F\u4E25\u683C\u4E3A\uFF1A",
          '{"edits":[{"id":"\u539Fid","replacement":"\u66FF\u6362\u540E\u7684\u5C40\u90E8\u6587\u672C"}]}',
          chatContextBlock,
          globalInstruction ? `
\u6574\u4F53\u8865\u5145\u8981\u6C42\uFF1A${globalInstruction}` : "",
          `
\u5F85\u5C40\u90E8\u4FEE\u6539\u6761\u76EE\uFF08JSON\uFF09\uFF1A
${JSON.stringify(payloadForPrompt, null, 2)}`
        ].filter(Boolean).join("\n");
        const aiRes = await cindy.send({
          type: "cindy-request",
          kind: "oneshot_text",
          prompt,
          expectJson: true,
          callId
        });
        if (!aiRes || !aiRes.ok) {
          const code = aiRes?.errorCode || "";
          if (code === "NO_CANDIDATE") {
            await replyErr(callId, "\u5F53\u524D\u672A\u914D\u7F6E Cindy \u5FEB\u901F\u6587\u672C\u901A\u9053\uFF0C\u8BF7\u5728\u8BBE\u7F6E\u91CC\u542F\u7528\u5FEB\u901F\u6A21\u578B\uFF0C\u6216\u70B9\u300C\u586B\u5165\u4E3B\u5BF9\u8BDD\u300D\u624B\u52A8\u53D1\u9001\u3002");
            return;
          }
          if (code === "CANCELLED") {
            await replyErr(callId, "\u5DF2\u53D6\u6D88\u672C\u6B21 AI \u4FEE\u6539");
            return;
          }
          await replyErr(callId, aiRes?.message || "AI \u5C40\u90E8\u4FEE\u6539\u6682\u65F6\u4E0D\u53EF\u7528\uFF0C\u8BF7\u7A0D\u540E\u91CD\u8BD5");
          return;
        }
        let rawText = String(aiRes.text || "").trim();
        rawText = rawText.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
        let parsed;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          const m = rawText.match(/\{[\s\S]*\}/);
          if (!m) {
            await replyErr(callId, "AI \u8FD4\u56DE\u683C\u5F0F\u5F02\u5E38\uFF0C\u8BF7\u91CD\u8BD5");
            return;
          }
          parsed = JSON.parse(m[0]);
        }
        const rawEdits = Array.isArray(parsed?.edits) ? parsed.edits : [];
        const editMap = /* @__PURE__ */ new Map();
        for (const e of rawEdits) {
          if (e && e.id !== void 0 && typeof e.replacement === "string") {
            editMap.set(String(e.id), e.replacement);
          }
        }
        const edits = items.filter((it) => editMap.has(String(it.id))).map((it) => ({
          id: String(it.id),
          original: it.selectedText,
          replacement: editMap.get(String(it.id))
        }));
        const missingIds = items.filter((it) => !editMap.has(String(it.id))).map((it) => String(it.id));
        if (edits.length === 0) {
          await replyErr(callId, "\u672A\u89E3\u6790\u5230\u6709\u6548\u7684\u5C40\u90E8\u4FEE\u6539\u7ED3\u679C\uFF0C\u8BF7\u91CD\u8BD5");
          return;
        }
        await replyOk(
          callId,
          { edits, missingIds, model: aiRes.model || null, usedChatContext: Boolean(chatContextBlock) },
          `Generated ${edits.length} inline edit(s).`
        );
        return;
      }
      if (tool === "flow_snapshot" || tool === "flow_overview" || tool === "flow_complete_session" || tool === "flow_worker_detail" || tool === "flow_open_session" || tool === "flow_node_feed" || tool === "flow_interaction_detail" || tool === "flow_interaction_answer" || tool === "flow_sessions" || tool === "flow_team_options" || tool === "flow_save_presets" || tool === "flow_launch_team" || tool === "flow_pick_model") {
        let res;
        if (tool === "flow_snapshot") res = await flowEngine.handleFlowSnapshot(args);
        else if (tool === "flow_overview") res = await flowEngine.handleFlowOverview(args);
        else if (tool === "flow_complete_session") res = await flowEngine.handleFlowCompleteSession(args);
        else if (tool === "flow_worker_detail") res = await flowEngine.handleFlowWorkerDetail(args);
        else if (tool === "flow_open_session") res = await flowEngine.handleFlowOpenSession(args);
        else if (tool === "flow_node_feed") res = await flowEngine.handleFlowNodeFeed(args);
        else if (tool === "flow_interaction_detail") res = await flowEngine.handleFlowInteractionDetail(args);
        else if (tool === "flow_interaction_answer") res = await flowEngine.handleFlowInteractionAnswer(args);
        else if (tool === "flow_sessions") res = await flowEngine.handleFlowSessions(args);
        else if (tool === "flow_team_options") res = await flowEngine.handleFlowTeamOptions(args);
        else if (tool === "flow_save_presets") res = await flowEngine.handleFlowSavePresets(args);
        else if (tool === "flow_launch_team") res = await flowEngine.handleFlowLaunchTeam(args);
        else res = await flowEngine.handleFlowPickModel(args);
        if (!res?.ok) {
          await replyErr(callId, res?.message || `Workflow tool ${tool} failed.`);
          return;
        }
        await replyOk(callId, res.payload || {}, "OK");
        return;
      }
      await replyErr(callId, `Unknown tool: ${tool}`);
    } catch (err) {
      await replyErr(callId, err instanceof Error ? err.message : String(err));
    }
  });
  var titlebarConsumerRevision = 0;
  function syncTitlebarVisibility(consumers) {
    if (!Array.isArray(consumers)) return;
    const previous = new Set(activeConsumerSessions);
    activeConsumerSessions.clear();
    for (const c of consumers) {
      if (c?.id !== "titlebar-editor") continue;
      const sid = [c.sessionId, c.session_id, c.companionSessionId, c.taskId].find((value) => typeof value === "string" && value.trim())?.trim() || "";
      if (!c.deviceId && sid) activeConsumerSessions.add(sid);
      if (typeof cindy.ui?.updateContribution === "function") {
        void cindy.ui.updateContribution("titlebar-editor", () => ({ visible: !!sid }), c).catch(() => {
        });
      }
    }
    const local2 = [...activeConsumerSessions];
    const added = local2.filter((sid) => !previous.has(sid));
    for (const sid of added) touchVisibleRevision(sid);
    for (const sid of previous) {
      if (!activeConsumerSessions.has(sid)) touchVisibleRevision(sid);
    }
    const next = local2.length === 1 ? local2[0] : added.length === 1 ? added[0] : "";
    if (next && next !== flowEngine.getForegroundSession().sessionId) {
      flowEngine.updateForegroundSession(next, "");
    }
  }
  async function handleFileOpenerEvent(msg) {
    const requestId = typeof msg?.requestId === "string" ? msg.requestId : "";
    const targetPath = typeof msg?.data?.path === "string" ? msg.data.path.trim() : "";
    const deadline = Number.isFinite(Number(msg?.deadline)) ? Number(msg.deadline) : Date.now() + 14e3;
    const sendResult = async (ok) => {
      if (!requestId) return;
      try {
        await cindy.send({ type: "file-open-result", requestId, ok: Boolean(ok) });
      } catch {
      }
    };
    if (!requestId || !targetPath) {
      await sendResult(false);
      return;
    }
    try {
      await hydrateSessionStoreFromKv();
      const checkTimeout = Math.max(1500, Math.min(4e3, deadline - Date.now() - 1200));
      if (checkTimeout <= 400) {
        await sendResult(false);
        return;
      }
      const checked = await callWorker("fs/checkFileOpenerTarget", { path: targetPath }, checkTimeout);
      if (!checked?.ok || !checked.path) {
        await sendResult(false);
        return;
      }
      const scopes = /* @__PURE__ */ new Set();
      if (lastActiveUiScopeKey) scopes.add(lastActiveUiScopeKey);
      for (const sid of activeConsumerSessions) {
        const sk = resolveScopeKey(sid, "");
        if (sk) scopes.add(sk);
      }
      if (scopes.size === 0) scopes.add("__global__");
      for (const sk of scopes) {
        getOrCreateSet(autoFilesByScope, sk).add(checked.path);
      }
      if (!hasActiveUiClient()) {
        await sendResult(false);
        return;
      }
      const waitMs = Math.max(400, Math.min(3500, deadline - Date.now() - 800));
      const opened = await new Promise((resolve) => {
        if (pendingOpenFileRequest) {
          try {
            pendingOpenFileRequest.resolve(false);
          } catch {
          }
        }
        const reqId = `open-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const timer = setTimeout(() => {
          if (pendingOpenFileRequest && pendingOpenFileRequest.id === reqId) {
            pendingOpenFileRequest = null;
          }
          resolve(false);
        }, waitMs);
        pendingOpenFileRequest = {
          id: reqId,
          path: checked.path,
          createdAt: Date.now(),
          resolve: (accepted) => {
            clearTimeout(timer);
            resolve(Boolean(accepted));
          }
        };
      });
      await sendResult(opened);
    } catch {
      await sendResult(false);
    }
  }
  cindy.onHostMessage((msg) => {
    if (msg?.type === "ui-consumers" && Array.isArray(msg.consumers)) {
      titlebarConsumerRevision++;
      syncTitlebarVisibility(msg.consumers);
      return;
    }
    if (msg?.type === "host-context-changed") notifyChancery?.("locale");
    if (msg?.type === "companions-changed") {
      notifyChancery?.();
      flowEngine.handleCompanionsChanged(msg);
      return;
    }
    if (msg?.type === "event" && msg?.name === "open-file") {
      void handleFileOpenerEvent(msg);
      return;
    }
    if (msg?.type === "event" && (msg.name === "did-session-switched" || msg.name === "did-session-updated" || msg.name === "did-session-archived" || msg.name === "did-tool-execution" || msg.name === "did-task-state-changed" || msg.name === "did-message-created")) {
      if (msg.dropped) sessionCorpusCache.clear();
      if (msg.name === "did-message-created" || msg.name === "did-tool-execution") {
        const sid = msg.data?.sessionId || msg.data?.session_id;
        if (sid) dirtyCorpus.add(sid);
        if (dirtyCorpus.size > 128) dirtyCorpus.delete(dirtyCorpus.values().next().value);
      }
      flowEngine.handleHostEvent(msg);
      const progress = msg.name === "did-tool-execution" || msg.name === "did-message-created" && msg.data?.role === "assistant";
      notifyChancery?.(progress && !msg.dropped ? "activity" : "invalidate");
    }
  });
  if (typeof cindy.ping === "function") {
    const rev = titlebarConsumerRevision;
    void cindy.ping().then((res) => {
      if (rev === titlebarConsumerRevision && res && Array.isArray(res.nativeUiConsumers)) {
        syncTitlebarVisibility(res.nativeUiConsumers);
      }
    }).catch(() => {
    });
  }
})();
