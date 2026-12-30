"""Offline integration. Two unrelated origins, one resident and synthetic host."""
from pathlib import Path
from runpy import run_path
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

fx=run_path(str(Path(__file__).with_name('test-overview-browser.py')))
ui=fx['ui']
origin='https://main.test'
def route(r):
    path=urlparse(r.request.url).path
    if r.request.url.startswith('https://studio.test/'):
        return fx['shared']['route'](r)
    if path=='/resident':return r.fulfill(body='<html></html>',content_type='text/html')
    if path=='/wake':return r.fulfill(json={'state':'running'})
    if path=='/app-context':return r.fulfill(json={'context':{'uiLocale':'zh-CN'}})
    if path in ['/ui/chancery.html','/ui/chancery.css','/ui/chancery.js','/assets/nav.svg']:
        return r.fulfill(path=ui.parent/path[1:])
    r.abort()

with sync_playwright() as pw:
    browser=pw.chromium.launch()
    ctx=browser.new_context(viewport={'width':2650,'height':980})
    ctx.set_default_timeout(6000)
    ctx.route('**/*',route)
    errors=[]
    ctx.on('page',lambda p:p.on('pageerror',lambda e:errors.append(str(e))))
    host=ctx.new_page()
    host.goto(origin+'/resident')
    host.evaluate(fx['host'])
    host.evaluate("""()=>{
      meta.length=0;
      const row=(id,extra={})=>({id,title:id,kind:'task',status:'active',source:'desktop',
        phase:'error',lastActivityAt:1000,queuedCount:0,orcaRole:'worker',parentSessionId:'old',...extra});
      for(const id of ['gone','arch','live','active','queued','ask','children','denied','other'])meta.push(row(id));
      meta.push(row('former',{status:'archived'}),row('child',{parentSessionId:'children',phase:'running'}),
        row('chief',{phase:'running',parentSessionId:null,orcaRole:'lead'}));
      const by=id=>meta.find(x=>x.id===id);
      by('live').parentSessionId='chief';
      by('arch').parentSessionId='former';
      by('denied').parentSessionId='missing';
      const orig=cindy.host.call;
      cindy.host.call=async (_,name,args)=>{
        const id=args.session_id||args.session_ids?.[0],t=by(id);
        const reply=data=>({structuredContent:{ok:true,...data}});
        if(name==='get_task_digest'){
          if(!t)return {isError:true,content:[{type:'text',text:JSON.stringify({ok:false,errorCode:id==='old'?'NOT_FOUND':'TIMEOUT'})}]};
          return reply({session_id:id,phase:'errored',queued_count:0,pending_question:id==='ask'?'choose':null});
        }
        if(name==='list_session_queue'){
          const queue=id==='queued'?[{queued_message_id:'q',position:0}]:[];
          return reply({session_id:id,phase:t.phase,active:id==='active'||t.phase==='running',queue,queued_count:queue.length});
        }
        if(name==='get_chat_history')return reply({messages:t?.parentSessionId?[{role:'user',id:'m'+id,
          agentMeta:{origin:{kind:'orca',senderSessionId:t.parentSessionId}}}]:[]});
        if(name==='complete_sessions'){
          writes.push(id);t.status='archived';
          return reply({count:1,changed:[{session_id:id,mode:'archived'}]});
        }
        if(name==='list_tasks' && !args.origin_session_id){
          if(!args.cursor)return reply({tasks:[{id:'former',kind:'task',phase:'idle',status:'archived'}],
            truncated:true,hasMore:true,nextCursor:'next',totalMatching:2});
          if(args.cursor!=='next')throw Error('bad cursor');
          window.pages=(window.pages||0)+1;
        }
        return orig(_,name,args);
      };
    }""")
    host.add_script_tag(content=(ui.parent/'main.js').read_text())
    host.evaluate("listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'fg'}]}))")
    main=ctx.new_page()
    main.goto(origin+'/ui/chancery.html')
    host.evaluate("""()=>window.addEventListener('message',async e=>{
      if(e.origin==='https://studio.test' && e.ports.length)
        e.ports[0].postMessage(await bridge(e.data.tool,e.data.args));
    })""")
    with host.expect_popup() as popup:
        host.evaluate("()=>{window.open('about:blank')}")
    side=popup.value
    side.add_init_script("""window.bridge=(tool,args)=>new Promise(resolve=>{
      const pipe=new MessageChannel();
      pipe.port1.onmessage=e=>resolve(e.data);
      window.opener.postMessage({tool,args},'https://main.test',[pipe.port2]);
    })""")
    side.goto('https://studio.test/studio.html')
    def card(p,sid):return p.locator('[data-node-id=global-'+sid+']')
    def hide(p,sid):
        card(p,sid).locator('.wf-role-name').click()
        p.locator('.wf-drawer-dismiss-btn').click()
        card(p,sid).wait_for(state='detached')
    def enter():
        side.locator('#wf-scope button').last.click()
        card(side,'other').wait_for()
    enter()
    card(main,'other').wait_for()
    side.locator('#flow-lock-btn').click()
    card(side,'other').locator('.wf-role-name').drag_to(side.locator('.wf-card .wf-role-name').first)
    side.locator('#flow-lock-btn').click()
    def ordered(p):
        p.wait_for_function("document.querySelector('.wf-card')?.dataset.nodeId==='global-other'")
    ordered(main)
    hide(side,'denied')
    card(main,'denied').wait_for(state='detached')
    main.reload()
    ordered(main)
    main.locator('[data-flow-action=open-wrapped]').click()
    main.locator('[data-restore-node-id=global-denied]').click()
    card(side,'denied').wait_for()
    side.reload()
    enter()
    ordered(side)
    for sid in ['active','queued','ask','children','denied','live']:
        if sid=='live':main.locator('[data-toggle-node-id=global-chief]').click()
        hide(main,sid)
        assert host.evaluate('writes')==[],sid
    for sid in ['gone','arch']:
        hide(main,sid)
        assert '自动归档' in main.locator('#toast').inner_text(), (main.locator('#toast').inner_text(),host.evaluate('writes'))
        card(side,sid).wait_for(state='detached')
    assert host.evaluate('writes')==['gone','arch']
    main.reload()
    ordered(main)
    for sid in ['gone','arch','active','queued','ask','children','denied']:
        assert card(main,sid).count()==0,sid
    assert host.evaluate('window.pages>=2')
    assert not errors,errors
    print('Chromium PASS',browser.version,'two origins, drag, restore, reload, six zero-write guards, exact archives',host.evaluate('writes'))
    browser.close()
