"""Read-only diagnostic audit for Global-IDF TF-IDF vocabulary & DF state.

Classifies terms from ``df_state.sqlite``, ``tfidf_model.pkl``, or a plain-text
``vocabulary.txt`` export into auditable noise buckets (protected catalog terms,
mojibake/non-ASCII, glued punctuation, digit-containing tokens, PII/req-ID
patterns, physical units, spaCy truncated-lemma suspects, stopwords, CV
boilerplate, overlong glued strings) and computes document-frequency histograms
plus projected vocabulary sizes across candidate ``min_df`` cutoffs.
"""

from __future__ import annotations

import argparse
from collections import Counter
from collections.abc import Mapping
import json
import math
from pathlib import Path
import pickle
import re
import sqlite3
import sys
from typing import Sequence

from spacy.lang.en.stop_words import STOP_WORDS as SPACY_EN_STOP_WORDS

from nlp.skill_canonicalizer import load_skill_catalog
from offline.build_spacy_model import _load_domain_phrases, canonical_to_entity_id


_SERVICE_ROOT = Path(__file__).resolve().parents[1]
_DEFAULT_CATALOG_PATH = _SERVICE_ROOT / "resources" / "skill_catalog.v1.json"
_DEFAULT_PHRASES_PATH = _SERVICE_ROOT / "resources" / "domain_phrases.en.json"

_NON_ASCII_RE = re.compile(r"[^\x00-\x7f]")
_GLUED_PUNCT_RE = re.compile(r"[.#/+,-]")
_DIGIT_RE = re.compile(r"\d")
_PASSPORT_RE = re.compile(r"^[a-z]{1,2}\d{7,8}$")
_LONG_DIGIT_RE = re.compile(r"\d{7,}")
_PIN_RE = re.compile(r"^(?:pin|zip|postal)[-_]?\d{5,6}$")
_REQ_ID_RE = re.compile(r"^(?:creq|req|csco|adv|jr|job|r|id)[-_]?\d{4,}[a-z0-9]*$")
_PHYSICAL_UNIT_RE = re.compile(
    r"^\d+(?:\.\d+)?(?:kv|kva|kw|mw|kwh|hz|khz|mhz|ghz|mah|kg|kgs|gm|gms|mg|lb|lbs|oz|cm|mm|km|ft|sqft|sqm|ltr|psi|rpm)$"
)
_TRUNCATED_LEMMA_EXACT = frozenset(
    {
        "maintaine",
        "benchmarke",
        "onboarde",
        "architecte",
        "refactore",
        "worke",
        "activitie",
        "responsibilitie",
        "technologie",
        "dependencie",
        "librarie",
        "capabilitie",
        "functionalitie",
    }
)
_TRUNCATED_IES_RE = re.compile(r"^[a-z]{4,}ie$")
_CV_BOILERPLATE_TERMS = frozenset(
    {
        "declaration",
        "hereby",
        "particular",
        "particulars",
        "marital",
        "unmarried",
        "married",
        "nationality",
        "religion",
        "hindu",
        "muslim",
        "christian",
        "passport",
        "hobby",
        "hobbies",
        "biodata",
        "vitae",
        "curriculum",
        "lorem",
        "ipsum",
        "dolor",
        "amet",
        "consectetur",
        "adipiscing",
        "elit",
    }
)
_STANDALONE_UNIT_TERMS = frozenset(
    {
        "kv",
        "kva",
        "kw",
        "mw",
        "kwh",
        "hz",
        "khz",
        "mhz",
        "ghz",
        "mah",
        "kgs",
        "gms",
        "lbs",
        "sqft",
        "sqm",
        "ltr",
        "psi",
        "rpm",
        "lpa",
        "ctc",
    }
)


def load_protected_sets(
    *,
    catalog_path: Path = _DEFAULT_CATALOG_PATH,
    phrases_path: Path = _DEFAULT_PHRASES_PATH,
) -> tuple[frozenset[str], frozenset[str]]:
    """Load canonical protected SKILL and CUSTOM_PHRASE entity IDs."""

    catalog = load_skill_catalog(catalog_path)
    _version, phrases = _load_domain_phrases(phrases_path, skill_catalog=catalog)
    protected_skills = frozenset(
        canonical_to_entity_id(skill) for skill in catalog.canonical_skills
    )
    protected_phrases = frozenset(entity_id for entity_id, _aliases in phrases)
    return protected_skills, protected_phrases


