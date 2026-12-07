"""Exact two-stage full-corpus Student Job Recommendation scoring over CSR Job Index."""

from __future__ import annotations

from decimal import Decimal, localcontext
import math
from typing import Sequence

import numpy as np

from core.errors import validation_error
from schemas.common import RankingTier, ScoringStrategy
from scoring.job_index import JobIndexArtifact
from scoring.job_recommender import (
    PreparedJob,
    ScoredRecommendation,
    score_fallback_recommendations,
    score_primary_recommendations,
)
from scoring.math_utils import (
    ONE,
    SCORING_DECIMAL_CONTEXT,
    SKILL_WEIGHT,
    TEXT_WEIGHT,
    ZERO,
    project_public_score,
)
from scoring.reason_generator import (
    generate_cross_language_reason,
    generate_same_language_reason,
)
from scoring.tfidf_artifact import TfidfModelArtifact


# Conservative pre-filter tolerance and tie-break buffer so Stage-A float64 screening
# never drops any item that could enter Top-K under Stage-B 50-digit Decimal scoring.
_STAGE_A_THRESHOLD_EPSILON = 1e-6
_STAGE_A_TIE_BUFFER = 64


def _top_k_indices(
    scores: np.ndarray,
    job_ids: np.ndarray,
    *,
    threshold_float: float,
    keep_count: int,
) -> list[int]:
    """Return positions sorted by (-score, job_id) up to keep_count above threshold - eps."""

    if scores.size == 0 or keep_count <= 0:
        return []
    cutoff = max(0.0, threshold_float - _STAGE_A_THRESHOLD_EPSILON)
    passing = np.flatnonzero(scores >= cutoff)
    if passing.size == 0:
        return []

    pass_scores = scores[passing]
    pass_ids = job_ids[passing]
    # lexsort sorts by last key first -> primary key = -pass_scores, tie-break = pass_ids ASC.
    order = np.lexsort((pass_ids, -pass_scores))
    selected = passing[order[:keep_count]]
    return [int(idx) for idx in selected.tolist()]


def _finalize_primary_indexed(
    *,
    row_indices: Sequence[int],
    raw_text_scores: Sequence[float],
    job_index: JobIndexArtifact,
    cv_canonical_skills: frozenset[str],
    threshold: Decimal,
) -> list[ScoredRecommendation]:
    results: list[ScoredRecommendation] = []
    for row_idx, raw_cosine in zip(row_indices, raw_text_scores, strict=True):
        if not math.isfinite(raw_cosine):
            raise ValueError("Cosine similarity score must be finite")
        job_id = int(job_index.job_ids[row_idx])
        job_skills = job_index.skills_for_row(row_idx)
        full_matched = tuple(sorted(cv_canonical_skills & job_skills))
        full_missing = tuple(sorted(job_skills - cv_canonical_skills))
        job_skill_count = len(job_skills)

        with localcontext(SCORING_DECIMAL_CONTEXT):
            raw_text = min(max(Decimal(str(raw_cosine)), ZERO), ONE)
            if job_skill_count > 0:
                raw_skill = Decimal(len(full_matched)) / Decimal(job_skill_count)
                raw_score = (TEXT_WEIGHT * raw_text) + (SKILL_WEIGHT * raw_skill)
            else:
                raw_skill = ZERO
                raw_score = raw_text

        text_score = project_public_score(raw_text)
        skill_score = project_public_score(raw_skill)
        overall_score = project_public_score(raw_score)
        if overall_score < threshold:
            continue

        reason = generate_same_language_reason(
            text_score=text_score,
            skill_score=skill_score,
            full_matched_skills=full_matched,
            matched_count=len(full_matched),
            missing_count=len(full_missing),
            job_skill_count=job_skill_count,
        )
        results.append(
            ScoredRecommendation(
                job_id=job_id,
                ranking_tier=RankingTier.PRIMARY,
                ranking_score=overall_score,
                overall_score=overall_score,
                text_score=text_score,
                skill_score=skill_score,
                scoring_strategy=ScoringStrategy.SAME_LANGUAGE_HYBRID,
                full_matched_skills=full_matched,
                full_missing_skills=full_missing,
                reason=reason,
            )
        )
    return results


def _finalize_fallback_indexed(
    *,
    row_indices: Sequence[int],
    job_index: JobIndexArtifact,
    cv_canonical_skills: frozenset[str],
    threshold: Decimal,
) -> list[ScoredRecommendation]:
    results: list[ScoredRecommendation] = []
    for row_idx in row_indices:
        job_id = int(job_index.job_ids[row_idx])
        job_skills = job_index.skills_for_row(row_idx)
        full_matched = tuple(sorted(cv_canonical_skills & job_skills))
        full_missing = tuple(sorted(job_skills - cv_canonical_skills))
        job_skill_count = len(job_skills)

        with localcontext(SCORING_DECIMAL_CONTEXT):
            raw_skill = (
                Decimal(len(full_matched)) / Decimal(job_skill_count)
                if job_skill_count > 0
                else ZERO
            )
        skill_score = project_public_score(raw_skill)
        if skill_score < threshold:
            continue

        reason = generate_cross_language_reason(
            skill_score=skill_score,
            full_matched_skills=full_matched,
            matched_count=len(full_matched),
            missing_count=len(full_missing),
            job_skill_count=job_skill_count,
        )
        results.append(
            ScoredRecommendation(
                job_id=job_id,
                ranking_tier=RankingTier.FALLBACK,
                ranking_score=skill_score,
                overall_score=None,
                text_score=None,
                skill_score=skill_score,
                scoring_strategy=ScoringStrategy.CROSS_LANGUAGE_SKILL_BASED,
                full_matched_skills=full_matched,
                full_missing_skills=full_missing,
                reason=reason,
            )
        )
    return results


