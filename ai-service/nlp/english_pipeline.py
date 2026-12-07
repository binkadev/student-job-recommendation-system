"""Shared 3-stage English NLP pipeline (Regex -> spaCy EntityRuler -> NER/POS).

Both the online stateless AI service and the offline Incremental DF builder
invoke this exact module so ``processed_text`` tokens match ``tfidf_model.pkl``
100% identically.
"""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
import re
from weakref import WeakKeyDictionary

import spacy
from spacy.language import Language
from spacy.tokens import Token

from core.config import ConfigurationError
from core.constants import LANGUAGE_CONFIDENCE_THRESHOLD
from schemas.common import LanguageCode

from .denoiser import denoise_english_text
from .job_document import parse_job_document
from .language_detector import LanguageDetection, detect_language


_MANIFEST_FILENAME = "model_manifest.json"
_PROTECTED_ENTITY_LABELS = frozenset({"SKILL", "CUSTOM_PHRASE"})

# Decision 1 (Candidate A): Keep NOUN, VERB, ADJ in Branch B; drop PROPN
# (which disables lemmatization and leaks OOV names/codes/ALL-CAPS headings).
# Protected SKILL and CUSTOM_PHRASE tokens bypass Branch B entirely.
_KEPT_POS_TAGS = frozenset({"NOUN", "VERB", "ADJ"})

# Strict pure-alphabetic Branch B lexical guard (2..25 chars). Special-character
# technical tokens (c++, c#, .net, ci/cd, node.js, http/2, k8s) are protected
# in Branch A before this check runs.
_VALID_OUTPUT_TOKEN_PATTERN = re.compile(r"^[a-z]{2,25}$")

# Silent-e verb stem patterns where trailing 'e' is authentic (e.g. containerize,
# orchestrate, execute, configure, surface, triage) rather than a spaCy OOV
# rule-0 truncation artifact (benchmarke, onboarde, architecte, refactore).
_SILENT_E_VERB_PATTERN = re.compile(
    r"(?:iz|is|at|ut|et|ot|ac|ic|uc|ag|ig|ug|av|ev|iv|ov|uv|nc|rc|dg|bl|cl|dl|fl|gl|kl|pl|tl|zl)e$"
)

# Maintainable administrative CV boilerplate & placeholder stopwords (Branch B only).
CV_BOILERPLATE_STOPWORDS = frozenset(
    {
        "declaration",
        "hereby",
        "particular",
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
        "biodata",
        "vitae",
        "curriculum",
        "resume",
        "cv",
        "gender",
        "male",
        "female",
        "father",
        "mother",
        "dob",
        "birthdate",
        "citizen",
        "citizenship",
        "domicile",
        "caste",
        "referee",
        "signature",
        "faithfully",
        "sincerely",
        "truly",
        "affirm",
        "solemnly",
        "lorem",
        "ipsum",
        "dolor",
        "amet",
        "consectetur",
        "adipiscing",
        "elit",
        "placeholder",
        "confidential",
        "email",
    }
)

# Physical measurement & currency unit abbreviations exposed after digit-letter
# splitting (11kv -> 11 kv, 100kva -> 100 kva, 500kw -> 500 kw, 58kgs -> 58 kgs).
PHYSICAL_UNIT_STOPWORDS = frozenset(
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
        "amp",
        "volt",
        "watt",
        "kg",
        "kgs",
        "gm",
        "gms",
        "mg",
        "lb",
        "lbs",
        "oz",
        "cm",
        "mm",
        "km",
        "ft",
        "sq",
        "sqft",
        "sqm",
        "ltr",
        "psi",
        "rpm",
        "usd",
        "inr",
        "eur",
        "gbp",
        "vnd",
        "lpa",
        "ctc",
        "rs",
    }
)

_LEMMA_INDEX_CACHE: WeakKeyDictionary[Language, tuple[frozenset[str], frozenset[str]]] = (
    WeakKeyDictionary()
)


def _get_lemma_indexes(nlp: Language) -> tuple[frozenset[str], frozenset[str]]:
    """Extract and cache spaCy's in-memory verb/noun lemma lookup indexes once per nlp."""

    cached = _LEMMA_INDEX_CACHE.get(nlp)
    if cached is not None:
        return cached

    verb_index: frozenset[str] = frozenset()
    noun_index: frozenset[str] = frozenset()
    if "lemmatizer" in nlp.pipe_names:
        lemmatizer = nlp.get_pipe("lemmatizer")
        lookups = getattr(lemmatizer, "lookups", None)
        if lookups is not None and "lemma_index" in lookups:
            table = lookups.get_table("lemma_index")
            verb_index = frozenset(table.get("verb") or ())
            noun_index = frozenset(table.get("noun") or ())

    result = (verb_index, noun_index)
    _LEMMA_INDEX_CACHE[nlp] = result
    return result


