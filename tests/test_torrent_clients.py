import io
import unittest
from unittest.mock import MagicMock

from music_web.sources import torrent_clients


class QbittorrentReplies(unittest.TestCase):
    def client(self, payload):
        client = torrent_clients.Qbittorrent(dict(url='http://downloads.test', user='u', password='p'))
        def answer(*args, **kwargs):
            response = MagicMock()
            response.__enter__.return_value = io.BytesIO(payload)
            return response

        client.opener = MagicMock()
        client.opener.open.side_effect = answer
        return client

    def test_a_reply_over_the_limit_is_an_error_not_a_cut_off_list(self):
        client = self.client(b'[' + b'1,' * 40 + b'1]')
        self.assertEqual(client.call('/api/v2/torrents/info', limit=200)[:2], b'[1')
        with self.assertRaisesRegex(ValueError, 'too large'):
            client.call('/api/v2/torrents/info', limit=20)


if __name__ == '__main__':
    unittest.main()