def score_indexed_recommendations(
    *,
    cv_processed_text: str,
    cv_is_english: bool,
    cv_canonical_skills: frozenset[str],
    indexed_job_ids: Sequence[int],
    delta_primary_jobs: tuple[PreparedJob, ...],
    delta_fallback_jobs: tuple[PreparedJob, ...],
    threshold: Decimal,
    limit: int,
    tfidf_artifact: TfidfModelArtifact,
    job_index: JobIndexArtifact,
) -> tuple[ScoredRecommendation, ...]:
    """Compute exact 100%-corpus scores across indexedJobIds + deltaJobs."""

    primary_results: list[ScoredRecommendation] = []
    fallback_results: list[ScoredRecommendation] = []

    if indexed_job_ids:
        row_lookup = job_index.job_id_to_row
        resolved_rows: list[int] = []
        for job_id in indexed_job_ids:
            row_idx = row_lookup.get(job_id)
            if row_idx is None:
                raise validation_error()
            resolved_rows.append(row_idx)

        row_arr = np.asarray(resolved_rows, dtype=np.int32)
        n_skill_cols = len(job_index.skill_vocab)
        cv_skill_vec = np.zeros(n_skill_cols, dtype=np.float64)
        for skill in cv_canonical_skills:
            col = job_index.skill_to_col.get(skill)
            if col is not None:
                cv_skill_vec[col] = 1.0

        # Binary CSR @ dense indicator vector -> exact matched canonical skill count per job
        matched_counts = np.asarray(
            job_index.s_skills[row_arr].dot(cv_skill_vec),
            dtype=np.float64,
        ).ravel()
        skill_counts = job_index.job_skill_counts[row_arr]
        skill_scores = np.where(
            skill_counts > 0,
            matched_counts / np.maximum(skill_counts, 1),
            0.0,
        )

        is_en_rows = job_index.is_english_mask[row_arr] if cv_is_english else np.zeros(row_arr.shape[0], dtype=np.bool_)
        primary_pos = np.flatnonzero(is_en_rows)
        fallback_pos = np.flatnonzero(~is_en_rows)

        threshold_float = float(threshold)
        keep_count = limit + _STAGE_A_TIE_BUFFER

        if primary_pos.size > 0:
            p_rows = row_arr[primary_pos]
            cv_vec = tfidf_artifact.vectorizer.transform([cv_processed_text]).astype(np.float64)
            # Both X_tfidf rows and cv_vec are L2-normalized -> dot product == exact cosine similarity.
            if cv_vec.nnz > 0:
                p_text = np.asarray(
                    (job_index.x_tfidf[p_rows] @ cv_vec.T).toarray(),
                    dtype=np.float64,
                ).ravel()
            else:
                p_text = np.zeros(p_rows.shape[0], dtype=np.float64)
            p_text = np.clip(p_text, 0.0, 1.0)
            p_skill = skill_scores[primary_pos]
            p_counts = skill_counts[primary_pos]
            p_overall = np.where(
                p_counts > 0,
                0.50 * p_text + 0.50 * p_skill,
                p_text,
            )
            p_job_ids = job_index.job_ids[p_rows]
            top_p = _top_k_indices(
                p_overall,
                p_job_ids,
                threshold_float=threshold_float,
                keep_count=keep_count,
            )
            if top_p:
                primary_results.extend(
                    _finalize_primary_indexed(
                        row_indices=[int(p_rows[i]) for i in top_p],
                        raw_text_scores=[float(p_text[i]) for i in top_p],
                        job_index=job_index,
                        cv_canonical_skills=cv_canonical_skills,
                        threshold=threshold,
                    )
                )

        if fallback_pos.size > 0:
            f_rows = row_arr[fallback_pos]
            f_skill = skill_scores[fallback_pos]
            f_job_ids = job_index.job_ids[f_rows]
            top_f = _top_k_indices(
                f_skill,
                f_job_ids,
                threshold_float=threshold_float,
                keep_count=keep_count,
            )
            if top_f:
                fallback_results.extend(
                    _finalize_fallback_indexed(
                        row_indices=[int(f_rows[i]) for i in top_f],
                        job_index=job_index,
                        cv_canonical_skills=cv_canonical_skills,
                        threshold=threshold,
                    )
                )

    if delta_primary_jobs:
        primary_results.extend(
            score_primary_recommendations(
                cv_processed_text=cv_processed_text,
                cv_canonical_skills=cv_canonical_skills,
                jobs=delta_primary_jobs,
                threshold=threshold,
                limit=limit,
                tfidf_artifact=tfidf_artifact,
            )
        )

    if delta_fallback_jobs:
        fallback_results.extend(
            score_fallback_recommendations(
                cv_canonical_skills=cv_canonical_skills,
                jobs=delta_fallback_jobs,
                threshold=threshold,
                limit=limit,
            )
        )

    primary_results.sort(key=lambda item: item.job_id)
    primary_results.sort(key=lambda item: item.ranking_score, reverse=True)

    fallback_results.sort(key=lambda item: item.job_id)
    fallback_results.sort(key=lambda item: item.ranking_score, reverse=True)

    ordered = (primary_results[:limit] + fallback_results[:limit])[:limit]
    return tuple(ordered)


__all__ = ["score_indexed_recommendations"]