def _repair_oov_lemma(
    token: Token,
    lemma: str,
    *,
    verb_index: frozenset[str],
    noun_index: frozenset[str],
) -> str:
    """Fix spaCy en_core_web_sm OOV rule-0 truncation and ALL-CAPS plural splits."""

    surface = token.text.strip().lower()

    if token.pos_ == "VERB":
        # spaCy verb_rules places ['ed', 'e'] and ['ing', 'e'] before ['ed', ''] / ['ing', ''],
        # so OOV verbs (benchmarked, onboarded, architected, refactored, onboarding) fall back
        # to bogus trailing 'e' (benchmarke, onboarde, architecte, refactore).
        if lemma not in verb_index and lemma.endswith("e") and len(lemma) >= 4:
            is_oov_ed = surface.endswith("ed") and lemma == surface[:-1]
            is_oov_ing = surface.endswith("ing") and lemma == f"{surface[:-3]}e"
            if (is_oov_ed or is_oov_ing) and not _SILENT_E_VERB_PATTERN.search(lemma):
                candidate = lemma[:-1]
                if len(candidate) >= 3:
                    return candidate
        return lemma

    if token.pos_ == "NOUN":
        # spaCy noun_rules places ['s', ''] first, so OOV -ies plurals fall back
        # to '-ie' (activitie, responsibilitie) instead of '-y'.
        if (
            surface.endswith("ies")
            and len(surface) >= 5
            and lemma == surface[:-1]
            and lemma not in noun_index
        ):
            return f"{surface[:-3]}y"

        # Collapse ALL-CAPS / mistagged NN plurals (SKILLS -> skill, SYSTEMS -> system,
        # EXPERIENCES -> experience) without touching genuine -ss/-us/-is nouns or
        # inherently plural mass nouns (news, physics, analytics, metrics -> handled cleanly).
        if (
            lemma.endswith("s")
            and not lemma.endswith(("ss", "us", "is", "ics"))
            and len(lemma) >= 4
            and lemma[:-1] in noun_index
            and (lemma not in noun_index or token.text.isupper())
        ):
            return lemma[:-1]

    return lemma


class UnsupportedLanguageError(ValueError):
    """Raised when content does not meet the English confidence floor."""

    def __init__(self, detection: LanguageDetection) -> None:
        self.language_code = detection.language_code
        self.confidence = detection.confidence
        super().__init__(
            "English preprocessing requires language=en with confidence "
            f">={LANGUAGE_CONFIDENCE_THRESHOLD:.2f}; received "
            f"{detection.language_code.value} at {detection.confidence:.8f}"
        )


@dataclass(frozen=True, slots=True)
class EnglishPreprocessingResult:
    """Immutable English text prepared for whitespace-tokenized Global TF-IDF."""

    processed_text: str
    tokens: tuple[str, ...]
    language: LanguageDetection


@dataclass(frozen=True, slots=True)
class LoadedSpacyPipeline:
    """Compiled offline spaCy pipeline and integrity manifest loaded into RAM."""

    nlp: Language
    model_dir: Path
    model_hash: str
    spacy_version: str
    catalog_version: str
    phrases_version: str


def load_compiled_spacy_pipeline(model_dir: Path) -> LoadedSpacyPipeline:
    """Load an offline-compiled spaCy model and manifest from disk once."""

    resolved_dir = Path(model_dir)
    if not resolved_dir.is_dir():
        raise ConfigurationError(
            f"Compiled spaCy model directory does not exist: {resolved_dir}"
        )
    manifest_path = resolved_dir / _MANIFEST_FILENAME
    if not manifest_path.is_file():
        raise ConfigurationError(
            f"Missing spaCy model manifest: {manifest_path}"
        )
    try:
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as error:
        raise ConfigurationError(
            f"Invalid spaCy model manifest at {manifest_path}"
        ) from error

    model_hash = manifest.get("nlpModelHash")
    if not isinstance(model_hash, str) or len(model_hash) < 16:
        raise ConfigurationError("spaCy model manifest missing valid nlpModelHash")

    try:
        nlp = spacy.load(resolved_dir)
    except Exception as error:
        raise ConfigurationError(
            f"Failed to load compiled spaCy model from {resolved_dir}"
        ) from error

    required_pipes = {"entity_ruler", "ner", "merge_entities"}
    missing_pipes = required_pipes - set(nlp.pipe_names)
    if missing_pipes:
        raise ConfigurationError(
            f"Compiled spaCy model missing required pipes: {sorted(missing_pipes)}"
        )

    return LoadedSpacyPipeline(
        nlp=nlp,
        model_dir=resolved_dir,
        model_hash=model_hash,
        spacy_version=str(manifest.get("spacyVersion", spacy.__version__)),
        catalog_version=str(manifest.get("catalogVersion", "")),
        phrases_version=str(manifest.get("phrasesVersion", "")),
    )


