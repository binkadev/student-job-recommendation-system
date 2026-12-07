"""Stage 1: Deterministic regex denoising for PDF/DOCX English text.

Runs strictly BEFORE spaCy EntityRuler merging and POS/NER filtering, while
preserving natural English casing, sentence punctuation, and stopwords:
1. Mojibake/control/PUA sanitization, Unicode NFC, bullet normalization
2. Text-level faux-bold repair and conservative broken-ligature repair
3. Structured PII & junk ID stripping (URLs, emails, hashtags, phones,
   glued 7+ digit runs/DOBs, PIN/ZIP codes, passport IDs, job req IDs, dividers)
4. Dynamic catalog-derived + brand shielding of technical tokens (C++, C#, .NET,
   Node.js, CI/CD, http/2, k8s, s3, html5, VMware, PowerShell, NumPy, ...)
5. Glued delimiter, period, stray hash/dash, and digit-letter boundary repair
6. Acronym-safe CamelCase prose repair (preserves APIs, SDKs, LLMs, URLs)
"""

from __future__ import annotations

from functools import lru_cache
import json
from pathlib import Path
import re
import unicodedata

from .text_sanitizer import (
    sanitize_mojibake_and_controls,
    strip_urls_and_emails,
)


_RESOURCES_DIR = Path(__file__).resolve().parents[1] / "resources"
_SKILL_CATALOG_PATH = _RESOURCES_DIR / "skill_catalog.v1.json"
_DOMAIN_PHRASES_PATH = _RESOURCES_DIR / "domain_phrases.en.json"

_BULLET_AND_DASH_PATTERN = re.compile(
    r"[\u00a0•▪◦●■◆▶►–—·❖➢➤✓✔★☆]+"
)

# Text-level safety fallback for PDF faux-bold doubled characters (>= 8 chars,
# every adjacent character pair identical: "eexxppeerriieennccee" -> "experience").
_FAUX_BOLD_WORD_PATTERN = re.compile(r"\b(?:([A-Za-z])\1){4,}\b")

# Conservative high-frequency broken PDF ligature stem repairs (ff/fi/fl/ffi/ffl).
_BROKEN_LIGATURE_RULES: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"\b([Oo])\s+fice(s)?\b"), r"\1ffice\2"),
    (re.compile(r"\b([Ss]ta)\s+f(ing|s)?\b"), r"\1ff\2"),
    (re.compile(r"\b([Ii]nsta)\s+l(ed|ing|ation|ations|s)?\b"), r"\1ll\2"),
    (re.compile(r"\b([Pp]ro)\s+file(s|d|ing)?\b"), r"\1file\2"),
    (re.compile(r"\b([Cc]on)\s+fig(ure|ured|uring|uration|urations|s)?\b"), r"\1fig\2"),
    (re.compile(r"\b([Ww]ork)\s+flow(s)?\b"), r"\1flow\2"),
    (re.compile(r"\b([Cc]erti)\s+fi(ed|cate|cates|cation|cations)\b"), r"\1fi\2"),
    (re.compile(r"\b([Ss]peci)\s+fi(c|cs|ed|cation|cations)\b"), r"\1fi\2"),
    (re.compile(r"\b([Dd]e)\s+fine(d|s)?\b"), r"\1fine\2"),
    (re.compile(r"\b([Dd]i)\s+feren(t|ce|ces|tiate|tiated)\b"), r"\1fferen\2"),
    (re.compile(r"\b([Ee])f?\s+ficien(t|tly|cy)\b"), r"\1fficien\2"),
    (re.compile(r"\b([Oo]f)\s+line\b"), r"\1fline"),
    (re.compile(r"\b([Pp]lat)\s+form(s)?\b"), r"\1form\2"),
)

