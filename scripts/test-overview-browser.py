"""Render the actual built app and resident plugin with an in-memory Cindy host."""
from pathlib import Path
from runpy import run_path
from sys import argv
from base64 import b64encode
from playwright.sync_api import sync_playwright
shared=run_path(str(Path(__file__).with_name('test-workflow-browser.py')))
ui=shared['ui']
host=r"""()=>{
  const origFetch=window.fetch;
  window.fetch=async (url,opts)=> {
    if(url!=='/kv')return origFetch(url,opts);
    if(opts?.method==='PUT')window.savedKv=JSON.parse(opts.body);
    return Response.json(window.savedKv || {});
  };
  const handlers=[], replies=new Map();
  let seq=0;
  window.writes=[];
  window.listeners=handlers;
  const meta = [
    ['main','城市记忆 · 纪录片','running','核对本集的字幕与人名'],
    ['second','非遗口述史','completed',''],
    ['third','城市风光','completed',''],
    ['job','字幕校对','running','核对时间码，统一采访人姓名'],
    ['qa','独立验收','running','检查字幕断句与画面同步'],
    ['film','古城夜游 · 宣传片','running','整理两版开场，等待选定'],
    ['approve','开场画面','waiting_interaction','两版片头已备好，请选定开场。'],
    ['past','历史工单','completed','']
  ].map(([id,title,phase,action])=>({id,title,phase,action,kind:'task',source:'desktop',
    status:'active',createdAt:({film:1,main:2,second:3,third:4})[id]||5,lastActivityAt:'2026-12-30T03:00:00Z',queuedCount:0}));
  const byId=id=>meta.find(t=>t.id===id);
  meta.push({id:'quiet',kind:'companion',companion:{id:'quiet',role:'canonical'},title:'闲置伙伴',
    phase:'idle',isCurrent:true,status:'active',source:'desktop',lastActivityAt:new Date(Date.now()-3600000).toISOString()});
  window.meta=meta;
  Object.assign(byId('film'),{kind:'companion',companion:{id:'comp-film',role:'canonical',name:'文稿伙伴'}});
  Object.assign(byId('approve'),{waiting:true,companion:{id:'comp-1',role:'clone'}});
  Object.assign(byId('qa'),{orcaRole:'worker',parentSessionId:'job'});
  window.finish=()=>{
    queue.length=0;
    for(const id of ['main','job','qa'])byId(id).phase='completed';
    byId('main').isCurrent=true;
    window.finished=true;
  };
  const before={job:'main',qa:'job',approve:'film'};
  window.queue=['second','third'].map((source_label,i)=>({source_label,source:'session',position:i,
      queued_message_id:'q'+i,consuming:false}));
  const reply=structuredContent=>({structuredContent});
  window.cindy={
    onHostMessage(fn){handlers.push(fn)},async send(m){
      if (m.result?.structuredContent?.feedSignature) window.feedResult=m.result.structuredContent;
      replies.get(m.callId)?.(m.result);replies.delete(m.callId)},
    ui:{async updateContribution(){return {ok:true}}},
    companions:{async list(){return {companions:[{id:'comp-1',name:'开场画面',interactions:[{ref:'ref-q1',kind:'question',title:'选定片头版本'}]}]}}},
    host:{async call(_,name,a){
      const id=a.session_id || a.session_ids?.[0];
      if(name==='list_tasks') return reply({tasks:meta.filter(t=>t.orcaRole!=='worker' &&
        (!a.origin_session_id || before[t.id]===a.origin_session_id))});
      if(name==='list_sessions')return reply({
        sessions:meta.filter(t=>(t.orcaRole==='worker')===!!a.cursor).map(({phase,...t})=>t),
        ...(!a.cursor?{nextCursor:'workers',hasMore:true}:{})});
      if(name==='get_task_digest'){
        window.onDigest?.(id);
        return reply({session_id:id,phase:byId(id).phase==='completed'?'finished':byId(id).phase,queued_count:0,...byId(id).digest});
      }
      if(name==='complete_sessions'){
        writes.push([name,id]);
        return reply({ok:true,count:1,changed:[{session_id:id,mode:'handled'}]});
      }
      if(name==='get_chat_history' && a.roles.includes('tool_use') && id==='job'){
        if(window.probe)return reply({messages:window.probe});
        return reply({messages:[
          {id:'feed-6',role:'tool_use',content:{name:'acp__edit_file',arguments:{filePath:'/workspace/城市记忆.srt'}}},
          {id:'feed-5',role:'tool_use',content:{name:'grep_search',input:{query:'归德府'}}},
          {id:'feed-4',role:'assistant',content:'已核对前两场的人名，正在校正第三场的字幕时间码。'},
          {id:'feed-3',role:'tool_use',content:{name:'read_file',input:{path:'/workspace/采访记录.md'}}},
          {id:'feed-2',role:'tool_use',content:{name:'list_dir',input:{path:'/workspace/字幕'}}},
          {id:'feed-1',role:'user',content:'请对照采访记录检查本集字幕，统一人名和地名，再核对时间码。'}
        ]});
      }
      if(name==='get_chat_history' && window.finished && id==='job')return reply({messages:['third','second','main'].map(senderSessionId=>
        ({id:senderSessionId==='main'?'m-job':senderSessionId,role:'user',agentMeta:{origin:{kind:'session',senderSessionId}}}))});
      if(name==='get_chat_history')return reply({messages:before[id]?[{id:'m-'+id,role:'user',
        agentMeta:{origin:{kind:id==='qa'?'orca':'session',senderSessionId:before[id]}}}]:[]});
      if(name==='list_session_queue'){
        const rows=id==='job'?queue:[];
        return reply({ok:true,session_id:id,phase:byId(id).phase,queued_count:rows.length,queue:rows});
      }
      if(name==='cancel_session_queued_message'){
        writes.push([name,a]);
        if(window.deny) return {isError:true};
        const i=queue.findIndex(x=>x.queued_message_id===a.queued_message_id);
        queue.splice(i,1);
        queue.forEach((x,i)=>x.position=i);
        return reply({ok:true,cancelled:true});
      }
      throw Error(name);
    }}
  };
  window.bridge=(tool,args)=>{
    if(tool==='flow_overview'||tool==='flow_node_feed'||tool==='flow_sessions')return new Promise(resolve=>{
      const callId=String(++seq);replies.set(callId,resolve);handlers.forEach(fn=>fn({type:'tool-call',tool,args,callId}));
    });
    if(tool==='flow_interaction_detail')return reply({ok:true,interaction:{companionId:'comp-1',interactionRef:'ref-q1',kind:'question',questions:[{header:'开场版本',question:'选定开场',options:[{label:'方案一'},{label:'方案二'}]}]}});
    if(tool==='flow_interaction_answer'){window.answered=args.answer;return reply({ok:true,answered:true});}
    if(tool==='flow_open_session'){window.navTarget=args.sessionId;return reply({opened:true});}
    if(tool==='flow_snapshot')return reply({changed:true,revision:1,sessionId:'main',
      lead:{id:'main',sessionId:'main',title:meta[0].title,role:'主控',kind:'lead',phase:'running'},
      workers:[{id:'job',kind:'ticket',sessionId:'job',role:'字幕校对',phase:window.finished?'done':'running',stage:1,
        cardSummary:meta[3].action,sessionUrl:'cindy://session/job'}],wrappedWorkers:window.extraWrapped?[{id:'past',sessionId:'past',role:'旧任务',kind:'ticket',phase:'done',sessionUrl:'cindy://session/past'}]:[],stats:{workerCount:1}});
    return reply({changed:false});
  };
}"""
def run(browser,width,theme):
    page=browser.new_page(viewport={'width':width,'height':810},color_scheme=theme,device_scale_factor=1.5)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(4000)
    page.route('**/*',shared['route'])
    page.set_content('<style>body{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe src="https://studio.test/studio.html"></iframe>')
    f=page.frames[1]
    f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
    f.evaluate(host)
    f.add_script_tag(content=(ui.parent/'main.js').read_text())
    f.evaluate("listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'main'}]}))")
    f.locator('#flow-refresh-btn').click()
    f.locator('.wf-merge-label').first.wait_for()
    def shot(name):
        if '--capture' in argv or ('--drawers' in argv and name.startswith('drawer')):
            if name.startswith('drawer'):
                f.wait_for_function("document.querySelector('#toast').hidden")
            f.evaluate('Promise.all(document.getAnimations().filter(x=>x instanceof CSSTransition).map(x=>x.finished.catch(()=>{})))')
            page.screenshot(path=str(Path(__file__).parent.parent/'tests'/('overview-'+name+'.png')))
    assert f.locator('#wf-scope .studio-tab-dot').count()==1
    assert '3 对话合流' in f.locator('.wf-merge-label').first.inner_text()
    assert f.evaluate("""()=>{const els=[...document.querySelectorAll('#studio-mode-switch,#flow-task-btn,#wf-scope,#flow-lock-btn,#flow-refresh-btn')].map(e=>e.getBoundingClientRect());return els.every((r,i)=>r.width>0&&r.right<=innerWidth&&(!i||r.left>=els[i-1].right))}""")
    # Verify right-sidebar transparent wallpaper contract across Flow (Current/Global) & Doc tabs in both light and dark schemes.
    sidebar_styles = f.evaluate("""()=>{
      const cs = el => getComputedStyle(el);
      const bar = document.querySelector('.topbar');
      const shell = document.querySelector('.flow-canvas-shell');
      const stage = document.querySelector('.flow-stage-container');
      const vp = document.querySelector('.wf-viewport');
      const world = document.querySelector('.wf-world');
      const card = document.querySelector('.wf-card');
      const seg = document.querySelector('#studio-mode-switch');
      const meta = document.querySelector('meta[name="color-scheme"]')?.getAttribute('content');
      return {
        meta,
        scheme: document.documentElement.style.colorScheme,
        htmlBg: cs(document.documentElement).backgroundColor,
        bodyBg: cs(document.body).backgroundColor,
        appBg: cs(document.querySelector('#app')).backgroundColor,
        topbarBg: cs(bar).backgroundColor,
        topbarBorder: cs(bar).borderBottomColor,
        stageBg: cs(stage).backgroundColor,
        shellBg: cs(shell).backgroundColor,
        shellImg: cs(shell).backgroundImage,
        vpBg: cs(vp).backgroundColor,
        worldBg: cs(world).backgroundColor,
        cardBg: cs(card).backgroundColor,
        segBg: cs(seg).backgroundColor,
      };
    }""")
    assert sidebar_styles['meta']=='light dark', sidebar_styles
    assert sidebar_styles['scheme']==theme, sidebar_styles
    for k in ['htmlBg','bodyBg','appBg','topbarBg','topbarBorder','stageBg','shellBg','vpBg','worldBg']:
        assert sidebar_styles[k]=='rgba(0, 0, 0, 0)', (k, sidebar_styles)
    assert sidebar_styles['shellImg']=='none', sidebar_styles
    assert sidebar_styles['cardBg']!='rgba(0, 0, 0, 0)', sidebar_styles
    assert sidebar_styles['segBg']!='rgba(0, 0, 0, 0)', sidebar_styles
    if width==1040:
        other='dark' if theme=='light' else 'light'
        f.evaluate('t=>window.__SIDECAR_STUDIO_TEST__.setTheme(t)',other)
        other_seg=f.evaluate("getComputedStyle(document.querySelector('#studio-mode-switch')).backgroundColor")
        other_card=f.evaluate("getComputedStyle(document.querySelector('.wf-card')).backgroundColor")
        assert other_seg!=sidebar_styles['segBg'], (other_seg, sidebar_styles['segBg'])
        assert other_card!=sidebar_styles['cardBg'], (other_card, sidebar_styles['cardBg'])
        assert f.evaluate("getComputedStyle(document.body).backgroundColor")=='rgba(0, 0, 0, 0)'
        f.evaluate('t=>window.__SIDECAR_STUDIO_TEST__.setTheme(t)',theme)
        f.locator('#studio-tab-doc').click()
        f.locator('#doc-stage-container').wait_for(state='visible')
        doc_styles = f.evaluate("""()=>{
          const cs = el => getComputedStyle(el);
          const trigger = document.querySelector('#doc-picker-btn');
          const scroll = document.querySelector('#doc-scroll');
          const paper = document.querySelector('.paper');
          return {
            scrollBg: cs(scroll).backgroundColor,
            triggerBg: cs(trigger).backgroundColor,
            paperBg: paper ? cs(paper).backgroundColor : null,
          };
        }""")
        assert doc_styles['scrollBg']=='rgba(0, 0, 0, 0)', doc_styles
        assert doc_styles['triggerBg']!='rgba(0, 0, 0, 0)', doc_styles
        if doc_styles['paperBg'] is not None:
            assert doc_styles['paperBg']!='rgba(0, 0, 0, 0)', doc_styles
        f.locator('#studio-tab-flow').click()
        f.locator('#flow-stage-container').wait_for(state='visible')
    if width==540:shot('current')
    f.locator('[data-node-id=job]').dblclick()
    summary=f.locator('.wf-feed-summary')
    summary.wait_for()
    assert '已核对前两场的人名' in summary.inner_text()
    assert '第 1 轮' in f.locator('.wf-feed-head').inner_text()
    assert '已执行 2 步 · 修改 城市记忆.srt' in f.locator('.wf-feed-tools-text').last.inner_text()
    assert summary.evaluate('(e)=>e.scrollWidth<=e.clientWidth && e.offsetHeight<=54')
    assert f.locator('.wf-feed-body').evaluate('(e)=>e.scrollWidth<=e.clientWidth')
    assert summary.evaluate("(e)=>e.getBoundingClientRect().bottom+6<=document.querySelector('.wf-feed-user-tag').getBoundingClientRect().top")
    if width==1040:shot('feed')
    if width==420:shot('feed-narrow')
    f.locator('.wf-feed-tools-chip').last.click()
    assert '搜索「归德府」' in f.locator('.wf-feed-tools-list').inner_text()
    f.locator('[data-flow-action=close-feed]').click()
    def coords():
        return f.evaluate("[...document.querySelectorAll('#wf-scope,#wf-scope button,#flow-lock-btn,#flow-refresh-btn')].map(e=>e.getBoundingClientRect().left)")
    before=coords()
    f.locator('#wf-scope button').last.click()
    f.locator('.wf-global .wf-card').first.wait_for()
    assert coords()==before, (before,coords())
    assert f.locator('#flow-task-btn').is_hidden()
    assert not f.locator('.wf-card-dismiss').count()
    assert f.locator('.wf-global .wf-card').count()==7
    assert f.locator('.wf-wires-svg > *').count()==5
    def toggle(id):
        f.locator('[data-toggle-node-id=global-'+id+']').click()
    for id in ['job','main','second','third','film']:toggle(id)
    assert f.locator('.wf-global .wf-card').count()==4
    assert not f.locator('.wf-wires-svg > *').count()
    assert '待拍板' in f.locator('[data-toggle-node-id=global-film]').inner_text()
    assert f.locator('[data-node-id=global-main] .wf-kind-chip').inner_text()=='总控'
    partner=f.locator('[data-node-id=global-film]')
    assert partner.locator('.wf-role-name').inner_text()=='文稿伙伴'
    assert partner.locator('.wf-kind-chip').inner_text()=='伙伴'
    iris='rgb(214, 195, 255)' if theme=='dark' else 'rgb(96, 66, 162)'
    for sel in ['.wf-kind-chip','.wf-role-icon']:
        assert partner.locator(sel).evaluate('e=>getComputedStyle(e).color')==iris
    partner.locator('.wf-role-name').click()
    assert partner.evaluate("e=>e.classList.contains('is-selected') && getComputedStyle(e).boxShadow.includes('129, 96, 190')")
    f.locator('.wf-drawer-dismiss-btn').click()
    assert not partner.count() and f.evaluate('writes.length===0')
    f.locator('[data-flow-action=open-wrapped]').click()
    f.locator('[data-restore-node-id=global-film]').click()
    assert partner.is_visible()
    assert '子层 2 · 2 推进中' in f.locator('[data-toggle-node-id=global-main]').inner_text()
    toggle('main')
    assert f.locator('.wf-card').count()==5
    toggle('job')
    assert f.locator('.wf-card').count()==6
    toggle('job')
    toggle('main')
    assert f.locator('.wf-card').count()==4
    lock=f.locator('#flow-lock-btn')
    assert not f.locator('.wf-card[draggable=true]').count()
    lock.click()
    assert f.locator('.wf-card[draggable=true]').count()==4
    assert f.locator('.wf-card').first.get_attribute('data-node-id')=='global-film'
    assert not f.locator('[data-node-id=global-quiet]').count()
    # Adjacent targets are reachable together even in the narrow sidebar.
    a=f.locator('[data-node-id=global-main]')
    b=partner
    a.locator('.wf-role-name').drag_to(b.locator('.wf-role-name'))
    assert f.locator('.wf-card').first.get_attribute('data-node-id')=='global-main'
    assert not f.locator('.flow-drawer').count()
    lock.click()
    f.locator('#wf-scope button').first.click()
    assert coords()==before
    f.locator('#wf-scope button').last.click()
    assert coords()==before
    assert f.locator('.wf-card').first.get_attribute('data-node-id')=='global-main'
    for id in ['main','second','third','film','job']:toggle(id)
    # The independent film branch now lies between the shared job's roots.
    # The canvas combines overlapping ranges without moving the partner.
    assert f.locator('.wf-line').count()==1
    assert f.locator('.wf-layer').first.locator('.wf-card').evaluate_all(
        'cards=>cards.map(c=>c.dataset.nodeId)')==['global-main','global-film','global-second','global-third']
    assert f.locator('.wf-global .wf-card').count()==7
    assert f.locator('.wf-global .wf-wires-svg > *').count()==5
    assert f.evaluate("""()=>{const boxes=[...document.querySelectorAll('.wf-card')].map(e=>e.getBoundingClientRect());return boxes.every((a,i)=>boxes.slice(i+1).every(b=>a.right<=b.left||b.right<=a.left||a.bottom<=b.top||b.bottom<=a.top))}""")
    if width==1040:shot('global')
    if width==420:shot('narrow')
    if width in (420,1040):
        def probe(state,messages):
            f.evaluate('''([state,messages])=>{
              window.feedResult=null; window.probe=messages;
              listeners.forEach(fn=>fn({type:'event',name:'did-task-state-changed',data:{sessionId:'job',state}}));
            }''',[state,messages])
            f.locator('[data-node-id=global-job]').dblclick()
            f.wait_for_function('!!window.feedResult')
            f.locator('.wf-feed-summary').wait_for()
            assert '第 1 轮' in f.locator('.wf-feed-head').inner_text()
        def close_probe():
            assert '814263' not in f.evaluate('JSON.stringify(window.feedResult)')
            assert '814263' not in f.locator('.wf-feed-modal').inner_text()
            f.locator('[data-flow-action=close-feed]').click()
        probe({'phase':'running'},[{'role':'tool_use','content':{'name':'unknown','input':{'toolSummary':'验证码：\n814263'}}}])
        f.locator('.wf-feed-tools-chip').click()
        f.locator('.wf-feed-tools-list').wait_for()
        close_probe()
        probe({'phase':'finished'},[{'role':'assistant','content':'授权码：\n814263'}])
        close_probe()
        for state in [{'phase':'blocked','blockedReason':'等待原件'},{'phase':'blocked'},{'phase':'error'}]:
            probe(state,[{'role':'assistant','content':'已成功导出。'}])
            assert '已交付' not in f.locator('.wf-feed-head').inner_text()
            if state['phase']=='blocked':
                assert '需处理' in f.locator('.wf-feed-head').inner_text()
            assert state.get('blockedReason','未提供具体原因') in summary.inner_text()
            close_probe()
        probe({'phase':'running'},[{'role':'tool_use','content':{'name':'exec_command','input':{'cmd':'curl https://test.invalid'}}}])
        assert '请求网络资源' in summary.inner_text()
        assert '运行测试' not in f.locator('.wf-feed-modal').inner_text()
        close_probe()
        retry='[UI_ACTION_TRIGGER] The previous turn errored partway through. Please continue.'
        probe({'phase':'running'},[{'id':'retry', 'role':'user','content':retry}])
        user=f.locator('.wf-feed-user-text')
        assert '系统自动续跑重试' in user.inner_text()
        f.locator('.wf-feed-expand-btn').click()
        assert user.inner_text()==retry
        close_probe()
        f.evaluate('window.probe=null')
    qa=f.locator('[data-node-id=global-qa]')
    f.evaluate('''()=>{window.old=meta.find(t=>t.id==='qa'); Object.assign(old,{phase:'error',action:'Selected model is at capacity',lastActivityAt:new Date(Date.now()-13*86400000).toISOString()})}''')
    f.locator('#flow-refresh-btn').click()
    f.wait_for_function("document.querySelector('[data-node-id=global-qa]')?.classList.contains('state-error')")
    qa.hover()
    assert qa.locator('.wf-foot-more').evaluate("e=>getComputedStyle(e).opacity==='1'")
    def hide_worker():
        qa.locator('.wf-role-name').click()
        f.locator('.wf-drawer-dismiss-btn').click()
        assert not qa.count()
        assert f.evaluate('writes.length===0')
    hide_worker()
    f.locator('#flow-refresh-btn').click()
    f.locator('#wf-scope button').first.click()
    f.locator('#wf-scope button').last.click()
    assert not qa.count() and not f.locator('[data-toggle-node-id=global-job]').count()
    f.locator('[data-flow-action=open-wrapped]').click()
    f.locator('[data-restore-node-id=global-qa]').click()
    assert qa.is_visible()
    hide_worker()
    f.evaluate("Object.assign(old,{phase:'running',lastActivityAt:new Date(Date.now()+2000).toISOString()})")
    f.locator('#flow-refresh-btn').click()
    qa.wait_for()
    f.locator('.wf-approve-seal').click()
    f.locator('.flow-drawer').wait_for()
    f.locator('.flow-drawer .wf-approval-opt').first.click()
    f.locator('[data-flow-action=interaction-submit-question]').click()
    f.wait_for_function('!!window.answered')
    if f.locator('[data-flow-action=close-drawer]').count():
        f.locator('[data-flow-action=close-drawer]').click()
    queue_panel=f.locator('.flow-drawer.flow-wrapped-drawer[data-merge-queue]')
    rows=queue_panel.locator('.wf-wrapped-list > .wf-wrapped-row')
    def check_details(card):
        f.locator(card+' .wf-role-name').click()
        f.locator('.flow-drawer .flow-trace-toggle').wait_for()
        assert f.locator('.flow-drawer').count()==1
        assert f.locator('.flow-drawer .wf-wrapped-list').count()==0
        assert '核对时间码' in f.locator('.flow-drawer-desc').inner_text()
        assert f.locator('.flow-drawer .flow-act-btn.primary').is_visible()
        f.locator('.flow-drawer-title-row [data-flow-action=merge-open]').click()
        queue_panel.wait_for()
        assert f.locator('.flow-drawer').count()==1
        assert not f.locator('.flow-trace-toggle').count()
    check_details('[data-node-id=global-job]')
    queue_panel.locator('[data-flow-action=close-drawer]').click()
    assert f.locator('.flow-drawer').count()==0
    chip=f.locator('[data-node-id=global-job] button.wf-merge-label')
    chip.click()
    queue_panel.wait_for()
    assert queue_panel.locator('.flow-drawer-role').inner_text()=='合流队列 (3)'
    assert rows.count()==3
    assert queue_panel.evaluate('''drawer=>{
      const rows=[...drawer.querySelectorAll('.wf-wrapped-list > .wf-wrapped-row')];
      return drawer.scrollWidth<=drawer.clientWidth && rows.every(r=>{
        const title=r.querySelector('.wf-wrapped-main .wf-wrapped-title');
        const icon=r.querySelector('.wf-wrapped-right .wf-wrapped-act');
        return r.scrollWidth<=r.clientWidth && getComputedStyle(title).fontSize==='12px' &&
          getComputedStyle(title).textOverflow==='ellipsis' && icon.offsetWidth===22 && icon.offsetHeight===22;
      });
    }''')
    assert rows.locator('.wf-wrapped-main > :first-child').all_inner_texts()==['进行中','#1','#2']
    assert rows.locator('.wf-restore-btn').all_inner_texts()==['撤回','撤回']
    assert rows.locator('.wf-current-chip').count()==1
    if width==1040 and theme=='light':shot('drawer')
    if width==420 and theme=='dark':shot('drawer-narrow')
    title=rows.nth(1).locator('.wf-wrapped-title')
    title.evaluate("e=>e.textContent='很长的来源标题'.repeat(24)")
    assert title.evaluate('e=>e.scrollWidth>e.clientWidth')
    rows.nth(1).locator('.wf-wrapped-act').click()
    f.wait_for_function("window.navTarget==='second'")
    assert not queue_panel.count()
    chip.click()
    rows.nth(2).locator('.wf-wrapped-title').dblclick()
    f.locator('.wf-feed-modal').wait_for()
    assert '城市风光' in f.locator('.wf-feed-title').inner_text()
    assert not queue_panel.count()
    f.locator('[data-flow-action=close-feed]').click()
    f.locator('#wf-scope button').first.click()
    check_details('[data-node-id=job]')
    page.keyboard.press('Escape')
    queue_panel.wait_for(state='hidden')
    f.evaluate('window.extraWrapped=true')
    f.locator('#flow-refresh-btn').click()
    f.locator('[data-flow-action=open-wrapped]').click()
    assert not queue_panel.count()
    def style_signature(el):
        return el.evaluate('''drawer=>['.wf-wrapped-list','.wf-wrapped-row','.wf-wrapped-main','.wf-wrapped-title','.wf-wrapped-right','.wf-wrapped-act'].map(sel=>{
          const s=getComputedStyle(drawer.querySelector(sel));
          return [s.display,s.fontSize,s.padding,s.gap,s.backgroundColor,s.border,s.borderRadius,s.alignItems];
        })''')
    wrapped=style_signature(f.locator('.flow-wrapped-drawer'))
    f.locator('[data-node-id=job] button.wf-merge-label').click()
    assert f.locator('.flow-drawer').count()==1
    assert style_signature(queue_panel)==wrapped
    assert rows.locator('.wf-wrapped-title').all_inner_texts()==['城市记忆 · 纪录片','非遗口述史','城市风光']
    assert f.evaluate('writes.length===0')
    f.locator('[data-flow-action=merge-cancel]').first.click()
    f.locator('[data-flow-action=merge-back]').click()
    assert f.evaluate('writes.length===0')
    f.evaluate('window.deny=true')
    f.locator('[data-flow-action=merge-cancel]').first.click()
    f.locator('[data-flow-action=merge-confirm]').click()
    f.wait_for_function("document.querySelector('#toast').textContent.includes('未能确认')")
    assert f.evaluate('queue.length===2 && writes.length===1')
    f.evaluate("window.deny=false;queue[0].source='user'")
    f.locator('#flow-refresh-btn').click()
    f.wait_for_function("document.querySelectorAll('[data-merge-queue] .wf-restore-btn').length===1")
    assert rows.nth(1).locator('button').count()==0
    assert rows.locator('.wf-restore-btn').all_inner_texts()==['撤回']
    assert f.evaluate("writes[0][0]==='cancel_session_queued_message'")
    f.evaluate('finish()')
    f.locator('#flow-refresh-btn').click()
    queue_panel.locator('.flow-drawer-head [data-flow-action=merge-preview]').click()
    confirm=f.locator('[data-flow-action=merge-complete]')
    confirm.wait_for()
    assert f.evaluate('writes.length===1')
    assert queue_panel.locator(':scope > .wf-wrapped-row .wf-wrapped-title').all_inner_texts()==['非遗口述史','城市风光']
    if width==1040:
        for change in ['worker','split']:
            f.evaluate('''change=>{
              let visits=0;
              window.onDigest=id=>{
                if(id==='third' && ++visits===2){
                  if(change==='worker') meta.push({id:'race',parentSessionId:'second',orcaRole:'worker',phase:'running'});
                  else listeners.forEach(fn=>fn({type:'ui-consumers',consumers:['main','second','other'].map(sessionId=>({id:'titlebar-editor',sessionId}))}));
                }
              };
            }''',change)
            confirm.click()
            f.wait_for_function("document.querySelector('#toast').textContent.includes('0/2')")
            assert f.evaluate('writes.length===1')
            f.evaluate('''()=>{
              window.onDigest=null;
              if(meta.at(-1).id==='race')meta.pop();
              listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'main'}]}));
              document.querySelector('#toast').textContent='';
            }''')
            f.locator('#flow-refresh-btn').click()
            f.locator('[data-flow-action=merge-preview]').click()
            confirm.wait_for()
    confirm.click()
    f.wait_for_function('writes.length===3')
    assert f.evaluate("writes.slice(-2).map(x=>x[1])")==['second','third']
    if width==1040:
        f.evaluate('''()=>{
          Object.assign(meta[0],{companion:{id:'comp-1',role:'clone'},waiting:true});
          cindy.companions.list=async()=>({companions:[{id:'comp-1',name:'开场画面',interactions:[
            {ref:'ref-q1',kind:'question'},{ref:'ref-q2',kind:'question'}]}]});
          listeners.forEach(fn=>fn({type:'companions-changed'}));
        }''')
        f.locator('#wf-scope button').last.click()
        f.locator('#flow-refresh-btn').click()
        group=f.locator('[data-node-id=companion-group-comp-1]')
        group.wait_for()
        assert '伙伴待拍板' in group.inner_text()
        group.locator('.wf-approve-seal').click()
        f.locator('.wf-approval-opt').first.wait_for()
        assert f.locator('[data-flow-action=interaction-switch]').count()==2
        assert not f.locator('[data-node-id=global-main] .wf-approve-seal').count()
        assert not f.locator('[data-node-id=global-approve] .wf-approve-seal').count()
        f.locator('[data-flow-action=close-drawer]').click()
        f.locator('[data-node-id=global-main] .wf-role-name').click()
        assert not f.locator('.wf-approval-card').count()
    assert not errors,errors
    print('PASS',width,theme,browser.version)
    page.close()
