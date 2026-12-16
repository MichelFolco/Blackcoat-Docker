// ---------------- Queue client ----------------
// Talks to app/routes/queue.py. Keeps a local cache of this device's queue state (every device has its own
// queue, found by GM.clientId), kept in sync via the /api/queue/stream WebSocket (all tabs of this device
// receive the same events; other devices' queues are separate; see docs/QUEUE_DESIGN.md §24). Other modules (player.js in a later chunk, other
// views) read state and issue commands through GM.queue rather than calling
// the REST endpoints directly, so there's one place that owns the local
// cache and the 409-retry behavior.
(function(){
  const GM = window.GM;

  let state = { current: null, history: [], items: [], elements: [], autoplay: true, shuffle: false, revision: 0 };
  const listeners = new Set();
  let ws = null;
  let reconnectDelay = 1000; // doubles per failed attempt, capped below
  const RECONNECT_MAX_DELAY = 15000;

  function notifyListeners(){
    for(const fn of listeners) {
      try{ fn(state); } catch(err){ console.error('queue listener failed:', err); }
    }
  }

  function applyState(newState){
    state = newState;
    notifyListeners();
  }

  // 409 REVISION_MISMATCH is expected when two tabs of this device edit the queue at once — per docs/QUEUE_DESIGN.md §10 this is never a
  // user-facing error, just silently refetch and move on.
  async function withConflictRetry(fn){
    try{
      return await fn();
    } catch(err){
      if(err.message && err.message.includes('REVISION_MISMATCH')){
        await refresh();
        return null;
      }
      throw err;
    }
  }

  async function refresh(){
    const newState = await GM.api.get('/api/queue');
    applyState(newState);
    return newState;
  }

  function connectStream(){
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${proto}//${location.host}/api/queue/stream?client_id=${encodeURIComponent(GM.clientId)}`);
    ws.addEventListener('open', () => { reconnectDelay = 1000; });
    ws.addEventListener('message', (ev) => {
      try{
        const msg = JSON.parse(ev.data);
        if(msg.state) applyState(msg.state);
      }catch(err){ console.warn('Malformed queue stream message:', err); }
    });
    ws.addEventListener('close', scheduleReconnect);
    ws.addEventListener('error', () => ws.close());
  }

  function scheduleReconnect(){
    // Covers the phone-tab-backgrounded-then-resumed case as well as a
    // dropped Tailscale connection — refresh() picks up whatever changed
    // while disconnected, since the stream only pushes deltas going forward.
    setTimeout(() => {
      connectStream();
      refresh().catch(() => {});
    }, reconnectDelay);
    reconnectDelay = Math.min(reconnectDelay * 2, RECONNECT_MAX_DELAY);
  }

  GM.queue = {
    getState(){ return state; },
    subscribe(fn){ listeners.add(fn); fn(state); return () => listeners.delete(fn); },

    refresh,

    // One queue action may carry at most this many tracks (the server enforces it too: app/routes/queue.py). Checking here
    // as well spares sending thousands of ids just to be refused.
    MAX_BATCH: 2000,
    tooMany(count){
      if(count <= GM.queue.MAX_BATCH) return false;
      GM.ui.toast(`Limit is ${GM.queue.MAX_BATCH.toLocaleString()} tracks per add (${count.toLocaleString()} selected). Narrow the filter first.`, {kind: 'error', ms: 7000});
      return true;
    },

    add(trackIds, opts = {}){
      return GM.api.post('/api/queue/add', {
        track_ids: Array.isArray(trackIds) ? trackIds : [trackIds],
        source: opts.source || 'search',
        context_id: opts.contextId || null,
        ...(opts.sort ? { sort: opts.sort, sort_dir: opts.sortDir || 'asc' } : {}),   // server orders the ids like the table
        element: opts.element || null,
      });
    },

    playNext(trackIds, opts = {}){
      return GM.api.post('/api/queue/play-next', {
        track_ids: Array.isArray(trackIds) ? trackIds : [trackIds],
        source: opts.source || 'search',
        context_id: opts.contextId || null,
        ...(opts.sort ? { sort: opts.sort, sort_dir: opts.sortDir || 'asc' } : {}),   // server orders the ids like the table
        element: opts.element || null,
      });
    },

    // Clear the queue and play these tracks: ordered like the table (opts.sort) and/or shuffled (opts.shuffle).
    playIds(trackIds, opts = {}){
      return GM.api.post('/api/queue/play-ids', {
        track_ids: trackIds,
        source: opts.source || 'selection',
        shuffle: !!opts.shuffle,
        ...(opts.sort ? { sort: opts.sort, sort_dir: opts.sortDir || 'asc' } : {}),
        ...(opts.randomSeed ? { random_seed: opts.randomSeed } : {}),
        element: opts.element || null,
      });
    },

    playNow(trackId, opts = {}){
      return GM.api.post('/api/queue/play-now', {
        track_id: trackId,
        source: opts.source || 'search',
        context_id: opts.contextId || null,
        element: opts.element || null,
      });
    },

    replace(trackIds, opts = {}){
      return GM.api.post('/api/queue/replace', {
        track_ids: trackIds,
        context: opts.context || null,
        source: opts.source || 'album',
        clear_history: !!opts.history,   // also forget the played history (Library list replace)
        element: opts.element || null,
      });
    },

    remove(itemId){
      return withConflictRetry(() =>
        GM.api.del(`/api/queue/${encodeURIComponent(itemId)}`, { expected_revision: state.revision })
      );
    },

    // Drops everything an added element (album, playlist, filter...) put in the queue.
    removeElement(elementId){
      return withConflictRetry(() =>
        GM.api.del(`/api/queue/elements/${encodeURIComponent(elementId)}`, { expected_revision: state.revision })
      );
    },

    // Drops many upcoming items in one request (the queue stats' pills: "remove everything with this genre").
    removeMany(itemIds){
      return withConflictRetry(() =>
        GM.api.post('/api/queue/remove-many', { item_ids: itemIds, expected_revision: state.revision })
      );
    },

    move(itemId, newIndex){
      return withConflictRetry(() =>
        GM.api.patch('/api/queue/move', { item_id: itemId, new_index: newIndex, expected_revision: state.revision })
      );
    },

    // opts.history: also forget the played history (the queue panel's Clear and "Clear & add" do; the Library's
    // "replace queue" path does not).
    clear(opts = {}){
      return withConflictRetry(() =>
        GM.api.post('/api/queue/clear', { expected_revision: state.revision, clear_history: !!opts.history })
      );
    },

    setShuffle(enabled){
      return GM.api.post('/api/queue/shuffle', { enabled });
    },

    // Order the upcoming tracks by ListenBrainz listeners, most first (Auto DJ's tracks stay after them).
    sortByPopularity(dir){
      return GM.api.post('/api/queue/sort', { by: 'popularity', dir: dir || 'desc' });
    },

    // Auto DJ on/off. On: the backend keeps automatic items topped up from the active DJ provider (app/dj).
    // Off: it also drops the automatic items already queued.
    setAutoplay(enabled){
      return GM.api.post('/api/queue/autoplay', { enabled });
    },

    // New Auto DJ run from the playing track: replaces everything up next (the server keeps the queue if nothing is found).
    startDj(){
      return GM.api.post('/api/queue/dj/start').then(s => { applyState(s); return s; });
    },

    // Move the play cursor to any item, played or upcoming. Resolves the new state; the caller starts playback.
    jump(itemId){
      return GM.api.post('/api/queue/jump', { item_id: itemId });
    },

    // Step back: newest played item becomes current. Resolves the new state (unchanged if there is no history).
    previous(){
      return GM.api.post('/api/queue/previous');
    },

    // Active Auto DJ provider and the ones available: { active, providers: [{name, label}] }
    djInfo(){
      return GM.api.get('/api/queue/dj');
    },

    // Consumes the next item (explicit, else automatic continuation) and
    // sets it as current. Called by the player on track end / skip.
    advance(){
      return GM.api.post('/api/queue/advance');
    },

    // Fetches (without consuming) whatever advance() would return next, so
    // the player can preload it ahead of the current track finishing.
    async nextForPreload(){
      const res = await GM.api.get('/api/queue/next-for-preload');
      return res.item;
    },
  };

  refresh().catch(err => console.warn('Could not load initial queue state:', err));
  connectStream();
})();
