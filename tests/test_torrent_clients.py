import hashlib
import io
import unittest
from unittest.mock import MagicMock, patch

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

    def test_a_torrent_file_is_sent_with_its_settings(self):
        client = self.client(b'Ok.')
        client.add_file(b'd4:info\xff\r\ne', category='familyhub-dubs', ratioLimit=2)
        request = client.opener.open.call_args.args[0]
        self.assertEqual(request.full_url, 'http://downloads.test/api/v2/torrents/add')
        kind, mark = request.get_header('Content-type').split('; boundary=')
        self.assertEqual(kind, 'multipart/form-data')
        parts = request.data.split(b'--' + mark.encode())
        self.assertEqual((parts[0], parts[-1]), (b'', b'--\r\n'))
        self.assertEqual([part.split(b'\r\n\r\n', 1) for part in parts[1:3]],
                         [[b'\r\nContent-Disposition: form-data; name="category"', b'familyhub-dubs\r\n'],
                          [b'\r\nContent-Disposition: form-data; name="ratioLimit"', b'2\r\n']])
        self.assertTrue(parts[3].endswith(b'x-bittorrent\r\n\r\nd4:info\xff\r\ne\r\n'))
        client.delete('a' * 40)
        self.assertEqual(client.opener.open.call_args.args[0].data, b'hashes=' + b'a' * 40 + b'&deleteFiles=true')


class ProwlarrTorrents(unittest.TestCase):
    def test_the_link_goes_to_prowlarr_alone(self):
        prowlarr = torrent_clients.Prowlarr(dict(url='http://prowlarr.test:9696/', api_key='fixture'))
        with patch('urllib.request.build_opener') as opener:
            for link in ('http://elsewhere.test:9696/12/download', 'https://prowlarr.test:9696/12/download', 'file:///etc/passwd'):
                with self.assertRaises(ValueError):
                    prowlarr.torrent(link)
            opener.assert_not_called()
            answer = opener.return_value.open.return_value.__enter__.return_value
            answer.read.return_value = b'd4:infoe'
            self.assertEqual(prowlarr.torrent('http://prowlarr.test:9696/12/download?link=x'), b'd4:infoe')
            for body in (b'<html>', b'd' * (torrent_clients.TORRENT_LIMIT + 1)):
                answer.read.return_value = body
                with self.assertRaises(ValueError):
                    prowlarr.torrent('http://prowlarr.test:9696/12/download?link=x')

    def test_hash_and_files_of_a_torrent(self):
        pack = b'd5:filesld6:lengthi5e4:pathl4:Subs5:a.srteed6:lengthi9e4:pathl5:x.rareee4:name4:Pack6:pieces0:e'
        ident, files = torrent_clients.torrent_info(b'd8:announce3:abc7:commentd4:infoi1ee4:info' + pack + b'e')
        self.assertEqual(ident, hashlib.sha1(pack).hexdigest())
        self.assertEqual(files, [dict(name='Pack/Subs/a.srt', size=5), dict(name='Pack/x.rar', size=9)])
        single = b'd6:lengthi7e4:name8:Film.mkv6:pieces0:e'
        self.assertEqual(torrent_clients.torrent_info(b'd4:info' + single + b'e')[1], [dict(name='Film.mkv', size=7)])
        for broken in (b'', b'd', b'd4:infoi5ee', b'l' * 5000, b'd4:info9999:abce', b'd-3:abce', b'd4:infod4:name1:aee'):
            with self.subTest(broken=broken[:20]), self.assertRaises(ValueError):
                torrent_clients.torrent_info(broken)


if __name__ == '__main__':
    unittest.main()
