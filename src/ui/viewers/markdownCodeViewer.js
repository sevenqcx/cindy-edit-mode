import { marked } from 'marked';
import { t } from '../i18n.js';

function sanitizeHtmlToFragment(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, 'text/html');
  const blocked = doc.querySelectorAll('script, iframe, object, embed, style, link, meta, form, base');
  blocked.forEach((el) => el.remove());

  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_ELEMENT);
  let node;
  while ((node = walker.nextNode())) {
    for (const attr of [...node.attributes]) {
      const name = attr.name.toLowerCase();
      const val = attr.value.trim().toLowerCase();
      if (name.startsWith('on') || ((name === 'href' || name === 'src') && val.startsWith('javascript:'))) {
        node.removeAttribute(attr.name);
      }
    }
  }
  const frag = document.createDocumentFragment();
  while (doc.body.firstChild) frag.appendChild(doc.body.firstChild);
  return frag;
}

export function mountMarkdownOrCodeViewer({ file, toolbar, body, ctx }) {
  const isMarkdown = file.kind === 'markdown';
  let mode = isMarkdown ? 'split' : 'edit';
  let currentContent = file.content ?? '';
  const initialContent = currentContent;
  let dirty = false;

  const setDirty = (val) => {
    dirty = val;
    ctx.setDirty(dirty);
    saveBtn.disabled = !dirty || file.truncated;
  };

  toolbar.hidden = false;
  toolbar.replaceChildren();

  const makeBtn = (label, onClick, cls = 'mini-btn') => {
    const b = document.createElement('button');
    b.className = cls;
    b.textContent = label;
    b.onclick = onClick;
    return b;
  };

  let modeButtons = [];
  if (isMarkdown) {
    const modes = [
      ['preview', t('previewMode')],
      ['split', t('splitMode')],
      ['edit', t('sourceMode')],
    ];
    for (const [m, label] of modes) {
      const btn = makeBtn(label, () => {
        mode = m;
        renderBody();
        updateModeButtons();
      }, 'mini-btn tool-btn');
      btn.dataset.mode = m;
      toolbar.append(btn);
      modeButtons.push(btn);
    }
    const sep = document.createElement('span');
    sep.className = 'toolbar-sep';
    toolbar.append(sep);
  }

  const updateModeButtons = () => {
    for (const b of modeButtons) {
      b.classList.toggle('active', b.dataset.mode === mode);
    }
  };
  updateModeButtons();

  const quoteSelBtn = makeBtn(t('quoteToDraft'), () => {
    const sel = getActiveSelection();
    if (sel) ctx.quoteToDraft(sel.text, sel.location);
  });
  toolbar.append(quoteSelBtn);

  const spacer = document.createElement('span');
  spacer.className = 'toolbar-spacer';
  toolbar.append(spacer);

  const lineInfo = document.createElement('span');
  lineInfo.className = 'toolbar-info';
  const updateLineInfo = () => {
    const lines = currentContent.split('\n').length;
    lineInfo.textContent = `${lines} ${t('lines')}${file.truncated ? ' · ' + t('truncatedWarning') : ''}`;
  };
  updateLineInfo();
  toolbar.append(lineInfo);

  const saveBtn = makeBtn(t('save'), () => doSave(), 'primary-btn small');
  saveBtn.disabled = true;
  toolbar.append(saveBtn);

  let activeTextarea = null;

  function getActiveSelection() {
    if (activeTextarea && activeTextarea.selectionStart !== activeTextarea.selectionEnd) {
      const start = activeTextarea.selectionStart;
      const end = activeTextarea.selectionEnd;
      const selected = currentContent.slice(start, end);
      const startLine = currentContent.slice(0, start).split('\n').length;
      const endLine = currentContent.slice(0, end).split('\n').length;
      const loc = startLine === endLine ? `L${startLine}` : `L${startLine}-L${endLine}`;
      return { text: selected, location: `${file.path}:${loc}` };
    }
    const winSel = window.getSelection()?.toString()?.trim();
    if (winSel) return { text: winSel, location: file.path };
    return null;
  }

  async function doSave() {
    if (!dirty || file.truncated) return;
    saveBtn.disabled = true;
    saveBtn.textContent = t('saving');
    try {
      await ctx.callTool('studio_save_text', {
        workingDir: ctx.workingDir,
        path: file.path,
        content: currentContent,
      });
      setDirty(false);
      ctx.toast(t('saved'));
    } catch (err) {
      ctx.toast(err.message);
      saveBtn.disabled = false;
    } finally {
      saveBtn.textContent = t('save');
    }
  }

  function createEditor() {
    const wrap = document.createElement('div');
    wrap.className = 'code-editor-wrap';
    const gutter = document.createElement('div');
    gutter.className = 'code-gutter';
    const ta = document.createElement('textarea');
    ta.className = 'code-textarea';
    ta.spellcheck = false;
    ta.readOnly = Boolean(file.truncated);
    ta.value = currentContent;
    activeTextarea = ta;

    const refreshGutter = () => {
      const n = ta.value.split('\n').length;
      const nums = [];
      for (let i = 1; i <= n; i++) nums.push(i);
      gutter.textContent = nums.join('\n');
    };
    refreshGutter();

    ta.addEventListener('scroll', () => {
      gutter.scrollTop = ta.scrollTop;
    });
    ta.addEventListener('input', () => {
      currentContent = ta.value;
      refreshGutter();
      updateLineInfo();
      setDirty(currentContent !== initialContent);
      if (isMarkdown && mode === 'split' && previewTarget) {
        renderMarkdownInto(previewTarget, currentContent);
      }
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Tab' && !ta.readOnly) {
        e.preventDefault();
        const s = ta.selectionStart;
        const end = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + '  ' + ta.value.slice(end);
        ta.selectionStart = ta.selectionEnd = s + 2;
        ta.dispatchEvent(new Event('input'));
      }
    });
    ta.addEventListener('mouseup', () => {
      const sel = getActiveSelection();
      if (sel) ctx.showPopoverForTextarea(ta, sel.text, sel.location);
    });

    wrap.append(gutter, ta);
    return wrap;
  }

  function renderMarkdownInto(container, mdText) {
    container.replaceChildren();
    const rawHtml = marked.parse(mdText || '', { gfm: true, breaks: true });
    container.appendChild(sanitizeHtmlToFragment(rawHtml));
  }

  let previewTarget = null;

  function renderBody() {
    body.replaceChildren();
    activeTextarea = null;
    previewTarget = null;

    if (isMarkdown && mode === 'preview') {
      const pane = document.createElement('div');
      pane.className = 'md-pane';
      const md = document.createElement('article');
      md.className = 'markdown-body';
      renderMarkdownInto(md, currentContent);
      pane.append(md);
      body.append(pane);
    } else if (isMarkdown && mode === 'split') {
      const split = document.createElement('div');
      split.className = 'md-split';
      const left = document.createElement('div');
      left.className = 'md-pane editor-side';
      left.append(createEditor());
      const right = document.createElement('div');
      right.className = 'md-pane';
      const md = document.createElement('article');
      md.className = 'markdown-body';
      renderMarkdownInto(md, currentContent);
      previewTarget = md;
      right.append(md);
      split.append(left, right);
      body.append(split);
    } else {
      body.append(createEditor());
    }
  }

  renderBody();

  return {
    save: doSave,
    getSelectionLocation: () => getActiveSelection()?.location || file.path,
    destroy() {},
  };
}
