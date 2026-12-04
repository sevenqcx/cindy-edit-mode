import { t } from '../i18n.js';

function stringifyContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part?.type === 'text' && typeof part.text === 'string') return part.text;
        return JSON.stringify(part, null, 2);
      })
      .join('\n');
  }
  if (content && typeof content === 'object') {
    try {
      return JSON.stringify(content, null, 2);
    } catch {
      return String(content);
    }
  }
  return '';
}

function formatTime(ts) {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function createTrajectoryController({ container, ctx }) {
  let messages = [];
  let nextCursor = null;
  let hasMore = false;
  let activeFilter = 'all';
  let searchQuery = '';
  let loadedSessionId = null;

  const toolbar = document.createElement('div');
  toolbar.className = 'traj-toolbar';

  const filters = [
    ['all', 'trajFilterAll'],
    ['user', 'trajFilterUser'],
    ['assistant', 'trajFilterAssistant'],
    ['thinking', 'trajFilterThinking'],
    ['tool', 'trajFilterTool'],
    ['error', 'trajFilterError'],
  ];

  const filterButtons = [];
  for (const [id, labelKey] of filters) {
    const btn = document.createElement('button');
    btn.className = 'filter-pill' + (id === activeFilter ? ' active' : '');
    btn.dataset.filter = id;
    btn.dataset.labelKey = labelKey;
    btn.textContent = t(labelKey);
    btn.onclick = () => {
      activeFilter = id;
      filterButtons.forEach((b) => b.classList.toggle('active', b.dataset.filter === id));
      renderList();
    };
    filterButtons.push(btn);
    toolbar.append(btn);
  }

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'search-input';
  searchInput.style.width = '180px';
  searchInput.placeholder = t('trajSearch');
  searchInput.addEventListener('input', () => {
    searchQuery = searchInput.value.trim().toLowerCase();
    renderList();
  });
  toolbar.append(searchInput);

  const listEl = document.createElement('div');
  listEl.className = 'traj-list';

  container.replaceChildren(toolbar, listEl);

  function matchesFilter(msg) {
    const role = msg.role || 'assistant';
    if (activeFilter === 'tool') {
      if (role !== 'tool_use' && role !== 'tool_result') return false;
    } else if (activeFilter !== 'all' && role !== activeFilter) {
      return false;
    }
    if (searchQuery) {
      const txt = stringifyContent(msg.content).toLowerCase();
      const name = String(msg.toolName || msg.name || '').toLowerCase();
      return txt.includes(searchQuery) || name.includes(searchQuery) || role.includes(searchQuery);
    }
    return true;
  }

  function renderList() {
    listEl.replaceChildren();
    if (!ctx.sessionId) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = t('trajNoSession');
      listEl.append(empty);
      return;
    }

    const filtered = messages.filter(matchesFilter);
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = t('trajEmpty');
      listEl.append(empty);
      return;
    }

    for (const msg of filtered) {
      const role = msg.role || 'assistant';
      const card = document.createElement('article');
      card.className = 'traj-card';

      const head = document.createElement('div');
      head.className = 'traj-card-head';

      const left = document.createElement('div');
      left.style.cssText = 'display:flex;align-items:center;gap:6px;min-width:0;';
      const badge = document.createElement('span');
      badge.className = `role-tag role-${role}`;
      badge.textContent = role;
      left.append(badge);

      const toolLabel = msg.toolName || msg.content?.name || msg.content?.tool || '';
      if (toolLabel) {
        const tn = document.createElement('strong');
        tn.style.fontFamily = 'var(--font-mono)';
        tn.textContent = String(toolLabel);
        left.append(tn);
      }

      const ts = formatTime(msg.createdAt || msg.timestamp);
      if (ts) {
        const timeEl = document.createElement('span');
        timeEl.style.color = 'var(--fg-1)';
        timeEl.textContent = ts;
        left.append(timeEl);
      }

      const bodyText = stringifyContent(msg.content);
      const quoteBtn = document.createElement('button');
      quoteBtn.className = 'mini-btn';
      quoteBtn.textContent = t('trajQuote');
      quoteBtn.onclick = () => {
        const snippet = bodyText.length > 2000 ? bodyText.slice(0, 2000) + '\n…' : bodyText;
        ctx.quoteToDraft(snippet, `Trajectory · ${role}${toolLabel ? ' · ' + toolLabel : ''}`);
      };

      head.append(left, quoteBtn);

      const isTech = role === 'tool_use' || role === 'tool_result' || role === 'thinking';
      const bodyEl = document.createElement('div');
      bodyEl.className = 'traj-card-body' + (isTech ? ' mono' : '');
      bodyEl.textContent = bodyText;

      if (isTech && bodyText.length > 320) {
        const det = document.createElement('details');
        const sum = document.createElement('summary');
        sum.style.cssText = 'padding:6px 10px;cursor:pointer;font-size:11.5px;color:var(--fg-1);background:var(--bg-0);';
        sum.textContent = `${bodyText.slice(0, 120).replace(/\n/g, ' ')}… (${bodyText.length} chars)`;
        det.append(sum, bodyEl);
        card.append(head, det);
      } else {
        card.append(head, bodyEl);
      }
      listEl.append(card);
    }

    if (hasMore && nextCursor) {
      const moreBtn = document.createElement('button');
      moreBtn.className = 'mini-btn';
      moreBtn.style.alignSelf = 'center';
      moreBtn.textContent = t('trajLoadMore');
      moreBtn.onclick = () => load(false);
      listEl.append(moreBtn);
    }
  }

  async function load(reset = true) {
    if (!ctx.sessionId) {
      renderList();
      return;
    }
    if (reset) {
      messages = [];
      nextCursor = null;
      hasMore = false;
      listEl.textContent = t('loading');
    }
    try {
      const res = await ctx.callTool('studio_trajectory', {
        sessionId: ctx.sessionId,
        cursor: reset ? undefined : nextCursor,
        limit: 120,
      });
      loadedSessionId = ctx.sessionId;
      if (Array.isArray(res.messages)) {
        messages = reset ? res.messages : [...messages, ...res.messages];
      }
      hasMore = Boolean(res.hasMore);
      nextCursor = res.nextCursor || null;
      renderList();
    } catch (err) {
      listEl.textContent = err instanceof Error ? err.message : String(err);
    }
  }

  function updateLabels() {
    filterButtons.forEach((b) => { b.textContent = t(b.dataset.labelKey); });
    searchInput.placeholder = t('trajSearch');
    renderList();
  }

  return {
    ensureLoaded() {
      if (loadedSessionId !== ctx.sessionId || messages.length === 0) {
        void load(true);
      }
    },
    refresh: () => load(true),
    updateLabels,
  };
}
