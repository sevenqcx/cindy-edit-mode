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
      Object.assign(get('main'),{section:'inbox',phase:'completed',action:'上次运行已正常结束',preview:'**已派出字幕校对**。等待验收。'});
      Object.assign(get('job'),{action:'正在处理新消息'});
      Object.assign(get('third'),{action:'已交付 · 待处理',preview:'正在统筹下级任务'});
      Object.assign(get('second'),{action:'运行已正常结束',preview:'收到，**片头已交付**。'});
      const call=cindy.host.call;
      cindy.host.call=async(s,name,a)=>{
        const r=await call(s,name,a);
        if(name==='list_session_queue') r.structuredContent.current_action_summary='Generating response…';
        return r;
      };
      window.emit=(name,d)=>listeners.forEach(fn=>fn({type:'event',name,data:{sessionId:d.sessionId||'qa',...d}}));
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
    assert view.locator('.wf-global .wf-card').count()==7
    assert view.evaluate('''()=>{
      const v=document.querySelector('.wf-viewport').getBoundingClientRect();
      const f=document.querySelector('.wf-forest').getBoundingClientRect();
      return Math.abs(v.left+v.right-f.left-f.right)<3 && Math.abs(v.top+v.bottom-f.top-f.bottom)<3 &&
        f.width<=v.width && f.height<=v.height;
    }''')
    for sid in ['main','second','third']:
        pill=view.locator('[data-node-id=global-'+sid+'] .wf-state-pill.is-coordinating.state-running')
        assert pill.inner_text().strip()=='统筹中'
        assert pill.evaluate('e=>{const [r,g,b]=getComputedStyle(e).color.match(/[0-9]+/g).map(Number);return b>r && b>g}')
    assert '已派出字幕校对' in parent.inner_text(),parent.inner_text()
    assert '片头已交付' in view.locator('[data-node-id=global-second]').inner_text()
    view.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
    # 3-level tree (main -> job -> qa): L1 & L2 use the exact unified single-line sidebar capsule (子层 N · M 推进中), zero .wf-branch-detail!
    job_card=view.locator('[data-node-id=global-job]')
    qa_card=view.locator('[data-node-id=global-qa]')
    assert '子层 2 · 2 推进中' in parent.locator('.wf-subtree-toggle').inner_text()
    assert '子层 1 · 1 推进中' in job_card.locator('.wf-subtree-toggle').inner_text()
    assert view.locator('.wf-branch-detail').count()==0
    assert parent.locator('.wf-subtree-toggle').evaluate('e=>e.offsetHeight<36')
    assert job_card.locator('.wf-subtree-toggle').evaluate('e=>e.offsetHeight<36')
    assert qa_card.locator('.wf-subtree-toggle').count()==0
    toggle=parent.locator('.wf-subtree-toggle')
    assert toggle.get_attribute('aria-expanded')=='true'
    toggle.click()
    view.locator('#flow-refresh-btn').click()
    view.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
    assert toggle.get_attribute('aria-expanded')=='false'
    toggle.click()
    view.evaluate("""()=>{
      window.spins=0;
      new MutationObserver(ms=>{if(ms.some(m=>m.oldValue?.includes('is-spinning')||m.target.classList.contains('is-spinning'))) spins++})
        .observe(document.querySelector('#flow-refresh-btn'),{attributeFilter:['class'],attributeOldValue:true});
    }""")
    # Bottom-most L3 leaf (qa) streams live tool & redacted reply updates; neither L2 (job) nor L1 (main) duplicates them!
    qa_summary=qa_card.locator('.wf-card-summary')
    host.evaluate("emit('did-tool-execution',{sessionId:'qa',eventType:'tool_use',payload:{toolName:'read_file',input:{path:'/test/studioMain.js'}}})")
    qa_summary.filter(has_text='正在读取 studioMain.js').wait_for()
    assert '正在读取 studioMain.js' not in job_card.inner_text()
    assert '正在读取 studioMain.js' not in parent.inner_text()
    host.evaluate(r"""()=>{
      emit('did-tool-execution',{sessionId:'qa',eventType:'tool_result',payload:{}});
      emit('did-message-created',{sessionId:'qa',role:'assistant',content:'验证码：\n526831\ntoken:\ndangerValue\n字幕校验通过。'});
    }""")
    qa_summary.filter(has_text='字幕校验通过').wait_for()
    assert '字幕校验通过' not in job_card.inner_text()
    assert '字幕校验通过' not in parent.inner_text()
    assert not any(x in view.locator('.wf-forest').inner_text() for x in ['正在生成回复','正在处理新消息','已交付 · 待处理','正在统筹下级任务','运行已正常结束','Generating response','526831','dangerValue'])
    for field,conclusion in [
        ('临时密码：请看下一行\nDemoFake123!', '已导出'),
        ('短信验证码：第一组\n123456，请勿转发', '已经发送'),
        ('验证码：\n123\n456', '完成核验'),
        ('token: see below\nDemoFake123!', '打包完成'),
    ]:
        host.evaluate("content=>emit('did-message-created',{sessionId:'qa',role:'assistant',content})",field+'\n'+conclusion)
        qa_summary.filter(has_text=conclusion).wait_for()
        assert conclusion not in parent.inner_text()
        assert conclusion not in job_card.inner_text()
        for el in [qa_summary,parent,job_card]:
            assert not any(s in el.inner_text() for s in ['DemoFake','123','456','请勿转发'])
    assert view.evaluate('spins')==0
    # Once L3 (qa) completes, L2 (job) becomes the bottom-most working node and streams live activity, while L1 (main) stays concise!
    host.evaluate("meta.find(t=>t.id==='qa').phase='completed'")
    view.locator('#flow-refresh-btn').click()
    view.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
    job=job_card.locator('.wf-card-summary')
    host.evaluate("emit('did-tool-execution',{sessionId:'job',eventType:'tool_use',payload:{toolName:'edit_file',input:{path:'/workspace/城市记忆.srt'}}})")
    job.filter(has_text='正在修改 城市记忆.srt').wait_for()
    assert '正在修改 城市记忆.srt' not in parent.inner_text()
    assert '子层 1 · 1 推进中' in parent.locator('.wf-subtree-toggle').inner_text()
    assert job_card.locator('.wf-subtree-toggle').count()==0
    # A queued child also promotes the root without removing a real approval.
    host.evaluate("""()=>{
      Object.assign(meta.find(t=>t.id==='main'),{phase:'waiting',pending_question:'是否采用第三版？'});
      Object.assign(meta.find(t=>t.id==='job'),{phase:'queued',parentSessionId:'main'});
      Object.assign(meta.find(t=>t.id==='qa'),{phase:'completed'});
      queue.length=0;
    }""")
    view.locator('#flow-refresh-btn').click()
    parent.locator('.wf-approve-seal').wait_for()
    assert parent.locator('.wf-state-pill.is-coordinating').inner_text().strip()=='统筹中'
    assert '是否采用第三版' in parent.locator('.wf-card-summary').inner_text()
    assert '子层 1 · 1 排队' in parent.locator('.wf-subtree-toggle').inner_text()
    assert view.locator('.wf-branch-detail').count()==0
    assert host.evaluate('writes.length')==0
    assert not errors,errors
    print('Live cards PASS', 'sidebar' if sidebar else 'Chancery')
    ctx.close()

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for sidebar in (False,True):run(browser,sidebar)
    browser.close()