# Recruiting / social hashtag chains (#li-eb1#li-remote, #cjcyber#lonewolf),
# guarding standalone C# / F# so C#Developer is not misclassified as a hashtag.
_HASHTAG_CHAIN_PATTERN = re.compile(
    r"(?<!\b[CcFf])#[A-Za-z0-9][A-Za-z0-9_-]*(?:#[A-Za-z0-9][A-Za-z0-9_-]*)*"
)
# Formatted phone numbers across separators (>= 7 digits verified in callback).
_FORMATTED_PHONE_PATTERN = re.compile(
    r"(?<!\d)(?:\+?\d[\d\s().-]{6,}\d)(?!\d)"
)
# Contiguous 7+ digit runs even when glued to letters (9099039845address, 02111987male).
_LONG_DIGIT_RUN_PATTERN = re.compile(r"\d{7,}")
# PIN / ZIP / Postal codes (pin-110008, ZIP: 94105).
_PIN_CODE_PATTERN = re.compile(
    r"\b(?:pin|zip|postal)(?:\s*code)?[\s:-]*\d{5,6}\b",
    flags=re.IGNORECASE,
)
# Passport IDs (e.g. K0030014, P0341970, Z2379421). Verified 0 overlap with catalog.
_PASSPORT_ID_PATTERN = re.compile(
    r"(?<![A-Za-z0-9])[A-Za-z]{1,2}\d{7,8}(?![A-Za-z0-9])"
)
# Internal Job Requisition IDs (CREQ140771, CSCO11376898, ADV0004ZJ, JR-10425).
_REQ_ID_PATTERN = re.compile(
    r"(?<![A-Za-z0-9])(?:creq|req|csco|adv|jr|job|r|id)[-_]?\d{4,}[a-z0-9]*(?![A-Za-z0-9])",
    flags=re.IGNORECASE,
)
# Decorative divider lines (academic--------------------------------------------------).
_DIVIDER_PATTERN = re.compile(r"[-_=*~]{3,}")

# Supplemental non-catalog technical/product tokens with internal CamelCase or symbols.
_EXTRA_PROTECTED_TOKENS: tuple[str, ...] = (
    # Core special-symbol tech tokens (also supplemented dynamically from catalog)
    "asp.net",
    "scikit-learn",
    "spring-boot",
    "express.js",
    "react.js",
    "node.js",
    "next.js",
    "nuxt.js",
    "vue.js",
    "ci/cd",
    "c++",
    "c#",
    "f#",
    ".net",
    # Non-catalog CamelCase brand & technical spellings
    "JavaScript",
    "TypeScript",
    "PostgreSQL",
    "MySQL",
    "SQLite",
    "NoSQL",
    "GraphQL",
    "FastAPI",
    "PyTorch",
    "TensorFlow",
    "MongoDB",
    "DynamoDB",
    "DevOps",
    "GitHub",
    "GitLab",
    "NextJS",
    "NodeJS",
    "ReactJS",
    "VueJS",
    "NuxtJS",
    "ExpressJS",
    "SpringBoot",
    "WebSocket",
    "RabbitMQ",
    "iOS",
    "jQuery",
    "gRPC",
    "SciKit",
    "iPhone",
    "iPhones",
    "iPad",
    "iPads",
    "macOS",
    "YouTube",
    "LinkedIn",
    "PayPal",
    "eBay",
    "DocuSign",
    "AIOps",
    "FinOps",
    "NetOps",
    "SecOps",
    "FastText",
    "LightGBM",
    "CatBoost",
    "QuickBooks",
    "MailChimp",
    "CloudFront",
    "CloudTrail",
    "AppEngine",
    "DataFlow",
    "PubSub",
    "OpenLDAP",
    "phpMyAdmin",
    "WebDriver",
    "StoryBook",
    "JetpackCompose",
    "OneDrive",
    "OneNote",
    "PowerPoint",
    "MSOffice",
    "MSWord",
    "MSExcel",
    "LaTeX",
    "BibTeX",
    "PostCSS",
    "GraphViz",
    "eBPF",
    "gVisor",
    "vSphere",
    "vCenter",
    "ESXi",
    "NumPy",
    "PySpark",
    "VMware",
    "PowerShell",
    "SharePoint",
    "SalesForce",
    "WordPress",
    "WooCommerce",
    "BigQuery",
    "DataBricks",
    "SnowFlake",
    "OpenAI",
    "LangChain",
    "LangGraph",
    "HuggingFace",
    "LlamaIndex",
    "SonarQube",
    "TailwindCSS",
    "ServiceNow",
    "MariaDB",
    "InfluxDB",
    "CouchDB",
    "ClickHouse",
    "CockroachDB",
    "TimescaleDB",
    "DuckDB",
    "CosmosDB",
    "Neo4j",
    "ActiveMQ",
    "ZeroMQ",
    "WebPack",
)

_SPECIAL_OR_DIGIT_RE = re.compile(r"[^a-zA-Z ]")


