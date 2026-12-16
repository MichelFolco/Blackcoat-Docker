// Tests for the NO MATCH review model (static/js/nomatch-model.js) against real beets 2.10 transcripts.
// Pure logic, needs only node. Run through tools/check_all.py or: node tools/nomatch_model_test.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const sandbox = { window: {} };
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.resolve(here, '..', 'static', 'js', 'nomatch-model.js'), 'utf8'), sandbox);
const N = sandbox.window.GM.nomatch;

let failures = 0, checks = 0;
const check = (name, ok, extra) => { checks++; if (!ok) { failures++; console.log('FAIL  ' + name + (extra !== undefined ? '  ' + JSON.stringify(extra) : '')); } };
const keys = (p) => p.options.map(o => o.key).join('');

const FOLDER = 'C:/beets_spike/music';
const feed = (m, lines, prompt) => { lines.forEach(l => m.pushOutput(l)); return m.pushPrompt(prompt); };

// --- candidate cards carry the same match fields as the best match ---
{
  const e = N.parseEntries(['1. 88.0% Some Artist - Some Album', 'MusicBrainz, CD, 2018, US', '* Artist: Some Artist', '\u2260 year: 2019 -> 2018', 'Missing tracks (1/10 - 4.2%):', '! Bonus (#11) (3:21)', 'https://musicbrainz.org/release/zzz']);
  const c = e[0];
  check('candidate: fields agreeing', c.type === 'candidate' && c.artist === 'Some Artist', c);
  check('candidate: missing tracks and link', c.missingCount === 1 && c.missingTracks.length === 1 && c.url.includes('zzz'), c);
  check('candidate: changed field', c.changes.length === 1 && c.changes[0].startsWith('year'), c.changes);
}

// --- notes: which block a skip note belongs to ---
{
  const notes = [{ path: 'D:\\Lib\\_NO MATCH\\Pack', text: 'x' }, { path: 'D:/Lib/_NO MATCH/Album A', text: 'y' }];
  check('note: album path line with item count', N.noteFor(notes, 'D:\\Lib\\_NO MATCH\\Album A (12 items)') === notes[1]);
  check('note: slash style does not matter', N.noteFor(notes, 'd:/lib/_no match/album a (3 items)') === notes[1]);
  check('note: a block inside a swept folder gets its note', N.noteFor(notes, 'D:\\Lib\\_NO MATCH\\Pack\\Disc 1 (8 items)') === notes[0]);
  check('note: a folder with a similar name does not', N.noteFor(notes, 'D:\\Lib\\_NO MATCH\\Album AB (2 items)') === null);
}

// --- album match, prompt wrapped over two lines (the first arrives as output, the rest as the prompt) ---
{
  const m = N.createModel(FOLDER);
  const p = feed(m, [
    'C:\\beets_spike\\music\\_spike\\BoiSad_raw\\2015 - BoiSad (8 items)', '',
    '  Match (93.9%):', '  Beach Goons - BoiSad',
    '  \u2260 artist, album, media, mediums, year, country, catalognum, tracks, data source',
    '  MusicBrainz, Vinyl, 2015, US, None, [none], None',
    '  https://musicbrainz.org/release/fe468f7c-04bb-44f8-bbd3-3d6c1b228d76',
    '  * Artist: Beach Goons', '  * Album: BoiSad',
    '\u279c [A]pply, More candidates, Skip, Use as-is, as Tracks, Group albums,',
  ], 'Enter search, enter Id, aBort?');
  check('wrapped prompt: all nine options found', keys(p) === 'amsutgeib', keys(p));
  check('wrapped prompt: the opening line left the block', !m.state.blocks[0].lines.some(l => l.startsWith('\u279c')));
  check('album prompt is a choice, not selection or free text', !p.selection && !p.freeText);
  const e = m.entriesFor(0);
  const match = e.find(x => x.type === 'match');
  check('album card: score and title', match && match.pct === 93.9 && match.title === 'Beach Goons - BoiSad', match);
  check('album card: source and link', match && match.source.startsWith('MusicBrainz, Vinyl') && match.url.includes('fe468f7c'));
  check('album card: unchanged artist and album', match && match.artist === 'Beach Goons' && match.album === 'BoiSad');
  check('album card: no stray lines', match && match.extra.length === 0 && match.changes.length === 0, match && [match.extra, match.changes]);
  check('path line stays as a plain line', e[0].type === 'plain' && e[0].text.includes('BoiSad (8 items)'));
}

