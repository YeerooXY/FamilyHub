"""Downloads from public web addresses that a person names (24 Dec 2026): recipe pages and their pictures, movie source icons.

An address is resolved once, every answer must be public, and the connection goes to that very answer. A DNS change or a
redirect therefore never reaches a service inside the home network."""
import http.client
import ipaddress
import socket
import ssl
import time
import urllib.parse
import zlib

AGENT = "Mozilla/5.0 (compatible; RecipeReader/1.0)"
ERRORS = (OSError, ValueError, http.client.HTTPException)


class Refused(ValueError):
    """The link does not lead to a public web page."""


class Status(OSError):
    """The site answered with something other than the page."""
    def __init__(self, code):
        super().__init__(f"HTTP {code}")
        self.code = code


def connect(url, timeout):
    """A connection pinned to the checked address of a link, or None when the link leads anywhere but the public web."""
    parts = urllib.parse.urlsplit(url)
    port = parts.port or (443 if parts.scheme == "https" else 80)
    if parts.scheme not in ("http", "https") or not parts.hostname or parts.username is not None or port not in (80, 443):
        return None
    addresses = [ipaddress.ip_address(info[4][0]) for info in socket.getaddrinfo(parts.hostname, port, type=socket.SOCK_STREAM)]
    if not addresses or any(not address.is_global or address.is_multicast or address.is_reserved for address in addresses):
        return None
    addresses.sort(key=lambda address: address.version)
    connection = http.client.HTTPConnection(str(addresses[0]), port, timeout=timeout)
    connection.connect()
    if parts.scheme == "https":
        connection.sock = ssl.create_default_context().wrap_socket(connection.sock, server_hostname=parts.hostname)
    return connection


def _read(reply, limit, deadline):
    unpack = zlib.decompressobj(16 + zlib.MAX_WBITS) if reply.getheader("Content-Encoding", "").lower() == "gzip" else None
    data = bytearray()
    while chunk := reply.read1(65536):
        data += unpack.decompress(chunk, limit + 1 - len(data)) if unpack else chunk
        if len(data) > limit:
            raise ValueError("The page is too large.")
        if time.monotonic() > deadline:
            raise TimeoutError("The page took too long.")
    return bytes(data)


def fetch(url, limit, accept="text/html,application/xhtml+xml", seconds=15, redirects=5):
    """(address after redirects, content type, data) of a public page. Raises one of ERRORS when it cannot be had."""
    deadline = time.monotonic() + seconds
    for _ in range(redirects + 1):
        connection = connect(url, max(1, min(8, deadline - time.monotonic())))
        if connection is None:
            raise Refused("This link does not lead to a public web page.")
        try:
            parts = urllib.parse.urlsplit(url)
            target = urllib.parse.quote((parts.path or "/") + ("?" + parts.query if parts.query else ""), safe="/%:=&?~+!$,;'@()*[]")
            connection.request("GET", target, headers={"Host": parts.netloc.encode("idna").decode(), "User-Agent": AGENT, "Accept": accept,
                                                       "Accept-Language": "hu,en;q=0.8", "Accept-Encoding": "gzip", "Connection": "close"})
            reply = connection.getresponse()
            if reply.status in (301, 302, 303, 307, 308) and reply.getheader("Location"):
                url = urllib.parse.urljoin(url, reply.getheader("Location"))
                continue
            if reply.status != 200:
                raise Status(reply.status)
            return url, reply.getheader("Content-Type", ""), _read(reply, limit, deadline)
        finally:
            connection.close()
    raise Refused("This link leads around in circles.")
