"""Now-playing toast drawn on the PC's own screen, above other windows, including a game.

A browser notification is not enough for this: it needs the browser to have focus rights and Windows hides ordinary toasts over
full-screen apps. This module draws its own small window instead (tkinter, so nothing extra to install; Pillow, already needed by
the tray launcher, loads the cover). The window is topmost, never takes focus, ignores the mouse and fades out by itself.

What works: games in windowed or "borderless windowed" mode, which is how most Steam games run today. What cannot work: a game in
exclusive full-screen, which owns the whole display; no window of another program can be drawn over it.

Windows only. The server and the toast must be on the same PC: the route (routes/now_playing.py) refuses other machines.
"""
from __future__ import annotations

import io
import queue
import sys
import threading
from pathlib import Path

from .display_names import album_name

HOLD_MS = 5000          # how long the toast stays fully visible
FADE_IN_MS = 160
FADE_OUT_MS = 450
WIDTH, HEIGHT, ART = 400, 108, 84
MARGIN = 24             # distance from the corner of the work area (the screen minus the taskbar)

# Colours of the app (static/css/tokens.css): the panel, its edge, the text, the dim text and the app's amber
BG, EDGE, TEXT, DIM, ACCENT = "#201d19", "#3a352e", "#e9e3d8", "#9c9485", "#e8a33d"

# Fonts of the Queue tab's now-playing captions: the track in Barlow Condensed Bold, artist and album in IBM Plex Mono. The two
# files ship with the app (app/assets/fonts, SIL Open Font License) and are loaded for this process only; when they cannot be, the
# nearest Windows fonts stand in.
FONT_DIR = Path(__file__).resolve().parent / "assets" / "fonts"
FONT_FILES = ("BarlowCondensed-Bold.ttf", "IBMPlexMono-Regular.ttf")

_lock = threading.Lock()
_thread: "_Overlay | None" = None
_failed = ""            # why the overlay cannot run here, once known


def support() -> tuple[bool, str]:
    """(supported, reason when not)."""
    if not sys.platform.startswith("win"):
        return False, "The toast is drawn with Windows calls; it is available on Windows only."
    if _failed:
        return False, _failed
    try:
        import tkinter  # noqa: F401
        from PIL import Image, ImageTk  # noqa: F401
    except Exception as e:  # noqa: BLE001
        return False, f"Needs tkinter and Pillow ({type(e).__name__}: {e}). Not available in Docker."
    return True, ""


def one_line(text: str, limit: int) -> str:
    text = " ".join((text or "").split())
    return text if len(text) <= limit else text[: limit - 1].rstrip() + "\u2026"


def album_line(album: str, year) -> str:
    """"Album (2001)", "Album" without a year, "(2001)" never alone."""
    album = album_name(album).strip()                  # without its pressing, as everywhere in the app
    y = str(year).strip() if year else ""
    return f"{album} ({y})" if album and y else album


def show(title: str, album: str, year, artist: str, image: bytes | None) -> tuple[bool, str]:
    """Queue a toast (a toast already on screen is replaced). Returns (queued, reason when not)."""
    global _thread
    ok, why = support()
    if not ok:
        return False, why
    with _lock:
        if _thread is None or not _thread.is_alive():
            _thread = _Overlay()
            _thread.start()
    _thread.q.put({"title": one_line(title, 60) or "(untitled)", "album": one_line(album_line(album, year), 64),
                   "artist": one_line(artist, 64), "image": image})
    return True, ""


