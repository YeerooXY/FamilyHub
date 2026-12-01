"""Service addresses and the small icons release sources show."""
import http.client
import ipaddress
import io
import socket
import ssl
import struct
import urllib.error
import urllib.parse
import urllib.request


try:
    from PIL import Image
except ImportError:
    Image = None


def service_url(value, schemes=('http', 'https')):
    if not isinstance(value, str) or any(c.isspace() for c in value):
        return ''
    try:
        url = urllib.parse.urlsplit(value)
        if (url.scheme in schemes and url.hostname and url.username is None and url.password is None
                and not url.query and not url.fragment and (url.port is None or 0 < url.port <= 65535)):
            return value.rstrip('/')
    except ValueError:
        pass
    return ''


ICON_BYTES = 64 * 1024


ICON_AGE = 30 * 86400


def icon_type(data):
    if len(data) > ICON_BYTES:
        return None
    if (len(data) >= 45 and data.startswith(b'\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR')
            and all(0 < n <= 512 for n in struct.unpack_from('>II', data, 16))
            and data.endswith(b'\x00\x00\x00\x00IEND\xaeB`\x82')):
        mime, formats = 'image/png', ('PNG',)
    elif len(data) >= 22 and data.startswith(b'\0\0\1\0'):
        count, = struct.unpack_from('<H', data, 4)
        end = 6 + count * 16
        if not 0 < count <= 32 or end > len(data):
            return None
        for pos in range(6, end, 16):
            size, offset = struct.unpack_from('<II', data, pos + 8)
            if offset < end or size < 12 or offset + size > len(data):
                return None
            entry = data[offset:offset + size]
            if entry.startswith(b'\x89PNG'):
                if icon_type(entry) != 'image/png':
                    return None
            elif struct.unpack_from('<I', entry)[0] not in (12, 40, 52, 56, 108, 124):
                return None
        mime, formats = 'image/x-icon', ('ICO',)
    else:
        return None
    if Image is not None:
        try:
            with Image.open(io.BytesIO(data), formats=formats) as raster:
                raster.load()
        except (OSError, ValueError, SyntaxError, IndexError, struct.error, Image.DecompressionBombError):
            return None
    return mime


def fetch_source_icon(base):
    origin = urllib.parse.urlsplit(base)
    port = origin.port or (443 if origin.scheme == 'https' else 80)
    if origin.scheme not in ('http', 'https') or not origin.hostname or origin.username is not None or port not in (80, 443):
        return None
    addresses = [ipaddress.ip_address(info[4][0]) for info in
                 socket.getaddrinfo(origin.hostname, port, type=socket.SOCK_STREAM)]
    # Pin the resolved address so a DNS change or redirect cannot send the request to a private service.
    if not addresses or any(not address.is_global or address.is_multicast or address.is_reserved for address in addresses):
        return None
    connection = http.client.HTTPConnection(str(addresses[0]), port, timeout=4)
    try:
        connection.connect()
        if origin.scheme == 'https':
            connection.sock = ssl.create_default_context().wrap_socket(connection.sock, server_hostname=origin.hostname)
        connection.request('GET', '/favicon.ico', headers={'Host': origin.netloc, 'Accept': 'image/png, image/x-icon'})
        reply = connection.getresponse()
        if reply.status != 200:
            return None
        return reply.read(ICON_BYTES + 1)
    finally:
        connection.close()
