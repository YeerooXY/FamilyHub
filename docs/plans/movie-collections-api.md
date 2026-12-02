# Movie Collections Server API

The movie collections API exposes franchise groups from the local SQLite film index with cached ownership and download states, plus a capped request path through the existing Seerr integration.

## `GET /api/movies/collections`

Requires an active FamilyHub session mapped in `JELLYFIN_PROFILES`. Rate-limited to 60 requests per minute per profile. Builds the response from the local index and 60-second in-memory ownership caches with zero per-film network calls.

### Query parameters

| Parameter | Type | Default | Constraints | Notes |
| --- | --- | --- | --- | --- |
| `limit` | integer | `24` | `1 <= limit <= 100` | Maximum number of collections returned |
| `offset` | integer | `0` | `0 <= offset <= 10000` | Zero-based pagination offset |
| `q` | string | `""` | Length `<= 100`, no control characters | Matches collection name, member title, original title, or indexed alias |
| `order` | string | `"release"` | `"release"` or `"story"` | `"release"` sorts by `year` then `collection_order`; `"story"` uses `collection_order` (best effort) then `year` |

### Filtering, ranking, and ownership

- Only collections with at least 2 visible (`hidden = 0`) films in the local index are returned.
- Groups are ranked descending by `summed_popularity + owned_count * 100`, then `owned_count`, then `summed_popularity`, then `id`.
- Ownership checks Jellyfin library items (cached 60 s via `ctx.cached_search`), active qBittorrent/import items (`.movie-imports.sqlite3` and `read_downloads`, cached 60 s), and recent collection requests (`.movie-collection-requests.sqlite3`, cached 60 s).
- Each item carries `state`:
  - `"available"`: matched in Jellyfin by TMDB ID, IMDb ID, or `(title, year)`.
  - `"downloading"`: matched in active qBittorrent downloads, pending imports, or pending/approved collection requests.
  - `"missing"`: not yet owned or downloading.
- `owned` is `true` when `state` is `"available"` or `"downloading"`, and `false` when `state` is `"missing"`.

### Response (`200 OK`)

```json
{
  "collections": [
    {
      "id": 10,
      "name": "Star Wars Collection",
      "count": 3,
      "owned_count": 2,
      "available_count": 1,
      "downloading_count": 1,
      "popularity": 195.4,
      "genres": ["Action", "Adventure", "Science Fiction"],
      "items": [
        {
          "tmdb_id": 11,
          "kind": "movie",
          "title": "Star Wars",
          "year": 1977,
          "poster_path": "/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg",
          "poster": "https://image.tmdb.org/t/p/w342/6FfCtAuVAW8XJjZ7eWeLibRLWTw.jpg",
          "collection_order": 4,
          "owned": true,
          "state": "available"
        },
        {
          "tmdb_id": 1891,
          "kind": "movie",
          "title": "The Empire Strikes Back",
          "year": 1980,
          "poster_path": "/nNAeTmF4CtdSgMDplXTDPOpYzsX.jpg",
          "poster": "https://image.tmdb.org/t/p/w342/nNAeTmF4CtdSgMDplXTDPOpYzsX.jpg",
          "collection_order": 5,
          "owned": true,
          "state": "downloading"
        },
        {
          "tmdb_id": 1892,
          "kind": "movie",
          "title": "Return of the Jedi",
          "year": 1983,
          "poster_path": "/jQYlydvHm3kUix1f8prMucrplhm.jpg",
          "poster": "https://image.tmdb.org/t/p/w342/jQYlydvHm3kUix1f8prMucrplhm.jpg",
          "collection_order": 6,
          "owned": false,
          "state": "missing"
        }
      ]
    }
  ],
  "total": 1,
  "limit": 24,
  "offset": 0,
  "order": "release"
}
```

### Error responses

- `400`: Invalid `limit`, `offset`, `order`, or `q` (`{"error": "..."}`).
- `401`: Session is not signed in.
- `403`: Profile is not mapped in `JELLYFIN_PROFILES`.
- `429`: Per-profile rate limit exceeded.
- `503`: Local movie index database is unavailable.

---

## `POST /api/movies/collections/request`

Requests a missing film or series that belongs to an available collection (`>= 2` visible members in the local index) via the existing Seerr integration (`ctx.seerr_call`).

Requires an active FamilyHub session mapped in `JELLYFIN_PROFILES`, an enabled Seerr account (`ctx.request_user()`), valid CSRF token and same-origin headers, the shared per-minute request limit (`8` requests per `60` s), and a per-profile daily cap.

### Daily cap configuration

- Configured via `MOVIE_REQUESTS.daily_limit` (integer `1..100`, default `5` per UTC day).
- Tracked per profile and UTC date in `STATE_DIR/.movie-collection-requests.sqlite3`.
- Duplicate `existing` responses (`409` from Seerr or already available in Jellyfin) and failed upstream calls do not consume daily quota.

### Request body (`application/json`, max 1024 bytes)

```json
{
  "kind": "movie",
  "tmdb_id": 1892
}
```

| Field | Type | Constraints |
| --- | --- | --- |
| `kind` | string | `"movie"` or `"tv"` |
| `tmdb_id` | integer | `1 <= tmdb_id <= 2147483647` (booleans rejected) |

No additional fields are allowed.

### Response (`200 OK`)

```json
{
  "state": "approved",
  "kind": "movie",
  "tmdb_id": 1892,
  "daily_used": 1,
  "daily_limit": 5,
  "daily_remaining": 4
}
```

Possible `state` values: `"pending"`, `"approved"`, `"requested"`, `"available"`, `"existing"`, `"no_seasons"`, `"failed"`.

When accepted (`"pending"`, `"approved"`, `"requested"`), the local ownership cache is invalidated so subsequent `GET /api/movies/collections` calls immediately mark that item `"downloading"` (`owned: true`).

### Error responses

- `400`: Missing/invalid CSRF token or invalid JSON body.
- `401`: Session is not signed in.
- `403`: Profile is not mapped in `JELLYFIN_PROFILES`, origin check failed, or Seerr rejected the profile's permissions.
- `404`: Requests are disabled for this profile, or `(kind, tmdb_id)` is not in a collection of at least 2 visible films.
- `429`: Per-minute rate limit or per-profile daily request cap reached.
- `503`: Seerr or local state database could not confirm the request.
