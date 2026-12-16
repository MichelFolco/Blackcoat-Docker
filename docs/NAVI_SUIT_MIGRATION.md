# Moving from the stand-alone Navi Suit to Blackcoat

Navi Suit (the yt-dlp downloader with beets ID) is part of Blackcoat from 0.59.0 on: the Downloads tab, Settings > Beets, and Identify with beets. The stand-alone app is retired. This is what to do once.

1. **Bring the data over.** From the Blackcoat folder:
   `python tools/import_navi_suit.py "C:\path\to\old\navi_suit"`
   It copies `_app_settings.json` and `download_history.jsonl` and never overwrites anything. Blackcoat imports the settings at its next start into the `downloads` section of `config.json`, and renames the file `_app_settings.json.migrated`.
2. **Start Blackcoat** (`Blackcoat.bat`), then open **Settings > Beets** and check: the beets command, the Auto ID config, the NO MATCH config, the NO MATCH folder. These were hardcoded in the old app; they come from your settings file now.
3. **Create the re-identify config** (Settings > Beets, profile "Library re-identify", "Create from the Auto ID config") if you want to use Identify with beets on tracks already in the library.
4. **Stop the old app**: quit its tray icon and remove it from startup. It used port 8733; Blackcoat serves everything on its own port, so a phone over Tailscale needs no second address.
5. **Delete the old folder** when you are happy. Nothing reads from it any more.

What changed for you:
- One process, one port, one tray icon. A restart of Blackcoat interrupts running downloads (yt-dlp and beets already ran as child processes).
- Beets runs one job at a time across the whole app. A genre commit on a file beets is working on gets a 409; commits on other files are never blocked.
- The old app's own pages (queue, NO MATCH review) are now the Downloads tab and the full-screen review panel; the review works from a phone and can be taken over from another device.
- Per-install paths are in `config.json` (`downloads`), not in code.
