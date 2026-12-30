"""Use only the synthetic host, with the actual bundled resident and both views."""
from pathlib import Path
from runpy import run_path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

fx=run_path(str(Path(__file__).with_name('test-overview-browser.py')))
ui=fx['ui']
origin='https://activity.test'
def route(r):
    path=urlparse(r.request.url).path
    if path=='/host':return r.fulfill(body='<html></html>',content_type='text/html')
    if path=='/wake':return r.fulfill(json={'state':'running'})
    if path=='/app-context':return r.fulfill(json={'context':{'uiLocale':'zh-CN'}})
    if path in ['/ui/chancery.html','/ui/chancery.css','/ui/chancery.js','/assets/nav.svg']:
        return r.fulfill(path=ui.parent/path[1:])
    return fx['shared']['route'](r)

def run(browser,sidebar):
    ctx=browser.new_context(viewport={'width':1260,'height':900},color_scheme='dark' if sidebar else 'light')
    ctx.set_default_timeout(6000)
    errors=[]
    ctx.on('page',lambda page:page.on('pageerror',lambda e:errors.append(str(e))))
    ctx.route('**/*',route)
    page=ctx.new_page()
    if sidebar:
        page.set_content('<iframe style="width:100%;height:850px" src="https://studio.test/studio.html"></iframe>')
        view=host=page.frames[1]
        view.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
    else:
        host=page
        host.goto(origin+'/host')
    host.evaluate(fx['host'])
    host.evaluate("""()=>{
      const get=id=>meta.find(x=>x.id===id);
      Object.assign(get('main'),{phase:'completed',action:'上次运行已正常结束',preview:'**已派出字幕校对**。等待验收。'});
      Object.assign(get('job'),{action:'正在生成回复'});
      Object.assign(get('second'),{action:'运行已正常结束',preview:'收到，**片头已交付**。'});
      const call=cindy.host.call;
      cindy.host.call=async(s,name,a)=>{
        const r=await call(s,name,a);
        if(name==='list_session_queue') r.structuredContent.current_action_summary='Generating response…';
        return r;
      };
      window.emit=(name,d)=>listeners.forEach(fn=>fn({type:'event',name,data:{sessionId:'job',...d}}));
    }""")
    host.add_script_tag(content=(ui.parent/'main.js').read_text())
    if sidebar:
        host.evaluate("listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'main'}]}))")
        view.locator('#flow-refresh-btn').click()
        view.locator('.wf-merge-label').first.wait_for()
        view.locator('#wf-scope button').last.click()
    else:
        view=ctx.new_page()
        view.goto(origin+'/ui/chancery.html')
    parent=view.locator('[data-node-id=global-main]')
    parent.wait_for()
    assert '已派出字幕校对' in parent.inner_text(),parent.inner_text()
    assert '片头已交付' in view.locator('[data-node-id=global-second]').inner_text()
    view.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
    view.evaluate("""()=>{
      window.spins=0;
      new MutationObserver(ms=>{if(ms.some(m=>m.oldValue?.includes('is-spinning')||m.target.classList.contains('is-spinning'))) spins++})
        .observe(document.querySelector('#flow-refresh-btn'),{attributeFilter:['class'],attributeOldValue:true});
    }""")
    def check(text):
        parent.locator('.wf-branch-detail').filter(has_text=text).wait_for()
        assert not any(x in view.locator('.wf-forest').inner_text() for x in ['正在生成回复','运行已正常结束','Generating response','526831','dangerValue'])
    check('城市记忆.srt')
    host.evaluate("emit('did-tool-execution',{eventType:'tool_use',payload:{toolName:'read_file',input:{path:'/test/studioMain.js'}}})")
    check('正在读取 studioMain.js')
    if sidebar:view.locator('[data-toggle-node-id=global-main]').click()
    job=view.locator('[data-node-id=global-job] .wf-card-summary')
    job.filter(has_text='正在读取 studioMain.js').wait_for()
    host.evaluate(r"""()=>{
      emit('did-tool-execution',{eventType:'tool_result',payload:{}});
      emit('did-message-created',{role:'assistant',content:'验证码：\n526831\ntoken:\ndangerValue\n字幕校验通过。'});
    }""")
    check('字幕校验通过')
    job.filter(has_text='字幕校验通过').wait_for()
    assert view.evaluate('spins')==0
    assert host.evaluate('writes.length')==0
    assert not errors,errors
    print('Live cards PASS', 'sidebar' if sidebar else 'Chancery')
    ctx.close()

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for sidebar in (False,True):run(browser,sidebar)
    browser.close()
