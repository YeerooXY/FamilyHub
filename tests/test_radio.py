"""Song and artist radio built from Deezer's artist radio and related artists (no network)."""
import unittest
from music_web.listening import radio
from music_web.playlist.playlists import PlaylistError


def song(i, artist, title, duration=200):
    return {"id": i, "title": title, "duration": duration, "artist": {"id": 1, "name": artist}, "album": {"title": "Album"}}


PAGES = {
    "track/9": song(9, "Taio Cruz", "Dynamite") | {"artist": {"id": 1, "name": "Taio Cruz"}},
    "artist/1/radio?limit=50": {"data": [song(10 + n, "Taio Cruz", f"Hit {n}") for n in range(6)] + [song(30, "INNA", "Club Rocker (Radio Edit)"), song(31, "INNA", "Endless")]},
    "artist/1/related?limit=8": {"data": [{"id": 2, "name": "Flo Rida"}, {"id": 3, "name": "Pitbull"}]},
    "artist/1/top?limit=5": {"data": [song(60, "Taio Cruz", "Break Your Heart"), song(61, "Taio Cruz", "Hangover")]},
    "artist/2/top?limit=5": {"data": [song(40, "Flo Rida", "Right Round"), song(41, "Flo Rida", "Low")]},
    "artist/3/top?limit=5": {"data": [song(50, "Pitbull", "Fun"), song(9, "Taio Cruz", "Dynamite")]},
}


