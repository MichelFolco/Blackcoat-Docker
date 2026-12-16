// Bridge between the classic-script player (player.js keeps its state in top-level `let`s that
// ES-module views can't see) and everything else. Loaded right AFTER player.js and queue.js.
//   GM.player.play(track, {queue:[ids], context, source})   start a track now; everything in
//     `queue` AFTER this track becomes the backend queue's upcoming items (see docs/QUEUE_DESIGN.md)
//   GM.player.startTrack(track)   start local playback of a track the backend queue ALREADY has as current
//     (e.g. after POST /api/queue/play-album); always restarts it from 0:00, never toggles pause
//   GM.player.playNext(track, opts)   insert immediately after current
//   GM.player.addToQueue(track, opts) append to end of explicit queue
//   GM.player.currentId() / isPlaying()   read state
//   GM.player.refresh()                   re-sync play buttons after rendering new rows
//   GM.player.barVisible() / showBar()    the bar is hidden by its X button; showBar() puts it back
//   GM.player.dockChanged()                 re-place the play button after body.player-dock changes
//   GM.player.setCompact(on) / isCompact() the bar's minimized (dock) layout; the desktop Queue page docks the bar in its drawer column
(function(){
  const GM = window.GM;
  GM.player = {
    play(track, {queue, context, source, element} = {}){
      trackCache.set(track.id, track);
      if(!element && queue && queue.length > 1) element = {kind: 'selection', label: `${queue.length.toLocaleString()} tracks`, spec: {track_ids: queue}};
      // One key for both requests below, so the server records this as one added element.
      if(element) element = {...element, key: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`};
      if(queue && queue.length){
        const idx = queue.indexOf(track.id);
        // Only what comes AFTER this track is "upcoming" — the queue's `items`
        // never includes the currently-playing track itself (docs/QUEUE_DESIGN.md §5).
        const upcoming = idx >= 0 ? queue.slice(idx + 1) : queue.slice();
        GM.queue.replace(upcoming, {context, source, element}).catch(err => console.warn('Could not update queue:', err));
      }
      GM.queue.playNow(track.id, {source, element}).catch(()=>{}); // best-effort — local playback below doesn't depend on it
      togglePlayTrack(track.id);
    },
    startTrack(track){
      trackCache.set(track.id, track);
      if(currentTrackId === track.id){
        playerAudio.currentTime = 0;
        playerAudio.play().catch(()=>{});
        scrollCurrentTrackIntoView(track.id);
      } else {
        playTrackId(track.id);
      }
    },
    playNext(track, opts = {}){
      trackCache.set(track.id, track);
      return GM.queue.playNext(track.id, opts);
    },
    async addToQueue(track, opts = {}){
      trackCache.set(track.id, track);
      return GM.queue.add(track.id, opts);
    },
    currentId(){ return currentTrackId; },
    isPlaying(){ return isPlaying; },
    refresh(){ syncPlayingUI(); },
    barVisible(){ return document.body.classList.contains('player-visible'); },
    showBar(){ showPlayerBar(); },   // the X hides the bar; the phone drawer's tab / Q / gear bring it back
    setCompact(on){ setCollapsed(!!on); },
    isCompact(){ return playerBar.classList.contains('minimized'); },
    dockChanged(){ placeDockPlay(); },   // body.player-dock was added or removed: the play button moves to match
  };
})();
