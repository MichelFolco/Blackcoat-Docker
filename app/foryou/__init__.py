"""For you: a page of shelves built from the user's own library.

    model.py      Param, ShelfType, ShelfResult, Ctx: what a shelf type is and what it is given
    library.py    Library: albums / artists / "loved" views of the cached tracks, dates, play state
    shelves.py    the shelf types themselves (registry). A new shelf = one function + one ShelfType entry
    store.py      the user's layout (data/foryou_layout.json) and the daily picks (data/foryou_state.json)
    engine.py     builds the page: daily seed, once-per-page dedupe, recently-shown memory, caching

See docs/FORYOU.md.
"""
