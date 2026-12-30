"""Production Chancery and resident scripts, synthetic local host only."""
from pathlib import Path
from runpy import run_path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright
import re

fx=run_path(str(Path(__file__).with_name('test-overview-browser.py')))
ui=fx['ui']
base='https://tree.test'
def route(r):
    path=urlparse(r.request.url).path
    if path=='/host':return r.fulfill(body='<html></html>',content_type='text/html')
    if path=='/wake':return r.fulfill(json={'state':'running'})
    if path=='/app-context':return r.fulfill(json={'context':{'uiLocale':'zh-CN'}})
    if path in ['/ui/chancery.html','/ui/chancery.css','/ui/chancery.js','/assets/nav.svg']:
        return r.fulfill(path=ui.parent/path[1:])
    r.abort()
fixture="""()=>{
  const row=(id,createdAt,parentSessionId,worker=false)=>({id,title:id,kind:'task',phase:'running',
    section:'working',source:'desktop',lastActivityAt:8000-createdAt,status:'active',
    action:'正在检查'+id,createdAt:new Date(createdAt*1000).toISOString(),queuedCount:0,
    parentSessionId,...(worker?{orcaRole:'worker'}:{})});
  meta.length=0;queue.length=0;
  meta.push(row('newer',3),{...row('partner',2),kind:'companion',companion:{id:'partner-id',role:'canonical'}},
    {...row('root',1),title:'总控项目'+('校核完整片名和全部人员名单').repeat(10)+'片尾',action:'正在汇总字幕和配音进度'},
    row('workB',7,'root',true),row('ticketA',4,'root'),row('ticketB',6,'root'),row('workA',5,'root',true),
    row('review',9,'ticketA',true),row('edit',8,'ticketA',true),
    row('audio',11,'edit'),row('visual',10,'edit'),row('nestedW',13,'visual',true),
    {...row('nestedT',12,'visual'),phase:'queued'});
  window.addRoot=()=>meta.unshift(row('fresh',20));
  cindy.host.call=async(_,name,a)=>{
    const t=meta.find(x=>x.id===(a.session_id||a.session_ids?.[0]));
    const reply=data=>({structuredContent:{ok:true,...data}});
    if(name==='list_tasks')return reply({tasks:meta.filter(x=>!x.orcaRole).map(x=>({...x,title:x.title.slice(0,100)}))});
    if(name==='list_sessions')return reply({sessions:meta.map(({phase,section,...x})=>x)});
    if(name==='get_chat_history')return reply({messages:[]});
    if(name==='list_session_queue')return reply({session_id:t.id,phase:t.phase,active:t.phase==='running',
      queue:[],queued_count:0,current_action_summary:t.live||t.action});
    throw Error(name);
  };
}"""
with sync_playwright() as pw:
    browser=pw.chromium.launch()
    for theme in ['light','dark']:
        ctx=browser.new_context(color_scheme=theme,viewport={'width':1500,'height':1000})
        ctx.route('**/*',route)
        ctx.set_default_timeout(6000)
        errors=[]
        ctx.on('page',lambda page:page.on('pageerror',lambda e:errors.append(str(e))))
        host=ctx.new_page()
        host.goto(base+'/host')
        host.evaluate(fx['host'])
        host.evaluate(fixture)
        host.add_script_tag(content=(ui.parent/'main.js').read_text())
        p=ctx.new_page()
        p.goto(base+'/ui/chancery.html')
        def card(id):return p.locator('[data-node-id=global-'+id+']')
        def toggle(id):return p.locator('[data-toggle-node-id=global-'+id+']')
        def ids(depth):return p.locator('.wf-card[data-depth="'+str(depth)+'"]').evaluate_all('els=>els.map(e=>e.dataset.nodeId.slice(7))')
        def refresh():
            p.locator('#flow-refresh-btn').click()
            p.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
        card('root').wait_for()
        assert ids(1)==['partner','root','newer'],ids(1)
        assert card('root').locator('.wf-kind-chip').inner_text()=='总控'
        name=card('root').locator('.wf-role-name')
        assert name.inner_text()==host.evaluate("meta.find(t=>t.id==='root').title")
        assert '正在汇总字幕和配音进度' in card('root').inner_text()
        def fitted():
            assert p.evaluate('''()=>{
              const v=document.querySelector('.wf-viewport').getBoundingClientRect();
              const f=document.querySelector('.wf-forest').getBoundingClientRect();
              return Math.abs(f.left+f.right-v.left-v.right)<3 && Math.abs(f.top+f.bottom-v.top-v.bottom)<3 &&
                [...document.querySelectorAll('.wf-card')].every(el=>{
                  const r=el.getBoundingClientRect();
                  return r.top>=v.top && r.bottom<=v.bottom && r.left>=v.left && r.right<=v.right;
                });
            }''')
        assert len(ids(5))==2
        fitted()
        p.locator('.wf-viewport').dispatch_event('wheel',{'deltaY':-100,'clientX':380,'clientY':300})
        p.locator('.wf-fit-reset').wait_for()
        manual=p.locator('.wf-world').evaluate('e=>e.style.transform')
        refresh()
        assert manual==p.locator('.wf-world').evaluate('e=>e.style.transform')
        p.locator('.wf-fit-reset').click()
        fitted()
        for depth,(parent,headline,expected) in enumerate([
          ('root','子层 10 · 9 推进中 · 1 排队',['ticketA','workA','ticketB','workB']),
          ('ticketA','子层 6 · 5 推进中 · 1 排队',['edit','review']),
          ('edit','子层 4 · 3 推进中 · 1 排队',['visual','audio']),
          ('visual','子层 2 · 1 推进中 · 1 排队',['nestedT','nestedW'])],2):
            b=toggle(parent)
            assert headline in b.inner_text(),b.inner_text()
            assert b.locator('.wf-branch-detail').count()==0,b.inner_text()
            assert '正在检查' not in b.inner_text(),b.inner_text()
            assert b.evaluate('e=>e.offsetHeight<36')
            assert b.get_attribute('aria-expanded')=='true'
            assert ids(depth)==expected,ids(depth)
            b.press('Enter')
            assert b.get_attribute('aria-expanded')=='false' and not ids(depth)
            refresh()
            assert b.get_attribute('aria-expanded')=='false' and not ids(depth)
            b.press('Enter')
            assert ids(depth)==expected,ids(depth)
        assert '排队' in toggle('visual').inner_text()
        assert not p.locator('.wf-depth-chip').count()
        assert not re.search(r'\bL\d+\b',p.locator('.wf-forest').inner_text())
        for id in ['ticketA','nestedT','visual']:assert card(id).locator('.wf-kind-chip').inner_text()=='工单'
        for id in ['workA','edit','nestedW']:assert card(id).locator('.wf-kind-chip').inner_text()=='协同'
        host.evaluate("()=>{meta.reverse();meta.forEach((t,i)=>t.lastActivityAt=i*1234);meta.find(t=>t.id==='workA').phase='error';addRoot()}")
        refresh()
        assert ids(1)==['partner','root','newer','fresh']
        assert ids(2)==['ticketA','workA','ticketB','workB']
        assert '1 失败' in toggle('root').inner_text(),toggle('root').inner_text()
        host.evaluate("()=>{Object.assign(meta.find(t=>t.id==='root'),{action:'',preview:'上轮已交付',live:'正在复核新一轮数据'});meta.find(t=>t.id==='ticketB').phase='completed'}")
        refresh()
        # Parent with active descendants keeps its concise preview instead of churning live status.
        assert card('root').locator('.wf-card-summary').inner_text()=='上轮已交付'
        assert '8 推进中' in toggle('root').inner_text(),toggle('root').inner_text()
        toggle('root').click()
        assert not ids(5)
        host.evaluate("()=>{Object.assign(meta.find(t=>t.id==='fresh'),{action:'',live:'刷新后继续核对'});meta.push({...meta.find(t=>t.id==='fresh'),id:'extra',action:'正在检查extra',parentSessionId:'newer'});window.events=new BroadcastChannel('sidecar.chancery.v1');events.postMessage({type:'invalidate'})}")
        card('newer').wait_for()
        card('extra').wait_for(timeout=8500)
        card('fresh').get_by_text('刷新后继续核对').wait_for(timeout=8500)
        assert not ids(5) and toggle('root').get_attribute('aria-expanded')=='false'
        host.evaluate("meta.find(t=>t.id==='fresh').live='轮询后继续核对'")
        card('fresh').get_by_text('轮询后继续核对').wait_for(timeout=12500)
        assert not ids(5) and toggle('root').get_attribute('aria-expanded')=='false'
        toggle('root').click()
        assert len(ids(5))==2
        fitted()
        toggle('root').click()
        p.set_viewport_size({'width':340,'height':830})
        assert name.evaluate("e=>e.scrollHeight<=e.clientHeight+1 && e.scrollWidth<=e.clientWidth+1")
        assert toggle('root').evaluate("e=>e.scrollWidth<=e.clientWidth+1 && e.offsetHeight>=22 && e.offsetHeight<36")
        p.set_viewport_size({'width':1500,'height':1000})
        p.locator('#flow-lock-btn').click()
        card('newer').locator('.wf-role-name').drag_to(name)
        p.locator('#flow-lock-btn').click()
        assert ids(1)==['partner','newer','root','fresh']
        host.wait_for_function("async()=> (await bridge('flow_overview',{action:'canvas'})).structuredContent.order[0]==='global-newer'")
        p.reload()
        card('root').wait_for()
        assert ids(1)==['partner','newer','root','fresh']
        assert len(ids(5))==2
        fitted()
        for size in [15,18,36]:
            colors=p.evaluate("""async size=>{
              const f=document.createElement('iframe'); f.width=f.height=size;
              await new Promise(ok=>{f.onload=ok;f.src='/assets/nav.svg';document.body.append(f)});
              const doc=f.contentDocument;
              const result=['.hub','.branch'].map(sel=>getComputedStyle(doc.querySelector(sel)).stroke);
              f.remove();return result;
            }""",size)
            assert colors==(['rgb(59, 52, 114)','rgb(86, 85, 214)'] if theme=='light' else
                            ['rgb(221, 214, 254)','rgb(153, 161, 255)']),colors
        assert not errors,errors
        print('Five levels, counts, full title, keyboard, creation and drag order, icon 15/18/36 PASS',theme)
        ctx.close()
    browser.close()
