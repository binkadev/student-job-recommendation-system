"""Immutable in-memory CSR sparse Job Index artifact for exact full-corpus recommendation."""

from __future__ import annotations

from dataclasses import dataclass
import json
from pathlib import Path
from types import MappingProxyType

import numpy as np
from scipy.sparse import csr_matrix

from core.config import ConfigurationError
from core.constants import PROCESSING_VERSION


SUPPORTED_JOB_INDEX_FORMAT_VERSION = 1


@dataclass(frozen=True, slots=True)
class JobIndexArtifact:
    """Validated in-memory CSR sparse Job Index (float64 TF-IDF + binary skills)."""

    index_version: str
    tfidf_model_version: str
    processing_version: str
    nlp_model_hash: str
    skill_catalog_hash: str
    job_ids: np.ndarray
    job_id_to_row: MappingProxyType[int, int]
    x_tfidf: csr_matrix
    s_skills: csr_matrix
    job_skill_counts: np.ndarray
    is_english_mask: np.ndarray
    skill_vocab: tuple[str, ...]
    skill_to_col: MappingProxyType[str, int]
    entries: MappingProxyType[str, tuple[str, str]]
    source_path: Path

    @property
    def job_count(self) -> int:
        return int(self.job_ids.shape[0])

    def skills_for_row(self, row_index: int) -> frozenset[str]:
        """Reconstruct canonical skills for one indexed job row from S_skills CSR."""

        start = int(self.s_skills.indptr[row_index])
        end = int(self.s_skills.indptr[row_index + 1])
        cols = self.s_skills.indices[start:end]
        return frozenset(self.skill_vocab[int(col)] for col in cols)


def _require_non_blank_str(metadata: dict[str, object], key: str, path: Path) -> str:
    value = metadata.get(key)
    if not isinstance(value, str) or not value.strip():
        raise ConfigurationError(f"Job index metadata missing valid '{key}': {path}")
    return value.strip()


