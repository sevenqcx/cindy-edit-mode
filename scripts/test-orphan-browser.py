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
        if sid=='live':assert card(main,'live').count()==1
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
    host.evaluate("""()=>{
      meta.length=0; writes.length=0; queue.length=0;
      const row=(id,extra={})=>({id,title:id,kind:'task',phase:'completed',section:'inbox',
        createdAt:50,lastActivityAt:1000,userSendAt:100,status:'active',source:'desktop',queuedCount:0,...extra});
      meta.push(row('rh',{title:'定制插件会话：DemoApp',unread:true,attention:true}),
        row('zh',{createdAt:10,title:'文稿伙伴 📖',companion:{id:'bot',role:'canonical'},kind:'companion',phase:'idle',source:'bot',section:null}),
        row('deliver',{title:'独立待办',ownerBotId:'bot',phase:'running'}),row('done',{parentSessionId:'rh',section:null}),row('leaf',{parentSessionId:'done',section:null}),
        row('quiet',{kind:'companion',section:null,phase:'idle',companion:{id:'quiet',role:'canonical'}}),
        row('temp',{phase:'running',section:'working'}),
        row('clock',{phase:'running',source:'scheduler',ownerBotId:'quiet'}),
        row('daily',{title:'[Schedule] 每天巡检',phase:'error',ownerBotId:'quiet'}),
        row('oldtopic',{ownerBotId:'quiet',attention:true,unread:true}),
        row('archivedroot',{status:'archived'}),
        row('oldticket',{title:'只读深度体检',userSendAt:null,parentSessionId:'archivedroot'}),
        row('firstonly',{title:'阶段0',userSendAt:null}),
        row('stilllive',{userSendAt:null,phase:'running',parentSessionId:'archivedroot'}),
        row('askagain',{userSendAt:null,phase:'waiting',parentSessionId:'archivedroot'}));
      window.find=id=>meta.find(x=>x.id===id);
      cindy.companions.list=async()=>({companions:[{id:'bot',name:'文稿伙伴 📖',interactions:[]}]});
      window.reads=0;
      cindy.host.call=async (_,name,args)=>{
        const id=args.session_id||args.session_ids?.[0],t=find(id);
        const reply=data=>({structuredContent:{ok:true,...data}});
        if(name==='list_history_devices')return reply({devices:[]});
        if(name==='list_tasks'){
          reads++;
          if(window.hold)await new Promise(ok=>window.releaseRead=ok);
          if(window.slow)await new Promise(ok=>setTimeout(ok,320));
          if(window.failRead)throw Error('test failure');
          return reply({tasks:meta.filter(x=>x.status!=='archived'&&(!args.origin_session_id||x.parentSessionId===args.origin_session_id))});
        }
        if(name==='list_sessions')return reply({sessions:meta.map(({section,ownerBotId,phase,...x})=>x)});
        if(name==='get_chat_history' && t?.turns)return reply({messages:
          (args.order==='asc'?t.turns:t.turns.slice().reverse()).slice(0,args.limit)});
        if(name==='get_chat_history' && id==='firstonly')return reply({messages:[{role:'user',id:'first',agentMeta:{origin:{kind:'session',senderSessionId:'deleted'}}}]});
        if(name==='get_chat_history')return reply({messages:id==='nested'?
          [args.order==='asc'?{id:'start',role:'user',agentMeta:{origin:{kind:'session',senderSessionId:'ancestor'}}}:
            {id:'tail',role:'user',content:'follow up'}]:[]});
        if(name==='get_task_digest')return reply({session_id:id,phase:'finished',queued_count:0,pending_question:null});
        if(name==='list_session_queue')return reply({session_id:id,active:t.phase==='running',phase:t.phase,queued_count:0,queue:[]});
        if(name==='complete_sessions'){
          writes.push(args.session_ids);
          if(window.partial) {
            const first=args.session_ids[0];
            find(first).status='archived';
            return {isError:true,structuredContent:{ok:false,data:{partial:true,changed:[{session_id:first,mode:'archived'}]}}};
          }
          const changed=args.session_ids.map(session_id=>{
            const record=find(session_id);
            if(session_id==='deliver')record.section='handled';
            else record.status='archived';
            return {session_id,mode:session_id==='deliver'?'handled':'archived'};
          });
          return reply({count:changed.length,changed});
        }
        throw Error(name);
      };
      window.events=new BroadcastChannel('sidecar.chancery.v1');
      window.invalidate=()=>events.postMessage({type:'invalidate'});
    }""")
    def refresh(p):
        p.locator('#flow-refresh-btn').click()
        p.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
    def watch(p):
        p.evaluate("""()=>{
          window.spins=0;
          const b=document.querySelector('#flow-refresh-btn');
          new MutationObserver(records=>{
            if(b.matches('.is-spinning') || records.some(r=>r.oldValue?.includes('is-spinning')))spins++;
          }).observe(b,{attributeFilter:['class'],attributeOldValue:true});
        }""")
    for p in [side,main]:
        refresh(p)
        card(p,'rh').wait_for()
        assert '待处理' in card(p,'rh').inner_text()
        assert p.locator('.wf-card').first.get_attribute('data-node-id')=='global-zh'
        for sid in ['quiet','clock','daily','oldtopic','oldticket','firstonly','archivedroot']:
            assert not card(p,sid).count(),sid
        for sid in ['stilllive','askagain']:
            assert card(p,sid).get_attribute('data-depth')=='1'
        assert card(p,'deliver').count()==1
        watch(p)
    host.evaluate("()=>{window.slow=true;find('rh').section='snoozed';for(let i=0;i<10;i++)invalidate()}")
    card(main,'rh').wait_for(state='detached',timeout=10000)
    card(side,'rh').wait_for(state='detached',timeout=12000)
    host.evaluate("()=>{find('rh').section='inbox';for(let i=0;i<10;i++)invalidate()}")
    for p in [main,side]:
        card(p,'rh').wait_for(timeout=12000)
        assert p.evaluate('spins')==0
    for p in [main,side]:
        host.evaluate('window.failRead=true')
        p.locator('#flow-refresh-btn').click()
        p.locator('#flow-refresh-btn.is-spinning').wait_for()
        p.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
        host.evaluate('window.failRead=false')
        p.evaluate("()=>{const b=document.querySelector('#flow-refresh-btn');b.click();b.click()}")
        p.locator('#flow-refresh-btn.is-spinning').wait_for()
        p.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached')
        card(p,'rh').wait_for()
    host.evaluate('window.slow=false')
    for p in [main,side]:
        host.evaluate("()=>{window.hold=true;window.releaseRead=null;}")
        p.locator('#flow-refresh-btn').click()
        p.locator('#flow-refresh-btn.is-spinning').wait_for()
        host.wait_for_function("typeof window.releaseRead==='function'")
        p.locator('#flow-refresh-btn.is-spinning').wait_for(state='detached',timeout=2400)
        host.evaluate("()=>{window.hold=false;releaseRead()}")
    for unread in [False,True]:
        host.evaluate("value=>Object.assign(find('rh'),{section:null,unread:value})",unread)
        for p in [main,side]:
            refresh(p)
            assert '待处理' in card(p,'rh').inner_text()
    host.evaluate("()=>Object.assign(find('rh'),{section:'inbox',unread:true})")
    side.locator('#wf-scope button').first.click()
    def menu():
        side.locator('#flow-task-btn').click()
        side.locator('.flow-pop-item[data-session-id=rh]').wait_for()
    def item(sid):return side.locator('.flow-pop-item[data-session-id='+sid+']')
    menu()
    assert side.locator('.flow-pop-item').first.get_attribute('data-session-id')=='zh'
    assert item('zh').locator('.partner').count()==1
    assert '待处理' in item('rh').inner_text() and '协同中' not in item('rh').inner_text()
    for sid in ['quiet','clock','daily','oldtopic','oldticket','firstonly','archivedroot']:
        assert not item(sid).count(),sid
    for sid in ['stilllive','askagain']:
        assert item(sid).count()==1,sid
    host.evaluate("find('deliver').phase='running'")
    item('zh').get_by_text('协同中 · 1').wait_for(timeout=13000)
    host.evaluate("find('deliver').phase='completed'")
    item('zh').wait_for(state='detached',timeout=13000)
    refresh(main)
    assert not card(main,'zh').count() and not card(main,'deliver').count()
    host.evaluate("find('zh').phase='error'")
    item('zh').get_by_text('待处理').wait_for(timeout=13000)
    side.locator('#flow-task-btn').click()
    side.locator('#wf-scope button').last.click()
    for phase in ['waiting','error']:
        host.evaluate("phase=>find('zh').phase=phase",phase)
        for p in [side,main]:
            refresh(p)
            assert p.locator('.wf-card').first.get_attribute('data-node-id')=='global-zh'
            assert card(p,'deliver').count()==1
    def blocked_keep(p,sid,msg):
        card(p,sid).locator('.wf-role-name').click()
        p.locator('.wf-drawer-dismiss-btn').click()
        p.locator('#toast').get_by_text(msg).wait_for()
        assert card(p,sid).count()==1,sid
        assert not p.locator('[data-flow-action=open-wrapped]').count(),sid
        p.locator('[data-flow-action=close-drawer]').click()
    host.evaluate("()=>meta.push({...find('rh'),id:'ancestor',title:'首派来源'},{...find('temp'),id:'nested',title:'追问后子单'})")
    refresh(main)
    card(main,'nested').wait_for()
    blocked_keep(main,'ancestor','仍有子任务在运行')
    assert host.evaluate('writes')==[]
    host.evaluate("()=>{find('ancestor').status='archived';find('nested').status='archived'}")
    refresh(main)
    hide(main,'rh')
    card(side,'rh').wait_for(state='detached',timeout=9000)
    assert host.evaluate('writes')==[['leaf','done','rh']]
    assert host.evaluate("['leaf','done','rh'].every(id=>find(id).status==='archived')")
    assert not main.locator('[data-flow-action=open-wrapped]').count()
    hide(main,'deliver')
    assert host.evaluate('writes')==[['leaf','done','rh'],['deliver']]
    host.evaluate("find('zh').phase='idle'")
    refresh(main)
    card(main,'zh').wait_for(state='detached')
    assert not main.locator('[data-flow-action=open-wrapped]').count()
    hide(main,'temp')
    main.locator('[data-flow-action=open-wrapped]').wait_for()
    host.evaluate("find('temp').status='archived'")
    refresh(main)
    assert not main.locator('[data-flow-action=open-wrapped]').count()
    side.locator('#wf-scope button').first.click()
    side.locator('#flow-task-btn').click()
    side.wait_for_function("!document.querySelector('.flow-pop-item[data-session-id=zh]')")
    assert not item('rh').count() and not item('zh').count()
    assert host.evaluate("async()=>Object.keys((await bridge('flow_overview',{action:'canvas'})).structuredContent.dismissed).length")==0
    assert not errors,errors
    print('Chromium PASS inbox, partner, switcher, silent invalidations/polling, manual success/failure/overlap, zero residue')
    side.locator('#flow-task-btn').click()
    side.locator('#wf-scope button').last.click()
    host.evaluate('''()=>{
      writes.length=0;
      window.makeTree=(id,phase)=>{
        const item={kind:'task',source:'desktop',status:'active',createdAt:5,lastActivityAt:2000,
          userSendAt:100,queuedCount:0,phase:'completed',section:'inbox'};
        meta.push({...item,id,title:id},{...item,id:id+'Sub',title:'工单',userSendAt:null,parentSessionId:id},
          {...item,id:id+'Leaf',title:'孙工单',phase,userSendAt:null,parentSessionId:id+'Sub'});
      };
      makeTree('busyTree','running');
      makeTree('waitTree','waiting');
      makeTree('goodTree','completed');
    }''')
    for p in [side,main]:refresh(p)
    assert card(main,'goodTreeLeaf').count()==1 and card(side,'goodTreeLeaf').count()==1
    for p in [side,main]:
        assert '统筹中' in card(p,'busyTree').locator('.wf-state-pill').inner_text()
        assert '已交付' not in card(p,'busyTree').locator('.wf-card-summary').inner_text()
    card(side,'goodTree').locator('.wf-subtree-toggle').click()
    refresh(side)
    assert card(side,'goodTreeLeaf').count()==0 and card(main,'goodTreeLeaf').count()==1
    blocked_keep(main,'busyTree','仍有子任务在运行')
    blocked_keep(side,'waitTree','仍有待拍板事项')
    assert host.evaluate('writes')==[]
    hide(side,'goodTree')
    assert host.evaluate('writes')==[['goodTreeLeaf','goodTreeSub','goodTree']]
    assert '2 个子工单已全部归档' in side.locator('#toast').inner_text()
    refresh(main)
    for sid in ['goodTree','goodTreeSub','goodTreeLeaf']:assert not card(main,sid).count()
    # Right-sidebar Global can also archive the currently-open finished inbox conversation (plugin source).
    host.evaluate('''()=>{
      meta.push({id:'currentDone',title:'当前已完工插件对话',kind:'task',source:'plugin',status:'active',
        createdAt:6,lastActivityAt:2100,userSendAt:100,queuedCount:0,phase:'completed',section:'inbox',isCurrent:true});
      listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'currentDone'}]}));
    }''')
    refresh(side)
    hide(side,'currentDone')
    assert host.evaluate('writes.at(-1)')==['currentDone']
    assert not side.locator('[data-flow-action=open-wrapped]').count()
    refresh(main)
    assert not card(main,'currentDone').count()
    host.evaluate('''()=>{
      const assigned=senderSessionId=>({role:'user',agentMeta:{origin:{kind:'session',senderSessionId}}});
      for(const id of ['busyArchive','doneArchive','workingTree','realReceipt','badReceipt']){
        makeTree(id,id==='busyArchive'?'running':'completed');
        const sub=find(id+'Sub');
        sub.turns=[assigned(id)];
        if(id.endsWith('Archive')){delete sub.parentSessionId;sub.status='archived';}
        if(id==='workingTree')find(id+'Leaf').section='working';
        if(id.endsWith('Receipt'))sub.turns.push({role:'user',agentMeta:{
          origin:{kind:'session',senderSessionId:id+'Leaf',dispatchReceipt:{status:id==='realReceipt'?'done':'blocked'}},
          autoReviewUserText:{kind:'agent-request',request:{sessionId:id+'Sub',plainBody:true}}}});
      }
    }''')
    refresh(main)
    assert '进行中' in card(main,'workingTreeLeaf').inner_text()
    blocked_keep(main,'busyArchive','仍有子任务在运行')
    blocked_keep(main,'workingTree','仍有子任务在运行')
    blocked_keep(main,'badReceipt','存在异常或未核验子工单')
    assert host.evaluate('writes.length')==2
    hide(main,'doneArchive')
    assert host.evaluate('writes.at(-1)')==['doneArchiveLeaf','doneArchive']
    refresh(main)
    hide(main,'realReceipt')
    assert host.evaluate('writes.at(-1)')==['realReceiptLeaf','realReceiptSub','realReceipt']
    print('Chromium PASS archived intermediates, working conflict, genuine and blocked child receipts')
    host.evaluate("()=>{window.partial=true;makeTree('partialTree','completed')}")
    refresh(main)
    card(main,'partialTree').locator('.wf-role-name').click()
    main.locator('.wf-drawer-dismiss-btn').click()
    main.locator('#toast').get_by_text('仅确认处理 1/3 项，请核对左侧收件箱').wait_for()
    assert host.evaluate("writes.length===5 && find('partialTree').status==='active' && find('partialTreeLeaf').status==='archived'")
    assert not errors,errors
    print('Chromium PASS visible and folded subtree, pending/running zero writes, partial receipt, no retry')
    browser.close()
