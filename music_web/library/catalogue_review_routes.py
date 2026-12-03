"""Register catalogue review, source report, trimming, and metadata routes."""
import copy
import math

from flask import g, jsonify, request


def register(app, ctx):
    body, review, recording, admin, rate = ctx.body, ctx.review, ctx.recording, ctx.admin, ctx.rate
    playlist_gaps, metadata_automatic = ctx.playlist_gaps, ctx.metadata_automatic
    ReviewError, ID, normal = ctx.review_error, ctx.recording_id, ctx.normal

    @app.errorhandler(ReviewError)
    def invalid_review(error):return jsonify(error=str(error)),error.status
    @app.get('/api/catalogue/review')
    def review_queues():
        query=request.args.get('q','')
        work=request.args.get('work','')
        if work not in ('','choice','queue'):raise ReviewError('Choose a valid review filter.')
        if len(query)>120:raise ReviewError('Search up to 120 characters.')
        try:limit=int(request.args.get('limit','100'))
        except ValueError:raise ReviewError('Choose a valid review page size.')
        if not 1<=limit<=review.MAX_ROWS:raise ReviewError('Choose a valid review page size.')
        editable = admin()
        extra = {}
        if editable:
            gaps = playlist_gaps()
            if work:
                gaps = [row for row in gaps if bool(row.get('retry_at') or row['state'] in ('queued','ready','running','preparing')) == (work == 'queue')]
            if query:
                wanted = normal(query)
                gaps = [row for row in gaps if wanted in normal(' '.join(row[k] for k in ('title', 'artist', 'playlist_name')))]
            with review.lock:
                archived = review.archived_ids()
                fixed = [dict(id=row['id'], title=row['title'], artist=row['artist'], fixed_at=row['fixed_at'], fields=list(row['applied']))
                         for row in review.data['metadata_fixed'].values() if row['id'] not in archived
                         and review.data['metadata'][row['id']]['sha256'] == row['sha256']]
            extra = dict(playlist_gaps=gaps[:limit], playlist_gaps_total=len(gaps), metadata_fixed=fixed)
        return jsonify(**review.snapshot(query,limit,work,metadata_automatic),can_edit=editable,metadata_automatic=metadata_automatic,**extra)

    @app.post('/api/catalogue/<section>/resolve-all')
    def resolve_many(section):
        if section not in ('reports', 'trimming'): raise ReviewError('Choose song reports or trimming requests.', 404)
        if not admin(): raise ReviewError('Only the admin can resolve song reviews.', 403)
        identifiers = body(32768).get('ids')
        if not isinstance(identifiers, list) or not 1 <= len(identifiers) <= 100 or any(
                not isinstance(key, str) or not key or len(key) > 256 for key in identifiers):
            raise ReviewError('Choose up to 100 requests to resolve.')
        return jsonify(resolved=review.resolve_many(section, dict.fromkeys(identifiers)))

    @app.post('/api/catalogue/reports')
    def report_song():
        data = body(2048)
        identifier, reason = data.get('id'), data.get('reason')
        if not isinstance(identifier, str) or not ID.fullmatch(identifier): raise ReviewError('Choose a saved song.')
        if reason not in ('bad_quality', 'wrong_source'): raise ReviewError('Choose a report reason.')
        rate()
        track, _ = recording(identifier)
        return jsonify(report=review.report_song(track, g.user, reason)), 201

    @app.get('/api/catalogue/reports')
    def song_reports():
        if not admin(): return jsonify(error='Only the admin can review song reports.'), 403
        with review.lock:
            archived = review.archived_ids()
            reports = [copy.deepcopy(r) for r in review.data['reports'].values()
                       if not r['resolved'] and r['id'] not in archived]
        return jsonify(reports=app.extensions['music'].source_quality.report_status(reports))

    @app.post('/api/catalogue/reports/resolve')
    def resolve_song_report():
        if not admin(): return jsonify(error='Only the admin can resolve song reports.'), 403
        key = body(2048).get('key')
        if not isinstance(key, str): raise ReviewError('Choose a report.')
        review.resolve_report(key)
        return jsonify(ok=True)

    @app.post('/api/catalogue/trimming')
    def request_trimming():
        data=body(2048);identifier=data.get('id');position=data.get('position',0)
        if not isinstance(identifier,str) or not ID.fullmatch(identifier):raise ReviewError('Choose a saved song.')
        if type(position) not in (int,float) or not math.isfinite(position) or not 0<=position<=86400:raise ReviewError('Invalid song position.')
        rate()
        track,digest=recording(identifier)
        return jsonify(request=review.flag_trim(track,digest,g.user,position)),201

    @app.post('/api/catalogue/trimming/<identifier>/resolve')
    def resolve_trimming(identifier):
        if not admin():return jsonify(error='Only the admin can resolve trimming requests.'),403
        body(1024);review.resolve_trim(identifier);return jsonify(ok=True)

    @app.patch('/api/catalogue/metadata/<identifier>')
    def edit_metadata(identifier):
        if not admin():return jsonify(error='Only the admin can edit shared song metadata.'),403
        data=body(4096)
        recording(identifier)
        return jsonify(metadata=review.edit_metadata(identifier,data.get('revision'),data.get('values')))

    @app.post('/api/catalogue/metadata/<identifier>/undo')
    def undo_metadata(identifier):
        if not admin(): raise ReviewError('Only the admin can undo metadata fixes.', 403)
        _, digest = recording(identifier)
        review.undo_metadata(identifier, digest)
        return jsonify(state='undone')