def run_rounds(browser,width=540,tail=None):
    page=browser.new_page(viewport={'width':width,'height':760},device_scale_factor=1.5)
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_default_timeout(5000)
    page.route('**/*',shared['route'])
    page.set_content('<style>body{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe src="https://studio.test/studio.html"></iframe>')
    f=page.frames[1]
    f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
    f.evaluate(r"""tail=>{
      const root='main',job='bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
      const listeners=[],replies=new Map();
      let serial=0;
      const rows=[{id:root,title:'城市记忆 · 纪录片',orcaRole:'lead'},{id:job,title:'字幕校对',parentSessionId:root}]
        .map(x=>({...x,kind:'task',status:'active',phase:'running',source:'desktop',lastActivityAt:new Date().toISOString()}));
      if(tail)delete rows[1].parentSessionId;
      const turn=(text,meta={})=>({id:'turn-'+(++serial),role:'user',createdAt:new Date(Date.now()-50000+serial*100).toISOString(),
        content:{text},agentMeta:{autoReviewUserText:text,delivery:'turn',...meta}});
      const order=()=>turn('复核人名',{origin:{kind:'session',senderSessionId:root},
        autoReviewUserText:{kind:'agent-request',request:{sessionId:root,delegatedText:'复核人名'}}});
      const messages={[root]:[turn('检查字幕')],[job]:[order()]};
      window.followUps=()=>{
        messages[root].push(...Array.from({length:7},()=>turn('再检查下一场')),
          turn('定时检查',{origin:{kind:'scheduler'},autoReviewUserText:{kind:'scheduled-continuation'}}));
        messages[job].push(order(),turn('补查时间码'),
          turn('复核结果',{origin:{kind:'orca',reportOutcome:'done'},autoReviewUserText:{kind:'delegated-continuation'}}));
        messages[job].push(order());
        if(tail==='human')messages[job].push(turn('人工追问'));
        if(tail==='receipt')messages[job].push(turn('回执',{origin:{kind:'session',senderSessionId:'review',dispatchReceipt:{status:'done'}}}));
        if(tail==='worker')messages[job].push(turn('校验完成',{origin:{kind:'orca',senderSessionId:'review',reportOutcome:'done'}}));
        for(const sessionId of [root,job])listeners.forEach(fn=>fn({type:'event',name:'did-message-created',data:{sessionId,role:'user'}}));
      };
      const result=structuredContent=>({structuredContent});
      window.cindy={
        onHostMessage(fn){listeners.push(fn)},async send(m){replies.get(m.callId)?.(m.result);replies.delete(m.callId)},
        host:{async call(_,name,a){
          const id=a.session_id||a.session_ids?.[0];
          if(name==='list_sessions')return result({sessions:rows});
          if(name==='list_tasks')return result({tasks:rows});
          if(name==='list_session_queue')return result({session_id:id,queued_count:0,queue:[]});
          if(name==='get_task_digest')return result({session_id:id,phase:'running',title:rows.find(r=>r.id===id)?.title});
          if(name==='get_chat_history'){
            const list=(messages[id]||[]).slice();
            if(a.order!=='asc')list.reverse();
            return result({messages:list.slice(0,a.limit),hasMore:list.length>a.limit});
          }
          throw Error(name);
        }}
      };
      window.bridge=(tool,args)=>new Promise(resolve=>{
        const callId='test-'+(++serial);
        replies.set(callId,resolve);
        listeners.forEach(fn=>fn({type:'tool-call',tool,args,callId}));
      });
    }""",tail)
    f.add_script_tag(content=(ui.parent/'main.js').read_text())
    f.locator('#flow-refresh-btn').click()
    lead=f.locator('.wf-lead-card .wf-meta-pill')
    job=f.locator('.wf-card .wf-meta-pill').first
    assert lead.inner_text()=='第 1 轮'
    assert job.inner_text()=='第 1 轮'
    f.evaluate('followUps()')
    f.locator('#flow-refresh-btn').click()
    f.wait_for_function("document.querySelector('.wf-lead-card .wf-meta-pill')?.innerText==='第 8 轮'")
    expected='第 5 轮' if tail=='human' else '第 4 轮'
    assert job.inner_text()==expected,job.inner_text()
    if '--capture' in argv and not tail:
        page.screenshot(path=str(ui.parent.parent/'tests'/'overview-rounds.png'))
    f.locator('.wf-card').first.dblclick()
    assert f.locator('.wf-feed-head .wf-meta-pill').inner_text()==expected
    f.locator('[data-flow-action=close-feed]').click()
    f.locator('#wf-scope button').last.click()
    f.wait_for_function("document.querySelector('[data-node-id=global-main] .wf-meta-pill')?.innerText==='第 8 轮'")
    assert f.locator('[data-feed-session^=bbbb] .wf-meta-pill').first.inner_text()==expected
    assert f.locator('.wf-global .wf-wires-svg > *').count()==1
    f.locator('.wf-global [data-feed-session^=bbbb]').dblclick()
    assert f.locator('.wf-feed-head .wf-meta-pill').inner_text()==expected
    assert not errors,errors
    print('Chromium rounds PASS',width,tail,'lead 8, ticket current/global/feed',expected)
    page.close()

