"""What a spoken or typed name means in a profile's music."""
import time
import unittest

from music_web.listening.find_music import Library, search


def song(identifier, title, channel, album='', genre='Pop'):
    return dict(id=identifier, title=title, channel=channel, library_album=album, genre=genre, duration=200)


SONGS = [
    song('a1', 'One More Time', 'Daft Punk', 'Discovery', 'Electronic'),
    song('a2', 'Aerodynamic', 'Daft Punk', 'Discovery', 'Electronic'),
    song('a3', 'Get Lucky (Official Video)', 'Daft Punk feat. Pharrell Williams', 'Random Access Memories', 'Electronic'),
    song('b1', 'Bohemian Rhapsody - Remastered 2011', 'Queen', 'A Night at the Opera', 'Rock'),
    song('b2', "Don't Stop Me Now", 'Queen', 'Jazz', 'Rock'),
    song('b3', 'Killer Queen', 'Queen', 'Sheer Heart Attack', 'Rock'),
    song('c1', 'Dancing Queen', 'ABBA', 'Arrival'),
    song('d1', 'Stand by Me', 'Ben E. King', '', 'Soul'),
    song('d2', 'Stand', 'Metric'),
    song('e1', 'Song 2', 'Blur', 'Blur', 'Rock'),
    song('e2', '2 Become 1', 'Spice Girls'),
    song('f1', 'Hello', 'Martin Solveig'),
    song('f2', 'Hello', 'Lionel Richie'),
    song('g1', 'The Sound of Silence', 'Simon & Garfunkel', 'Wednesday Morning, 3 A.M.', 'Folk'),
    song('h1', 'Trombitás Frédi', 'Omega', 'Trombitás Frédi és a rettenetes emberek', 'Rock'),
    song('h2', 'Gyöngyhajú lány', 'Omega', '10000 lépés', 'Rock'),
    song('i1', 'Spor - Count My Blessings', 'UKF Drum & Bass', '', 'Drum & Bass'),
    song('j1', 'Party', 'Beyoncé'),
    song('k1', 'Greatest', 'Eminem', 'Greatest Hits'),
    song('k2', 'We Are the Champions', 'Queen', 'Greatest Hits', 'Rock'),
    song('k3', 'Somebody to Love', 'Queen', 'Greatest Hits', 'Rock'),
    song('l1', 'Sixteen Tons', 'Artist One', 'Summer Mixtape'),
    song('l2', 'Seventeen Tons', 'Artist Two', 'Summer Mixtape'),
    song('l3', 'Eighteen Tons', 'Artist Three', 'Summer Mixtape'),
    song('m1', 'Lost Song', '', 'Selected recordings', ''),
]
BY_ID = {row['id']: row for row in SONGS}
PLAYLISTS = [('p1', 'Party', True, [BY_ID['c1'], BY_ID['a1']]), ('p2', 'Queen', False, [BY_ID['d1']]),
             ('p3', 'Road trip', False, [BY_ID['e1']]), ('p4', 'Empty', True, [])]


