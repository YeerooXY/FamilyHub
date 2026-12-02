"""Movie index API and catalogue/download hooks."""
import logging
import re
import sqlite3
import unicodedata

from flask import g, jsonify, request

from .movie_aliases import fold
from .movie_index import KINDS, MEDIA


log = logging.getLogger(__name__)


def film_key(kind, ident):
    if kind in KINDS and type(ident) is int and 0 < abs(ident) < 10**10 and (ident < 0) == (kind == 'custom'):
        return kind, ident
    return None


def integer(value):
    return int(value) if re.fullmatch(r'-?[0-9]{1,10}', value) else None


def clean(value, limit):
    return (' '.join(value.split()) if isinstance(value, str) and 0 < len(value) <= limit
            and not any(unicodedata.category(char) in {'Cc', 'Cf', 'Cs'} for char in value) else '')


def register(app, ctx):
    allow, cfg, body = ctx.allow, ctx.cfg, ctx.body
    index, builder = ctx.movie_index, ctx.movie_index_builder

    def access(rate, *, admin=False):
        if admin and g.user not in cfg['ADMIN_USERS']:
            return jsonify(error='Only an admin can manage the movie index.'), 403
        if not admin and g.user not in cfg.get('JELLYFIN_PROFILES', {}):
            return jsonify(error='Movies are unavailable for this profile.'), 403
        if not allow(request.endpoint + ':' + g.user, rate, 60):
            return jsonify(error='Wait a minute and try again.'), 429

    @app.get('/api/movies/index/search')
    def movie_index_search():
        if denied := access(120):
            return denied
        query = clean(request.args.get('q'), 100)
        kind = request.args.get('kind')
        limit = integer(request.args.get('limit', '12'))
        if not query or (kind is not None and kind not in KINDS) or limit is None or not 1 <= limit <= 20:
            return jsonify(error='Enter a title of 1 to 100 characters and a limit of 1 to 20.'), 400
        results = index.search(query, kind, limit)
        exact = fold(query)
        for result in results:
            if result['kind'] in MEDIA and result['year'] is None and fold(result['matched']) == exact:
                index.enqueue(result['kind'], [result['tmdb_id']], 1)
        return jsonify(results=results, ready=index.state('ready') == '1')

    @app.get('/api/movies/index/film')
    def movie_index_film():
        if denied := access(30):
            return denied
        key = film_key(request.args.get('kind'), integer(request.args.get('id', '')))
        if not key:
            return jsonify(error='Choose a title from the results.'), 400
        builder.touch([key])
        film = index.film(*key)
        if film is None:
            return jsonify(error='This title is unavailable.'), 404
        return jsonify(film=film, queries=index.names_for_search(*key, film=film))

    @app.post('/api/movies/index/names')
    def movie_index_names():
        if denied := access(20, admin=True):
            return denied
        data = body(4096)
        kind = data.get('kind')
        if set(data) == {'kind', 'tmdb_id', 'name'}:
            key = film_key(kind, data['tmdb_id'])
            name = clean(data['name'], 250)
            if not key or not fold(name):
                return jsonify(error='Choose a title and enter an alias of up to 250 characters.'), 400
            film = index.film(*key)
            if film is None:
                return jsonify(error='This title is unavailable.'), 404
            index.add_name(film, name, 'alias')
            return jsonify(film=index.film(*key)), 201
        if set(data) == {'kind', 'title', 'year', 'search_terms'}:
            title, year, terms = clean(data['title'], 250), data['year'], data['search_terms']
            if (kind not in MEDIA or not fold(title) or (year is not None and (type(year) is not int or not 1000 <= year <= 9999))
                    or not isinstance(terms, list) or not 1 <= len(terms) <= 4):
                return jsonify(error='Enter a movie or series title, its year if known, and one to four search terms.'), 400
            terms = [clean(term, 250) for term in terms]
            if not all(map(fold, terms)):
                return jsonify(error='Enter search terms of up to 250 characters each.'), 400
            film = index.add_custom(title, year, kind, terms)
            return jsonify(film=film), 201
        return jsonify(error='Enter a title and alias, or add a custom title.'), 400

    @app.get('/api/server/movie-index')
    def movie_index_status():
        if denied := access(12, admin=True):
            return denied
        return jsonify(**index.status(), window_open=builder.window_open())

    @app.post('/api/server/movie-index/run')
    def movie_index_run():
        if denied := access(4, admin=True):
            return denied
        data = body(1024)
        limit = data.get('limit')
        if set(data) != {'limit'} or type(limit) is not int or not 1 <= limit <= 1000:
            return jsonify(error='Enter a request limit of 1 to 1000.'), 400
        if not builder.configured:
            return jsonify(error='TMDB enrichment is unavailable.'), 503
        if not builder.run_now(limit):
            return jsonify(error='A movie index build is running.'), 409
        return jsonify(state='started', limit=limit), 202

    @app.after_request
    def movie_index_activity(response):
        # Observe successful existing routes without changing their upstream calls or authorization.
        endpoint = request.endpoint
        try:
            if endpoint == 'movie_title_details' and response.status_code in (200, 503):
                key = film_key(request.args.get('kind'), integer(request.args.get('tmdb', '')))
                if key:
                    builder.touch([key])
            elif endpoint == 'movie_matches' and response.status_code in (200, 503):
                data = response.get_json() or {}
                items = [(row['kind'], row['id']) for row in data.get('matches', ())]
                if data.get('series_id'):
                    items.append(('tv', data['series_id']))
                elif response.status_code == 503:
                    query = request.get_json().get('query')
                    if isinstance(query, str) and (season := re.fullmatch(r'tmdb:tv:([1-9][0-9]{0,9})', query.strip())):
                        items.append(('tv', int(season[1])))
                builder.touch(items)
            elif endpoint == 'movie_download' and response.status_code == 200:
                ref = request.get_json()['guid']
                with ctx.grab_lock:
                    entry = ctx.grab_refs.get(ref)
                if entry and entry[0] == g.user and len(entry) > 6 and entry[6]:
                    kind, ident, query = entry[6]
                    if name := clean(query, 250):
                        index.learn(dict(kind=kind, tmdb_id=ident), name)
        except sqlite3.Error:
            log.warning('Could not update movie index activity')
        return response

    from . import movie_collections
    movie_collections.register(app, ctx)
