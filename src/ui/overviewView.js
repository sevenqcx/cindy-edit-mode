import { buildOrthogonalBusPath } from '../flow/layout.js';

export function overviewWires(view, boxes) {
  const states = new Map(view.nodes.map(n=>[n.id,n.phase]));
  return view.links.flatMap(([from,to])=>{
    const a = boxes[from], b = boxes[to];
    if (!a || !b) return [];
    const phase = states.get(to);
    const queued = view.merges.find(m=>'global-'+m.target===to)?.rows.find(r=>'global-'+r.source===from)?.rank;
    return [{d:buildOrthogonalBusPath(a.x+a.w/2,a.y+a.h,b.x+b.w/2,b.y,b.y-24),
      tone:queued ? 'muted' : phase==='running'?'active':phase==='waiting'?'warn':phase==='error'?'error':'calm'}];
  });
}

export function createOverviewView({state,esc,jumpAttrs,callTool,onToast,render,getLocale,refreshSnapshot,listen,stageEl,clearDetail}) {
  const scope = document.getElementById?.('wf-scope');
  const t = (zh,en)=>String(getLocale?.()).startsWith('en') ? en : zh;
  let generation=0, busy=false, confirmation=null, lastRead=0, reveal=false;
  const mergeFor = sid => state.overview?.merges.find(m=>m.target===sid);
  const root = () => state.snapshot?.lead?.sessionId || state.sessionId;
  function label(row) {
    return row.done ? t('已完成','Done') : row.rank ? t('排队 #','Queue #')+row.rank : t('进行中','Running');
  }
  function badge(sid) {
    if (!sid) return '';
    const m = mergeFor(sid);
    if (m) {
      const count = new Set(m.rows.map(r=>r.source).filter(Boolean)).size;
      const row = m.rows.find(r=>r.source===root()) || m.rows[0];
      return count+t(' 对话合流',' chats')+(state.global ? '' : ' · '+label(row));
    }
    if (state.global) {
      const items = state.overview.merges.flatMap(m=>m.rows.filter(r=>r.source===sid));
      return items.map(label).join(' · ');
    }
    return '';
  }
  function decorate(el,sid) {
    const value = badge(sid);
    let pill = el.querySelector('.wf-merge-label');
    if (!value) { pill?.remove(); return; }
    if (!pill) {
      pill = document.createElement('span');
      pill.className='wf-meta-pill wf-merge-label';
      el.querySelector('.wf-card-summary').before(pill);
    }
    pill.textContent=value;
  }
  function drawer(node) {
    const m = mergeFor(node.sessionId);
    if (!m) return '';
    const button = (action,text,row={},disabled=false) =>
      '<button type="button" class="flow-act-btn" data-flow-action="merge-'+action+'" data-target="'+esc(m.target)+
      '" data-id="'+esc(row.id||'')+'" '+(disabled || busy?'disabled':'')+'>'+esc(text)+'</button>';
    const rows = m.rows.map(r=>{
      const title = r.title || t('受保护或未知来源','Protected or unknown');
      const source = r.source ? '<button class="flow-act-btn wf-source" title="'+esc(title)+'" '+
        jumpAttrs({sessionId:r.source},'cindy://session/'+r.source)+'>'+esc(title)+'</button>' : '<span class="wf-source">'+esc(title)+'</span>';
      const actions = !r.rank ? '' : !r.canCancel ? '<span class="wf-meta-pill">'+t('受保护或投递中','Protected / sending')+'</span>' :
        button('move',r.rank===1?t('已置顶','First'):r.canMove?t('置顶插队','Move first'):t('不可越过','Blocked'),r,!r.canMove)+
        button('cancel',t('撤回','Withdraw'),r);
      return '<div class="wf-merge-row">'+source+'<span class="wf-meta-pill">'+label(r)+
        (r.source===root()?t('（当前）',' (here)'):'')+'</span>'+actions+'</div>';
    }).join('');
    let footer = m.done ? button('preview',t('批量收起关联主对话','Review chats to close')) : '';
    if (confirmation?.target===m.target) {
      const {choices,row} = confirmation;
      if (choices && m.done) {
        footer = '<div class="flow-drawer-desc">'+(choices.length ?
          t('仅收起以下对话，普通任务将归档。','Only these chats will close. Ordinary tasks will be archived.')+
          choices.map(x=>'<div>'+esc(x.title)+' · '+esc(x.id)+'</div>').join('') :
          t('没有可安全收起的对话','No chats can safely close'))+'</div>'+
          (choices.length?button('complete',t('确认收起','Confirm')):'')+button('back',t('取消','Cancel'));
      } else if (row) {
        footer='<div class="flow-drawer-desc">'+esc(row.title)+' · '+label(row)+'</div>'+
          button('confirm',t('确认撤回','Confirm withdrawal'),row)+button('back',t('取消','Cancel'));
      }
    }
    return '<section class="wf-merge"><strong class="flow-drawer-desc">'+t('合流队列','Shared queue')+'</strong>'+rows+footer+'</section>';
  }
  async function read(force=false) {
    if (!scope || busy || (!force && Date.now()-lastRead<4500)) return;
    lastRead=Date.now();
    const gen=++generation;
    let data;
    try { data=await callTool('flow_overview',{action:'read',force}); } catch {}
    if (gen!==generation || !state.active) return;
    state.overview=Array.isArray(data?.nodes)?data:null;
    state.overviewError=!state.overview;
    render();
  }
  async function action(el,act) {
    if (busy) return;
    const {target,id} = el.dataset;
    const row = mergeFor(target)?.rows.find(r=>r.id===id);
    if (act==='back') {confirmation=null; render(); return;}
    if (act==='cancel' && row?.canCancel) {confirmation={target,row}; render(); return;}
    const args={target,action:act};
    if (act==='complete' && confirmation?.target===target) args.choices=confirmation.choices;
    else if (act==='confirm' || act==='move') {
      const selected=act==='confirm'?confirmation?.row:row;
      if (!selected || selected.id!==id || selected.source!==row?.source || selected.rank!==row?.rank) return;
      Object.assign(args,{action:act==='confirm'?'cancel':'move',id,source:row.source,rank:row.rank});
    } else if (act!=='preview') return;
    confirmation=null;
    busy=true;
    render();
    try {
      const res=await callTool('flow_overview',args);
      if (res?.choices) confirmation={target,choices:res.choices};
      else if (res?.done) {
        const names=args.choices.filter(x=>res.done.includes(x.id)).map(x=>x.title);
        onToast(t('已核实收起 ','Confirmed closed ')+names.length+'/'+args.choices.length+' '+names.join('、')+
          (names.length<args.choices.length?t('，其余未确认，请核对收件箱',' — verify remaining chats in the inbox'):''));
      }
      else if (res?.changed) onToast(t('队列已更新','Queue updated'));
      else throw Error();
    } catch {
      onToast(t('未能确认操作，权限不足或状态已变化，请核对最新队列','Could not verify this action. Check permissions and the refreshed queue.'));
    } finally {
      busy=false;
      render();
      if (act!=='preview') void refreshSnapshot(true);
    }
  }
  function header(current) {
    if (!scope) return;
    const [here,all]=scope.children;
    here.textContent=t('当前','Current');
    const approvals=state.overview?.nodes.filter(n=>!current.has(n.sessionId) && (n.phase==='waiting'||n.pendingInteractions?.length)) || [];
    all.innerHTML=t('全局','All')+(approvals.length?' <span class="studio-tab-dot"></span>':'');
    all.title=t('其他对话待拍板 · ','Other approvals · ')+approvals.length;
    [here,all].forEach((b,i)=>{
      b.classList.toggle('active',!!state.global===!!i);
      b.setAttribute('aria-pressed',String(!!state.global===!!i));
    });
    if (reveal && state.overview) {
      reveal=false;
      const first=approvals.find(n=>n.pendingInteractions?.length) || approvals[0];
      if (first) requestAnimationFrame(()=>{
        if (state.global) stageEl.querySelector('[data-node-id="'+first.id+'"]')?.scrollIntoView({block:'nearest',inline:'center'});
      });
    }
  }
  if (scope) listen(scope,'click',e=>{
    const btn=e.target.closest('button');
    if (!btn) return;
    const next=btn===scope.lastElementChild;
    if (next===!!state.global) return;
    state.global=next;
    reveal=next;
    state.selectedNodeId=null;
    state.taskMenuOpen=state.addDrawerOpen=state.wrappedDrawerOpen=false;
    confirmation=null;
    clearDetail();
    render();
    if (next) void read(true);
  });
  return {read,header,action,decorate,drawer,mergeFor,t,clear:()=>{confirmation=null;}};
}