def worker_names(browser,width,theme):
    page=browser.new_page(viewport={'width':width,'height':810},color_scheme=theme)
    page.set_default_timeout(4500)
    page.route('**/*',shared['route'])
    labels=['jianying','opendesign','openmotion','demo-app']
    names=['开发 · '+label for label in labels]
    def open_panel():
        page.set_content('<style>body{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe src="https://studio.test/studio.html"></iframe>')
        f=page.frames[-1]
        f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
        f.evaluate(host)
        f.evaluate("""labels=>{
          const children=labels.map(label=>({id:label,sessionId:label,role:'developer',label,
            title:'Worker · developer · '+label,phase:'error',stage:1,depth:2,parentId:'job',
            kind:'worker',children:[],sessionUrl:'cindy://session/'+label}));
          meta.push(...children.map(c=>({...c,parentSessionId:'main',orcaRole:'worker',
            lastActivityAt:'2026-12-17T03:00:00Z',action:'Selected model is at capacity'})));
          const call=window.bridge;
          window.bridge=(name,args)=>{
            const reply=call(name,args);
            if(name==='flow_snapshot')Object.assign(reply.structuredContent.workers[0],{children,depth:1,hasChildren:true});
            return reply;
          };
        }""",labels)
        f.add_script_tag(content=(ui.parent/'main.js').read_text())
        f.evaluate("listeners.forEach(fn=>fn({type:'ui-consumers',consumers:[{id:'titlebar-editor',sessionId:'main'}]}))")
        f.locator('#flow-refresh-btn').click()
        f.locator('[data-node-id=jianying]').wait_for()
        return f
    f=open_panel()
    for prefix in ['', 'global-']:
        if prefix:
            f.locator('#wf-scope button').last.click()
        for label,name in zip(labels,names):
            el=f.locator('[data-node-id='+prefix+label+'] .wf-role-name')
            assert el.inner_text()==name
            assert el.get_attribute('title')=='Worker · developer · '+label
            assert el.evaluate("e=>e.closest('article').dataset.depth==='2'")
        el.click()
        assert f.locator('.flow-drawer-role').inner_text()==names[-1]
        f.locator('[data-flow-action=close-drawer]').click()
        el.dblclick()
        f.wait_for_function("document.querySelector('.wf-feed-title')?.innerText==='开发 · demo-app'")
        f.locator('[data-flow-action=close-feed]').click()
    f.locator('[data-node-id=global-jianying] .wf-role-name').click()
    f.locator('.wf-drawer-dismiss-btn').click()
    assert not f.locator('[data-node-id=global-jianying]').count()
    assert f.evaluate('!writes.length')
    f=open_panel()
    f.locator('#wf-scope button').last.click()
    assert not f.locator('[data-node-id=global-jianying]').count()
    f.locator('[data-flow-action=open-wrapped]').click()
    assert f.locator('.wf-wrapped-title').inner_text()==names[0]
    f.locator('[data-restore-node-id=global-jianying]').click()
    assert f.locator('[data-node-id=global-jianying]').is_visible()
    assert f.evaluate('!writes.length')
    for idx,conflict in enumerate([{'activity':{'reviewStatus':'rejected'}},
            {'state':{'pendingQuestion':'是否同意？'}},{'activity':{'status':'running'}},
            {'pending_question':'是否确认？'},{'waiting':True},{'errored':True}]):
        sid='conflict'+str(idx)
        f.evaluate("""([id,digest])=>{meta.push({id,digest,title:id,phase:'running',kind:'task',
            source:'desktop',lastActivityAt:new Date().toISOString()})}""",[sid,conflict])
        f.locator('#flow-refresh-btn').click()
        selector='[data-node-id=global-'+sid+']'
        f.locator(selector+' .wf-role-name').click()
        f.evaluate("id=>{meta.find(t=>t.id===id).phase='completed'}",sid)
        f.locator('#flow-refresh-btn').click()
        f.locator(selector+'.state-done').wait_for()
        f.locator('.wf-drawer-dismiss-btn').click()
        f.locator('.wf-drawer-dismiss-btn').wait_for(state='detached')
        assert f.evaluate('writes')==[],conflict
    print('Conflicting digest zero writes PASS',width,theme)
    f.evaluate("meta.push({id:'single',title:'独立对话',phase:'running',kind:'task',status:'active',source:'desktop',lastActivityAt:new Date().toISOString()})")
    f.locator('#flow-refresh-btn').click()
    chat=f.locator('[data-node-id=global-single]')
    chat.locator('.wf-role-name').click()
    f.evaluate("meta.find(t=>t.id==='single').phase='completed'")
    f.locator('#flow-refresh-btn').click()
    f.locator('[data-node-id=global-single].state-done').wait_for()
    f.locator('.wf-drawer-dismiss-btn').click()
    f.wait_for_function("writes.length===1")
    assert f.evaluate('writes')==[['complete_sessions','single']]
    print('L2 names, old error reopen and single completion PASS',width,theme)
    page.close()

