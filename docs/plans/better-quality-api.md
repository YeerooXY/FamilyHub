# Better quality API

Both routes require a signed-in FamilyHub profile. Send the session cookie, the usual origin and the CSRF token on POST.

## Start a song upgrade

`POST /api/library/<source_id>/better-quality` takes the saved recording ID from the library. It has no request fields. A `202 Accepted` response contains `{"job": {...}}`. A repeated request returns the current job while it runs or while its no-release retry period is active.

The server allows 10 new starts per profile in a rolling 24-hour window. Manual starts are separate from the automatic limit of 15 album starts in 24 hours.

| HTTP status | Meaning |
|---|---|
| 400 | Request or CSRF check failed. |
| 401 | Sign-in required. |
| 403 | Origin rejected. |
| 404 | Saved recording unavailable. |
| 409 | Recording already lossless, or family profiles are disabled. |
| 422 | Recording needs a song title and artist. |
| 429 | Daily start cap or request rate limit reached. |
| 503 | The server could not save the request or the upgrade service is unavailable. |

Error responses contain an `error` string for display.

## List a profile's jobs

`GET /api/library/better-quality` returns `{"jobs": [...]}` in newest-first order. The results are scoped to the current profile.

```json
{
  "id": "8a65f115f2ab4e41be2eac819ee28baf",
  "source_id": "dQw4w9WgXcQ",
  "title": "Tear It Up",
  "artist": "Queen",
  "album": "The Works",
  "state": "downloading",
  "created_at": "2026-12-02T18:00:00+00:00",
  "percent": 42
}
```

`album` is null for a song with no known album. Timestamps are ISO 8601 in UTC.

| State | Meaning and additional fields |
|---|---|
| `searching` | Queued for search or looking for a compatible public lossless release. |
| `found` | Found a release and waiting for a download slot. |
| `downloading` | `percent` is an integer from 0 to 100. |
| `swapping` | Checking the download, replacing the song and importing any other album tracks. |
| `done` | The replacement is saved. `new_source_id` identifies it. Refresh the library to pick up the replacement. |
| `no_release` | `retry_after` marks when a new search can be requested. |
| `failed` | `reason` contains a plain message. `new_source_id` is included if the replacement was saved before another album track failed. |

The server imports remaining album tracks by default and skips recordings with a matching normalized artist and title. Set the server's `lossless_add_rest_of_album` option to `false` to import only replacements.

## Audio quality

Full and lite `GET /api/library`, library search through `GET /api/library?q=...`, and `POST /api/search` include one `quality` object per result.

```json
{"quality": {"codec": "flac", "bitrate_kbps": 862, "lossless": true, "source": "local"}}
```

`codec` is the stored audio codec. `bitrate_kbps` is the stored bitrate rounded to a whole kilobit per second. Either is null when unknown. `lossless` is true when the stored codec is known to be lossless. `source` is `local` for local imports or `youtube` for YouTube recordings. These fields describe the stored source audio. The playback tier or a prepared playback copy can use a different format.
