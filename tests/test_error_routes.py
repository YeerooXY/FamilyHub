import unittest

from music_web.wiring.error_routes import failing_line


def explode(data):
    return data["state"]


class FailingLineTests(unittest.TestCase):
    def test_names_the_deepest_server_frame_without_values(self):
        try:
            explode({"secret-value": 1})
        except KeyError as error:
            line = failing_line(error)
        self.assertRegex(line, r"^ at test_error_routes\.py:\d+ in explode$")
        self.assertNotIn("secret", line)

    def test_an_error_without_a_traceback_logs_nothing_extra(self):
        self.assertEqual(failing_line(KeyError("state")), "")


if __name__ == "__main__":
    unittest.main()