def _load_dynamic_shield_tokens() -> set[str]:
    """Derive protected special-char, digit, and brand tokens from checked-in catalogs."""

    tokens: set[str] = {tok.casefold() for tok in _EXTRA_PROTECTED_TOKENS}

    if _SKILL_CATALOG_PATH.is_file():
        doc = json.loads(_SKILL_CATALOG_PATH.read_text(encoding="utf-8"))
        for entry in doc.get("skills", ()):
            for alias in entry.get("aliases", ()):
                if not isinstance(alias, str) or not alias:
                    continue
                # Protect every alias containing punctuation/digits (k8s, s3, html5,
                # node.js, http/2, draw.io, t-sql, .net 6+, oauth 2.0, etc.) AND
                # every single-word >=4-char skill alias so CamelCase brand spellings
                # (VMware, PowerShell, NumPy, OpenAI, LangChain, ...) stay intact.
                if _SPECIAL_OR_DIGIT_RE.search(alias) or (
                    " " not in alias and len(alias) >= 4
                ):
                    tokens.add(alias.casefold())

    if _DOMAIN_PHRASES_PATH.is_file():
        doc = json.loads(_DOMAIN_PHRASES_PATH.read_text(encoding="utf-8"))
        for entry in doc.get("phrases", ()):
            for alias in entry.get("aliases", ()):
                if isinstance(alias, str) and _SPECIAL_OR_DIGIT_RE.search(alias):
                    tokens.add(alias.casefold())

    return tokens


def _boundary_wrapped(token: str) -> str:
    """Wrap a literal token in boundary assertions safe for leading '.' or trailing '+/#'."""

    left = r"(?<![A-Za-z0-9_.])" if token[0] == "." else r"(?<![A-Za-z0-9_])"
    right = (
        r"(?![A-Za-z0-9_+#])"
        if token[-1] in "+#"
        else r"(?![A-Za-z0-9_])"
    )
    return f"{left}{re.escape(token)}{right}"


@lru_cache(maxsize=1)
def _compiled_shield_pattern() -> re.Pattern[str]:
    ordered = sorted(
        _load_dynamic_shield_tokens(),
        key=lambda item: (-len(item), item),
    )
    alternatives = "|".join(_boundary_wrapped(tok) for tok in ordered)
    return re.compile(f"(?:{alternatives})", flags=re.IGNORECASE)


_GLUED_DELIMITER_PATTERN = re.compile(r"([,;|/:\(\)\[\]{}<>])")
# Glued periods before letters ("1.ability", "aws.experience", ".experience")
# or before dash/hash ("skills.-"), leaving decimals ("3.5") and normal ends intact.
_GLUED_DOT_BEFORE_LETTER_PATTERN = re.compile(
    r"(?:(?<=[A-Za-z0-9])|(?<=\s)|(?<=^))\.(?=[A-Za-z])"
)
_GLUED_DOT_BEFORE_SYMBOL_PATTERN = re.compile(r"(?<=[A-Za-z0-9])\.(?=[-#])")
# Edge/dangling hyphens ("skills.-", "-experience", "java-"), keeping internal hyphens.
_DANGLING_HYPHEN_PATTERN = re.compile(
    r"(?:(?<=^)|(?<=[\s.,;:]))-+(?=\S)|(?<=\S)-+(?=$|[\s.,;:])"
)
_STRAY_HASH_PATTERN = re.compile(r"#")
# Digit-letter boundaries on unshielded text ("10springboot", "board200872.16", "11kv").
_DIGIT_TO_LETTER_PATTERN = re.compile(r"(?<=\d)(?=[A-Za-z])")
_LETTER_TO_DIGIT_PATTERN = re.compile(r"(?<=[A-Za-z])(?=\d)")

_CAMEL_LOWER_TO_UPPER = re.compile(r"(?<=[a-z])(?=[A-Z])")
# Require >=2 lowercase chars after the second capital so plural acronyms
# (APIs, SDKs, URLs, LLMs, KPIs, VMs, GPUs, SLAs) are NEVER split into "AP Is".
_CAMEL_ACRONYM_TO_WORD = re.compile(r"(?<=[A-Z])(?=[A-Z][a-z]{2,})")

_HORIZONTAL_SPACE_PATTERN = re.compile(r"[ \t]+")
_MULTI_NEWLINE_PATTERN = re.compile(r"\n{2,}")


