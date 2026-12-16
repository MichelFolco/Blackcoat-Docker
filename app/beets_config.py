"""Compatibility shim: the beets config logic moved to beets_config_store.py (the single writer)."""
from .beets_config_store import BeetsConfigError, add_to_global_ignorelist, find_config_path  # noqa: F401
