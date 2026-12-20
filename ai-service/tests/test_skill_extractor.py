"""Tests for deterministic catalog-backed CV skill extraction."""

from __future__ import annotations

from types import MappingProxyType

import pytest

from core.constants import SKILL_CATALOG_VERSION
from nlp.skill_canonicalizer import SkillCatalog, load_default_catalog
from nlp.skill_extractor import SkillExtractor


def _catalog(alias_to_canonical: dict[str, str]) -> SkillCatalog:
    canonical_to_aliases = {
        canonical: tuple(
            sorted(
                alias
                for alias, owner in alias_to_canonical.items()
                if owner == canonical
            )
        )
        for canonical in sorted(set(alias_to_canonical.values()))
    }
    return SkillCatalog(
        catalog_version=SKILL_CATALOG_VERSION,
        canonical_skills=frozenset(canonical_to_aliases),
        alias_to_canonical=MappingProxyType(
            dict(sorted(alias_to_canonical.items()))
        ),
        canonical_to_aliases=MappingProxyType(canonical_to_aliases),
    )


@pytest.fixture(scope="module")
def extractor() -> SkillExtractor:
    return SkillExtractor.from_catalog(load_default_catalog())


def test_extracts_punctuation_aware_technical_skills(
    extractor: SkillExtractor,
) -> None:
    text = "C, C#, C++, .NET, Node.js, CI/CD, Java and PostgreSQL"

    assert extractor.extract(text) == (
        ".net",
        "c",
        "c#",
        "c++",
        "ci/cd",
        "java",
        "nodejs",
        "postgresql",
    )


def test_longest_matches_prevent_nested_skills_for_one_span(
    extractor: SkillExtractor,
) -> None:
    text = "Spring Boot, React Native, and GitHub Actions"

    assert extractor.extract(text) == (
        "github actions",
        "react native",
        "spring boot",
    )


def test_separate_non_overlapping_nested_skill_is_retained(
    extractor: SkillExtractor,
) -> None:
    text = "Spring Boot services and core Spring"

    assert extractor.extract(text) == ("spring", "spring boot")


def test_aliases_are_deduplicated_and_sorted(
    extractor: SkillExtractor,
) -> None:
    text = "postgres postgresQL PostgreSQL springboot Spring-Boot"

    assert extractor.extract(text) == ("postgresql", "spring boot")


def test_conservative_short_aliases_require_conventional_casing(
    extractor: SkillExtractor,
) -> None:
    lower_prose = "we go to rest while using ai ml js ts tf c and r"
    technical = "Go REST AI ML JS TS TF C R"

    assert extractor.extract(lower_prose) == ()
    assert extractor.extract(technical) == (
        "artificial intelligence",
        "c",
        "go",
        "javascript",
        "machine learning",
        "r",
        "rest api",
        "tensorflow",
        "typescript",
    )


def test_matching_is_unicode_nfc_and_whitespace_normalized() -> None:
    custom = _catalog({"café data": "café data"})
    extractor = SkillExtractor.from_catalog(custom)

    assert extractor.extract("Cafe\u0301\tdata") == ("café data",)


def test_does_not_fuzzy_match_or_match_inside_words(
    extractor: SkillExtractor,
) -> None:
    text = "Javaish Postgresq and SpringBootcamp are not catalog aliases."

    assert extractor.extract(text) == ()


def test_extracts_english_compound_skills_without_false_positives(
    extractor: SkillExtractor,
) -> None:
    text = (
        "Artificial Intelligence, Machine Learning, Database, Cloud Computing, "
        "Microservices, Object Oriented Programming, Software Testing, "
        "and Project Management."
    )

    assert extractor.extract(text) == (
        "artificial intelligence",
        "cloud computing",
        "database",
        "machine learning",
        "microservices",
        "object oriented programming",
        "project management",
        "software testing",
    )


def test_generic_english_words_are_not_skills(
    extractor: SkillExtractor,
) -> None:
    assert extractor.extract(
        "system application data service management team"
    ) == ()


def test_output_is_sorted_before_the_200_skill_cap() -> None:
    aliases = {
        f"skill{index:03d}": f"skill{index:03d}"
        for index in range(205)
    }
    extractor = SkillExtractor.from_catalog(_catalog(aliases))
    text = " ".join(reversed(tuple(aliases)))

    result = extractor.extract(text)

    assert len(result) == 200
    assert result == tuple(f"skill{index:03d}" for index in range(200))


@pytest.mark.parametrize("limit", [0, -1, True, 1.5])
def test_limit_must_be_a_positive_integer(limit: object) -> None:
    extractor = SkillExtractor.from_catalog(load_default_catalog())

    with pytest.raises(ValueError, match="positive integer"):
        extractor.extract("Java", limit=limit)  # type: ignore[arg-type]


def test_strips_urls_and_emails_before_skill_matching(
    extractor: SkillExtractor,
) -> None:
    text = (
        "Portfolio: https://github.com/alice-dev www.docker-demo.io "
        "Contact: alice.spring@example.com — Built Python services."
    )
    assert extractor.extract(text) == ("python",)


def test_stopword_and_ambiguous_short_aliases_require_conventional_casing(
    extractor: SkillExtractor,
) -> None:
    prose = "I am a developer who can make his code less slow than it was and saw an ad."
    assert extractor.extract(prose) == ()

    explicit = "Experience with CAN, HIS, WAS, AD, BI, QA, and Make."
    assert set(extractor.extract(explicit)) == {"ad", "bi", "can", "his", "make", "qa", "was"}


def test_option_3b_catalog_cleanup_removes_noise_and_folds_plural_aliases(
    extractor: SkillExtractor,
) -> None:
    catalog = extractor.catalog
    for removed in ("email", "foundation", "https"):
        assert removed not in catalog.canonical_skills
        assert removed not in catalog.alias_to_canonical

    assert catalog.canonicalize_one("REST APIs") == "rest api"
    assert catalog.canonicalize_one("RESTful APIs") == "rest api"
    assert catalog.canonicalize_one("Microservice") == "microservices"
    assert catalog.canonicalize_one("GitHub Action") == "github actions"
    assert catalog.canonicalize_one("Databases") == "database"
    assert catalog.canonicalize_one("Containers") == "container"
    assert catalog.canonicalize_one("Siemen") == "siemens"
    assert catalog.canonicalize_one("Solidwork") == "solidworks"
    assert catalog.canonicalize_one("Strut") == "struts"
    # Distinct technologies stay separate
    assert catalog.canonicalize_one("Canva") == "canva"
    assert catalog.canonicalize_one("Canvas") == "canvas"
    assert catalog.canonicalize_one("SAS") == "sas"
    assert catalog.canonicalize_one("Sass") == "sass"


def test_promoted_tools_require_product_evidence_in_prose(extractor: SkillExtractor) -> None:
    assert extractor.catalog.canonicalize_one(" Claude ") == "claude"
    assert extractor.extract("I collaborated with Claude Shannon.") == ()
    assert extractor.extract("I worked with anthropic claude, Claude Code and gitleaks.") == (
        "claude",
        "gitleaks",
    )
