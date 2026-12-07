"""Unit tests for Phase-0 vocabulary audit and golden A/B evaluation harness."""

from __future__ import annotations

from pathlib import Path

from evaluation.ab_pipeline_harness import evaluate_golden_cases
from evaluation.audit_vocabulary import (
    audit_term_frequencies,
    classify_term,
    load_protected_sets,
)


def test_classify_term_flags_all_verified_noise_buckets() -> None:
    protected_skills, protected_phrases = load_protected_sets()

    assert classify_term("java", protected_skills=protected_skills, protected_phrases=protected_phrases) == ("protected_skill",)
    assert classify_term("software_engineer", protected_skills=protected_skills, protected_phrases=protected_phrases) == ("protected_phrase",)
    assert "non_ascii_mojibake" in classify_term("trackingÂ", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "pii_passport_phone_pin_reqid" in classify_term("p0341970", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "pii_passport_phone_pin_reqid" in classify_term("creq140771", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "physical_unit" in classify_term("11kv", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "truncated_lemma_suspect" in classify_term("benchmarke", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "truncated_lemma_suspect" in classify_term("activitie", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "stopword_leak" in classify_term("have", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "cv_boilerplate" in classify_term("unmarried", protected_skills=protected_skills, protected_phrases=protected_phrases)
    assert "overlong_glued" in classify_term(
        "iherebydeclarethatalltheparticulars",
        protected_skills=protected_skills,
        protected_phrases=protected_phrases,
    )
    assert classify_term("scalable", protected_skills=protected_skills, protected_phrases=protected_phrases) == ("clean_unprotected",)


def test_audit_term_frequencies_projects_min_df_cutoffs_preserving_protected_terms() -> None:
    protected_skills, protected_phrases = load_protected_sets()
    report = audit_term_frequencies(
        term_df={
            "java": 1,
            "software_engineer": 1,
            "scalable": 12,
            "p0341970": 2,
            "benchmarke": 3,
        },
        total_docs=1000,
        protected_skills=protected_skills,
        protected_phrases=protected_phrases,
        min_df_candidates=(2, 5, 10),
    )

    assert report["noisyTermCount"] == 2
    assert report["projectedVocabByMinDf"]["10"] == {
        "total": 3,
        "protected": 2,
        "cleanUnprotected": 1,
        "noisyUnprotected": 0,
    }


def test_golden_stress_harness_passes_100_percent(ai_service_root: Path) -> None:
    report = evaluate_golden_cases(
        spacy_model_dir=ai_service_root / "built_models" / "spacy_custom_model"
    )
    assert report["passedChecks"] == report["totalChecks"], report
    assert "parser" not in report["pipes"]
