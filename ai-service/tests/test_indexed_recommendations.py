"""Unit and exactness parity tests for CSR Job Index, release bundles, and indexed recommendations."""

from __future__ import annotations

from decimal import Decimal
import hashlib
import json
from pathlib import Path
from uuid import uuid4

import pytest
from pydantic import ValidationError

from core.constants import PROCESSING_VERSION
from core.errors import ApiError
from nlp.english_pipeline import LoadedSpacyPipeline
from nlp.skill_canonicalizer import (
    compute_catalog_file_hash,
    compute_skills_hash,
    load_default_catalog,
)
from offline.build_job_index import (
    IndexableJobRow,
    build_job_index_from_rows,
    write_release_bundle_atomically,
)
from offline.tfidf_hydrator import build_artifact_payload, hydrate_tfidf_vectorizer
from schemas.common import LanguageCode
from schemas.recommendation import (
    CvSnapshotInput,
    IndexedRecommendationRequest,
    JobInput,
    RecommendationRequest,
)
from scoring.bundle_loader import (
    RuntimeBundleHolder,
    load_initial_bundle,
)
from services.recommendation_service import (
    get_job_index_manifest,
    recommend_students,
    recommend_students_indexed,
)


class _DummySpacy:
    """Placeholder nlp object (not invoked when fresh V26 snapshots are supplied)."""


def _make_fake_pipeline(model_hash: str = "a" * 64) -> LoadedSpacyPipeline:
    return LoadedSpacyPipeline(
        nlp=_DummySpacy(),  # type: ignore[arg-type]
        model_dir=Path("."),
        model_hash=model_hash,
        spacy_version="3.8.0",
        catalog_version="skills-v1",
        phrases_version="domain-phrases-en-v1",
    )


def _build_test_bundle(tmp_path: Path, rows: list[IndexableJobRow], *, model_hash: str = "a" * 64):
    catalog = load_default_catalog()
    catalog_hash = compute_catalog_file_hash()
    term_df = {
        "java": 10,
        "spring_boot": 8,
        "postgresql": 7,
        "docker": 9,
        "kubernetes": 5,
        "backend": 12,
        "microservice": 6,
        "rest_api": 8,
        "python": 11,
        "fastapi": 4,
        "react": 9,
        "typescript": 7,
        "cloud": 10,
        "pipeline": 6,
        "scalable": 5,
    }
    vectorizer = hydrate_tfidf_vectorizer(
        total_docs=50,
        term_df=term_df,
        min_df=1,
        max_df_fraction=0.95,
        max_features=5000,
    )
    tfidf_payload = build_artifact_payload(
        vectorizer=vectorizer,
        total_docs=50,
        nlp_model_hash=model_hash,
        bootstrap_doc_count=0,
        live_doc_count=50,
        min_df=1,
        max_df_fraction=0.95,
    )
    job_index_data = build_job_index_from_rows(
        rows,
        vectorizer=vectorizer,
        tfidf_model_version=str(tfidf_payload["modelVersion"]),
        nlp_model_hash=model_hash,
        catalog=catalog,
        skill_catalog_hash=catalog_hash,
    )
    models_dir = tmp_path / "models"
    write_release_bundle_atomically(
        models_dir=models_dir,
        tfidf_payload=tfidf_payload,
        job_index_data=job_index_data,
        keep_releases=2,
    )
    bundle = load_initial_bundle(
        bundle_current_path=models_dir / "current.json",
        tfidf_model_path=models_dir / "tfidf_model.pkl",
        bootstrap_fallback_path=None,
        expected_nlp_model_hash=model_hash,
        expected_skill_catalog_hash=catalog_hash,
    )
    return models_dir, bundle, catalog, catalog_hash


def test_compute_skills_hash_golden_vectors():
    # Empty skills -> SHA-256("")
    assert compute_skills_hash([]) == "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
    # Order-independent and deduplicated
    expected = hashlib.sha256("c++\ndocker\njava\nspring boot".encode("utf-8")).hexdigest()
    assert compute_skills_hash(["spring boot", "java", "docker", "c++", "java"]) == expected


