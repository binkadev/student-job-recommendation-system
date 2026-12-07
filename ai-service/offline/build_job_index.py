"""Offline CSR sparse Job Index builder and atomic release-bundle publisher."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import pickle
import shutil
from typing import Any, Mapping, Sequence

import numpy as np
from scipy.sparse import csr_matrix
from sklearn.feature_extraction.text import TfidfVectorizer

from core.constants import LANGUAGE_CONFIDENCE_THRESHOLD, PROCESSING_VERSION
from nlp.job_document import compute_job_content_hash
from nlp.skill_canonicalizer import (
    SkillCatalog,
    compute_catalog_file_hash,
    compute_skills_hash,
    load_default_catalog,
)
from offline.tfidf_hydrator import write_artifact_atomically
from scoring.bundle_loader import SUPPORTED_BUNDLE_POINTER_FORMAT_VERSION
from scoring.job_index import SUPPORTED_JOB_INDEX_FORMAT_VERSION


MAX_INDEXED_JOB_SKILLS = 100
DEFAULT_KEEP_RELEASES = 2


@dataclass(frozen=True, slots=True)
class IndexableJobRow:
    """One verified active job row eligible for inclusion in the CSR sparse job index."""

    job_id: int
    processed_text: str | None
    language_code: str
    language_confidence: float
    processing_version: str
    content_hash: str
    raw_skills: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class BuiltJobIndexData:
    """In-memory serialized-ready CSR matrices and metadata for one job index."""

    index_version: str
    metadata: dict[str, Any]
    arrays: dict[str, np.ndarray]


def build_job_index_from_rows(
    rows: Sequence[IndexableJobRow],
    *,
    vectorizer: TfidfVectorizer,
    tfidf_model_version: str,
    nlp_model_hash: str,
    catalog: SkillCatalog | None = None,
    skill_catalog_hash: str | None = None,
    built_at: datetime | None = None,
) -> BuiltJobIndexData:
    """Build float64 CSR X_tfidf and binary CSR S_skills over eligible active jobs."""

    active_catalog = load_default_catalog() if catalog is None else catalog
    resolved_catalog_hash = (
        compute_catalog_file_hash() if skill_catalog_hash is None else skill_catalog_hash
    )
    vocab_size = len(vectorizer.vocabulary_)
    timestamp = built_at or datetime.now(timezone.utc)

    # Filter to valid current-version snapshots sorted deterministically by job_id ASC.
    eligible: list[tuple[IndexableJobRow, tuple[str, ...], bool]] = []
    extra_skills: set[str] = set()
    catalog_canonical_set = active_catalog.canonical_skills

    for row in sorted(rows, key=lambda item: item.job_id):
        if row.job_id <= 0 or row.processing_version != PROCESSING_VERSION:
            continue
        if not row.content_hash or not row.language_code:
            continue
        canonical_skills = active_catalog.canonicalize_many_sorted(row.raw_skills)
        if len(canonical_skills) > MAX_INDEXED_JOB_SKILLS:
            continue
        is_english = (
            row.language_code == "en"
            and float(row.language_confidence) >= LANGUAGE_CONFIDENCE_THRESHOLD
            and bool(row.processed_text and row.processed_text.strip())
        )
        for skill in canonical_skills:
            if skill not in catalog_canonical_set:
                extra_skills.add(skill)
        eligible.append((row, canonical_skills, is_english))

    skill_vocab = tuple(sorted(catalog_canonical_set | extra_skills))
    skill_to_col = {skill: idx for idx, skill in enumerate(skill_vocab)}

    n_jobs = len(eligible)
    job_ids = np.zeros(n_jobs, dtype=np.int64)
    job_skill_counts = np.zeros(n_jobs, dtype=np.int32)
    is_english_mask = np.zeros(n_jobs, dtype=np.bool_)

    english_texts: list[str] = []
    english_row_positions: list[int] = []

    skill_indptr = [0]
    skill_indices: list[int] = []
    entries: dict[str, list[str]] = {}
    hasher = hashlib.sha256()
    hasher.update(f"tfidf={tfidf_model_version}\n".encode("utf-8"))
    hasher.update(f"nlp={nlp_model_hash}\n".encode("utf-8"))
    hasher.update(f"catalog={resolved_catalog_hash}\n".encode("utf-8"))

    for row_idx, (row, canonical_skills, is_english) in enumerate(eligible):
        job_ids[row_idx] = row.job_id
        job_skill_counts[row_idx] = len(canonical_skills)
        is_english_mask[row_idx] = is_english

        if is_english and row.processed_text is not None:
            english_texts.append(row.processed_text.strip())
            english_row_positions.append(row_idx)

        cols = sorted(skill_to_col[skill] for skill in canonical_skills)
        skill_indices.extend(cols)
        skill_indptr.append(len(skill_indices))

        s_hash = compute_skills_hash(canonical_skills)
        entries[str(row.job_id)] = [row.content_hash, s_hash]
        hasher.update(f"{row.job_id}:{row.content_hash}:{s_hash}\n".encode("utf-8"))

    if english_texts:
        en_matrix = vectorizer.transform(english_texts).tocsr().astype(np.float64)
        # Scatter English rows into full (n_jobs, vocab_size) CSR matrix preserving row_idx.
        x_indptr = np.zeros(n_jobs + 1, dtype=np.int32)
        en_row_lengths = np.diff(en_matrix.indptr)
        for pos_idx, target_row in enumerate(english_row_positions):
            x_indptr[target_row + 1] = en_row_lengths[pos_idx]
        np.cumsum(x_indptr, out=x_indptr)
        x_tfidf = csr_matrix(
            (
                np.asarray(en_matrix.data, dtype=np.float64),
                np.asarray(en_matrix.indices, dtype=np.int32),
                x_indptr,
            ),
            shape=(n_jobs, vocab_size),
        )
    else:
        x_tfidf = csr_matrix((n_jobs, vocab_size), dtype=np.float64)

    s_skills = csr_matrix(
        (
            np.ones(len(skill_indices), dtype=np.float64),
            np.asarray(skill_indices, dtype=np.int32),
            np.asarray(skill_indptr, dtype=np.int32),
        ),
        shape=(n_jobs, len(skill_vocab)),
    )

    content_digest = hasher.hexdigest()
    compact_ts = timestamp.strftime("%Y%m%dT%H%M%S%z")
    index_version = f"job-index-{compact_ts}-{content_digest[:8]}"

    metadata: dict[str, Any] = {
        "formatVersion": SUPPORTED_JOB_INDEX_FORMAT_VERSION,
        "indexVersion": index_version,
        "tfidfModelVersion": tfidf_model_version,
        "processingVersion": PROCESSING_VERSION,
        "nlpModelHash": nlp_model_hash,
        "skillCatalogHash": resolved_catalog_hash,
        "builtAt": timestamp.isoformat(),
        "jobCount": n_jobs,
        "vocabSize": vocab_size,
        "skillVocab": list(skill_vocab),
        "entries": entries,
    }
    arrays = {
        "job_ids": job_ids,
        "job_skill_counts": job_skill_counts,
        "is_english_mask": is_english_mask,
        "x_tfidf_data": np.asarray(x_tfidf.data, dtype=np.float64),
        "x_tfidf_indices": np.asarray(x_tfidf.indices, dtype=np.int32),
        "x_tfidf_indptr": np.asarray(x_tfidf.indptr, dtype=np.int32),
        "x_tfidf_shape": np.asarray(x_tfidf.shape, dtype=np.int64),
        "s_skills_data": np.asarray(s_skills.data, dtype=np.float64),
        "s_skills_indices": np.asarray(s_skills.indices, dtype=np.int32),
        "s_skills_indptr": np.asarray(s_skills.indptr, dtype=np.int32),
        "s_skills_shape": np.asarray(s_skills.shape, dtype=np.int64),
    }
    return BuiltJobIndexData(
        index_version=index_version,
        metadata=metadata,
        arrays=arrays,
    )


def fetch_indexable_jobs_from_postgres(database_url: str) -> list[IndexableJobRow]:
    """Read all ACTIVE verified jobs with fresh V26 snapshots and their skills from PostgreSQL."""

    import psycopg

    rows_by_id: dict[int, IndexableJobRow] = {}
    skills_by_job: dict[int, list[str]] = {}

    with psycopg.connect(database_url) as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT j.id, j.title, j.description, j.requirements,
                       j.processed_text, j.language_code, j.language_confidence,
                       j.processing_version, j.content_hash
                FROM jobs j
                JOIN companies c ON c.id = j.company_id
                WHERE j.status = 'ACTIVE'
                  AND c.status = 'VERIFIED'
                  AND j.processing_version = %s
                  AND j.content_hash IS NOT NULL
                  AND j.language_code IS NOT NULL
                  AND j.language_confidence IS NOT NULL
                ORDER BY j.id ASC
                """,
                (PROCESSING_VERSION,),
            )
            raw_jobs = cur.fetchall()

            job_ids = [int(r[0]) for r in raw_jobs]
            if job_ids:
                cur.execute(
                    """
                    SELECT js.job_id,
                           COALESCE(NULLIF(BTRIM(s.normalized_name), ''), s.name)
                    FROM job_skills js
                    JOIN skills s ON s.id = js.skill_id
                    WHERE js.job_id = ANY(%s)
                    ORDER BY js.job_id ASC, js.id ASC
                    """,
                    (job_ids,),
                )
                for j_id, skill_name in cur.fetchall():
                    if skill_name:
                        skills_by_job.setdefault(int(j_id), []).append(str(skill_name))

    result: list[IndexableJobRow] = []
    for (
        j_id,
        title,
        description,
        requirements,
        processed_text,
        language_code,
        language_confidence,
        processing_version,
        persisted_hash,
    ) in raw_jobs:
        expected_hash = compute_job_content_hash(
            str(title or ""),
            str(description or ""),
            None if requirements is None else str(requirements),
        )
        if expected_hash != str(persisted_hash):
            continue
        job_id_int = int(j_id)
        result.append(
            IndexableJobRow(
                job_id=job_id_int,
                processed_text=None if processed_text is None else str(processed_text),
                language_code=str(language_code),
                language_confidence=float(language_confidence),
                processing_version=str(processing_version),
                content_hash=expected_hash,
                raw_skills=tuple(skills_by_job.get(job_id_int, ())),
            )
        )
    return result


