"""Shared deterministic mojibake, control-character, and URL/email sanitizer.

Runs prior to language detection, Stage 1 denoising, and CV skill extraction
without altering natural English casing, punctuation, stopwords, or genuine
non-ASCII scripts (French/German/Spanish/Vietnamese) used by the language gate.
"""

from __future__ import annotations

import re


# C0/C1 control chars (keeping \t, \n, \r), zero-width/bidi/soft-hyphen,
# replacement char, and Private Use Area icon glyphs (PDF FontAwesome/Wingdings).
_CONTROL_AND_PUA_PATTERN = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u200b-\u200f\u202a-\u202e\ufeff\u00ad\ufffd\ue000-\uf8ff]+"
)

# Case-sensitive UTF-8-decoded-as-CP1252/Latin-1 PDF mojibake sequences.
# Deliberately case-sensitive so legitimate accents (e.g. Vietnamese 'â', French 'é',
# German 'ü') remain intact for language_detector.py.
_MOJIBAKE_SPACE_PATTERN = re.compile(
    r"(?:\u00c2[\u00a0-\u00bf]"  # Â , Â·, Â•, Â«, Â»
    r"|(?<![A-Za-z])\u00c2(?![A-Za-z])"  # stray standalone Â
    r"|\u00e2\u20ac[\u2022\u2013\u2014\u00a2]"  # â€•, â€–, â€—, â€¢
    r"|\u00ef\u00bc[\x80-\xbf]?"  # ï¼ (fullwidth mojibake prefix)
    r"|\u00ef\u201a\u00b7"  # ï‚· (PDF Symbol bullet)
    r"|\u00ef\u0192\u00bc"  # ïƒ¼ (PDF Wingdings checkmark)
    r"|\u00ef\u20ac[\x80-\xbf]?"  # ï€...
    r"|\u00ef\u00bb\u00bf"  # ï»¿ (UTF-8 BOM mojibake)
    r"|\u3000)+"  # ideographic fullwidth space
)
_TRAILING_MOJIBAKE_A_CIRCUMFLEX = re.compile(
    r"(?<=[A-Za-z0-9])\u00c2(?=\s|$|[.,;:!?\)\]])"
)
_MOJIBAKE_DOUBLE_QUOTE = re.compile(r"\u00e2\u20ac[\u201c\u201d]")
_MOJIBAKE_SINGLE_QUOTE = re.compile(r"\u00e2\u20ac[\u2018\u2019]")
_FULLWIDTH_ASCII_PATTERN = re.compile(r"[\uff01-\uff5e]")

URL_PATTERN = re.compile(
    r"(?<!\w)(?:[a-z][a-z0-9+.-]*://|mailto:|www\.)\S+",
    flags=re.IGNORECASE,
)
EMAIL_PATTERN = re.compile(
    r"(?<![\w.+-])[\w.+-]+@[\w-]+(?:\.[\w-]+)+(?![\w-])",
    flags=re.UNICODE,
)


def _fullwidth_to_ascii(match: re.Match[str]) -> str:
    return chr(ord(match.group(0)) - 0xFEE0)


def sanitize_mojibake_and_controls(text: str) -> str:
    """Repair PDF/UTF-8 mojibake and strip control/PUA noise deterministically."""

    if not isinstance(text, str):
        raise TypeError("Sanitization input must be a string")

    cleaned = _CONTROL_AND_PUA_PATTERN.sub(" ", text)
    cleaned = _MOJIBAKE_DOUBLE_QUOTE.sub('"', cleaned)
    cleaned = _MOJIBAKE_SINGLE_QUOTE.sub("'", cleaned)
    cleaned = _TRAILING_MOJIBAKE_A_CIRCUMFLEX.sub("", cleaned)
    cleaned = _MOJIBAKE_SPACE_PATTERN.sub(" ", cleaned)
    cleaned = _FULLWIDTH_ASCII_PATTERN.sub(_fullwidth_to_ascii, cleaned)
    return cleaned


def strip_urls_and_emails(text: str) -> str:
    """Remove URLs and email addresses cleanly without altering surrounding text."""

    without_urls = URL_PATTERN.sub(" ", text)
    return EMAIL_PATTERN.sub(" ", without_urls)


__all__ = [
    "EMAIL_PATTERN",
    "URL_PATTERN",
    "sanitize_mojibake_and_controls",
    "strip_urls_and_emails",
]
