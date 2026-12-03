"""Errors of the music web server."""


class ApiError(Exception):
    def __init__(self, message, code=400):
        self.message, self.code = message, code


class AuthUnavailable(Exception):
    pass