def tokenize_english(
    text: str,
    *,
    nlp: Language,
) -> tuple[str, ...]:
    """Execute Stage 1 (Regex) -> Stage 2 (EntityRuler merge) -> Stage 3 (NER/POS)."""

    if not isinstance(text, str):
        raise TypeError("English preprocessing text must be a string")

    denoised = denoise_english_text(text)
    if not denoised:
        return ()

    verb_index, noun_index = _get_lemma_indexes(nlp)
    stop_words = nlp.Defaults.stop_words

    doc = nlp(denoised)
    tokens: list[str] = []
    for token in doc:
        # Stage 2 Branch A guarantee: merged SKILL / CUSTOM_PHRASE tokens are
        # preserved verbatim via their canonical entity ID, immune to POS/NER/stopword drops.
        if token.ent_type_ in _PROTECTED_ENTITY_LABELS:
            canonical = (token.ent_id_ or token.text).strip().lower()
            canonical = "_".join(canonical.split())
            if canonical:
                tokens.append(canonical)
            continue

        # Stage 3 Branch B (Inverse-NER): drop ANY statistical NER entity
        # (PERSON, GPE, LOC, FAC, NORP, ORG, DATE, TIME, MONEY, CARDINAL, ...).
        if token.ent_type_:
            continue
        if (
            token.is_space
            or token.is_punct
            or token.is_stop
            or token.like_num
            or token.like_email
            or token.like_url
        ):
            continue
        if token.pos_ not in _KEPT_POS_TAGS:
            continue

        lemma = token.lemma_.strip().lower()
        if not lemma or lemma == "-pron-":
            lemma = token.text.strip().lower()
        lemma = _repair_oov_lemma(
            token,
            lemma,
            verb_index=verb_index,
            noun_index=noun_index,
        )
        if (
            len(lemma) < 2
            or lemma in stop_words
            or lemma in CV_BOILERPLATE_STOPWORDS
            or lemma in PHYSICAL_UNIT_STOPWORDS
        ):
            continue
        if not _VALID_OUTPUT_TOKEN_PATTERN.fullmatch(lemma):
            continue
        tokens.append(lemma)

    return tuple(tokens)


def preprocess_english(
    text: str,
    *,
    nlp: Language,
    detection: LanguageDetection | None = None,
) -> EnglishPreprocessingResult:
    """Validate English confidence and run the 3-stage English NLP pipeline."""

    if not isinstance(text, str):
        raise TypeError("English preprocessing text must be a string")

    if detection is None:
        detection = detect_language(text)
    if (
        detection.language_code is not LanguageCode.ENGLISH
        or detection.confidence < LANGUAGE_CONFIDENCE_THRESHOLD
    ):
        raise UnsupportedLanguageError(detection)

    tokens = tokenize_english(text, nlp=nlp)
    return EnglishPreprocessingResult(
        processed_text=" ".join(tokens),
        tokens=tokens,
        language=detection,
    )


def preprocess_english_job(
    text: str,
    *,
    nlp: Language,
    detection: LanguageDetection | None = None,
) -> EnglishPreprocessingResult:
    """Parse a Job and run the 3-stage pipeline on non-SKILLS lexical content."""

    job_document = parse_job_document(text)
    return preprocess_english(
        job_document.similarity_text,
        nlp=nlp,
        detection=detection,
    )


__all__ = [
    "CV_BOILERPLATE_STOPWORDS",
    "EnglishPreprocessingResult",
    "LoadedSpacyPipeline",
    "PHYSICAL_UNIT_STOPWORDS",
    "UnsupportedLanguageError",
    "load_compiled_spacy_pipeline",
    "preprocess_english",
    "preprocess_english_job",
    "tokenize_english",
]
