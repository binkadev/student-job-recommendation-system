"""FastAPI application entrypoint for the English Job Recommendation AI Service."""

from __future__ import annotations

from fastapi import FastAPI
import uvicorn

from api.router import create_internal_router
from core.constants import (
    ALGORITHM,
    CANDIDATE_RANKING_ALGORITHM_VERSION,
    PROCESSING_VERSION,
    RECOMMENDATION_ALGORITHM_VERSION,
)
from core.errors import install_error_handlers
from core.request_context import install_request_context_middleware
from services.runtime import AppRuntime, build_runtime


def create_app(app_runtime: AppRuntime | None = None) -> FastAPI:
    """Construct the FastAPI application wired to one validated AppRuntime."""

    resolved_runtime = build_runtime() if app_runtime is None else app_runtime
    docs_enabled = resolved_runtime.enable_openapi_docs
    application = FastAPI(
        title="Job Recommendation AI Service",
        description=(
            "Stateless English 3-stage spaCy CV parsing and Global-IDF "
            "tiered job recommendation and candidate ranking engine."
        ),
        version=RECOMMENDATION_ALGORITHM_VERSION,
        docs_url="/docs" if docs_enabled else None,
        redoc_url="/redoc" if docs_enabled else None,
        openapi_url="/openapi.json" if docs_enabled else None,
    )
    install_request_context_middleware(application)
    install_error_handlers(application)

    @application.get("/health")
    def health_check() -> dict[str, object]:
        """Liveness probe exposing active algorithm and loaded model metadata."""

        bundle = resolved_runtime.get_active_bundle()
        tfidf = bundle.tfidf_artifact
        job_index = bundle.job_index
        return {
            "status": "ok",
            "service": "job-recommendation-ai",
            "algorithm": ALGORITHM,
            "recommendationVersion": RECOMMENDATION_ALGORITHM_VERSION,
            "candidateRankingVersion": CANDIDATE_RANKING_ALGORITHM_VERSION,
            "processingVersion": PROCESSING_VERSION,
            "nlpModelHash": resolved_runtime.spacy_pipeline.model_hash,
            "tfidfModelVersion": tfidf.model_version,
            "tfidfModelSource": tfidf.source_kind,
            "tfidfDocCount": tfidf.doc_count,
            "tfidfVocabSize": tfidf.vocab_size,
            "bundleId": bundle.bundle_id,
            "indexVersion": None if job_index is None else job_index.index_version,
            "jobIndexCount": 0 if job_index is None else job_index.job_count,
        }

    application.include_router(create_internal_router(resolved_runtime))
    return application


runtime = build_runtime()
app = create_app(runtime)


if __name__ == "__main__":
    uvicorn.run("main:app", host="0.0.0.0", port=8000, reload=True)