class Names(unittest.TestCase):
    library = Library(SONGS)

    def best(self, query, *args, **kwargs):
        found = search(self.library, PLAYLISTS, query, *args, **kwargs)
        return (found[0].kind, found[0].name, [track['id'] for track in found[0].tracks]) if found else None

    def expect(self, query, found, name, ids=None, **kwargs):
        with self.subTest(query=query, **kwargs):
            best = self.best(query, **kwargs)
            self.assertIsNotNone(best, 'nothing was found')
            self.assertEqual(best[:2], (found, name))
            if ids is not None: self.assertEqual(sorted(best[2]), sorted(ids))

    def test_a_name_is_the_artist_before_songs_that_hold_the_word(self):
        self.expect('queen', 'artist', 'Queen', ['b1', 'b2', 'b3', 'k2', 'k3'])
        self.expect('Daft Punk', 'artist', 'Daft Punk', ['a1', 'a2', 'a3'])
        self.expect('pharrell williams', 'artist', 'Pharrell Williams', ['a3'])
        self.expect('simon and garfunkel', 'artist', 'Simon & Garfunkel', ['g1'])
        self.expect('beyonce', 'artist', 'Beyoncé', ['j1'])
        self.expect('spor', 'artist', 'Spor', ['i1'])
        self.expect('daft', 'artist', 'Daft Punk')

    def test_a_playlist_of_ones_own_comes_before_a_song_and_a_shared_one_after_the_artist(self):
        self.expect('party', 'playlist', 'Party', ['c1', 'a1'])
        self.expect('road trip', 'playlist', 'Road trip')
        self.expect('playlist queen', 'playlist', 'Queen', ['d1'])
        self.expect('my party playlist', 'playlist', 'Party')
        self.expect('party lejátszási lista', 'playlist', 'Party')
        self.expect('party', 'song', 'Party', ['j1'], kind='song')
        self.assertIsNone(self.best('empty', kind='playlist'), 'a playlist without a song has nothing to play')

    def test_songs_are_found_without_what_uploads_add_to_the_title(self):
        self.expect('get lucky', 'song', 'Get Lucky (Official Video)', ['a3'])
        self.expect('bohemian rhapsody', 'song', 'Bohemian Rhapsody - Remastered 2011', ['b1'])
        self.expect('dont stop me now', 'song', "Don't Stop Me Now", ['b2'])
        self.expect('gyongyhaju lany', 'song', 'Gyöngyhajú lány', ['h2'])
        self.expect('song one more time', 'song', 'One More Time', ['a1'])
        self.expect('lost song', 'song', 'Lost Song', ['m1'])

    def test_the_artist_can_be_named_along(self):
        for query in ('hello by lionel richie', 'hello lionel richie', 'lionel richie hello'): self.expect(query, 'song', 'Hello', ['f2'])
        self.expect('hello', 'song', 'Hello', ['f1'], artist='martin solveig')
        self.expect('discovery by daft punk', 'album', 'Discovery', ['a1', 'a2'])
        self.expect('songs by abba', 'artist', 'ABBA', ['c1'])
        self.expect('', 'artist', 'ABBA', ['c1'], artist='abba')
        self.assertIsNone(self.best('hello by adele'), 'the song of somebody else is not what was asked for')

    def test_names_that_look_like_a_request_stay_names(self):
        self.expect('stand by me', 'song', 'Stand by Me', ['d1'])
        self.expect('stand by me by ben e king', 'song', 'Stand by Me', ['d1'])
        self.expect('song 2', 'song', 'Song 2', ['e1'])
        self.expect('jazz', 'album', 'Jazz', ['b2'])

    def test_albums_and_genres(self):
        self.expect('discovery', 'album', 'Discovery', ['a1', 'a2'])
        self.expect('the album jazz', 'album', 'Jazz', ['b2'])
        self.expect('greatest hits', 'album', 'Greatest Hits', ['k2', 'k3'])
        self.expect('greatest hits by eminem', 'album', 'Greatest Hits', ['k1'])
        self.expect('summer mixtape', 'album', 'Summer Mixtape', ['l1', 'l2', 'l3'])
        self.expect('rock', 'genre', 'Rock')
        self.expect('drum and bass', 'genre', 'Drum & Bass', ['i1'])
        self.assertIsNone(self.best('selected recordings'), 'a placeholder is no album')

    def test_a_letter_off_or_a_hungarian_ending_still_finds_it(self):
        self.expect('bohemian rapsody', 'song', 'Bohemian Rhapsody - Remastered 2011')
        self.expect('queen bohemian rapsody', 'song', 'Bohemian Rhapsody - Remastered 2011')
        for query, name in (('Queent', 'Queen'), ('Abbát', 'ABBA'), ('Omegát', 'Omega'), ('daft punkot', 'Daft Punk')): self.expect(query, 'artist', name)
        self.expect('hello by lionel ritchie', 'song', 'Hello', ['f2'])
        for query in ('something completely different', 'xy', 'taylor swift'): self.assertIsNone(self.best(query), query)

    def test_what_a_person_plays_most_decides_between_equal_names(self):
        self.expect('hello', 'song', 'Hello', ['f2'], plays={'f2': 5, 'f1': 1})
        self.expect('hello', 'song', 'Hello', ['f1'], plays={'f1': 2})

    def test_a_list_of_matches_starts_with_the_best_and_ends_at_its_limit(self):
        found = search(self.library, PLAYLISTS, 'queen')
        self.assertEqual([(row.kind, row.name) for row in found[:4]],
                         [('artist', 'Queen'), ('playlist', 'Queen'), ('song', 'Killer Queen'), ('song', 'Dancing Queen')])
        self.assertEqual(len(search(self.library, PLAYLISTS, 'queen', limit=2)), 2)

    def test_a_match_can_be_asked_for_again_by_its_id(self):
        for query in ('queen', 'party', 'road trip', 'greatest hits by eminem', 'greatest hits', 'summer mixtape', 'drum and bass', 'get lucky'):
            for found in search(self.library, PLAYLISTS, query):
                again = self.library.opened(found.id, PLAYLISTS)
                self.assertEqual((again.kind, again.name, again.artist, again.tracks), (found.kind, found.name, found.artist, found.tracks), found.id)
        for gone in ('', 'song:', 'song:zz', 'playlist:p4', 'playlist:p9', 'album:jazz', 'artist:nobody', 'genre:', 'film:queen', 'queen'):
            self.assertIsNone(self.library.opened(gone, PLAYLISTS), gone)

    def test_a_large_library_answers_fast(self):
        rows = [song(f'x{number}', f'Title {number} of the night', f'Artist {number % 2500}', f'Album {number % 3000}', f'Genre {number % 40}') for number in range(13000)]
        started = time.perf_counter()
        library = Library(rows)
        built = time.perf_counter()
        self.assertEqual(search(library, [], 'artist 77')[0].name, 'Artist 77')
        found = time.perf_counter()
        search(library, [], 'sumthing els entirly')
        closest = time.perf_counter()
        print(f'\n13,000 songs: arranged in {built - started:.2f} s, found in {found - built:.2f} s, closest spelling in {closest - found:.2f} s')
        self.assertLess(closest - started, 15)


if __name__ == '__main__': unittest.main()
