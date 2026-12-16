// What the Settings > Beets tab can edit with proper controls. The raw YAML editor next to it reaches everything else,
// so this list only has to cover the settings worth a labelled control; a key that is not here is never lost.
// Classic script; attaches GM.beetsSchema.
//
// Field types: bool, int, float, str, enum (options), list (one item per line), kv ("key => value" per line),
// listmap ("key => item; item" per line), secret (masked, written only when typed over).
// A section is `shared` when the same value normally belongs in every profile (edits can apply to all of them).
(function(){
  const GM = window.GM = window.GM || {};
  const f = (path, label, type, extra) => Object.assign({path, label, type}, extra || {});

  const MATCH_WEIGHTS = ['missing_tracks', 'unmatched_tracks', 'track_title', 'track_artist', 'track_index', 'track_length',
    'album', 'artist', 'year', 'label', 'catalognum', 'media', 'country', 'data_source', 'tracks']
    .map(k => f(['match', 'distance_weights', k], 'Weight: ' + k.replace(/_/g, ' '), 'float', {min: 0, step: 0.05}));

  GM.beetsSchema = {
    knownPlugins: ['musicbrainz', 'beatport4', 'discogs', 'bandcamp', 'chroma', 'lastgenre', 'fetchart', 'embedart', 'inline',
      'filetote', 'edit', 'duplicates', 'missing', 'mbsync', 'scrub', 'zero', 'the', 'info', 'types'],
    sections: [
      {id: 'library', title: 'Library', shared: true,
        hint: 'Where beets keeps the music and its database. Change these only if you moved the library.',
        fields: [
          f(['directory'], 'Music directory', 'str'),
          f(['library'], 'Library database', 'str'),
        ]},
      {id: 'import', title: 'Import behaviour', shared: false,
        hint: 'How a run treats files. Move and copy both off means files are retagged where they are.',
        fields: [
          f(['import', 'move'], 'Move files into the library', 'bool'),
          f(['import', 'copy'], 'Copy files into the library', 'bool'),
          f(['import', 'write'], 'Write tags to the files', 'bool'),
          f(['import', 'incremental'], 'Skip folders already imported', 'bool'),
          f(['import', 'quiet'], 'Never ask (accept strong matches only)', 'bool'),
          f(['import', 'timid'], 'Always confirm a match', 'bool'),
          f(['import', 'singletons'], 'Import tracks as singletons', 'bool'),
          f(['import', 'resume'], 'Resume an interrupted import', 'enum', {options: ['yes', 'no', 'ask'], boolEnum: true}),
          f(['import', 'none_rec_action'], 'When nothing matches', 'enum', {options: ['skip', 'asis', 'ask'], hint: 'asis imports the files unchanged; ask prompts you.'}),
          f(['import', 'quiet_fallback'], 'Quiet mode, weak match', 'enum', {options: ['skip', 'asis']}),
          f(['import', 'duplicate_action'], 'Duplicates', 'enum', {options: ['skip', 'keep', 'remove', 'merge', 'ask']}),
          f(['import', 'log'], 'Import log file', 'str'),
        ]},
      {id: 'match', title: 'Matching', shared: false,
        hint: 'Distances run from 0 (identical) to 1. strong 0.10 accepts only matches 90% similar without asking.',
        fields: [
          f(['match', 'strong_rec_thresh'], 'Strong match threshold', 'float', {min: 0, max: 1, step: 0.01}),
          f(['match', 'medium_rec_thresh'], 'Medium match threshold', 'float', {min: 0, max: 1, step: 0.01}),
          f(['match', 'ignored_media'], 'Ignored media', 'list'),
          f(['match', 'preferred', 'countries'], 'Preferred countries', 'list'),
          f(['match', 'preferred', 'media'], 'Preferred media', 'list'),
          f(['match', 'preferred', 'original_year'], 'Prefer the original year', 'bool'),
        ].concat(MATCH_WEIGHTS)},
      {id: 'paths', title: 'Paths and fields', shared: true,
        hint: 'Path templates decide where a file lives when beets moves it. They use the custom fields below, so the inline plugin must be enabled.',
        fields: [
          f(['paths', 'default'], 'Album path', 'str'),
          f(['paths', 'singleton'], 'Singleton path', 'str'),
          f(['paths', 'comp'], 'Compilation path', 'str'),
          f(['item_fields'], 'Custom fields (inline plugin)', 'kv', {hint: 'One per line: name => python expression'}),
          f(['replace'], 'Character replacements', 'kv', {hint: 'One per line: regex => replacement'}),
        ]},
      {id: 'plugins', title: 'Plugins', shared: true, special: 'plugins',
        hint: 'Enabling a plugin here only adds its name; its options are in the cards below or in the YAML.'},
      {id: 'plugin:musicbrainz', title: 'MusicBrainz', shared: true, plugin: 'musicbrainz', fields: [
        f(['musicbrainz', 'host'], 'Server', 'str'),
        f(['musicbrainz', 'https'], 'Use HTTPS', 'bool'),
        f(['musicbrainz', 'search_limit'], 'Candidates per search', 'int', {min: 1}),
        f(['musicbrainz', 'genres'], 'Write MusicBrainz genres', 'bool', {hint: 'Off keeps your own genres when a match is applied.'}),
        f(['musicbrainz', 'genres_tag'], 'Genre source', 'enum', {options: ['genre', 'tag']}),
        f(['musicbrainz', 'extra_tags'], 'Extra tags used for matching', 'list'),
        f(['musicbrainz', 'data_source_mismatch_penalty'], 'Penalty for a different data source', 'float', {min: 0, max: 1, step: 0.05,
          hint: 'Added to candidates from another source than the track\'s current one. Lower it to let Beatport replace MusicBrainz.'}),
      ].concat(['discogs', 'bandcamp', 'spotify', 'deezer', 'beatport', 'tidal'].map(k => f(['musicbrainz', 'external_ids', k], 'Store ' + k + ' id', 'bool')))},
      {id: 'plugin:beatport4', title: 'Beatport', shared: true, plugin: 'beatport4', fields: [
        f(['beatport4', 'username'], 'Username', 'str'),
        f(['beatport4', 'password'], 'Password', 'secret'),
        f(['beatport4', 'search_limit'], 'Candidates per search', 'int', {min: 1}),
      ]},
      {id: 'plugin:lastgenre', title: 'Last.fm genres', shared: true, plugin: 'lastgenre', fields: [
        f(['lastgenre', 'auto'], 'Run on every import', 'bool'),
        f(['lastgenre', 'force'], 'Overwrite existing genres', 'bool'),
        f(['lastgenre', 'keep_existing'], 'Keep existing genres', 'bool'),
        f(['lastgenre', 'source'], 'Look up by', 'enum', {options: ['track', 'album', 'artist']}),
        f(['lastgenre', 'canonical'], 'Use the genre tree', 'bool'),
        f(['lastgenre', 'whitelist'], 'Use the whitelist', 'bool'),
        f(['lastgenre', 'prefer_specific'], 'Prefer specific genres', 'bool'),
        f(['lastgenre', 'min_weight'], 'Minimum weight', 'int', {min: 0}),
        f(['lastgenre', 'count'], 'Genres per track', 'int', {min: 1}),
        f(['lastgenre', 'blacklist'], 'Blacklist', 'list', {hint: 'One genre per line; never used.'}),
        f(['lastgenre', 'ignorelist'], 'Ignore per artist', 'listmap', {hint: 'One per line: artist => genre; genre. Use * for every artist.'}),
      ]},
      {id: 'plugin:fetchart', title: 'Cover art', shared: true, plugin: 'fetchart', fields: [
        f(['fetchart', 'auto'], 'Fetch on import', 'bool'),
        f(['fetchart', 'min_width'], 'Minimum width (px)', 'int', {min: 0}),
        f(['fetchart', 'enforce_ratio'], 'Require a square image', 'bool'),
      ]},
      {id: 'plugin:chroma', title: 'Chromaprint / AcoustID', shared: true, plugin: 'chroma', fields: [
        f(['chroma', 'auto'], 'Fingerprint on import', 'bool'),
        f(['chroma', 'apikey'], 'AcoustID API key', 'secret'),
      ]},
      {id: 'plugin:filetote', title: 'Extra files', shared: true, plugin: 'filetote', fields: [
        f(['filetote', 'extensions'], 'Extensions that travel with an album', 'str', {hint: 'Space separated, for example: .jpg .cue .log'}),
      ]},
    ],
  };
})();
