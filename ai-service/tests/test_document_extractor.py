"""Unit tests for Stage 0 PDF/DOCX extraction and faux-bold deduplication."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from nlp.document_extractor import (
    _extract_page_text_deduped,
    extract_from_docx,
    extract_from_pdf,
)


FIXTURES = Path(__file__).resolve().parent / "fixtures"


class _FakeFilteredPage:
    def __init__(self, text: str) -> None:
        self._text = text

    def extract_text(self) -> str:
        return self._text


class _FakePdfPage:
    def __init__(
        self,
        *,
        raw_text: str,
        deduped_text: str | None = None,
        raise_on_dedupe: bool = False,
    ) -> None:
        self._raw_text = raw_text
        self._deduped_text = deduped_text
        self._raise_on_dedupe = raise_on_dedupe
        self.dedupe_kwargs: dict[str, object] | None = None

    def dedupe_chars(self, **kwargs: object) -> _FakeFilteredPage:
        self.dedupe_kwargs = dict(kwargs)
        if self._raise_on_dedupe:
            raise RuntimeError("synthetic dedupe failure")
        return _FakeFilteredPage(self._deduped_text or "")

    def extract_text(self) -> str:
        return self._raw_text


def test_extract_page_uses_dedupe_chars_for_faux_bold_pdfs() -> None:
    page = _FakePdfPage(
        raw_text="EEXXPPEERRIIEENNCCEE in Java",
        deduped_text="EXPERIENCE in Java",
    )

    extracted = _extract_page_text_deduped(page)  # type: ignore[arg-type]

    assert extracted == "EXPERIENCE in Java"
    assert page.dedupe_kwargs == {"tolerance": 1.5}


def test_extract_page_falls_back_cleanly_when_dedupe_returns_empty_or_raises() -> None:
    empty_dedupe_page = _FakePdfPage(raw_text="Fallback PDF text", deduped_text="   ")
    assert _extract_page_text_deduped(empty_dedupe_page) == "Fallback PDF text"  # type: ignore[arg-type]

    raising_page = _FakePdfPage(raw_text="Safe fallback text", raise_on_dedupe=True)
    assert _extract_page_text_deduped(raising_page) == "Safe fallback text"  # type: ignore[arg-type]


def test_extract_from_pdf_and_docx_fixtures_preserve_legitimate_double_letters() -> None:
    pdf_text = extract_from_pdf((FIXTURES / "english_cv.pdf").read_bytes())
    docx_text = extract_from_docx((FIXTURES / "english_cv.docx").read_bytes())

    for text in (pdf_text, docx_text):
        assert "Java" in text
        assert "Spring Boot" in text
        assert "PostgreSQL" in text
        assert "Engineer" in text


class _FakePdf:
    def __init__(self, pages: list[_FakePdfPage]) -> None:
        self.pages = pages

    def __enter__(self) -> _FakePdf:
        return self

    def __exit__(self, *_args: object) -> None:
        return None


def test_extract_from_pdf_joins_deduped_pages() -> None:
    pages = [
        _FakePdfPage(raw_text="P1 raw", deduped_text="Page 1 clean"),
        _FakePdfPage(raw_text="P2 raw", deduped_text="Page 2 clean"),
    ]
    with patch("nlp.document_extractor.pdfplumber.open", return_value=_FakePdf(pages)):
        result = extract_from_pdf(BytesIO(b"%PDF-1.4").getvalue())

    assert result == "Page 1 clean\nPage 2 clean"
