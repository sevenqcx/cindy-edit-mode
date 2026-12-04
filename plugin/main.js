// Sidecar Studio - sandboxed main.js bridge between MCP Apps UI, Node worker, and Cindy host tools.

function replyOk(callId, structuredContent, textSummary = 'OK', extra = {}) {
  return cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      content: [{ type: 'text', text: textSummary }],
      structuredContent,
      ...extra,
    },
  });
}

function replyErr(callId, message) {
  return cindy.send({
    type: 'tool-result',
    callId,
    ok: true,
    result: {
      isError: true,
      content: [{ type: 'text', text: String(message || 'Operation failed.') }],
    },
  });
}

async function callWorker(method, params, timeoutMs = 45000) {
  const res = await cindy.node.request({ method, params, timeoutMs });
  if (!res || !res.ok) {
    throw new Error(res?.message || `Worker request failed: ${method}`);
  }
  return res.result;
}

function parseMcpJson(result) {
  if (!result || result.isError) {
    const errText = result?.content?.find((b) => b.type === 'text')?.text || 'Host tool failed';
    throw new Error(errText);
  }
  if (result.structuredContent && typeof result.structuredContent === 'object') {
    return result.structuredContent;
  }
  const text = result.content?.find((b) => b.type === 'text')?.text;
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    return { rawText: text };
  }
}

