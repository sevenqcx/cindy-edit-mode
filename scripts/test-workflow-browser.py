"""Run the built studio with only the Cindy SDK mocked. Requires Playwright Chromium."""
from pathlib import Path
from playwright.sync_api import sync_playwright
from sys import argv

ui = Path(__file__).resolve().parents[1] / 'plugin/ui'
html = (ui / 'studio.html').read_text().replace('<head>', '<head><script type="importmap">{"imports":{"@modelcontextprotocol/ext-apps":"/sdk.js"}}</script>')
sdk = r"""
window.calls=[];window.links=[];
export class App {
  constructor(){ window.studio=this }
  getHostContext(){ return {locale:'zh-CN',theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light',cindy:{context:{sessionId:'main',workingDir:'/workspace'}}} }
  async connect(){}
  async openLink({url}) {
    links.push(url);
    if(window.rejectLink==='throw') throw Error('rejected');
    return {isError:!!window.rejectLink};
  }
  async callServerTool({name,arguments:a}){
    calls.push(name);
    if(name==='studio_write' && a.op==='saveText' && window.saveError) return {isError:true,content:[{type:'text',text:window.saveError}]};
    if(window.bridge && (name.startsWith('flow_') || a.payload?.foregroundOnly)) return bridge(name,a);
    if(name==='flow_open_session')return window.nav(a);
    if(name==='flow_interaction_detail'){
      if(a.interactionRef==='ref-q1') return {structuredContent:{ok:true,interaction:{companionId:a.companionId,interactionRef:a.interactionRef,kind:'question',questions:[{header:'开场版本',question:'两版片头已备好，选定哪一版？',multiSelect:false,options:[{label:'方案A · 慢摇开场',description:'铺垫情绪，节奏沉稳'},{label:'方案B · 悬念切入',description:'前 3 秒抓人'}]}]}}};
      if(a.interactionRef==='ref-perm1') return {structuredContent:{ok:true,interaction:{companionId:a.companionId,interactionRef:a.interactionRef,kind:'permission',action:'command',tool:'run_command',subject:'渲染终版样片',preview:'ffmpeg -i cut.mp4 -c:v libx265 out.mp4',allowHere:true}}};
      return {structuredContent:{ok:false,errorCode:'TARGET_UNAVAILABLE',cleared:true}};
    }
    if(name==='flow_interaction_answer'){
      window.answeredList=(window.answeredList||[]).concat([a]);
      return {structuredContent:{ok:true,answered:true,message:'已提交处理结果'}};
    }
    if(name==='flow_node_feed'){
      if(a.cursor) return {structuredContent:{sessionId:a.sessionId,items:[{id:'old-page',kind:'assistant',text:'前一轮核对记录'}]}};

      if(window.slow) return new Promise((resolve,reject)=>window.release=()=>reject(Error('old request')));
      if(window.fail) return {isError:true,content:[{type:'text',text:'暂时未能同步该节点对话，请点击重试'}]};
      return {structuredContent:{sessionId:a.sessionId,nextCursor:"older",feedRevision:1,roundCount:1,
        items:[{kind:'user',id:'1',preview:'请核对分镜表里的场次、镜号和旁白，整理一份修订记录。'},
        {kind:'assistant',text:'已核对前两场，第三场有两个镜号重复。我会保留原编号，在修订记录里标明调整位置。'},
        {kind:'tools',id:'2',count:3,latestShort:'核对分镜表',steps:[]},
        {kind:'assistant',text:'**第三场已核对**。两处重复镜号已分开标注，旁白与画面顺序一致。\n\n修订记录已写入「分镜核对.md」。'}],
        docPaths:['分镜核对.md'],feedSignature:'1'}};
    }
    return {structuredContent:{changed:false}};
  }
}
"""
demo = """
() => {
  const make=(id,role,phase,n,cardSummary)=>({id,role,sessionId:id,sessionUrl:'cindy://session/'+id,kind:'worker',stage:1,
     roundCount:n,phase,cardSummary,relatedDocPath:'分镜核对.md',startedAt:Date.now()-127000,lastActivityAt:Date.now()-25000});
  const workers=[make('a','分镜核对','running',3,'逐场核对镜号与旁白，整理第三场的修订记录。'),
    {...make('b','画面审阅','waiting',2,'两版片头已备好，等你选定开场。'),pendingInteractions:[{companionId:'comp-1',ref:'ref-q1',kind:'question',title:'选定片头版本'}]},
    {...make('c','资料整理','done',1,'采访记录已按场次整理，等候归档。'),kind:'ticket',needsWrapUp:true},
    make('d','字幕校对','done',3,'已核对人名、地名和字幕时间。'),
    make('e','声音整理','error',2,'缺少一段现场录音，需补充原文件。'),
    make('f','终审','idle',1,'等待各场修订完成后复核。')];
  workers[0].kind=workers[1].kind='ticket';
  workers[1].sessionUrl='cindy://session/b?message=m2';
  const wrappedWorkers=[make('g','素材清点','done',2,''),make('h','采访转写','done',1,'')];
  wrappedWorkers[0].kind=wrappedWorkers[1].kind='ticket';
  wrappedWorkers[1].archived=true;
  wrappedWorkers[0].sessionUrl='cindy://session/g?device=studio-2';
  const lead={...make('main','主控','running',3,''),kind:'lead',title:'纪录短片 · 后期协同'};
  window.demo={sessionId:'main',lead,workers,wrappedWorkers,stats:{workerCount:6,wrappedCount:2,activeWorkers:2},
     upstreamSession:{title:'纪录短片',sessionUrl:'cindy://session/parent'}};
  __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(demo);
}
"""
def route(r):
    url = r.request.url.split('/')[-1]
    if url == 'studio.html':
        r.fulfill(body=html, content_type='text/html; charset=utf-8')
    elif url == 'studio.css':
        r.fulfill(body=(ui / url).read_text(), content_type='text/css')
    elif url in ('sdk.js', 'md-engine.mjs', 'pdf-engine.mjs'):
        r.fulfill(body=sdk if url == 'sdk.js' else (ui / url).read_text(), content_type='text/javascript; charset=utf-8')
    else:
        r.abort()

def toast_paths(browser, width, theme):
    page = browser.new_page(viewport={'width':width,'height':760}, color_scheme=theme)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(3000)
    page.route('**/*',route)
    page.set_content('<style>body{margin:0}iframe{border:0;width:100%;height:100vh}</style><iframe src="https://studio.test/studio.html"></iframe>')
    f = page.frames[1]
    f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
    f.evaluate(demo)
    def check(text):
        f.wait_for_function("t=>!document.querySelector('#toast').hidden && document.querySelector('#toast').textContent.includes(t)",arg=text)
        info = f.evaluate("""()=>{
          const t=document.querySelector('#toast'), r=t.getBoundingClientRect();
          const overlap=el=>{
            const a=el.getBoundingClientRect();
            // Measure only painted pixels. Scrolling clips offscreen card buttons.
            let top=a.top,bottom=a.bottom;
            for(let p=el.parentElement;p;p=p.parentElement){
              if(getComputedStyle(p).overflowY==='visible')continue;
              const clip=p.getBoundingClientRect();
              top=Math.max(top,clip.top);bottom=Math.min(bottom,clip.bottom);
            }
            return a.width && bottom>top && a.left<r.right && a.right>r.left && top<r.bottom && bottom>r.top;
          };
          return {count:document.querySelectorAll('.toast').length, height:r.height,
            safe:r.left>=0 && r.right<=innerWidth && r.top>=document.querySelector('.topbar').getBoundingClientRect().bottom,
            pass:getComputedStyle(t).pointerEvents==='none',
            hits:[...document.querySelectorAll('.topbar,.flow-stage-container,.stage-container,.flow-dock,.flow-drawer,.right-rail,button')].filter(overlap).map(e=>e.className)};
        }""")
        assert info['count']==1 and info['safe'] and info['pass'] and not info['hits'],info
        return info['height']
    card=f.locator('[data-node-id="d"]')
    card.hover()
    card.locator('.wf-role-name').click()
    f.locator('.wf-drawer-dismiss-btn').click()
    f.locator('[data-flow-action="open-wrapped"]').click()
    f.locator('[data-restore-node-id="d"]').click()
    assert f.locator('.flow-wrapped-drawer').is_visible()
    check('已恢复显示')
    f.locator('.flow-wrapped-drawer [data-flow-action="close-drawer"]').click()
    card.hover()
    card.locator('.wf-role-name').click()
    f.locator('.wf-drawer-dismiss-btn').click()
    check('已收起')
    f.locator('.flow-dock [data-flow-action="fit-view"]').click()
    check('已适配居中')
    f.locator('#flow-lock-btn').click()
    check('排序')
    f.wait_for_function("document.querySelector('#toast').hidden",timeout=2100)
    f.evaluate("__SIDECAR_STUDIO_TEST__.injectDemoDoc('提示测试','首行')")
    f.locator('#sub-md-source').click()
    editor=f.locator('.md-source-area')
    editor.fill('修改后的内容')
    editor.press('Meta+s')
    check('MD已保存')
    f.evaluate("window.saveError='保存失败，请先核对版本。'+'unbroken'.repeat(40)")
    editor.fill('再次修改')
    editor.press('Meta+s')
    height=check('保存失败')
    assert 36 < height <= 62, height
    assert not errors,errors
    print('Toast PASS',width,theme,'restore, hide, center, lock, save, wrapped warning',height)
    page.close()

