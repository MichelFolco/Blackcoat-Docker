from __future__ import annotations

from typing import Dict, List, Literal, Optional

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel

from .. import rules_engine, rules_store
from ..config import load_config

router = APIRouter(prefix="/api/rules", tags=["rules"])


class RulePill(BaseModel):
    type: Literal["artist", "album", "genre"]
    value: str


class RuleFilter(BaseModel):
    """`pills` (exact matches, all must hold) is what the filter bar saves.
    artist/album/genre are the legacy single-value fields (substring artist
    and album) kept so rules saved before pills existed still work; a rule
    with pills ignores them."""
    search: str = ""
    artist: str = ""
    album: str = ""
    genre: str = ""
    pills: List[RulePill] = []


class RuleCreatePayload(BaseModel):
    name: Optional[str] = None
    enabled: bool = True
    filter: RuleFilter = RuleFilter()
    add: List[str] = []
    remove: List[str] = []


class RuleUpdatePayload(BaseModel):
    name: Optional[str] = None
    enabled: Optional[bool] = None
    filter: Optional[RuleFilter] = None
    add: Optional[List[str]] = None
    remove: Optional[List[str]] = None


class ReorderPayload(BaseModel):
    ordered_ids: List[str]


class PreviewPayload(BaseModel):
    rule_ids: Optional[List[str]] = None  # None = all enabled rules


class ChangeItem(BaseModel):
    id: str
    artist: str = ""
    album: str = ""
    track: str = ""
    before: List[str] = []
    after: List[str] = []


class CommitPayload(BaseModel):
    changes: List[ChangeItem]
    backup: bool = True


@router.get("")
def get_rules():
    return rules_store.list_rules()


@router.post("")
def create_rule(payload: RuleCreatePayload):
    """Create a rule (Library "Save as Genre Rule" and the Rules panel's "New rule").
    Without this route POST /api/rules answers 405, because the path exists only for GET."""
    return rules_store.create_rule(
        name=payload.name,
        enabled=payload.enabled,
        filter=payload.filter.model_dump(),
        add=payload.add,
        remove=payload.remove,
    )


@router.post("/preview")
def preview_rules(payload: PreviewPayload):
    """Phase A + B: compute the net effect of the (enabled, or given
    subset) rules against current library state. No files are touched."""
    config = load_config()
    try:
        return rules_engine.compute_pipeline(config, rule_ids=payload.rule_ids)
    except navidrome_reader_error_types() as e:
        raise HTTPException(status_code=400, detail=str(e)) from e
    except rules_engine.RulesEngineError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


@router.put("/{rule_id}")
def update_rule(rule_id: str, payload: RuleUpdatePayload):
    patch: Dict = {}
    if payload.name is not None:
        patch["name"] = payload.name
    if payload.enabled is not None:
        patch["enabled"] = payload.enabled
    if payload.filter is not None:
        patch["filter"] = payload.filter.model_dump()
    if payload.add is not None:
        patch["add"] = payload.add
    if payload.remove is not None:
        patch["remove"] = payload.remove
    try:
        return rules_store.update_rule(rule_id, patch)
    except rules_store.RulesStoreError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e


@router.delete("/{rule_id}")
def delete_rule(rule_id: str):
    try:
        rules_store.delete_rule(rule_id)
    except rules_store.RulesStoreError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e
    return {"ok": True}


@router.post("/{rule_id}/duplicate")
def duplicate_rule(rule_id: str):
    try:
        return rules_store.duplicate_rule(rule_id)
    except rules_store.RulesStoreError as e:
        raise HTTPException(status_code=404, detail=str(e)) from e


@router.post("/reorder")
def reorder_rules(payload: ReorderPayload):
    return rules_store.reorder_rules(payload.ordered_ids)


@router.post("/commit")
def commit_rules(payload: CommitPayload):
    """Phase C: write the reviewed change set. Expects the exact `changes`
    array a prior /preview call returned (or a user-edited subset of it) —
    this endpoint does not re-run any rule matching, it just writes
    before->after genre diffs, once per track."""
    config = load_config()
    changes = [c.model_dump() for c in payload.changes]
    # Same guard as the genre commit: refuse files a beets job is working on.
    from .. import beets_lock, navidrome_reader
    write_paths = []
    for change in changes:
        try:
            path = navidrome_reader.get_track_path(config, change["id"])
        except Exception:  # noqa: BLE001 - commit_changes reports the real problem per track
            continue
        if path:
            write_paths.append(path)
    try:
        with beets_lock.writing(write_paths, "rules commit"):
            return rules_engine.commit_changes(config, changes, backup=payload.backup)
    except beets_lock.BeetBusyError as e:
        raise HTTPException(status_code=409, detail=str(e)) from e
    except rules_engine.RulesEngineError as e:
        raise HTTPException(status_code=400, detail=str(e)) from e


def navidrome_reader_error_types():
    # Local import to avoid a hard module-level dependency loop; mirrors
    # the same NavidromeReaderError -> 400 mapping used by routes/tracks.py.
    from .. import navidrome_reader

    return (navidrome_reader.NavidromeReaderError,)
