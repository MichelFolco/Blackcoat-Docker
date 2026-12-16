# MusicApp Primer: section 9.12 and section 10 additions (for primer 3.3.0)

The MusicApp Primer Prompt is not part of the project zip, so it could not be edited here. This file holds the text
for primer 3.3.0: paste 9.12 after section 9.11, add the entries below to section 10 (bug classes), and set the primer
version to 3.3.0. Where this text and the code disagree, the code wins; fix the text. Feature plan and history:
`docs/SMART_PLAYLISTS.md`.

## 9.12 Smart playlists (app 0.40.0 to 0.49.0)

**What it is.** The Library's search, pills and sort are the editor for Navidrome smart playlists. A Library pill is a
criteria condition; "Save as playlist" writes Navidrome rules through its native REST API; "Edit rules" on a saved
playlist loads its rules back into the Library.

**One filter model.** `app/criteria/` is the only filter representation between the browser and the backend:

| File | Role |
|---|---|
| `model.py` | `Criteria` (search, conditions, preserved, sort, tiebreak, limit, refresh_delay, exclude_missing, extras), `Condition {field, op, values, negate}`, validation, `sort_from_library()` |
| `fields.py` | The field catalogue (every Navidrome field, type, operators, `local`, `sortable`, group), `LIBRARY_SORT_MAP`, `MIN_SERVER`, the payload served to the browser. Adding a field is a catalogue entry, not UI code |
| `nsp.py` | Criteria to and from Navidrome rules JSON, losslessly. Rules the model cannot express become `preserved` fragments, re-emitted verbatim. Navidrome rules JSON appears only here and in `navidrome_native.py` |
| `evaluate.py` | The local evaluator: `build_matcher()`, `evaluate()`, `sort_tracks()`. Used by every Library read. Fields the cache cannot answer (`local = false`) are skipped and reported, never guessed |

`navidrome_reader.py` (list, facets, suggestions, Albums, Rule List) delegates all filtering and sorting to
`evaluate.py`. There is no second implementation. `tools/criteria_selftest.py` keeps a frozen copy of the pre-0.44 filter
as its parity oracle.

**Endpoints.**

- `GET /api/criteria/fields`: catalogue, `labels` for every field, server version, `smart_playlists_supported`.
- `POST /api/criteria/tracks | track-ids | facets | suggest | suggest/category`: Library reads. Body is `{criteria, library_sort?, random_seed?, page?, page_size?}`. `tracks` and `track-ids` also return `skipped` (indexes of conditions not previewed), `skipped_preserved` and `sort_skipped`. `suggest` takes `browse: true` for the pill "Add to" popup. The old GET `/api/tracks`, `/api/facets`, `/api/suggest` still serve Albums, Artists and the Rule List.
- `GET | POST /api/playlists`, `GET | PUT | DELETE /api/playlists/{id}`: private and public playlists. `criteria` in a body creates or updates rules; the backend expands every update to a full update (a partial PUT blanks omitted fields on older servers) and waits for Navidrome's evaluation. `GET` returns `criteria` (null if unreadable) and `rules_editable` (false for a top-level `any`). Track counts shown to the user are Subsonic entries, never the native `songCount`.

**Browser modules** (load order is in `index.html`):

- `GM.criteria` (`shared/criteria.js`): catalogue, `describe()`, `pills()`, `field()` (also synthesizes custom tags), `isLocal()`, `inclusive()` / `fromInclusive()` (the one place the "at least / at most" integer convention lives), playlist names.
- `GM.conditionEditor` (`shared/condition-editor.js`): the one editor for a condition, popover on desktop and modal on phones; `promptCustomTag()`.
- `GM.smartPlaylist` (`shared/smart-playlist-dialog.js`): `openSave()` (name, comment, visibility, limit, keep list for, Then by) and `openDetails()` (name, comment, visibility of a playlist whose rules cannot be edited rule by rule).
- `GM.libCriteria` (`js/library-criteria.js`): the Library's pills and sort as a criteria request; canonical pills; opaque pills; nothing else turns pills into query parameters.
- `GM.libEdit` (`js/library-edit-mode.js`): edit mode. `exit()` is the only way it ends.
- Pills in `filter-bar.js`; the Library sort menu in `init.js`.

