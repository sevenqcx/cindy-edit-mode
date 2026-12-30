import { approvalCount } from '../flow/globalCanvas.js';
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

export function createOverviewView({state,esc,jumpAttrs,uiIcon,roundLabel,callTool,onToast,render,getLocale,refreshSnapshot,listen,stageEl,clearDetail,watchCanvas}) {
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
  function chip(sid) {
    const m=mergeFor(sid);
    if (!m) return '';
    const count=new Set(m.rows.map(r=>r.source).filter(Boolean)).size;
    return '<button type="button" class="wf-meta-pill wf-merge-label" data-flow-action="merge-open" data-target="'+
      esc(sid)+'" aria-haspopup="dialog">'+count+t(' 对话合流',' chats')+'</button>';
  }
  function decorate(el,sid) {
    const value=badge(sid);
    const interactive=!!mergeFor(sid);
    let pill=el.querySelector('.wf-merge-label');
    if (!value) { pill?.remove(); return; }
    if (!pill || (pill.tagName==='BUTTON')!==interactive) {
      pill?.remove();
      pill=document.createElement(interactive?'button':'span');
      pill.className='wf-meta-pill wf-merge-label';
      el.querySelector('.wf-card-summary').before(pill);
    }
    if (interactive) {
      pill.type='button';
      pill.dataset.flowAction='merge-open';
      pill.dataset.target=sid;
      pill.setAttribute('aria-haspopup','dialog');
      pill.title=t('查看合流队列','View shared queue');
    }
    pill.textContent=value;
  }

  let queueGeneration=0, eligible=false;
  function clear() {
    queueGeneration++;
    state.mergeTarget='';
    confirmation=null;
    eligible=false;
  }
  async function checkEligibility() {
    const target=state.mergeTarget;
    const m=mergeFor(target);
    if (!m) { clear(); return; }
    if (!m.done) {
      eligible=false;
      if (confirmation?.choices || (confirmation?.row && !m.rows.some(r=>r.canCancel &&
          r.id===confirmation.row.id && r.source===confirmation.row.source && r.rank===confirmation.row.rank))) confirmation=null;
      return;
    }
    if (confirmation?.row) confirmation=null;
    if (busy || confirmation) return;
    const gen=++queueGeneration;
    eligible=false;
    // The existing preview operation verifies the unfiltered task tree without
    // closing anything. The explicit click will still request a fresh list.
    let result;
    try { result=await callTool('flow_overview',{action:'preview',target}); } catch {}
    if (gen!==queueGeneration || state.mergeTarget!==target || !mergeFor(target)?.done) return;
    eligible=!!result?.choices?.length;
    render();
  }
  function queueContent() {
    const m=mergeFor(state.mergeTarget);
    if (!m) return null;
    const button=(action,text,row={})=>
      '<button type="button" class="wf-restore-btn" data-flow-action="merge-'+action+'" data-target="'+esc(m.target)+
      '" data-id="'+esc(row.id||'')+'" '+(busy?'disabled':'')+'>'+esc(text)+'</button>';
    const rows=m.rows.map(r=>{
      const title=esc(r.title || t('受保护或未知来源','Protected or unknown'));
      const meta=r.source && state.overview.nodes.find(n=>n.sessionId===r.source);
      const url='cindy://session/'+r.source;
      const attrs=r.source ? ' data-feed-session="'+esc(r.source)+'" data-feed-role="'+title+
        '" data-feed-kind="session" data-session-url="'+esc(url)+'" title="'+t('双击查看对话动态','Double-click to view progress')+'"' : '';
      const position=r.done ? t('已完成','Done') : r.rank ? '#'+r.rank : t('进行中','Running');
      const statusClass=!r.done && !r.rank ? 'wf-state-pill state-running' : 'wf-meta-pill';
      const current=r.source && r.source===root() ? '<span class="wf-current-chip">'+t('当前','Current')+'</span>' : '';
      const jump=r.source ? '<button type="button" class="wf-wrapped-act" '+jumpAttrs({sessionId:r.source},url)+
        ' title="'+t('直达会话','Open chat')+'" aria-label="'+t('直达会话','Open chat')+' · '+title+'">'+uiIcon('arrow',11)+'</button>' : '';
      return '<div class="wf-wrapped-row"'+attrs+'><div class="wf-wrapped-main">'+
        '<span class="'+statusClass+'">'+position+'</span>'+current+
        '<span class="wf-wrapped-title" title="'+title+'">'+title+'</span></div>'+
        '<div class="wf-wrapped-right">'+
        (r.rank && r.canCancel ? button('cancel',t('撤回','Withdraw'),r) : '')+
        (meta?.roundCount ? '<span class="wf-meta-pill">'+esc(roundLabel(meta))+'</span>' : '')+jump+'</div></div>';
    }).join('');
    let footer='';
    if (confirmation?.target===m.target) {
      const {choices,row}=confirmation;
      if (choices?.length && m.done) {
        footer='<div class="flow-drawer-desc">'+t('仅收起以下对话，普通任务将归档。','Only these chats will close. Ordinary tasks will be archived.')+'</div>'+
          choices.map(x=>'<div class="wf-wrapped-row"><div class="wf-wrapped-main"><span class="wf-wrapped-title" title="'+
            esc(x.title)+'">'+esc(x.title)+'</span></div><span class="wf-wrapped-time">'+esc(x.id)+'</span></div>').join('')+
          '<div class="wf-wrapped-right">'+button('complete',t('确认收起','Confirm'))+button('back',t('取消','Cancel'))+'</div>';
      } else if (row && !m.done) {
        footer='<div class="wf-wrapped-row"><div class="wf-wrapped-main"><span class="wf-wrapped-title">'+esc(row.title)+
          ' · '+label(row)+'</span></div><div class="wf-wrapped-right">'+button('confirm',t('确认撤回','Confirm withdrawal'),row)+
          button('back',t('取消','Cancel'))+'</div></div>';
      }
    }
    const trigger=m.done && eligible && !footer ? button('preview',t('批量收起关联主对话','Review chats to close')) : '';
    return {title:t('合流队列','Shared queue')+' ('+m.rows.length+')',rows,trigger,footer};
  }
  async function read(force=false) {
    if ((!scope && !state.globalOnly) || busy || (!force && Date.now()-lastRead<4500)) return;
    lastRead=Date.now();
    const gen=++generation;
    let data;
    const selected=state.global && state.overview?.nodes.find(n=>n.id===state.selectedNodeId);
    try { data=await callTool('flow_overview',{action:'read',force,...(selected?.sessionId ? {id:selected.id} : {})}); } catch {}
    if (gen!==generation || !state.active) return;
    state.overview=Array.isArray(data?.nodes)?data:null;
    state.overviewError=!state.overview;
    if (state.mergeTarget) void checkEligibility();
    render();
  }
  async function action(el,act) {
    if (busy) return;
    const {target,id} = el.dataset;
    if (act==='open' && mergeFor(target)) {
      clear();
      clearDetail();
      state.selectedNodeId=null;
      state.wrappedDrawerOpen=state.addDrawerOpen=state.taskMenuOpen=state.traceOpen=false;
      state.mergeTarget=target;
      render();
      void checkEligibility();
      return;
    }
    if (!target || target!==state.mergeTarget) return;
    const gen=++queueGeneration;
    const row = mergeFor(target)?.rows.find(r=>r.id===id);
    if (act==='back') {confirmation=null; void checkEligibility(); render(); return;}
    if (act==='cancel' && row?.canCancel) {confirmation={target,row}; render(); return;}
    const args={target,action:act};
    if (act==='complete' && confirmation?.target===target) args.choices=confirmation.choices;
    else if (act==='confirm' && confirmation?.target===target) {
      const selected=confirmation.row;
      if (!row?.canCancel || !selected || selected.id!==id || selected.source!==row?.source || selected.rank!==row?.rank) return;
      Object.assign(args,{action:'cancel',id,source:row.source,rank:row.rank});
    } else if (act!=='preview' || !eligible) return;
    confirmation=null;
    busy=true;
    render();
    try {
      const res=await callTool('flow_overview',args);
      if (res?.choices) {
        if (gen!==queueGeneration || target!==state.mergeTarget) return;
        eligible=!!res.choices.length;
        if (eligible) confirmation={target,choices:res.choices};
      }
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
    const approvals=state.overview?.nodes.filter(n=>!current.has(n.sessionId) && approvalCount(n)) || [];
    all.innerHTML=t('全局','All')+(approvals.length?' <span class="studio-tab-dot"></span>':'');
    all.title=t('其他对话待拍板 · ','Other approvals · ')+approvals.reduce((total,n)=>total+approvalCount(n),0);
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
    watchCanvas?.();
    state.globalExpanded.clear();
    state.orderLocked=true;
    reveal=next;
    state.selectedNodeId=null;
    state.taskMenuOpen=state.addDrawerOpen=state.wrappedDrawerOpen=false;
    clear();
    clearDetail();
    render();
    if (next) void read(true);
  });
  return {read,header,action,decorate,chip,queueContent,mergeFor,t,clear};
}