def test_indexed_recommendation_bit_identical_to_bruteforce(tmp_path: Path):
    # Mix of:
    # 101: Strong PRIMARY with skills
    # 102: Exact tie on text/skills with 103 (tests deterministic job_id ASC tie-break)
    # 103: Exact tie with 102
    # 104: Zero-skill PRIMARY (overall == textScore, skillScore == 0)
    # 105: Custom out-of-catalog skill ("quantum_fabric_xyz")
    # 106: Non-English FALLBACK
    # 107: Low-confidence English FALLBACK
    # 201: Delta PRIMARY job (not in index)
    # 202: Delta FALLBACK job (not in index)
    indexed_rows = [
        IndexableJobRow(101, "java spring_boot postgresql docker microservice rest_api", "en", 0.99, PROCESSING_VERSION, "h101", ("Java", "Spring Boot", "PostgreSQL", "Docker", "Kubernetes")),
        IndexableJobRow(102, "java backend cloud pipeline", "en", 0.95, PROCESSING_VERSION, "h102", ("Java", "Docker")),
        IndexableJobRow(103, "java backend cloud pipeline", "en", 0.95, PROCESSING_VERSION, "h103", ("Java", "Docker")),
        IndexableJobRow(104, "scalable backend microservice rest_api docker", "en", 0.98, PROCESSING_VERSION, "h104", ()),
        IndexableJobRow(105, "python fastapi backend", "en", 0.96, PROCESSING_VERSION, "h105", ("Python", "quantum_fabric_xyz")),
        IndexableJobRow(106, None, "unknown", 0.12, PROCESSING_VERSION, "h106", ("Java", "Docker", "AWS", "Spring Boot")),
        IndexableJobRow(107, None, "mixed", 0.42, PROCESSING_VERSION, "h107", ("Java", "PostgreSQL")),
    ]
    _, bundle, catalog, _ = _build_test_bundle(tmp_path, indexed_rows)
    pipeline = _make_fake_pipeline()

    assert bundle.job_index is not None
    manifest = get_job_index_manifest(bundle)
    assert manifest.available is True
    assert manifest.jobCount == 7

    cv = CvSnapshotInput(
        id=77,
        processedText="java spring_boot postgresql docker backend microservice rest_api scalable",
        skills=["docker", "java", "postgresql", "spring boot", "quantum_fabric_xyz"],
        languageCode=LanguageCode.ENGLISH,
        languageConfidence=0.99,
        processingVersion=PROCESSING_VERSION,
    )

    delta_jobs = [
        JobInput(
            id=201,
            skills=["docker", "java", "spring boot"],
            processedText="java spring_boot docker backend scalable",
            languageCode=LanguageCode.ENGLISH,
            languageConfidence=0.97,
            processingVersion=PROCESSING_VERSION,
        ),
        JobInput(
            id=202,
            skills=["docker", "java"],
            processedText=None,
            languageCode=LanguageCode.UNKNOWN,
            languageConfidence=0.05,
            processingVersion=PROCESSING_VERSION,
        ),
    ]

    all_jobs_bruteforce = [
        JobInput(
            id=row.job_id,
            skills=list(row.raw_skills),
            processedText=row.processed_text,
            languageCode=LanguageCode(row.language_code),
            languageConfidence=row.language_confidence,
            processingVersion=row.processing_version,
        )
        for row in indexed_rows
    ] + delta_jobs

    req_id = uuid4()
    brute_resp = recommend_students(
        RecommendationRequest(
            requestId=req_id,
            cv=cv,
            jobs=all_jobs_bruteforce,
            threshold=Decimal("0.05"),
            limit=20,
        ),
        spacy_pipeline=pipeline,
        tfidf_artifact=bundle.tfidf_artifact,
        catalog=catalog,
    )

    indexed_resp = recommend_students_indexed(
        IndexedRecommendationRequest(
            requestId=req_id,
            expectedIndexVersion=bundle.job_index.index_version,
            cv=cv,
            indexedJobIds=[row.job_id for row in indexed_rows],
            deltaJobs=delta_jobs,
            threshold=Decimal("0.05"),
            limit=20,
        ),
        spacy_pipeline=pipeline,
        tfidf_artifact=bundle.tfidf_artifact,
        job_index=bundle.job_index,
        catalog=catalog,
    )

    assert indexed_resp.model_dump() == brute_resp.model_dump()
    assert len(indexed_resp.results) == 9
    # Verify PRIMARY precedes FALLBACK and tie 102 precedes 103
    tiers = [r.rankingTier.value for r in indexed_resp.results]
    assert tiers.index("FALLBACK") > len(tiers) - 1 - tiers[::-1].index("PRIMARY")
    ids = [r.jobId for r in indexed_resp.results]
    assert ids.index(102) < ids.index(103)


