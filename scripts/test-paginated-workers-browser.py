"""Browser E2E regression for v3.17.4: 3 active Orca workers (with 3rd ranked #179
behind 175 archived historical sessions) + 1 archived 4th worker.
Verifies BOTH single-session sidebar flow view (studio.html + lead detail drawer count)
AND Chancery global view (chancery.html + subtree toggle capsule) using real built plugin/main.js."""
from pathlib import Path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
ui = root / 'plugin/ui'
main_js = (root / 'plugin/main.js').read_text()

HOST_FIXTURE = r"""
(() => {
  const leadSid = 'pg000000-0000-4000-8000-000000000001';
  const vfxSid = 'pg000000-0000-4000-8000-000000000002';
  const editorSid = 'pg000000-0000-4000-8000-000000000003';
  const aigcSid = 'pg000000-0000-4000-8000-000000000004';
  const archSid = 'pg000000-0000-4000-8000-000000000005';
  const nowMs = Date.now();
  const ago = m => new Date(nowMs - m * 60000).toISOString();

  const allSessions = [
    {
      id: leadSid, title: '影视后期总控', status: 'active', source: 'bot',
      companion: { id: 'bot_demo', role: 'canonical' }, orcaRole: 'lead',
      createdAt: '2026-12-12T06:00:00Z', lastActivityAt: ago(1),
      messageCount: 620, userSendAt: ago(2), queuedCount: 0,
    },
    {
      id: editorSid, title: 'Worker · 剪辑师 · editor', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:37Z', lastActivityAt: ago(2),
      messageCount: 642, queuedCount: 0,
    },
    {
      id: vfxSid, title: 'Worker · 特效修改师 · vfx_artist', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:26Z', lastActivityAt: ago(3),
      messageCount: 416, queuedCount: 0,
    },
  ];
  for (let i = 0; i < 175; i++) {
    allSessions.push({
      id: `arch-hist-${String(i).padStart(4, '0')}`,
      title: `已归档历史任务 #${i + 1}`,
      status: 'archived',
      source: 'desktop',
      createdAt: ago(60 + i * 20),
      lastActivityAt: ago(10 + i * 20),
      messageCount: 10,
      queuedCount: 0,
    });
  }
  allSessions.push(
    {
      id: aigcSid, title: 'Worker · AIGC补拍导演 · aigc_director', status: 'active', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:10Z', lastActivityAt: ago(7213),
      messageCount: 210, queuedCount: 0,
    },
    {
      id: archSid, title: 'Worker · 绘师 · gpt_painter', status: 'archived', source: 'desktop',
      orcaRole: 'worker', createdAt: '2026-12-25T06:56:00Z', lastActivityAt: ago(7500),
      messageCount: 95, queuedCount: 0,
    }
  );

  const PAGE_SIZE = 60;
  const listeners = [];
  const replies = new Map();
  window.listSessionsCalls = 0;
  const kv = {};
  const nativeFetch = window.fetch.bind(window);
  window.fetch = async (url, init) => {
    const u = String(url);
    if (u.endsWith('/kv')) {
      if (init?.method === 'PUT') Object.assign(kv, JSON.parse(init.body || '{}'));
      return new Response(JSON.stringify(kv), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return nativeFetch(url, init);
  };

  window.cindy = {
    onHostMessage(fn) { listeners.push(fn); },
    async send(msg) {
      if (msg?.callId && replies.has(msg.callId)) {
        const res = replies.get(msg.callId);
        replies.delete(msg.callId);
        res(msg.result);
      }
    },
    ui: { async updateContribution() { return { ok: true }; } },
    companions: {
      async list() { return { ok: true, companions: [{ id: 'bot_demo', name: '影视后期总控', interactions: [] }] }; },
      async watch() { return { subscriptionId: 'sub-demo' }; },
    },
    host: {
      async call(server, tool, args = {}) {
        if (tool === 'list_sessions') {
          window.listSessionsCalls += 1;
          const offset = args.cursor ? Number(String(args.cursor).replace('off:', '')) : 0;
          const limit = Math.min(PAGE_SIZE, Number(args.limit || PAGE_SIZE));
          const slice = allSessions.slice(offset, offset + limit);
          const next = offset + slice.length;
          const hasMore = next < allSessions.length;
          return { structuredContent: { ok: true, sessions: slice, hasMore, ...(hasMore ? { nextCursor: `off:${next}` } : {}) } };
        }
        if (tool === 'list_history_devices') {
          return { structuredContent: { ok: true, devices: [{ deviceId: 'local', deviceName: '本机', local: true, available: true }] } };
        }
        if (tool === 'list_tasks') {
          return {
            structuredContent: {
              ok: true,
              tasks: [
                {
                  id: leadSid, kind: 'companion', title: '影视后期总控', phase: 'running', section: 'working',
                  status: 'active', source: 'bot', companion: { id: 'bot_demo', role: 'canonical' },
                  orcaRole: 'lead', lastActivityAt: ago(1), userSendAt: ago(2), queuedCount: 0,
                },
              ],
            },
          };
        }
        if (tool === 'list_session_queue') {
          const sid = args.session_id;
          const ph = sid === aigcSid ? 'finished' : 'running';
          return { structuredContent: { ok: true, session_id: sid, active: ph === 'running', phase: ph, queued_count: 0, queue: [] } };
        }
        if (tool === 'get_task_digest') {
          const sid = args.session_id;
          const row = allSessions.find(s => s.id === sid);
          const ph = sid === aigcSid || sid === archSid ? 'finished' : 'running';
          return {
            structuredContent: {
              ok: true, session_id: sid, title: row?.title || '', phase: ph,
              queued_count: 0, pending_question: null, error: null,
              ...(row?.status === 'archived' ? { status: 'archived', archived: true } : {}),
            },
          };
        }
        if (tool === 'get_chat_history') {
          const sid = args.session_ids?.[0];
          if (sid === leadSid) {
            return {
              structuredContent: {
                ok: true,
                messages: [{ id: 'm-latest', role: 'user', createdAt: ago(2), content: '核对片尾字幕节奏' }],
                hasMore: true, nextCursor: 'lead-older',
              },
            };
          }
          if ([vfxSid, editorSid, aigcSid, archSid].includes(sid)) {
            return {
              structuredContent: {
                ok: true,
                messages: [{
                  id: 'open-' + sid, role: 'user', createdAt: '2026-12-25T06:57:00Z',
                  agentMeta: { origin: { kind: 'orca', senderSessionId: leadSid } },
                  content: '收到派单',
                }],
                hasMore: false,
              },
            };
          }
          return { structuredContent: { ok: true, messages: [], hasMore: false } };
        }
        return { structuredContent: { ok: true } };
      },
    },
  };

  let callSeq = 0;
  const studioChan = new BroadcastChannel('sidecar-studio-test-bridge');
  studioChan.onmessage = async (ev) => {
    const { reqId, tool, args } = ev.data || {};
    if (!reqId || !tool) return;
    const callId = 'call-' + (++callSeq);
    const result = await new Promise(resolve => {
      replies.set(callId, resolve);
      listeners.forEach(fn => fn({ type: 'tool-call', callId, tool, args: args || {} }));
    });
    studioChan.postMessage({ replyId: reqId, result });
  };
})();
"""

