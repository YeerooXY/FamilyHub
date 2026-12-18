"""Family file sharing: a shared folder, a private folder per profile, and one-off share links.

Files live on disk under FILES_ROOT (`family/` and `profiles/<id>/`). Share secrets are hashed in a SQLite database
under STATE_DIR, or under FILES_ROOT when STATE_DIR is unset. The landing page preserves the download allowance,
so a chat app's link preview cannot use up a one-off link. File and folder names are never written to the activity log.
"""
import html
import os
import re
import secrets
import shutil
import time

from flask import Response, g, jsonify, request, send_file
from werkzeug.security import check_password_hash

from .file_store import (
    BAD_NAME, CHUNK, EXPIRY_HOURS, GIB, MAX_DEPTH, MAX_NAME, RESERVED, SPACES,
    FileError, Store, Upload, clean_name, clean_path, tree_size, unique_name,
)


def landing(name, size, expires, secret, protected, error=''):
    """Plain HTML for the person who opens a link. Styled by a same-origin file because the server's CSP blocks inline styles."""
    form = ('<form method="post" action="/api/share/%s/download"><label>Password <input type="password" name="password" autocomplete="off" required></label>'
            '<button type="submit">Download</button></form>' % secret if protected else
            '<p><a class="button" href="/api/share/%s/download">Download</a></p>' % secret)
    message = '<p role="alert" class="error">%s</p>' % html.escape(error) if error else ''
    megabytes = size / (1 << 20)
    shown = f'{megabytes:.1f} MB' if megabytes >= 1 else f'{max(1, size // 1024)} KB'
    until = time.strftime('%d %B %Y, %H:%M UTC', time.gmtime(expires))
    return ('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            '<meta name="robots" content="noindex"><title>A file shared with you</title><link rel="stylesheet" href="/static/share.css"></head>'
            '<body><main><h1>%s</h1><p>%s. The link works until %s.</p>%s%s</main></body></html>' % (html.escape(name), shown, until, message, form))