**State.** `gm.viewState.v1`: `genres.pills` holds canonical `{field, op, values, negate}` (older `{type, value}` converts on load; `{opaque, rule}` appears only during an edit); `genres.sortKey` is one of `GM.libCriteria.SORT_KEYS`; `smartPlaylist.lastVisibility`; `libraryEdit` (`active, target, held, primaryKind, primary, baseline, stash`). An unreadable `libraryEdit` is reset and its stash put back; an unknown sort key falls back to Added.

**Behaviours worth knowing.**

- A condition whose field has `local = false` (play count, last played, file facts, custom tags, in playlist, most Tier 3) is a dashed pill. The Library list ignores it; the counter reads "N tracks · K rules apply on save"; the save dialog repeats it. Never special-case a field name in the UI: read the catalogue flag.
- A pill on a text or tag field with `is` / `contains` holds any number of values (OR; with Exclude, none of them). Shift+Enter or Shift+click on a suggestion adds to the existing plain `is` pill.
- A track with no value to compare (no year, no added date) matches neither Include nor Exclude. Untagged numbers are not treated as 0 (Navidrome's behaviour there is unverified).
- Custom tags: any `[a-z0-9_]+` name is a text field Navidrome evaluates; it is never previewed.
- "Album added" sorts by the album's oldest track over the whole library, not over the filtered tracks.
- Edit mode holds what the Library cannot show (limit, refresh delay, second and later sort keys, tie-break, extras) and writes it back unchanged; nested groups and other rules the model cannot edit are kept as opaque pills. Save sends rules only, never name, comment or visibility.

**Rules for new work here.**

1. New fields go in `fields.py`. New operators need `nsp.py` both ways, `evaluate.py` (or `local = false`) and a row in the self-test matrix.
2. A Library read that is not through `GM.libCriteria.requestBody()` or `.criteria()` is a bug.
3. Anything that changes the working filter during an edit (links, Clear all, GM.filters) must work with edit mode on; anything that ends it goes through `GM.libEdit.exit()`.
4. Run `python tools/criteria_selftest.py` after any change under `app/criteria/` or the reader. Run `python tools/check_playlist_api.py` against the real Navidrome after any change to `nsp.py`, `navidrome_native.py` or `routes/playlists.py`, and after a Navidrome upgrade.

## Section 10 additions (bug classes)

Add these to the primer's list of bug classes; the plan (section 10, risks 2 and 4) ties two of them to existing classes 2
and 11.

- **Edit-mode state leaks.** A mode that swaps the user's working state needs exactly one exit function, a persisted stash, and a test for every entry and exit path (Save, Discard, Clear all, reload, hash navigation, the target deleted elsewhere, a failed save, a second entry while active). Never let a reload orphan the mode or leave the swapped state behind.
- **Second implementation of a filter.** Two code paths that "do the same filtering" drift. There is one evaluator; everything else delegates. Keep a frozen oracle in the self-test when a path is replaced.
- **Preview that claims more than it knows.** A local preview must say which rules it did not apply (dashed pill, counter, dialog notice) and never invent a value for a field it cannot read.
- **Defaulting a value to make a test pass.** When the cache has no value (no year), do not treat it as 0 to make Include / Exclude add up; record the choice and the unverified assumption instead.
- **Lossy round trip.** Anything read from Navidrome that the model cannot express is carried verbatim and written back verbatim; a save that drops it is a data-loss bug. Test with a hand-written playlist (nested group, unknown keys, foreign sort, limit).
- **Stale display names.** Ids stored in a rule (playlists) are resolved to names at display time, freshly, and a missing target reads "Unknown playlist" rather than the id or an empty pill.
- **Typing a value at the wrong layer.** Strings from inputs become numbers, dates and booleans only in the editor's `validate()`; the integer "at least" convention is converted only by `GM.criteria.inclusive` / `fromInclusive`.