class Radio(unittest.TestCase):
    def test_valmar_featured_artist_and_upload_noise_are_removed_before_search(self):
        requested = []
        def read(path):
            requested.append(path)
            return {'data': [song(99, 'VALMAR', 'Álmatlan esték')]}
        result = radio.seed('VALMAR ft. Nemazalany & Sofi',
                            'VALMAR ft. Nemazalany & Sofi - Almatlan estek (Official Music Video)', read=read)
        self.assertEqual(result[0], 'familyhub-radio:track:99')
        self.assertEqual(requested, ['search?q=VALMAR+Almatlan+estek&limit=10'])

    def test_empty_artist_radio_falls_back_to_top_tracks(self):
        pages = {'artist/1/radio?limit=50': {'data': []}, 'artist/1/related?limit=8': {'data': []},
                 'artist/1/top?limit=5': {'data': []}, 'artist/1/top?limit=50': {'data': [song(21, 'VALMAR', 'Other song')]}}
        result = radio.read_radio('familyhub-radio:artist:1', 'VALMAR Radio', read=pages.__getitem__)
        self.assertEqual(result['tracks'][0]['title'], 'Other song')

    def test_error_payload_is_not_an_empty_search(self):
        with self.assertRaises(OSError):
            radio.seed('VALMAR', read=lambda _: {'error': {'code': 4}})

    def test_library_fallback_matches_primary_credit_or_known_genre(self):
        rows = [dict(id='one', title='VALMAR ft. Sofi - Other', channel='Uploader'),
                dict(id='two', title='Other song', channel='Other', genre='Pop'),
                dict(id='three', title='Unknown', channel='Other', genre='Unsorted')]
        self.assertEqual(radio.related_library('VALMAR ft. Nemazalany', 'Pop', rows), rows[:2])

    def test_seed_song_first_variety_and_no_variants(self):
        data = radio.read_radio("familyhub-radio:track:9", "Dynamite Radio", read=PAGES.__getitem__)
        titles = [(r["artist"], r["title"]) for r in data["tracks"]]
        self.assertEqual(titles[0], ("Taio Cruz", "Dynamite"))
        self.assertLessEqual(sum(a == "Taio Cruz" for a, _ in titles), radio.PER_ARTIST)
        self.assertIn(("Flo Rida", "Right Round"), titles)
        self.assertNotIn(("INNA", "Club Rocker (Radio Edit)"), titles, "edits and remixes are left out")
        self.assertEqual(len(titles), len(set(titles)), "a song appears once")
        self.assertEqual(data["tracks"][0]["spotify_uri"], "deezer:9")

    def test_radio_is_coherent_artist_songs_and_related_artists_before_the_random_mix(self):
        data = radio.read_radio("familyhub-radio:track:9", "Dynamite Radio", read=PAGES.__getitem__)
        titles = [r["title"] for r in data["tracks"]]
        # The seed, the artist's own best songs and the related artists come before Deezer's personalised mix.
        self.assertEqual(titles[:3], ["Dynamite", "Break Your Heart", "Hangover"])
        self.assertLess(titles.index("Right Round"), titles.index("Hit 0"))
        self.assertLess(titles.index("Fun"), titles.index("Hit 0"))

    def test_seed_picks_the_matching_song_or_best_known_artist(self):
        pages = {"search?q=Taio+Cruz+Dynamite&limit=10": {"data": [song(8, "Someone", "Dynamite"), song(9, "Taio Cruz", "Dynamite")]},
                 "search/artist?q=Pendulum&limit=10": {"data": [{"id": 5, "name": "Pendulum", "nb_fan": 3}, {"id": 281, "name": "Pendulum", "nb_fan": 900000}]}}
        self.assertEqual(radio.seed("Taio Cruz, Lolly", "Taio Cruz - Dynamite (Official Video)", read=pages.__getitem__), ("familyhub-radio:track:9", "Dynamite Radio"))
        self.assertEqual(radio.seed("Pendulum", read=pages.__getitem__), ("familyhub-radio:artist:281", "Pendulum Radio"))
        with self.assertRaises(PlaylistError): radio.seed("", read=pages.__getitem__)
        with self.assertRaises(PlaylistError): radio.read_radio("https://evil.test/radio", "x", read=pages.__getitem__)

    def test_seed_finds_one_artist_of_a_collaboration(self):
        # The app sends "Koven & ShockOne" normalized as "koven shockone".
        pages = {"search?q=koven+shockone+Collecting+Thoughts&limit=10": {"data": [song(70, "Koven", "Collecting Thoughts")]},
                 "search/artist?q=mazare+runn&limit=10": {"data": [{"id": 6, "name": "RUNN", "nb_fan": 10}, {"id": 7, "name": "Runner", "nb_fan": 99}]}}
        self.assertEqual(radio.seed("koven shockone", "Collecting Thoughts", read=pages.__getitem__)[0], "familyhub-radio:track:70")
        self.assertEqual(radio.seed("mazare runn", read=pages.__getitem__)[0], "familyhub-radio:artist:6")

    def test_seed_keeps_an_act_with_an_x_in_its_name_together(self):
        # "Bruno" alone is a chillout project: a Hungarian pop radio went on with Koru, Viggo and Afterlife (22 Dec 2026).
        act = {"id": 98, "name": "Bruno X Spacc", "nb_fan": 3}
        pages = {"search?q=bruno+x+spacc+Bud%C3%A1n+vagy+Pesten&limit=10": {"data": [song(44, "Bruno X Spacc", "Budán Vagy Pesten")]},
                 "search?q=bruno+x+spacc+Fiatal+Bajnokok&limit=10": {"data": []},
                 "search/artist?q=bruno+x+spacc&limit=10": {"data": [{"id": 1, "name": "Bruno", "nb_fan": 4000}, act]}}
        self.assertEqual(radio.seed("bruno x spacc", "Budán vagy Pesten", read=pages.__getitem__)[0], "familyhub-radio:track:44")
        self.assertEqual(radio.seed("bruno x spacc", "Fiatal Bajnokok", read=pages.__getitem__), ("familyhub-radio:artist:98", "Fiatal Bajnokok Radio"))
        self.assertEqual(radio.seed("bruno x spacc", read=pages.__getitem__)[0], "familyhub-radio:artist:98")

    def test_an_upload_by_a_channel_goes_on_from_the_song_itself(self):
        # "Bombalaya" by the channel "Music Nation": Deezer's artist of that name is empty, and the queue stopped (22 Dec 2026).
        from music_web.listening import similar_songs
        dnmo = song(90, "DNMO", "Bombalaya")
        pages = {"search?q=music+nation+Bombalaya&limit=10": {"data": [dnmo]}, "search/artist?q=music+nation&limit=10": {"data": [{"id": 5, "name": "Music Nation"}]},
                 "artist/5/radio?limit=50": {"error": {"code": 800}}, "artist/5/top?limit=50": {"data": []}, "artist/5/top?limit=5": {"data": []}, "artist/5/related?limit=8": {"data": []},
                 "search?q=Bombalaya&limit=10": {"data": [song(91, "DNMO", "Bombalaya (Blooom Remix)"), dnmo]},
                 "track/90": dnmo} | {path: page for path, page in PAGES.items() if path.startswith("artist/")}
        found = similar_songs.suggestions("music nation", "Bombalaya", [], read=pages.__getitem__)
        self.assertIn("Break Your Heart", [row["title"] for row in found])
        self.assertNotIn("deezer:90", [row["id"] for row in found])
        pages["search?q=Bombalaya&limit=10"] = {"data": [song(92, "Someone", "Bombalaya twice")]}
        with self.assertRaises(OSError):
            similar_songs.suggestions("music nation", "Bombalaya", [], read=pages.__getitem__)

    def test_seed_still_splits_two_artists_joined_by_an_x(self):
        pages = {"search?q=koven+x+shockone+Night&limit=10": {"data": []}, "search/artist?q=koven+x+shockone&limit=10": {"data": []},
                 "search?q=koven+Night&limit=10": {"data": [song(71, "Koven", "Night")]}}
        self.assertEqual(radio.seed("koven x shockone", "Night", read=pages.__getitem__)[0], "familyhub-radio:track:71")

    def test_seed_finds_a_band_whose_name_has_an_extra_word(self):
        pages = {"search?q=tnt+zenekar+Titkos+%C3%BCzenet&limit=10": {"data": []}, "search/artist?q=tnt+zenekar&limit=10": {"data": []},
                 "search?q=Titkos+%C3%BCzenet&limit=10": {"data": [song(7, "DJ Edy", "Titkos üzenet"), song(8, "TNT", "Titkos üzenet")]}}
        self.assertEqual(radio.seed("tnt zenekar", "Titkos üzenet", read=pages.__getitem__), ("familyhub-radio:songs:8", "Titkos üzenet Radio"))
        # Deezer mixes this band up with another TNT, so only its own songs follow, without related artists or Deezer's mix.
        pages |= {"track/8": song(8, "TNT", "Titkos üzenet"), "artist/1/top?limit=15": {"data": [song(80 + n, "TNT", f"Dal {n} (Radio Edit)") for n in range(9)]}}
        data = radio.read_radio("familyhub-radio:songs:8", "Titkos üzenet Radio", read=pages.__getitem__)
        self.assertEqual([row["title"] for row in data["tracks"]], ["Titkos üzenet"] + [f"Dal {n} (Radio Edit)" for n in range(9)])
        # The same title by someone else is not this song.
        pages["search?q=Titkos+%C3%BCzenet&limit=10"] = {"data": [song(7, "DJ Edy", "Titkos üzenet")]}
        with self.assertRaises(PlaylistError):
            radio.seed("tnt zenekar", "Titkos üzenet", read=pages.__getitem__)

    def test_song_radio_names_preserve_meaningful_title_text(self):
        def read(path):
            rows = [{"id": 5, "name": "beton hofi"}] if path.startswith("search/artist?") else []
            return {"data": rows}

        for source, expected in (
            ("BETON.HOFI - PÁNCZÉL (OFFICIAL AUDIO) [HD]", "PÁNCZÉL Radio"),
            ("Colors (Original Life is Strange Inspired Song)", "Colors Radio"),
            ("Tonight (Live) (Official Video) [Lyrics]", "Tonight (Live) Radio"),
            ("Song (Original Sin) – Part II", "Song (Original Sin) – Part II Radio"),
        ):
            with self.subTest(source=source):
                self.assertEqual(radio.seed("beton hofi", source, read=read)[1], expected)

    def test_seed_separates_no_match_from_deezer_failure(self):
        empty = {"search?q=nobody+Song&limit=10": {"data": []}, "search/artist?q=nobody&limit=10": {"data": []}, "search?q=Song&limit=10": {"data": []}}
        with self.assertRaises(PlaylistError): radio.seed("nobody", "Song", read=empty.__getitem__)
        def failing(path): raise PlaylistError("Deezer could not find this playlist. Check that it is public.")
        with self.assertRaises(OSError): radio.seed("nobody", "Song", read=failing)
