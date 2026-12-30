import { createFlowViewController } from './flowView.js';

import { approvalCount } from '../flow/globalCanvas.js';

const root = document.documentElement;
const byId = id => document.getElementById(id);
const dark = matchMedia('(prefers-color-scheme: dark)');
function syncTheme() {
  // Cindy injects a single scheme via CSS. Leave that property untouched.
  const scheme = getComputedStyle(root).colorScheme;
  root.dataset.scheme = ['light','dark'].includes(scheme) ? scheme : dark.matches ? 'dark' : 'light';
}
syncTheme();
dark.addEventListener('change', syncTheme);
root.addEventListener('transitionrun', event => {
  if (event.target === root && event.propertyName === 'outline-color') syncTheme();
});
const observer = new MutationObserver(syncTheme);
observer.observe(document.head, {childList:true, subtree:true, characterData:true});
observer.observe(root,{attributes:true,attributeFilter:['class','style']});
document.addEventListener('visibilitychange', syncTheme);
// Fallback for clients suppressing transitions.
const themeTimer = setInterval(() => { if (!document.hidden) syncTheme(); }, 500);

const channel = new BroadcastChannel('sidecar.chancery.v1');
const pending = new Map();
let wake, locale = 'zh-CN', toastTimer, refreshTimer;
const t = (zh,en) => locale === 'en' ? en : zh;
function onToast(text, ms = 3000) {
  const el = byId('toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}
async function callTool(tool, args) {
  wake ??= fetch('/wake',{signal:AbortSignal.timeout(6000)}).then(r => {
    if (!r.ok) throw Error('Unavailable');
  }).catch(err => { wake = null; throw err; });
  await wake;
  const id = Array.from(crypto.getRandomValues(new Uint8Array(16)), v=>v.toString(16).padStart(2,'0')).join('');
  return new Promise((resolve,reject) => {
    const send = () => channel.postMessage({type:'request',id,tool,args});
    const retry = setInterval(send, 450);
    const timeout = setTimeout(() => {
      wake = null;
      finish({error:t('未收到回执，请刷新核对','No receipt. Refresh to verify.')});
    }, 30000);
    function finish({error,payload}) {
      clearInterval(retry);
      clearTimeout(timeout);
      pending.delete(id);
      if (error) reject(Error(error));
      else resolve(payload);
    }
    pending.set(id,{retry,finish});
    send();
  });
}
channel.onmessage = ({data}) => {
  if (data?.type === 'locale') return void loadLocale();
  if (data?.type === 'activity' && !document.hidden) void controller.syncActivity();
  if (data?.type === 'invalidate' && !document.hidden && !refreshTimer) {
    refreshTimer = setTimeout(() => {
      refreshTimer = null;
      if (!document.hidden) void controller.refresh(true);
    }, 1800);
  }
  const request = pending.get(data?.id);
  if (!request) return;
  if (data.type === 'ack') clearInterval(request.retry);
  if (data.type === 'reply') request.finish(data);
};

const refresh = byId('flow-refresh-btn');
const controller = createFlowViewController({
  globalOnly:true, stageEl:byId('flow-stage-container'), lockBtnEl:byId('flow-lock-btn'),
  refreshBtnEl:refresh, callTool, getLocale:()=>locale, onToast,
  // Navigation uses observe.openSession. Keep the feed accessible on unsupported hosts.
  openLink:async () => ({isError:true}),
  onOverview(view) {
    const nodes = view?.nodes;
    const active = nodes?.filter(n=>['running','queued'].includes(n.phase)).length;
    const waiting = nodes?.reduce((sum,n)=>sum+approvalCount(n),0);
    for (const [id,label,count] of [['active',t('活跃','Active'),active],['waiting',t('待拍板','Pending'),waiting]]) {
      const el = byId(id);
      el.textContent = label+' '+(count ?? '–');
      el.classList.toggle('live',count>0);
    }
  },
});
async function loadLocale() {
  try {
    const {context} = await (await fetch('/app-context',{signal:AbortSignal.timeout(4000)})).json();
    const next = /^zh/i.test(context.uiLocale ?? context.locale) ? 'zh-CN' : 'en';
    if (locale === next) return;
    locale = root.lang = next;
    document.title = byId('title').textContent = t('中书省','Chancery');
    refresh.title = t('刷新工作流','Refresh workflow');
    controller.setActive(true);
  } catch { /* Retain the last known locale. */ }
}
refresh.onclick = () => controller.manualRefresh();
controller.setActive(true);
void loadLocale();
window.addEventListener('pagehide', () => {
  controller.dispose();
  observer.disconnect();
  clearInterval(themeTimer);
  clearTimeout(refreshTimer);
  clearTimeout(toastTimer);
  for (const request of pending.values()) request.finish({error:'Closed'});
  channel.close();
}, {once:true});