class _Overlay(threading.Thread):
    """Owns the one tkinter root; every window is made and destroyed on this thread."""

    def __init__(self):
        super().__init__(name="now-playing-toast", daemon=True)
        self.q: "queue.Queue[dict]" = queue.Queue()
        self.root = None
        self.win = None
        self.photo = None
        self.job = None
        self.fonts = {}

    def run(self):
        global _failed
        try:
            import ctypes
            try:
                ctypes.windll.shcore.SetProcessDpiAwareness(2)   # sharp text on scaled displays
            except Exception:  # noqa: BLE001
                pass
            import tkinter as tk
            import tkinter.font as tkfont
            self.tk = tk
            self.root = tk.Tk()
            self.root.withdraw()
            self.fonts = self._load_fonts(tkfont)
        except Exception as e:  # noqa: BLE001
            _failed = f"The toast window could not start ({type(e).__name__}: {e})."
            return
        self.root.after(80, self._poll)
        self.root.mainloop()

    # ---- on the overlay thread only -------------------------------------------------------------------------------
    @staticmethod
    def _load_fonts(tkfont) -> dict:
        """(family, size, weight) tuples for the three text styles; the app's own fonts when they load, else close Windows ones."""
        import ctypes
        for name in FONT_FILES:
            try:
                ctypes.windll.gdi32.AddFontResourceExW(str(FONT_DIR / name), 0x10, 0)      # FR_PRIVATE: this process only
            except Exception:  # noqa: BLE001
                pass
        have = {f.lower() for f in tkfont.families()}
        title = "Barlow Condensed" if "barlow condensed" in have else "Segoe UI Semibold"
        mono = "IBM Plex Mono" if "ibm plex mono" in have else "Consolas"
        return {"kicker": (mono, 8, "bold"), "title": (title, 16 if title == "Barlow Condensed" else 12, "bold" if title == "Barlow Condensed" else "normal"),
                "artist": (mono, 10, "normal"), "album": (mono, 9, "normal")}

    def _poll(self):
        try:
            msg = None
            while True:
                msg = self.q.get_nowait()          # only the newest one matters
        except queue.Empty:
            pass
        if msg:
            try:
                self._display(msg)
            except Exception:  # noqa: BLE001 - a toast is cosmetic; never take the thread down
                self._close()
        self.root.after(80, self._poll)

    def _close(self):
        if self.job:
            try:
                self.root.after_cancel(self.job)
            except Exception:  # noqa: BLE001
                pass
            self.job = None
        if self.win is not None:
            try:
                self.win.destroy()
            except Exception:  # noqa: BLE001
                pass
            self.win = None
        self.photo = None

    def _work_area(self):
        import ctypes
        from ctypes import wintypes
        rect = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x0030, 0, ctypes.byref(rect), 0):   # SPI_GETWORKAREA
            return rect.left, rect.top, rect.right, rect.bottom
        return 0, 0, self.root.winfo_screenwidth(), self.root.winfo_screenheight()

    def _display(self, m: dict):
        tk = self.tk
        self._close()
        win = tk.Toplevel(self.root)
        self.win = win
        win.overrideredirect(True)
        win.attributes("-topmost", True)
        win.attributes("-alpha", 0.0)
        win.configure(bg=EDGE)
        left, top, right, bottom = self._work_area()
        x, y = right - WIDTH - MARGIN, bottom - HEIGHT - MARGIN
        win.geometry(f"{WIDTH}x{HEIGHT}+{x}+{y}")

        body = tk.Frame(win, bg=BG)
        body.place(x=1, y=1, width=WIDTH - 2, height=HEIGHT - 2)
        tk.Frame(body, bg=ACCENT, width=3).place(x=0, y=0, width=3, height=HEIGHT - 2)

        art = self._cover(m.get("image"))
        pad = (HEIGHT - 2 - ART) // 2
        if art:
            holder = tk.Label(body, image=art, bg=EDGE, bd=0)
        else:                                   # no cover: a note glyph in a square of the panel's edge colour
            holder = tk.Label(body, text="\u266a", bg=EDGE, fg=DIM, font=("Segoe UI", 28))
        holder.place(x=pad + 3, y=pad, width=ART, height=ART)
        tx = pad + 3 + ART + 14
        tw = WIDTH - 2 - tx - 12
        f = self.fonts
        tk.Label(body, text="NOW PLAYING", bg=BG, fg=ACCENT, font=f["kicker"], anchor="w").place(x=tx, y=9, width=tw)
        tk.Label(body, text=m["title"], bg=BG, fg=TEXT, font=f["title"], anchor="w").place(x=tx, y=24, width=tw)
        tk.Label(body, text=m["artist"], bg=BG, fg=TEXT, font=f["artist"], anchor="w").place(x=tx, y=55, width=tw)
        tk.Label(body, text=m["album"], bg=BG, fg=DIM, font=f["album"], anchor="w").place(x=tx, y=76, width=tw)

        win.update_idletasks()
        self._window_flags(win)
        self._fade(0.0, 0.96, FADE_IN_MS, then=lambda: self._hold(win))

    def _cover(self, data):
        if not data:
            return None
        try:
            from PIL import Image, ImageTk
            img = Image.open(io.BytesIO(data)).convert("RGB")
            img = img.resize((ART, ART), Image.LANCZOS)
            self.photo = ImageTk.PhotoImage(img, master=self.root)
            return self.photo
        except Exception:  # noqa: BLE001
            return None

    def _window_flags(self, win):
        """Never take focus, stay out of Alt+Tab, let clicks through, and sit above everything (a game's window included)."""
        import ctypes
        u = ctypes.windll.user32
        hwnd = u.GetParent(win.winfo_id()) or win.winfo_id()
        GWL_EXSTYLE = -20
        style = u.GetWindowLongW(hwnd, GWL_EXSTYLE)
        style |= 0x08000000 | 0x00000080 | 0x00000020 | 0x00080000 | 0x00000008   # NOACTIVATE TOOLWINDOW TRANSPARENT LAYERED TOPMOST
        u.SetWindowLongW(hwnd, GWL_EXSTYLE, style)
        self._hwnd = hwnd
        self._raise()

    def _raise(self):
        import ctypes
        try:
            # HWND_TOPMOST, no move/size, no activation, show
            ctypes.windll.user32.SetWindowPos(self._hwnd, -1, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010 | 0x0040)
        except Exception:  # noqa: BLE001
            pass

    def _fade(self, a0, a1, ms, then=None):
        steps = max(1, ms // 30)
        win = self.win

        def step(i=0):
            if self.win is not win:
                return
            try:
                win.attributes("-alpha", a0 + (a1 - a0) * i / steps)
            except Exception:  # noqa: BLE001
                return
            if i >= steps:
                self.job = None
                if then:
                    then()
                return
            self.job = self.root.after(30, lambda: step(i + 1))

        step()

    def _hold(self, win):
        left = [HOLD_MS]

        def tick():
            if self.win is not win:
                return
            self._raise()                       # a game may take the top position back
            left[0] -= 500
            if left[0] <= 0:
                self._fade(0.96, 0.0, FADE_OUT_MS, then=self._close)
            else:
                self.job = self.root.after(500, tick)

        self.job = self.root.after(500, tick)
