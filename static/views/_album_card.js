// The album card's overlay controls and what they do, shared by the Albums tab and For you.
// Each view keeps its own card frame, touch reveal and "open the album" handling.
const { api, ui } = window.GM;

export function albumCardControlsHTML({ rating = 0, starred = false } = {}) {
  const C = window.GM.controls;
  const stars = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return C.ratingHTML({ rating: stars, extraClass: "album-card-rating" })
    + C.favoriteButtonHTML({ starred: !!starred, extraClass: "album-card-fav" })
    + C.ratingSummaryHTML({ rating: stars, extraClass: "album-card-rating-summary" })
    + C.playPauseButtonHTML({ extraClass: "album-card-play" })
    + `<div class="album-card-tray"><div class="album-card-tray-side">${C.queueButtonHTML("add")}${C.queueButtonHTML("next")}</div></div>`;
}

const NO_ID = "This album has no Navidrome id yet — reload the library.";
const toast = (text) => ui.toast(text, { kind: "error" });

async function send(path, payload) {
  const res = await api.post(path, payload);
  if (res && res.ok === false) throw new Error(res.error || "request failed");
  return res;
}

async function playAlbum(album, artist) {
  const res = await api.post("/api/queue/play-album", { album, artist, source: "album" });
  if (res.started_track) window.GM.player.startTrack(res.started_track);
}

// Returns true when the click was on a control. `onPlay` replaces the default "play the whole album";
// `onStarred` / `onRated` report a change the server accepted.
export function albumCardAction(ev, card, { album, artist, albumId, onPlay, onStarred, onRated }) {
  const hit = (sel) => { const el = ev.target.closest(sel); return el && card.contains(el) ? el : null; };

  const act = hit(".album-card-act");
  if (act) {
    const add = act.dataset.act === "add";
    api.post("/api/queue/play-albums", { albums: [{ album, artist }], mode: add ? "add" : "next", source: "album" })
      .catch((err) => toast((err && err.message) || (add ? "Couldn't add the album to the queue." : "Couldn't queue the album.")));
    return true;
  }

  const play = hit(".album-card-play");
  if (play) {
    if (play.disabled) return true;
    play.disabled = true;
    Promise.resolve()
      .then(() => (onPlay ? onPlay() : playAlbum(album, artist)))
      .catch((err) => { console.warn("Could not play album:", err); toast("Couldn't play that album."); })
      .finally(() => { play.disabled = false; });
    return true;
  }

  const fav = hit(".p-favorite"), star = hit(".p-rating button[data-rating]");
  if (!fav && !star) return !!hit(".p-rating");
  if (!albumId) { toast(NO_ID); return true; }
  const base = `/api/albums/${encodeURIComponent(albumId)}/`;
  if (fav) {
    const C = window.GM.controls, on = fav.getAttribute("aria-pressed") !== "true";
    C.setFavoriteState(fav, on);
    fav.disabled = true;
    send(base + "favorite", { starred: on })
      .then(() => onStarred && onStarred(on))
      .catch((err) => { C.setFavoriteState(fav, !on); toast(`Couldn't update the favourite: ${(err && err.message) || "unknown error"}`); })
      .finally(() => { fav.disabled = false; });
  } else {
    const C = window.GM.controls, host = star.closest(".p-rating");
    const before = Number(host.dataset.rating) || 0;
    const next = before === Number(star.dataset.rating) ? 0 : Number(star.dataset.rating);   // same star again clears
    C.setRatingState(host, next);
    send(base + "rating", { rating: next })
      .then(() => onRated && onRated(next))
      .catch((err) => { C.setRatingState(host, before); toast(`Couldn't update the rating: ${(err && err.message) || "unknown error"}`); });
  }
  return true;
}