def _atomic_write_json(target: Path, payload: Mapping[str, Any]) -> None:
    tmp = target.with_name(target.name + ".tmp")
    encoded = json.dumps(payload, indent=2, sort_keys=True)
    with tmp.open("w", encoding="utf-8") as stream:
        stream.write(encoded)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(tmp, target)


def write_release_bundle_atomically(
    *,
    models_dir: Path,
    tfidf_payload: Mapping[str, Any],
    job_index_data: BuiltJobIndexData,
    keep_releases: int = DEFAULT_KEEP_RELEASES,
) -> Path:
    """Write an immutable co-versioned release bundle and swap current.json atomically."""

    models_dir.mkdir(parents=True, exist_ok=True)
    releases_dir = models_dir / "releases"
    releases_dir.mkdir(parents=True, exist_ok=True)

    tfidf_ver = str(tfidf_payload["modelVersion"])
    index_ver = job_index_data.index_version
    bundle_suffix = hashlib.sha256(f"{tfidf_ver}:{index_ver}".encode("utf-8")).hexdigest()[:8]
    compact_ts = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    bundle_id = f"bundle-{compact_ts}-{bundle_suffix}"
    staging_dir = releases_dir / f".{bundle_id}.tmp"
    final_dir = releases_dir / bundle_id

    if staging_dir.exists():
        shutil.rmtree(staging_dir)
    staging_dir.mkdir(parents=True, exist_ok=True)

    try:
        # 1. Write tfidf_model.pkl + tfidf_model.meta.json inside bundle
        write_artifact_atomically(
            payload=tfidf_payload,
            output_path=staging_dir / "tfidf_model.pkl",
            keep_previous_backup=False,
        )

        # 2. Write job_index.npz (uncompressed for fast load) + job_index.meta.json
        npz_path = staging_dir / "job_index.npz"
        with npz_path.open("wb") as stream:
            np.savez(stream, **job_index_data.arrays)
            stream.flush()
            os.fsync(stream.fileno())
        _atomic_write_json(staging_dir / "job_index.meta.json", job_index_data.metadata)

        # 3. Promote staging dir -> immutable final release dir
        if final_dir.exists():
            shutil.rmtree(final_dir)
        os.replace(staging_dir, final_dir)

        # 4. Also keep top-level flat tfidf_model.pkl fresh for backward-compat tooling
        write_artifact_atomically(
            payload=tfidf_payload,
            output_path=models_dir / "tfidf_model.pkl",
            keep_previous_backup=True,
        )

        # 5. Atomically swap current.json pointer
        pointer_payload = {
            "formatVersion": SUPPORTED_BUNDLE_POINTER_FORMAT_VERSION,
            "bundleId": bundle_id,
            "relativePath": f"releases/{bundle_id}",
            "tfidfModelVersion": tfidf_ver,
            "indexVersion": index_ver,
            "processingVersion": PROCESSING_VERSION,
            "nlpModelHash": str(tfidf_payload["nlpModelHash"]),
            "skillCatalogHash": str(job_index_data.metadata["skillCatalogHash"]),
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
        pointer_path = models_dir / "current.json"
        if pointer_path.is_file():
            shutil.copy2(pointer_path, models_dir / "current.json.prev")
        _atomic_write_json(pointer_path, pointer_payload)
    except Exception:
        if staging_dir.exists():
            shutil.rmtree(staging_dir, ignore_errors=True)
        raise

    # 6. Prune older releases beyond active + keep_releases
    _prune_old_releases(releases_dir, active_bundle_id=bundle_id, keep_releases=keep_releases)
    return final_dir


def _prune_old_releases(
    releases_dir: Path,
    *,
    active_bundle_id: str,
    keep_releases: int,
) -> None:
    candidates = sorted(
        (
            entry
            for entry in releases_dir.iterdir()
            if entry.is_dir()
            and entry.name.startswith("bundle-")
            and entry.name != active_bundle_id
        ),
        key=lambda item: item.stat().st_mtime_ns,
        reverse=True,
    )
    for stale in candidates[max(0, keep_releases) :]:
        shutil.rmtree(stale, ignore_errors=True)


__all__ = [
    "BuiltJobIndexData",
    "DEFAULT_KEEP_RELEASES",
    "IndexableJobRow",
    "MAX_INDEXED_JOB_SKILLS",
    "build_job_index_from_rows",
    "fetch_indexable_jobs_from_postgres",
    "write_release_bundle_atomically",
]