def _strip_phone_if_long_digits(match: re.Match[str]) -> str:
    digits = sum(character.isdigit() for character in match.group(0))
    return " " if digits >= 7 else match.group(0)


def _collapse_faux_bold(match: re.Match[str]) -> str:
    return match.group(0)[::2]


def _alpha_index(index: int) -> str:
    """Encode an integer into a fixed 4-letter lowercase a-z key (digit-free)."""

    chars: list[str] = []
    value = index
    for _ in range(4):
        chars.append(chr(ord("a") + (value % 26)))
        value //= 26
    return "".join(reversed(chars))


def denoise_english_text(text: str) -> str:
    """Clean PDF/DOCX extraction artifacts and structured PII deterministically."""

    if not isinstance(text, str):
        raise TypeError("Denoising input must be a string")

    sanitized = sanitize_mojibake_and_controls(text)
    normalized = unicodedata.normalize(
        "NFC",
        sanitized.replace("\r\n", "\n").replace("\r", "\n"),
    )
    cleaned = _BULLET_AND_DASH_PATTERN.sub(" ", normalized)

    # Repair PDF faux-bold text doubling and conservative broken ligatures.
    cleaned = _FAUX_BOLD_WORD_PATTERN.sub(_collapse_faux_bold, cleaned)
    for ligature_pattern, replacement in _BROKEN_LIGATURE_RULES:
        cleaned = ligature_pattern.sub(replacement, cleaned)

    # Strip structured PII, recruiting hashtags, PINs, passports, req IDs, dividers.
    cleaned = strip_urls_and_emails(cleaned)
    cleaned = _HASHTAG_CHAIN_PATTERN.sub(" ", cleaned)
    cleaned = _FORMATTED_PHONE_PATTERN.sub(_strip_phone_if_long_digits, cleaned)
    cleaned = _LONG_DIGIT_RUN_PATTERN.sub(" ", cleaned)
    cleaned = _PIN_CODE_PATTERN.sub(" ", cleaned)
    cleaned = _PASSPORT_ID_PATTERN.sub(" ", cleaned)
    cleaned = _REQ_ID_PATTERN.sub(" ", cleaned)
    cleaned = _DIVIDER_PATTERN.sub(" ", cleaned)

    # Shield protected technical/catalog/brand tokens before delimiter & CamelCase repair.
    # Keys are pure lowercase alphabetic so digit-letter and CamelCase splitters
    # can never mutate a placeholder before restoration.
    placeholders: dict[str, str] = {}
    prefix = "sjrtechshield"
    while prefix in cleaned.casefold():
        prefix += "x"

    def shield(match: re.Match[str]) -> str:
        key = f"{prefix}{_alpha_index(len(placeholders))}"
        placeholders[key] = match.group(0)
        return f" {key} "

    cleaned = _compiled_shield_pattern().sub(shield, cleaned)

    # Repair glued delimiters, periods, stray hashes/hyphens, and digit-letter boundaries.
    cleaned = _GLUED_DELIMITER_PATTERN.sub(r" \1 ", cleaned)
    cleaned = _GLUED_DOT_BEFORE_LETTER_PATTERN.sub(" . ", cleaned)
    cleaned = _GLUED_DOT_BEFORE_SYMBOL_PATTERN.sub(" . ", cleaned)
    cleaned = _DANGLING_HYPHEN_PATTERN.sub(" ", cleaned)
    cleaned = _STRAY_HASH_PATTERN.sub(" ", cleaned)
    cleaned = _DIGIT_TO_LETTER_PATTERN.sub(" ", cleaned)
    cleaned = _LETTER_TO_DIGIT_PATTERN.sub(" ", cleaned)

    # Repair glued CamelCase prose while preserving plural acronyms (APIs, SDKs, LLMs).
    cleaned = _CAMEL_LOWER_TO_UPPER.sub(" ", cleaned)
    cleaned = _CAMEL_ACRONYM_TO_WORD.sub(" ", cleaned)

    # Restore shielded tokens with clean boundary whitespace.
    for key, original in placeholders.items():
        cleaned = cleaned.replace(key, f" {original} ")

    lines = [
        _HORIZONTAL_SPACE_PATTERN.sub(" ", line).strip()
        for line in cleaned.split("\n")
    ]
    joined = "\n".join(line for line in lines if line)
    return _MULTI_NEWLINE_PATTERN.sub("\n", joined).strip()


__all__ = ["denoise_english_text"]
