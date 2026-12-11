"""Topical search over Eastern Church Fathers texts (working name, see NAME)."""
import os
import sys

NAME = "Fathers Search"  # working name; change here and in README.md only

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def utf8_stdout():
    """Make printing safe on Windows consoles (cp1252)."""
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8")
        except Exception:
            pass
