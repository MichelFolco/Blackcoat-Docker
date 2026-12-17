// Explore > For you. Empty until its features are designed.
export function mount(root) {
  const { ui } = window.GM;
  const page = ui.page(root, {});
  page.body.innerHTML = ui.emptyState(ui.glyph("sparkle"), "For you is not built yet. Suggestions from your library and Auto DJ will appear here.");
}

export function unmount() {}