def classify_term(
    term: str,
    *,
    protected_skills: frozenset[str],
    protected_phrases: frozenset[str],
) -> tuple[str, ...]:
    """Return all diagnostic bucket labels applicable to one vocabulary term."""

    if term in protected_skills:
        return ("protected_skill",)
    if term in protected_phrases:
        return ("protected_phrase",)

    buckets: list[str] = []
    if _NON_ASCII_RE.search(term):
        buckets.append("non_ascii_mojibake")
    if _GLUED_PUNCT_RE.search(term) or "_" in term:
        buckets.append("glued_punctuation")
    if _DIGIT_RE.search(term):
        buckets.append("digit_containing")
    if (
        _PASSPORT_RE.fullmatch(term)
        or _LONG_DIGIT_RE.search(term)
        or _PIN_RE.fullmatch(term)
        or _REQ_ID_RE.fullmatch(term)
    ):
        buckets.append("pii_passport_phone_pin_reqid")
    if _PHYSICAL_UNIT_RE.fullmatch(term) or term in _STANDALONE_UNIT_TERMS:
        buckets.append("physical_unit")
    if (
        term in _TRUNCATED_LEMMA_EXACT
        or (
            _TRUNCATED_IES_RE.fullmatch(term)
            and term not in {"movie", "cookie", "selfie", "auntie", "indie", "zombie", "rookie", "foodie", "goalie", "genie", "eerie"}
        )
        or (term.endswith("worke") or term.endswith("maintaine"))
    ):
        buckets.append("truncated_lemma_suspect")
    if term in SPACY_EN_STOP_WORDS:
        buckets.append("stopword_leak")
    if term in _CV_BOILERPLATE_TERMS:
        buckets.append("cv_boilerplate")
    if len(term) > 25:
        buckets.append("overlong_glued")

    if not buckets:
        buckets.append("clean_unprotected")
    return tuple(buckets)


def _df_bucket(df: int) -> str:
    if df <= 1:
        return "df=1"
    if df == 2:
        return "df=2"
    if df == 3:
        return "df=3"
    if df == 4:
        return "df=4"
    if df <= 9:
        return "df=5..9"
    if df <= 49:
        return "df=10..49"
    return "df>=50"


def audit_term_frequencies(
    *,
    term_df: Mapping[str, int],
    total_docs: int | None = None,
    term_idf: Mapping[str, float] | None = None,
    protected_skills: frozenset[str],
    protected_phrases: frozenset[str],
    min_df_candidates: Sequence[int] = (2, 3, 5, 8, 10, 15),
    top_offenders: int = 30,
) -> dict[str, object]:
    """Compute full diagnostic counts, DF histograms, and high-IDF noise samples."""

    protected_all = protected_skills | protected_phrases
    bucket_counts: Counter[str] = Counter()
    bucket_examples: dict[str, list[str]] = {}
    df_histogram: Counter[str] = Counter()
    noise_offenders: list[tuple[float, int, str, tuple[str, ...]]] = []

    noisy_term_count = 0
    for term, df in sorted(term_df.items()):
        labels = classify_term(
            term,
            protected_skills=protected_skills,
            protected_phrases=protected_phrases,
        )
        for label in labels:
            bucket_counts[label] += 1
            examples = bucket_examples.setdefault(label, [])
            if len(examples) < 15:
                examples.append(term)

        if df > 0:
            df_histogram[_df_bucket(df)] += 1

        is_noisy = not any(
            label in {"protected_skill", "protected_phrase", "clean_unprotected"}
            for label in labels
        )
        if is_noisy:
            noisy_term_count += 1
            if term_idf is not None and term in term_idf:
                idf_val = float(term_idf[term])
            elif total_docs and total_docs > 0 and df > 0:
                idf_val = math.log((1.0 + float(total_docs)) / (1.0 + float(df))) + 1.0
            else:
                idf_val = 0.0
            noise_offenders.append((idf_val, df, term, labels))

    noise_offenders.sort(key=lambda item: (-item[0], -item[1], item[2]))

    projected_vocab_by_min_df: dict[str, dict[str, int]] = {}
    has_real_df = any(df > 0 for df in term_df.values())
    if has_real_df:
        for cutoff in min_df_candidates:
            kept_total = 0
            kept_protected = 0
            kept_clean = 0
            kept_noisy = 0
            for term, df in term_df.items():
                is_protected = term in protected_all
                if not is_protected and df < cutoff:
                    continue
                kept_total += 1
                if is_protected:
                    kept_protected += 1
                else:
                    labels = classify_term(
                        term,
                        protected_skills=protected_skills,
                        protected_phrases=protected_phrases,
                    )
                    if labels == ("clean_unprotected",):
                        kept_clean += 1
                    else:
                        kept_noisy += 1
            projected_vocab_by_min_df[str(cutoff)] = {
                "total": kept_total,
                "protected": kept_protected,
                "cleanUnprotected": kept_clean,
                "noisyUnprotected": kept_noisy,
            }

    return {
        "totalDocs": total_docs,
        "vocabSize": len(term_df),
        "noisyTermCount": noisy_term_count,
        "noisyTermPercent": round(
            (100.0 * noisy_term_count / len(term_df)) if term_df else 0.0, 2
        ),
        "bucketCounts": dict(sorted(bucket_counts.items())),
        "bucketExamples": {k: bucket_examples[k] for k in sorted(bucket_examples)},
        "dfHistogram": {
            key: df_histogram.get(key, 0)
            for key in ("df=1", "df=2", "df=3", "df=4", "df=5..9", "df=10..49", "df>=50")
        },
        "projectedVocabByMinDf": projected_vocab_by_min_df,
        "topHighIdfNoise": [
            {"term": term, "df": df, "idf": round(idf_val, 4), "buckets": list(labels)}
            for idf_val, df, term, labels in noise_offenders[:top_offenders]
        ],
    }


