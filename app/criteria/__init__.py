"""The criteria model: one filter representation for the Library, smart playlists and the playlist editor.

fields    field catalogue and operator table (served to the UI)
model     Criteria, Condition, SortKey, Limit, Preserved (validated)
nsp       Criteria <-> Navidrome rules JSON, lossless round trip
evaluate  local preview against the Library's track cache
See docs/SMART_PLAYLISTS.md.
"""
from . import evaluate, fields, model, nsp  # noqa: F401
from .model import Condition, Criteria, EmptyCriteria, Limit, Preserved, SortKey  # noqa: F401
