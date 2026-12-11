"""Topical search over Eastern Church Fathers texts."""
import os
import sys

NAME = "Eastern Fathers Search"  # change here, in README.md, LICENSE, NOTICE and site/*.html
SITE_URL = "https://georgeparamp.github.io/eastern-fathers-search/"  # always ends with a slash
REPO_URL = "https://github.com/georgeparamp/eastern-fathers-search"

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def utf8_stdout():
    """Make printing safe on Windows consoles (cp1252)."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