if __name__ == '__main__':
    pw = sync_playwright().start()
    browser = pw.chromium.launch()
    for width,theme in [(420,'light'),(520,'dark')]:
        toast_paths(browser,width,theme)
    page = browser.new_page(viewport={'width': 1440, 'height': 942}, device_scale_factor=1.25)
    errors = []
    page.on('pageerror', lambda err: errors.append(str(err)))
    page.set_default_timeout(3000)
    page.route('**/*', route)
    page.set_content('<style>body{margin:0;display:flex}iframe{border:0;width:480px;height:942px}</style>' +
                     '<iframe src="https://studio.test/studio.html"></iframe>' * 3)
    a,b,c = page.frames[1:]
    for f in (a,b,c):
        f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
        f.evaluate(demo)
        assert f.locator('.wf-card .wf-meta-pill').all_inner_texts()==['第 3 轮','第 2 轮','第 1 轮']*2
        assert f.locator('.wf-card .wf-doc-link-btn').count()==0
        assert f.locator('[data-node-id="b"] .wf-approve-seal').count()==1
        assert f.locator('[data-node-id="b"] .wf-card-head .wf-state-pill').count()==0
    # Verify circular corner seal click opens drawer with in-place Q&A approval card & submits cleanly
    b.locator('[data-node-id="b"] .wf-approve-seal').click()
    b.wait_for_selector('.flow-drawer .wf-approval-card .wf-approval-opt')
    b.locator('.flow-drawer .wf-approval-opt').first.click()
    b.locator('.flow-drawer [data-flow-action="interaction-submit-question"]').click()
    b.wait_for_function("window.answeredList && window.answeredList.length === 1")
    assert b.locator('[data-node-id="b"] .wf-approve-seal').count()==0
    b.locator('.flow-drawer [data-flow-action="close-drawer"]').click()
    # Verify double-click live modal also renders in-place approval card for waiting companion node
    c.locator('[data-node-id="b"]').dblclick()
    c.wait_for_selector('.wf-feed-modal .wf-approval-card.is-in-modal .wf-approval-opt')
    c.locator('[data-flow-action="close-feed"]').click()
    b.evaluate(demo)
    # Route navigation through the built main.js. Stub only its public Cindy host.
    for f in (a,b):
        f.evaluate("""() => {
          window.navListeners=[];window.callbacks=new Map();window.opened=[];window.counter=0;
          window.cindy={
            onHostMessage(fn){navListeners.push(fn)},
            async send(m){callbacks.get(m.callId)?.(m.result); callbacks.delete(m.callId)},
            async sessionStates({sessionIds}){return {ok:true,sessions:sessionIds.map(sessionId=>({sessionId,status:sessionId==='h'?'archived':'active'}))}},
            observe:{async openSession(target){
              opened.push(target);
              const code=window.routeError || (target.sessionId==='h'?'TARGET_UNAVAILABLE':'');
              if(code)throw Object.assign(Error(code),{code});
              return {opened:true}
            }}
          };
          window.nav=args=>new Promise(resolve=>{
            const callId=String(++counter);callbacks.set(callId,resolve);
            navListeners.forEach(fn=>fn({type:'tool-call',tool:'flow_open_session',args,callId}));
          });
        }""")
        f.add_script_tag(content=(ui.parent/'main.js').read_text())
        f.evaluate("navListeners.forEach(fn=>fn({type:'event',name:'did-session-switched',data:{sessionId:'main'}}))")
    card = a.locator('[data-node-id="a"]')
    drawer = '.flow-drawer'
    jump = '[data-flow-action="jump-session"]'
    modal = '.wf-feed-modal'
    wrapped = '[data-flow-action="open-wrapped"]'
    card.click()
    assert a.locator(drawer+' .wf-meta-pill').inner_text()=='第 3 轮'
    assert a.locator(drawer+' [data-flow-action="open-doc"]').count()==1
    a.locator(drawer+' '+jump+' span').click()
    assert not a.locator(drawer).count() and a.evaluate('opened.at(-1)')=={'sessionId':'a'}
    a.evaluate('calls.length=0')
    card.dblclick()
    a.wait_for_selector('.wf-feed-assistant')
    assert a.evaluate("calls.filter(x=>x==='flow_worker_detail').length===0")
    assert a.locator('.wf-feed-head .wf-meta-pill').inner_text()=='第 3 轮'
    a.locator('.wf-feed-jump-btn').click()
    assert not a.locator(modal).count() and a.evaluate('opened.at(-1)')=={'sessionId':'a'}
    a.locator(wrapped).click()
    a.locator('.wf-wrapped-row '+jump+' svg').first.click()
    assert not a.locator(drawer).count() and a.evaluate('opened.at(-1)')=={'sessionId':'g','deviceId':'studio-2'}
    a.locator('.wf-upstream-bar').click()
    assert a.evaluate('opened.at(-1)')=={'sessionId':'parent'}
    assert a.evaluate('links.length===0')
    a.locator(wrapped).click()
    a.locator('.wf-wrapped-row '+jump).last.click()
    a.wait_for_selector('.wf-feed-assistant')
    assert '已归档' in a.locator('.wf-feed-head').inner_text() and '已归档' in a.locator('#toast').inner_text()
    a.locator('[data-flow-action="older-feed"]').click()
    a.wait_for_function("document.querySelector('.wf-feed-body').innerText.includes('前一轮核对记录')")
    a.locator('.wf-feed-jump-btn').click()
    assert a.locator(modal).is_visible() and '前一轮核对记录' in a.locator('.wf-feed-body').inner_text()
    a.locator('[data-flow-action="close-feed"]').click()
    a.locator('[data-node-id="d"]').click()
    assert a.locator(drawer+' '+jump).inner_text()=='查看实时进展'
    n=a.evaluate('opened.length')
    a.locator(drawer+' '+jump).click()
    assert a.locator('.wf-feed-owner').inner_text()=='属于当前主会话协同栏'
    assert a.locator('.wf-feed-jump-btn').count()==0 and a.evaluate('opened.length')==n
    a.locator('[data-flow-action="close-feed"]').click()
    a.evaluate("demo.lead.sessionId='other-lead'; __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(demo)")
    a.locator('[data-node-id="d"]').dblclick()
    assert '前往所属主会话' in a.locator('.wf-feed-jump-btn').inner_text()
    a.locator('.wf-feed-jump-btn').click()
    assert a.evaluate('opened.at(-1)')=={'sessionId':'other-lead'}
    a.evaluate("demo.lead.sessionId='main'; window.routeError='REMOTE_UNAVAILABLE'")
    a.locator(wrapped).click()
    a.locator('.wf-wrapped-row '+jump).first.click()
    assert a.locator(modal).is_visible() and '暂未在线' in a.locator('#toast').inner_text()
    a.locator('[data-flow-action="close-feed"]').click()
    a.evaluate("window.routeError='PERMISSION_DENIED'")
    for failure in [True,'throw']:
        a.evaluate('v=>window.rejectLink=v', failure)
        a.locator('[data-node-id="b"]').click()
        a.locator(drawer+' '+jump).click()
        assert a.evaluate('links.slice(-2)')==['cindy://session/b?message=m2','cindy://session/b']
        assert '未能打开' in a.locator('#toast').inner_text() and a.locator('#toast').is_visible()
        a.locator('[data-flow-action="close-feed"]').click()
    a.evaluate("window.rejectLink=false;window.routeError='';window.fail=true")
    card.dblclick()
    a.wait_for_selector('.wf-feed-retry-btn')
    assert not a.locator('.wf-feed-loading').count()
    a.evaluate('window.fail=false')
    a.locator('.wf-feed-retry-btn').click()
    a.wait_for_selector('.wf-feed-assistant')
    a.locator('[data-flow-action="close-feed"]').click()
    a.evaluate('window.slow=true')
    card.dblclick()
    a.wait_for_function('!!window.release')
    a.locator('[data-flow-action="close-feed"]').click()
    a.evaluate('window.slow=false')
    a.locator('[data-node-id="b"]').dblclick()
    a.wait_for_selector('.wf-feed-assistant')
    a.evaluate('window.release()')
    assert '画面审阅' in a.locator('.wf-feed-head').inner_text() and not a.locator('.wf-feed-error-state').count()
    a.locator('[data-flow-action="close-feed"]').click()
    b.locator(wrapped).click()
    assert b.locator('.wf-wrapped-row .wf-meta-pill').all_inner_texts()==['第 2 轮','第 1 轮']
    assert b.locator('.wf-wrapped-row .wf-archived-chip').count()==1
    c.evaluate("demo.workers[0].kind='worker'; __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(demo)")
    c.locator('[data-node-id="a"]').dblclick()
    c.wait_for_selector('.wf-feed-assistant')
    assert c.locator('.wf-feed-doc-btn').is_visible() and c.locator('.wf-feed-owner').is_visible()
    a.wait_for_selector("#toast", state="hidden", timeout=4000)
    a.locator('[data-node-id="d"]').click()
    if len(argv)>1 and argv[1]:
        page.screenshot(path=argv[1])
    a.locator(drawer+' [data-flow-action="close-drawer"]').click()
    page.locator('iframe').first.evaluate("el=>el.style.width='320px'")
    a.evaluate("__SIDECAR_STUDIO_TEST__.setTheme('dark')")
    a.wait_for_function("document.body.clientWidth<=320")
    assert a.evaluate("""[...document.querySelectorAll('.wf-card .wf-meta-pill')].every(p=>p.getBoundingClientRect().right<=p.parentElement.getBoundingClientRect().right+1)""")
    a.evaluate("""__SIDECAR_STUDIO_TEST__.injectDemoDoc('校对','**核对完成**')""")
    a.wait_for_selector('.md-article strong')
    # v3.9.3 AI rewrite pre-send disclosure & default-off includeSessionContext opt-in runtime checks
    assert a.evaluate("""!document.querySelector('#sel-ctx-checkbox').checked && !document.querySelector('#stash-ctx-checkbox').checked""")
    assert a.evaluate("""document.querySelector('#eng-fast').classList.contains('active') && !document.querySelector('#eng-session').classList.contains('active')""")
    assert a.evaluate("""document.querySelector('#sel-send-notice').textContent.includes('Cindy') && document.querySelector('#stash-send-notice').textContent.includes('Cindy')""")
    a.evaluate("""const cb = document.querySelector('#sel-ctx-checkbox'); cb.checked = true; cb.dispatchEvent(new Event('change'));""")
    assert a.evaluate("""document.querySelector('#stash-ctx-checkbox').checked && document.querySelector('#eng-session').classList.contains('active')""")
    a.evaluate("""const cb = document.querySelector('#stash-ctx-checkbox'); cb.checked = false; cb.dispatchEvent(new Event('change'));""")
    assert a.evaluate("""!document.querySelector('#sel-ctx-checkbox').checked && document.querySelector('#eng-fast').classList.contains('active')""")
    # Use the actual built main.js and sidebar together. Only the external Cindy host is stubbed.
    c.evaluate("""() => {
      window.listeners=[];window.replies=new Map();window.rpc=[];window.counter=0;
      window.cindy={
        onHostMessage(fn){listeners.push(fn)},async send(m){replies.get(m.callId)?.(m.result); replies.delete(m.callId)},
        ui:{async updateContribution(){return {ok:true}}},
        host:{async call(_,name,a){
          rpc.push([name,a.session_ids?.[0]||a.session_id]);
          if(name==='list_sessions') return {structuredContent:{sessions:[
            {id:'dream',title:'视觉伙伴',source:'bot',companion:{role:'canonical',id:'bot-visual'}},
            {id:'review',title:'《纪录短片样片》上线复核与置顶说明'},
            {id:'sibling',title:'封面复核',parentSessionId:'dream'},
            {id:'middle',title:'校对任务',userSendAt:'today'},
            {id:'manual',title:'手动选择',orcaRole:'lead',userSendAt:'today'},
            {id:'companion',title:'伙伴工作台',task_kind:'companion'},
            {id:'partner-child',parentSessionId:'companion',title:'跨目录分身',workingDir:'/another',orcaRole:'worker'}
          ]}};
          if(name==='get_task_digest' && a.session_id==='middle') return {structuredContent:{parentSessionId:'dream',phase:'running'}};
          if(name==='get_chat_history'){
            if(a.session_ids[0]==='review') {
              const open={id:'open',role:'user',agentMeta:{origin:{kind:'session',senderSessionId:'dream',senderSessionTitle:'视觉伙伴'}},content:'上线复核，回传设置 receipt_status: "done"'};
              const reply={id:'reply',role:'tool_use',content:{name:'send_to_session',input:{target_session_id:'dream',receipt_status:'done'}}};
              return {structuredContent:{messages:a.order==='asc'?[open]:[reply],hasMore:true}};
            }
            if(a.session_ids[0]==='middle') return {structuredContent:{messages:[{id:'mid',role:'tool_use',content:{name:'send_to_session',input:{target_session_id:'third',title:'核对标题'}}}]}};
            if(a.session_ids[0]==='manual' && a.order!=='asc' && !window.oldReturn) await new Promise(r=>window.oldReturn=r);
            return {structuredContent:{messages:[]}};
          }
          return {structuredContent:{phase:'running'}};
        }}
      };
      window.publish = m=>listeners.forEach(fn=>fn(m));
      window.bridge = (tool,args)=>new Promise(resolve=>{
        const callId=String(++counter); replies.set(callId,resolve); publish({type:'tool-call',tool,args,callId});
      });
      window.showTask = sessionId=>publish({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId}]});
    }""")
    c.add_script_tag(content=(ui.parent/'main.js').read_text())
    c.evaluate("showTask('main')")
    c.locator('[data-flow-action="close-feed"]').click()
    c.wait_for_function("rpc.some(([name,sid])=>name==='get_task_digest'&&sid==='main')")
    c.locator('#flow-task-btn').click()
    c.locator('[data-session-id="manual"]').click()
    c.wait_for_function('!!window.oldReturn')
    c.evaluate("""window.t0=performance.now(); showTask('companion');
        studio.getHostContext=()=>({cindy:{source:{sessionId:null}}});studio.onhostcontextchanged()""")
    c.wait_for_selector('[data-feed-session="partner-child"]',timeout=1000)
    elapsed = c.evaluate('Math.round(performance.now()-t0)')
    assert elapsed < 1000, elapsed
    c.evaluate("oldReturn();studio.onhostcontextchanged()")
    page.wait_for_timeout(1250)
    assert c.locator('#flow-task-label').inner_text()=='伙伴工作台'
    assert c.locator('[data-feed-session="partner-child"]').count()==1
    assert c.evaluate("document.querySelector('#flow-task-popover').hidden")
    print('Companion canvas rendered after',elapsed,'ms during a stalled manual selection. Late reply and null context ignored.')
    c.evaluate("window.t0=performance.now();showTask('main')")
    c.wait_for_function("!document.querySelector('[data-feed-session=partner-child]') && document.querySelector('#flow-task-label').innerText!=='伙伴工作台'",timeout=1000)
    normal = c.evaluate('Math.round(performance.now()-t0)')
    assert normal < 1000, normal
    print('Normal foreground switch after',normal,'ms')
    c.evaluate("showTask('review')")
    c.wait_for_selector('.wf-card.is-current[data-feed-session="review"] .wf-current-chip',timeout=3500)
    assert c.locator('#flow-task-label').inner_text()=='视觉伙伴'
    assert c.locator('.wf-lead-card .wf-lead-title').inner_text()=='视觉伙伴'
    assert c.locator('[data-feed-session="sibling"]').count()==1
    assert c.locator('.wf-card[data-feed-session="dream"]').count()==0
    if len(argv)>2:
        page.locator('iframe').last.screenshot(path=argv[2])
    c.evaluate("showTask('middle')")
    c.wait_for_selector('[data-feed-session="third"]',timeout=3500)
    assert '视觉伙伴' in c.locator('.wf-upstream-bar').inner_text()
    assert c.locator('.wf-card[data-feed-session="dream"]').count()==0
    print('Parent view, current ticket, sibling and middle tier PASS')
    # v3.11.0 Browser Regression: new status capsules, roundCountAtLeast, degraded banner, archived clearing & incremental DOM preservation (node ref, scroll, focus, selection, SVG stability)
    b.evaluate("""() => {
      const make=(id,role,phase,n,cardSummary,extra={})=>({id,role,sessionId:id,sessionUrl:'cindy://session/'+id,kind:'worker',stage:1,
        roundCount:n,phase,cardSummary,startedAt:Date.now()-60000,lastActivityAt:Date.now()-10000,...extra});
      window.v311Snap = {
        sessionId: 'v311-main',
        revision: 10,
        degraded: true,
        indexRetryPending: true,
        lead: { ...make('v311-main','主控','running',16,''), kind:'lead', title:'v3.11 增量回归验证', roundCountAtLeast: true },
        workers: [
          make('n1','待返修审查','needs_fix',2,'发现边界问题需返修。',{reviewStatus:'needs_fix',outcome:'succeeded',runtimeState:'idle'}),
          make('n2','终审驳回','needs_fix',1,'回归用例未通过。',{reviewStatus:'rejected',outcome:'succeeded',runtimeState:'idle'}),
          make('n3','已中断任务','interrupted',1,'需求变更已中断。',{outcome:'interrupted',runtimeState:'interrupted'}),
          make('n4','已停止任务','stopped',2,'已手动停止。',{runtimeState:'stopped'}),
          make('n5','排队任务','queued',1,'等待空闲槽位。',{runtimeState:'queued',queuedCount:1}),
          make('n6','已归档清等待','done',2,'已归档收尾。',{archived:true,pendingInteractions:[{companionId:'c1',ref:'r1',kind:'permission'}]}),
        ],
        wrappedWorkers: [],
        stats: { workerCount: 6, wrappedCount: 0, waitingWorkers: 0, needsFixWorkers: 2, doneWorkers: 1 },
      };
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.v311Snap);
    }""")
    # Assert new status capsules, roundCountAtLeast ("至少 16 轮"), degraded banner, and archived clearing approval seal
    assert b.locator('.wf-degraded-banner').is_visible()
    assert b.locator('.wf-lead-card .wf-meta-pill').inner_text() == '至少 16 轮'
    assert b.locator('[data-node-id="n1"] .wf-state-pill').inner_text() == '待返修'
    assert b.locator('[data-node-id="n2"] .wf-state-pill').inner_text() == '未通过'
    assert b.locator('[data-node-id="n3"] .wf-state-pill').inner_text() == '已中断'
    assert b.locator('[data-node-id="n4"] .wf-state-pill').inner_text() == '已停止'
    assert b.locator('[data-node-id="n5"] .wf-state-pill').inner_text() == '排队中'
    assert b.locator('[data-node-id="n6"] .wf-approve-seal').count() == 0
    assert b.locator('[data-node-id="n6"] .wf-state-pill').inner_text() == '已交付'
    assert '待返修' in b.locator('.wf-lead-card .wf-lead-sub').inner_text()
    # Incremental DOM update checks: preserve exact card DOM reference, viewport scrollTop, keyboard focus, text selection, and avoid SVG redraw on text-only same-size update
    inc_res = b.evaluate("""() => {
      const vp = document.querySelector('.wf-viewport');
      const card1 = document.querySelector('[data-node-id="n1"]');
      const card2 = document.querySelector('[data-node-id="n2"]');
      const svg = document.querySelector('.wf-wires-svg');
      const firstPath = svg.querySelector('path');
      // Force scrollable height & set non-zero scrollTop
      vp.style.maxHeight = '220px';
      vp.style.overflowY = 'auto';
      vp.scrollTop = 95;
      // Set focus on card2 and text selection inside card1 summary
      card2.tabIndex = 0;
      card2.focus();
      const summaryEl = card1.querySelector('.wf-card-summary');
      summaryEl.style.userSelect = 'text';
      const range = document.createRange();
      range.selectNodeContents(summaryEl.firstChild);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
      const selectedBefore = sel.toString();

      // Update n3 summary (same line length/phase -> same size & wire tone) and clear degraded banner
      const nextSnap = structuredClone(window.v311Snap);
      nextSnap.revision = 11;
      nextSnap.degraded = false;
      nextSnap.indexRetryPending = false;
      nextSnap.workers[2].cardSummary = '已按新版要求中断。';
      nextSnap.workers[2].roundCount = 2;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(nextSnap);

      const pathCountBeforeAdd = document.querySelectorAll('.wf-wires-svg path').length;
      const resultSame = {
        sameCard1: document.querySelector('[data-node-id="n1"]') === card1,
        sameCard2: document.querySelector('[data-node-id="n2"]') === card2,
        sameSvgPath: document.querySelector('.wf-wires-svg path') === firstPath,
        scrollTopAfter: vp.scrollTop,
        focusKept: document.activeElement === card2,
        selectionKept: window.getSelection().toString() === selectedBefore && selectedBefore.length > 0 && window.getSelection().getRangeAt(0).startContainer === summaryEl.firstChild,
        updatedText: document.querySelector('[data-node-id="n3"] .wf-card-summary').textContent,
        updatedRound: document.querySelector('[data-node-id="n3"] .wf-meta-pill').textContent,
        degradedGone: !document.querySelector('.wf-degraded-banner'),
      };

      // Adding a 7th worker MUST trigger SVG wire recalculation & repaint while still reusing n1..n6!
      const addedSnap = structuredClone(nextSnap);
      addedSnap.revision = 12;
      addedSnap.workers.push({
        id:'n7',role:'新增成员7',sessionId:'n7',sessionUrl:'cindy://session/n7',kind:'worker',stage:1,
        roundCount:1,phase:'running',cardSummary:'并行推进第7路任务。',startedAt:Date.now()-5000,lastActivityAt:Date.now()-1000
      });
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(addedSnap);
      resultSame.addedReusedCard1 = document.querySelector('[data-node-id="n1"]') === card1;
      resultSame.wiresUpdatedOnAdd = document.querySelectorAll('.wf-wires-svg path').length > pathCountBeforeAdd;
      return resultSame;
    }""")
    assert inc_res['sameCard1'] and inc_res['sameCard2'], f"Card DOM nodes must be reused in place: {inc_res}"
    assert inc_res['sameSvgPath'], f"SVG wires must NOT redraw when geometry and tones are unchanged: {inc_res}"
    assert inc_res['scrollTopAfter'] == 95, f"Viewport scrollTop must be preserved: {inc_res}"
    assert inc_res['focusKept'], f"Keyboard focus must be preserved across incremental updates: {inc_res}"
    assert inc_res['selectionKept'], f"Text selection must be preserved across incremental updates: {inc_res}"
    assert inc_res['updatedText'] == '已按新版要求中断。' and inc_res['updatedRound'] == '第 2 轮'
    assert inc_res['degradedGone'], f"Degraded banner must clear upon recovery: {inc_res}"
    assert inc_res['addedReusedCard1'] and inc_res['wiresUpdatedOnAdd'], f"Adding node must reuse existing cards and repaint SVG wires: {inc_res}"
    print('v3.11.0 Browser Regression PASS: new state capsules, roundCountAtLeast, degraded banner, archived cleanup & incremental DOM (node refs/scroll/focus/selection/SVG)')
    # v3.11.0 Item 25 Browser Regression: 5-level deep nested + multi-branch parallel tree, strict zero card overlap, full L4/L5 interaction parity, subtree toggle & incremental DOM preservation
    b.evaluate("""() => {
      const mk=(id,role,phase,depth,parentId,cardSummary,extra={})=>({
        id,role,sessionId:id,sessionUrl:'cindy://session/'+id,kind:'ticket',stage:1,
        depth,parentId,roundCount:1,phase,cardSummary,startedAt:Date.now()-45000,lastActivityAt:Date.now()-5000,
        children:[],hasChildren:false,...extra
      });
      const l5a = mk('l5-1','L5端到端压测','running',5,'l4-1','正在执行五层端到端并发压测。');
      const l5b = mk('l5-2','L5发布前审批','waiting',5,'l4-1','等待你拍板确认发布参数。',{
        pendingInteractions:[{companionId:'comp-5',ref:'ref-q1',kind:'question',title:'确认开场版本'}]
      });
      const l4 = mk('l4-1','L4联调统筹','idle',4,'l3-1','统筹中 · 下属 1 推进中 / 1 待确认',{
        isCoordinating:true,hasChildren:true,children:[l5a,l5b],
        descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:2,total:2}
      });
      const l3a = mk('l3-1','L3引擎组','idle',3,'l2-1','统筹中 · 下属 1 推进中 / 1 待确认',{
        isCoordinating:true,hasChildren:true,children:[l4],
        descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:2,total:3}
      });
      const l3b = mk('l3-2','L3样式组','done',3,'l2-1','样式回归全部通过。');
      const l2a = mk('l2-1','L2核心团队','idle',2,'l1-1','统筹中 · 下属 1 推进中 / 1 待确认 / 1 已完成',{
        isCoordinating:true,hasChildren:true,children:[l3a,l3b],
        descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:1,active:2,total:5}
      });
      const l2b = mk('l2-2','L2失败分支','error',2,'l1-1','构建校验失败需排查。',{outcome:'failed'});
      const l1a = mk('l1-1','L1研发统筹','idle',1,'l0','统筹中 · 下属 1 推进中 / 1 待确认 / 1 失败',{
        isCoordinating:true,hasChildren:true,children:[l2a,l2b],
        descendantCounts:{running:1,waiting:1,queued:0,failed:1,needsFix:0,interrupted:0,stopped:0,done:1,active:2,total:7}
      });
      const l2q1 = mk('l2-q1','L2已完工甲','done',2,'l1-2','已完成全部验收交付。');
      const l2q2 = mk('l2-q2','L2已完工乙','done',2,'l1-2','文档归档完成。');
      const l1b = mk('l1-2','L1完工支线','done',1,'l0','下属 2 项全部已交付',{
        hasChildren:true,children:[l2q1,l2q2],
        descendantCounts:{running:0,waiting:0,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:2,active:0,total:2}
      });
      window.nTreeSnap = {
        sessionId:'l0',revision:20,
        lead:{id:'l0',sessionId:'l0',sessionUrl:'cindy://session/l0',kind:'lead',depth:0,parentId:null,role:'主控',title:'五层并行协同总控',phase:'running',roundCount:4,maxDepth:5,hasChildren:true,
          descendantCounts:{running:1,waiting:1,queued:0,failed:1,needsFix:0,interrupted:0,stopped:0,done:4,active:2,total:11}},
        workers:[l1a,l1b],wrappedWorkers:[],
        stats:{workerCount:2,wrappedCount:0,maxDepth:5,treeTotalNodes:11,treeActiveNodes:2,treeRunningNodes:1,treeWaitingNodes:1,treeFailedNodes:1,treeDoneNodes:4}
      };
      window.answeredList = [];
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.nTreeSnap);
    }""")
    # 1) All 5 active levels auto-expanded simultaneously; quiet L1-2 collapsed by default
    assert b.locator('[data-node-id="l1-1"]').is_visible()
    assert b.locator('[data-node-id="l2-1"]').is_visible() and b.locator('[data-node-id="l2-2"]').is_visible()
    assert b.locator('[data-node-id="l3-1"]').is_visible() and b.locator('[data-node-id="l3-2"]').is_visible()
    assert b.locator('[data-node-id="l4-1"]').is_visible()
    assert b.locator('[data-node-id="l5-1"][data-depth="5"]').is_visible()
    assert b.locator('[data-node-id="l5-2"][data-depth="5"]').is_visible()
    assert b.locator('[data-node-id="l2-q1"]').count() == 0, 'Quiet all-done subtree must default to collapsed'
    assert '5 层' in b.locator('.wf-lead-card .wf-lead-sub').inner_text()
    # 2) Toggle expand quiet L1-2 subtree -> children appear; assert STRICT zero overlap across ALL 12 visible cards!
    b.locator('[data-node-id="l1-2"] .wf-subtree-toggle').click()
    assert b.locator('[data-node-id="l2-q1"]').is_visible() and b.locator('[data-node-id="l2-q2"]').is_visible()
    geom = b.evaluate("""() => {
      const cards = [...document.querySelectorAll('.wf-lead-card, .wf-card')];
      const rects = cards.map(el => ({ id: el.getAttribute('data-node-id'), r: el.getBoundingClientRect() }));
      const overlaps = [];
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i].r, c = rects[j].r;
          if (a.right > c.left + 1 && a.left < c.right - 1 && a.bottom > c.top + 1 && a.top < c.bottom - 1) {
            overlaps.push([rects[i].id, rects[j].id]);
          }
        }
      }
      const pathCount = document.querySelectorAll('.wf-wires-svg path').length;
      return { cardCount: cards.length, overlaps, pathCount };
    }""")
    assert geom['cardCount'] == 12, f"Expected all 12 cards (L0 + 11 descendants) visible: {geom}"
    assert geom['overlaps'] == [], f"Zero card overlap violated across 5-level parallel tree: {geom['overlaps']}"
    assert geom['pathCount'] >= 11, f"Expected orthogonal tree wires for all 11 edges: {geom}"
    # Collapse L1-2 back and verify children unmount cleanly
    b.locator('[data-node-id="l1-2"] .wf-subtree-toggle').click()
    assert b.locator('[data-node-id="l2-q1"]').count() == 0
    # 3) Deep L4 click -> detail drawer; L5-1 dblclick -> live feed + jump; L5-2 corner seal -> in-place Q&A approval!
    b.locator('[data-node-id="l4-1"] .wf-card-head').click()
    assert 'L4联调统筹' in b.locator('.flow-drawer .flow-drawer-role').inner_text()
    b.locator('.flow-drawer [data-flow-action="close-drawer"]').click()
    b.locator('[data-node-id="l5-1"] .wf-card-head').dblclick()
    b.wait_for_selector('.wf-feed-modal .wf-feed-assistant')
    assert 'L5端到端压测' in b.locator('.wf-feed-modal .wf-feed-title').inner_text()
    b.locator('.wf-feed-modal .wf-feed-jump-btn').click()
    assert b.evaluate('opened.at(-1)') == {'sessionId': 'l5-1'}
    b.locator('[data-node-id="l5-2"] .wf-approve-seal').click()
    b.wait_for_selector('.flow-drawer .wf-approval-card .wf-approval-opt')
    b.locator('.flow-drawer .wf-approval-opt').first.click()
    b.locator('.flow-drawer [data-flow-action="interaction-submit-question"]').click()
    b.wait_for_function("window.answeredList && window.answeredList.length === 1")
    assert b.locator('[data-node-id="l5-2"] .wf-approve-seal').count() == 0
    b.locator('.flow-drawer [data-flow-action="close-drawer"]').click()
    # 4) Deep L5 real-time update preserves card DOM refs across all 5 levels & viewport scroll position!
    deep_inc = b.evaluate("""() => {
      const vp = document.querySelector('.wf-viewport');
      vp.scrollTop = 120;
      vp.scrollLeft = 80;
      const refL1 = document.querySelector('[data-node-id="l1-1"]');
      const refL4 = document.querySelector('[data-node-id="l4-1"]');
      const refL5 = document.querySelector('[data-node-id="l5-1"]');
      const next = structuredClone(window.nTreeSnap);
      next.revision = 21;
      const l5Node = next.workers[0].children[0].children[0].children[0].children[0];
      l5Node.cardSummary = '五层压测已完成 90% 指标核验。';
      l5Node.roundCount = 3;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(next);
      return {
        sameL1: document.querySelector('[data-node-id="l1-1"]') === refL1,
        sameL4: document.querySelector('[data-node-id="l4-1"]') === refL4,
        sameL5: document.querySelector('[data-node-id="l5-1"]') === refL5,
        scrollTop: vp.scrollTop,
        scrollLeft: vp.scrollLeft,
        l5Text: document.querySelector('[data-node-id="l5-1"] .wf-card-summary').textContent,
        l5Round: document.querySelector('[data-node-id="l5-1"] .wf-meta-pill').textContent,
      };
    }""")
    assert deep_inc['sameL1'] and deep_inc['sameL4'] and deep_inc['sameL5'], f"Deep N-tree incremental DOM must reuse card refs: {deep_inc}"
    assert deep_inc['scrollTop'] == 120 and deep_inc['scrollLeft'] == 80, f"Deep N-tree must preserve scrollTop & scrollLeft: {deep_inc}"
    assert deep_inc['l5Text'] == '五层压测已完成 90% 指标核验。' and deep_inc['l5Round'] == '第 3 轮'
    print('v3.11.0 Item 25 Browser Regression PASS: 5-level parallel tree, 0 card overlap across 12 nodes, L4/L5 full interactions & incremental DOM')
    # Hard Rule Browser Verification: finished L1/L2 coordinator with active L3 descendant NEVER renders green 已交付/待收尾; elevates by priority & recovers done only when all children finish
    b.evaluate("""() => {
      const mk=(id,role,phase,depth,parentId,cardSummary,extra={})=>({
        id,role,sessionId:id,sessionUrl:'cindy://session/'+id,kind:'ticket',stage:1,
        depth,parentId,roundCount:1,phase,cardSummary,startedAt:Date.now()-30000,lastActivityAt:Date.now()-4000,
        children:[],hasChildren:false,...extra
      });
      const l3Run = mk('hr-l3-run','三级执行','running',3,'hr-l2','正在执行核心任务。');
      const l3Wait = mk('hr-l3-wait','三级审批','waiting',3,'hr-l2','等你拍板确认。',{
        pendingInteractions:[{companionId:'comp-hr',ref:'ref-q1',kind:'question',title:'确认参数'}]
      });
      const l2 = mk('hr-l2','二级子统筹','waiting',2,'hr-l1','统筹中 · 下属 1 推进中 / 1 待确认',{
        ownPhase:'done',isCoordinating:true,needsWrapUp:false,hasChildren:true,children:[l3Run,l3Wait],
        descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:2,total:2}
      });
      const l1 = mk('hr-l1','一级统筹','waiting',1,'hr-l0','统筹中 · 下属 1 推进中 / 1 待确认',{
        ownPhase:'done',isCoordinating:true,needsWrapUp:false,hasChildren:true,children:[l2],
        descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:2,total:3}
      });
      window.hrSnap = {
        sessionId:'hr-l0',revision:30,
        lead:{id:'hr-l0',sessionId:'hr-l0',sessionUrl:'cindy://session/hr-l0',kind:'lead',depth:0,parentId:null,role:'主控',title:'统筹状态聚合回归',phase:'waiting',roundCount:2,maxDepth:3,hasChildren:true,
          descendantCounts:{running:1,waiting:1,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:2,total:4}},
        workers:[l1],wrappedWorkers:[],stats:{workerCount:1,doneWorkers:0,needsWrapCount:0,maxDepth:3,treeWaitingNodes:1,treeRunningNodes:1}
      };
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.hrSnap);
    }""")
    # L1 & L2 have ownPhase='done' but active waiting L3 -> MUST render amber state-waiting + 统筹待确认 (NOT green done / 待收尾 / duplicate seal)
    assert 'state-waiting' in (b.locator('[data-node-id="hr-l1"]').get_attribute('class') or '')
    assert 'state-done' not in (b.locator('[data-node-id="hr-l1"]').get_attribute('class') or '')
    assert b.locator('[data-node-id="hr-l1"] .wf-state-pill').inner_text() == '统筹待确认'
    assert b.locator('[data-node-id="hr-l1"] .wf-approve-seal').count() == 0, 'Promoted parent should not duplicate child approval seal'
    assert b.locator('[data-node-id="hr-l3-wait"] .wf-approve-seal').count() == 1, 'Actual waiting L3 leaf keeps corner approval seal'
    assert '已交付' not in b.locator('.wf-lead-card .wf-lead-sub').inner_text()
    # Once all L3 finish -> L1 immediately recovers state-done & 已交付
    b.evaluate("""() => {
      const doneSnap = structuredClone(window.hrSnap);
      doneSnap.revision = 31;
      const l1 = doneSnap.workers[0];
      const l2 = l1.children[0];
      l2.children.forEach(c => { c.phase = 'done'; c.pendingInteractions = []; c.cardSummary = '已交工。'; });
      l2.phase = 'done'; l2.isCoordinating = false; l2.descendantCounts = {running:0,waiting:0,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:2,active:0,total:2};
      l1.phase = 'done'; l1.isCoordinating = false; l1.cardSummary = '全部下属交工。'; l1.descendantCounts = {running:0,waiting:0,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:3,active:0,total:3};
      doneSnap.lead.phase = 'done';
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(doneSnap);
    }""")
    assert 'state-done' in (b.locator('[data-node-id="hr-l1"]').get_attribute('class') or '')
    assert b.locator('[data-node-id="hr-l1"] .wf-state-pill').inner_text() == '已交付'
    print('v3.11.0 Item 25 Hard Rule Browser PASS: finished coordinator never shows done while L3 active, recovers done once all finish')
    # v3.11.0 Item 26 Browser Regression: Manual dismiss (drawer), persistence across refresh & reopen, one-click restore, all-dismissed empty fallback & deep-child auto-wake
    b.evaluate("""() => {
      localStorage.removeItem('sidecar-studio-dismissed-v1:dm-l0');
      const mk=(id,role,phase,depth,parentId,cardSummary,extra={})=>({
        id,role,sessionId:id,sessionUrl:'cindy://session/'+id,kind:'ticket',stage:1,
        depth,parentId,roundCount:1,phase,cardSummary,startedAt:Date.now()-20000,lastActivityAt:Date.now()-5000,
        pendingInteractions:[],children:[],hasChildren:false,...extra
      });
      const l3 = mk('dm-l3','三级压测执行','running',3,'dm-l2','正在执行深层并发压测。');
      const l2 = mk('dm-l2','二级联调统筹','running',2,'dm-l1a','统筹中 · 下属 1 推进中',{
        ownPhase:'done',isCoordinating:true,hasChildren:true,children:[l3],
        descendantCounts:{running:1,waiting:0,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:1,total:1}
      });
      const l1a = mk('dm-l1a','一级研发支线','running',1,'dm-l0','统筹中 · 下属 1 推进中',{
        ownPhase:'done',isCoordinating:true,hasChildren:true,children:[l2],
        descendantCounts:{running:1,waiting:0,queued:0,failed:0,needsFix:0,interrupted:0,stopped:0,done:0,active:1,total:2}
      });
      const l1b = mk('dm-l1b','一级文档归档','done',1,'dm-l0','文档已整理归档。');
      window.dmSnap = {
        sessionId:'dm-l0',revision:40,
        lead:{id:'dm-l0',sessionId:'dm-l0',sessionUrl:'cindy://session/dm-l0',kind:'lead',depth:0,parentId:null,role:'主控',title:'手动收起回归总控',phase:'running',roundCount:2,maxDepth:3,hasChildren:true},
        workers:[l1a,l1b],wrappedWorkers:[],
        stats:{workerCount:2,wrappedCount:0,maxDepth:3,treeRunningNodes:1}
      };
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.dmSnap);
    }""")
    assert b.locator('[data-node-id="dm-l1a"]').is_visible() and b.locator('[data-node-id="dm-l1b"]').is_visible()
    # 1) Hover light button dismiss on dm-l1b (must stopPropagation & NOT open detail drawer)
    b.locator('[data-node-id="dm-l1b"]').hover()
    b.locator('[data-node-id="dm-l1b"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="dm-l1b"]').count() == 0, 'Dismissed card must disappear from main canvas'
    assert b.locator('.flow-drawer:not(.flow-wrapped-drawer)').count() == 0, 'Card dismiss button must not open detail drawer'
    assert '已收起至已收尾' in (b.locator('#toast').inner_text() or '')
    assert '已收尾 1' in b.locator('[data-flow-action="open-wrapped"]').inner_text()
    b.locator('[data-flow-action="open-wrapped"]').click()
    assert b.locator('[data-wrapped-id="dm-l1b"] .wf-dismissed-chip').inner_text() == '手动收起'
    assert b.locator('[data-wrapped-id="dm-l1b"] .wf-restore-btn').inner_text() == '恢复显示'
    assert 'dm-l1b' in (b.evaluate("localStorage.getItem('sidecar-studio-dismissed-v1:dm-l0')") or '')
    b.locator('.flow-wrapped-drawer [data-flow-action="close-drawer"]').click()
    # 2) Same-state snapshot refresh AND brand-new sidebar view instance (frame c sharing localStorage) must keep dm-l1b hidden
    b.evaluate("""() => {
      const same = structuredClone(window.dmSnap);
      same.revision = 41;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(same);
    }""")
    assert b.locator('[data-node-id="dm-l1b"]').count() == 0, 'Same-state snapshot refresh must not bounce back dismissed card'
    c.evaluate("""(snap) => {
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(snap);
    }""", b.evaluate("window.dmSnap"))
    assert c.locator('[data-node-id="dm-l1b"]').count() == 0, 'Reopened sidebar instance sharing localStorage must keep card dismissed'
    assert '已收尾 1' in c.locator('[data-flow-action="open-wrapped"]').inner_text()
    # 3) One-click restore from wrapped drawer brings dm-l1b right back to canvas and clears storage
    b.locator('[data-flow-action="open-wrapped"]').click()
    b.locator('[data-restore-node-id="dm-l1b"]').click()
    assert b.locator('[data-node-id="dm-l1b"]').is_visible(), 'Restore button must bring card back onto main canvas immediately'
    assert b.evaluate("localStorage.getItem('sidecar-studio-dismissed-v1:dm-l0')") is None
    # 4) Dismiss multi-level subtree via detail drawer button -> hides dm-l1a, dm-l2, dm-l3 together & shows subtree count in wrapped drawer
    b.locator('[data-node-id="dm-l1a"] .wf-card-head').click()
    assert b.locator('.flow-drawer .wf-drawer-dismiss-btn').is_visible()
    b.locator('.flow-drawer .wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="dm-l1a"]').count() == 0
    assert b.locator('[data-node-id="dm-l2"]').count() == 0
    assert b.locator('[data-node-id="dm-l3"]').count() == 0
    b.locator('[data-flow-action="open-wrapped"]').click()
    assert '含 2 项子层' in b.locator('[data-wrapped-id="dm-l1a"]').inner_text()
    b.locator('.flow-wrapped-drawer [data-flow-action="close-drawer"]').click()
    # 5) Dismissing ALL remaining L1 cards keeps empty-canvas「查看已收尾 (2)」entry & allows restoring
    b.locator('[data-node-id="dm-l1b"]').hover()
    b.locator('[data-node-id="dm-l1b"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert '查看已收尾 (2)' in b.locator('[data-flow-action="open-wrapped"]').inner_text()
    b.locator('[data-flow-action="open-wrapped"]').click()
    b.locator('[data-restore-node-id="dm-l1b"]').click()
    assert b.locator('[data-node-id="dm-l1b"]').is_visible()
    b.locator('.flow-wrapped-drawer [data-flow-action="close-drawer"]').click()
    # 6) Deep L3 auto-wake on: (a) new waiting + unseen approval ref, (b) no false-wake when re-dismissed with same state, (c) new error, (d) new roundCount
    b.evaluate("""() => {
      const s = structuredClone(window.dmSnap);
      s.revision = 42;
      const l3 = s.workers[0].children[0].children[0];
      l3.phase = 'waiting';
      l3.pendingInteractions = [{companionId:'comp-dm',ref:'ref-perm1',kind:'permission',title:'批准执行'}];
      l3.lastActivityAt = Date.now() + 2000;
      window.dmSnapWait = s;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(s);
    }""")
    assert b.locator('[data-node-id="dm-l1a"]').is_visible() and b.locator('[data-node-id="dm-l2"]').is_visible() and b.locator('[data-node-id="dm-l3"]').is_visible()
    assert b.locator('[data-node-id="dm-l3"] .wf-approve-seal').count() == 1
    # Re-dismiss dm-l1a while L3 is already waiting, then re-inject identical snapshot -> MUST stay hidden (no false-wake!)
    b.locator('[data-node-id="dm-l1a"]').hover()
    b.locator('[data-node-id="dm-l1a"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="dm-l1a"]').count() == 0
    b.evaluate("""() => {
      const same = structuredClone(window.dmSnapWait);
      same.revision = 43;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(same);
    }""")
    assert b.locator('[data-node-id="dm-l1a"]').count() == 0, 'Re-injecting unchanged waiting state must NOT false-wake'
    # Trigger (c): deep L3 enters error -> auto-wakes full ancestor chain!
    b.evaluate("""() => {
      const s = structuredClone(window.dmSnapWait);
      s.revision = 44;
      const l3 = s.workers[0].children[0].children[0];
      l3.phase = 'error';
      l3.outcome = 'failed';
      l3.pendingInteractions = [];
      l3.lastActivityAt = Date.now() + 4000;
      window.dmSnapErr = s;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(s);
    }""")
    assert b.locator('[data-node-id="dm-l1a"]').is_visible() and b.locator('[data-node-id="dm-l3"]').is_visible()
    # Trigger (d): re-dismiss dm-l1a, then deep L3 roundCount increases -> auto-wakes full ancestor chain!
    b.locator('[data-node-id="dm-l1a"]').hover()
    b.locator('[data-node-id="dm-l1a"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="dm-l1a"]').count() == 0
    b.evaluate("""() => {
      const s = structuredClone(window.dmSnapErr);
      s.revision = 45;
      const l3 = s.workers[0].children[0].children[0];
      l3.roundCount = 2;
      l3.phase = 'running';
      l3.outcome = null;
      l3.lastActivityAt = Date.now() + 6000;
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(s);
    }""")
    assert b.locator('[data-node-id="dm-l1a"]').is_visible() and b.locator('[data-node-id="dm-l2"]').is_visible() and b.locator('[data-node-id="dm-l3"]').is_visible()
    assert b.locator('[data-node-id="dm-l3"] .wf-meta-pill').inner_text() == '第 2 轮'
    print('v3.11.0 Item 26 Browser Regression PASS: drawer dismiss, localStorage persistence across reopen, restore, empty fallback & deep L3 auto-wake (waiting/error/round)')
    # v3.11.0 QA Regression (Codex 5 defects): 6-level needs_fix chain visibility, running->done->same-round running wake, waiting heartbeat no false-wake & L6 restore unfolding collapsed L3
    b.evaluate("""() => {
      localStorage.removeItem('sidecar-studio-dismissed-v1:qa-l0');
      window.makeQa6 = (leafPhase, { leafAct = Date.now() - 3000, leafPending = [], leafReview = null, rev = 50 } = {}) => {
        let child = null;
        for (let d = 6; d >= 1; d--) {
          const isLeaf = d === 6;
          const phase = isLeaf ? leafPhase : (leafPhase === 'done' ? 'done' : leafPhase);
          const node = {
            id: 'qa-l' + d, sessionId: 'qa-l' + d, sessionUrl: 'cindy://session/qa-l' + d,
            kind: 'ticket', stage: 1, depth: d, parentId: d === 1 ? 'qa-l0' : 'qa-l' + (d - 1),
            role: 'QA节点L' + d, roundCount: 1, phase, ownPhase: isLeaf ? leafPhase : 'done',
            reviewStatus: isLeaf ? leafReview : null,
            isCoordinating: !isLeaf && leafPhase !== 'done',
            needsWrapUp: false,
            cardSummary: isLeaf ? ('L6 状态：' + leafPhase) : ('统筹中 · 下级 ' + leafPhase),
            startedAt: Date.now() - 15000, lastActivityAt: isLeaf ? leafAct : Date.now() - 8000,
            pendingInteractions: isLeaf ? leafPending : [],
            children: child ? [child] : [], hasChildren: Boolean(child),
            descendantCounts: child ? {
              running: leafPhase === 'running' ? 1 : 0, waiting: leafPhase === 'waiting' ? 1 : 0,
              queued: 0, failed: leafPhase === 'error' ? 1 : 0, needsFix: leafPhase === 'needs_fix' ? 1 : 0,
              interrupted: 0, stopped: 0, done: leafPhase === 'done' ? (6 - d) : 0,
              active: (leafPhase === 'running' || leafPhase === 'waiting') ? 1 : 0, total: 6 - d
            } : { running: 0, waiting: 0, queued: 0, failed: 0, needsFix: 0, interrupted: 0, stopped: 0, done: 0, active: 0, total: 0 }
          };
          child = node;
        }
        return {
          sessionId: 'qa-l0', revision: rev,
          lead: { id: 'qa-l0', sessionId: 'qa-l0', sessionUrl: 'cindy://session/qa-l0', kind: 'lead', depth: 0, parentId: null, role: '主控', title: 'QA六层专项回归', phase: leafPhase, roundCount: 1, maxDepth: 6, hasChildren: true },
          workers: [child], wrappedWorkers: [],
          stats: { workerCount: 1, wrappedCount: 0, maxDepth: 6, treeNeedsFixNodes: leafPhase === 'needs_fix' ? 1 : 0 }
        };
      };
      __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('needs_fix', { leafReview: 'needs_fix', rev: 50 }));
    }""")
    # QA-1: All 6 levels of needs_fix chain auto-expand & stay visible (NOT collapsed to 待收尾!)
    for d in range(1, 7):
        assert b.locator(f'[data-node-id="qa-l{d}"]').is_visible(), f'QA-1: L{d} must be visible in needs_fix chain'
    assert b.locator('[data-node-id="qa-l1"] .wf-state-pill').inner_text() == '下级待返修'
    assert b.locator('[data-node-id="qa-l6"] .wf-state-pill').inner_text() == '待返修'
    # QA-3: Dismiss L1 while running -> transition to done -> restart SAME-ROUND running => MUST wake L1..L6!
    b.evaluate("__SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('running', { rev: 51 }))")
    b.locator('[data-node-id="qa-l1"]').scroll_into_view_if_needed()
    b.locator('[data-node-id="qa-l1"]').hover()
    b.locator('[data-node-id="qa-l1"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="qa-l1"]').count() == 0
    b.evaluate("__SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('done', { rev: 52 }))")
    assert b.locator('[data-node-id="qa-l1"]').count() == 0, 'QA-3: Transition to done while dismissed must stay hidden'
    b.evaluate("__SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('running', { leafAct: Date.now() + 5000, rev: 53 }))")
    assert b.locator('[data-node-id="qa-l1"]').is_visible() and b.locator('[data-node-id="qa-l6"]').is_visible(), 'QA-3: running->done->same-round running must auto-wake L1..L6'
    # QA-4: Same-state waiting with bumped lastActivityAt > dismissedAt MUST NOT false-wake!
    b.evaluate("__SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('waiting', { leafPending: [{companionId:'c-qa',ref:'ref-stay'}], leafAct: Date.now() - 2000, rev: 54 }))")
    b.locator('[data-node-id="qa-l1"]').scroll_into_view_if_needed()
    b.locator('[data-node-id="qa-l1"]').hover()
    b.locator('[data-node-id="qa-l1"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="qa-l1"]').count() == 0
    b.evaluate("__SIDECAR_STUDIO_TEST__.injectFlowSnapshot(window.makeQa6('waiting', { leafPending: [{companionId:'c-qa',ref:'ref-stay'}], leafAct: Date.now() + 60000, rev: 55 }))")
    assert b.locator('[data-node-id="qa-l1"]').count() == 0, 'QA-4: Same-state waiting heartbeat lastActivityAt bump MUST NOT false-wake'
    # Restore qa-l1 for QA-5
    b.locator('[data-flow-action="open-wrapped"]').click()
    b.locator('[data-restore-node-id="qa-l1"]').click()
    assert b.locator('[data-node-id="qa-l6"]').is_visible()
    # QA-5: Dismiss deep L6, manually collapse ancestor L3, then click「恢复显示」L6 -> MUST auto-unfold L3 so L6 is immediately visible!
    b.locator('[data-node-id="qa-l6"]').scroll_into_view_if_needed()
    b.locator('[data-node-id="qa-l6"]').hover()
    b.locator('[data-node-id="qa-l6"] .wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.locator('[data-node-id="qa-l6"]').count() == 0
    b.locator('[data-node-id="qa-l3"] .wf-subtree-toggle').click()
    assert b.locator('[data-node-id="qa-l4"]').count() == 0, 'L3 should now be manually collapsed'
    b.locator('[data-flow-action="open-wrapped"]').click()
    b.locator('[data-restore-node-id="qa-l6"]').click()
    assert b.locator('[data-node-id="qa-l3"]').is_visible() and b.locator('[data-node-id="qa-l4"]').is_visible() and b.locator('[data-node-id="qa-l5"]').is_visible() and b.locator('[data-node-id="qa-l6"]').is_visible(), 'QA-5: Restoring deep L6 must unfold collapsed L3 ancestor so L6 is immediately visible'
    print('v3.11.0 QA Regression PASS: 6-level needs_fix chain, running->done->running wake, waiting heartbeat no false-wake & L6 restore unfolds collapsed L3')
    # Drive the shipped UI and main.js, with a synthetic inbox (no real host writes).
    b.evaluate("""() => {
      window.writes=[]; window.syncCalls=0;
      window.runTool=(tool,args)=>new Promise(resolve=>{
        const callId=String(++counter); callbacks.set(callId,resolve);
        navListeners.forEach(fn=>fn({type:'tool-call',tool,args,callId}));
      });
      window.bridge=(name,args)=>{
        if(name==='flow_complete_session') { syncCalls++; return runTool(name,args) }
        return {structuredContent:{changed:false}};
      };
      window.seed=async (mode,device='')=>{
        window.outcome=mode;window.device=device;
        window.rootId=device+'test-'+mode;window.jobId=device+'job';
        window.rows=[{id:'test-'+mode,title:'测试主控'},
          {id:'job',title:'复核完成',parentSessionId:'test-'+mode,lastActivityAt:new Date().toISOString()}];
        window.reloadTree=async()=>{
          const res=await runTool('flow_snapshot',{sessionId:rootId,forceRefresh:true});
          __SIDECAR_STUDIO_TEST__.injectFlowSnapshot(res.structuredContent,{wrappedDrawerOpen:false,selectedNodeId:null});
        };
        await reloadTree();
      };
      cindy.host={async call(_,name,a){
        if(name==='list_sessions') return {structuredContent:device?{groups:[{deviceId:'mac',local:false,sessions:rows}]}:{sessions:rows}};
        if(name==='get_task_digest') return {structuredContent:{ok:true,phase:'finished',session_id:a.session_id}};
        if(name==='get_chat_history'){
          const sid=a.session_ids[0];
          if(sid===jobId && a.order==='asc'){
            const origin=outcome==='fork'?{}:{kind:'session',senderSessionId:rootId};
            return {structuredContent:{messages:[{role:'user',content:'测试',agentMeta:{origin}}]}};
          }
          if(sid===rootId && a.order==='desc' && outcome==='blocked'){
            return {structuredContent:{messages:[{id:'r',role:'user',createdAt:new Date().toISOString(),content:'待解决',
              agentMeta:{origin:{kind:'session',senderSessionId:jobId},dispatchReceipt:{status:'blocked'}}}]}};
          }
          if(sid===jobId && a.roles.includes('tool_use') && outcome==='paged') return {structuredContent:a.cursor?
            {messages:[{id:'older',role:'tool_use',createdAt:new Date().toISOString(),content:{name:'send_to_session',input:{target_session_id:'hidden'}}}]}:
            {messages:[],hasMore:true,nextCursor:'second'}};
          return {structuredContent:{messages:[]}};
        }
        if(name==='complete_sessions'){
          writes.push(a);
          if(outcome==='archived') { await new Promise(r=>window.resumeWrite=r); rows.pop() }
          if(outcome==='offline') throw Error('offline');
          const ok=['handled','archived'].includes(outcome);
          return {isError:!ok,content:[{type:'text',text:JSON.stringify(ok?
            {ok,count:1,changed:[{session_id:jobId,mode:outcome}]}:{ok,errorCode:outcome})}]};
        }
        throw Error(name);
      }};
    }""")
    job = b.locator('[data-node-id="job"]')
    b.evaluate("seed('archived')")
    job.hover()
    job.locator('.wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    b.wait_for_function('!!window.resumeWrite')
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.evaluate('syncCalls===1 && writes.length===1')
    b.evaluate('resumeWrite()')
    b.wait_for_function("document.querySelector('#toast').innerText.includes('左侧栏工单已归档')")
    assert b.evaluate("writes[0]")=={'session_ids':['job']}
    b.evaluate('reloadTree()')
    b.locator(wrapped).click()
    assert b.locator('[data-wrapped-id="job"] .wf-archived-chip').is_visible()
    b.locator('[data-restore-node-id="job"]').click()
    for _ in range(2):
        b.evaluate('reloadTree()')
        assert job.locator('.wf-archived-chip').is_visible()
    job.hover()
    job.locator('.wf-role-name').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    assert b.evaluate('writes.length===1')
    b.evaluate("seed('handled','mac::')")
    job.locator('.wf-card-head').click()
    b.locator('.wf-drawer-dismiss-btn').click()
    b.wait_for_function("document.querySelector('#toast').innerText.includes('移出左侧待处理，未归档')")
    assert b.evaluate('writes[1]')=={'session_ids':['mac::job']}
    b.locator(wrapped).click()
    assert not b.locator('[data-wrapped-id="job"] .wf-archived-chip').count()
    b.locator('[data-restore-node-id="job"]').click()
    for code, hint in [('PRECONDITION_FAILED','保留卡片'),('PERMISSION_DENIED','权限'),
                       ('UNSUPPORTED_CAPABILITY','不支持'),('REMOTE_RESULT_UNKNOWN','远程结果未确认'),
                       ('offline','未能确认')]:
        b.evaluate('(mode)=>seed(mode)',code)
        job.hover()
        job.locator('.wf-role-name').click()
        b.locator('.wf-drawer-dismiss-btn').click()
        b.wait_for_function("hint=>document.querySelector('#toast').innerText.includes(hint)",arg=hint)
        assert job.is_visible()==(code=='PRECONDITION_FAILED')
    before = b.evaluate('syncCalls')
    for phase in ['running','queued','waiting','error','needs_fix','worker','descendant','current','missing']:
        b.evaluate("""p=>{
          const n={id:'unsafe',kind:'ticket',role:'安全检查',phase:'done',sessionId:'unsafe'};
          if(p==='worker') n.kind='worker';
          else if(p==='current') n.isCurrentSession=true;
          else if(p==='missing') n.sessionId='';
          else if(p==='descendant') n.children=[{...n,id:'child',sessionId:'child',phase:'waiting'}];
          else n.phase=p;
          const id='root-'+p;
          __SIDECAR_STUDIO_TEST__.injectFlowSnapshot({sessionId:id,lead:{id,sessionId:id,kind:'lead',phase:'running'},workers:[n],wrappedWorkers:[]});
        }""",phase)
        unsafe = b.locator('[data-node-id="unsafe"]')
        assert not b.locator('.wf-lead-card .wf-card-dismiss').count()
        unsafe.hover()
        unsafe.locator('.wf-role-name').click()
        b.locator('.wf-drawer-dismiss-btn').click()
        assert not unsafe.count()
    assert b.evaluate('syncCalls')==before==7
    print('3.12 inbox PASS: local archive, scoped handled, double click, drawer, prune/restore, failures and unsafe branches')
    for case in ['fork','blocked','paged']:
        b.evaluate('(mode)=>seed(mode)',case)
        job.hover()
        job.locator('.wf-role-name').click()
        b.locator('.wf-drawer-dismiss-btn').click()
        b.wait_for_function("!document.querySelector('[data-node-id=job]') || document.querySelector('#toast').textContent.includes('任务状态有变化')")
        assert b.evaluate('writes.length')==7
    # Three compacted launches from two hours ago alongside a real running ticket.
    b.evaluate("""async ()=>{
      const old=Date.now()-7200000;
      const history=[], sessions=[{id:'history-root'}];
      for(const id of ['archived','finished','missing','live']){
        const title='测试工单-'+id;
        const createdAt=new Date(id==='live'?Date.now()-3000:old).toISOString();
        if(id!=='missing') sessions.push({id,title,createdAt,model:'gpt-5.4',status:id==='archived'?'archived':'active'});
        history.push({id:'u'+id,role:'tool_use',toolUseId:'tool-'+id,createdAt,
          content:{name:'send_to_session',input:{title,message:'核对'}}},
          {id:'r'+id,role:'tool_result',toolUseId:'tool-'+id,createdAt,
          content:id==='live'?{target_session_id:id}:{type:'tool_result_compacted',version:1,diagnostics:{ok:true}}});
      }
      cindy.host.call=async(_,tool,a)=>{
        if(tool==='list_sessions') return {structuredContent:{sessions}};
        if(tool==='get_chat_history' && a.order==='asc' && a.session_ids[0]==='finished')
          return {structuredContent:{messages:[{role:'user',agentMeta:{origin:{kind:'session',senderSessionId:'history-root'}}}]}};
        if(tool==='get_chat_history') return {structuredContent:{messages:a.session_ids[0]==='history-root'&&a.order==='desc'?[...history].reverse():[]}};
        if(tool==='get_task_digest') return {structuredContent:{phase:a.session_id==='live'?'running':'finished',session_id:a.session_id}};
        throw Error(tool);
      };
      window.rootId='history-root';
      await reloadTree();
    }""")
    assert b.locator('.wf-card .wf-elapsed-live').count()==1
    assert b.locator('[data-node-id="live"] .wf-elapsed-live').is_visible()
    assert b.locator('[data-node-id="finished"] .wf-model-chip').is_visible()
    assert not b.locator('[data-node-id^="tool-"]').count()
    b.locator(wrapped).click()
    assert b.locator('[data-wrapped-id="archived"] .wf-archived-chip').is_visible()
    print('3.12 compacted history PASS: only live job counts time, finished model visible, archived in drawer')
    assert not errors, errors
    print('Chromium',browser.version,'PASS: six states, four jump routes, isError + throw, retry, stale response, narrow dark view, Markdown')
    browser.close()
    pw.stop()