def test_version_mismatch_and_validation_errors(tmp_path: Path):
    rows = [
        IndexableJobRow(101, "java docker", "en", 0.99, PROCESSING_VERSION, "h101", ("Java",)),
    ]
    _, bundle, catalog, _ = _build_test_bundle(tmp_path, rows)
    pipeline = _make_fake_pipeline()
    cv = CvSnapshotInput(
        id=1,
        processedText="java docker",
        skills=["java"],
        languageCode=LanguageCode.ENGLISH,
        languageConfidence=0.99,
        processingVersion=PROCESSING_VERSION,
    )

    # Stale index version -> 409 INDEX_VERSION_MISMATCH
    with pytest.raises(ApiError) as exc_info:
        recommend_students_indexed(
            IndexedRecommendationRequest(
                requestId=uuid4(),
                expectedIndexVersion="job-index-stale",
                cv=cv,
                indexedJobIds=[101],
                deltaJobs=[],
                threshold=Decimal("0.1"),
                limit=10,
            ),
            spacy_pipeline=pipeline,
            tfidf_artifact=bundle.tfidf_artifact,
            job_index=bundle.job_index,
            catalog=catalog,
        )
    assert exc_info.value.status_code == 409
    assert exc_info.value.error_code == "INDEX_VERSION_MISMATCH"

    # Unknown job ID in indexedJobIds -> 422 VALIDATION_ERROR
    with pytest.raises(ApiError) as unknown_exc:
        recommend_students_indexed(
            IndexedRecommendationRequest(
                requestId=uuid4(),
                expectedIndexVersion=bundle.job_index.index_version,
                cv=cv,
                indexedJobIds=[9999],
                deltaJobs=[],
                threshold=Decimal("0.1"),
                limit=10,
            ),
            spacy_pipeline=pipeline,
            tfidf_artifact=bundle.tfidf_artifact,
            job_index=bundle.job_index,
            catalog=catalog,
        )
    assert unknown_exc.value.status_code == 422

    # Overlapping IDs between indexedJobIds and deltaJobs -> Pydantic ValidationError
    with pytest.raises(ValidationError):
        IndexedRecommendationRequest(
            requestId=uuid4(),
            expectedIndexVersion=bundle.job_index.index_version,
            cv=cv,
            indexedJobIds=[101],
            deltaJobs=[
                JobInput(
                    id=101,
                    skills=["java"],
                    processedText="java",
                    languageCode=LanguageCode.ENGLISH,
                    languageConfidence=0.99,
                    processingVersion=PROCESSING_VERSION,
                )
            ],
            threshold=Decimal("0.1"),
            limit=10,
        )


def test_runtime_bundle_holder_hot_reloads_and_survives_corrupt_pointer(tmp_path: Path):
    rows_v1 = [
        IndexableJobRow(101, "java docker", "en", 0.99, PROCESSING_VERSION, "h101", ("Java",)),
    ]
    models_dir, bundle_v1, _, catalog_hash = _build_test_bundle(tmp_path, rows_v1)
    holder = RuntimeBundleHolder(
        initial_bundle=bundle_v1,
        bundle_current_path=models_dir / "current.json",
        expected_nlp_model_hash="a" * 64,
        expected_skill_catalog_hash=catalog_hash,
        poll_interval_seconds=0.0,
    )
    assert holder.get_bundle().job_index.job_count == 1

    # Corrupt current.json -> holder logs error and RETAINS bundle_v1 without crashing!
    corrupt_tmp = models_dir / "current.json.bad"
    corrupt_tmp.write_text("{corrupt-json", encoding="utf-8")
    corrupt_tmp.replace(models_dir / "current.json")
    retained = holder.get_bundle(force_check=True)
    assert retained.bundle_id == bundle_v1.bundle_id
    assert retained.job_index.job_count == 1

    # Publish valid bundle_v2 with 2 jobs -> holder atomically swaps on (st_ino, st_mtime_ns)!
    rows_v2 = rows_v1 + [
        IndexableJobRow(102, "python fastapi", "en", 0.98, PROCESSING_VERSION, "h102", ("Python",)),
    ]
    _, bundle_v2, _, _ = _build_test_bundle(tmp_path, rows_v2)
    swapped = holder.get_bundle(force_check=True)
    assert swapped.job_index.job_count == 2
    assert swapped.job_index.index_version == bundle_v2.job_index.index_version