def doc_layout_guard(browser):
    sample_md = """# 城市记忆 · 终审改稿清单

这是一份用于验证右侧边栏中窄屏（580px / 640px）与宽屏（760px）文档排版的 Markdown 样稿，包含长段落、表格与代码块，确保窄屏上下堆叠、宽屏双栏并排且工具栏零裁切。

## 一、核心修订要点

- 统一全片人名、地名与时间轴口径，保持口播与字幕逐句一致。
- 保留原文档结构与标题层级，仅对划词片段执行可控局部改写。

| 场次 | 审校重点 | 当前状态 | 备注说明 |
| :--- | :--- | :--- | :--- |
| 第一场 | 开场旁白与画面节拍对齐 | 已定稿 | 语速 240 字/分 |
| 第二场 | 采访人字幕断句与标点规范 | 校对中 | 单条不超 20 字 |

```text
00:00:01,000 --> 00:00:04,200
清晨五点的老城墙下，第一缕光刚刚越过檐角。
```
"""
    for width, theme in [(580, 'light'), (640, 'dark'), (760, 'light'), (760, 'dark')]:
        page = browser.new_page(viewport={'width': width, 'height': 810}, color_scheme=theme, device_scale_factor=1.5)
        errors = []
        page.on('pageerror', lambda e: errors.append(str(e)))
        page.set_default_timeout(4000)
        page.route('**/*', shared['route'])
        page.set_content('<style>body{margin:0}iframe{width:100%;height:100vh;border:0}</style><iframe src="https://studio.test/studio.html"></iframe>')
        f = page.frames[1]
        f.wait_for_function('!!window.__SIDECAR_STUDIO_TEST__')
        f.evaluate('([name, content]) => window.__SIDECAR_STUDIO_TEST__.injectDemoDoc(name, content, "markdown")', ['review-notes.md', sample_md])
        f.locator('#right-rail').wait_for(state='visible')
        f.locator('.paper .md-article').wait_for(state='visible')
        metrics = f.evaluate("""()=>{
          const vw = window.innerWidth;
          const cs = el => getComputedStyle(el);
          const stage = document.querySelector('#doc-stage-container');
          const scroll = document.querySelector('#doc-scroll');
          const paper = document.querySelector('.paper');
          const article = document.querySelector('.paper .md-article');
          const rail = document.querySelector('#right-rail');
          const rect = el => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width }; };
          const railRect = rect(rail);
          const railBtns = [...rail.querySelectorAll('button')].filter(b => b.offsetParent !== null).map(b => ({ id: b.id || b.textContent.trim(), ...rect(b) }));
          const topBtns = [...document.querySelectorAll('.topbar button')].filter(b => b.offsetParent !== null).map(b => ({ id: b.id || b.textContent.trim(), ...rect(b) }));
          return {
            vw,
            stageDir: cs(stage).flexDirection,
            scrollBg: cs(scroll).backgroundColor,
            paperBg: cs(paper).backgroundColor,
            railBg: cs(rail).backgroundColor,
            railRect,
            railScrollWidth: rail.scrollWidth,
            railClientWidth: rail.clientWidth,
            scrollRect: rect(scroll),
            paperRect: rect(paper),
            articleRect: rect(article),
            railBtns,
            topBtns,
          };
        }""")
        assert not errors, errors
        assert metrics['scrollBg'] == 'rgba(0, 0, 0, 0)', metrics
        assert metrics['paperBg'] != 'rgba(0, 0, 0, 0)', metrics
        assert metrics['railBg'] != 'rgba(0, 0, 0, 0)', metrics
        expected_dir = 'column' if width <= 720 else 'row'
        assert metrics['stageDir'] == expected_dir, (width, theme, metrics)
        assert metrics['railRect']['left'] >= -0.5 and metrics['railRect']['right'] <= width + 0.5, (width, theme, metrics['railRect'])
        assert metrics['railScrollWidth'] <= metrics['railClientWidth'] + 1, (width, theme, metrics['railScrollWidth'], metrics['railClientWidth'])
        assert metrics['paperRect']['right'] <= width + 0.5, (width, theme, metrics['paperRect'])
        assert metrics['articleRect']['right'] <= width + 0.5, (width, theme, metrics['articleRect'])
        if expected_dir == 'row':
            assert metrics['scrollRect']['right'] <= metrics['railRect']['left'] + 1, (width, theme, metrics['scrollRect'], metrics['railRect'])
        assert len(metrics['railBtns']) >= 4, (width, theme, metrics['railBtns'])
        for btn in metrics['railBtns']:
            assert btn['left'] >= metrics['railRect']['left'] - 0.5 and btn['right'] <= metrics['railRect']['right'] + 0.5 and btn['right'] <= width + 0.5, (width, theme, btn, metrics['railRect'])
        for btn in metrics['topBtns']:
            assert btn['right'] <= width + 0.5, (width, theme, btn)
        page.close()
    print('Doc Markdown mid-width & side-by-side layout guard PASS (580/640/760 light+dark)')