// --- track match, prompt fits on one line (arrives as the prompt only) ---
{
  const m = N.createModel(FOLDER);
  const p = feed(m, [
    'C:\\beets_spike\\music\\_spike\\single\\02 - Stereophobia.mp3', '',
    '  Match (95.7%):', '  Dark Oscillators - Stereophobia', '  \u2260 length, title, artist, data source',
    '  MusicBrainz, Index None, Track None,', '  https://musicbrainz.org/recording/e5941692-4304-49a0-acb5-8b950f6e5aa2',
    '  * Artist: Dark Oscillators', '  * Track: Stereophobia',
  ], '\u279c [A]pply, More candidates, Skip, Use as-is, Enter search, enter Id, aBort?');
  check('single-line prompt: seven options', keys(p) === 'amsueib', keys(p));
  const match = m.entriesFor(0).find(x => x.type === 'match');
  check('track card: source kept, junk dropped', match && match.source === 'MusicBrainz' && match.extra.length === 0, match);
  check('no lone "\u2260" line survives', !m.state.blocks[0].lines.includes('\u2260'), m.state.blocks[0].lines);
}

// --- candidate list and the selection prompt ---
{
  const m = N.createModel(FOLDER);
  const cand = (n, pct, title, src) => [`  ${n}. ${pct}% ${title}`, '             \u2260 length, title, artist, ...', `             ${src}, Index None, Track None,`];
  const p = feed(m, [
    'Finding tags for track "Dark Oscillators - Stereophobia".', '  Candidates:',
    ...cand(1, '95.7', 'Dark Oscillators - Stereophobia', 'MusicBrainz'),
    ...cand(2, '94.7', 'Dark Oscillators - Stereophobia (original mix)', 'MusicBrainz'),
    ...cand(9, '32.5', 'Chriss Go - Stereophobia', 'Beatport'),
    ...cand(13, '28.7', 'Knowsum - Stereophobia', 'Beatport'),
  ], '\u279c # selection (default 1), Skip, Use as-is, Enter search, enter Id, aBort?');
  check('selection prompt detected with its default', p.selection === true && p.defaultChoice === '1', p);
  check('selection prompt keeps the letter options', keys(p) === 'sueib', keys(p));
  const cands = m.entriesFor(0).filter(x => x.type === 'candidate');
  check('thirteen-style numbering parsed', cands.length === 4 && cands[3].rank === '13' && cands[3].pct === 28.7, cands.map(c => c.rank));
  check('candidate data source kept (MusicBrainz vs Beatport)', cands[0].source === 'MusicBrainz' && cands[2].source === 'Beatport', cands.map(c => c.source));
  check('candidate: no stray lines', cands.every(c => c.extra.length === 0), cands.map(c => c.extra));
}

// --- changed field, "Apply" without brackets, free-text prompts ---
{
  const m = N.createModel(FOLDER);
  const p = feed(m, [
    '  Match (32.5%):', '  Chriss Go - Stereophobia', '  \u2260 length, title, artist, data source', '  Beatport, Index None, Track None,',
    '  https://beatport.com/track/stereophobia/4206295', '  \u2260 Artist: Dark Oscillators -> Chriss Go', '  * Track: Stereophobia',
  ], '\u279c Apply, More candidates, Skip, Use as-is, Enter search, enter Id, aBort?');
  check('"Apply" without brackets still maps to a', keys(p) === 'amsueib', keys(p));
  const match = m.entriesFor(0).find(x => x.type === 'match');
  check('changed field shown as a change', match && match.changes[0] === 'Artist: Dark Oscillators \u2192 Chriss Go', match && match.changes);

  const free = m.pushPrompt('Artist:');
  check('free-text prompt', free.freeText === true && free.options.length === 0 && !free.selection, free);
  const id = m.pushPrompt('Enter release ID:');
  check('release id prompt is free text', id.freeText === true);
}

// --- blocks, navigation, answered ---
{
  const m = N.createModel('D:/Music_DB/_NO MATCH');
  m.pushOutput('D:\\Music_DB\\_NO MATCH\\A\\One (3 items)');
  m.pushOutput('  Match (80.0%):'); m.pushOutput('  A - One');
  m.pushPrompt('\u279c [A]pply, Skip?');
  m.markAnswered();
  check('answered clears the prompt', m.state.prompt === null);
  m.pushOutput('D:\\Music_DB\\_NO MATCH\\B\\Two (2 items)');
  check('a new album path starts a new block', m.state.blocks.length === 2 && m.state.viewIndex === 1);
  m.view(-1);
  check('stepping back stops following', m.state.viewIndex === 0 && m.state.follow === false);
  m.pushOutput('  Match (70.0%):');
  check('new output does not yank the view while reading an older block', m.state.viewIndex === 0);
  m.view(+1);
  check('stepping to the last block follows again', m.state.viewIndex === 1 && m.state.follow === true);
  check('a path outside the review folder does not split blocks', (() => { const x = N.createModel('D:/Other'); x.pushOutput('D:\\Music_DB\\X'); x.pushOutput('D:\\Music_DB\\Y'); return x.state.blocks.length === 1; })());
}

console.log(failures ? `${failures} of ${checks} checks FAILED` : `ok    nomatch model test (${checks} checks)`);
process.exit(failures ? 1 : 0);