def load_job_index_artifact(
    npz_path: str | Path,
    meta_path: str | Path,
    *,
    expected_vocab_size: int,
    expected_tfidf_model_version: str,
    expected_nlp_model_hash: str,
    expected_skill_catalog_hash: str,
) -> JobIndexArtifact:
    """Load and exhaustively validate a co-versioned CSR sparse job index."""

    resolved_npz = Path(npz_path)
    resolved_meta = Path(meta_path)
    if not resolved_npz.is_file() or not resolved_meta.is_file():
        raise ConfigurationError(
            f"Job index files missing: npz={resolved_npz}, meta={resolved_meta}"
        )

    try:
        metadata = json.loads(resolved_meta.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ConfigurationError(
            f"Failed to parse job index metadata at {resolved_meta}: {exc}"
        ) from exc

    if not isinstance(metadata, dict):
        raise ConfigurationError(f"Job index metadata must be a JSON object: {resolved_meta}")

    format_version = metadata.get("formatVersion")
    if format_version != SUPPORTED_JOB_INDEX_FORMAT_VERSION:
        raise ConfigurationError(
            f"Unsupported job index formatVersion {format_version!r} at {resolved_meta}"
        )

    index_version = _require_non_blank_str(metadata, "indexVersion", resolved_meta)
    tfidf_model_version = _require_non_blank_str(metadata, "tfidfModelVersion", resolved_meta)
    processing_version = _require_non_blank_str(metadata, "processingVersion", resolved_meta)
    nlp_model_hash = _require_non_blank_str(metadata, "nlpModelHash", resolved_meta)
    skill_catalog_hash = _require_non_blank_str(metadata, "skillCatalogHash", resolved_meta)

    if processing_version != PROCESSING_VERSION:
        raise ConfigurationError(
            f"Job index processingVersion mismatch: index={processing_version!r}, expected={PROCESSING_VERSION!r}"
        )
    if tfidf_model_version != expected_tfidf_model_version:
        raise ConfigurationError(
            f"Job index tfidfModelVersion mismatch: index={tfidf_model_version!r}, expected={expected_tfidf_model_version!r}"
        )
    if nlp_model_hash != expected_nlp_model_hash:
        raise ConfigurationError(
            f"Job index nlpModelHash mismatch: index={nlp_model_hash!r}, expected={expected_nlp_model_hash!r}"
        )
    if skill_catalog_hash != expected_skill_catalog_hash:
        raise ConfigurationError(
            f"Job index skillCatalogHash mismatch: index={skill_catalog_hash!r}, expected={expected_skill_catalog_hash!r}"
        )

    raw_skill_vocab = metadata.get("skillVocab")
    if not isinstance(raw_skill_vocab, list) or not all(
        isinstance(item, str) and item.strip() for item in raw_skill_vocab
    ):
        raise ConfigurationError(f"Job index skillVocab must be a list of strings: {resolved_meta}")
    skill_vocab = tuple(raw_skill_vocab)
    skill_to_col = MappingProxyType({term: idx for idx, term in enumerate(skill_vocab)})
    if len(skill_to_col) != len(skill_vocab):
        raise ConfigurationError(f"Job index skillVocab contains duplicate entries: {resolved_meta}")

    raw_entries = metadata.get("entries")
    if not isinstance(raw_entries, dict):
        raise ConfigurationError(f"Job index entries must be a JSON object: {resolved_meta}")
    parsed_entries: dict[str, tuple[str, str]] = {}
    for raw_id, pair in raw_entries.items():
        if (
            not isinstance(raw_id, str)
            or not isinstance(pair, list)
            or len(pair) != 2
            or not isinstance(pair[0], str)
            or not isinstance(pair[1], str)
        ):
            raise ConfigurationError(f"Invalid job index entry for key {raw_id!r}: {resolved_meta}")
        parsed_entries[raw_id] = (pair[0], pair[1])

    job_count_meta = metadata.get("jobCount")
    if isinstance(job_count_meta, bool) or not isinstance(job_count_meta, int) or job_count_meta < 0:
        raise ConfigurationError(f"Invalid jobCount in {resolved_meta}")

    try:
        with np.load(resolved_npz, allow_pickle=False) as archive:
            job_ids = np.asarray(archive["job_ids"], dtype=np.int64)
            job_skill_counts = np.asarray(archive["job_skill_counts"], dtype=np.int32)
            is_english_mask = np.asarray(archive["is_english_mask"], dtype=np.bool_)
            x_shape = tuple(int(v) for v in archive["x_tfidf_shape"])
            s_shape = tuple(int(v) for v in archive["s_skills_shape"])
            x_tfidf = csr_matrix(
                (
                    np.asarray(archive["x_tfidf_data"], dtype=np.float64),
                    np.asarray(archive["x_tfidf_indices"], dtype=np.int32),
                    np.asarray(archive["x_tfidf_indptr"], dtype=np.int32),
                ),
                shape=x_shape,
            )
            s_skills = csr_matrix(
                (
                    np.asarray(archive["s_skills_data"], dtype=np.float64),
                    np.asarray(archive["s_skills_indices"], dtype=np.int32),
                    np.asarray(archive["s_skills_indptr"], dtype=np.int32),
                ),
                shape=s_shape,
            )
    except Exception as exc:
        raise ConfigurationError(
            f"Failed to load job index matrices from {resolved_npz}: {exc}"
        ) from exc

    n_jobs = int(job_ids.shape[0])
    if (
        n_jobs != job_count_meta
        or len(parsed_entries) != n_jobs
        or job_skill_counts.shape != (n_jobs,)
        or is_english_mask.shape != (n_jobs,)
        or x_tfidf.shape != (n_jobs, expected_vocab_size)
        or s_skills.shape != (n_jobs, len(skill_vocab))
    ):
        raise ConfigurationError(
            f"Job index shape mismatch in {resolved_npz}: "
            f"n_jobs={n_jobs}, meta={job_count_meta}, x_shape={x_tfidf.shape}, "
            f"expected_vocab={expected_vocab_size}, s_shape={s_skills.shape}"
        )

    if x_tfidf.nnz > 0 and not np.isfinite(x_tfidf.data).all():
        raise ConfigurationError(f"Job index x_tfidf contains non-finite values: {resolved_npz}")
    if s_skills.nnz > 0 and not np.isfinite(s_skills.data).all():
        raise ConfigurationError(f"Job index s_skills contains non-finite values: {resolved_npz}")

    job_id_to_row_dict: dict[int, int] = {}
    for row_idx, raw_job_id in enumerate(job_ids.tolist()):
        job_id_int = int(raw_job_id)
        if job_id_int <= 0 or job_id_int in job_id_to_row_dict:
            raise ConfigurationError(f"Invalid or duplicate job_id {job_id_int} in {resolved_npz}")
        if str(job_id_int) not in parsed_entries:
            raise ConfigurationError(f"Missing manifest entry for job_id {job_id_int} in {resolved_meta}")
        job_id_to_row_dict[job_id_int] = row_idx

    return JobIndexArtifact(
        index_version=index_version,
        tfidf_model_version=tfidf_model_version,
        processing_version=processing_version,
        nlp_model_hash=nlp_model_hash,
        skill_catalog_hash=skill_catalog_hash,
        job_ids=job_ids,
        job_id_to_row=MappingProxyType(job_id_to_row_dict),
        x_tfidf=x_tfidf,
        s_skills=s_skills,
        job_skill_counts=job_skill_counts,
        is_english_mask=is_english_mask,
        skill_vocab=skill_vocab,
        skill_to_col=skill_to_col,
        entries=MappingProxyType(parsed_entries),
        source_path=resolved_npz,
    )


__all__ = [
    "JobIndexArtifact",
    "SUPPORTED_JOB_INDEX_FORMAT_VERSION",
    "load_job_index_artifact",
]
