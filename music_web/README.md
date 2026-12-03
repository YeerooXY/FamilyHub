# music_web layout

The server package. `__init__.py` holds `create_app`, which wires the pieces together.

| Folder | What lives there |
| --- | --- |
| `wiring/` | Pieces `create_app` was split into: route groups, workers, settings, errors. Each takes `register(app, ctx)`. |
| `movie/` | Movies: catalogue, torrents, subtitles, audio tracks, import, index, TMDB. |
| `sources/` | Finding and judging releases: search, quality, replacement, torrent clients, lossless finder. |
| `library/` | The music library: index, audio quality and tracks, song analysis and index, lyrics, catalogue search. |
| `playlist/` | Playlists: storage, artwork, matching, preparation, public and linked playlists. |
| `listening/` | Listening history, stats, rooms, quick play, radio, similar songs, home shelves. |
| `leaderboards/` | Leaderboards and the yearly wrap. |
| `wordgame/` | Wordle: rules, words, routes, statistics. |
| top level | Shared infrastructure: `state`, `logs`, `resources`, HTTP limits, profiles, files, snapshots. |
| `static/app/` | The page script in ordered parts; the server serves them joined as `/static/app.js`. |

New code goes in the folder of its subject, never into `__init__.py`. Every module file name stays unique across folders because the deploy script uploads files by name.
