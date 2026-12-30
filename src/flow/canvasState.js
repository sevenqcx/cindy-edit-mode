// The resident owns the shared state. /kv is Cindy's per-instance JSON file,
// atomically replaced by the host. Compress watermarks within its 64 KiB limit.
const field='globalCanvasV1';
const valid=id=>typeof id==='string' && /^global-[\w-]{1,128}$/.test(id);
const empty=()=>({rev:0,dismissed:{},order:[],migrated:[]});
function clean(map) {
  const result={};
  for (const [id,r] of Object.entries(map || {})) {
    const n=r?.watermark?.nodes?.[id];
    if (valid(id) && r?.global===true && r.id===id && r.card?.id===id &&
        'global-'+r.card.sessionId===id && Number.isFinite(r.dismissedAt) &&
        typeof n?.phase==='string' && Array.isArray(n.childIds) && Array.isArray(n.pendingRefs)) result[id]=r;
  }
  return result;
}
const orderOf=ids=>Array.isArray(ids) ? [...new Set(ids.filter(valid))] : [];
async function pack(value) {
  const stream=new Blob([JSON.stringify(value)]).stream().pipeThrough(new CompressionStream('deflate'));
  const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
  if (bytes.length>48000) throw Error('Canvas full');
  return btoa(String.fromCharCode(...bytes));
}
async function unpack(data) {
  if (!data) return empty();
  try {
    const bytes=Uint8Array.from(atob(data),ch=>ch.charCodeAt(0));
    const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'));
    const s=await new Response(stream).json();
    if (Number.isSafeInteger(s.rev) && Array.isArray(s.migrated))
      return {...s,dismissed:clean(s.dismissed),order:orderOf(s.order)};
  } catch {}
  return empty();
}
export function createCanvasState(readKv,patchKv) {
  let value, chain=Promise.resolve();
  async function run({id,canvas,reconcile,completed}) {
    value ??= await unpack((await readKv(true))[field]);
    const next={...value,dismissed:{...value.dismissed}};
    let dirty=false;
    if (reconcile || completed) {
      // Only the resident can supply a complete host snapshot or a receipt.
      // A partial read must never erase another window's temporary hides.
      for (const [key,r] of Object.entries(next.dismissed)) {
        if (completed?.includes(r.card.sessionId) || (reconcile && r.dismissedAt<=reconcile.at &&
            (r.card.archived || !reconcile.ids.has(key)))) {
          delete next.dismissed[key];
          dirty=true;
        }
      }
      if (completed?.length) {
        next.receipt=(value.receipt || 0)+1;
        dirty=true;
      }
    } else if (canvas?.migrate) {
      const source=canvas.migrate;
      if (['sidebar','main'].includes(source) && !value.migrated.includes(source)) {
        next.migrated=[...value.migrated,source];
        next.dismissed={...clean(canvas.dismissed),...value.dismissed};
        if (!value.order.length) next.order=orderOf(canvas.order);
        dirty=true;
      }
    } else if (canvas) {
      // Merge individual edits, never replace a second window's entire map.
      if (Array.isArray(canvas.order)) { next.order=orderOf(canvas.order); dirty=true; }
      for (const [key,r] of Object.entries(clean(canvas.dismissed))) {
        if (canvas.observed && (!value.dismissed[key] || value.dismissed[key].dismissedAt!==canvas.observed[key])) continue;
        // Observation is not an explicit dismissal. Never undo a restore
        // acknowledged while the other window was processing this snapshot.
        const prior=value.dismissed[key];
        next.dismissed[key]=canvas.observed ? {...prior,watermark:r.watermark} : r;
        dirty=true;
      }
      for (const key of Object.keys(canvas.wake || {})) {
        if (valid(key) && value.dismissed[key]?.dismissedAt===canvas.wake[key]) {
          // Keep a tombstone until both legacy origins have migrated.
          if (value.migrated.length<2) next.dismissed[key]={...value.dismissed[key],restored:true};
          else delete next.dismissed[key];
          dirty=true;
        }
      }
    }
    if (dirty) {
      next.rev++;
      if (!await patchKv({[field]:await pack(next)})) throw Error('Canvas save failed');
      value=next;
    }
    return {ok:true,payload:!canvas && id===String(value.rev) ? {unchanged:true} : value};
  }
  return args=>{
    const result=chain.then(()=>run(args));
    chain=result.catch(()=>{});
    return result;
  };
}
