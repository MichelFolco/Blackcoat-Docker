// NO MATCH review model: turns the raw beets output of an interactive import into album "blocks" of
// cards, and the prompt into buttons. Pure logic, no DOM. Classic script; attaches GM.nomatch.
//
//   const m = GM.nomatch.createModel('D:/Music_DB/_NO MATCH');   // the folder beets is working on
//   m.pushOutput(line); m.pushPrompt(text); m.markAnswered();   // fed by the downloads store
//   m.state  -> {blocks, viewIndex, follow, prompt}              // prompt: null, or {raw, text, options, selection, freeText}
//   GM.nomatch.parseEntries(lines)                               // cards for one block
//
// Written against beets 2.10 output (arrow "➜" prompts, "≠" for changed fields) and still reading the older
// "?" forms. The one thing worth knowing: beets wraps a long prompt over two lines. The first line arrives as
// ordinary output, only the unfinished last line arrives as the prompt, so pushPrompt() looks back for the line
// that opened the prompt and joins them.
(function(){
  const GM = window.GM = window.GM || {};
  const N = GM.nomatch = GM.nomatch || {};

  // Noise beets prints that tells a person nothing. The data source ("MusicBrainz", "Beatport") is kept on purpose:
  // for electronic music it is the main thing that separates two candidates with the same title.
  const JUNK = [
    /[?\u2260]?\s*(?:length,\s*)?title,\s*artist,\s*data source/gi,
    /,\s*Index None,\s*Track None,?/gi,
  ];
  const stripJunk = text => JUNK.reduce((t, re) => t.replace(re, ''), text).replace(/[ \t]{2,}/g, ' ').trim();

  const PROMPT_OPEN = /^(?:\u279c|\u2192|\?)\s/;       // "➜ ", "→ " or "? " opens a prompt line
  const LOOK_BACK = 4;

  // ---- prompt parsing ----------------------------------------------------------------------
  // "➜ [A]pply, More candidates, Skip, aBort?"  ->  options with the shortcut key beets accepts.
  // "➜ # selection (default 1), Skip, ..."       ->  selection = true (a candidate number is accepted).
  // "Artist:" / "Enter release ID:"              ->  freeText = true (no options).
  function parsePrompt(raw){
    const text = raw.replace(/\s*\n\s*/g, ' ').trim();
    const options = [];
    let selection = false, defaultChoice = null;
    const body = text.replace(/^[^\w#\[]+/, '').replace(/\?\s*$/, '');
    const parts = body.includes(',') ? body.split(',') : [];
    for(const part of parts){
      const p = part.trim();
      if(!p) continue;
      if(/^#\s*selection/i.test(p)){
        selection = true;
        const d = p.match(/default\s+(\d+)/i);
        if(d) defaultChoice = d[1];
        continue;
      }
      let key = null;
      const bracket = p.match(/\[([A-Za-z])\]/);
      if(bracket) key = bracket[1];
      else {
        const caps = p.match(/[A-Z]/g);
        if(caps && caps.length === 1) key = caps[0];
      }
      if(!key) continue;
      options.push({key: key.toLowerCase(), label: p.replace(/[\[\]]/g, '')});
    }
    return {raw, text, options, selection, defaultChoice, freeText: options.length === 0 && !selection};
  }

  // ---- entries (cards) ---------------------------------------------------------------------
  const MATCH_HEADER = /^Match \(([\d.]+)%\):$/;
  const CANDIDATE = /^(\d+)\.\s+([\d.]+)%\s+(.+)$/;
  const FIELD_LIST = /^[?\u2260]\s*(?:length,\s*)?(?:artist|album|title|media|mediums|year|country|label|catalognum|id|tracks|missing tracks|data source)\b[^:]*$/i;
  const FIELD_LINE = /^([*?\u2260])\s*([A-Za-z][A-Za-z ]*):\s*(.+)$/;
  const SOURCE_LINE = /^(?:(?:MusicBrainz|Beatport|Discogs|Bandcamp|Spotify|Deezer|Tidal)\b.*|[A-Za-z][A-Za-z0-9 ]*,\s*.+)$/;
  const MISSING_HEADER = /^Missing tracks \((\d+)\/(\d+)\s*-\s*([\d.]+)%\)\s*:?$/i;
  const MISSING_TRACK = /^!\s*(.+?)\s*\(#(\d+)\)\s*\(([\d:]+)\)$/;

  function isBoundary(line, pathPrefix){
    return isPathLine(line, pathPrefix) || MATCH_HEADER.test(line) || CANDIDATE.test(line) ||
      /^Candidates:$/.test(line) || /^Finding tags for /.test(line);
  }
  function isPathLine(line, pathPrefix){
    return !!pathPrefix && norm(line).startsWith(pathPrefix);
  }
  const norm = s => s.trim().replace(/[\\/]+/g, '\\').toLowerCase();
  const prefixOf = dir => { const c = (dir || '').replace(/[\\/]+/g, '\\').replace(/\\+$/, ''); return c ? (c + '\\').toLowerCase() : ''; };

  function consumeBody(lines, i, entry, pathPrefix){
    let sourceTaken = false, m;
    while(i < lines.length && !isBoundary(lines[i], pathPrefix)){
      const line = lines[i];
      if(FIELD_LIST.test(line)){
        /* the "which fields differ" header: nothing to show */
      } else if(line.startsWith('http')){
        entry.url = line;
      } else if(!sourceTaken && SOURCE_LINE.test(line)){
        entry.source = line; sourceTaken = true;
      } else if((m = line.match(MISSING_HEADER))){
        entry.missingCount = +m[1]; entry.missingTotal = +m[2]; entry.missingPct = parseFloat(m[3]);
      } else if((m = line.match(MISSING_TRACK))){
        entry.missingTracks.push({name: m[1], num: m[2], duration: m[3]});
      } else if((m = line.match(FIELD_LINE))){
        const field = m[2].trim(), same = m[1] === '*';
        if(same && /^artist$/i.test(field)) entry.artist = m[3];
        else if(same && /^album$/i.test(field)) entry.album = m[3];
        else if(same && /^track$/i.test(field)) entry.track = m[3];
        else if(!same) entry.changes.push(`${field}: ${m[3].replace(/\s*->\s*/, ' \u2192 ')}`);
        else entry.extra.push(line);
      } else {
        entry.extra.push(line);
      }
      i++;
    }
    return i;
  }

  function parseEntries(lines, pathPrefix){
    const entries = [];
    let i = 0, m;
    while(i < lines.length){
      const line = lines[i];
      if((m = line.match(MATCH_HEADER))){
        const e = {type: 'match', pct: parseFloat(m[1]), title: '', source: '', url: '', artist: null, album: null, track: null,
          missingCount: null, missingTotal: null, missingPct: null, missingTracks: [], changes: [], extra: []};
        i++;
        if(i < lines.length && !isBoundary(lines[i], pathPrefix)){ e.title = lines[i]; i++; }
        i = consumeBody(lines, i, e, pathPrefix);
        entries.push(e);
      } else if((m = line.match(CANDIDATE))){
        const e = {type: 'candidate', rank: m[1], pct: parseFloat(m[2]), title: m[3], source: '', url: '', artist: null, album: null, track: null,
          missingCount: null, missingTotal: null, missingPct: null, missingTracks: [], changes: [], extra: []};
        i++;
        i = consumeBody(lines, i, e, pathPrefix);
        entries.push(e);
      } else {
        entries.push({type: 'plain', text: line});
        i++;
      }
    }
    return entries;
  }

  // ---- notes: why the leftover sweep moved a folder here (server: skip_notes.py) ----------------
  // A block starts with beets' path line, "<folder> (12 items)" or a bare file path. A note belongs to the block
  // whose path is the note's folder or lies inside it (a swept "Pack" holds the blocks "Pack/Disc 1", "Pack/Disc 2").
  const pathKey = line => norm((line || '').replace(/\s*\(\d+\s+items?\)\s*$/, '')).replace(/\\+$/, '');
  function noteFor(notes, line){
    const key = pathKey(line);
    if(!key || !notes) return null;
    return notes.find(n => { const p = pathKey(n.path); return key === p || key.startsWith(p + '\\'); }) || null;
  }

  // ---- model -------------------------------------------------------------------------------
  function createModel(folder){
    const pathPrefix = prefixOf(folder);
    const state = {blocks: [newBlock()], viewIndex: 0, follow: true, prompt: null, folder: folder || ''};

    function newBlock(){ return {lines: [], answered: false}; }
    const live = () => state.blocks[state.blocks.length - 1];
    const follow = () => { if(state.follow) state.viewIndex = state.blocks.length - 1; };

    function pushOutput(line){
      const trimmed = line.trim();
      if(!trimmed) return;
      if(isPathLine(trimmed, pathPrefix) && live().lines.length > 0) state.blocks.push(newBlock());
      const cleaned = stripJunk(trimmed);
      if(!cleaned) return;
      live().lines.push(cleaned);
      follow();
    }

    function pushPrompt(text){
      // Join the lines that opened this prompt (a wrapped prompt arrives as output + prompt).
      const lines = live().lines;
      let from = -1;
      for(let i = lines.length - 1; i >= Math.max(0, lines.length - LOOK_BACK); i--){
        if(PROMPT_OPEN.test(lines[i] + ' ')){ from = i; break; }
      }
      let raw = text.trim();
      if(from >= 0 && !PROMPT_OPEN.test(raw + ' ')){
        raw = lines.slice(from).concat(raw).join('\n');
        lines.length = from;
      } else if(from >= 0){
        // an older prompt-opening line is still in the block: leave it as ordinary output
      }
      // Anything before the last "…?" that belongs to the prompt text itself stays in the block as a note.
      state.prompt = parsePrompt(raw);
      live().answered = false;
      follow();
      return state.prompt;
    }

    function markAnswered(){ live().answered = true; state.prompt = null; }
    function finish(){ state.prompt = null; }
    function view(delta){
      const i = Math.max(0, Math.min(state.blocks.length - 1, state.viewIndex + delta));
      state.viewIndex = i;
      state.follow = i === state.blocks.length - 1;
    }
    const entriesFor = index => parseEntries(state.blocks[index].lines, pathPrefix);
    return {state, pushOutput, pushPrompt, markAnswered, finish, view, entriesFor};
  }

  Object.assign(N, {createModel, parseEntries, parsePrompt, stripJunk, prefixOf, pathKey, noteFor});
})();