STUDIO_SDK = r"""
const chan = new BroadcastChannel('sidecar-studio-test-bridge');
const pending = new Map();
let seq = 0;
chan.onmessage = (ev) => {
  const { replyId, result } = ev.data || {};
  if (replyId && pending.has(replyId)) {
    const fn = pending.get(replyId);
    pending.delete(replyId);
    fn(result);
  }
};
export class App {
  constructor() { window.studio = this; }
  getHostContext() {
    return {
      locale: 'zh-CN',
      theme: 'light',
      cindy: { context: { sessionId: 'pg000000-0000-4000-8000-000000000001', workingDir: '/workspace' } },
    };
  }
  async connect() {}
  async openLink() { return { isError: false }; }
  async callServerTool({ name, arguments: a }) {
    if (!name.startsWith('flow_')) return { structuredContent: { ok: true } };
    const reqId = 'r-' + (++seq);
    return new Promise(resolve => {
      pending.set(reqId, resolve);
      chan.postMessage({ reqId, tool: name, args: a || {} });
    });
  }
}
"""

def main():
    lead_sid = 'pg000000-0000-4000-8000-000000000001'
    vfx_sid = 'pg000000-0000-4000-8000-000000000002'
    editor_sid = 'pg000000-0000-4000-8000-000000000003'
    aigc_sid = 'pg000000-0000-4000-8000-000000000004'
    arch_sid = 'pg000000-0000-4000-8000-000000000005'
    origin = 'https://paginated.test'

    with sync_playwright() as pw:
        browser = pw.chromium.launch()
        try:
            ctx = browser.new_context(viewport={'width': 1280, 'height': 820}, color_scheme='light')
            errors = []
            studio_html = (ui / 'studio.html').read_text().replace(
                '<head>',
                '<head><script type="importmap">{"imports":{"@modelcontextprotocol/ext-apps":"/sdk.js"}}</script>',
            )

            def route(req):
                path = urlparse(req.request.url).path
                if path == '/resident':
                    return req.fulfill(body='<html></html>', content_type='text/html')
                if path == '/wake':
                    return req.fulfill(json={'state': 'running'})
                if path == '/app-context':
                    return req.fulfill(json={'context': {'uiLocale': 'zh-CN'}})
                if path == '/studio.html':
                    return req.fulfill(body=studio_html, content_type='text/html; charset=utf-8')
                if path == '/sdk.js':
                    return req.fulfill(body=STUDIO_SDK, content_type='text/javascript; charset=utf-8')
                if path in ('/studio.css', '/md-engine.mjs', '/pdf-engine.mjs'):
                    ct = 'text/css' if path.endswith('.css') else 'text/javascript; charset=utf-8'
                    return req.fulfill(body=(ui / path[1:]).read_text(), content_type=ct)
                if path in ('/ui/chancery.html', '/ui/chancery.css', '/ui/chancery.js', '/assets/nav.svg'):
                    return req.fulfill(path=ui.parent / path[1:])
                errors.append(path)
                req.abort()

            ctx.route('**/*', route)

            # 1) Boot real built plugin/main.js inside resident page
            resident = ctx.new_page()
            resident.on('pageerror', lambda e: errors.append('resident:' + str(e)))
            resident.goto(origin + '/resident')
            resident.evaluate(HOST_FIXTURE)
            resident.add_script_tag(content=main_js)

            # 2) Verify Chancery global view (chancery.html) renders Lead + ALL 3 active workers (excluding archived 4th)
            chancery = ctx.new_page()
            chancery.on('pageerror', lambda e: errors.append('chancery:' + str(e)))
            chancery.set_default_timeout(6000)
            chancery.goto(origin + '/ui/chancery.html')
            chancery.locator(f'[data-node-id="global-{lead_sid}"]').wait_for()
            chancery.locator(f'[data-node-id="global-{aigc_sid}"]').wait_for()
            chancery.locator(f'[data-node-id="global-{vfx_sid}"]').wait_for()
            chancery.locator(f'[data-node-id="global-{editor_sid}"]').wait_for()
            assert chancery.locator(f'[data-node-id="global-{arch_sid}"]').count() == 0, 'Archived 4th worker must not render in Chancery'
            capsule = chancery.locator(f'[data-toggle-node-id="global-{lead_sid}"]').inner_text()
            assert '子层 3' in capsule and '2 推进中' in capsule, f'Chancery lead capsule must show 3 children (2 running), got: {capsule}'
            assert 'AIGC补拍导演' in chancery.locator(f'[data-node-id="global-{aigc_sid}"]').inner_text()

            # 3) Verify single-session sidebar flow view (studio.html) renders Lead + ALL 3 active workers + Lead drawer says 当前统筹 3 位协同成员
            studio = ctx.new_page()
            studio.on('pageerror', lambda e: errors.append('studio:' + str(e)))
            studio.set_default_timeout(6000)
            studio.goto(origin + '/studio.html')
            studio.locator(f'[data-node-id="{aigc_sid}"]').wait_for()
            studio.locator(f'[data-node-id="{vfx_sid}"]').wait_for()
            studio.locator(f'[data-node-id="{editor_sid}"]').wait_for()
            assert studio.locator(f'[data-node-id="{arch_sid}"]').count() == 0, 'Archived 4th worker must not render in sidebar flow view'
            assert studio.locator('.wf-card[data-depth="1"]').count() == 3, 'Sidebar flow view must render exactly 3 active worker cards'
            assert studio.locator(f'[data-node-id="{lead_sid}"]').count() == 1, 'Sidebar flow view must render Lead card'
            # Open Lead detail drawer and verify summary reports 3 members
            studio.locator(f'[data-node-id="{lead_sid}"]').click()
            drawer_text = studio.locator('.flow-drawer').inner_text()
            assert '当前统筹 3 位协同成员' in drawer_text, f'Lead drawer must say 当前统筹 3 位协同成员, got: {drawer_text}'
            assert resident.evaluate('window.listSessionsCalls') >= 4, 'Must have paginated through multiple list_sessions pages'
            assert not errors, f'Unexpected page errors: {errors}'
            print('PAGINATED WORKERS BROWSER E2E PASS: Chancery (3 workers + capsule) & Sidebar Flow (3 workers + 当前统筹 3 位协同成员, archived 4th excluded)')
        finally:
            browser.close()

if __name__ == '__main__':
    main()
