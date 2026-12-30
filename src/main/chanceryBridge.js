// The resident and its main view share a Cindy-managed origin and partition.
// Never forward arbitrary tool names, host messages, or document operations.
export function serveChancery(engine, channel) {
  const routes = new Map([
    ['flow_overview', engine.handleFlowOverview],
    ['flow_worker_detail', engine.handleFlowWorkerDetail],
    ['flow_node_feed', engine.handleFlowNodeFeed],
    ['flow_open_session', engine.handleFlowOpenSession],
    ['flow_interaction_detail', engine.handleFlowInteractionDetail],
    ['flow_interaction_answer', engine.handleFlowInteractionAnswer],
  ]);
  const seen = new Map();
  channel.onmessage = async ({data}) => {
    const {type, id, tool, args} = data || {};
    if (type !== 'request' || typeof id !== 'string' || !/^[a-f0-9]{32}$/.test(id) ||
        !routes.has(tool) || !args || Object.getPrototypeOf(args) !== Object.prototype ||
        (tool === 'flow_overview' && !['read','canvas','preview','dismiss','cancel','complete'].includes(args.action))) return;
    const now = Date.now();
    for (const [key, expiry] of seen) if (expiry < now) seen.delete(key);
    channel.postMessage({type:'ack', id});
    if (seen.has(id)) return;
    if (seen.size >= 1024) {
      channel.postMessage({type:'reply', id, error:'Busy'});
      return;
    }
    seen.set(id, now + 90000);
    try {
      const result = await routes.get(tool)(args);
      if (!result?.ok) throw Error(result?.message || 'Unavailable');
      channel.postMessage({type:'reply', id, payload:result.payload});
    } catch (e) {
      channel.postMessage({type:'reply', id, error:String(e?.message || 'Unavailable')});
    }
  };
  let scheduled = false, refresh = false;
  return function notify(type = 'invalidate') {
    if (type === 'locale') return channel.postMessage({type});
    if (type!=='activity') refresh=true;
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      scheduled = false;
      channel.postMessage({type:refresh?'invalidate':'activity'});
      refresh=false;
    }, 800);
  };
}
