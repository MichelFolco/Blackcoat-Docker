## 1.9.2
- For you: album captions show the year.
- Tag editor: metadata fields use one column on desktop, as on mobile.

## 1.9.1
- For you: shelves fade from their colour on the left to black on the right; Tint strength sets the colour.

## 1.9.0
- Discover: redesigned results with three top picks and a ranked list, link strength, tappable library artists, and shorter instructions.

## 1.8.4
- For you: Because You Love starts with the seed song (press Pick again to update a saved pick).

## 1.8.3
- For you: Because You Love shows the song in small text, Sounds Like no longer repeats itself, DJ Set cards show the name only (recipe on hover).

## 1.8.2
- For you: shelves have a bevelled, raised look.

## 1.8.1
- For you: Customize has a Tint strength slider (0 to 25%, default 13) for the shelf colour bands.

## 1.8.0
- For you: each shelf has its own colour band and a one-row header; extra actions and the description moved into a ⋯ menu.
- Covers are no longer tinted, shared captions show once, wide screens list tracks in two columns.

## 1.7.8
- For you: DJ Set cards name the actual genre or artist, which stays until you refresh the shelf.

## 1.7.7
- For you: picks stay until you refresh them; a first visit opens it; unplayable DJ sets are hidden, with hints on unlocking shelves.
- Desktop titles no longer repeat the header; Discover and Download explain themselves; sources are named Similar listeners and Similar sound.

## 1.7.6
- Album card controls and actions moved to one module shared by Albums and For you.

## 1.7.5
- Desktop: opening a settings panel or other overlay no longer scrolls the page to the top.

## 1.7.4
- For you: restored the coloured source label above shelf titles; the refresh frequency stays removed.

## 1.7.3
- For you: removed the source and refresh line above each shelf title.

## 1.7.2
- For you Customize: fixed custom titles, subtitles and shelf settings losing edits made after the first autosave.

## 1.7.1
- For you: every card shelf (albums, artists, mixes) and DJ Sets shows all items; only track lists keep Show all/less.

## 1.7.0
- For you: desktop wheel snaps shelf by shelf, scroll position is kept, album shelves show all albums with Albums-tab card controls.
- Discover: the filter block no longer stays pinned while scrolling.

## 1.6.11
- For you (tablet/desktop): scroll restore now waits for late shelves to fill in; it stops when you scroll.
- Player add-to-playlist menus hide playlists ending in _instant or _automatic.

## 1.6.10
- For you (desktop): returning to the page restores its scroll position.
- Add to playlist menu: lists only regular Navidrome playlists confirmed by the server (new `static` flag on /api/playlists); never smart or local ones.

## 1.6.9
- Text Search: Ideas button with 20 random queries from the Mood Mixes generator. In both tabs Ideas shows the list, Ideas again refreshes it, and a search no longer discards it.

## 1.6.8
- Instant Playlist: new Ideas button clears the list and shows 20 random prompts (app/promptgen, 350 templates; artist prompts use your library). Picking one fills the box for editing.

## 1.6.7
- For you (phone): coming back to the page returns to the shelf you left.

## 1.6.6
- For you (phone): one shelf per screen between the header and the player, swipe up/down to snap; card shelves are a sideways carousel; shelf dots on the right edge.
- For you (phone): compact header, no subtitle, Customize is a glyph on the title line.

## 1.6.5
- For you: Backlog has the "Play only tracks never played (0 plays)" setting too (matters with "Most tracks were not played"). Recently Added already has it as "Exclude already played tracks".

## 1.6.4
- For you: ♥ Hearted Albums has a new setting, "Play only tracks never played (0 plays)": cards and Play/Shuffle queue only 0-play tracks, albums with none left are hidden.

## 1.6.3
- For you: Mood Mixes queries are now 2 to 4 words (feel, genre, instrument, sometimes a voice), e.g. "energetic rock guitar"; new Query source setting: Blackcoat word banks, AudioMuse suggested queries (/api/clap/top_queries) or Both.

## 1.6.2
- For you: DJ stations became DJ Sets: up to 5 sets per shelf, each a base, a twist and a ratio; own set builder; editor in Customize with prefab sets, delete and restore.

## 1.6.1
- For you: Instant mixes became Mood Mixes: random queries from word banks and your own genres, no time-of-day weighting, query shown on the card, arc mixes (calm, build, peak), each mix can be saved as an _instant playlist.

## 1.6.0
- For you: two categories (Algorithm, Collection), renamed shelves, removed Continue, Unheard Tracks, Deep Cuts and Discover; Global favorite definition with live count; Items up to 50 with a 5-item preview and totals; Play/Shuffle set the queue's shuffle.
- For you: Sounds Like (random seed, minimum tracks, tolerant name matching, 8 seeds); Unexpected Neighbors (seed option, genre taxonomy).

## 1.5.13
- For you: the shelf settings glyph sits in the top-right corner of each shelf header instead of on a line of its own.

## 1.5.12
- For you: each shelf header has a dimmed settings glyph that opens Customize with that shelf's settings expanded.

## 1.5.11
- For you > Customize: removing a shelf no longer asks for confirmation; the drawer keeps clear of the pinned side panel instead of opening under it.
- For you: default shelf subtitles rewritten in a concise technical style.

## 1.5.10
- For you > Customize: each shelf has an editable Subtitle (the line under its title, up to 160 characters); empty keeps the default.

## 1.5.9
- For you: no more play and queue buttons on cards, track rows and Continue; clicking the item plays it (replaces the queue), the text under an album or artist card opens its screen. Enter and Space work.
- For you: track rows hide a reason that every row shares.

## 1.5.8
- For you: the Sonic track shelves (Your sound, Because you love, Unexpected neighbors) show at most 5 tracks; a higher saved setting is lowered to 5.

## 1.5.7
- For you: round artist cards show the artist picture (the one the Artists tab uses) instead of an album cover; the cover is the fallback.

## 1.5.6
- For you > Customize: a shelf can be added more than once again. In "Add a shelf", the cards of shelves already on the page are dimmed and show a count (×2); their Add button stays active.

## 1.5.5
- For you: the play button on cards sits in the centre of the artwork.
- For you > Customize: a shelf that is already on the page is greyed in "Add a shelf" (it reads "Added") until it is removed.

## 1.5.4
- For you, phone: fixed the shelf header being about 240 px tall; it now sizes to its content (the subtitle is cut at two lines) and the stacked layout starts at the app's 700 px phone breakpoint.

## 1.5.3
- For you: new AudioMuse playlists shelf (the _automatic playlists). Its refresh starts AudioMuse clustering, with a progress bar and a note to be patient; the shelf settings set the automatic update frequency and hour.
- The automatic update is an entry in AudioMuse's own schedule, so it runs while Blackcoat is closed; other schedules are never touched.

## 1.5.2
- For you: redesigned shelf headers (category label, larger title, brighter subtitle, controls in one well) and a colour accent per shelf category; cards, rows, stations and mixes use it.
- For you: card rows run edge to edge so the first and last card keep the page gutter; track rows sit in a panel so their controls no longer touch the frame.

