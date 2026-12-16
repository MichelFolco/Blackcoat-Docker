// Optional integrations (AudioMuse-AI today). The server answers once which are available; everything that needs one carries
// data-requires="<name>" and is hidden until then. Not available (or the call fails) = nothing appears, nothing is loaded.
(function (GM) {
  let caps = {};
  GM.capabilities = {
    has: name => !!caps[name],
    ready: fetch('/api/capabilities', { cache: 'no-store' })
      .then(r => (r.ok ? r.json() : {}))
      .catch(() => ({}))
      .then(c => {
        caps = c || {};
        document.querySelectorAll('[data-requires]').forEach(el => { el.hidden = !caps[el.dataset.requires]; });
        return caps;
      }),
  };
})(window.GM = window.GM || {});