def _load_from_sqlite(state_path: Path) -> tuple[int, dict[str, int]]:
    conn = sqlite3.connect(f"file:{state_path}?mode=ro", uri=True)
    try:
        meta_row = conn.execute(
            "SELECT value FROM meta WHERE key = 'total_docs'"
        ).fetchone()
        total_docs = int(meta_row[0]) if meta_row else 0
        rows = conn.execute("SELECT term, df FROM term_df WHERE df > 0").fetchall()
        return total_docs, {str(term): int(df) for term, df in rows}
    finally:
        conn.close()


def _load_from_tfidf_pkl(model_path: Path) -> tuple[int, dict[str, int], dict[str, float]]:
    with model_path.open("rb") as handle:
        payload = pickle.load(handle)
    total_docs = int(payload["docCount"])
    vectorizer = payload["vectorizer"]
    vocab = vectorizer.vocabulary_
    idf_arr = vectorizer.idf_
    term_idf: dict[str, float] = {}
    term_df: dict[str, int] = {}
    for term, idx in vocab.items():
        idf_val = float(idf_arr[idx])
        term_idf[term] = idf_val
        # Invert smooth IDF: idf = ln((1 + N) / (1 + df)) + 1 -> df = round((1 + N) / exp(idf - 1) - 1)
        inferred_df = max(1, round((1.0 + total_docs) / math.exp(idf_val - 1.0) - 1.0))
        term_df[term] = inferred_df
    return total_docs, term_df, term_idf


def _load_from_vocab_txt(vocab_path: Path) -> tuple[dict[str, int], dict[str, float]]:
    term_df: dict[str, int] = {}
    term_idf: dict[str, float] = {}
    for raw_line in vocab_path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        parts = line.split()
        term = parts[0]
        df_val = 0
        if len(parts) >= 2:
            try:
                parsed = float(parts[1])
                if parsed.is_integer() and parsed >= 1:
                    df_val = int(parsed)
                else:
                    term_idf[term] = parsed
            except ValueError:
                pass
        term_df[term] = df_val
    return term_df, term_idf


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--state-path", type=Path, help="Path to df_state.sqlite")
    source.add_argument("--tfidf-model-path", type=Path, help="Path to tfidf_model.pkl")
    source.add_argument("--vocabulary-file", type=Path, help="Path to vocabulary.txt")
    parser.add_argument("--catalog-path", type=Path, default=_DEFAULT_CATALOG_PATH)
    parser.add_argument("--phrases-path", type=Path, default=_DEFAULT_PHRASES_PATH)
    parser.add_argument("--min-df-candidates", default="2,3,5,8,10,15")
    parser.add_argument("--output-json", type=Path, default=None)
    args = parser.parse_args(argv)

    protected_skills, protected_phrases = load_protected_sets(
        catalog_path=args.catalog_path,
        phrases_path=args.phrases_path,
    )
    cutoffs = tuple(int(item.strip()) for item in args.min_df_candidates.split(",") if item.strip())

    total_docs: int | None = None
    term_idf: dict[str, float] | None = None
    if args.state_path is not None:
        total_docs, term_df = _load_from_sqlite(args.state_path)
    elif args.tfidf_model_path is not None:
        total_docs, term_df, term_idf = _load_from_tfidf_pkl(args.tfidf_model_path)
    else:
        term_df, parsed_idf = _load_from_vocab_txt(args.vocabulary_file)
        term_idf = parsed_idf or None

    report = audit_term_frequencies(
        term_df=term_df,
        total_docs=total_docs,
        term_idf=term_idf,
        protected_skills=protected_skills,
        protected_phrases=protected_phrases,
        min_df_candidates=cutoffs,
    )
    rendered = json.dumps(report, indent=2, ensure_ascii=False)
    if args.output_json is not None:
        args.output_json.parent.mkdir(parents=True, exist_ok=True)
        args.output_json.write_text(rendered + "\n", encoding="utf-8")
    print(rendered)
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