if __name__ == '__main__':
    with sync_playwright() as pw:
        browser=pw.chromium.launch()
        doc_layout_guard(browser)
        run_rounds(browser)
        for tail in ('receipt','worker','human'):
            run_rounds(browser,420 if tail=='human' else 1040,tail)
        for width,theme in [(1040,'light'),(420,'dark'),(1040,'dark'),(420,'light'),(540,'light'),(480,'light')]:
            if width in (420,1040):worker_names(browser,width,theme)
            run(browser,width,theme)
        if '--preview' in argv:
            # Self-contained local file. The SDK and all task data are synthetic.
            sdk_url='data:text/javascript;base64,'+b64encode(shared['sdk'].encode()).decode()
            html=shared['html'].replace('/sdk.js',sdk_url).replace('<link rel="stylesheet" href="./studio.css">','<style>'+(ui/'studio.css').read_text()+'</style>')
            setup='('+host+')();'+(ui.parent/'main.js').read_text()
            html=html.replace('</head>', '<script>'+setup.replace('</script','<\\/script')+'</script></head>')
            dest=ui.parent.parent/'tests'/'overview-preview.html'
            dest.write_text(html)
            page=browser.new_page()
            page.goto(dest.as_uri())
            page.locator('.wf-merge-label').first.wait_for(timeout=4000)
            page.locator('#wf-scope button').last.click()
            page.locator('.wf-forest .wf-approve-seal').wait_for(timeout=4000)
            page.locator('[data-node-id=global-job] [data-flow-action=merge-open]').click()
            assert page.locator('[data-merge-queue] .wf-wrapped-list > .wf-wrapped-row').count()==3
            assert page.locator('[data-merge-queue] .wf-restore-btn').all_inner_texts()==['撤回','撤回']
            page.locator('[data-flow-action=merge-cancel]').last.click()
            assert page.evaluate('writes.length===0')
            page.locator('[data-flow-action=merge-confirm]').click()
            page.wait_for_function("queue.length===1 && document.querySelectorAll('[data-merge-queue] .wf-wrapped-list > .wf-wrapped-row').length===2")
            assert page.evaluate("writes.length===1 && writes[0][0]==='cancel_session_queued_message' && queue[0].source_label==='second'")
            print('Offline preview PASS',dest)
        browser.close()
