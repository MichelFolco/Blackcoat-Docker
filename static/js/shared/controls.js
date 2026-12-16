// static/js/shared/controls.js
// Public control factories. Loaded as a PLAIN script (not a module) so that
// player.js — which relies on top-level globals like currentTrackId staying
// in global scope — can keep being a plain script too. Everything is exposed
// on window.GM.controls and read from there by callers.
//
// The favorite button renders BOTH glyphs (outline + fill) and lets CSS swap
// which one is visible. That is what enables hover-to-fill on any surface,
// not just on click. JS never touches innerHTML for the heart — it only
// toggles aria-pressed / .is-active via setFavoriteState(). The same
// .is-active class is emitted at render time when the item is already
// starred, so a freshly-rendered favorited button is styled identically to
// one that was just clicked.

(function () {
  window.GM = window.GM || {};

  const ICON_PLAY  = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';
  const ICON_PAUSE = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>';

  const HEART_OUTLINE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5S3.5 14.5 3.5 8.9a4.4 4.4 0 0 1 8.5-1.6A4.4 4.4 0 0 1 20.5 8.9c0 5.6-8.5 11.6-8.5 11.6z"/></svg>';
  const HEART_FILL    = '<svg viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M12 20.5S3.5 14.5 3.5 8.9a4.4 4.4 0 0 1 8.5-1.6A4.4 4.4 0 0 1 20.5 8.9c0 5.6-8.5 11.6-8.5 11.6z"/></svg>';

  /* ---------------------------------------------------------------- markup
     Each helper returns an HTML string so it can be dropped straight into a
     template literal. `extraClass` is where callers add view-specific hooks
     (e.g. "album-card-fav") without forking the base markup. */

  function favoriteButtonHTML({ starred = false, id = "", extraClass = "" } = {}) {
    return `<button class="p-favorite ${starred ? "is-active" : ""} ${extraClass}" type="button"
                    ${id ? `id="${id}"` : ""}
                    aria-label="Favorite" aria-pressed="${starred}">
      <span class="p-favorite-icon p-favorite-outline">${HEART_OUTLINE}</span>
      <span class="p-favorite-icon p-favorite-fill">${HEART_FILL}</span>
    </button>`;
  }

  function ratingHTML({ rating = 0, extraClass = "" } = {}) {
    let stars = "";
    for (let n = 1; n <= 5; n++) {
      stars += `<button type="button" data-rating="${n}"
                  class="${n <= rating ? "is-rated" : ""}"
                  aria-label="${n} star${n === 1 ? "" : "s"}">${STAR_GLYPH}</button>`;
    }
    return `<div class="p-rating ${extraClass}" role="group" aria-label="Rating" data-rating="${rating}">${stars}</div>`;
  }

  /* Non-hover rating display for album cards (and anywhere else that wants a
     compact "already rated" indicator instead of an interactive 5-star row).
     A single filled star with the numeric rating next to it; returns "" when
     the rating is 0 so the caller can drop it into a template unconditionally. */
  function ratingSummaryHTML({ rating = 0, extraClass = "" } = {}) {
    const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    if (!n) return "";
    return `<span class="p-rating-summary ${extraClass}" aria-label="${n} star${n === 1 ? "" : "s"}">
      <span class="p-rating-summary-num">${n}</span>
      <svg class="p-rating-summary-star" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7 6.1 20.8l1.2-6.6L2.5 9.5l6.6-.9z"/></svg>
    </span>`;
  }

  function playPauseButtonHTML({ playing = false, trackId = null, extraClass = "" } = {}) {
    return `<button class="ui-icon-btn player-control p-playpause ${extraClass} ${playing ? "is-playing" : ""}"
                    type="button"
                    aria-label="${playing ? "Pause" : "Play"}"
                    ${trackId != null ? `data-track-id="${trackId}"` : ""}>
      ${playing ? ICON_PAUSE : ICON_PLAY}
    </button>`;
  }

  /* The one play / shuffle / add-to-queue control set. Every page that starts playback of a collection (a playlist,
     an album or artist screen, a selection of albums or tracks) uses this and nothing else: the standard square
     play button (.p-playpause) with the player's own shuffle and queue glyphs beside it.
       GM.controls.playActions({onPlay, onShuffle, onQueue, disabled}) -> <div class="play-actions">
       el.setDisabled(bool) greys all three. Handlers may be async. */
  function playActions({ onPlay, onShuffle, onQueue, disabled = false } = {}) {
    const ui = window.GM.ui;
    const wrap = document.createElement("div");
    wrap.className = "play-actions";
    const play = document.createElement("button");
    play.type = "button";
    play.className = "ui-icon-btn player-control p-playpause play-actions-play";
    play.title = "Play";
    play.setAttribute("aria-label", "Play");
    play.innerHTML = ICON_PLAY;
    play.addEventListener("click", () => onPlay && onPlay());
    const shuffle = ui.iconButton({ icon: ui.icons.shuffle, size: "sm", class: "player-control play-actions-shuffle", title: "Shuffle", onClick: () => onShuffle && onShuffle() });
    const queue = ui.iconButton({ icon: ui.icons.queueAdd, size: "sm", class: "player-control play-actions-queue", title: "Add to queue", onClick: () => onQueue && onQueue() });
    shuffle.setAttribute("aria-label", "Shuffle");
    queue.setAttribute("aria-label", "Add to queue");
    wrap.append(play, shuffle, queue);
    wrap.setDisabled = (d) => [play, shuffle, queue].forEach((b) => { b.disabled = !!d; });
    wrap.setDisabled(disabled);
    return wrap;
  }

  /* The add-to-queue / play-next glyph buttons (collection screens' play trays, the Albums and Artists cards). One title, one
     glyph, everywhere.
       GM.controls.queueAction('add' | 'next', onClick) -> {title, icon, onClick}   for a details screen's playTray
       GM.controls.queueButtonHTML('add' | 'next')       -> markup for a card (handled by the view's click handler: data-act) */
  const QUEUE_SVG = (d) => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const QUEUE_KINDS = {
    add:  { title: "Add to queue", icon: QUEUE_SVG('<path d="M4 6h11M4 11h11M4 16h6"/><path d="M18 13v7M14.5 16.5h7"/>') },
    next: { title: "Insert in queue (play next)", icon: QUEUE_SVG('<path d="M4 5h16M4 19h16M4 14h6"/><path d="M15 8v8M12 13l3 3 3-3"/>') },
  };
  function queueAction(kind, onClick) {
    const k = QUEUE_KINDS[kind];
    return { title: k.title, icon: k.icon, onClick };
  }
  function queueButtonHTML(kind) {
    const k = QUEUE_KINDS[kind];
    return `<button type="button" class="ui-icon-btn ui-icon-btn--sm player-control album-card-act" data-act="${kind}" title="${k.title}" aria-label="${k.title}">${k.icon}</button>`;
  }

  /* The player's shuffle glyph button, for panels that carry their own (the queue panel). */
  function shuffleButton({ onClick, class: cls = "" } = {}) {
    const ui = window.GM.ui;
    const b = ui.iconButton({ icon: ui.icons.shuffle, size: "sm", class: ("player-control " + cls).trim(), title: "Shuffle", onClick: () => onClick && onClick() });
    b.setAttribute("aria-label", "Shuffle");
    return b;
  }

  /* The per-row play control of every track list: the row number that turns into a play / pause glyph on hover.
     One markup everywhere (Library table, playlists, album details, GM.ui.trackList); player.js keeps the glyph in
     sync with playback through the .track-index class.
       GM.controls.trackIndexHTML({id, title, number, active}) */
  function trackIndexHTML({ id, title = "", number = "", active = false } = {}) {
    const esc = window.GM.escapeHtml;
    return `<span class="track-index ${active ? "is-playing" : ""}" data-id="${esc(String(id))}" role="button" tabindex="0"
                aria-label="${active ? "Pause" : "Play"} ${esc(title)}">
      <span class="track-index-num">${esc(String(number))}</span>
      <span class="track-index-glyph">${active ? "⏸" : "▶"}</span>
    </span>`;
  }

  /* The previous / play-pause / next trio, built exactly like the player bar's (small prev and next, the standard
     square play button between). Any panel that needs transport buttons uses this; handlers get no arguments.
       GM.controls.transportButtons({trackId, onPrev, onPlayPause, onNext, playClass}) -> {prev, play, next} */
  function transportButtons({ trackId = null, onPrev, onPlayPause, onNext, playClass = "" } = {}) {
    const ui = window.GM.ui;
    const prev = ui.iconButton({ icon: ui.icons.prev, size: "sm", class: "player-control", title: "Previous track", onClick: () => onPrev && onPrev() });
    const next = ui.iconButton({ icon: ui.icons.next, size: "sm", class: "player-control", title: "Next track", onClick: () => onNext && onNext() });
    prev.setAttribute("aria-label", "Previous track");
    next.setAttribute("aria-label", "Next track");
    const tpl = document.createElement("template");
    tpl.innerHTML = playPauseButtonHTML({ trackId, extraClass: playClass }).trim();
    const play = tpl.content.firstElementChild;
    play.addEventListener("click", () => onPlayPause && onPlayPause());
    return { prev, play, next };
  }

  /* -------------------------------------------------------------- updates
     Imperative helpers for mutating an already-rendered control in place.
     Callers should use these instead of poking classList / innerHTML by hand. */

  function setFavoriteState(btn, starred) {
    btn.setAttribute("aria-pressed", String(starred));
    btn.classList.toggle("is-active", starred);
  }

  function setRatingState(host, rating) {
    host.dataset.rating = String(rating);
    host.querySelectorAll("button[data-rating]").forEach((b) => {
      b.classList.toggle("is-rated", Number(b.dataset.rating) <= rating);
    });
  }

  function setPlayPauseState(btn, playing) {
    btn.classList.toggle("is-playing", playing);
    btn.setAttribute("aria-label", playing ? "Pause" : "Play");
    btn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
  }

  /* Rating picker: a compact "4★" display (an empty star when unrated) that IS the control. Clicking it swaps in
   * the five-star setter; picking a star (the same star again clears) saves through onChange(n) and folds back to
   * the display. Clicking elsewhere or Esc folds it back without changing anything. A failed save rolls the value
   * back. Returns a DOM element. Used by the detail screens; usable anywhere a row wants a one-glyph rating.
   *   GM.controls.ratingPicker({rating, onChange(n) -> Promise, extraClass}) */
  const STAR_PATH = "M12 2.5l2.9 6.1 6.6.9-4.8 4.7 1.2 6.6L12 17.7 6.1 20.8l1.2-6.6L2.5 9.5l6.6-.9z";
  // The rating buttons draw this SVG (it takes the button's colour and font size); a text star would depend on the OS font.
  const STAR_GLYPH = `<svg class="star-glyph" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="${STAR_PATH}"/></svg>`;
  function ratingDisplayHTML(n) {
    const label = n ? `${n} star${n === 1 ? "" : "s"}` : "Not rated";
    return `<button type="button" class="p-rating-summary p-rating-pick-display ${n ? "" : "is-empty"}"
              title="${label} — click to rate" aria-label="${label}. Click to rate">
      ${n ? `<span class="p-rating-summary-num">${n}</span>` : ""}
      <svg class="p-rating-summary-star" viewBox="0 0 24 24" aria-hidden="true"><path d="${STAR_PATH}"/></svg>
    </button>`;
  }
  function ratingPicker({ rating = 0, onChange, extraClass = "" } = {}) {
    const host = document.createElement("span");
    host.className = `p-rating-pick ${extraClass}`;
    let value = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    let stopWatching = null;

    function showDisplay() {
      if (stopWatching) { stopWatching(); stopWatching = null; }
      host.innerHTML = ratingDisplayHTML(value);
    }
    function showEditor(focusIt) {
      host.innerHTML = ratingHTML({ rating: value });
      const onDown = (e) => { if (!host.contains(e.target)) showDisplay(); };
      const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); showDisplay(); } };
      document.addEventListener("pointerdown", onDown, true);
      document.addEventListener("keydown", onKey, true);
      stopWatching = () => {
        document.removeEventListener("pointerdown", onDown, true);
        document.removeEventListener("keydown", onKey, true);
      };
      if (focusIt) { // opened from the keyboard: keep focus inside the setter
        const btns = host.querySelectorAll("button[data-rating]");
        (btns[Math.max(0, value - 1)] || btns[0]).focus({ preventScroll: true });
      }
    }

    host.addEventListener("click", async (e) => {
      if (e.target.closest(".p-rating-pick-display")) { showEditor(e.detail === 0); return; }
      const star = e.target.closest(".p-rating button[data-rating]");
      if (!star) return;
      const before = value;
      const clicked = Number(star.dataset.rating);
      value = before === clicked ? 0 : clicked;   // same star again clears, like everywhere else
      showDisplay();
      try { if (onChange) await onChange(value); }
      catch (err) {
        value = before; showDisplay();
        window.GM.ui.toast("Couldn't update the rating.", { kind: "error" });
      }
    });
    showDisplay();
    return host;
  }

  /* Hover/keyboard-focus preview for EVERY .p-rating, present or created later: pointing at star N sets
   * data-hover-count=N on the group, and the shared CSS lights stars 1..N (and dims the rest). One delegated
   * listener instead of per-widget wiring, so the player, the queue, album cards and any future view behave
   * the same. Mouse only (a tap would leave a stuck preview); keyboard focus counts when it is a focus ring. */
  function hoverHost(ev) {
    const btn = ev.target.closest && ev.target.closest(".p-rating button[data-rating]");
    return btn ? { btn, host: btn.closest(".p-rating") } : null;
  }
  document.addEventListener("pointerover", (ev) => {
    if (ev.pointerType && ev.pointerType !== "mouse") return;
    const hit = hoverHost(ev);
    if (hit) hit.host.setAttribute("data-hover-count", hit.btn.dataset.rating);
  });
  document.addEventListener("pointerout", (ev) => {
    if (ev.pointerType && ev.pointerType !== "mouse") return;
    const host = ev.target.closest && ev.target.closest(".p-rating");
    if (host && !(ev.relatedTarget && host.contains(ev.relatedTarget))) host.removeAttribute("data-hover-count");
  });
  document.addEventListener("focusin", (ev) => {
    const hit = hoverHost(ev);
    if (hit && hit.btn.matches(":focus-visible")) hit.host.setAttribute("data-hover-count", hit.btn.dataset.rating);
  });
  document.addEventListener("focusout", (ev) => {
    const host = ev.target.closest && ev.target.closest(".p-rating");
    if (host) host.removeAttribute("data-hover-count");
  });

  window.GM.controls = {
    ICON_PLAY,
    ICON_PAUSE,
    HEART_OUTLINE,
    HEART_FILL,
    favoriteButtonHTML,
    ratingHTML,
    ratingSummaryHTML,
    ratingPicker,
    playPauseButtonHTML,
    playActions,
    queueAction,
    queueButtonHTML,
    shuffleButton,
    transportButtons,
    trackIndexHTML,
    setFavoriteState,
    setRatingState,
    setPlayPauseState,
  };
})();
