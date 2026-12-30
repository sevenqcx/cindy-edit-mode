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
        return p.locator('.wf-global').evaluate('e=>[getComputedStyle(e).backgroundImage,getComputedStyle(e).backgroundColor,getComputedStyle(e.querySelector(".wf-card")).backgroundColor]')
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
        # Without a host-confirmed foreground session only local dismissal is safe.
        for sid in ['unknown','single']:
            if sid=='single':
                resident.evaluate("""listeners.forEach(fn=>fn({type:'event',name:'did-session-switched',
                    data:{sessionId:'main'}}))""")
            resident.evaluate("""id=>meta.push({id,title:'校验',phase:'running',kind:'task',status:'active',userSendAt:100,
              source:'desktop',lastActivityAt:new Date().toISOString()})""",sid)
            p.locator('#flow-refresh-btn').click()
            card(sid).locator('.wf-role-name').click()
            resident.evaluate("id=>meta.find(t=>t.id===id).phase='completed'",sid)
            p.locator('#flow-refresh-btn').click()
            p.locator('[data-node-id=global-'+sid+'].state-done').wait_for()
            p.locator('.wf-drawer-dismiss-btn').click()
            card(sid).wait_for(state='hidden')
            if sid=='unknown':assert resident.evaluate('writes.length')==1
        assert resident.evaluate("writes.slice(1)")==[['complete_sessions','single']]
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
