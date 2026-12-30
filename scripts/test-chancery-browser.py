"""Separate resident and mainView pages. All host tools and task data are synthetic."""
from pathlib import Path
from runpy import run_path
from playwright.sync_api import sync_playwright
from urllib.parse import urlparse
from sys import argv

fixtures = run_path(str(Path(__file__).with_name('test-overview-browser.py')))
ui = fixtures['ui']
origin = 'https://chancery.test'

def run(browser, theme):
    ctx = browser.new_context(viewport={'width':1280,'height':800},color_scheme=theme)
    errors = []
    locale = 'zh-CN'
    def route(req):
        path = urlparse(req.request.url).path
        if path == '/resident':
            return req.fulfill(body='<html></html>',content_type='text/html')
        if path == '/wake':
            return req.fulfill(json={'state':'running'})
        if path == '/app-context':
            return req.fulfill(json={'context':{'uiLocale':locale}})
        if path in ['/ui/chancery.html','/ui/chancery.css','/ui/chancery.js','/assets/nav.svg']:
            return req.fulfill(path=ui.parent/path[1:])
        errors.append(path)
        req.abort()
    ctx.route('**/*',route)
    resident = ctx.new_page()
    resident.on('pageerror',lambda e:errors.append(str(e)))
    resident.goto(origin+'/resident')
    resident.evaluate(fixtures['host'])
    resident.evaluate("""()=>{
      Object.assign(meta.find(t=>t.id==='qa'),{title:'Worker · developer · jianying',phase:'error'});
      cindy.observe={openSession:async a=>{window.nav=a.sessionId;return {opened:true}}};
      cindy.companions.interaction=async()=>bridge('flow_interaction_detail',{}).structuredContent;
      cindy.companions.answer=async a=>{window.answer=a;return {answered:true}};
    }""")
    resident.add_script_tag(content=(ui.parent/'main.js').read_text())
    p = ctx.new_page()
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.set_default_timeout(5500)
    p.goto(origin+'/ui/chancery.html')
    card = lambda sid:p.locator('[data-node-id=global-'+sid+']')
    toggle = lambda sid:p.locator('[data-toggle-node-id=global-'+sid+']').click()
    close = lambda:p.locator('[data-flow-action=close-drawer]').click()
    def check_scheme(scheme):
        p.wait_for_function('s=>document.documentElement.dataset.scheme===s',arg=scheme)
        iris='rgb(214, 195, 255)' if scheme=='dark' else 'rgb(96, 66, 162)'
        assert card('film').locator('.wf-kind-chip').evaluate('e=>getComputedStyle(e).color')==iris
        styles = p.evaluate('''()=>{
          const cs = el => getComputedStyle(el);
          const shell = document.querySelector('.flow-canvas-shell');
          const stage = document.querySelector('.flow-stage-container');
          const bar = document.querySelector('.topbar');
          const c = document.querySelector('.wf-card');
          return {
            bodyBg: cs(document.body).backgroundColor,
            htmlBg: cs(document.documentElement).backgroundColor,
            topbarBg: cs(bar).backgroundColor,
            topbarBorder: cs(bar).borderBottomColor,
            stageBg: cs(stage).backgroundColor,
            shellBg: cs(shell).backgroundColor,
            shellImg: cs(shell).backgroundImage,
            cardBg: cs(c).backgroundColor,
          };
        }''')
        assert styles['topbarBg']=='rgba(0, 0, 0, 0)', styles
        assert styles['topbarBorder']=='rgba(0, 0, 0, 0)', styles
        assert styles['stageBg']=='rgba(0, 0, 0, 0)', styles
        assert styles['shellBg']=='rgba(0, 0, 0, 0)', styles
        assert styles['shellImg']=='none', styles
        return [styles['bodyBg'], styles['cardBg']]
    try:
        card('main').wait_for()
        assert p.locator('.wf-card').count()==7
        assert p.locator('header button').count()==2
        assert not p.locator('#wf-scope,#studio-mode-switch,#flow-task-btn,#doc-popover').count()
        assert p.locator('h1').inner_text()=='中书省'
        assert p.locator('#waiting').inner_text()=='待拍板 1'
        assert card('film').locator('.wf-kind-chip').inner_text()=='伙伴'
        assert card('main').locator('.wf-kind-chip').inner_text()=='总控'
        initial=check_scheme(theme)
        assert initial[0]!='rgba(0, 0, 0, 0)', initial
        assert initial[1]!='rgba(0, 0, 0, 0)', initial
        # Official Cindy mainView wallpaper contract: host injects transparent html/body background.
        # Verify full transparency through html/body/topbar/stage/shell while cards remain solid readable.
        p.evaluate('''()=>{
          const wp=new CSSStyleSheet();
          wp.replaceSync('html, body { background-color: transparent !important; }');
          document.adoptedStyleSheets=[wp];
        }''')
        wp_styles = p.evaluate('''()=>{
          const cs = el => getComputedStyle(el);
          return {
            htmlBg: cs(document.documentElement).backgroundColor,
            bodyBg: cs(document.body).backgroundColor,
            topbarBg: cs(document.querySelector('.topbar')).backgroundColor,
            stageBg: cs(document.querySelector('.flow-stage-container')).backgroundColor,
            shellBg: cs(document.querySelector('.flow-canvas-shell')).backgroundColor,
            shellImg: cs(document.querySelector('.flow-canvas-shell')).backgroundImage,
            cardBg: cs(document.querySelector('.wf-card')).backgroundColor,
          };
        }''')
        assert wp_styles['htmlBg']=='rgba(0, 0, 0, 0)', wp_styles
        assert wp_styles['bodyBg']=='rgba(0, 0, 0, 0)', wp_styles
        assert wp_styles['topbarBg']=='rgba(0, 0, 0, 0)', wp_styles
        assert wp_styles['stageBg']=='rgba(0, 0, 0, 0)', wp_styles
        assert wp_styles['shellBg']=='rgba(0, 0, 0, 0)', wp_styles
        assert wp_styles['shellImg']=='none', wp_styles
        assert wp_styles['cardBg']==initial[1], wp_styles
        p.evaluate('document.adoptedStyleSheets=[]')
        assert check_scheme(theme)==initial
        other='dark' if theme=='light' else 'light'
        # Like Electron insertCSS, a constructed stylesheet does not mutate the DOM.
        p.evaluate('''scheme=>{const s=new CSSStyleSheet();s.replaceSync(':root {color-scheme:'+scheme+'}');
            document.adoptedStyleSheets=[s]}''',other)
        assert all(a!=b for a,b in zip(initial,check_scheme(other)))
        p.evaluate('document.adoptedStyleSheets=[]')
        assert check_scheme(theme)==initial
        p.emulate_media(color_scheme=other)
        check_scheme(other)
        p.emulate_media(color_scheme=theme)
        check_scheme(theme)
        assert p.locator('.wf-card').first.get_attribute('data-node-id')=='global-film'
        assert not card('quiet').count()
        lock=p.locator('#flow-lock-btn')
        lock.click()
        card('second').locator('.wf-role-name').drag_to(card('film').locator('.wf-role-name'))
        assert p.locator('.wf-card').first.get_attribute('data-node-id')=='global-second'
        lock.click()
        assert p.locator('[data-toggle-node-id][aria-expanded=true]').count()==5
        qa=card('qa').locator('.wf-role-name')
        assert qa.inner_text()=='开发 · jianying' and qa.get_attribute('title')=='Worker · developer · jianying'
        seal=p.locator('.wf-approve-seal')
        assert seal.evaluate('e=>getComputedStyle(e).backgroundColor') in ['rgb(201, 29, 56)','rgb(186, 32, 58)']
        if '--capture' in argv:
            p.locator('#toast').wait_for(state='hidden')
            p.screenshot(path=str(ui.parent.parent/'tests'/('chancery-'+theme+'.png')))
        qa.click()
        p.locator('.wf-drawer-dismiss-btn').click()
        assert not qa.count()
        p.reload()
        card('job').wait_for()
        assert not qa.count()
        p.locator('[data-flow-action=open-wrapped]').click()
        p.locator('[data-restore-node-id=global-qa]').click()
        qa.wait_for()
        card('job').dblclick()
        assert '已核对前两场的人名' in p.locator('.wf-feed-summary').inner_text()
        assert not p.locator('[data-flow-action*=open-doc]').count()
        p.locator('[data-flow-action=close-feed]').click()
        card('job').locator('.wf-merge-label').click()
        assert p.locator('[data-merge-queue] .wf-wrapped-row').count()==3
        p.locator('[data-flow-action=merge-cancel]').last.click()
        assert resident.evaluate('writes.length')==0
        p.locator('[data-flow-action=merge-confirm]').click()
        resident.wait_for_function('writes.length===1 && queue.length===1',timeout=4000)
        close()
        p.locator('.wf-approve-seal').click()
        p.locator('.wf-approval-opt').first.click()
        p.locator('[data-flow-action=interaction-submit-question]').click()
        resident.wait_for_function('window.answer?.interactionRef==="ref-q1"',timeout=4000)
        if p.locator('.flow-drawer').count(): close()
        card('job').locator('.wf-role-name').click()
        p.locator('.flow-drawer [data-flow-action=jump-session]').click()
        resident.wait_for_function('window.nav==="job"',timeout=4000)
        resident.evaluate("""()=>{meta.find(t=>t.id==='film').action='画面已更新';
          listeners.forEach(fn=>fn({type:'event',name:'did-task-state-changed',data:{sessionId:'film',state:{phase:'running'}}}))}""")
        p.wait_for_function("document.querySelector('[data-node-id=global-film]').innerText.includes('画面已更新')",timeout=4500)
        p.locator('#flow-refresh-btn').click()
        # v3.17.2: Complete linkage in Chancery for empty foreground AND foreground===target
        # across desktop/plugin/mobile sources with 10 archived children + archived-lead finished worker.
        resident.evaluate("""()=>{
          const origCall=cindy.host.call;
          window.refuseId='';
          cindy.host.call=async (s,name,a)=>{
            const id=a.session_id||a.session_ids?.[0];
            if(name==='list_tasks'){
              return {structuredContent:{ok:true,tasks:meta.filter(t=>t.kind && t.orcaRole!=='worker' && t.status!=='archived' &&
                (!a.origin_session_id || t.parentSessionId===a.origin_session_id))}};
            }
            if(name==='get_chat_history' && !a.roles?.includes('tool_use')){
              const t=meta.find(x=>x.id===id);
              if(Array.isArray(t?.history)){
                const rows=a.order==='asc'?t.history:t.history.slice().reverse();
                return {structuredContent:{ok:true,messages:rows.slice(0,a.limit||100)}};
              }
              if(t?.openingFrom) return {structuredContent:{ok:true,messages:[{id:'o-'+id,role:'user',
                agentMeta:{origin:{kind:t.orcaRole==='worker'?'orca':'session',senderSessionId:t.openingFrom}}}]}};
            }
            if(name==='get_task_digest'){
              const t=meta.find(x=>x.id===id);
              if(t) return {structuredContent:{ok:true,session_id:id,phase:t.phase==='completed'?'finished':(t.phase||'finished'),
                queued_count:0,pending_question:null,...t.digest}};
            }
            if(name==='list_session_queue'){
              const t=meta.find(x=>x.id===id);
              if(t && t.id!=='job') return {structuredContent:{ok:true,session_id:id,active:t.phase==='running',
                phase:t.phase||'completed',queued_count:0,queue:[],...t.queue}};
            }
            if(name==='complete_sessions'){
              if(window.refuseId && a.session_ids.includes(window.refuseId)){
                writes.push(['refused',window.refuseId]);
                return {isError:true,structuredContent:{ok:false,errorCode:'HOST_NOT_READY'}};
              }
              writes.push([name,...a.session_ids]);
              const changed=a.session_ids.map(sid=>{
                const row=meta.find(x=>x.id===sid);
                if(row){row.status='archived';row.section='archived';}
                return {session_id:sid,mode:'archived'};
              });
              return {structuredContent:{ok:true,count:changed.length,changed}};
            }
            return origCall(s,name,a);
          };
          const base={kind:'task',status:'active',phase:'completed',section:'inbox',userSendAt:100,
            unread:true,attention:true,queuedCount:0,lastActivityAt:new Date().toISOString()};
          meta.push({...base,id:'bridge',title:'工具桥接',source:'desktop'});
          for(let i=0;i<10;i++) meta.push({...base,id:'bHist'+i,title:'历史'+i,status:'archived',section:'archived',parentSessionId:'bridge',userSendAt:null});
          meta.push({...base,id:'bLead',title:'旧团队',status:'archived',section:'archived',orcaRole:'lead',userSendAt:null,openingFrom:'bridge'});
          meta.push({id:'bWorker',title:'Worker · dev · old',status:'active',source:'desktop',orcaRole:'worker',queuedCount:0,
            lastActivityAt:base.lastActivityAt,openingFrom:'bLead',digest:{phase:'finished'}});
          meta.push({...base,id:'rhPlugin',title:'定制插件会话：DemoApp',source:'plugin',isCurrent:true});
          meta.push({...base,id:'mobTask',title:'手机端待办',source:'mobile'});
          meta.push({...base,id:'busyInbox',title:'有在跑子单',source:'desktop'},
            {...base,id:'busyChild',title:'运行中子单',phase:'running',section:'working',userSendAt:null,parentSessionId:'busyInbox'});
          meta.push({...base,id:'waitInbox',title:'有待拍板子单',source:'desktop'},
            {...base,id:'waitChild',title:'等待确认子单',phase:'waiting',section:'needs_attention',userSendAt:null,parentSessionId:'waitInbox'});
          meta.push({...base,id:'pinnedInbox',title:'置顶待处理',source:'desktop',pinned:true});
          meta.push({...base,id:'refusedInbox',title:'宿主拒写',source:'desktop'});
        }""")
        p.locator('#flow-refresh-btn').click()
        # 1) Empty foreground: bridge (desktop, 10 archived children + archived-lead finished worker) completes cleanly
        # even while unrelated background sessions emit tool/message/state events, companion heartbeats, and ui-consumers churn.
        resident.evaluate("""()=>{
          const prevCall=cindy.host.call;
          cindy.host.call=async(s,name,a)=>{
            if(name==='get_task_digest' && a?.session_id==='bridge'){
              listeners.forEach(fn=>fn({type:'event',name:'did-tool-execution',data:{sessionId:'busyChild',eventType:'tool_use',payload:{toolName:'search'}}}));
              listeners.forEach(fn=>fn({type:'event',name:'did-message-created',data:{sessionId:'busyChild',role:'assistant',content:'streaming'}}));
              listeners.forEach(fn=>fn({type:'event',name:'did-task-state-changed',data:{sessionId:'busyChild',state:{phase:'running'}}}));
              listeners.forEach(fn=>fn({type:'companions-changed',reason:'heartbeat',seq:99}));
              listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'busyChild'}]}));
            }
            return prevCall(s,name,a);
          };
        }""")
        card('bridge').locator('.wf-role-name').click()
        assert '收起主对话及子工单' in p.locator('.wf-drawer-dismiss-btn').inner_text()
        p.locator('.wf-drawer-dismiss-btn').click()
        card('bridge').wait_for(state='detached')
        assert not p.locator('[data-flow-action=open-wrapped]').count()
        # 2) foreground === target + isCurrent + source='plugin' & source='mobile': both complete cleanly with zero 已收尾.
        for sid in ['rhPlugin','mobTask']:
            resident.evaluate("""id=>{
              listeners.forEach(fn=>fn({type:'event',name:'did-session-switched',data:{sessionId:id}}));
              listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:id}]}));
            }""",sid)
            p.locator('#flow-refresh-btn').click()
            card(sid).locator('.wf-role-name').click()
            assert '收起主对话及子工单' in p.locator('.wf-drawer-dismiss-btn').inner_text()
            p.locator('.wf-drawer-dismiss-btn').click()
            card(sid).wait_for(state='detached')
            assert not p.locator('[data-flow-action=open-wrapped]').count(),sid
        assert resident.evaluate("writes.slice(1)")==[
            ['complete_sessions','bridge'],['complete_sessions','rhPlugin'],['complete_sessions','mobTask']]
        # 3) Negative inbox guards: zero erroneous writes, card STAYS on canvas, NEVER hidden into 已收尾, clear toast.
        for sid,expected_msg in [
            ('busyInbox','仍有子任务在运行'),
            ('waitInbox','仍有待拍板事项'),
            ('pinnedInbox','已置顶任务暂不能归档'),
        ]:
            card(sid).locator('.wf-role-name').click()
            p.locator('.wf-drawer-dismiss-btn').click()
            p.locator('#toast').get_by_text(expected_msg).wait_for()
            assert card(sid).count()==1,sid
            assert not p.locator('[data-flow-action=open-wrapped]').count(),sid
            close()
        assert resident.evaluate("writes.length")==4
        resident.evaluate("window.refuseId='refusedInbox'")
        card('refusedInbox').locator('.wf-role-name').click()
        p.locator('.wf-drawer-dismiss-btn').click()
        p.locator('#toast').get_by_text('宿主未确认归档').wait_for()
        assert card('refusedInbox').count()==1
        assert not p.locator('[data-flow-action=open-wrapped]').count()
        close()
        # v3.18.1: Live Orca lead (source='plugin') + finished worker (Scenario A),
        # 3-level cascade with worker completion report (Scenario B),
        # and live Orca lead safety guards (Scenario C).
        resident.evaluate("""()=>{
          window.refuseId='';
          const ts=new Date().toISOString();
          const base={kind:'task',status:'active',phase:'completed',section:'inbox',userSendAt:100,
            unread:true,attention:true,queuedCount:0,lastActivityAt:ts};
          // Scenario A: plugin Orca lead with later forwarded msg + worker report + finished active Orca worker
          meta.push({...base,id:'orcaLeadA',title:'多站巡检核验',source:'plugin',orcaRole:'lead',userSendAt:null,
            digest:{phase:'completed',orcaRole:'lead',active:false,queued_count:0,pending_question:null},
            history:[
              {id:'a0',clientId:'plugin-task:demo-1',role:'user',content:'开始多站核验'},
              {id:'a1',role:'user',content:'补充检查',agentMeta:{origin:{kind:'session',senderSessionId:'main'}}},
              {id:'a2',role:'user',content:{orcaSource:'worker',content:'已完成核验'},
                agentMeta:{origin:{kind:'orca',senderSessionId:'orcaWorkerA',reportOutcome:'done',reportSummary:'全部通过'}}},
            ]});
          meta.push({id:'orcaWorkerA',title:'Worker · checker · site',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'orcaLeadA',queuedCount:0,lastActivityAt:ts,openingFrom:'orcaLeadA',
            queue:{active:false,phase:'completed',queued_count:0,queue:[]},
            digest:{phase:'completed',active:false,queued_count:0,pending_question:null}});
          // Scenario B: mainB -> ticketLeadB (orcaRole='lead', with worker report) -> workerB3
          meta.push({...base,id:'mainB',title:'三级协同主任务',source:'desktop'});
          meta.push({...base,id:'ticketLeadB',title:'二级协同统筹单',source:'desktop',orcaRole:'lead',
            parentSessionId:'mainB',section:null,userSendAt:null,unread:false,attention:false,
            digest:{phase:'finished',orcaRole:'lead',active:false,queued_count:0,pending_question:null},
            history:[
              {id:'b0',role:'user',agentMeta:{origin:{kind:'session',senderSessionId:'mainB'}}},
              {id:'b1',role:'user',content:{orcaSource:'worker',content:'二级队员已交付'},
                agentMeta:{origin:{kind:'orca',senderSessionId:'workerB3',leadSessionId:'ticketLeadB',reportOutcome:'done'}}},
            ]});
          meta.push({id:'workerB3',title:'Worker · builder · sub',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'ticketLeadB',queuedCount:0,lastActivityAt:ts,openingFrom:'ticketLeadB',
            queue:{active:false,phase:'completed',queued_count:0,queue:[]},
            digest:{phase:'finished',active:false,queued_count:0,pending_question:null}});
          // Scenario C: live Orca lead safety guards (running / queued / waiting / pinned / grandchild)
          meta.push({...base,id:'guardLeadRun',title:'活队长-队员在跑',source:'plugin',orcaRole:'lead',userSendAt:null,
            history:[{id:'gr0',clientId:'plugin-task:gr',role:'user',content:'run'}]});
          meta.push({id:'guardWRun',title:'Worker · dev · run',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'guardLeadRun',queuedCount:0,lastActivityAt:ts,openingFrom:'guardLeadRun',
            queue:{active:true,phase:'running',queued_count:0,queue:[]},
            digest:{phase:'running',active:true,queued_count:0,pending_question:null}});
          meta.push({...base,id:'guardLeadWait',title:'活队长-队员待拍板',source:'plugin',orcaRole:'lead',userSendAt:null,
            history:[{id:'gw0',clientId:'plugin-task:gw',role:'user',content:'wait'}]});
          meta.push({id:'guardWWait',title:'Worker · dev · wait',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'guardLeadWait',queuedCount:0,lastActivityAt:ts,openingFrom:'guardLeadWait',
            queue:{active:false,phase:'waiting',queued_count:0,queue:[]},
            digest:{phase:'waiting-answer',active:false,queued_count:0,pending_question:'需要拍板？'}});
          meta.push({...base,id:'guardLeadPin',title:'活队长-队员置顶',source:'plugin',orcaRole:'lead',userSendAt:null,
            history:[{id:'gp0',clientId:'plugin-task:gp',role:'user',content:'pin'}]});
          meta.push({id:'guardWPin',title:'Worker · dev · pin',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'guardLeadPin',pinned:true,queuedCount:0,lastActivityAt:ts,openingFrom:'guardLeadPin',
            queue:{active:false,phase:'completed',queued_count:0,queue:[]},
            digest:{phase:'finished',active:false,pinned:true,queued_count:0,pending_question:null}});
          meta.push({...base,id:'guardLeadGrand',title:'活队长-孙工单在跑',source:'plugin',orcaRole:'lead',userSendAt:null,
            history:[{id:'gg0',clientId:'plugin-task:gg',role:'user',content:'grand'}]});
          meta.push({id:'guardWGrand',title:'Worker · dev · grand',status:'active',source:'desktop',orcaRole:'worker',
            parentSessionId:'guardLeadGrand',queuedCount:0,lastActivityAt:ts,openingFrom:'guardLeadGrand',
            queue:{active:false,phase:'completed',queued_count:0,queue:[]},
            digest:{phase:'finished',active:false,queued_count:0,pending_question:null}});
          meta.push({...base,id:'guardGrandChild',title:'孙工单运行中',source:'desktop',phase:'running',
            section:'working',parentSessionId:'guardWGrand',userSendAt:null});
        }""")
        p.locator('#flow-refresh-btn').click()
        card('orcaLeadA').wait_for()
        card('orcaWorkerA').wait_for()
        before_writes = resident.evaluate("writes.length")
        # Scenario A click dismiss
        card('orcaLeadA').locator('.wf-role-name').click()
        assert '收起主对话及子工单' in p.locator('.wf-drawer-dismiss-btn').inner_text()
        p.locator('.wf-drawer-dismiss-btn').click()
        card('orcaLeadA').wait_for(state='detached')
        card('orcaWorkerA').wait_for(state='detached')
        assert resident.evaluate(f"writes.slice({before_writes})") == [['complete_sessions', 'orcaLeadA']]
        # Scenario B click dismiss
        card('mainB').locator('.wf-role-name').click()
        assert '收起主对话及子工单' in p.locator('.wf-drawer-dismiss-btn').inner_text()
        p.locator('.wf-drawer-dismiss-btn').click()
        card('mainB').wait_for(state='detached')
        card('ticketLeadB').wait_for(state='detached')
        card('workerB3').wait_for(state='detached')
        assert resident.evaluate(f"writes.slice({before_writes})") == [
            ['complete_sessions', 'orcaLeadA'],
            ['complete_sessions', 'ticketLeadB', 'mainB'],
        ]
        # Scenario C negative guards: zero writes, card stays, clear Chinese toast
        guard_writes = resident.evaluate("writes.length")
        for sid, expected_msg in [
            ('guardLeadRun', '仍有子任务在运行'),
            ('guardLeadWait', '仍有待拍板事项'),
            ('guardLeadPin', '已置顶任务暂不能归档'),
            ('guardLeadGrand', '仍有子任务在运行'),
        ]:
            card(sid).locator('.wf-role-name').click()
            p.locator('.wf-drawer-dismiss-btn').click()
            p.locator('#toast').get_by_text(expected_msg).wait_for()
            assert card(sid).count() == 1, sid
            assert not p.locator('[data-flow-action=open-wrapped]').count(), sid
            close()
        assert resident.evaluate("writes.length") == guard_writes
        resident.evaluate('''()=>{
          meta.splice(0,meta.length,
            {id:'only',kind:'companion',title:'甲',phase:'waiting_interaction',waiting:true,companion:{id:'comp-1',name:'甲',role:'canonical'}},
            {id:'old',kind:'task',title:'旧',phase:'completed',companion:{id:'comp-1',name:'甲',role:'clone'}});
          listeners.forEach(fn=>fn({type:'companions-changed'}));
        }''')
        p.locator('#flow-refresh-btn').click()
        group=card('only')
        group.wait_for()
        assert p.locator('#waiting').inner_text()=='待拍板 1'
        assert p.locator('.wf-approve-seal').count()==1
        assert group.locator('.wf-approve-seal').count()==1
        assert not p.locator('[data-node-id=companion-group-comp-1]').count()
        group.locator('.wf-approve-seal').click()
        p.locator('.wf-approval-opt').first.wait_for()
        close()
        resident.evaluate("meta.push({id:'manual',kind:'task',title:'独立等待',phase:'waiting'})")
        p.locator('#flow-refresh-btn').click()
        card('manual').locator('.wf-approve-seal').wait_for()
        assert p.locator('#waiting').inner_text()=='待拍板 2'
        locale='en'
        resident.evaluate("listeners.forEach(fn=>fn({type:'host-context-changed'}))")
        p.get_by_role('heading',name='Chancery').wait_for()
        assert p.locator('#waiting').inner_text().startswith('Pending')
        assert not errors,errors
        print('Chancery Chromium PASS',theme)
    except Exception:
        print(errors,p.locator('body').inner_text()[:420])
        raise
    finally:
        ctx.close()

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for theme in ['light','dark']:run(browser,theme)
    browser.close()