## 1.5.1
- For you: new Continue shelf (this device's queue and the rest of its last album), Loved albums (hearted) and Unheard tracks. A shelf's Show choice now sets how it is drawn.
- For you > Customize: drag the grip to reorder shelves (touch too); the up/down buttons stay.

## 1.5.0
- For you: a page of shelves built from your own library (DJ stations, instant mixes, dormant favorites, never played, your sound, sounds like, a Discover link). Customize adds, removes, orders and tunes them; the layout is saved on the server.
- Library: tracks carry their last-played date. Reload the library once to fill it in (dormant favorites needs it).

## 1.4.4
- Download: the instructions name the supported sites and link to the official yt-dlp list; the search box says "album link".
- Download queue: "Clear completed" sits in the Done header; removing a single download no longer asks for confirmation.
- Notifications: removed "Nothing is playing", queue/play-next confirmations, "Staged N fields", "Nothing to clear" and the genre choice confirmation. Errors stay.
- Phone menu: Albums before Artists. The AudioMuse AI tab is now Playlist Generator.
- Discover, AudioMuse: neighbours are cached on disk for 14 days, fetched 3 at a time with a 45 s limit, 12 per artist; at most 60 owned neighbours go on to ListenBrainz.

## 1.4.3
- Discover: instructions are styled on first display (the steps style moved to the global stylesheet); AudioMuse text and its 25-artist limit explained.
- Discover: Clear also empties the suggestions and returns to the instructions; the Deep cuts slider re-sorts the suggestions without a new search.

## 1.4.2
- Discover: nothing searches by itself. A Search button (or Enter) runs the request; the button turns amber when filters or settings changed since the last search. It opens on short instructions.
- Discover: Clear on the right of the "Based on" line resets the search, filters and preset; new search-box caption.

## 1.4.1
- Cycle keys: no remembered tab; the first press opens the group's first tab, presses within 2 s step on, a pause restarts the cycle.
- Settings > Keyboard: the × button now clears the binding.

## 1.4.0
- Desktop: the top tab control is gone. The hamburger (top left, Ctrl+B) opens the side panel, which can be pinned and pushes the page aside; the header names the current tab with its glyph.
- Side panel: Explore first, Library as Tracks, Albums, Artists; every entry shows its key. New keys: W For you, E Discover, X / Z / C cycle Explore / Library / Playlists tabs. Stop playback and its key are removed.

## 1.3.3
- Discover, AudioMuse AI: ListenBrainz similar artists of the artists AudioMuse finds are aggregated, owned artists removed; the Deep cuts slider applies.

## 1.3.2
- Discover: desktop shows all controls in one padded row; phones keep them in the Options menu, and the track count wraps.
- Discover: shorter three-position "Deep cuts:" slider.

## 1.3.1
- Discover: ListenBrainz / AudioMuse AI toggle, no longer combined; AudioMuse shows similar artists from your library (25 seed artists or fewer).
- Discover: Based on moved to Options, card Download buttons removed, tap "Sounds like" for the full list.

## 1.3.0
- Discover: Tracks-style header with all Tracks filters, Based on presets and slider; the filtered tracks choose the seed artists. Cards gain Download.
- Discover: AudioMuse neighbours are added for 25 artists or fewer; ListenBrainz alone otherwise.

## 1.2.0
- Download: the queue moved to a drawer (Queue button), grouped as Needs you, In progress and Done; identification uses plain wording.
- The folder to identify is now set in Settings > Downloads.

## 1.1.0
- Navigation: three main tabs, Library (Tracks, Artists, Albums), Explore (For you, Discover, Download) and Playlists (My Playlists, AudioMuse AI); desktop keeps Queue.
- Discover moved out of the Artists tab to Explore; For you is an empty page for now.

## 1.0.1
- Keys: N next, P previous, S Albums, D Artists. Blackcoat DJ is now the default and fallback DJ.
- Desktop Tracks: "Show genre tags" toggle in the View menu.

## 1.0.0
- Blackcoat DJ: Balanced removed; favorites (off, albums, artists, tracks) and Never Played are separate toggles that combine.
- Auto DJ settings are narrower on desktop.

## 0.135.1
- The notification after an import now says Navidrome auto-scan is off (not Auto ID) and where to turn it on.

## 0.135.0
- Phone: search, selection, filter, playlist and device button rows stay on one line; several text buttons are now glyphs.

## 0.134.0
- Keys: P next track, A Tracks, D Albums, F Playlists, G Downloads, H AudioMuse (new); custom bindings are kept.
- Artist and album screens: ListenBrainz link; Last.fm, MusicBrainz and ListenBrainz glyphs are now monochrome white.

## 0.133.4
- Docker: removed the tray launcher and pystray; error messages no longer mention setup.bat.

## 0.133.3
- Docker: removed the old Windows launchers (Blackcoat.bat, Blackcoat_Console.bat, setup.bat, update_ytdlp.bat).

## 0.133.2
- Docs: README with Docker install, addresses, daily use and backup.

## 0.133.1
- Docker: fix AudioMuse failing on first start (it now waits for its database, and the worker for the web service).

## 0.133.0
- Docker: first-run setup through Blackcoat-Docker.bat (folders, Beets configs, Navidrome account, AudioMuse).

## 0.132.0
- AudioMuse: Docker-only automatic Navidrome integration and one-time catalogue alignment.

## 0.131.0
- Discover cards: no buttons; the picture opens the artist details (also for artists you do not own), a block glyph on it hides the artist.

## 0.130.0
- Fix: Discover failed with â€œ[object Object]â€ (the server rejected the empty `hidden` parameter).

## 0.129.0
- Discover: loading state, clear messages (missing ids, ListenBrainz errors) with Retry, Whole library source, automatic fallback when few artists have plays.

## 0.128.0
- Discover: progress bar while the ListenBrainz data is fetched.

## 0.127.0
- Discover: listener counts from ListenBrainz (shown on cards); Deep cuts now also favours artists with fewer listeners. Needs a user token.

## 0.126.0
- Artists: new Discover mode (Library | Discover). Artists you do not own, ranked across your listening from ListenBrainz; Based on, Genre, Familiar â†” Deep cuts, Hide.

## 0.125.0
- Similar artists: only close matches are kept (at least 30% of the best score, 10 per row at most).

## 0.124.0
- Artist page: similar artists in two rows, â€œIn your libraryâ€ and â€œNot in your libraryâ€ (ListenBrainz; click to find in Downloads).

## 0.123.0
- Albums and Artists â€œQueue allâ€ appends directly, with no Append / Clear choice.

## 0.122.0
- Removed the replace-the-queue prompts: Add appends, Play replaces; same for device transfer and Auto DJ.

## 0.121.0
- Queue stats: caption renamed to â€œQueued Objectsâ€; fully played entries are no longer listed.

## 0.120.0
- Player: artist banner shown at full width, centred vertically. AudioMuse menu reordered; Similar Songs is the default.

## 0.119.0
- Queue stats: â€œAddedâ€ and entry names use the same font and size as â€œTotal tracksâ€; names stay white.

## 0.118.0
- Queue stats: removing an added entry no longer asks for confirmation.

## 0.117.0
- Queue stats: added entries are listed there, each with a Ã— that removes its tracks from the queue.

## 0.116.0
- Queue: keeps what was added (tracks, albums, artists, playlists, track filters, AudioMuse) and lists it in the queue panel.

## 0.115.0
- AudioMuse: history list closes on an outside tap; â†µ glyph doubled in size.

## 0.114.0
- AudioMuse: â†µ run button; ? and Ã— inside the input boxes (Ã— also clears the toolâ€™s results). Shorter help pages.

## 0.113.0
- AudioMuse help: a page for every tool; tapping an example query puts it in the box.

## 0.112.0
- AudioMuse tab: a ? button opens a help page for Text Search and for Instant Playlist.

## 0.111.0
- AudioMuse tab, Similar Artists: Play and Add to queue pick random songs from the seed and similar artists (count set in the menu).

## 0.110.0
- Playlists tab (phone): fixed the page being wider than the screen, which cut off the floating player.

## 0.109.0
- Playlists tab: collapsible Static, Smart, AudioMuse instant and AudioMuse automatic sections; suffixes hidden from names.

## 0.108.0
- AudioMuse tab: Ã— on each history entry (or the Delete key) removes it.

## 0.107.0
- AudioMuse tab: Instant Playlist (describe a playlist; needs an AI provider set in AudioMuse).

## 0.106.0
- AudioMuse tab: per-tool history (last 20) under an empty input; song and artist search returns up to 50, scrollable.

## 0.105.0
- AudioMuse tab: Tracks-style toolbar with one input box and a settings menu; page header removed.
- AudioMuse tab: "Save as playlist" for generated tracks.

## 0.104.0
- Auto DJ: "Songs per refill" setting (5 to 50) for start and refill, all DJs.

## 0.103.0
- Auto DJ: new AudioMuse DJ option (similar by sound), shown when AudioMuse is running.
- Auto DJ settings: Blackcoat DJ controls only appear when it is selected.

## 0.102.0
- AudioMuse tab: Song Alchemy (mix "more like" and "less like" songs and artists into a track list).

## 0.101.0
- AudioMuse tab: Similar Artists (artist cards: open, play, queue, play next).

## 0.100.0
- AudioMuse tab: Song Path (a gradual route between two songs; play, queue or add to playlist).

## 0.99.0
- AudioMuse tab: Text Search (describe the sound; needs CLAP enabled in AudioMuse).

## 0.98.0
- AudioMuse tab: Similar Songs (library song search or the playing track; same result actions as Sonic Fingerprint).

## 0.97.0
- AudioMuse tab: Sonic Fingerprint (25/50/100 tracks; play, shuffle, queue, add to playlist). New AudioMuse API token setting.

## 0.96.1
- Full screen view: the lyrics gear now opens the Lyrics screen (all controls, live sync) instead of a floating menu.

## 0.96.0
- Full screen view: new "Lyrics settings" gear (timing, edit, find again, save, remove; plain lyrics now shown); lyric lines no longer seek. Player lyrics glyphs removed.
- Player: four-corner full screen glyph; Auto DJ moved to the top cluster and now (after confirming) starts a new queue from the playing track.

## 0.95.0
- AudioMuse-AI module prototype: detected at startup (retried for 5 minutes); its tab and routes exist only when it answers. Placeholder view shows the detection result.

## 0.94.7
- Last.fm and MusicBrainz links on album and artist pages are now their logos (inline SVG).

## 0.94.6
- Artist page: Last.fm and MusicBrainz links now shown under the name (the old buttons never fit the cover's tray).

## 0.94.5
- Album and artist pages always link to Last.fm and MusicBrainz (direct when known, otherwise by name / search).

## 0.94.4
- Queue ledger rows made larger: more padding, bigger text, thicker progress bar.

## 0.94.3
- Download queue is now a horizontal ledger (one row per download, no cover). Search results stay as cards.

## 0.94.2
- Download cards show the album cover: read from the link (or the album search) and stored with the job.

## 0.94.1
- Download cards show one status chip (download phase, then the beets state) instead of three steps.

## 0.94.0
- Downloads tab redesigned like Albums: search bar (artist or YouTube Music link), album cards with a download arrow, queue as cards with Download / Identify / Library steps. beets controls and folders moved into a Beets popover.

## 0.93.0
- Settings, Beets tab: button to add the library to your MusicBrainz collection (beet mbupdate).

## 0.92.1
- Auto DJ never queues tracks rated 1 or 2 stars.

## 0.92.0
- Visualizer: artist and album captions link to their detail pages.

## 0.91.0
- Auto DJ: year scores 100% up to one year apart, down to 20% at five.
- Strength and similarity weights are now 0-100 sliders.

## 0.90.0
- Auto DJ settings panel on the queue: DJ, preference, strength and similarity weights, applied at once.
- Removed the Auto DJ choices from Settings.

## 0.89.0
- New Blackcoat DJ (genre, artist, label, year, country) with Balanced, Favorites and Discover preferences.
- Queue shows why each track was picked; choose the DJ in Settings.

## 0.88.0
- Auto DJ: seeds from the end of the queue, anchored to hand-picked tracks, one track per artist per batch.
- Thin similarity now falls back to same artist, then genre, then random.

## 0.87.1
- Artist pictures: fall back to the artist's folder in the library root when tracks span several folders.

## 0.87.0
- Visualizer: dim toggle removed; bottom band always dimmed, whole screen with lyrics.
- Spectrum width follows the track info block.

## 0.86.1
- Visualizer: track info no longer wraps and may overlap the spectrum; 70/30 horizontal split.

## 0.86.0
- Visualizer: added a Dim background toggle; new icon for Next preset.

## 0.85.2
- Visualizer: lyrics anchored left above the track info; spectrum is as tall as the info block.

## 0.85.1
- Visualizer: cover and track info on the left, spectrum on the right with lyrics above it.

## 0.85.0
- Visualizer: hidden controls collapse fully, spectrum fits the cover/info block, no slideshow dim with lyrics on.
- Wider range of squarish pictures pans top to centre; lyrics need real timestamps.

## 0.85.0
- Visualizer: info block and spectrum on the right, timed lyrics only (left), player collapses to a progress line.
- Slideshow: no extra dimming with lyrics; squarish pictures pan from top to centre.

## 0.84.1
- Artist Pictures section shows portraits, backgrounds, logos and banners, grouped by type.

## 0.84.0
- Artist page: get pictures from Fanart.tv into the artist folder (API key in Settings).
- Several logos and banners are supported; one is shown at random.

## 0.83.1

### Changed
- "Not in your library": amber download arrow on the cover instead of a button; one-line "Album (year)" caption like the Albums section.

## 0.83.0

### Added
- Artist screen: "Not in your library" lists the artist's missing albums from YouTube Music, each with a Download button.

## 0.82.2

### Added
- Track details, Advanced / MusicBrainz: the ListenBrainz listener count used by the popularity sort (while that feature is on).

## 0.82.1

### Added
- Visualizer: play count under the country line, with working stars and heart beside it (same saving as the player bar).

## 0.82.0

### Added
- Popularity from ListenBrainz (opt-in, Settings): sort the Library by Popularity and sort Up next by it (button in the queue). Counts listeners per track by MusicBrainz recording id, cached; reload the library once to read the ids.

## 0.81.12

### Added
- Albums and Artists tabs: "Save as playlist" in the filter ribbon saves the current search and filters as a smart playlist of the matching tracks.

## 0.81.11

### Fixed
- A smart playlist whose only rule was Country or Area could not be saved. It is now saved as the artists in the library that match at that moment (Navidrome has no such field), and the rule is kept in the local copy.

## 0.81.10

### Added
- Reload button back in the header, next to Settings. It runs the same library reload as Settings > General and shows progress on both.

## 0.81.9

### Fixed
- The Last.fm key field called the key free. Since 1 December 2026 Last.fm only accepts keys whose account has Last.fm Pro; the hint now says so.

## 0.81.8

### Fixed
- The header showed "Version unknown": the VERSION file had been left empty by the 0.81.5 to 0.81.7 packages. Restored.

## 0.81.7

### Added
- Album descriptions from Last.fm when Navidrome has none: asked by artist and title, edition tags like "(Deluxe Edition)" dropped, cached. Needs a Last.fm API key in Settings; `tools/lastfm_selftest.py`.

## 0.81.6

### Fixed
- Next track sometimes took seconds: the server fetched Auto DJ suggestions from Navidrome before answering the skip. The top-up now runs in the background, and the Next button, keybind and lock screen take the same quick path as a track ending.

### Added
- `tools/queue_refill_selftest.py`.

## 0.81.5

### Changed
- Visualizer: one layout with or without lyrics. Info block at the bottom (cover on the left, as tall as the title / artist / album / country lines); lyrics fill the space above it.

## 0.81.4

### Changed
- Visualizer with lyrics: the cover is the same size as without lyrics (30% of the smaller screen side, 140 to 340 px), in one left column above the text lines.

## 0.81.2

### Changed
- Visualizer slideshow: pictures are pinned to the top of the screen and zoom from the top edge, so squarer pictures no longer crop their top.

## 0.81.1

### Changed
- Visualizer: lines are now track title, artist, Album (yyyy), then flag, country and area; the "Track n" caption is gone. Play/pause is the app's standard square button.

## 0.81.0

### Added
- Settings > Appearance > Visualizer: visual, Milkdrop preset interval, frame rate, artist pictures, artist logo, lyrics over the visualizer and "Reduce flashing and motion" (follows the system setting until changed). Device-local, applied at once.
- Visualizer: focus moves into the screen and back, Tab stays inside, track changes are announced, the seek bar and the current lyric line report their state to screen readers.

## 0.80.0

### Added
- Visualizer: the backdrop is a slideshow of the artist's folder pictures (everything except logo.png and banner.png), cross-fading with a slow zoom; the artist's logo.png sits top left. Without pictures the blurred cover stays.
- Visualizer: Milkdrop visual (Butterchurn 2.6.7 with 100 presets, bundled, loaded on first use). New preset on every track change and every 40 s; button or `b` for the next one. Needs WebGL2 and the audio tap, so not on Android; not offered with reduced motion.

## 0.79.0

### Added
- Visualizer: audio-reactive Spectrum visual (log-spaced bars coloured from the cover, bass pulse on cover and backdrop) next to the Ambient backdrop. Visual button and `shift+v` switch; the choice is kept per device. Frame cap 30 on touch devices, with reduced motion or with transparency effects off.

### Changed
- The Web Audio graph can be built for the visualizer while loudness normalization is off (unity gain, pass-through). Not on Android unless the graph already exists, so playback with the screen off is unaffected; there the Visualizer stays Ambient.

## 0.78.0

### Added
- Visualizer (full-screen Now Playing): cover, album and year, track number and title, artist with the album artist's flag, country and area, transport and seek, browser full screen, screen wake lock. Open with the new player button or `v`; Esc, the close button or Back closes it.
- Lyrics over the visualizer: the `l` key or the Lyrics button toggles a synced lyrics layer (click a line to seek; no timing controls).

## 0.77.3

### Changed
- Settings: "Audio files to include"; Navidrome auto-scan fields now have labels above the inputs (address, path to navidrome.db, user name, password); the library-cache hint is removed.

### Fixed
- Loudness measuring: the ffmpeg command uses an explicit input and output graph, files remembered as unmeasurable by earlier versions are retried once, and the Settings status shows the reason a file failed.

## 0.77.2

### Changed
- Shorter captions across Settings, dialogs, the tag drawer, Downloads, Devices, lyrics and toasts; repeated "this device only" notes replaced by one line per tab.

## 0.77.1

### Changed
- New tab glyphs in the header, menu tray and phone tab bar: Tracks (note), Albums (sleeve with disc), Artists (bust), Playlists (list with note), Downloads (tray arrow). One grid, one 2px stroke.

## 0.77.0

### Added
- Albums: select albums, then Edit genres opens the Tracks tab's tag drawer (Add / Remove genre pills) for every track of those albums. Edits stage like in Tracks; a pending-changes bar with Discard and Write to files shows under the selection line.

## 0.76.2

### Changed
- Header tabs (desktop) have square corners, track and buttons alike.
- The Library tab is now called Tracks (header, menu tray and phone tab bar).

## 0.76.1

### Changed
- Settings tabs: when tabs are cut off (phones), an amber arrow and an edge fade mark the hidden side, the strip gives a small peek on first open, and selecting a tab scrolls it fully into view.

## 0.76.0

### Changed
- Header redesign: tabs sit in a capsule with the active section as a lit amber pill, round Settings and menu buttons, a teal downloads pill, a centred layout and an amber glow under the header. Your logo and tab icons are unchanged.
- The header is 72px tall (the meter strip is now a 2px edge on top). Also fixes the Settings, menu and downloads buttons losing their spacing on desktop in 0.75.0.

## 0.75.0

### Changed
- Icons: every icon is an SVG from one shared set (`GM.ui.icons`, listed in the Style guide); text characters are gone. Repeat and Queue no longer share a glyph with Reload and the header menu.
- Settings tabs: General, Playback (loudness, now-playing toast), Appearance (transparency, mobile player), Downloads, Devices, Beets, Keyboard. The UI and Debug tabs are gone; the discovery thresholds moved to General.
- "Reload library cache" moved from the header to Settings > General. Genre Rules opens from a new Rules button beside Genres in the Library toolbar.
- Writing tags reads as one flow: Edit tags, Stage changes (was "Save tag changes"), Write to files (was "Commit"). Messages and docs follow.
- The random filter suggestion reads "Generate random filter" and uses the shuffle icon.

## 0.74.4

### Changed
- The app is now called Blackcoat (title, header, web manifest, tray, launchers `Blackcoat.bat` / `Blackcoat_Console.bat`, README), with a new logo and regenerated icons. Settings, data and `GENRE_MANAGER_*` environment variables are unchanged; an existing "Start with Windows" entry keeps working and is replaced by `Blackcoat.vbs` the next time it is toggled.

## 0.74.3

### Fixed
- Album titles no longer show the album comment tag (MUSICBRAINZ ALBUM COMMENT): "Rage Against the Machine (BMG club edition) (1996)" reads "Rage Against the Machine (1996)". The album name is the stored tag; the comment is ignored.

## 0.74.2

### Fixed
- "Add to playlist" in the floating player (and the phone dock): the glyph is in the top-right glyph cluster, between the lyrics glyph and the play count, and no longer at the bottom or in the header. The full desktop bar keeps its button where it was.

## 0.74.1

### Changed
- Toasts: a Beets import now names the albums it added ("Album (yyyy)" over the artist), and the "Library updated" toast that follows shows each new album with its cover. Phones get the same albums as plain lines.
- Player background: the artist's logo or banner (one of the two at random for each track) from the artist's folder; the album cover as before when the artist has neither. The small picture in the bar stays the cover.
- Artist and album details: the background is a random picture from the artist's folder (not the logo, banner or clear art), no longer tied to the picture in the frame.

### Fixed
- The volume indicator now shows on every Up/Down/wheel/mute change, including in the floating dock and the collapsed player (it was skipped there).
- The "Add to playlist" glyph is gone from the dock (the floating player panel and the phone) and sits in the header at every width.

## 0.74.0

### Changed
- Toasts (desktop): every in-app toast is now a card like the now-playing toast: amber accent bar, a small kicker saying where it comes from (Library, Beets, Downloads, Playlists...), a title in Barlow Condensed and a detail line in IBM Plex Mono, at the bottom right above the player. Library updates and Beets / Identify / NO MATCH messages have their own titles. The phone keeps its single-line pill.
- The now-playing toast over games: accent changed from teal to the app's amber; fonts are the Queue tab's captions (track in Barlow Condensed Bold, artist and album in IBM Plex Mono), shipped in app/assets/fonts.
- Playlists: a new Rename button (title and subtitle) on your own playlists, next to Edit rules. The subtitle is the playlist's comment.
- Album names are shown without their pressing ("Discovery (2001 UK Pressing)", "[1st Pressing]", "- Japanese Pressing" read "Discovery") in the player, album details, albums grid, artist details, lists, queue, media session and the toast. Other edition words are kept; the stored name is untouched.

## 0.73.0

### Added
- Loudness normalization: album mode. An album can keep its own loudness differences: it gets one gain (from the album's loudness, computed from its tracks' measurements, weighted by length) instead of every track being pulled to the same level. Settings > Debug: Track / Album / Auto (default). Auto uses the album gain while an album plays in order. Until every track of the album is measured, each track is levelled on its own and the missing ones are measured in the background. Tracks measured before this version are measured with an assumed length for the weighting.

## 0.72.1

### Added
- Settings > Debug: "Measure the whole library in the background". Measures every track's loudness once (one file at a time, low priority, stoppable), so the volume is right even the first time a track plays. Starts 90 seconds after each app start when switched on and only does what is new. Shows progress and a Measure now / Stop button. Files that cannot be measured are remembered and not retried until they change.

## 0.72.0

### Changed
- Loudness normalization rebuilt. Each track is measured once by the server (EBU R128 with ffmpeg, kept in data/loudness.db) and played at a fixed gain from its first second, instead of a live meter that only reacted after the music had started. The next three queue tracks are measured ahead of time. A fast limiter replaces the 3:1 compressor. Range is -24 to +12 dB (was +-8). New Settings > Debug: target loudness (default -16 LUFS). Without ffmpeg the older live meter is used.

## 0.71.3

### Changed
- Player, desktop: the "Add to playlist" glyph moved from the player bar to the top-right corner of the header (next to reload), shown while a track is loaded. The phone dock keeps its own.

## 0.71.2

### Added
- Player: click or drag on the thin progress line to jump to that position: the line along the bottom of the collapsed player (desktop) and the dock's progress line (phone, with a taller touch area). The audio jumps once, on release.
- Volume: a small level indicator appears for a moment when the volume changes by key or wheel while the volume bar is hidden (collapsed player, desktop).

## 0.71.1

### Changed
- Volume, desktop: an always-visible volume bar with the percentage next to the speaker button (which mutes). Finer control: the Up and Down keys move 2 steps, new Shift+Up and Shift+Down move 1, and the mouse wheel over the bar works too (Shift for 1). The volume curve is now squared, so the quiet end is not crowded. The level is remembered between sessions. The phone keeps its popup.

## 0.71.0

### Added
- Settings > UI: "Now playing toast over games (this PC)" (Windows). When a track starts, a small window with the cover, title, album (year) and artist shows in the bottom-right corner for 5 seconds, above other windows and without taking focus. Works over windowed and borderless games; an exclusive full-screen game hides it. Includes a test button.

## 0.70.99

### Fixed
- Downloads, Beets â‹¯ menu: its text no longer runs past the window on phones; the menu now fits the screen and wraps.

## 0.70.98

### Changed
- Downloads tab redesigned: a side column with an Add card (album search, link, save folder) and a Beets card (status, Waiting and No match counts, actions), and the queue as the main column. One column on narrow screens.
- NO MATCH: when all tracks have left a folder (moved to the library, matched, or deleted), the folder is deleted with whatever else it holds (lyrics, covers), and so are parent folders left without tracks. Folders that never held tracks are not touched.

## 0.70.97

### Added
- Setup: the optional beets step also installs the beatport4 and filetote plugins, and offers a starter beets config (`data/beets_config.starter.yaml`) when none exists. It is never overwritten. chroma is not installed.

## 0.70.96

### Fixed
- Downloads album search: every row now shows a cover. Covers load right away, try a smaller image when one fails, and a note glyph stands in when none loads.

## 0.70.95

### Changed
- Downloads album search: the artist chips are gone (the best match is listed, under its name); albums already in the library carry an "In library" marker, or "Similar in library" when only the edition or spelling differs.

## 0.70.94

### Added
- Downloads: a search bar above the link box (prototype). Type an artist, and the best match's albums, EPs and singles are listed; other matches are chips above the list. Clicking an album puts its link in the box, ready for Add. Uses the new `ytmusicapi` package (run setup.bat again).

## 0.70.93

### Changed
- README: detailed install steps, including how to restart the Navidrome Windows service, how to restart Genre Manager, and a longer Trouble section.
- New `README.fr.md`, the French version of the README.

## 0.70.92

### Changed
- The selection ends when its edit is saved: Library "Commit" (genres and tags) and Artists "Set country" clear it on success. A partly failed commit narrows the selection to the tracks that failed; a failed save keeps it.

## 0.70.91

### Added
- Albums and Artists tabs: a "Card size" slider in the View menu (130-280 px, double-click for the default) resizes the cards live; each tab remembers its own size.

## 0.70.90

### Changed
- Artist and album captions are the app's mono in the plain text colour (no amber / green): details-screen subtitles, the artist and album screens' cards, the Albums and Artists cards, and the caption under the queue art.
- Add to queue / Play next buttons and the queue panel's Shuffle now come from `GM.controls` (`queueAction`, `queueButtonHTML`, `shuffleButton`); `tools/check_controls.py` passes again. Picture-viewer chevrons are sized from `--icon-btn`.

## 0.70.89

### Fixed
- Albums / Artists tabs and the artist screen's album cards: a favourite or rating that Navidrome refused used to snap back with no message. A toast now gives the reason, the server logs it with the album id, and a star that timed out is retried once.
- The new queue buttons on the tab cards sit a little lower, clear of the heart on the narrowest cards.

## 0.70.88

### Added
- Artist screen: clicking a picture (the main one, or a tile under Pictures) opens it full screen. Left / right chevrons and the Left / Right arrow keys browse the artist's pictures; Esc closes. This replaces the small dialog.
- Album screen: clicking the cover shows it full screen.
- Albums and Artists tabs: each card has "Add to queue" and "Insert in queue (play next)" buttons to the right of the play button, as on the album cards of the artist screen.

## 0.70.87

### Changed
- Lyrics screen: the lyrics scroll in their own frame, so the cover stays in place. Desktop: the buttons sit under the cover. Phone: no cover; the buttons are a ribbon under the header. Artist and album are in the app's mono font, white instead of amber.
- The screen always shows the playing track: when the track changes, its lyrics load and start at the top.

### Added
- Key "l" (Settings â†’ Keyboard, "Open / close Lyrics") opens and closes the lyrics screen.

### Fixed
- "Couldn't load these details" on the first load of the lyrics screen: it was rebuilt before the player had its track, and the lyrics request was not retried. It now waits for the track, retries, and shows a "Try again" button if it still fails.

## 0.70.86

### Changed
- Lyrics is now a detail screen like Album and Artist: same header and back button, the cover with its blurred background, title and "artist Â· album", the small glyph buttons under the cover (edit, find again, save, library, remove), and the app's own player at the bottom. The custom full-screen layout, its own transport and the status caption are gone. The timing control sits under the title; "look up automatically" moved into the library dialog. The screen repaints when the track changes.

## 0.70.85

### Fixed
- Lyrics button was out of sight: it was only in the player's "more" menu, which the dock does not show. The dock now has a Lyrics icon (speech bubble) between the gear and the rating, on phone and desktop. The lyrics screen background is fully opaque.

## 0.70.84

### Added
- Lyrics with time codes: full-screen view (player Lyrics button; "â‹®" tray on the phone). The current line is highlighted from the audio, the view follows it until you scroll, tapping a line seeks, and the timing can be shifted per track (Â±0.5 s). Unsynced lyrics show as plain text.
- Sources in order: `.lrc`/`.txt` file next to the audio, Navidrome, cache, LRCLIB (artist, title, album and duration are sent). A synced LRCLIB match within 2 s of the file's length is saved as a `.lrc` beside the audio; plain-only matches are saved on request. Fetching automatically can be turned off in the lyrics menu.
- Edit lyrics: paste text or LRC, or sync plain lyrics by tapping while the song plays. Library coverage and "Fetch missing" (one request per second, stoppable) in the lyrics menu.

## 0.70.83

### Added
- Downloads: "No match folderâ€¦" replaces Review unmatched. Browse the NO MATCH folder; per folder: Move into `<music folder>/<Artist>/<Album>` (names editable; added to beets in place, no matching), Match with beets (that folder only) or Delete (permanent). An existing destination offers Merge, Overwrite, Rename or Cancel and lists its files.
- Downloads: the review dialog checks the library (and the music folder) for the same album or single and lists the existing files. A duplicate offers Cancel or Download and overwrite (also Download anyway when the names only look alike). Overwrite keeps the old files aside until the new download has imported, then deletes them; if it does not import they are put back.

### Fixed
- Clear finished left most of the list in place. It now also clears downloads imported as they were and those set aside in NO MATCH, says how many it cleared, and refreshes the list from the server.

## 0.70.82

### Added
- QuÃ©bec (`CA-QC`) and Scotland (`GB-SCT`) in the country list, with their flags, for the Set country dialog, filters and sorts.
- Play count sort in the Albums and Artists tabs (total plays of their tracks).

### Fixed
- Playlist picture dialog: with many pictures in the folder the tiles overlapped vertically. Tiles are fixed-size squares now and the list scrolls inside the dialog.

## 0.70.81

### Fixed
- Phone player: the open five-star strip no longer sits under the heart; the heart, play count and gear hide while it is open, so 5 stars can be tapped.
- Artists: the "Unknown" caption pointed to an Actions menu that no longer exists. It now points to the selection bar, which has a new Country button (sets country and area of the selected artists).

### Changed
- The release zip now includes `docs/` and `tools/`.

## 0.70.80

### Added
- Playlists tab: Reorder button (header). Drag the cards, or use the arrow keys on a focused card; the order is saved (`data/playlist_order.json`). "Sort by name" returns to the default.
- Playlists tab: picture button at the top right of each card (hover; first tap on touch), same Albums rules as the other card controls.
- Picture dialog: browse the image folder's subfolders (breadcrumb and folder tiles). Pictures saved from an address or a device go into the folder being viewed.

## 0.70.79

### Changed
- All files the app writes now live in one `data/` folder (settings, queues, rules, artist origins, playlist copies and pictures, download history, cookies, backups, logs). Files from older versions are moved there automatically at first start; never overwriting.
- The program zip no longer contains `data/` content other than `config.example.json`, so updating keeps your settings.

### Removed
- Package cleanup: unused `static/js/combos.js`, `commands.txt`, caches and old logs. `docs/` and `tools/` ship in a separate extras zip.

## 0.70.78

### Changed
- Playlists tab: the horizontal tray is now a grid of the Albums tab's own cards (hover dim, centred play button, touch reveal). The play button plays the playlist; a click on the card opens its details under the grid and scrolls them into view.

## 0.70.77

### Added
- Playlist pictures: the picture button in the Playlists header takes an image address (saved into the image folder), a file from this device (copied there), or a picture already in the folder. The folder can be changed in the same dialog; Remove goes back to the generated cover.
- The picture is also sent to Navidrome when it accepts uploads (0.61+; unverified endpoint, shows here either way). Local copies can have one too.

## 0.70.76

### Added
- Playlists tab: local copies (smart playlists with Country / Area rules) appear as tiles with a "local" badge. They open with their full rules and the tracks those match; Edit rules saves to the Navidrome playlist and the copy, and the copy can be deleted.

## 0.70.75

### Added
- Playlists can now be created as regular (standard) playlists: the Add-to-playlist picker has a "+ New playlistâ€¦" row, and the Library selection ribbon has a Playlist button (add to one, or create a new one from the selection).
- Save as smart playlist: "Also save a standard playlist" adds a regular playlist with the tracks that match now (limit applied).
- Rules Navidrome cannot keep (Country, Area, or rules it refuses) are saved in full to `local_playlists/` on the server machine, and a prompt says where. `GET /api/playlists/local` lists them.

### Fixed
- Adding to a manual playlist: the duplicate check and the add now run under one lock per playlist, so simultaneous adds cannot create duplicates; large adds go in chunks of 100. New playlists drop repeated tracks too.

### Changed
- New tools/playlists_selftest.py covers duplicates, regular creation, the standard copy and local copies.

## 0.70.74

### Fixed
- A missing logo.png no longer shows a broken-image icon in the header and as the Close button of detail screens; an amber tag mark stands in.
- Phone: the Library search hint was cut off (â€œSearch or add a filteâ€), the filter â–¾ button showed with no filters, the player showed a bare â€œâ€”â€ with live rating and favourite buttons, and the 0:00 time was 10 px.

### Changed
- Phone: row â‹¯, pagination, player buttons, pull-up tab, drag handle and compact text buttons answer taps in at least 36 px (the look is unchanged). Idle player says â€œNothing playingâ€ with rating and favourite switched off.
- Artists notice says â€œ20 of 20 artists have no MusicBrainz idâ€ instead of â€œ20 have noâ€¦â€.
- New tools/ui_audit.mjs: checks broken images, unnamed controls, tiny text, cut-off hints and tap areas in a headless phone browser (needs puppeteer-core and @sparticuz/chromium in tools/).

## 0.70.73

### Fixed
- Start-up: the Library shows â€œLoading the libraryâ€¦â€ (and retries) instead of a red error while the library is first read, and no â€œ50,000 new tracksâ€ toast appears when it finishes.

### Changed
- Albums and Artists lists are built once per library state, not on every page flip (about 50 ms to 2 ms at 50k tracks). Saving many edited tracks patches the cache in one pass (344 ms to 4 ms for 500).

## 0.70.72

### Changed
- Start-up: the app answers at once and the library loads in the background (the Library says it is loading, then fills in by itself). Albums are read 6 at a time instead of one by one.
- Search: each track's searchable text is prepared once when the library loads, so typing no longer re-folds every title (100k tracks: 399 ms to 46 ms per search).
- Player: the progress bars and elapsed time are not repainted while the page is hidden, and the dock's line no longer re-runs the whole dock update four times a second.
- Devices that ask for reduced transparency get the solid panels (the same as Settings > Debug > Disable transparency effects).

## 0.70.71

### Changed
- Queue: changes are kept in memory and written to disk half a second later (shutdown flushes), and the state sent to devices is smaller. On a 2000-track queue a skip takes 0.7 ms instead of 24 ms.
- Queue panel: the list is updated in place, so a skip removes one row instead of rebuilding every row (twice: the hidden inline list was rebuilt too).

## 0.70.70

### Changed
- Page load: scripts and stylesheets are fetched with a version in the URL and cached for a year, so a repeat visit makes no requests for them. They still update the moment any file changes.
- HTML, CSS, JS, JSON and SVG are gzip-compressed (JS and CSS together: 912 KB to 277 KB). Audio, cover art and Range requests are never compressed.

## 0.70.69

### Changed
- Library table: changing page, sort or filter keeps the current rows on screen (dimmed only if the answer takes over 150 ms) instead of flashing "Loadingâ€¦", then returns to the first row.
- Row clicks (select, â‹¯ menu, play, genre chip) use one listener on the table instead of ~7 per row, re-attached on every render.

## 0.70.68

### Changed
- Library list: the filtered and sorted result is kept per query until the library changes (or 30 s), so paging, Select all and Queue all no longer re-scan and re-sort every track. 50k tracks: page 2 in 0.1 ms instead of 140 ms.
- The Add-genre list is fetched once and again only after a reload, commit or settings save, not on every page, sort or filter change. `/api/genres` is kept until the library changes.

## 0.70.67

### Added
- Settings > Devices: name this device, see every device's queue (tracks upcoming, what is playing, online or last used), and move a queue between devices: "Send mine here" / "Bring theirs here" (replace, play next or add), plus Remove for offline devices. A new device names itself from its browser.

## 0.70.66

### Added
- Every device now has its own queue, Auto DJ and shuffle (one file per device in `queue_sessions/`). The id is kept in the browser's localStorage and sent as `X-Client-Id` / `?client_id=`; the first device to connect adopts the old `queue.json`. Sessions idle for 30 days are deleted (50 at most).

## 0.70.65

### Fixed
- Desktop floating player: the play button now sits between previous and next in the dock (it was placed off the panel's bottom-right corner, and missing when unfolded). Like the phone, it is part of the button row that folds away when idle.

## 0.70.64

### Changed
- Desktop player: replaced by the phone's player panel, floating at the bottom centre on every tab. Same dock buttons and the same auto-hide (folds after a few seconds, a click on it unfolds it; Settings > UI auto minimize still applies). The expanded Now Playing bar is gone on desktop.

## 0.70.63

### Changed
- Queue tab (desktop): the slideshow is the full width of the left column at one fixed height (300px), whatever the window size.

## 0.70.62

### Changed
- Queue tab (desktop): Up next moved to the right column; the left column keeps stats, album art and genres. The player is the standard floating bar again, no longer a panel. Album and artist screens are full-screen again on this tab.

## 0.70.61

### Changed
- Queue tab (desktop): the left column is now the phone's player drawer in Mode 3 (stats, album art, genres, up next, player), with the player bar docked in it. The old art/stats/list frames are gone; the right column is reserved and empty. Drawer CSS is shared with the phone (`.queue-tray` in shell.css), desktop-only rules are in `css/views/queue.css`.
- Album details (desktop): same centred single column as the artist screen and the phone (caption lines under the cover, full track list). On the Queue tab, album and artist screens open beside the column so the player stays usable.

## 0.70.60

### Fixed
- Player gone for good after widening the window from phone to desktop width: the drawer's teardown removed the drawer before moving the player bar out, so the bar was lost (and the way back to phone width threw an error). The bar is now moved out first and found even from a detached drawer.

## 0.70.59

### Added
- Shareable package: `setup.bat` (private .venv, packages, optional ffmpeg and beets), venv-aware launchers, `update_ytdlp.bat`, `README.md` (installing Navidrome, ffmpeg, yt-dlp, beets), bounded dependency versions.
- Settings > General: "Setup check" (music folder, Navidrome login and database, yt-dlp, ffmpeg, beets) via `GET /api/settings/setup-check`. Settings opens by itself on a first run.
- A fresh install logs one line instead of a traceback when Navidrome is not configured.

## 0.70.58

### Removed
- The "..." actions button (and its menu, handlers and styles) from the multi-selection ribbon of the Library, Albums and Artists tabs.

### Fixed
- Mobile player gone after its X (or a media Stop key): the drawer tab, the Q key and the gear now bring the bar back, and the Stop key only pauses.

## 0.70.57

### Added
- Settings > UI: "Mobile player: auto minimize" (device-local). Off keeps the player's button row always visible.
- Drawer, Mode 2: a folded slideshow carries an unfold chevron at its picture's top left.

### Fixed
- Mobile player: the tap that unfolds the player no longer triggers the artist or album link that slides under the finger.

## 0.70.56

### Changed
- Artists tab: Shift+A (select page) and Ctrl+Shift+A (select all matches) work there too, as toggles like on Albums.
- The Library's multi-selection is cleared when you leave the tab (Albums and Artists already did).

## 0.70.55

### Added
- Drawer slideshow (open): the artist's pictures show the details card's layout (logo bottom left, flag bottom right, rating and heart top right); the album cover shows the album's rating and heart. New light route `/api/artists/frame`.

## 0.70.54

### Changed
- Phone: tapping the bottom tab of the view already shown toggles the player drawer (Mode 1 / 2); an open details screen stays.
- Drawer Mode 2: Queue stats, Up next and an open slideshow keep their header with chevron (and the slideshow's lock); grips and pins stay hidden. A folded slideshow shows without its header.

## 0.70.53

### Removed
- Details slideshow (the Artist / Album screens taking turns), its seconds spinner and padlock, and the header's right-hand slot.

### Changed
- Artist / Album header caption uses the full width between the logo and the screen's edge.

## 0.70.52

### Fixed
- Phone: the Q key toggles the drawer without closing an open Artist or Album screen (the keybind layer closed every overlay first).

## 0.70.51

### Changed
- Details slideshow: the countdown line is gone; the seconds spinner and padlock fade out a few seconds after the last touch (the lit padlock stays while paused) and return on touch.
- Phone drawer: the tab, the gear and the Q key no longer unfold the minimized player; only a touch on the player does. The fold state is independent of the mode, and the tab stays visible (dimmed) while folded.
- Phone drawer: switching modes leaves an open Artist or Album screen behind the drawer. An artist or album link still returns to Mode 1.

## 0.70.50

### Fixed
- Phone drawer: the gear is a plain glyph button (no shared icon-button styling, text hidden). The drawer tab stays on screen, dimmed, in Mode 1, so the tab and the Q key switch Mode 2 on and off.

## 0.70.49

### Changed
- Phone player drawer has three modes: 1 Minimized (default: the minimized player; a tap shows its controls), 2 Normal Tray (the tab or the Q key: the player and the pinned panels), 3 Tray Editing (gear left of the play count, from any state: every panel with grips, pins and chevrons). An artist or album link while the drawer is open returns to Mode 1.
- New defaults: every panel pinned, Queue stats folded, Up next and Slideshow open (saved settings are kept).

## 0.70.48

### Added
- Details lock slideshow: with the lock on, the open Artist or Album screen swaps to the other one for the playing track every N seconds. A seconds spinner (top right of both screens) sets N; the padlock beside it pauses and resumes. A thin line under the header counts down; touching the screen restarts it, and it waits while the biography sheet or a dialog is open.

### Changed
- Artist details: the logo on the picture is drawn taller (so wider) the squarer it is: wide logos stay 30px, square ones reach about 60px.

## 0.70.47

### Changed
- Downloads tab redesigned in the other tabs' vocabulary: a flat glass bar for the link and save folder, the queue as a list in the track-list look (title over a mono line, separators, hover), and the Beets frame below the queue is gone. Scan and import, Review unmatched and a menu (Identify automatically, scan folder, Review a folder) now sit in one slim line above the queue with the waiting / no-match counts.
- Clear finished now removes only the downloads beets matched (matched, imported, reviewed); unmatched, duplicate, waiting, failed and running ones stay.

### Fixed
- "Show N more" no longer shows a negative number (and the button hides when nothing is left).
- Empty folders in the download folder (and the NO MATCH folder after a review) are removed after beets moves the files out; folders that still hold anything but system junk stay.

## 0.70.46

### Changed
- Phone drawer: the genre pills are a panel of their own (no header; grip and pin at its sides), pinnable and orderable independently of the slideshow; it only shows when the track has genres. The pin in the slideshow frame is gone.
- Phone drawer: with the drawer closed and a panel pinned, grips, pins and chevrons are hidden (the player's grip too).
- Artist details: the picture is picked at random, among the folder's square pictures (up to about 12% off square); with none, the usual picture shows.

## 0.70.45

### Changed
- Phone player: the artist - album (year) line is as bright as the title and in the mono font; play count (bigger ear), stars and heart moved to a top row so the track info has the full width.
- Phone drawer: keybinds no longer unfold the collapsed player or bring the tab back (their programmatic clicks were counted as touches); tapping the artist / album link, the rating or the heart does its job without unfolding it; closing the drawer goes straight to the collapsed player with the tab hidden. The pin on a pinned genre line is hidden while the slideshow is folded.
- Album and Artist details: the sections can no longer be reordered (feature removed); the genres section comes first below the picture; the play tray is always open and one press on play plays; the artist's flag is square.
- Album details: the track cards have no cover.
- Artist details: album cards get identify, show in library, add to queue and play next buttons beside the play button.

## 0.70.44

### Added
- Settings > UI tab: the "Disable transparency effects" switch moved here from Debug, plus a slider for the blur of the cover art behind the mobile player (device-local).
- Phone player: an ear with the playing track's play count sits just above the heart (it counts up when a play is registered).
- Phone drawer: the Slideshow panel's genre line has a pin; pinned, it also shows when the slideshow is folded.

### Changed
- Biography and album description text is justified on both details screens, and the heart no longer overlaps the album description on hover.
- Set country (Artists tab) opens with the selected artists' current country and area.

### Fixed
- "Show genre tags" in the Library no longer resets when the filters are cleared.
- Downloads tab (phone): rows wrap and long text shortens instead of widening the page and pushing the player and tab bar to the right.

## 0.70.43

### Added
- Queue guard: one queue action may carry at most 2,000 tracks and the queue at most 5,000; larger ones are refused at once with a message (server and client), no dialog.
- Phone: the sections of the Artist and Album screens can be dragged into any order (grip at the caption's right; remembered per kind).

### Changed
- Phone drawer: with the drawer closed and the player left alone for a few seconds, the tab fades and the player folds to its card and progress line (cover bleed stays centred); a touch or click restores both. Keys do not wake it; pinned panels do not prevent it.
- The drawer's Now Playing panel is now SLIDESHOW: open, its caption reads ALBUM: title (year) on the cover and ARTIST: name on the other pictures; the open slideshow alternates cover, picture, cover, picture (never banner or logo).

## 0.70.42

### Changed
- Phone filter ribbon (Library, Albums, Artists): the pills have the full width of their own row; the counter, Save and Clear move to a second row, so a pill is no longer squeezed and truncated.

## 0.70.41

### Fixed
- Artist and Album details: the logo and the caption are vertically centred in the header (equal room above and below).
- Selection line (phone): a long "N selected" count no longer pushes the clear X over the Edit tags button; the count shortens instead.

## 0.70.40

### Changed
- Phone: an Up next panel that is pinned and unfolded takes all the available height even with the drawer closed (no more 40% cap).

## 0.70.39

### Changed
- Track lists unified on the Library list's look (title over a mono "Artist - Album (year)" line): the queue rows, the album-details tracks and the shared track row now use the same title/subtitle fonts, padding, 44px lead slot, hover and "playing" styling, from new `--trk-*` tokens that the Library and Playlists tables use too.

## 0.70.38

### Fixed
- Now Playing (folded strip): the logo is centred on its visible pixels, not on its image's transparent margins.

## 0.70.37

### Changed
- Adding tracks to a regular playlist refuses duplicates (already-present songs are skipped; if all are, the add is refused with a message).
- A pinned Queue stats panel keeps its header while the drawer is closed.

## 0.70.36

### Changed
- Artist and Album details: no dark tray behind the picture's button group; the header is the plain panel colour, no longer tinted by the artwork.

## 0.70.35

### Changed
- Locked Now Playing slideshows remember their picture kind per mode, so locking the open frame no longer resets a folded strip locked on the logo.
- New lock glyph in the desktop player and the phone dock: with it on, an open Album or Artist screen reloads in place for each new playing track.

### Fixed
- Artist details: the button group sat under the picture instead of centred inside it (hover/tap reveal now works like the album screen).

## 0.70.34

### Changed
- Artist and Album details (phone): the top-left app logo is bare (no button face) and still closes the screen; it has top room, and its left edge lines up with the picture frame, which now has less side padding.
- Album details: no dark tray behind the buttons on the cover. Artist details: the redundant "albums Â· tracks" line is gone.

## 0.70.33

### Changed
- Now Playing: the header's right glyph is a padlock; open and folded slideshows have separate locks, and a locked one keeps the kind of picture (cover, backdrop, banner, logo) for every new track, picking a random one when several exist.
- Pinned panels show no header while the drawer is closed; a panel folds and unfolds only from its chevron or caption, not from the empty part of its header.

## 0.70.32

### Changed
- Phone player: Auto DJ / repeat / shuffle and add-to-playlist / details are bare glyphs (active = amber glyph, no square); the standard solid play button sits between previous and next; the album line reads `Album (yyyy)`.
- Phone player: only the artist name and album title open their screens (the card's background no longer does); long artist - album lines now slide to their very end.
- Phone stack: the player is a panel and can be reordered like the others; every other panel has a pin (left of its chevron) that keeps it open when the drawer is closed.
- Now Playing (phone): folded = banner and logo slideshow (no art: the artist's name in plain text); open = cover and artist pictures, no logo.
- Phone tab bar: less padding, 46px tall.

## 0.70.31

### Changed
- Unified navigation behavior: opening a tab closes any active details screen and the phone Queue drawer, including when selecting the already-active tab.
- Opening Artist/Album details replaces the current details screen instead of stacking over it, and closes the Queue drawer first.
- Opening the phone Queue drawer closes the active details screen first.

## 0.70.30

### Fixed
- Fixed a startup error in the mobile player: rating/favorite controls were moved into the track card before that card existed, throwing a `ReferenceError` and preventing the player from initializing. The controls are now attached after the mobile track card is created.

## 0.70.29

### Changed
- Artist and album details: moved play/action controls into the centre of the picture frame; they appear on hover or after tapping the frame and hide while the biography/description sheet is open.
- Replaced the top-left back control with the app logo, which closes the active details screen; added top-edge breathing room.
- Matched artist and album picture-frame side padding to the album layout's 14px value on mobile.
- Artist Albums section header now shows album and track counts aligned to the right.

## 0.70.28

### Changed
- Mobile player controls are grouped into left-side Auto DJ/repeat/shuffle glyphs, centered previous/play/next transport, and right-side playlist/details glyphs.
- Replaced cycling track/album/artist captions with a single current-track card, right-aligned star and favorite controls, scrolling long text, a visible progress line and total track duration.
- Increased the mobile player's height and vertical spacing; removed the player caption slideshow and strengthened the album-art color bleed through the mini-player.

## 0.70.26

### Changed
- Phone player: caption row (TRACK / ALBUM / ARTIST in the panel-header style, centred, rating + heart on the right) over the centred name; five buttons (shuffle and repeat moved to UP NEXT); darker backdrop so any cover colour stays readable; progress moved to the bottom edge. The drawer tab now sits on top of the open drawer, pointing down.
- NOW PLAYING: static caption; one slideshow synced with the player's captions (track: banner, album: cover, artist: logo), full width when open (genre pills under it, press does nothing), a fixed-height strip when folded. UP NEXT: shuffle / repeat / Auto DJ / clear always in its header (active = amber glyph only), folded it shows the next track's card.

## 0.70.25

### Changed
- Phone player drawer: a tab on the player's top edge (and the Q key) toggles it; the Queue tab is gone from the bottom bar. It is an overlay above the tabs (they stay usable, no scrim) and below the album / artist screens. UP NEXT shrinks first and scrolls inside its panel; with it open the drawer is full height.
- Panels: identical 40px headers, grip next to the drawer's edge, NOW PLAYING has a static caption and no header tint, lighter panel surface and a stronger edge for contrast, cover frame capped so UP NEXT keeps room.
- Mini player: no cover, buttons spread across the width with padding all round (96px tall); captions use the app's type (mono caps prefix, 14px name).

## 0.70.24

### Changed
- Phone queue tray: the chevron at the mini player's top left (or the Queue tab) opens a tray above it with QUEUE STATS, NOW PLAYING and UP NEXT as collapsible panels, each with a grip to reorder it (remembered). UP NEXT folds to one line with no buttons. The Queue page is desktop-only.
- Mini player: smaller padded cover, relief edge (lit top, shaded bottom, dark keyline). Captions read `Track 05 - Title`, `by Artist`, `From Album (year)` and drift/fade into each other; long ones get extra time to scroll.

## 0.70.23

### Changed
- Phone mini player: cover fills the dock's height; captions cycle `05 - Title`, artist, `Album (year)` (3 s each, white, bold); rating + heart top right (replace the time); buttons fill the remaining width, play centred.
- The Now Playing sheet is gone: the detail screens are drawers of the dock. Cover or album caption toggles the album screen, artist caption the artist screen. They rise out of the dock and sink back into it.
- Album / artist screens (phone): the top-left button is an amber chevron that turns a quarter turn as the screen folds into the dock. The Playlists tab uses the add-to-playlist glyph.

### Fixed
- Chrome on Android showed the dock cut in half after an update (stale cached `tokens.css`): assets are now revalidated on every load and the dock height is also declared in `shell.css`.

## 0.70.22

### Changed
- Phone mini player, two rows. Top: cover, one line "Title â€” Artist Â· Album (year)" (scrolls when too long) and elapsed / total time. Bottom: repeat, shuffle, previous, the standard play button in the centre, next, add to playlist, details.
- The mini player's rating, heart, â‹® tray and separate title / artist / album captions are gone (rating and heart stay on the Now Playing sheet, Auto DJ in the queue). The dock is 88px tall; the screens' bottom padding follows it.

### Fixed
- A leftover merge marker in base.css is removed.

## 0.70.21

### Changed
- Artist details, top to bottom: portrait (logo bottom left as tall as the flag, flag bottom right, quill on hover, heart and stars top right), one location line, the play tray, a collapsible Genres section, the albums and tracks counter, the Albums grid with its own caption, Pictures, Similar artists.
- Location line: "From France, Bordeaux" (area, then where the artist began; a missing or equal value shows once), in the header's font. The counter line uses it too.
- Play tray as on the album screen: the standard play button; first press opens the trays, second clears the queue and plays the artist. Left: Show in Library, play shuffled. Right: add to queue, insert in queue. No dialogs.
- Phone: the portrait fills the screen width with no padding, as on the album screen.

## 0.70.20

### Changed
- Album details: the "Artist:" and "Label:" captions are gone, only the names show. The header caption has the artist caption's size. Genres and Tracks captions are flush left.
- Album track cards: no number column, the cover at the left with little padding, the title anchored to it (bigger, sliding when too long), no artist line. On the right: stars, heart (drawn at the stars' size) and â‹¯, evenly spaced.

### Fixed
- Album track cards: setting a rating or a favourite showed "Couldn't update" on every track (a helper was missing after the card rewrite). Both save now and keep the player's heart in step.

## 0.70.19

### Changed
- Album details: the centre button is the standard square play button again (as in the mini player); the tray behaviour is unchanged.
- Album details: the artist caption is plain text colour and regular weight. The header caption keeps only the label in capitals ("ALBUM: Thriller (1983)").
- Album details: the track list uses the queue's track cards (number / play, cover, title, artist) with the heart, stars and a â‹¯ (track details) on every track.

## 0.70.18

### Changed
- Album details, phone: the cover fills the screen width with no padding (header ribbon too); the green title is gone (the header says it). Right under the cover: "Artist: Michael Jackson" (amber, bold) and "Label: Vertigo", in the header's mono font. The header caption is a little larger and slides sideways when too long.
- Album details: one big centred play button. First press opens two tray groups: identify (magnifier) and Show in Library (tag) on the left, Add to queue and Insert in queue (play next, new) on the right. Second press clears the queue and plays the album. The trays fold after 10 s idle. No confirmation dialogs; shuffle, artist and Last.fm buttons removed.
- Album details: Genres is a collapsible section under the buttons; Tracks is collapsible too (same discreet caption with a chevron).

## 0.70.17

### Changed
- Album details: the description moves onto the cover like the artist biography (the Description card is gone). An ink-and-quill button, top left and shown only on hover or tap, opens it.
- Biography and description sheets: no automatic scrolling; darker, blurred backdrop and a text shadow for contrast; the cover's hover dim no longer dims the text.
- The quill replaces the magnifier on the artist details.
- A dark corner sits under the heart, stars and rating pill on the artist and album details covers and on the album cards of the artist details.
- Detail header now reads "Artist: Michael Jackson" and "Album: Thriller (1983)".

## 0.70.16

### Changed
- Artist details, new layout (top to bottom): logo (artist name as text when there is none), folder.jpg with a magnifier top left and the country flag bottom right, button row, genre pills, country / area / began-in panel, album and track counter, album cards, Pictures, Similar artists. The Albums caption and counter and the Biography card are gone.
- The magnifier lays a half-transparent black sheet with the biography over the picture: scroll it by hand (no scroll bar) or leave it and it drifts down slowly. The magnifier closes it.
- Album cards in the artist details behave like the Albums tab: play in the middle, heart and stars on the cover, tap opens the album.
- Queue slide show: a taller 4:3 frame; squares fill it more, 16:9 pictures sit in the vertical middle.

### Fixed
- Genre pills (Queue, artist and album details, player sheet) had square corners; they are now the same rounded pill as the stats and filter panels.

### Added
- Country flags (flag-icons, MIT) bundled in static/flags; GET /api/artists/detail returns `country_code`.

## 0.70.15

### Changed
- Queue, folded Now Playing: only the chevron plus "01 - Billie Jean from Thriller (1983)" (album part green), sliding when too wide. The stats panel uses the same chevron.
- Queue, expanded caption: track, then the album artist on its own line (amber), then "Album (yyyy)" on its own line (green).
- Genre pills are the stats-panel pills (teal) in the Queue frame, the artist and album details and the player sheet.
- Colours: album artist amber and "Album (yyyy)" green in the player, the Queue and the album details (the app's artist, album and genre colours).

## 0.70.14

### Changed
- Queue frame: one fixed 16:9 frame for every picture, so its height never changes between slides (squares and 4:3 sit inside it over a blurred copy).
- Auto DJ and Clear queue are glyph buttons (titles and screen-reader labels unchanged).
- Player thumbnail: always the current album cover, no artist slide show.
- Folded Now Playing: the folder's logo shows when there is no banner (click: artist details). GET /api/artists/pictures returns `logo` again.

## 0.70.13

### Changed
- Artist and album details: the cover no longer zooms or pans.
- Queue: the list holds only the up next tracks (no Now playing entry or header). "Artwork" is now "Now Playing"; folded, its header shows "01 - Billie Jean - Thriller (1983)" and slides sideways when too wide, with or without the banner. The folded frame is tighter, so the banner is larger.
- Queue slide show: 16:9 pictures use the full width (same frame padding as a square). The caption is static: track, then album and artist on one line, each opening its details.
- Mini player: the album shows as "Thriller (1983)" under the artist.

### Fixed
- Mini player tray: Add to playlist did nothing (the picker closed on the click that opened it).

## 0.70.12

### Added
- Queue slide show: the artist's folder.jpg and any other *.webp in the artist folder (whatever its name) join the rotation. They also appear in the artist details Pictures section.
- Queue art frame click: on a phone every picture shows as a grid inside the frame (tap one to show it); on desktop a full-screen gallery grid (click to enlarge, arrows step, Esc steps back then closes).
- Artist and album details: the heart and stars sit on the cover, top right, like an album card (summary pill with the heart to its left; hover, or first tap on touch, shows stars and heart).

### Changed
- Album details: caption is "Thriller (1983)", then the album artist, then the label. The Description card is above the track list.
- Artist details: the banner is no longer shown.

## 0.70.11

### Changed
- Queue art frame: the logo is removed. The caption is bigger, centred, in the display font; click it for the album details (album or track caption) or the artist details (artist caption).
- Genre pills under the caption on one line; pills that do not fit are replaced by a "+N" pill.
- GET /api/artists/pictures no longer returns `logo`.

## 0.70.10

### Added
- Desktop: a section tab strip in the header (Library, Albums, Artists, Queue, Playlists, Downloads) that highlights the current screen. Phones keep the bottom bar.
- Queue art frame: caption under the frame, left-aligned: "Album: Thriller (1983)" on the cover; on the other pictures it alternates between the track ("07 - Billie Jean") and the artist.

### Changed
- Queue art frame: the logo (or artist name) sits above the frame instead of over it. Its slot adapts to square, wide and banner-like logos.
- Q now goes to the Queue tab like the other tab keys (no longer a toggle). The keybind id is now ui.queue.

## 0.70.9

### Added
- Mini player: a â‹® button left of Next opens a vertical tray: Details, Shuffle, Auto DJ, Repeat, Add to playlist (lit when on).
- Queue art frame: the folder's logo.png sits over the slide show (artist name as text when there is none); click it for the artist details. Folded, the frame shows banner.jpg when the folder has one.

### Changed
- Queue tab: the "Queue / N up next" header is gone.
- GET /api/artists/pictures also returns `banner` and `logo`.

## 0.70.8

### Changed
- Queue tab: the player block is now a controls-free art frame, a cross-fading slide show of the playing album cover and every picture in the artist's folder, over the blurred cover. Foldable; click a picture to enlarge it.
- Order is now Stats, Art frame, then the track list (Now playing first, then Up next). On a phone the stats and the frame stay pinned to the top.
- Auto DJ moved to the Up next header, next to Clear queue.

### Added
- GET /api/artists/pictures: the pictures in an artist's folder, without the Navidrome calls of /detail.

## 0.70.7

### Changed
- Queue tab: three stacked blocks that never scroll inside: the player (foldable), the stats under it (foldable), then the track list. On a phone the first two stay pinned to the top and all three are exactly the page width.
- Queue list shows the playing track first, then Up next. Played tracks are no longer listed.
- Tabs are now Library, Albums, Artists, Queue, Playlists, Downloads (sidebar, phone bar and Settings > Keyboard). The Queue key (Q) moved into Navigation.

### Fixed
- Queue player block: the fold chevron did nothing.

## 0.70.6

### Changed
- Queue tab: the player block is redesigned and collapsible (folds to one row with art, title and prev / play / next). Its backdrop is the blurred cover of the playing track; the other panes keep their background.
- Bigger cover, centred title, heart and stars with add-to-playlist, full-width progress, and one transport row with shuffle, repeat, prev, play, next. Volume with mute, Auto DJ, artist and details buttons are new. Clear queue moved to the Up next header.
- On a phone the player block and stats stay pinned to the top while the list scrolls.

### Added
- Queue stats: "+N more" shows every genre or artist in the queue. A pill's Ã— removes all upcoming tracks with it, after a confirmation (the playing track stays).
- POST /api/queue/remove-many removes several queued items in one revision-checked step.

## 0.70.5

### Changed
- Queue is its own tab (#queue) in the sidebar and phone tab bar, replacing the drawer. Now playing and stats on the left, the list on the right; one column on a phone.
- The player bar's queue button, the phone sheet's "Up next" row and Q open the tab; pressed again they return to the previous tab.

## 0.70.4

### Added
- Artist details show Country, Area and (when different) Began in.
- Now Playing sheet (phone): heart and stars sit on the art, top right, like an album card. First tap on the art reveals them (dim, stars, heart under); the next opens the album.

### Changed
- Album cards and the Now Playing art, not hovered: the favorited heart sits left of the rating summary on the top row. Hovered is unchanged.

### Fixed
- Now Playing sheet: the art can no longer slide up over the back button on short or narrow screens. The art's zoom glyph and double-tap zoom are gone.

## 0.70.3

### Added
- Albums and Artists tabs: filters work like the Library's. Pills hold several values (any of them matches), have "+", Shift+Enter merge and Exclude, and open the full editor on click. The "Filters" row adds Artist, Album, Genre, Country and Area (Albums also Year, Label and the rest).
- Country and Area filters in the Library and Albums tabs, with Countries and Areas in the suggestion popup. Albums can sort by Country. Various Artists is never given a country.

### Changed
- Country and Area apply inside the app only: a smart playlist saved from the Library leaves them out (the dialog says so), and one with only those rules is refused.
- Artists tab: several pills of one type are now ANDed like elsewhere; use "+" to match any of several. Saved pills are converted on load.

## 0.70.2

### Fixed
- Playback with the screen off on Android (Firefox, Native Alpha): the lock-screen player (Media Session) is now registered, the next track starts at once when one ends instead of after a server round trip, and the loudness graph is off by default on Android (Settings > Debug > Loudness normalization). See docs/PLAYBACK.md.

## 0.70.1

### Added
- Filter setup (Library, and Label in Albums): Artist, Genre, Album and Label show a list of their values under the text box, most common first, narrowing as you type. Values come only from tracks (albums) that the other filters leave.

### Fixed
- Pressing Add in a filter editor, or picking from a list, no longer closes the editor.

## 0.70.0

### Changed
- Identify automatically: each download goes to beets as soon as it finishes (one at a time, in order) instead of after an idle timer. The idle-minutes setting is gone.
- Download cards show beets' progress: Queued for ID, Identifying, then the outcome; "Not identified" and "beets failed" (with the reason) when a run ends without an answer.

### Added
- Static playlists: a trash button on each track removes it from the playlist (own playlists only; asks first).

## 0.69.5

### Changed
- Artist and album detail screens are part of the browser history: Back / Forward (Alt+Left / Alt+Right, mouse side buttons, phone Back gesture) step through them, and a reload keeps the screen open.

## 0.69.4

### Added
- Album details: the record label under the artist and year line.
- Label filter (Library and Albums tabs), from Navidrome's `recordlabel` tag. Reload the library once to fill it in.

## 0.69.3

### Added
- Album details: a Description section with the text Navidrome shows for the album (Last.fm / Spotify agent), laid out like an artist's biography, plus "Open on Last.fm" in the actions when Navidrome has a link.

## 0.69.2

### Fixed
- A re-downloaded album that beets would not match, a NO MATCH review that changed nothing, and "None of these tracks are in the beets library": library entries for files deleted by hand made the new copy a duplicate. Those entries are now removed before each import, review and re-identify (Settings > Beets > Library clean-up does it on demand). `app/downloads/stale.py`; `tools/stale_selftest.py`.
- The quiet import runs without `incremental`, so an album downloaded again into the same folder name is no longer skipped silently.

## 0.69.1

### Fixed
- Downloads failed with "The page needs to be reloaded" whenever the YouTube login was in use. They now run without it; only tracks refused for age or sign-in are repeated with it, which also keeps the account out of most requests.

## 0.69.0

### Added
- Each finished download card shows what beets did with it: Waiting for ID, Matched (percentage, what it matched; source in the tooltip), No match (why, the best match seen, moved to NO MATCH), Already in library, Imported as-is, Imported, or Reviewed once the folder has left NO MATCH after a review. Set after every Auto ID run and kept in the history. `tools/job_beets_selftest.py`.

### Changed
- The quiet import now records an outcome for every folder, not only skipped ones (`BeetMatchFilter.events`).

## 0.68.0

### Added
- Age-restricted tracks: downloads now use a YouTube login. Automatic by default: the most recently used Firefox, Waterfox, LibreWolf, Floorp or Zen profile that is signed in to YouTube (read while the browser is open). Settings > Downloads > YouTube login also offers a specific browser and profile (Chrome-based browsers by name), a cookies.txt chosen from disk, or off, with Detect and Test buttons. The preview in the add dialog uses it too. `app/downloads/cookies.py`; `tools/cookies_selftest.py`.
- A track refused for age or sign-in says so in its error, with what to do; if the browser's cookies cannot be loaded the download runs without them and says that.

### Changed
- The old `app/cookies.txt` is still used when nothing else is available.

## 0.67.2

### Fixed
- The Artists tab no longer sticks on "Looking up where artists come from": a lookup that fails is recorded (retried after 6 hours) instead of staying pending, and the tab says how many could not be looked up. Several ids in one tag ("id1/id2") now use the first.
- The grid no longer flashes while the tab re-reads itself: an identical page draws nothing, a changed country or place is patched into the cards, and an idle lookup worker is not polled.

## 0.67.1

### Added
- The artist screen uses the Jellyfin-style images in the artist's library folder: `folder`/`poster` as the picture, `backdrop`/`fanart` (and `extrafanart/`) as the screen backdrop, `banner` above the title, `logo` in place of the title text, and a Pictures section with the backdrops, `thumb` and `clearart`. Artists without them look as before; a missing or broken file is dropped. `app/artist_art.py`, `GET /api/artists/local-art`; `tools/artist_detail_smoke.mjs`.

## 0.67.0

### Added
- Artists tab: one card per album artist with the Albums tab's search bar, pills, sort menu, selection bar and paging. Sorts: Name, Albums, Tracks, Rating, Added, Country, Random. Pills: Artist, Genre, Country, Area. Cards play, favorite and rate artists; a click opens the artist screen. `GET /api/artists`, `app/routes/artists.py`.
- Country and Area, read from MusicBrainz by artist id (Navidrome's id, else the file tag) and fetched in the background at one request per second; the tab fills in as it goes. Search also matches country and place. "Set country..." in the Actions menu overrides an artist by hand. `app/artist_origin.py`; `artist_origin.json` beside config.json; optional `musicbrainz_contact` in config.json for the MusicBrainz user agent. `tools/artists_selftest.py`.
- `POST /api/queue/play-artists`.

## 0.66.0

### Added
- Adding a link opens a dialog with the artist and album it found, editable, plus the track list; the download starts when you confirm. `POST /api/downloads/jobs/preview`; `app/downloads/naming.py`; `tools/naming_selftest.py`.

### Fixed
- YouTube Music albums were tagged "ArtistName - Topic" and filed in a folder of that name. The "- Topic" suffix and the "Album -", "Single -" and "EP -" playlist prefixes are removed, "Artist - Album" playlist titles no longer repeat the artist, and files now get a track artist (TPE1) as well as the album artist.

## 0.65.3

### Added
- Folders the leftover sweep moves to NO MATCH carry a "Why it is here" note on their review card: already in the library, no strong match, or nothing printed by beets, plus the best match beets saw. The Beets card lists the reasons after a run. `GET /api/downloads/beets/nomatch/notes`.
- Candidate cards in the review show the same match details as the best-match card: fields that agree, missing tracks and the release link.

### Fixed
- A quiet-import skip of a duplicate was reported as "no strong match"; it now reads "already in library".

## 0.65.2

### Fixed
- An album that beets skipped (duplicate, folder already recorded by `incremental`, unreadable file) no longer stays in the download folder forever: after a clean Auto ID run, leftover audio moves to the NO MATCH folder, keeping its folder structure, so it shows in the review. Items touched in the last two minutes are left for the next run. `tools/sweep_selftest.py`.

## 0.65.1

### Changed
- Identify runs always ask Navidrome to rescan, even with auto-scan off, so the Library and Albums tabs update when beets finishes. The toast says "Identify finished".
- Tracks beets moved or renamed are dropped from the selection when the library reloads.

## 0.65.0

### Added
- The library follows Navidrome by itself: when a scan finishes (after an import, a tag write, or one started in Navidrome) the server reloads its cache and every open page re-reads the Library and Albums tabs in place, with a "Library updated: N new tracks, M new albums" toast. `app/library_sync.py`; `tools/library_sync_selftest.py`.
- A page that was disconnected during a reload catches up on reconnect. The header reload button shows progress for reloads started anywhere.

### Changed
- Files waiting and In NO MATCH refresh whenever a download job, beets run or identify run finishes. Files waiting now counts the Auto ID folder when one is set.
- The reload button reloads for every open device, not just the one that clicked.

## 0.64.0

### Added
- `tools/import_navi_suit.py`: copies the old stand-alone Navi Suit's settings and download history over, never overwriting. `docs/NAVI_SUIT_MIGRATION.md` is the one-time guide.
- `docs/PRIMER_SECTION_9_13.md`: the primer text for Downloads, beets and Identify, with the edits to the existing primer sections.

### Changed
- The stand-alone Navi Suit is retired; Downloads, Settings > Beets and Identify replace it.

### Removed
- Unused beets-era code: `app/beets_db.py`, `app/beets_writer.py`, `app/library_update.py`, `app/routes/library.py` (none were mounted or imported). A stale comment about the old progress bar in `components.css`.

## 0.63.0

### Added
- Identify with beets: re-identify tracks or albums already in the library, from the Library selection menu, the Albums selection menu and the album detail screen. A dialog shows the plan first; beets asks about each match in the review panel, with step progress, "Identifying 2/7" in the header pill and Cancel run.
- Files stay where they are (the re-identify config has move and copy off); files in download or NO MATCH folders go through the folder review instead. Tracks are matched one by one by default; a track that is alone in its beets album is routed to album mode (beets 2.10 crashes in singleton mode there).
- Safety: one beets lock for the whole run, a copy of `library.db` first, `beet update -M` before every step so genre edits made in Genre Manager are not overwritten, and a check after each step that restores the database if a row was lost or left empty.
- Genre decision: if beets changed any genres, those files are locked for tag commits until you choose Keep previous genres or Use new genres.
- `tools/identify_selftest.py` (in `check_all.py`) and identify checks in the smoke test.

### Changed
- `beets_lock` gained holds (files that no one may write until a decision is made); tag commits on held files get a 409.

## 0.62.0

### Added
- Settings > Beets: runtime options and the three beets config files (Auto ID, NO MATCH review, library re-identify) as labelled controls (import behaviour, matching, paths and fields, plugins, plugin options), plus a raw YAML editor with backup restore. Only changed fields are sent; shared sections can apply to the other profiles; secrets stay masked.
- "Create from the Auto ID config" builds the library re-identify profile (in place, no genre plugins, prompts instead of importing as-is).
- `app/beets_config_store.py`: the single writer for beets configs. Keeps comments and line endings, backs up first, refuses while beets runs. The lastgenre ignorelist button now uses it too.
- `tools/beets_config_selftest.py` and route checks in `tools/downloads_selftest.py`.

### Changed
- The beets options (command, config files, NO MATCH folder, Auto ID delay) moved from Settings > Downloads to Settings > Beets.
- `downloads` settings gain `reid_beet_config`.

## 0.61.0

### Added
- NO MATCH review in the browser: a full-screen panel with a card per match or candidate (score band, data source, changed fields), prompt options as buttons with keyboard shortcuts, a "Use" button on each candidate, free-text prompts, album navigation, elapsed time and Cancel session. Open it from Downloads (Review unmatched / Review a folder...) or the header pill ("Answer needed").
- Another device can watch a session read-only and take it over; a reload or second device rebuilds the session from the server.
- `tools/nomatch_model_test.mjs` (in `check_all.py`): the parser against real beets 2.10 transcripts; the smoke test covers the panel.

### Changed
- Downloads > Beets shows the files waiting in the NO MATCH folder.

## 0.60.0

### Added
- Downloads tab: add a link, watch the queue with live progress, clear or remove entries, set the save folder, toggle Auto ID, and run "Scan and import" with live beets output. Backed by a store (`GM.downloads`) that keeps listening while other tabs are open.
- Header pill showing active downloads or a beets run from any tab; click opens Downloads.
- Settings > Downloads tab: save folder, beet command, beets configs, NO MATCH folder, Auto ID delay.
- `GM.ui.folderPicker()` (browse the server's folders from any device) and `GM.ui.progress()` (shared progress bar), both in the style guide.
- `tools/downloads_smoke.mjs` in `check_all.py`.

### Changed
- Removed the unused `.sync-progress-*` styles; `.ui-progress` replaces them.

## 0.59.0

### Added
- Downloads backend (Navi Suit merged in, `app/downloads/`, API under `/api/downloads`): yt-dlp queue, Auto ID after downloads go idle, quiet beets import, interactive NO MATCH sessions with ids, an owner and take-over, a browser folder listing, a WebSocket event stream. No UI yet (0.60.0). See `docs/DOWNLOADS.md`.
- `app/beets_lock.py`: one shared beets lock with path-scoped file writers. Tag commits (genres, rule lists) are refused with 409 only for files a beets job covers.
- `tools/downloads_selftest.py` (in `check_all.py`): fake beet, temp config, no library touched.

### Changed
- Downloads settings live under `downloads` in `config.json`; an old `_app_settings.json` is imported once. Settings save keeps that section.
- `yt-dlp` added to `requirements.txt`.

## 0.58.0

### Changed
- One filter popup: the Library search and the Albums tab share their popup mechanics (`static/js/shared/suggest-popup.js`: keyboard and pointer handling, aria, open / close, request sequencing, placement, highlighting). Behaviour is unchanged.
- Queue panel: its previous / play / next come from `GM.controls.transportButtons` (same build and sizes as the player bar) and are hidden on desktop, where the bar is on screen.
- Every row play control is `GM.controls.trackIndexHTML` (Library, playlists, album details, shared track list); the round `.play-btn` is retired.

### Added
- `tools/check_all.py`: compiles Python, syntax-checks every JS file, runs the controls check, the criteria self-test and the filter popup smoke test (jsdom, optional: `npm install` in `tools/`).
- `tools/check_controls.py` fails the build when a view makes its own play / shuffle / queue / transport button or restyles one.

## 0.57.1

### Changed
- Albums tab: the artist / album / genre suggestions and their counts now narrow by the condition pills too.

## 0.57.0

### Added
- Albums tab: filter categories for albums, as condition pills like the Library's: Year, Date added, Album rating, Album loved, Album track count, Album play count. Pick one from the new "Filters" section at the top of the search popup; click a pill to edit it. Filters apply to the grid, select all and Queue all. Saved with the view.

## 0.56.0

### Changed
- Genres are case-insensitive: "rock", "Rock" and "ROCK" are one genre in the library, counts, filters and the genre browser, shown with capitalized words ("hip hop" is "Hip Hop"). Acronyms and mixed-case spellings found in tags stay (EDM, DnB). Genres added through the editor or rules are written in that form; files are only rewritten when you edit them.
- Add to playlist has its own glyph (list + music note), distinct from add to queue (list + plus).

## 0.55.1

### Changed
- Library search popup: the Filters section is now first, above the value sections (Artists, Albums, Genres...).
- Active-filters ribbon is back under the search row. On the phone a â–¾ button opens it to show every condition wrapped; â–´ folds it back.

## 0.55.0

### Changed
- One play / shuffle / add-to-queue set everywhere (`GM.controls.playActions`: the standard square play button + the player's shuffle and queue glyphs). Used by Playlists, album and artist details, the Albums selection bar and the Library selection bar (new). Playlists' round buttons and the Albums yellow Play button are gone.
- Docked mini player: its play button is the standard `.p-playpause` (the custom one is removed). Detail-screen glyph buttons are the same small icon buttons as the player's transport.
- Genre pills look the same on Now Playing and the detail screens (the player's tiny override is removed).
- Phone Now Playing: Artist details button removed; add to playlist and details (â‹¯) join the transport row: playlist, shuffle, prev, play, next, repeat, details.
- Shuffle from these buttons shuffles the whole list, first track included (`play-ids`, `shuffle` on `play-albums`).

## 0.54.1

### Fixed
- Shuffle: a queue saved before 0.51 with shuffle on is shuffled once when loaded, so it no longer plays in album order.
- Add to playlist answering "Not Found" and shuffle doing nothing both mean new web files with an old server process. The page now warns when the running server is older than the files on disk (`/api/version` returns `running`); restart the server after replacing files.

## 0.54.0

### Added
- Album and artist details: the cover zooms and pans inside its frame (wheel or pinch to zoom, drag to pan, double-click or double-tap to reset). The frame keeps its size.
- Now Playing art (player bar, phone sheet, queue's top block) alternates every 8 s between the album cover and the artist portrait while playing; tracks whose artist has no portrait keep the cover.

## 0.53.0

### Added
- Library sort: Play count (most played first) under "More sort options".
- Library View menu: "Group by album" switch, independent of the sort. On, every album is one block in disc and track order; the sort key orders the album blocks (best value in the sort direction), Random shuffles whole albums. Saved with the view.

## 0.52.0

### Added
- Library filter: Play count (is, greater than, less than, between) now filters the list live, like Rating. A played track raises its count in the cache at once.
- Reload the library once so every track carries its count; until then a track without one matches no play-count filter.

### Changed
- Smart playlists: Play count is no longer a dashed (saved-only) rule. `tools/criteria_selftest.py` and the style guide use Bitrate as the dashed example.

## 0.51.0

### Added
- Add to playlist: a button on the desktop player, the phone Now Playing sheet and the queue's top block. It lists your regular playlists, last-used first, then A to Z (`POST /api/playlists/{id}/tracks`, `static/js/shared/playlist-picker.js`).
- Queue panel: playback progress bar (the player's seek control) with the buttons grouped on the right.

### Fixed
- Shuffle: the queue itself now shuffles the upcoming tracks, so "Up next" (Now Playing, queue) is the track that really plays next; turning shuffle off restores the order.

## 0.50.0

### Changed
- Album and artist details (desktop): two columns. Left: cover, heart and rating, genre pills, buttons (artist: similar artists). Right: title, then the album track list (fixed height, scrolls) or the artist's album grid and biography.
- Artist details: stats block removed; similar-artist pills are amber like the Library's artist pills.
- Phone Now Playing: cover now starts at the same height and has the same size as the album details cover.
- Pills on full-screen screens (details, phone Now Playing) are near-opaque for readability. Desktop player no longer shows genre pills.
- Artists tab uses the person glyph of the artist-details buttons (`GM.ui.icons.person`).

### Fixed
- With Auto DJ off, the last track of the queue is no longer repeated: playback stops at its start.

## 0.49.0

### Added
- Style guide: smart-playlist pills (kinds, excluded, multi-value, editing, dashed, kept rule), live condition editors, the save dialog (dry run) and the edit banner.
- `docs/PRIMER_SECTION_9_12.md`: primer 3.3.0 text (section 9.12 and new bug classes). `docs/SMART_PLAYLISTS.md` 2.0.0: final status, delivered state, what is still unverified.
- `tools/check_playlist_api.py` also checks multi-value and excluded filters, play count, custom tag and in-playlist rules, and that a hand-written playlist survives an app edit (run it once on your Navidrome).

### Changed
- `docs/DESIGN_SYSTEM.md`: new components and rules for filter pills, the condition editor, the dialog and the banner.
- New CSS uses tokens only; the "Clear" button now has `type="button"`.

### Checked
- 645 backend and about 330 UI checks (accessibility audit, reload at ten saved states, edit mode through reload) pass. Not run: real browsers, a phone, a screen reader, a live Navidrome.
- Timing at 100,000 tracks: typical list read 85 to 150 ms, rating sort 210 ms, facets 181 ms.

## 0.48.0

### Added
- Every Navidrome field is now a filter: Listening, Album stats, Artist stats, File, Dates, Text and tags, ReplayGain, MusicBrainz, Advanced and Playlists, plus "Custom tag..." for any tag name in your files (lowercase letters, digits, underscore). Decimal fields keep fractions and offer greater than / less than.
- "In playlist" rule: tick one or more playlists (or Exclude them); the pill shows their names, or "Unknown playlist" once one is deleted.
- Dashed pills: a rule only Navidrome can evaluate is dashed with a bolt, and the Library list ignores it. The counter reads "N tracks Â· K rules apply on save". The save dialog repeats the notice. Edit mode keeps these rules.
- Save dialog "Then by": up to two more sort keys from any sortable field, including server-only ones (play count, last played...). A server-only first key from an edited playlist is kept.

### Changed
- Custom tags are valid on reload; an ill-formed field name in saved filters is dropped.

## 0.47.0

### Added
- Edit rules: a smart playlist in Playlists has an "Edit rules" button that loads its rules into the Library. A banner (Discard, Save as new, Save) shows while editing; Save sends only the rules, never name, comment or visibility. Discard restores the filter and sort you had before.
- The playlist's limit, refresh delay, second and later sort keys, and settings from other tools are held and written back unchanged. A first sort key the Library has no entry for shows as "Playlist sort: ..." until you pick one.
- Rules made elsewhere that this app cannot edit (a nested "any of" group) show as dashed "Custom rule" pills: removable, kept as written otherwise. A playlist whose top level is "any of" opens a details dialog (name, comment, visibility) instead.
- Edit mode survives a reload and ends cleanly if the playlist is deleted, from another tab too.
- "Save as new" prefills the held limit and refresh delay.

### Changed
- While editing, Artist and Album links elsewhere add a rule instead of replacing the filter, and "Save as Rule" is disabled.

## 0.46.0

### Added
- Multi-value filters: a pill on a text or tag field can hold several values (any one matches; with Exclude, none of them). The pill's "+" adds one from the suggestions ("Add to Genre: Rock"); Shift+Enter or Shift+click on a suggestion adds it to the existing pill. The editor lists every value as a removable chip; removing the last one removes the pill.
- "More sort options" in the sort menu: Rating (best first, unrated last) and Album added (an album is as old as its oldest track). The sort button shows the chosen name; both persist and save into playlists.

### Fixed
- Album added sorts by the whole album's date, not just the tracks that pass the filter.

## 0.45.0

### Added
- Filters on any field: a new "Filters" section in the search suggestions lists every Tier 2 field (Title, Artist, Album artist, Album, Genre, Year, Track/Disc number, Rating, Loved, Date added and more). Picking one opens a condition editor (popover; modal on phones) for operator, value and Include/Exclude.
- Click a filter pill to edit it. Pills show "not" when excluded; non-Artist/Album/Genre fields use a neutral color.

### Changed
- Library pills are criteria conditions; pills saved by older versions convert on load and unknown fields are dropped.
- "Save as Rule" is disabled, with a tooltip, when the filter uses anything the Rule List cannot store.

### Fixed
- A negated date range ("not between") is written as before/after, so it reads back from Navidrome as one filter.

## 0.44.0

### Changed
- Library list, select-all, queue-all, suggestions and facets now read through the shared criteria model (new `POST /api/criteria/tracks`, `track-ids`, `facets`, `suggest`, `suggest/category`). Albums, Artists and the Rule List use the same evaluator through the old GET endpoints. No visible change.
- Filtering and sorting exist once, in `app/criteria/evaluate.py`; the reader's copies are gone. Median timing on 30,000 synthetic tracks, before to after: search list 34 to 21 ms, pill list 76 to 30 ms, facets 68 to 34 ms, typeahead 58 to 21 ms.
- Search text keeps its spaces while filtering (as before) and is trimmed only when saved as a playlist.

### Added
- `tools/criteria_selftest.py` (513 checks): a frozen copy of the 0.43 filter, sort, facets and suggestions is the parity oracle for the reader and the new endpoints.

## 0.43.0

### Added
- Library: "Save as playlist" (ribbon button, view-menu row, and an unbound keyboard action) turns the current search, pills and sort into a Navidrome smart playlist. The dialog sets name, comment, private or public, an optional limit and "keep list for".
- Toasts can carry an action button (used by "Open" after saving).

## 0.42.0

### Added
- Playlists tab: private playlists are listed, smart playlists show a bolt badge and their rules as read-only pills, and playlists you own can be made public or private and deleted from the header.
- `static/js/shared/criteria.js` (`GM.criteria`): readable rule descriptions and pills, and new lock, unlock and bolt icons.

## 0.41.0

### Added
- `app/navidrome_native.py` (Navidrome's native playlist API) and playlist routes to create, update and delete playlists, including smart playlists built from the criteria model; saves wait until Navidrome has evaluated the rules.
- `tools/check_playlist_api.py`: end-to-end check against a real Navidrome that also tests the "file is not missing" guard.

### Changed
- `GET /api/playlists` now lists private playlists as well, with `public` and `smart` flags, so the Playlists tab shows them too.

## 0.40.0

### Added
- `app/criteria/`: the shared filter model (field catalogue, validated Criteria, lossless conversion to and from Navidrome smart-playlist rules, local evaluator). Nothing in the app uses it yet.
- `GET /api/criteria/fields` (field catalogue and Navidrome version check), `navidrome_client.get_server_version`, and `tools/criteria_selftest.py` (483 checks, including exact parity with the Library's current filter and sort).

## 0.39.2

### Changed
- `tools/probe_native_playlist.py` v2: waits until Navidrome has evaluated each rule set, sends full playlist updates, and checks sorting, limits, case sensitivity and the re-evaluation delay.
- `docs/SMART_PLAYLISTS.md` 1.2.0: probe results for Navidrome 0.61.2, version-aware features, evaluation barrier.

## 0.39.1

### Added
- `tools/probe_native_playlist.py`: one-shot check of how Navidrome's native API handles smart playlists (login, create, rules, partial updates). It creates and deletes a throwaway `__gm_probe__` playlist and writes `logs/probe_native_playlist.txt`.
- `docs/SMART_PLAYLISTS.md`: the multi-part plan for smart playlists.

## 0.39.0

### Added
- App icon in browser tabs (`/favicon.ico`, PNG sizes, apple-touch-icon) and a web manifest, so a phone's "Add to Home screen" uses the icon. Icons are built from `static/logo.png` by `tools/make_icons.py`.
- Tray icon menu: Open, Copy phone address, Restart server, Stop/Start server, View server log, Start with Windows, Quit. A status dot on the icon shows starting (amber), stopped (grey) or crashed (red); a notification appears if the server dies.
- `GenreManager_Console.bat` for the old console + auto-reload launch.

### Changed
- `tray_launcher.py` rewritten: stops the whole server process tree (restart no longer leaves an orphaned worker holding the port), waits for the port before restarting, shows "starting" until the library cache has loaded, writes `logs/server.log`, runs only one launcher at a time (a second launch just opens the app), and uses a square icon instead of the stretched logo.
- `GenreManager.bat` starts the tray with no console window and opens the app when ready. `--reload` is now opt-in (`--reload`, or the console .bat).
- `requirements.txt` adds pystray and pillow.

## 0.38.0

### Changed
- Playlists tab redone: horizontal cover carousel on top (name and track count under each cover, arrows on desktop, swipe on phone), the selected playlist below it. The last selected playlist is remembered.
- Playlist header has glyph-only Play, Shuffle and Add to queue buttons; new collapsible Stats block (tracks, length, albums, artists, years, top genres and artists as links), fold state remembered.
- Playlist tracklist uses the Library table layout (number/play glyph, title, artist, album, year, genres, â‹¯); no genre pills on the phone.

### Added
- `GET /api/playlists/{id}/cover` (proxied Navidrome playlist cover).

## 0.37.1

### Changed
- Now Playing sheet (phone) follows the detail-screen frame: â† back button top left (replaces the Ã— top right), same header row and "Now Playing" kicker, same scrim and cover bloom, no grabber, 14px side padding.
- Now Playing cover fills the sheet width (square), like the album details screen.
- Library "Clear queue & add" and starting a track from the filtered list now also wipe the played history (`clear_history` on `/api/queue/replace`).

## 0.37.0

### Added
- **Genre pills in Now Playing** (desktop bar and phone sheet). Clicking a genre pill there, or in the album and artist detail screens, opens the Albums tab filtered to that genre (`GM.filters.showGenreInAlbums`, `GM.entityLink.genre`).
- `POST /api/queue/clear` accepts `clear_history`.

### Changed
- Player shuffle button uses the queue panel's shuffle icon (`GM.ui.icons.shuffle`, one shared definition).
- Queue panel: **Clear queue** is always visible under shuffle and Auto DJ (disabled when there is nothing to clear). It, and "Clear & add", now also clear the played history.
- Genre Rules, Review changes: the Genres column shows only the pills that change (removed struck through, added with "+"); unchanged genres are left out.

## 0.36.2

### Fixed
- Add-to-queue dialog: the three buttons stay on one row. Modal footer buttons may shrink instead of wrapping, and the labels are now Cancel / Append / Clear & add.

## 0.36.1

### Changed
- Queue panel: the stats block is collapsible. The header row toggles it and shows "N tracks Â· M albums" while folded; the choice is remembered per device (`queue.statsCollapsed` in view state).

## 0.36.0

### Added
- **Artist and album captions are links** app-wide (Library table, queue rows and header, player bar and phone sheet, track lists, track drawer, album cards, detail screens): clicking opens that artist's or album's detail screen. New helper `GM.entityLink`; one delegated listener handles every click and keeps the surrounding row, card or bar from reacting.
- **Add to queue asks first** when the queue already has tracks: Cancel, Add to queue, or Clear queue & add (`GM.queue.confirmAdd`). Applies to adding a selection, a single track, an album, an artist and selected albums. "Play next" and the existing queue-all dialogs are unchanged.
- Queue panel: **shuffle** button.

### Changed
- Queue panel: Auto DJ is a glyph-only button (lit when on).

### Fixed
- Mini player: removed the dark pill behind the collapsed star rating.

## 0.35.0

### Added
- **Artist detail screen** (`GM.detail` kind `artist`): picture, title, rating and favorite, genres, actions (play, add to queue, show in Library, Last.fm, MusicBrainz), facts, biography with Read more, similar artists, and a grid of all the artist's albums underneath. Picture, biography, links, similar artists and the star/rating come from Navidrome.
- **Artist button** in Now Playing (desktop player and the phone sheet) opens the playing track's artist. The album screen has the same action.
- `GET /api/artists/detail`, `GET /api/artists/image`, `POST /api/artists/{id}/favorite|rating`. Tracks now carry `artist_id` / `album_artist_id` (reload the library once to fill them in).
- Detail screens keep a history: Artist â†’ Album â†’ Back returns to the artist, scroll position included. New `below` model field for full-width blocks under the hero; `art.fallback` for a second image.

### Changed
- `GM.detail.close()` now steps back one screen; `GM.detail.closeAll()` hides everything (tab keybinds, route changes, Show in Library).

## 0.34.0

### Added
- Genre Rules panel: **New rule** button (also in the empty state). Opens the rule editor on an empty draft; nothing is stored until Save.
- `ui.icons.plus`.

### Fixed
- **"Save as Genre Rule" failed with "Method Not Allowed".** `POST /api/rules` did not exist (only `GET`); the create route is restored. Also removed a duplicate `/api/rules/preview` route.
- Rule editor Save now shows the busy bar instead of swapping its label.

## 0.33.1

### Changed
- Album details: the rating (album header and each track) is a "4â˜…" display that opens the five-star setter when clicked; unrated shows an empty star. Picking a star saves and folds back to the display; the same star again clears; Esc or a click elsewhere cancels. New shared control `GM.controls.ratingPicker`.
- Album details: the action buttons are now the small soft button style (`ui-btn--soft ui-btn--sm`), glyph only.

## 0.33.0

### Changed
- Album details: the rating (album header and every track) is a compact display-only "4â˜…", hidden when unrated.
- Album details: the action buttons (play, add to queue, show in Library) are dimmed, glyph-only buttons with tooltips.
- Album details: removed the track count / date added block.
- Album details: every track stays on one line; the title truncates, and the heart and rating stay pinned right.
- **Star ratings everywhere:** hovering a star now fills stars 1 through that star (player, queue, sheet, album cards, any new view), not just the player.

### Fixed
- Album details (phone): the last tracks are now reachable above the miniplayer and tab bar. The bottom runway is a real element sized from the measured overlap, with a CSS floor.

## 0.32.0

### Changed
- **Detail screens now look like Now Playing:** frosted scrim with the warm top glow, the cover's colours blooming behind, framed cover art, centred mono header, glass cards for the facts and track list, centred layout on phones.
- **Cover art clicks open the album screen:** the expanded player's art and the queue drawer's Now Playing art open the playing track's album details instead of the big cover view. On the phone the Now Playing sheet folds down first.
- Album track list: no track numbers; each track has its own heart and five stars (saved like the player's, kept in step with the player if it is the playing track).

### Fixed
- Album detail screen: the miniplayer and tab bar no longer hide the last tracks. The screen measures what covers the bottom and pads for it.

## 0.31.0

### Added
- **Album detail screen:** clicking an album card opens a full-screen view with the cover as large as fits (full width on phones), title, artist and year, genres, rating and favorite, Play album / Add to queue / Show in Library, and the track list (disc headers for multi-disc albums).
- **Detail view framework** (`GM.detail`, `static/js/shared/detail.js`): one shared shell plus one provider per object kind. Album is the first; track, artist and genre are added by writing a provider. See `docs/DETAIL_VIEWS.md`.
- `GET /api/albums/detail`: album metadata and tracks in disc/track order.
- Mini player (phone): a truncated title or artist now scrolls back and forth.

### Changed
- Album card click opens the detail screen. The old behavior (Library filtered to the album) is now the "Show in Library" button there.
- **Busy buttons:** Commit changes and Apply (rule editor) keep their label and show a progress bar along the bottom edge instead of a long "Committingâ€¦" / "Applyingâ€¦" caption (same as the library reload button).
- Detail screens close on Esc, on tab keybinds and on navigation.

### Fixed
- Mini player (phone): removed the dark background behind the star rating.

## 0.30.0

### Added
- **Four-state select box** in the selection ribbon (Library and Albums): unchecked, some selected (dash), page selected (check), all matches selected (hamburger). Each click moves forward: page, all matches, none.
- **Select all matches** keybind `Ctrl+Shift+A`. `Shift+A` (select page) and `Ctrl+Shift+A` are now toggles between select all and select none.
- **Now-playing position persistence:** the current track and its position are restored after a reload (this track only, not per-track history).
- **Progress bar** on the library reload button instead of a long "Reloadingâ€¦" caption.

### Changed
- **Keybind defaults:** tabs `A` Albums, `S` Artists, `D` Library, `F` Downloads, `P` Playlists; `Ctrl+,` toggles Settings; `Ctrl+F` focuses search; `Shift+R` repeat; `Shift+F` favorite. Shuffle moves to `Shift+S` and Previous to `Shift+P` to free `S`/`P`. Untouched old defaults migrate automatically; custom bindings are kept.
- Tab keybinds are listed in nav order (left to right) in Settings â†’ Keyboard.
- Library sort menu: "Select all on this page" is now "Select all filter matches".
- Library tab glyph is now the Edit tags tag icon.
- Selection ribbon shows only the "N selected" pill (match count removed), vertically centered.
- Pending caption reads "N changes pending".
- `Ctrl+F` on Albums/Artists focuses that view's own search box.

### Fixed
- **Filter popup keyboard navigation:** arrow keys and Enter now work in the Tag editor Add/Remove popups and the rule editor genre popups; category headers (Genres, Artists, Albums) and Back are reachable by keyboard in the search popups.
- **Navigate to last screen:** search boxes no longer swallow `Alt+Left` / `Ctrl+Left`; keybinds with Ctrl/Alt/Meta now work while a text field has focus; the previous screen survives a reload.
- **Tab keybinds now close the Now Playing sheet** (phone layout) before navigating.

## 0.29.7

### Added
- **Select all items on page** keyboard action with default `Ctrl+A`.
- On the Library track view, Ctrl+A selects every track currently displayed on the page.
- On the Albums view, Ctrl+A selects every album currently displayed on the page.
- Uses the existing selection state and selection UI; it does not select items on other pages.
- Ctrl+A remains native text selection while focus is in a text-entry field.

All notable changes to Blackcoat are tracked here, newest first, under these instructions, not above.

## 0.29.6

### Fixed
- **Filter search popup keyboard navigation:** all four arrow keys now navigate the highlighted suggestion consistently in the main Library filter and the reusable Albums/Artists/Rule filter fields.
- `Down` / `Right` move to the next suggestion; `Up` / `Left` move to the previous suggestion.
- Pressing `Up` or `Left` before a selection wraps to the last suggestion instead of doing nothing.

## 0.29.5

- Changed **Navigate to last screen** default keybind to `Alt+Left Arrow`.
- Migrated the previous `Alt+S` / `I` default values to the new default without changing other keybinds.
- Fixed **Now Playing â†’ Escape** returning to Library regardless of where Now Playing was opened. Now Playing records the exact source view when it is opened and returns there without altering the two-view navigation history.

## 0.29.4
### Fixed
- **Navigate to last screen keybind:** changed the default from `Alt+S` to `I`. Existing installs using the previous default are migrated automatically without overwriting a custom binding.
- **Keybind capture/matching:** normalized arrow and special-key events more defensively so custom bindings such as `Alt+Left Arrow` work consistently in Firefox.

## 0.29.3
### Added
- **Navigate to last screen keybind:** `Alt+S` toggles between the two most recently opened views using a single previous-view buffer.
- **Random sorting** for the Library track list and Albums view. Random order uses a stable per-view seed so pagination and queueing keep the same order until Random is selected again.

### Changed
- **Navigation tabs reordered:** Albums, Artists, Library, Downloads, Playlists.
- **Genres tab renamed to Library** in the main navigation.
- **Escape from Now Playing** closes the expanded player and returns to the other view in the two-view navigation buffer.

## 0.29.2
### Added
- **Queue panel: heart and stars** in the now-playing block at the top, under the album line. They act on the current track and stay in sync with the player bar.

### Changed
- **Album shows its year as "Album (yyyy)"** in the queue list and the queue panel's now-playing block; new `GM.albumLabel()`. The player bar keeps its own "Album Â· year" layout.

## 0.29.1
### Changed
- **Sorting by Album keeps every album in track order** (disc, then track number; untagged tracks last). Descending flips the albums but each album still runs 1 to N. Other sorts use the same album order for ties, so albums stay together.
- **Play next / Add to queue from a selection follows the table's sort** instead of click order. With Album sort, several albums queue in order, each in track order.

## 0.29.0
### Added
- **Always-visible match counter** at the right of the pill line ("1,234 tracks" on Genres, "56 albums" on Albums). The line now shows even with no filters; Clear appears only when there are pills.
- **Accent-insensitive search:** typing `e` matches `Ã¨`, `Ã©`, `Ã«` (and the same for other letters) in search boxes, suggestions and genre pickers. Pills still match exactly.

## 0.28.4
### Changed
- **Hotkeys now work inside overlays** (queue, settings, Now Playing, other modals and drawers), including the tab shortcuts: they close the open panel, then switch tab; the Settings key toggles Settings. Space is ignored when a button or checkbox has focus.

## 0.28.3
### Changed
- **Now Playing screen (phone):** new "Up next" row at the bottom with the next track's small cover, title and artist, with the queue and details buttons on the same line (tap the track to open the queue); heart and stars moved directly under the album art; the minimize chevron is replaced by a Ã— top right, the same close button as the queue and other drawers. The old actions card is gone.
- **Corners now copy the play button's radius (`var(--radius)`, 3px).** Earlier I used 6â€“10px, which was too round: tab ribbon and tabs, Now Playing sheet, transport card, mini player, and every cover-art frame (Now Playing, mini player, lightbox, queue panel).

## 0.28.2
### Added
- **Mini player controls.** Next, favorite and a rating pill now sit left of the play button, on desktop and the mobile dock. The rating shows the same "4 â˜…" pill as the album cards (dimmed star when unrated); tapping it swaps in the shared five-star strip in place. All three delegate to the full player's controls. The pill style is now the shared `.p-rating-summary` in `components.css`.

### Changed
- **Previous / Next glyphs** are the standard skip icons (triangle with a bar) in the player bar, the mini player and the queue panel; new `ui.icons.prev` / `ui.icons.next`.
- **Player artist line on compilations:** when the album artist is "Various Artists" (or Various, V.A., VA) the player shows the track artist instead; new `GM.displayArtist()`. Everything else still follows the album artist.

## 0.28.1
### Fixed
- **Artist pills returned nothing.** Adding an artist pill (Genres or Albums) matched the album artist against a lowercased name only on one side, so any artist with a capital letter matched zero tracks. Both sides are now case-insensitive.

### Changed
- **One play button.** The Now Playing sheet and the player bar use the shared `.p-playpause` (same look, size and square shape as the queue panel and album cards); the duplicate overrides in `shell.css` are removed.
- **Corners match the player buttons.** The tab ribbon and its tabs, Now Playing sheet, transport and actions cards, mini player, and the cover-art frames (Now Playing, mini player, lightbox) now use the button radii (`--radius-lg` / `--radius-xl`) instead of 12â€“24px curves.
- **Queue statistics are back,** pinned under the now-playing block instead of below the list: Total tracks, Top genres and Top artists as coloured pills with counts, Albums, and Auto DJ tracks.

## 0.28.0
### Added
- **Album card â†’ Genres.** Clicking an album card (anywhere except its play, favorite, rating and select controls) opens the Genres tab with just that album's pill active. On a phone the first tap still reveals the card controls; the second opens it.
- **Queue panel is interactive.** Now-playing artwork, the standard transport (previous Â· square play/pause Â· next) and an **Auto DJ** button at the top; click any row to play it; drag the grip on an upcoming row to reorder (mouse or touch, edge auto-scroll, Esc cancels); rows show cover thumbnails and "03 - Title".
- **Queue history.** The list shows played tracks above Now playing and you can scroll back to older ones (last 200; click one to play it). New backend `history`, `POST /api/queue/jump`, `POST /api/queue/previous`. Previous now uses this shared history, so it works across devices and reloads.
- **Auto DJ providers.** `app/dj/` with a `DJProvider` interface and `NavidromeDJ` (similar songs, topped up with random songs, never repeating recent tracks). Switch DJs with `dj_provider` in `config.json`; `GET/POST /api/queue/dj`. Turning Auto DJ on fills the queue right away; off removes the Auto DJ tracks. See docs/QUEUE_DESIGN.md Â§8.

### Changed
- **Repeat no longer controls Auto DJ.** It is player-local (off / all / one); repeat-all now wraps to the oldest played track when nothing is left.
- **One play button shape:** the round play button on the mobile Now Playing sheet is replaced by the standard square one.

## 0.27.3
### Changed
- **Genre Rules panel restyled with the app's own components.** Rows show the filter as the coloured Artist/Album/Genre pills and the genre changes as the staged +/âˆ’ chips (same as the track table), a grip and run-order number, SVG edit/duplicate/delete buttons, and the shared input for renaming. Disabled rules dim. Empty state uses the shared empty-state block.
- **Header caption fixed:** the duplicate in-panel hint is gone; the drawer subtitle is the only caption and now shows live counts ("3 rules Â· 2 enabled Â· run top to bottom").
- **Captions reworded:** Run button is "Run enabled rules"; the run modal is "Review changes" (Matched / Will change / Already correct, Title column); editor sections are Name / Match tracks / Add genres / Remove genres, using the shared field labels and inputs.

## 0.27.2
### Added
- **Genres: sort by Track #** (position on the album; untagged tracks last, ties by disc, album, title). New option in the View menu; backend sort key `track_no`.

### Changed
- **"Track" sort renamed "Title"** in the Genres View menu, its View button and the table column header.
- **Albums: the "Tracks" sort is now "Track count"** so it can't be mistaken for Title or Track #.

## 0.27.1
### Added
- **Genres selection line now has the Albums "Actions" menu.** Select all matches, Play next, Add to queue, Add to favorites, Remove from favorites, and 1â€“5 star rating (Clear removes it), acting on the selected tracks. Button and menu are the shared `GM.ui.toolbarButton` / `GM.ui.popover`; the label collapses to an icon on a phone. New `POST /api/tracks/bulk-favorite` and `/api/tracks/bulk-rating`.

## 0.27.0
### Added
- **Playlists tab (prototype).** Lists Navidrome's public playlists, shows the selected one's tracklist, and plays it (Play / Shuffle, or any row). Uses the shared page scaffold, buttons, `GM.ui.trackList`, `GM.player.play` and the shared queue. New `GET /api/playlists` (public only) and `GET /api/playlists/{id}`.

### Changed
- **The "Genre node network" placeholder tab is now Playlists** (route `#playlists`; nav, bottom tab and the "Go to Playlists" keybind id `ui.playlists` renamed). A custom keybind saved under the old `ui.graph` id is dropped.

## 0.26.7
### Changed
- **Desktop: the app header and the filter toolbar now stay pinned to the top while scrolling**, on both Genres and Albums. The track table's column header pins below them, and "scroll current track into view" clears all three. Phones are unchanged (only the toolbar sticks). New `--header-h` (measured) and `--z-header`.

## 0.26.6
### Changed
- **Albums tab now uses the same toolbar as Genres.** Search box with clear âœ•, pills in a ribbon *under* the search row with a Clear button, one View button, and the selection line inside the same glass card. New shared `GM.ui.filterToolbar`, `GM.ui.selectionBar`, `GM.ui.toolbarButton`; `createFilterField({toolbar})` drives it.
- **Albums View menu matches Genres:** sort field, descending-first direction, then icon rows. "Queue all" moved from a toolbar button into this menu ("Queue all albums in this list").
- **Albums suggestions behave like Genres:** arrow keys + Enter, match highlighting, fixed popup under the ribbon, Backspace removes the last pill.
- **Albums selection line** has the Genres layout (Select page checkbox, "N selected Â· M albums", âœ•, Play/Actions that collapse to icons on a phone).

### Removed
- Albums "Draft layout" page header; the grid starts right under the toolbar. Unused `.album-queue-all`, `.album-sort-btn` and `.album-selection-*` CSS.

## 0.26.5
### Changed
- **Track titles now read "03 - Name"** in the track table (desktop and mobile), the player bar, and `GM.ui.trackList`. New `GM.trackTitle()` in `core.js` is the single formatter; tracks with no track number show the bare title.

## 0.26.4
### Changed
- **Tag Editor: "Save as Genre Rule" now asks for a name first.** A prompt dialog (new `GM.ui.prompt`) opens before the rule is created; cancelling creates nothing. `createFromFilter` takes an optional `name` and skips inline rename when given.
- **Tag Editor: "Save tag changes" now closes the drawer** after staging. The "Staged N fields" button label is replaced by a toast.

### Fixed
- Pressing Esc in a modal opened from the Tag Editor no longer also closes the drawer.

## 0.26.3
### Fixed
- **Genre rules preview crashed with a bare 500** when a rule's filter used pills.
  `rules_engine.compute_pipeline` passed a partial track view (missing
  `album_artist`) to `navidrome_reader._matches_pills`, raising `KeyError`.
  The view now carries `album_artist`, and `rules.py` maps
  `RulesEngineError` to a 400 so future failures return a readable message.
- **Tag Editor genre popup was invisible on desktop.** The popup is
  `position: fixed` but lived inside the Tag Editor drawer, whose
  `transform` re-anchored it; and its `z-index` (`--z-suggest: 45`) sat
  below the drawer (`--z-drawer: 55`). Popups moved to `<body>`; z-index
  bumped to `calc(var(--z-drawer) + 1)`.
- **Favorited albums showed no heart until hovered.** `favoriteButtonHTML`
  wrote `aria-pressed="true"` at render but not `.is-active`, which is what
  the CSS reveal rule keys off. The helper now emits `.is-active` when
  `starred`, matching `setFavoriteState`'s post-click state.
- **Genre Rules / Track Details / Genre Browser drawers only opened inside
  the Genres tab.** All four drawers were nested in `<section
  id="view-genres">`, so they were hidden when that view unmounted. Moved to
  `<body>`, alongside the other shell-level overlays.

### Changed
- **Albums card overlay redesign.** Hover: select tick top-left; stars
  top-right row 1; heart top-right row 2; play centered; art dimmed via
  `--card-dim`. Non-hover: a single star with the numeric rating (new
  `GM.controls.ratingSummaryHTML`), with the heart to its left when the
  album is favorited. The `.album-grid.selecting` rules that previously
  repositioned the heart and hid the stars are gone â€” the tick no longer
  collides with the heart.

### Added
- `--card-dim` token (`tokens.css`).
- `GM.controls.ratingSummaryHTML()` â€” compact single-star-plus-number
  rating indicator for non-interactive surfaces.

## v0.26.2
### Fixed
- **Albums tab toolbar buttons overlapping/squeezed on desktop.** The v0.26.1 "fixed buttons alignment" pass introduced a malformed `@media (max-width: 700px)` block in `albums.css` â€” an extra closing brace ended the media query one rule early, so the mobile-only `flex-wrap: nowrap` rule for the search/queue-all/sort row was applying at every screen width instead of just â‰¤700px. Fixed; that rule is now correctly scoped to mobile only. Also removed a duplicate copy of the same one-line mobile rule elsewhere in the file.
### Verified
- **UI settings persistence** (`view-state.js`, `gm.viewState.v1`): audited seed-on-boot, write-on-every-mutation-site, and the legacy `gm.hideGenrePills` migration for both the Genres and Albums tabs. No bugs found â€” filter text, pills, sort key/direction, page size, and the genre-tags toggle all correctly restore and persist.

## v0.26.1
### Added
- **fixed buttons alignment in albums tab**

## v0.26.0
### Added
- **Unified per-device view-state store** (`static/js/view-state.js`, `localStorage` key `gm.viewState.v1`) â€” one schema-driven place for every view's visual/session state. Adding a new persisted setting is one line in the schema, nothing else. Per-device by design; nothing syncs.
- **Genre Manager state is now restored on reload** â€” filter text, active pills, sort key/direction, page size, and the genre-tags visibility toggle.
- **Albums state is now restored on reload** â€” filter text, active pills, sort key/direction, page size.
### Changed
- **Default page sizes lowered** â€” Genres 500 â†’ 100, Albums 100 â†’ 50. Applies to first load and to any device with no stored value yet.
- **Genre Manager `PAGE_SIZE` is now `let`, not `const`** â€” fixes a latent bug where the pagination control's `onPageSizeChange` assigned to it and would have thrown in strict mode.
- **Genre-tags visibility toggle** now persists through the unified store instead of the old `gm.hideGenrePills` key. The legacy key is migrated on first boot and removed.
- **`gm.disableTransparency`** stays as its own key â€” it's a device-capability flag, not a view setting.
### Notes
- **Page number is not persisted** for either view â€” always restarts at 1 on boot.
- **Selection state is not persisted** for either view.
- **Clearing all filters** (the ribbon's âœ• Clear button) also resets the stored filter text and pills, so a reload doesn't bring them back. Sort and page size are preserved.

## v0.25.0
### Added
- **Debug â†’ "Disable transparency effects" toggle** â€” turns off backdrop-filter blur on the player, toolbars, tab bar and popovers (solid panels instead), to test rendering performance with/without glass on a given device. Applies instantly; state is per-device (`localStorage`), not saved to `config.json`.

## v0.24.1
### Fixed
- **Inline "Up next" on the mobile Now Playing sheet disabled** â€” it was taking over the whole sheet instead of sitting in the lower half. Feature switched off for now (see `docs/QUEUE_DESIGN.md`/code comments); â˜° opens the Queue drawer on mobile again, as before v0.24.0.

## v0.24.0
### Added
- **Mobile player dock gap is now a token** (`--player-dock-gap`, plus `--player-dock-h`/`--player-dock-bottom`), matching the change already made to the shipped `tokens.css`/`base.css`/`shell.css`.
- **Now Playing sheet shows "Up next" inline** in its lower half instead of leaving it empty; the â˜° button scrolls to it on mobile. Desktop keeps the full Queue drawer.
- **Selection panels auto-hide when idle**: the Genres selection line and the new Albums selection bar collapse to nothing until something is selected (`.selection-panel`, shared in `components.css`).
- **Albums tab: sorting** (album, artist, year, track count, rating, added â€” asc/desc) via a toolbar button and popover menu.
- **Albums tab: multi-selection** â€” a tick on every card, a floating selection bar (play / play next / add to queue / favorite / unfavorite / rate, select page or select all in the filtered list). New endpoints: `POST /api/queue/play-albums`, `/api/albums/bulk-favorite`, `/api/albums/bulk-rating`.
### Changed
- Genres tab: the View button moved from the selection line to the search row, so it stays reachable while the line is collapsed. Its menu gained "Select all on this page".

## v0.23.0
### Changed
- **Glass visual pass** â€” Genres toolbar (floating card), search fields (recessed wells), selection line (amber state), tab bar (floating dock, lit active tab), mini player and Now Playing sheet (cover-art bloom, glass control card) now sit on an ambient page glow.
- **Now Playing sheet** opens above the tab bar instead of underneath it; pending strip dot pulses.

## v0.22.0
### Added
- **Album card play** clears the queue, loads the whole album in disc/track order and starts it in one atomic call (`POST /api/queue/play-album`).
- **Album favorite and rating** now read and write the Navidrome album itself (`/api/albums/{id}/favorite`, `/rating`), not the cover track.
- **Queue all** button in the Albums toolbar adds every album in the filtered list (all pages), with add or clear-and-add.
### Fixed
- Album cards always showed no rating or star: `/api/albums` returned neither. The cache now holds album id, rating, star, disc and track numbers (refresh the library once).

## v0.21.0
### Changed
- **Genres toolbar redesigned** â€” search, selection line and pending strip now form one three-tier card with a single control height. Edit tags and a new View menu (sort, genre-tag switch, queue all) replace the separate tag, sort and queue buttons.
- **Pending-changes strip moved under the selection line** on desktop and mobile; the fixed bottom bar is removed.
### Added
- **Show genre tags switch (mobile)** in the View menu; the choice is remembered. Select page shows a partial state, and the scroll offset now follows the toolbar height.

## v0.20.6
### Changed
- **Tag editing controls moved to the top of the Tag Editor** â€” the Save tag changes / rule controls are now the first section of the form, above metadata and Genre editing.
### Fixed
- **Genre edits now activate Save tag changes** â€” Genre Add / Remove changes update the tag-editor dirty state and pending-commit banner just like metadata changes.

## v0.20.5
### Changed
- **Dedicated Tag Editor panel** â€” moved mass metadata and Genre editing out of the track-list toolbar and into a dedicated drawer opened from the tag button.
- **Metadata controls first** â€” single-value metadata fields are presented at the top of the editor, followed by Genre Add / Remove controls.
- **Mobile scroll isolation** â€” the Tag Editor drawer has its own contained scrolling surface and locks the page behind it, preventing track-list scrolling while editing on touch devices.
### Fixed
- **Preserved autoplay metadata fix** â€” the queue player continues to hydrate autoplayed tracks through the lightweight track endpoint, preventing the previously fixed `(untitled)` regression.

## v0.20.4
### Added
- **Mass Tag Edit panel** â€” the selected-track editor is now a unified Tag Edit panel containing all editable single-value metadata fields plus the existing Genre Add / Remove controls.
- **Stage before Commit** â€” Save tag changes applies the selected metadata changes to every selected track as pending edits; no files are written until the existing Commit action is pressed.
- **Safe mixed-selection editing** â€” metadata fields are opt-in via an Apply checkbox. Typing into a field automatically enables it; an enabled blank field clears that tag.
- **Batch tag commit support** â€” genre and metadata changes for each selected track are committed together with one backup per file, with per-field failure reporting.


## v0.20.3
### Fixed
- **Autoplayed tracks displayed as `(untitled)`** â€” the queue player was caching the full `/details` response, which is intended for the track-details panel and does not expose the player's top-level `track`, `artist`, and `album` fields. Autoplay now hydrates queue items through the lightweight track endpoint used by the player, while also replacing any incompatible cached detail object.


> **For any LLM/assistant working on this codebase:** the version shown in
> the app header comes from the `VERSION` file at the repo root (read by
> `app/config.py::get_version()`, served at `GET /api/version`, rendered by
> the frontend on load). On every change that ships â€” bug fix, feature,
> refactor â€” bump `VERSION` and add an entry here in the same commit/patch.
> Don't hardcode a version string anywhere else. When packaging a zip for
> the user, name it `blackcoat_v<VERSION>.zip` to match.

## v0.20.1 & v0.20.2
- Minor tweaks

## v0.20.0
- Mobile player redesigned: the docked bar is now a compact mini-player (art, title/artist, one play button) that opens a full-screen Now Playing sheet on tap, replacing the squeezed 3-row bar. Volume slider dropped on mobile (hardware buttons cover it); the dock shows live playback progress as a thin top-edge line.

## v0.19.3
### Added
- **Keybind for Queue panel now toggles visibility** â€” 
- **Public pagination control** (`GM.ui.pagination`) â€” one shared component (â€¹ Prev / Page N of M / Next â€º) with a page-size dropdown (25 / 50 / 100 / 250 / 500, max 500). Used by the Genre Manager track table and the Albums tab.
- **Albums tab pagination** â€” the `/api/albums` endpoint now accepts `page` / `page_size` and returns `{ albums, total, page, page_size }`, matching `/api/tracks`.
- **Album-scoped filter popup** â€” the Albums tab's search field now uses the same rich popup as the Genre Manager: colored section-header dots, clickable headers that expand a category, scrollable expanded lists. Counts are in **albums**; album suggestions carry no count. Discovery mode (empty search, no pills) returns randomized picks.
- **`/api/suggest` and `/api/suggest/category` `scope` parameter** (`tracks` | `albums`, default `tracks`) â€” the album scope draws from the album pool and counts in albums; the track scope is unchanged.
- **Boot restore** â€” on startup the player loads whatever the backend queue has as `current` (title, artist, album, art), set to 0:00, paused, in its collapsed state. Pressing play resumes normally; no autoscrobble fires until the track is actually played.
- **Q keybind toggles the queue panel** â€” opens if closed, closes if open.

### Changed
- **Album Artist replaces Artist globally** â€” filtering, facets, suggestions, search, and the album grid now key on the **album artist** rather than the per-track artist. A compilation with multiple track artists but one album artist shows as one album. The Genre Manager track table's **Artist column still displays the per-track artist** (unchanged).
- **Track payload now carries `album_artist`** â€” read from Navidrome's OpenSubsonic `displayAlbumArtist` (falling back to `albumArtists[0].name`, then legacy `albumArtist`, then track artist). This is the field that made compilations split into N albums when we read only the classic `albumArtist` key, which Navidrome 0.61 leaves absent for multi-artist tracks.
- **`get_albums` groups by `(album, album_artist)`** â€” and carries a union of each group's genres for the album-scoped suggest counts.

### Fixed
- Album-tab dropdown no longer shows track totals; counts are album totals.

## v0.19.2
- Mobile player bar / sort control â€” actions row (heart â†’ collapse) now stays inside the bar's frame on one line; genre-tab sort-direction toggle no longer clips the screen edge.
- Mobile track rows â€” fixed uniform height; long titles and Album (year) lines truncate instead of wrapping.
- Waterfox-Android bottom tab bar â€” no longer bounces or renders two rows tall during fast scroll.
- Filter bar â€” typed search text no longer lingers as a hidden AND-ed filter after picking a genre (suggest popup or chip); immediate render cancels any pending debounced render.
- Player star rating / favorite â€” now load for the current track; rating and starred are carried from the Subsonic response into the track cache.

## v0.19.1
- Albums view: the card overlay controls (favorite, rating, play) now have a touch fallback. On devices with no real hover, they're hidden and inert until the card is tapped once to reveal them (a second tap on a control then acts normally); an already-favorited or already-rated card stays visible/usable without that first tap. Tapping elsewhere collapses the reveal. Desktop hover behavior is unchanged.

## v0.19.0
- Merged in the parallel albums/shared-controls branch (0.17.1): album cards now show a two-line caption (title with trailing year, then artist) with hover-revealed rating stars, favorite heart, and play button over the artwork. Player-control visuals (`.p-favorite`, `.p-rating`, `.p-playpause`, opt-in `.player-control` well) were promoted into `components.css` as a public layer, with `static/js/shared/controls.js` as the single source of truth for control markup and state (`setFavoriteState`/`setRatingState`/`setPlayPauseState`) â€” `player.js` now consumes it instead of holding its own glyph strings. `player.js` also carries that branch's cross-script state pattern (`currentTrackId`/`isPlaying`/etc. assigned on `window` right after the DOM lookups) to remove load-order fragility between plain scripts. v0.18.0's player/settings/discovery work (queue keybind, `â€¦` details button, minimize glyph/position, retired close button, Debug tab) is unaffected â€” merge only touched `index.html`'s and `player.js`'s regions that both branches shared.

## v0.18.0
- Filter-bar discovery pop-down (empty search, no pills): artist and album suggestions/random-pick now respect minimum track-count floors (defaults 10 / 3, configurable in new Settings â†’ Debug tab) and always exclude "Various Artists"; typed search and active pills are unaffected.
- Genre-tag toggle button is now shown on desktop too; there it hides the tag-editing panel (not the track list's tags), matching its existing mobile behavior for the edit panel.
- Added a global "Toggle queue" keybind, default `Q`.
- Player: close/"Stop" button removed from the UI â€” the player is now always visible, minimized or expanded (handler kept in code, unused). Minimize glyph changed from `âŒ„` to `â€º` (the bar collapses to the right, not downward) and moved to be the right-most visible action. Added a new `â‹¯` "now playing details" button that opens the existing track-details panel for the current track.

## v0.17.0
- Merged in the parallel stacking-context/bug-fix branch (0.15.1â€“0.15.4): raised `--z-modal`/`--z-modal-danger`/`--z-lightbox`/`--z-toast`/`--z-suggest` so modals and the filter-suggest popup no longer sit under the sticky toolbar or tab bar; the main filter-bar suggest popup is now pinned via `calc(var(--z-player) + 1)` and its markup moved out of the sticky toolbar's own stacking context.
- Genre Browser column sort no longer changes the main track-list sort (was sharing one `th.sortable` selector across both tables).
- The mini player is now visible on app startup instead of only after the first track plays.
- "Queue all matches" now shows a confirmation dialog (add to queue vs. clear queue first) instead of queuing immediately, and fetches the match count/IDs directly from `/api/tracks` totals rather than relying on the table's cached `totalMatching`.
- Saved queue entries now hydrate their track metadata via one batched `GET /api/tracks/by-ids` call instead of one request per missing track.

## v0.16.0
- Albums tab, first layout draft: search + artist/album/genre pill filter (same pill model and `/api/suggest` backend as the track filter bar) over a grid of album cards (cover art, name (year), artist, track count). New `GET /api/albums` groups the filtered pool into one row per (album, artist). Extracted the pill-filter field out of the rule editor into a shared `createFilterField()` (`_shared.js`) so both views (and the rule editor) use one real component instead of a duplicate.

## v0.15.1
- "N selected" text is now clickable: isolates the table to just the selected tracks (no fetch â€” reused from trackCache), click again (or clear selection) to restore the normal filtered view. Reuses the existing dotted-underline "clickable text" convention from the rule list, no new button.

## v0.15.0
- Rules are now editable: new "âœŽ Edit" action per rule opens an editor modal (`static/views/rule-editor.js`) with name/enabled, a search-term + artist/album/genre pill filter section backed by `/api/suggest` (same pill model as the main filter bar), and pill-based add/remove genre lists with library-wide autocomplete (same visual pattern as the genre-edit panel). Saves via the existing `PUT /api/rules/{id}` â€” no backend changes needed.

## v0.14.4
- Filter-bar suggest popup: with a pill active, suggestions are now sorted by track count instead of randomized (randomness kept only for true discovery â€” empty search, no pills). Genre/Artist/Album section headers are now clickable, expanding to every value available in the current filtered pool via new `/api/suggest/category` endpoint. "Generate Random Filter" action now only shows with no pills and no typed search.

## v0.14.3
- Queue panel: numbered upcoming tracks, and a stats header (total tracks, top 3 genres, top 3 artists, album count, Auto DJ track count) computed from queue contents. Missing track metadata (e.g. never-rendered AutoDJ picks) is fetched on demand so stats stay accurate.

## v0.14.2
- Starting a track from the filtered table now wipes the queue and loads the filter's matches (first 500, current sort order) as upcoming, then jumps to the clicked track â€” previously this path didn't touch the queue at all. Clicking the already-playing track still just pauses/resumes.

## v0.14.1
- Added "Queue all matches" button to the filter toolbar: fetches every track matching the current filter/search/sort (paginated past the 500 API cap) and adds them to the queue via `GM.queue.add`, without disturbing current playback.

## v0.14.0
- Queue System wired end-to-end (chunk 4/4): `player.js`'s Next/Prev/auto-advance now go through the backend Queue instead of `currentPageIds` (which remains only for select-all). Added client-only Prev history stack, shuffle via backend `move()`, repeat-all mapped to backend `autoplay`. Added `GM.player.playNext`/`addToQueue`, and a Queue drawer panel (`queue-panel.js`) with drag-reorder/remove/clear. Added `/api/queue/autoplay` endpoint. Queue System is now feature-complete for v1 â€” see docs/QUEUE_DESIGN.md.

## v0.13.2
- Added `static/js/queue.js` (chunk 3/4): client queue module â€” WebSocket subscription with auto-reconnect, REST calls matching all backend endpoints, local state cache, silent 409-conflict retry. Extended `GM.api` with `patch`/body-carrying `del`. Not yet wired into `player.js` or any view.

## v0.13.1
- Added Queue System WebSocket (chunk 2/4): `/api/queue/stream` broadcasts revision/event/state on every mutation, so desktop + phone tabs stay in sync without polling. Added `navidrome_client.get_similar_songs` + wired AutoDJ v1 stub (`get_continuation`) to it â€” auto-continuation now actually refills from Navidrome's similar-songs data when the explicit queue drains. Frontend still not wired.

## v0.13.0
- Added Queue System backend (chunk 1/4): `app/queue_store.py` + `app/routes/queue.py`, REST endpoints for add/play-next/play-now/replace/remove/move/clear/shuffle/advance, revision-based conflict handling on destructive ops. No WebSocket, frontend, or AutoDJ wiring yet â€” see docs/QUEUE_DESIGN.md.

## v0.12.11
- Mobile scroll offset for the current-track scroll set to 130px (tested value).
- Deferred the current-track scroll to settle after any pending layout, and added a small desktop scroll offset (16px), to address the row landing partially cut off at the top on song switch.

## v0.12.10
- Play/Resume and Stop no longer reorder the track list. They now scroll the list so the current/just-stopped track sits at the top of the visible viewport, from all trigger points (main player, mini-player, row icon, stop).
- Added scroll offset on mobile so the scrolled-to row isn't hidden under the sticky filter toolbar.

## v0.12.9
- Mini-player play button color mapping reversed: playing = amber/glow, other state = white/no-glow.
- Play/Resume bring-to-top now fires from all three trigger paths â€” main player button, mini-player button, and resuming a track from its own row icon â€” previously only the main player button called it.

## v0.12.8
- Player buttons: removed the specular-highlight/diagonal-sheen ("golf-ball dimple") layers from the recessed-well treatment, keeping the inset shadow only.
- Mini-player (collapsed) play button now reflects play/pause state: white/no-glow while playing, amber/glow while paused â€” previously static amber/glow regardless of state.
- Mobile player layout rebuilt: art tile enlarged (40px â†’ 58px) into its own row, transport+seek and the actions cluster (heart/stars/volume/collapse) each get a full-width row instead of a cramped 3-column layout with an orphaned stars row.

## v0.12.7
- Fixed Mini-player/main player Play/Pause state styling: Play is a white glyph with no amber glow; Pause/playing is an amber glyph with glow.
- Pressing Play/Resume now also brings the current track to the top of the visible track list; this remains a DOM-only move and does not change sorting, pagination, or Next/Previous sequencing.
- Genre tags in the track list now use the same rounded 30px pill shape and teal styling as the Genre filter pills, while continuing to display only the genre name.

## v0.12.6
- Player controls: added a subtle recessed â€œgolf-ball dimpleâ€ depth treatment with a soft highlight, making the buttons feel slightly glossy while retaining the existing dark UI styling.


## v0.12.5
- Mobile player: keep the 5-star Navidrome rating control visible and touch-friendly.
- Player: add browser-side adaptive loudness normalization to reduce track-to-track volume differences without modifying source files.

# Changelog

## [0.12.4] â€” 2026-09-25
### Changed
- Search result popup default (empty search) now shows **Generate Random Filter** first, followed by three random genres, three random artists, and three random albums.
- Empty-search genre suggestions require at least 50 tracks.
- Generate Random Filter selects exactly one random eligible artist, album, or genre; genre selections also require at least 50 tracks.
- Typed search behaviour remains unchanged apart from the display order, now Genre, Artist, Album.


## [0.12.3] â€” 2026-09-25
### Added
- Mobile player: star rating is no longer hidden. `.player-actions` was already a 2-row grid with every control defaulted to row 1 (built for the transport/seek two-row rhythm) â€” `.p-rating` now takes the previously-unused row 2, spanning the full actions column.
### Changed
- Pressing Play (on any track, including next/prev/shuffle) or Stop now moves the current/just-stopped track's row to the top of the visible table. Purely a DOM move (`bringTrackToTop()`  in `table.js`) â€” doesn't touch `tracks`/`currentPageIds`, so sort order, pagination, and next/prev sequencing are unaffected. Resets on the next real `render()` (filter change, page nav, commit/discard, etc.).
### Note
- Track card single-line title truncation (both genre-tags-on and -off layouts) was already covered by 0.12.2 â€” re-verified, no further change needed.

## [0.12.2] â€” 2026-09-25
### Fixed
- Mobile track card: long titles no longer wrap to multiple lines â€” `.track-name` now truncates with an ellipsis on one line, same as the artist/album line beneath it, in both genre-tags-on and genre-tags-off card layouts.
- Keyboard shortcuts: the entire Navigation group (Go to Genre manager, Downloads, Open Settings, Focus search, etc.) was defined and rebindable in Settings â†’ Keyboard but silently did nothing â€” `keybinds.js` dispatches a `gm:keybind` event per action, and only `player.js` was listening, for `player.*` ids only. Added the missing bridge in `init.js` for the `ui.*` actions.
### Added
- Settings â†’ Backup folder now shows the folder's total size and file count, and a **Delete all backups** button with a red confirmation modal (same pattern as deleting a genre) warning that this permanently gives up the ability to revert past commits. New endpoints: `GET /api/settings/backup-info`, `POST /api/settings/backup-delete-all`.

## [0.12.1] â€” 2026-09-25
### Changed
- Replaced the track table's circular â–¶/â¸ play button with a chrome-less row-index indicator (`.track-index`): shows the track's list position by default, swaps to the play/pause glyph on hover (desktop) or while that row is the one actually playing (persistent, pulsing). No border/background â€” the row-position number is the resting state.
- Play/pause is still triggered by clicking that same slot (or Enter/Space when focused) â€” the shared `.play-btn` used by `GM.ui.trackList()` elsewhere is untouched.

## [0.12.0] â€” 2026-09-25
### Added
- **Edit Selected Genre panel rebuilt as pill-based Add/Remove fields**, replacing the old single-value text inputs. Each field is a token-input: type or pick from a popup to add a genre pill, click a pill's Ã— to remove it â€” any number of genres can be queued per field before applying, and each pill stages/unstages its add or removal across the selection immediately.
- Add field's popup lists every genre in the library (typing filters it) and lets you create a genre not yet in the DB. A top "Add all genres in selection" option unions the genres already present across the selected tracks and queues all of them as adds.
- Remove field's popup only ever lists genres actually present on the selected tracks. A top "âš  Remove all" option queues every one of them for removal.
- Saved Rules now carry the full set of queued Add/Remove pills (not just one genre each) when created from "Save as Genre Rule" â€” `POST /api/rules` and the rule engine already accepted arrays, so this is a frontend-only change.
### Removed
- The native `<datalist>`-backed autocomplete on the old Add/Remove inputs, replaced by the popups above.

## [0.11.2] â€” 2026-09-24
### Changed
- Keybinds management menu

## [0.11.1] â€” 2026-09-24
### Changed
- Restored the Navidrome favorite and rating endpoints used by the player, including token-authenticated `star`/`unstar` and `setRating` client helpers with 0â€“5 rating clamping.
- Updated player button states: the genre pill toggle uses teal when active; shuffle/repeat use the amber play-button treatment when active; the main play button loses its amber glow and uses the light text glyph while paused.

## [0.11.0] â€” 2026-09-24
### Changed
- Filter bar rebuilt: one search box filters by text and lists matching artists, albums and genres in a popup; picking one adds a pill to a one-line ribbon. Pills are ANDed and the popup only offers values that still match the current pills. Replaces the funnel button, the Artist/Album/Genre dropdowns and "Save filter as rule"; the Genre Browser opens from a new "Genres" button.
- API: `/api/tracks` and `/api/facets` take repeated `artist`, `album`, `genre` params (exact match); new `/api/suggest`. Rules saved from pills store `filter.pills`; rules saved earlier keep their substring matching.

## [0.10.0] â€” 2026-09-24
### Changed
- Sticky toolbar is now two rows: search + funnel button (opens the Artist/Album/Genre tray; badge shows active tray filters; replaces the chevron), and a results bar (select page Â· N selected Â· M matches Â· tag toggle Â· sort). The "Sort by" row is removed and the option "Date added" is now "Added".
- Player visual revamp merged: shuffle/repeat, favourite heart, rating stars, year, keyboard shortcuts, style-guide samples. Favourite and rating call `/api/tracks/{id}/favorite` and `/rating`, which the backend does not implement yet. The phone collapse button, hidden by the revamp, is restored.

## [0.9.1] â€” 2026-09-24
### Fixed
- **"No tracks match these filtersâ€¦" message was squeezed against the left edge on phones.** The Loading / empty / error messages are a single table cell spanning every column, but on a phone the table rows are flex rows and that cell picked up the narrow first/last-column width rule (34px), so the text wrapped one word per line in a sliver at the left. The three message rows now carry `state-row` / `state-cell` classes that opt out of the column widths and span the full row, centred. They also no longer show the row hover highlight or pointer cursor. On desktop the message is now exactly centred (it sat a few pixels left of centre before) and the message row is 20px shorter.
- **Commit button hidden behind the filter bar on phones.** Two causes: the pending-changes banner sat at the top of the page, so it scrolled away under the sticky filter bar as soon as you scrolled through tracks; and once its contents wrapped onto two lines at phone width, its own 60px `max-height` clipped the Commit button. On phones it is now a fixed, single-row bar directly above the bottom tab bar (`2 tracks pending` Â· Discard Â· Commit) that slides up only while there are pending changes, with full-size (`--control-h`) touch targets. It stays reachable at any scroll position.
### Changed
- The mobile player and the page's bottom padding make room for the pending-changes bar while it shows (`--commit-bar-h`, set by `body.has-pending-commit`, scoped to the Genre Manager section via `body[data-view]`). The parked (hidden) player keeps its position behind the tab bar.
- Desktop is unchanged: the banner still sits at the top of the page with the long wording ("N tracks with pending genre changes", "Commit changes to files"). The message and button carry both wordings and CSS picks one per breakpoint.
- New tokens: `--z-commit` (39, between the mobile toolbar and the player), `--tabbar-h` (52px), `--commit-bar-size` (56px), `--commit-bar-h`. Layer order in `docs/DESIGN_SYSTEM.md` updated.
- `router.js` now sets `document.body.dataset.view` to the current section name.
- The Commit button now holds markup (long/short label spans), so the commit handler saves and restores its `innerHTML` instead of `textContent`.
### Removed
- Dead `.sync-banner-inner` selector left in the 700px block of `views/genres.css`.
### Notes
- Known, not changed here: below roughly 379px of viewport width the app header row (title plus three 44px buttons) is wider than the screen, so the page can pan sideways. Present since before 0.9.0.

## [0.9.0] â€” 2026-09-23
### Added
- **Design system.** New `static/css/tokens.css` (colour, type scale, spacing, radii, control sizes, z-index layers, motion) and `docs/DESIGN_SYSTEM.md` describing how every current and future section is built. The old `base.css` / `overlays.css` / `mobile.css` are replaced by role-based files: `tokens.css` â†’ `base.css` â†’ `components.css` â†’ `shell.css` â†’ `views/<section>.css`. Responsive rules now sit next to the rule they modify; there is no separate mobile file. The rewrite was verified rule-for-rule (489 of 489 rules preserved through the re-partition) and by before/after screenshots of 18 screen states at desktop and phone widths.
- **Shared components** in `components.css`: `.ui-btn` and `.ui-icon-btn` (one size contract, tones, `.is-active` toggle state), `.ui-input` / `.ui-select`, `.modal` variants (`--wide`, `--danger`), `.ui-drawer` (right / `--left` / `--wide`), toast, and a track list. Every input, select and button on a row now shares `--control-h`.
- **Shared scripts** under `static/js/shared/` exposing `window.GM`: `GM.api`, `GM.escapeHtml`, `GM.fmt`, `GM.h`, and `GM.ui.*` (button, iconButton, chip, page, toast, modal, confirm, drawer, trackList, scrollLock, loadCss); `GM.player.play(track, {queue})` lets any section drive the shared player with its own Prev/Next queue.
- **Page scaffold** (`.page`, `.page-head`, `.page-toolbar`, `.page-body`, `GM.ui.page()`); the Genre Manager filter row and the Downloads / Graph / Albums / Artists placeholders use it.
- **Style guide** at `#styleguide` (also in the desktop nav tray): every shared component rendered live from the real CSS.
- `views/rules.css` â€” the Rules section's styles, previously injected from JavaScript at runtime.
### Changed
- Buttons in the header, toolbar, banners, modals, drawers, pagination, player (collapse/close), edit panel (+ / âˆ’), sort control and Rules drawer were migrated onto `.ui-btn` / `.ui-icon-btn`. Old feature-named button classes (`settings-btn`, `reload-library-btn`, `genre-rules-btn`, `clear-filters`, `toolbar-chevron-btn`, `pill-toggle-btn` styling, `sort-dir-btn`, `page-btn`, `btn-save/-cancel/-commit/-discard`, `rl-icon-btn`, `genre-action-*`, `danger-confirm-btn`, `detail-save-btn`) are gone. Minor visible effects: Discard now has a border; sort arrow, pagination and drawer-close buttons pick up the shared sizes; the player's collapse and close buttons are 28px instead of 24px.
- The three copy-pasted slide-in panels (Track details, Genre Browser, Genre Rules) and the Delete-genre dialog now share one drawer and one modal implementation. Panel headers are uniform (the Genre Browser / Rules headers were 4px shorter at the bottom).
- Body scroll-lock is one keyed helper (`GM.ui.scrollLock`) instead of three near-identical class pairs; opening a panel twice or closing one that isn't open can no longer leave the page locked.
- Rules section: `alert()` errors became toasts, `confirm("Delete this rule?")` became a danger confirmation, and the run-preview dialog is built with `GM.ui.modal`. Its private API and escaping helpers are gone in favour of `GM.api` / `GM.escapeHtml`.
- Pagination's 640px breakpoint merged into the 700px one (a 641â€“700px window now gets the compact pagination).
### Fixed
- **Run preview appeared underneath the Genre Rules panel.** Layers are now a named scale where modals always sit above drawers.
- **Table rules leaked into every table.** A bare `th:last-child, td:last-child { width: 34px }` (and the row hover/selected styles) applied to every table in the app, squeezing the last column of the Run-preview tables. They are now scoped to the track table.
- Track title, artist, album and error messages in the Genre Manager table were inserted as raw HTML; they are now escaped, so a title containing `&` or `<` renders correctly.
- The "Open Settings" button in the table error state would have been clipped by the fixed-width icon-button size introduced in 0.8.0; it is now a regular text button.
### Removed
- Dead CSS from the beets era (`.sync-banner*`, `.sync-progress` container/label, `.mobile-toolbar-toggle`, `.datalist-hint`, `.badge-sup-top-left`, `.search-box.genre-search`).

## [0.8.0] â€” 2026-09-23
### Changed
- **Volume popup is now vertical** (desktop + mobile): a slim 36Ã—136px popup above the speaker button with a bottom-to-top fill, replacing the horizontal slider. Built as a rotated range input with an enlarged touch target; open/close/mute behavior unchanged.
- **Mobile player restructured into three rows**: art + title/artist on top; Prev / Play / Next centered with the volume button at the right edge; and the seek bar on its own full-width row underneath with elapsed/remaining times. Play/Pause is larger (46px), transport and volume buttons are 38px, and the mobile bottom padding under the track list was increased so the taller player no longer covers the last rows.
- **Genre-tag toggle colour inverted**: the button is now green while genre tags are *shown* (default) and neutral white when they are hidden. `aria-pressed` follows the same meaning (true = tags shown); the tooltip still names the action.
- **Uniform icon buttons**: the header buttons (Reload, Rule List, Settings, and the desktop â˜° menu), the tag toggle, both funnel buttons (Clear filters, Save as Rule â€” including the copy in the Edit Selected Genre panel) and the More-filters chevron now share one size via a `--tool-btn` CSS variable (38px desktop, 44px mobile to match the search input). Funnel glyphs grew from 14px to 20px to match the tag icon.
### Notes
- "Sort by" already sits in its own row directly above the selection status bar, outside the collapsible filters tray (since 0.5.0); no change was needed.

## [0.7.0] â€” 2026-09-23
### Added
- **Player album art is now served from Navidrome.** The art frame in the player bar (and its click-to-enlarge lightbox) already existed in the frontend but had no backend to talk to, so it always showed the â™ª fallback. New endpoint `GET /api/tracks/{id}/cover` proxies Navidrome's Subsonic `getCoverArt` server-side â€” same pattern as `/stream`, so credentials never reach the browser. Accepts an optional `size` query parameter (32â€“1200, default 600) so Navidrome resizes and caches the image instead of sending a full-resolution cover; responses are browser-cached for 24 h. Unknown track, missing art, or an unreachable Navidrome all return a plain 404, which the frontend already handles by showing the â™ª glyph.
- `navidrome_client.get_cover_art()` (binary-safe counterpart to `_call()`, with a new `NavidromeNotFoundError`) and a `cover_art` field on cached tracks carrying Navidrome's own art handle (falls back to the track id when absent). Takes effect after the next library cache refresh; until then the endpoint uses the track id.
### Notes
- Navidrome serves its own generic placeholder image for items with no art rather than a 404, so art-less tracks show that placeholder instead of the â™ª glyph. No frontend files changed.

## [0.6.0] â€” 2026-09-23
### Changed
**Split the monolithic `index.html` into separate CSS and JS files.** The single-file layout â€” one `<style>` block and one inline `<script>` block â€” has been broken out into three stylesheets (`static/css/base.css`, `overlays.css`, `mobile.css`) and ten classic scripts (`static/js/api.js`, `state.js`, `combos.js`, `table.js`, `player.js`, `detail-panel.js`, `genre-panel.js`, `rule-list.js`, `settings.js`, `init.js`), each loaded in dependency order at the bottom of `<body>`. `router.js` remains an ES module and is unchanged. `escapeHtml` now lives in `state.js` so every downstream file sees it, and all `@media (max-width: â€¦)` blocks are consolidated into `mobile.css` alongside the mobile-only base rules they flip. No behavior changes â€” pure file reorganization to make the frontend maintainable.

## [0.5.0] â€” 2026-09-23
### Changed
- **Volume control is now a click-to-open popup** instead of a permanently-visible slider: a single volume button sits in the player-bar transport row (next to Prev/Play/Next) and opens a small vertical-slider popup above it on click (closes on an outside click). Replaces the old always-on rotated/vertical inline slider on desktop and the absolutely-positioned edge slider on mobile with one implementation for both.
- **Mobile now-playing bar restructured**: the seek bar is now its own full-width row directly under the transport controls (Prev/Play/Next/Volume), which are centered above it, instead of sharing a cramped row together. Elapsed/remaining time labels are shown again on mobile now that the seek row has its own space. The Play/Pause button is slightly larger on mobile for easier tapping.
- **"Sort by" moved out of the collapsible filters tray** into its own row pinned directly above the selection status bar (`#bulkBar`), on both desktop and mobile â€” it's no longer hidden behind "More filters" on mobile, and sits in a consistent spot relative to the selection bar on desktop too.
- **Genre-tag (pill) visibility toggle (ðŸ·) no longer affects the desktop "Edit Selected Genre" panel.** On mobile, hiding genre tags still collapses that panel along with the tag column (unchanged behavior). On desktop, the panel now always shows whenever at least one track is selected, regardless of the toggle's state.
- **Genre-tag toggle button restyled**: swapped the ðŸ·ï¸ emoji for a larger, monochrome (white) tag icon (SVG), and its "active"/hidden-tags state now highlights teal â€” matching the genre-chip color â€” instead of red.

## [0.4.0] â€” 2026-09-22
### Added
- **Genre-tag (pill) visibility toggle** on mobile: a new ðŸ· button in the sticky filter bar hides the genre-chips cell on every track row and folds the artist/album meta line inline after the title (ellipsis-truncated), so each track collapses to a single line. State persists across visits via `localStorage` (`gm_hide_genre_pills`).
### Changed
- **Mobile filter toolbar restructured**: the search box (and the new tag toggle) are now always visible in the sticky bar; only the secondary filters (Artist/Album/Genre combos, Sort, Clear, Save filter as Rule) collapse behind the "More filters" toggle (renamed from "Filters & Tags"). Previously the whole toolbar â€” including search and the bulk-tagging bar â€” collapsed together, so the bulk-action bar could disappear behind a collapsed toggle mid-tagging; it's now unaffected by the collapse state. Implemented via a `.secondary-filters{ display:contents }` wrapper so desktop's single-row layout is untouched.
- **Header buttons (`â†» Reload Library`, `âš™ Settings`) are icon-only at all screen sizes**, fixed 34Ã—34px, with `title`/`aria-label` for the text. Removes the text-label overflow that could push the header past the viewport edge on narrow phones.
- Clear / Save-filter-as-Rule buttons pair side-by-side on mobile instead of stacking full-width each.
- Mobile sort control gets a small "Sort by" label for clarity.
### Fixed
- Long track titles no longer wrap to a second line while the genre-tag toggle is off â€” the title+meta line truncates with an ellipsis instead.

## [0.3.2] â€” 2026-09-02
### Changed
- Removed the standalone Rule List creation form entirely. Rules are now created only via a new **"â˜† Save filter as Rule"** button in the main filter toolbar (next to CLEAR), which snapshots whatever is currently in the search/artist/album/genre filters (plus the bulk-bar's Add/Remove tag inputs, if anything is typed there) into a new rule via `POST /api/rules`. The Rule List panel opens automatically and the new row lands directly in inline rename mode â€” click any rule's name at any time to rename it in place (blur/Enter to save, Escape to cancel) instead of using a dialog. `static/views/rules.js` now exports `createFromFilter(filter, add, remove)` for this; the old full add/edit form, its fields, and the `selectRule`/`saveDraft` editor state are gone.
### Changed
- Rule List moved from its own top-level nav section (`#rules`) into a slide-in side panel launched from within the Genre Manager tab (new `â˜° Rule List` button above the commit banner in `#view-genres`), matching the existing Genre Browser panel's pattern â€” overlay, panel sliding in from the edge, scroll-locked background, Escape/backdrop-click to close. Removed the `#rules` route from `static/js/router.js` and the corresponding nav tray / bottom tab bar entries; `static/views/rules.js` is unchanged internally (still exports `mount(root)`/`unmount()`) but is now dynamically imported and mounted directly into the panel body on first open from `index.html`'s own script, rather than by the router.

## [0.3.0] â€” 2026-09-02
### Added
- **Rule List** feature (new `#rules` section, wired into both the desktop nav tray and mobile bottom tab bar): a persistent, ordered, individually enable/disable-able list of rules, each a filter (search/artist/album/genre, same shape as the existing track filter) plus a genre add/remove diff. Backed by a new `app/rules_store.py` (own `rules.json` file, not `config.json` â€” CRUD + reorder, position-based ordering, collision-safe default naming "New Rule N").
- **Two-phase run engine** (`app/rules_engine.py`): "Run" computes the net effect of all enabled rules in position order entirely in memory (`compute_pipeline`) â€” each rule's filter is evaluated against the genre state as of after prior rules' edits (sequential/live matching, not a snapshot), and per-track diffs across the whole list are collapsed into one net beforeâ†’after change, with net-no-op tracks (touched but unchanged) skipped. No file is touched during this phase. A review/dry-run screen shows per-rule match counts and the full change list before anything writes.
- **Batched, deduped commit** (`compute_pipeline`'s output â†’ `commit_changes`): applying the reviewed changes writes each affected track's file once â€” not once per rule that touched it â€” via the existing mutagen genre-writing path, with a **backup-before-write toggle** on the review screen (new `rule_list_backup_default` setting, defaults on) rather than the unconditional backup the manual per-track commit flow always does.
- New endpoints: `GET/POST /api/rules`, `PUT/DELETE /api/rules/{id}`, `POST /api/rules/{id}/duplicate`, `POST /api/rules/reorder`, `POST /api/rules/preview`, `POST /api/rules/commit`.
- `navidrome_reader.get_all_tracks()`: public unfiltered snapshot accessor, added for the rules engine's own filter-matching walk (it needs to match against a genre state it mutates rule-by-rule, not a single static filtered result).

## [0.2.0] â€” 2026-08-23
### Added
- Navigation shell for future sections: a slide-out nav tray on desktop (opened via the header's `â˜°` button, closes on selection, backdrop click, or `Esc`) and an icon bottom tab bar on mobile (`â‰¤700px`, matching the existing mobile breakpoint), both driven by the same route state.
- A minimal client-side hash router (`static/js/router.js`, loaded as an ES module) mapping `#genres`, `#downloads`, `#graph`, `#albums`, `#artists` to views. Unknown/empty hashes fall back to `#genres`. Routing is entirely client-side â€” no backend route changes.
- Stub view modules for the not-yet-built sections (`static/views/downloads.js`, `graph.js`, `albums.js`, `artists.js`), each exporting a `mount(root)` / `unmount()` contract via a shared placeholder renderer (`static/views/_shared.js`). Dynamically `import()`ed on first visit to their route, and unmounted (for future cleanup â€” e.g. destroying a Cytoscape instance in `graph.js`) when navigating away.
- Future LLM/developer note: when a stub view becomes real, keep its `mount`/`unmount` contract â€” the router calls `unmount()` on every navigation away from a dynamic view, so that's the place to clear timers/listeners/instances. The `genres` view is the exception: it's the pre-existing, always-in-DOM app content (`#view-genres`), shown/hidden rather than mounted/unmounted so its filters/table/selection state survives switching to another view and back.

### Changed
- Moved the Settings modal out of the genre-manager view section so it stays reachable from every view, not just `#genres`.

## [0.1.4] â€” 2026-08-20
### Fixed
- Genre filtering (via the Genre Browser "Apply filter" action, and the main track filters) now matches genre tags exactly instead of by substring. Previously, filtering by `Hardcore` also matched genres like `Happy Hardcore` or `UK Hardcore`; now only tracks with a genre tag equal to `Hardcore` are returned. This affects `app/navidrome_reader.py::_matches()`, which is shared by track listing and facet computation.

## [0.1.3] â€” 2026-08-19
### Changed
- The multi-select "Add" genre tag input now suggests every genre in the library (via `GET /api/genres`), instead of only genres present in the currently filtered/visible tracks. The "Remove" genre input is unchanged and still suggests only genres from the filtered facets.

## [0.1.2] â€” 2026-08-19
### Added
- Added a single-source-of-truth `VERSION` file at the repository root.
- Added `GET /api/version` so the frontend reads the version from `VERSION` rather than hard-coding it.
- Displayed the application version directly under the Genre Manager title.
- Added explicit versioning instructions to `VERSION` so future LLMs/developers know to update that file only and record changes in this changelog.

### Changed
- Added the Genre Manager logo to the header.
- Added a **Reload Library** control to refresh the application library cache.
- Added `navidrome_db_path` to Settings and ensured it is persisted in `config.json` without being overwritten by defaults.
- Removed the `/` separator caption from the multi-selection tag-editing controls.
- Changed genre track lookup/deletion to pass the genre as the `genre` query parameter (`/api/genres/tracks?genre=...`) instead of embedding it in the URL path. This avoids path-encoding ambiguity for genres such as `Club/Dance`.