def register_files(app, cfg, body, allow, is_admin, private_access, csrf_exempt):
    # Shared-puzzle pages are the other public link pages; they need no file store.
    from .game_links import register as register_game_links
    register_game_links(app, allow)
    root = cfg.get('FILES_ROOT')
    store = Store(root, cfg) if root else None

    def guard():
        if store is None:
            return jsonify(error='File sharing is not set up on this server.'), 503
        return None

    def fail(error):
        payload = {'error': str(error)}
        if error.code:
            payload['code'] = error.code
        return jsonify(payload), error.status

    def space_and_parts(data):
        space = data.get('space')
        if space not in SPACES and not store.imported(space):
            raise FileError('Choose family files or your files.')
        if space != 'family' and not private_access():
            raise FileError('Ask the server owner to set a profile password to use your private files.', 403)
        if store.imported(space):
            store.base(space, g.user)  # 404 for any other profile, before the path is read
        return space, clean_path(data.get('path'), imported=store.imported(space))

    def listing(space, parts):
        folder = store.resolve(space, g.user, parts)
        if not os.path.isdir(folder):
            raise FileError('That is not a folder.')
        entries = []
        for entry in sorted(os.scandir(folder), key=lambda e: (not e.is_dir(follow_symlinks=False), e.name.casefold())):
            if entry.name.startswith('.') or entry.is_symlink():
                continue
            info = entry.stat(follow_symlinks=False)
            entries.append(dict(name=entry.name, type='dir' if entry.is_dir(follow_symlinks=False) else 'file',
                                size=0 if entry.is_dir(follow_symlinks=False) else info.st_size, modified=info.st_mtime,
                                owner=store.owner(space, parts + [entry.name])))
        return entries

    @app.get('/api/files/list')
    def files_list():
        if (unavailable := guard()):
            return unavailable
        try:
            space, parts = space_and_parts(request.args)
            return jsonify(space=space, path='/'.join(parts), entries=listing(space, parts), free_bytes=store.free_bytes(),
                           max_upload=store.max_upload, quota=0 if store.imported(space) else store.quota,
                           spaces=store.extra_spaces(g.user) if private_access() else [])
        except FileError as error:
            return fail(error)

    @app.post('/api/files/folder')
    def files_folder():
        if (unavailable := guard()):
            return unavailable
        try:
            data = body()
            space, parts = space_and_parts(data)
            name = clean_name(data.get('name'))
            with store.lock:
                folder = store.resolve(space, g.user, parts)
                if not os.path.isdir(folder):
                    raise FileError('That is not a folder.')
                target = os.path.join(folder, name)
                if os.path.lexists(target):
                    raise FileError('Something with that name already exists.', 409)
                os.mkdir(target)
                store.set_owner(space, parts + [name], g.user)
            return jsonify(name=name), 201
        except FileError as error:
            return fail(error)

    @app.put('/api/files/upload')
    def files_upload():
        if (unavailable := guard()):
            return unavailable
        if not allow('files-upload:' + g.user, 60, 60):
            return jsonify(error='Too many uploads. Wait a minute.'), 429
        try:
            space, parts = space_and_parts(request.args)
            name = clean_name(request.args.get('name'))
            size = request.content_length
            if size is None or size <= 0:
                raise FileError('The file is empty.')
            request.max_content_length = store.max_upload + CHUNK
            temporary = os.path.join(store.root, '.uploading', secrets.token_hex(16))
            with store.lock:
                folder = store.resolve(space, g.user, parts)
                if not os.path.isdir(folder):
                    raise FileError('That is not a folder.')
                base = os.path.normcase(store.base(space, g.user))
                store.check_room(base, size, quota=not store.imported(space))
                upload = Upload(base, folder, os.stat(folder), size)
                store.uploads[temporary] = upload
            received = 0
            try:
                with open(temporary, 'xb') as out:
                    while True:
                        chunk = request.stream.read(CHUNK)
                        if not chunk:
                            break
                        received += len(chunk)
                        if received > size:
                            raise FileError('The upload was larger than announced.')
                        out.write(chunk)
                if received != size:
                    raise FileError('The upload did not finish. Try again.')
                with store.lock:
                    try:
                        current = os.stat(store.resolve(space, g.user, parts))
                    except (FileError, FileNotFoundError, NotADirectoryError):
                        current = None
                    if upload.identity is None or current is None or not os.path.samestat(upload.identity, current):
                        raise FileError('The destination folder changed. Open the folder you want and upload again.', 409)
                    store.check_room(base, 0, quota=not store.imported(space))
                    final = unique_name(folder, name)
                    os.replace(temporary, os.path.join(folder, final))
                    del store.uploads[temporary]
                    store.set_owner(space, parts + [final], g.user)
            finally:
                with store.lock:
                    try:
                        if temporary in store.uploads and os.path.exists(temporary):
                            os.unlink(temporary)
                    finally:
                        store.uploads.pop(temporary, None)
            return jsonify(name=final, size=size), 201
        except FileError as error:
            return fail(error)

    @app.get('/api/files/download')
    def files_download():
        if (unavailable := guard()):
            return unavailable
        try:
            space, parts = space_and_parts(request.args)
            if not parts:
                raise FileError('Choose a file.')
            with store.lock:
                target = store.resolve(space, g.user, parts)
                if not os.path.isfile(target):
                    raise FileError('That is not a file.', 404)
                return send_attachment(target, parts[-1])
        except FileError as error:
            return fail(error)

    @app.post('/api/files/rename')
    def files_rename():
        if (unavailable := guard()):
            return unavailable
        try:
            data = body()
            space, parts = space_and_parts(data)
            if not parts:
                raise FileError('Choose an item.')
            name = clean_name(data.get('name'))
            with store.lock:
                source = store.resolve(space, g.user, parts)
                if not store.may_change(space, parts, g.user, is_admin()):
                    raise FileError('Only the person who added it can change it.', 403)
                target = os.path.join(os.path.dirname(source), name)
                if os.path.lexists(target):
                    raise FileError('Something with that name already exists.', 409)
                os.rename(source, target)
                store.invalidate_uploads(source)
                store.move_owners(space, parts, parts[:-1] + [name])
                store.revoke_path(space, g.user, parts)
            return jsonify(name=name)
        except FileError as error:
            return fail(error)

    @app.delete('/api/files')
    def files_delete():
        if (unavailable := guard()):
            return unavailable
        try:
            space, parts = space_and_parts(request.args)
            if not parts:
                raise FileError('Choose an item.')
            with store.lock:
                target = store.resolve(space, g.user, parts)
                if not store.may_change(space, parts, g.user, is_admin()):
                    raise FileError('Only the person who added it can delete it.', 403)
                if os.path.isdir(target):
                    if not store.may_delete_tree(space, parts, g.user, is_admin()):
                        raise FileError('This folder contains files added by another profile.', 403)
                    if os.listdir(target) and request.args.get('recursive') != 'true':
                        raise FileError('That folder is not empty.', 409, 'folder_not_empty')
                    store.invalidate_uploads(target)
                    shutil.rmtree(target)
                else:
                    os.unlink(target)
                store.drop_owners(space, parts)
                store.revoke_path(space, g.user, parts)
            return '', 204
        except FileError as error:
            return fail(error)

    def link_url(secret):
        return (store.public_url or '') + '/api/share/' + secret

    @app.post('/api/files/links')
    def files_link_create():
        if (unavailable := guard()):
            return unavailable
        if not allow('files-link:' + g.user, 20, 3600):
            return jsonify(error='Too many links made this hour. Try later.'), 429
        try:
            data = body()
            space, parts = space_and_parts(data)
            with store.lock:
                link_id, secret, expires = store.create_link(g.user, space, parts, data.get('expires_hours'), data.get('password') or None, data.get('max_downloads'))
            return jsonify(id=link_id, url=link_url(secret), expires=expires), 201
        except FileError as error:
            return fail(error)

    @app.get('/api/files/links')
    def files_links():
        if (unavailable := guard()):
            return unavailable
        return jsonify(links=store.my_links(g.user, private_access()))

    @app.delete('/api/files/links/<link_id>')
    def files_link_revoke(link_id):
        if (unavailable := guard()):
            return unavailable
        if not re.fullmatch('[a-f0-9]{16}', link_id) or not store.revoke(g.user, link_id, is_admin(), private_access()):
            return jsonify(error='That link no longer exists.'), 404
        return '', 204

    # ---- public side: no sign-in; the secret in the address is the credential ----
    def send_attachment(path, name):
        response = send_file(path, mimetype='application/octet-stream', as_attachment=True, download_name=name, conditional=True, max_age=0)
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Cache-Control'] = 'private, no-store'
        response.headers['Referrer-Policy'] = 'no-referrer'
        return response

    def page(body, status=200):
        response = Response(body, status=status, mimetype='text/html')
        response.headers['Referrer-Policy'] = 'strict-origin'
        response.headers['X-Robots-Tag'] = 'noindex'
        return response

    def gone():
        return page('<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                    '<meta name="robots" content="noindex"><title>Link not available</title><link rel="stylesheet" href="/static/share.css"></head>'
                    '<body><main><h1>This link is not available</h1><p>It may have expired, run out of downloads or been withdrawn. Ask the sender for a new one.</p></main></body></html>', 404)

    def open_link(secret):
        if store is None or not isinstance(secret, str) or not re.fullmatch(r'[A-Za-z0-9_-]{20,64}', secret):
            return None, None
        if not allow('share-ip:' + (request.remote_addr or '-'), 60, 60) or not allow('share-link:' + secret[:12], 30, 60):
            return None, None
        link = store.find_link(secret)
        if not link:
            return None, None
        try:
            target = store.resolve(link['space'], link['owner'], link['parts'])
        except FileError:
            return None, None
        return (link, target) if os.path.isfile(target) else (None, None)

    def link_page(link, target, secret, error='', status=200):
        with store.lock:
            if store.find_link(secret) != link or not os.path.isfile(target):
                return gone()
            size = os.path.getsize(target)
        return page(landing(os.path.basename(target), size, link['expires'], secret, bool(link['password_hash']), error), status)

    @app.get('/api/share/<secret>', endpoint='share_landing')
    def share_landing(secret):
        link, target = open_link(secret)
        if not link:
            return gone()
        return link_page(link, target, secret)

    @app.route('/api/share/<secret>/download', methods=['GET', 'POST'], endpoint='share_download')
    def share_download(secret):
        link, target = open_link(secret)
        if not link:
            return gone()
        if link['password_hash']:
            if request.method != 'POST':
                return link_page(link, target, secret)
            if not allow('share-try:' + secret[:12], 8, 300):
                return link_page(link, target, secret, 'Too many tries. Wait a few minutes.', 429)
            if not check_password_hash(link['password_hash'], request.form.get('password', '')[:200]):
                return link_page(link, target, secret, 'That password is not right.', 403)
        with store.lock:
            live = store.find_link(secret)
            if live != link or not os.path.isfile(target):
                return gone()
            if request.method != 'HEAD' and not store.use_link(link['id']):
                return gone()
            return send_attachment(target, os.path.basename(target))

    # The password form is posted by someone with no FamilyHub session; the secret in the address is the credential.
    csrf_exempt(share_download)
    app.extensions['files'] = store
    return store
