"""Catalogue routes: title details, people, trailers, related titles and requests."""
import logging
import json
import time
import re
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from flask import g, jsonify, request
from . import movie_matches as title_matches
from . import movie_notifications
from . import movie_search
from . import tmdb
from ..library.catalog_search import NoRedirect
from .movie_titles import SEASON_QUERY
from ..logs import swallowed


log = logging.getLogger('music_web.movie.movies')


def register(app, ctx):
    allow, app, body, cached_search, cfg, download_access, poster_key, posters_enabled, release_access, request_user, search_cache, search_lock, seerr, seerr_key, stills, tmdb_get, tmdb_token = ctx.allow, ctx.app, ctx.body, ctx.cached_search, ctx.cfg, ctx.download_access, ctx.poster_key, ctx.posters_enabled, ctx.release_access, ctx.request_user, ctx.search_cache, ctx.search_lock, ctx.seerr, ctx.seerr_key, ctx.stills, ctx.tmdb_get, ctx.tmdb_token

    @app.post('/api/movies/season-episodes')
    def movie_season_episodes():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        data = body()
        series, season = data.get('series'), data.get('season')
        if set(data) != {'series', 'season'} or stills.file(series, season, 0) is None:
            return jsonify(error='Choose a season from the list.'), 400
        if not allow('movie-stills:' + g.user, 60, 60):
            return jsonify(error='Wait a minute before opening the episodes again.'), 429
        key = cfg.get('TMDB_API_KEY')
        key = key if isinstance(key, str) and key else None
        if not key and not tmdb_token:
            return jsonify(error='Episode pictures are unavailable.'), 503
        detail = cached_search(('tmdb-season', series, season), 3600,
                               lambda: tmdb_get(f'tv/{series}/season/{season}', key) or None)
        rows = detail.get('episodes') if isinstance(detail, dict) else None
        if not isinstance(rows, list):
            return jsonify(error='Episode pictures are unavailable.'), 503
        rows = [row for row in rows[:100] if isinstance(row, dict)
                and type(row.get('episode_number')) is int and 0 <= row['episode_number'] <= 9999]
        deadline = time.monotonic() + 2

        def episode(row):
            number = row['episode_number']
            picture = stills.read(series, season, number)
            if picture is None and time.monotonic() < deadline:
                picture = stills.fetch(series, season, number, row.get('still_path'))
            name = row.get('name')
            overview = row.get('overview')
            runtime = row.get('runtime')
            rating = row.get('vote_average')
            return dict(number=number, name=name[:200] if isinstance(name, str) else '',
                        overview=overview[:2000] if isinstance(overview, str) else '',
                        runtime=runtime if type(runtime) is int and 0 < runtime < 1000 else None,
                        still=stills.data_url(picture),
                        rating=rating if type(rating) in (int, float) and 0 < rating <= 10 else None)

        with ThreadPoolExecutor(max_workers=6) as pool:
            episodes = list(pool.map(episode, rows))
        return jsonify(episodes=episodes)

    def seerr_call(path, user, payload=None):
        req = urllib.request.Request(seerr + '/api/v1/' + path,
            data=json.dumps(payload).encode() if payload is not None else None,
            headers={'X-Api-Key': seerr_key, 'X-Api-User': str(user), 'Content-Type': 'application/json'})
        with urllib.request.build_opener(NoRedirect).open(req, timeout=6) as reply:
            return reply.status, json.loads(reply.read(1024 * 1024))

    search_details = title_matches.register(app, ctx, seerr_call)

    @app.get('/api/movies/title-details')
    def movie_title_details():
        if not download_access():
            return jsonify(error='Downloading is not switched on for your profile.'), 403
        kind, ident = request.args.get('kind', ''), request.args.get('tmdb', '')
        if kind not in ('movie', 'tv') or not re.fullmatch(r'[1-9][0-9]{0,9}', ident):
            return jsonify(error='Choose a title from the results.'), 400
        if not allow('movie-title-details:' + g.user, 30, 60):
            return jsonify(error='Wait a minute before opening another title.'), 429
        key = poster_key if isinstance(poster_key, str) else None

        def lookup():
            detail = tmdb_get(f'{kind}/{ident}', key, {
                'append_to_response': 'images,credits', 'include_image_language': 'en,null'
            })
            matches = tmdb.parse({'results': [{**detail, 'media_type': kind}]})
            if not matches:
                return None
            match = matches[0]
            match['poster'] = tmdb.image_url('https://image.tmdb.org/t/p/w500', detail.get('poster_path'))
            match['backdrop'] = tmdb.image_url('https://image.tmdb.org/t/p/w1280', detail.get('backdrop_path'))
            images, credits = detail.get('images'), detail.get('credits')
            logos = images.get('logos') if isinstance(images, dict) else None
            cast = credits.get('cast') if isinstance(credits, dict) else None
            match['logo'] = next((url for logo in logos or [] if isinstance(logo, dict)
                                  and (url := tmdb.image_url('https://image.tmdb.org/t/p/w500', logo.get('file_path')))), None)
            match['cast'] = [
                dict(name=actor['name'][:150], role=str(actor.get('character') or '')[:150],
                     portrait=tmdb.image_url('https://image.tmdb.org/t/p/w185', actor.get('profile_path')),
                     tmdb=actor['id'] if type(actor.get('id')) is int and 0 < actor['id'] < 10**10 else None)
                for actor in (cast[:12] if isinstance(cast, list) else [])
                if isinstance(actor, dict) and isinstance(actor.get('name'), str)
            ]
            genres = detail.get('genres')
            match['genres'] = [genre['name'][:100] for genre in (genres[:10] if isinstance(genres, list) else [])
                               if isinstance(genre, dict) and isinstance(genre.get('name'), str)]
            overview = detail.get('overview')
            match['overview'] = overview[:2000] if isinstance(overview, str) else ''
            return match

        detail = cached_search(('tmdb-download-detail', kind, ident), 3600, lookup)
        return jsonify(detail) if detail else (jsonify(error='Title details are unavailable.'), 503)

    @app.get('/api/movies/person/<ident>')
    def movie_person(ident):
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        if not re.fullmatch(r'[1-9][0-9]{0,9}', ident):
            return jsonify(error='Choose a person from the cast.'), 400
        if not allow('movie-person:' + g.user, 30, 60):
            return jsonify(error='Wait a minute before opening another person.'), 429

        def lookup():
            detail = tmdb_get('person/' + ident, poster_key, {'append_to_response': 'movie_credits'})
            if not detail or not isinstance(detail.get('name'), str):
                log.warning('movie person lookup failed cause=missing_details')
                return None
            credits = detail.get('movie_credits')
            cast = credits.get('cast') if isinstance(credits, dict) else None
            films = {}
            for row in cast[:500] if isinstance(cast, list) else []:
                if not isinstance(row, dict) or row.get('adult') is True:
                    continue
                match = tmdb.parse({'results': [{**row, 'media_type': 'movie'}]})
                if match and 0 < match[0]['id'] < 10**10:
                    films.setdefault(match[0]['id'], match[0])
            birthday = detail.get('birthday')
            return dict(name=detail['name'][:150],
                        portrait=tmdb.image_url('https://image.tmdb.org/t/p/w500', detail.get('profile_path')),
                        born=birthday[:4] if isinstance(birthday, str) and re.fullmatch(r'\d{4}-\d{2}-\d{2}', birthday) else None,
                        known_for=str(detail.get('known_for_department') or '')[:80],
                        biography=str(detail.get('biography') or '')[:12000], films=list(films.values()))

        person = cached_search(('tmdb-person', ident), 7 * 86400, lookup)
        return jsonify(person) if person else (jsonify(error='Could not load the biography and credits. Try again.'), 503)

    @app.get('/api/movies/trailer')
    def movie_trailer():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        kind, ident = request.args.get('kind'), request.args.get('tmdb', '')
        if kind not in ('movie', 'tv') or not re.fullmatch(r'[1-9][0-9]{0,9}', ident):
            return jsonify(error='Choose a title from the library.'), 400
        if not allow('movie-trailer:' + g.user, 60, 60):
            return jsonify(error='Wait a minute before checking for another trailer.'), 429
        if not posters_enabled:
            return jsonify(youtube=None)

        def lookup():
            reply = tmdb_get(f'{kind}/{ident}/videos', poster_key)
            rows = reply.get('results')
            if not isinstance(rows, list):
                log.warning('movie trailer lookup failed cause=missing_videos')
                return None
            choices = [row for row in rows[:200] if isinstance(row, dict) and row.get('site') == 'YouTube'
                       and row.get('type') == 'Trailer' and isinstance(row.get('key'), str)
                       and re.fullmatch(r'[A-Za-z0-9_-]{11}', row['key'])]
            chosen = max(choices, key=lambda row: row.get('official') is True, default=None)
            return dict(youtube=chosen['key'] if chosen else None)

        trailer = cached_search(('tmdb-trailer', kind, ident), 7 * 86400, lookup)
        return jsonify(trailer) if trailer is not None else (jsonify(error='Could not check for a trailer. Try again.'), 503)

    ctx.seerr_call = seerr_call
    movie_notifications.register(app, ctx)

    @app.get('/api/movies/related')
    def movie_related():
        if g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        ident = request.args.get('tmdb', '')
        kind = request.args.get('kind')
        if kind not in ('movie', 'tv') or not re.fullmatch(r'[1-9][0-9]{0,9}', ident):
            return jsonify(error='Choose a film from the library.'), 400
        if not allow('movie-related:' + g.user, 30, 60):
            return jsonify(error='Wait a minute before loading related titles again.'), 429
        key = poster_key if isinstance(poster_key, str) else None
        if not key and not tmdb_token:
            return jsonify(matches=[])

        def related():
            detail = tmdb_get(f'{kind}/{ident}', key, {'append_to_response': 'recommendations'})
            if not detail:
                return None
            collection = detail.get('belongs_to_collection') if kind == 'movie' else None
            collection_id = collection.get('id') if isinstance(collection, dict) else None
            parts = (tmdb_get(f'collection/{collection_id}', key).get('parts')
                     if type(collection_id) is int and 0 < collection_id < 10**10 else [])
            recommendations = detail.get('recommendations')
            recommendations = recommendations.get('results') if isinstance(recommendations, dict) else []
            rows, library_matches = [], {}
            seen = {int(ident)}
            for group in (parts, recommendations):
                for row in group[:100] if isinstance(group, list) else ():
                    if not isinstance(row, dict) or row.get('adult') is True:
                        continue
                    if row.get('media_type', kind) != kind:
                        continue
                    parsed = tmdb.parse({'results': [{**row, 'media_type': kind}]})
                    if not parsed or parsed[0]['id'] <= 0 or parsed[0]['id'] in seen:
                        continue
                    match = parsed[0]
                    release = row if kind == 'movie' else {'release_date': row.get('first_air_date')}
                    if not tmdb.released_film(release, match):
                        library_matches.setdefault(match['id'], {key: match[key] for key in ('id', 'title', 'year')})
                        continue
                    library_matches.pop(match['id'], None)
                    seen.add(match['id'])
                    if len(rows) < 20:
                        match['backdrop'] = tmdb.image_url(tmdb.BACKDROP, row.get('backdrop_path'))
                        rows.append(match)
            return dict(matches=rows, library_matches=list(library_matches.values()))

        matches = cached_search(('tmdb-related', kind, ident), 3600, related)
        if matches is None:
            label = 'films' if kind == 'movie' else 'series'
            return jsonify(error=f'Related {label} are unavailable.'), 503
        return jsonify(matches)

    def source_details(query, user, ttl=45):
        return search_details(query, user, ttl)[1] if user is not None else {}

    @app.post('/api/movies/request-search')
    def movie_request_search():
        user = request_user()
        if user is None:
            return jsonify(error='Movie and TV requests are disabled for this profile.'), 404
        query = movie_search.clean_query(body().get('query'))
        if query is None:
            return jsonify(error='Enter a title of 2 to 120 characters.'), 400
        if not allow('movie-request-search:' + g.user, 12, 60):
            return jsonify(error='Wait a minute before searching again.'), 429
        results, metadata = search_details(query, user)
        if results is None:
            return jsonify(error='Title search is unavailable. Try again.'), 503
        season = SEASON_QUERY.fullmatch(query)
        return jsonify(results=[{key: value for key, value in item.items() if key != 'original'} for item in results],
                       runtime_minutes=metadata.get('runtime_minutes'), episode_count=metadata.get('episode_count'),
                       title_details=metadata, **({'season': int(season[2])} if season else {}))

    @app.post('/api/movies/request')
    def movie_request():
        user = request_user()
        if user is None:
            return jsonify(error='Movie and TV requests are disabled for this profile.'), 404
        data = body()
        kind, ident, season = data.get('kind'), data.get('id'), data.get('season')
        if (kind not in ('movie', 'tv') or type(ident) is not int or not 0 < ident <= 2**31 - 1
                or season is not None and (kind != 'tv' or type(season) is not int or not 0 <= season <= 999)):
            return jsonify(error='Search again and select a movie or series.'), 400
        if not allow('movie-request:' + g.user, 8, 60):
            return jsonify(error='Wait a minute before requesting another title.'), 429
        payload = {'mediaType': kind, 'mediaId': ident, 'is4k': False}
        if kind == 'tv':
            payload['seasons'] = 'all' if season is None else [season]
        try:
            status, reply = seerr_call('request', user, payload)
            with search_lock:
                for key in [key for key in search_cache if key[:2] == ('titles', user)]:
                    del search_cache[key]
            if status == 202 and kind == 'tv':
                return jsonify(state='no_seasons')
            if status == 201 and reply.get('id'):
                return jsonify(state={1: 'pending', 2: 'approved', 4: 'failed', 5: 'available'}.get(reply.get('status'), 'requested'))
        except urllib.error.HTTPError as error:
            error.close()
            if error.code == 409:
                return jsonify(state='existing')
            if error.code in (401, 403):
                return jsonify(error='Seerr could not accept this request. Check your request permissions and limits with the server owner.'), 403
        except (OSError, ValueError, TypeError, AttributeError) as error:
            swallowed(__name__, "movie_request", error)
        log.warning('Seerr request could not be confirmed')
        return jsonify(error='Could not confirm the request. Try again.'), 503
    return source_details
