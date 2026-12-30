// Separate origins cannot share storage events. Only visible global views
// poll the resident revision. Reads do not touch history or session controls.
export function sharedCanvas({callTool,store,key,source,readOrder,writeOrder,visible,render,onError,refresh}) {
  let receipt, rev, busy=false, pending=0, chain=Promise.resolve(), warned=false;
  async function send(canvas) {
    if (rev===undefined && !canvas?.migrate) {
      await send({migrate:source,dismissed:store.readMap(key),order:readOrder(key)});
    }
    const res=await callTool('flow_overview',{action:'canvas',...(canvas ? {canvas} : {id:String(rev)})});
    if (res?.unchanged) return;
    if (!Number.isSafeInteger(res?.rev) || !res.dismissed || !Array.isArray(res.order)) throw Error();
    if (pending>(canvas && !canvas.migrate ? 1 : 0)) return;
    const changed=receipt!==undefined && receipt!==(res.receipt || 0);
    receipt=res.receipt || 0;
    rev=res.rev;
    store.writeMap(key,res.dismissed);
    writeOrder(key,res.order);
    if (visible()) { render(); if (changed) void refresh(); }
  }
  function sync(canvas) {
    if (!canvas && (busy || pending || !visible())) return;
    if (canvas) pending++;
    else busy=true;
    chain=chain.then(()=>send(canvas)).then(()=>{warned=false;return true;}).catch(()=>{
      if (!warned) onError();
      warned=true;
      return false;
    }).finally(()=>{if (canvas) pending--; else busy=false;});
    return chain;
  }
  return sync;
}
