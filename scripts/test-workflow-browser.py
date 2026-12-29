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
  getHostContext(){ return {locale:'zh-CN',theme:'light',cindy:{context:{sessionId:'main',workingDir:'/workspace'}}} }
  async connect(){}
  async openLink({url}) {
    links.push(url);
    if(window.rejectLink==='throw') throw Error('rejected');
    return {isError:!!window.rejectLink};
  }
  async callServerTool({name,arguments:a}){
    calls.push(name);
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
    elif url in ('sdk.js', 'md-engine.mjs', 'pdf-engine.mjs'):
        r.fulfill(body=sdk if url == 'sdk.js' else (ui / url).read_text(), content_type='text/javascript; charset=utf-8')
    else:
        r.abort()

with sync_playwright() as pw:
    browser = pw.chromium.launch()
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
            {id:'manual',title:'手动选择',orcaRole:'lead'},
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
            if(a.session_ids[0]==='manual' && !window.oldReturn) await new Promise(r=>window.oldReturn=r);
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
    assert not errors, errors
    print('Chromium',browser.version,'PASS: six states, four jump routes, isError + throw, retry, stale response, narrow dark view, Markdown')
    browser.close()