cindy.onHostMessage(async (msg) => {
  if (msg.type !== 'tool-call') return;
  const { callId, tool, args = {} } = msg;

  try {
    if (tool === 'open_studio') {
      const ctx = args.session_context || null;
      const payload = {
        workingDir: ctx?.workdir_is_local ? ctx.workdir : null,
        sessionId: ctx?.session_id || null,
        readOnly: Boolean(ctx?.workdir_is_read_only),
        initialPath: typeof args.path === 'string' ? args.path : null,
        initialTab: args.tab === 'trajectory' ? 'trajectory' : 'files',
      };
      const label = payload.initialPath
        ? `Sidecar Studio opened for ${payload.initialPath}.`
        : 'Sidecar Studio opened.';
      await replyOk(callId, { opened: true, initialPath: payload.initialPath, initialTab: payload.initialTab }, label, {
        _meta: { studioInit: payload },
      });
      return;
    }

    if (tool === 'patch_document') {
      const ctx = args.session_context || null;
      if (!ctx?.workdir_is_local || !ctx.workdir) {
        await replyErr(callId, '当前任务没有可访问的本地工作目录，无法执行局部修改。');
        return;
      }
      if (ctx.workdir_is_read_only) {
        await replyErr(callId, '当前任务目录为只读模式，无法写入修改。');
        return;
      }
      const relPath = typeof args.path === 'string' ? args.path.trim() : '';
      const patches = Array.isArray(args.patches) ? args.patches : [];
      if (!relPath || patches.length === 0) {
        await replyErr(callId, '缺少文档路径或 patches 替换列表。');
        return;
      }
      const isDocx = /\.docx$/i.test(relPath);
      const data = await callWorker(isDocx ? 'fs/patchDocx' : 'fs/patchText', {
        workingDir: ctx.workdir,
        path: relPath,
        patches,
      });
      if (!data?.ok) {
        await replyErr(callId, data?.message || '未能在文档中匹配到需要替换的原文。');
        return;
      }
      await replyOk(
        callId,
        data,
        `已局部替换 ${relPath} 中的 ${data.appliedCount} 处内容（已保留原排版并记录撤销快照）。`
      );
      return;
    }

    if (tool === 'studio_read') {
      const op = args.op;
      const p = args.payload || {};

      if (op === 'resolveSession') {
        const targetId = typeof p.sessionId === 'string' ? p.sessionId : '';
        if (!cindy.host || typeof cindy.host.call !== 'function') {
          await replyOk(callId, { workingDir: null, title: null }, 'Host history unavailable.');
          return;
        }
        let cursor;
        let found = null;
        for (let pageIdx = 0; pageIdx < 3 && !found; pageIdx++) {
          const listArgs = { limit: 100 };
          if (cursor) listArgs.cursor = cursor;
          const raw = await cindy.host.call('cindy_helper', 'list_sessions', listArgs);
          const data = parseMcpJson(raw);
          const sessions = Array.isArray(data.sessions) ? data.sessions : [];
          if (targetId) {
            found = sessions.find((s) => s.id === targetId || String(s.id).endsWith(`::${targetId}`)) || null;
          } else {
            found = sessions.find((s) => s.status === 'active' && s.workingDir) || sessions.find((s) => s.workingDir) || null;
          }
          if (!data.hasMore || !data.nextCursor) break;
          cursor = data.nextCursor;
        }
        await replyOk(callId, {
          sessionId: found?.id || targetId || null,
          workingDir: found?.workingDir || null,
          title: found?.title || null,
        }, found?.workingDir ? `Resolved workspace: ${found.workingDir}` : 'Workspace not found.');
        return;
      }

      if (op === 'listDocs') {
        const data = await callWorker('fs/listDocs', {
          workingDir: p.workingDir,
          maxDepth: p.maxDepth || 4,
          limit: p.limit || 120,
        });

        // Tag documents referenced or edited in the current conversation so they surface first
        const sessionId =
          (typeof p.sessionId === 'string' && p.sessionId.trim()) ||
          (typeof args.session_context?.session_id === 'string' && args.session_context.session_id.trim()) ||
          '';
        if (sessionId && Array.isArray(data.docs) && data.docs.length > 0 && cindy.host && typeof cindy.host.call === 'function') {
          try {
            const [rawConv, rawTools] = await Promise.all([
              cindy.host.call('cindy_helper', 'get_chat_history', {
                session_ids: [sessionId],
                roles: ['user', 'assistant'],
                order: 'desc',
                limit: 120,
              }),
              cindy.host.call('cindy_helper', 'get_chat_history', {
                session_ids: [sessionId],
                roles: ['tool_use'],
                order: 'desc',
                limit: 80,
              }),
            ]);
            const convMsgs = Array.isArray(parseMcpJson(rawConv)?.messages) ? parseMcpJson(rawConv).messages : [];
            const toolMsgs = Array.isArray(parseMcpJson(rawTools)?.messages) ? parseMcpJson(rawTools).messages : [];
            const rawCorpus = [...convMsgs, ...toolMsgs]
              .map((m) => {
                if (typeof m.content === 'string') return m.content;
                try { return JSON.stringify(m.content || m); } catch { return ''; }
              })
              .join('\n');

            // Also decode percent-encoded file:// URLs (e.g. Chinese filenames)
            let decodedCorpus = rawCorpus;
            if (rawCorpus.includes('%')) {
              decodedCorpus = rawCorpus.replace(/(?:%[0-9A-Fa-f]{2})+/g, (seg) => {
                try { return decodeURIComponent(seg); } catch { return seg; }
              });
            }

            if (decodedCorpus) {
              for (const doc of data.docs) {
                if (
                  decodedCorpus.includes(doc.path) ||
                  (!doc.isRepoDoc && doc.name.length >= 4 && decodedCorpus.includes(doc.name))
                ) {
                  doc.inSession = true;
                }
              }
            }
          } catch {
            // Non-fatal: still return full categorized workspace docs
          }
        }

        await replyOk(callId, data, `Found ${data.docs.length} documents.`);
        return;
      }

      if (op === 'tree') {
        const data = await callWorker('fs/tree', {
          workingDir: p.workingDir,
          query: p.query || '',
          showHidden: Boolean(p.showHidden),
          maxDepth: p.maxDepth || 5,
        });
        await replyOk(callId, data, `Loaded ${data.totalEntries} workspace entries.`);
        return;
      }

      if (op === 'open') {
        const data = await callWorker('fs/open', {
          workingDir: p.workingDir,
          path: p.path,
          sheetName: p.sheetName || null,
          rowOffset: p.rowOffset || 0,
        }, 60000);
        await replyOk(callId, data, `Opened ${data.path}`);
        return;
      }

      if (op === 'openLocal') {
        const data = await callWorker('fs/openLocal', {
          workingDir: p.workingDir,
          path: p.path,
          mode: p.mode === 'reveal' ? 'reveal' : 'open',
        }, 15000);
        await replyOk(
          callId,
          data,
          data.mode === 'reveal' ? `Revealed ${data.path} in file manager.` : `Opened ${data.path} with local app.`
        );
        return;
      }

      if (op === 'stat') {
        const data = await callWorker('fs/stat', {
          workingDir: p.workingDir,
          path: p.path,
        }, 10000);
        await replyOk(callId, data, `Stat ${data.path}`);
        return;
      }

      if (op === 'chunk') {
        const data = await callWorker('fs/readChunk', {
          workingDir: p.workingDir,
          path: p.path,
          offset: p.offset || 0,
          length: p.length || 360000,
        }, 30000);
        await replyOk(callId, data, `Read chunk at offset ${data.offset}`);
        return;
      }

      if (op === 'trajectory') {
        if (!cindy.host || typeof cindy.host.call !== 'function') {
          throw new Error('Host history capability is unavailable in this Cindy version.');
        }
        const queryArgs = {
          session_ids: [p.sessionId],
          roles: ['user', 'assistant', 'thinking', 'tool_use', 'tool_result', 'error'],
          order: 'asc',
          limit: Math.min(200, Math.max(1, Number(p.limit) || 120)),
        };
        if (p.cursor) queryArgs.cursor = p.cursor;
        const raw = await cindy.host.call('cindy_helper', 'get_chat_history', queryArgs);
        const page = parseMcpJson(raw);
        await replyOk(callId, {
          messages: Array.isArray(page.messages) ? page.messages : [],
          hasMore: Boolean(page.hasMore),
          nextCursor: page.nextCursor || null,
        }, 'Loaded trajectory page.');
        return;
      }

      throw new Error(`Unknown read op: ${op}`);
    }

    if (tool === 'studio_write') {
      const op = args.op;
      const p = args.payload || {};

      if (op === 'saveText') {
        const data = await callWorker('fs/saveText', {
          workingDir: p.workingDir,
          path: p.path,
          content: p.content,
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'saveDocx') {
        const data = await callWorker('fs/saveDocx', {
          workingDir: p.workingDir,
          path: p.path,
          paragraphEdits: p.paragraphEdits || [],
          tableEdits: p.tableEdits || [],
          appendParagraphs: p.appendParagraphs || [],
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'patchDocx') {
        const data = await callWorker('fs/patchDocx', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
        });
        await replyOk(callId, data, `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
        return;
      }

      if (op === 'undoDocx') {
        const data = await callWorker('fs/undoDocx', {
          workingDir: p.workingDir,
          path: p.path,
        });
        await replyOk(callId, data, `Restored previous version of ${data.path}.`);
        return;
      }

      if (op === 'patchText') {
        const data = await callWorker('fs/patchText', {
          workingDir: p.workingDir,
          path: p.path,
          patches: p.patches || [],
        });
        await replyOk(callId, data, `Patched ${data.appliedCount || 0} span(s) in ${data.path}.`);
        return;
      }

      if (op === 'undoText') {
        const data = await callWorker('fs/undoText', {
          workingDir: p.workingDir,
          path: p.path,
        });
        await replyOk(callId, data, `Restored previous version of ${data.path}.`);
        return;
      }

      if (op === 'saveXlsx') {
        const data = await callWorker('fs/saveXlsx', {
          workingDir: p.workingDir,
          path: p.path,
          sheetName: p.sheetName,
          edits: p.edits || [],
          appendRows: p.appendRows || 0,
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'savePptx') {
        const data = await callWorker('fs/savePptx', {
          workingDir: p.workingDir,
          path: p.path,
          slidePath: p.slidePath,
          shapeEdits: p.shapeEdits || [],
          notesPath: p.notesPath ?? null,
          notesText: p.notesText ?? null,
        });
        await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
        return;
      }

      if (op === 'writeBinary') {
        if (p.op === 'begin') {
          const data = await callWorker('fs/writeBinaryBegin', { workingDir: p.workingDir, path: p.path });
          await replyOk(callId, data, 'Upload started');
          return;
        }
        if (p.op === 'chunk') {
          const data = await callWorker('fs/writeBinaryChunk', { uploadId: p.uploadId, base64: p.base64 });
          await replyOk(callId, data, 'Chunk received');
          return;
        }
        if (p.op === 'commit') {
          const data = await callWorker('fs/writeBinaryCommit', { uploadId: p.uploadId });
          await replyOk(callId, data, `Saved ${data.path} (${data.bytes} bytes).`);
          return;
        }
        throw new Error('Unsupported binary write op');
      }

      if (op === 'createFile') {
        const data = await callWorker('fs/createFile', {
          workingDir: p.workingDir,
          path: p.path,
          content: p.content || '',
        });
        await replyOk(callId, data, `Created ${data.path}`);
        return;
      }

      throw new Error(`Unknown write op: ${op}`);
    }

    if (tool === 'studio_ai_edit') {
      const items = Array.isArray(args.items) ? args.items.filter((it) => it && typeof it.selectedText === 'string' && it.selectedText.length > 0) : [];
      if (items.length === 0) {
        await replyErr(callId, '没有需要修改的选中文字');
        return;
      }
      const globalInstruction = typeof args.globalInstruction === 'string' ? args.globalInstruction.trim() : '';
      const includeSessionContext = Boolean(args.includeSessionContext);
      const sessionId = typeof args.sessionId === 'string' ? args.sessionId.trim() : '';

      let chatContextBlock = '';
      if (includeSessionContext && sessionId && cindy.host && typeof cindy.host.call === 'function') {
        try {
          const rawHist = await cindy.host.call('cindy_helper', 'get_chat_history', {
            session_ids: [sessionId],
            roles: ['user', 'assistant'],
            order: 'desc',
            limit: 12,
          });
          const hist = parseMcpJson(rawHist);
          const msgs = Array.isArray(hist?.messages) ? hist.messages.slice().reverse() : [];
          const snippets = [];
          let charBudget = 4500;
          for (const m of msgs) {
            const roleLabel = m.role === 'user' ? '用户' : '助手';
            const text = typeof m.content === 'string'
              ? m.content
              : Array.isArray(m.content)
                ? m.content.map((b) => (typeof b === 'string' ? b : b?.text || '')).join('\n')
                : String(m.text || '');
            const clean = text.replace(/\s+/g, ' ').trim();
            if (!clean) continue;
            const clipped = clean.slice(0, 600);
            if (charBudget - clipped.length < 0) break;
            charBudget -= clipped.length;
            snippets.push(`${roleLabel}：${clipped}`);
          }
          if (snippets.length > 0) {
            chatContextBlock = `\n当前对话近期上下文（仅用于保持术语、语气和背景一致，绝对不要把对话内容直接照搬进替换结果）：\n${snippets.join('\n')}`;
          }
        } catch {
          // Non-fatal: continue without chat history if unavailable
        }
      }

      const payloadForPrompt = items.map((it) => ({
        id: String(it.id),
        selectedText: it.selectedText,
        context: typeof it.context === 'string' ? it.context.slice(0, 600) : '',
        instruction: (typeof it.instruction === 'string' && it.instruction.trim()) ? it.instruction.trim() : '润色修改，使表达更自然准确',
      }));

      const prompt = [
        '你是一个精准的文档局部校对与润色助手。请仅针对每一项的 selectedText 生成局部替换文本，绝对不要重写整段或复述上下文。',
        '严格遵守以下规则：',
        '1. replacement 只能包含替换 selectedText 的内容，不能包含 context 中位于 selectedText 前后的未选中文字。',
        '2. 替换后直接拼回 context 时，语法、标点、语气和空格应自然衔接。',
        '3. 只返回合法 JSON，不要附带任何解释或多余文字，格式严格为：',
        '{"edits":[{"id":"原id","replacement":"替换后的局部文本"}]}',
        chatContextBlock,
        globalInstruction ? `\n整体补充要求：${globalInstruction}` : '',
        `\n待局部修改条目（JSON）：\n${JSON.stringify(payloadForPrompt, null, 2)}`,
      ].filter(Boolean).join('\n');

      const aiRes = await cindy.send({
        type: 'cindy-request',
        kind: 'oneshot_text',
        prompt,
        expectJson: true,
        callId,
      });

      if (!aiRes || !aiRes.ok) {
        const code = aiRes?.errorCode || '';
        if (code === 'NO_CANDIDATE') {
          await replyErr(callId, '当前未配置 Cindy 快速文本通道，请在设置里启用快速模型，或点「填入主对话」手动发送。');
          return;
        }
        if (code === 'CANCELLED') {
          await replyErr(callId, '已取消本次 AI 修改');
          return;
        }
        await replyErr(callId, aiRes?.message || 'AI 局部修改暂时不可用，请稍后重试');
        return;
      }

      let rawText = String(aiRes.text || '').trim();
      rawText = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
      let parsed;
      try {
        parsed = JSON.parse(rawText);
      } catch {
        const m = rawText.match(/\{[\s\S]*\}/);
        if (!m) {
          await replyErr(callId, 'AI 返回格式异常，请重试');
          return;
        }
        parsed = JSON.parse(m[0]);
      }

      const rawEdits = Array.isArray(parsed?.edits) ? parsed.edits : [];
      const editMap = new Map();
      for (const e of rawEdits) {
        if (e && e.id !== undefined && typeof e.replacement === 'string') {
          editMap.set(String(e.id), e.replacement);
        }
      }
      const edits = items
        .filter((it) => editMap.has(String(it.id)))
        .map((it) => ({
          id: String(it.id),
          original: it.selectedText,
          replacement: editMap.get(String(it.id)),
        }));

      if (edits.length === 0) {
        await replyErr(callId, '未解析到有效的局部修改结果，请重试');
        return;
      }

      await replyOk(
        callId,
        { edits, model: aiRes.model || null, usedChatContext: Boolean(chatContextBlock) },
        `Generated ${edits.length} inline edit(s).`
      );
      return;
    }

    await replyErr(callId, `Unknown tool: ${tool}`);
  } catch (err) {
    await replyErr(callId, err instanceof Error ? err.message : String(err));
  }
});

function syncTitlebarVisibility(consumers) {
  if (!Array.isArray(consumers) || !cindy.ui || typeof cindy.ui.updateContribution !== 'function') return;
  for (const c of consumers) {
    if (c?.id !== 'titlebar-editor') continue;
    const hasSession = typeof c.sessionId === 'string' && c.sessionId.length > 0;
    void cindy.ui.updateContribution(
      'titlebar-editor',
      () => ({ visible: hasSession }),
      { sessionId: c.sessionId ?? null }
    ).catch(() => {});
  }
}

cindy.onHostMessage((msg) => {
  if (msg?.type === 'ui-consumers' && Array.isArray(msg.consumers)) {
    syncTitlebarVisibility(msg.consumers);
  }
});

void cindy.ping().then((res) => {
  if (res && Array.isArray(res.nativeUiConsumers)) {
    syncTitlebarVisibility(res.nativeUiConsumers);
  }
}).catch(() => {});
