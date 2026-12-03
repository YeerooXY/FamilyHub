"""Shared authentication for regular, uniquely mapped Jellyfin profiles."""
import json
import re
import urllib.request

from ..library.catalog_search import NoRedirect


class MovieAccountError(ValueError):
    def __init__(self, message, status):
        super().__init__(message)
        self.status = status


def logout(opener, base, authorization, timeout):
    request = urllib.request.Request(base + '/Sessions/Logout', data=b'',
                                     headers={'Authorization': authorization})
    with opener.open(request, timeout=timeout):
        pass


def authenticate(base, accounts, profile, device, timeout, *, device_name='FamilyHub Movies'):
    account = accounts[profile]
    username = account['username']
    if sum(other['username'].casefold() == username.casefold() for other in accounts.values()) != 1:
        raise MovieAccountError('Each profile needs a separate Jellyfin user.', 503)
    auth = f'MediaBrowser Client="FamilyHub", Device="{device_name}", DeviceId="{device}", Version="1"'
    opener = urllib.request.build_opener(NoRedirect)
    request = urllib.request.Request(base + '/Users/AuthenticateByName',
        data=json.dumps({'Username': username, 'Pw': account['password']}).encode(),
        headers={'Authorization': auth, 'Content-Type': 'application/json'})
    with opener.open(request, timeout=timeout) as reply:
        raw = reply.read((1 << 20) + 1)
    if len(raw) > 1 << 20:
        raise ValueError('Invalid movie session response')
    data = json.loads(raw)
    token = data['AccessToken']
    if not isinstance(token, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,256}', token):
        raise ValueError('Invalid movie session token')
    authorization = auth + ', Token="' + token + '"'
    try:
        user = data['User']
        if user['Policy']['IsAdministrator'] is not False or user['Name'].casefold() != username.casefold():
            raise MovieAccountError('Link a regular Jellyfin account to this profile.', 403)
        viewer = user['Id']
        if not isinstance(viewer, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,128}', viewer):
            raise ValueError('Invalid Jellyfin viewer')
    except (ValueError, KeyError, TypeError, AttributeError):
        logout(opener, base, authorization, min(timeout, 1))
        raise
    return opener, viewer, authorization
