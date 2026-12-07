"""Atomic release-bundle loader and zero-downtime per-worker RuntimeBundleHolder."""

from __future__ import annotations

from dataclasses import dataclass
import json
import logging
import os
from pathlib import Path
import threading
import time
from typing import Callable

from core.config import ConfigurationError
from core.constants import PROCESSING_VERSION
from scoring.job_index import JobIndexArtifact, load_job_index_artifact
from scoring.tfidf_artifact import TfidfModelArtifact, load_tfidf_artifact


_LOGGER = logging.getLogger("ai_service.bundle")
SUPPORTED_BUNDLE_POINTER_FORMAT_VERSION = 1


@dataclass(frozen=True, slots=True)
class LoadedBundle:
    """One consistent co-versioned pair of Global-IDF vectorizer + optional CSR Job Index."""

    tfidf_artifact: TfidfModelArtifact
    job_index: JobIndexArtifact | None
    bundle_id: str | None = None


def _stat_signature(path: Path | None) -> tuple[int, int] | None:
    if path is None:
        return None
    try:
        st = os.stat(path)
        return (int(st.st_ino), int(st.st_mtime_ns))
    except FileNotFoundError:
        return None


def _load_bundle_from_pointer(
    pointer_path: Path,
    *,
    expected_nlp_model_hash: str,
    expected_skill_catalog_hash: str,
) -> LoadedBundle:
    try:
        pointer = json.loads(pointer_path.read_text(encoding="utf-8"))
    except Exception as exc:
        raise ConfigurationError(
            f"Failed to read release bundle pointer {pointer_path}: {exc}"
        ) from exc

    if not isinstance(pointer, dict):
        raise ConfigurationError(f"Bundle pointer must be a JSON object: {pointer_path}")
    if pointer.get("formatVersion") != SUPPORTED_BUNDLE_POINTER_FORMAT_VERSION:
        raise ConfigurationError(
            f"Unsupported bundle pointer formatVersion in {pointer_path}"
        )

    bundle_id = pointer.get("bundleId")
    rel_path = pointer.get("relativePath")
    pointer_processing = pointer.get("processingVersion")
    if not isinstance(bundle_id, str) or not bundle_id.strip():
        raise ConfigurationError(f"Invalid bundleId in {pointer_path}")
    if not isinstance(rel_path, str) or not rel_path.strip():
        raise ConfigurationError(f"Invalid relativePath in {pointer_path}")
    if pointer_processing != PROCESSING_VERSION:
        raise ConfigurationError(
            f"Bundle pointer processingVersion mismatch: {pointer_processing!r} != {PROCESSING_VERSION!r}"
        )

    base_dir = pointer_path.parent.resolve()
    bundle_dir = (base_dir / rel_path).resolve()
    try:
        bundle_dir.relative_to(base_dir)
    except ValueError as exc:
        raise ConfigurationError(
            f"Bundle relativePath escapes models directory: {rel_path!r}"
        ) from exc
    if not bundle_dir.is_dir():
        raise ConfigurationError(f"Bundle directory does not exist: {bundle_dir}")

    tfidf_artifact = load_tfidf_artifact(
        bundle_dir / "tfidf_model.pkl",
        bootstrap_fallback_path=None,
        expected_nlp_model_hash=expected_nlp_model_hash,
    )
    job_index = load_job_index_artifact(
        bundle_dir / "job_index.npz",
        bundle_dir / "job_index.meta.json",
        expected_vocab_size=tfidf_artifact.vocab_size,
        expected_tfidf_model_version=tfidf_artifact.model_version,
        expected_nlp_model_hash=expected_nlp_model_hash,
        expected_skill_catalog_hash=expected_skill_catalog_hash,
    )

    pointer_tfidf_ver = pointer.get("tfidfModelVersion")
    pointer_index_ver = pointer.get("indexVersion")
    if pointer_tfidf_ver != tfidf_artifact.model_version:
        raise ConfigurationError(
            f"Bundle pointer tfidfModelVersion mismatch: {pointer_tfidf_ver!r} != {tfidf_artifact.model_version!r}"
        )
    if pointer_index_ver != job_index.index_version:
        raise ConfigurationError(
            f"Bundle pointer indexVersion mismatch: {pointer_index_ver!r} != {job_index.index_version!r}"
        )

    return LoadedBundle(
        tfidf_artifact=tfidf_artifact,
        job_index=job_index,
        bundle_id=bundle_id.strip(),
    )


def load_initial_bundle(
    *,
    bundle_current_path: Path | None,
    tfidf_model_path: Path,
    bootstrap_fallback_path: Path | None,
    expected_nlp_model_hash: str,
    expected_skill_catalog_hash: str,
    tfidf_loader: Callable[..., TfidfModelArtifact] = load_tfidf_artifact,
) -> LoadedBundle:
    """Load atomic release bundle if current.json exists, else fallback to flat/bootstrap TF-IDF."""

    if bundle_current_path is not None and bundle_current_path.is_file():
        return _load_bundle_from_pointer(
            bundle_current_path,
            expected_nlp_model_hash=expected_nlp_model_hash,
            expected_skill_catalog_hash=expected_skill_catalog_hash,
        )

    tfidf_artifact = tfidf_loader(
        tfidf_model_path,
        bootstrap_fallback_path=bootstrap_fallback_path,
        expected_nlp_model_hash=expected_nlp_model_hash,
    )
    return LoadedBundle(
        tfidf_artifact=tfidf_artifact,
        job_index=None,
        bundle_id=None,
    )


class RuntimeBundleHolder:
    """Thread-safe per-worker holder that atomically reloads bundles on (st_ino, st_mtime_ns) changes.

    If a hot reload fails (e.g., transient error or invalid bundle), logs the error and
    retains the previous valid LoadedBundle instead of crashing the worker.
    """

    def __init__(
        self,
        *,
        initial_bundle: LoadedBundle,
        bundle_current_path: Path | None,
        expected_nlp_model_hash: str,
        expected_skill_catalog_hash: str,
        poll_interval_seconds: float = 5.0,
    ) -> None:
        self._bundle = initial_bundle
        self._bundle_current_path = bundle_current_path
        self._expected_nlp_model_hash = expected_nlp_model_hash
        self._expected_skill_catalog_hash = expected_skill_catalog_hash
        self._poll_interval_seconds = max(0.0, float(poll_interval_seconds))
        self._pointer_sig = _stat_signature(bundle_current_path)
        self._last_checked = time.monotonic()
        self._lock = threading.Lock()

    def get_bundle(self, *, force_check: bool = False) -> LoadedBundle:
        """Return active immutable bundle, reloading atomically if current.json changed."""

        if self._bundle_current_path is None:
            return self._bundle

        now = time.monotonic()
        if not force_check and (now - self._last_checked) < self._poll_interval_seconds:
            return self._bundle

        with self._lock:
            now = time.monotonic()
            if not force_check and (now - self._last_checked) < self._poll_interval_seconds:
                return self._bundle

            self._last_checked = now
            current_sig = _stat_signature(self._bundle_current_path)
            if current_sig is None or current_sig == self._pointer_sig:
                return self._bundle

            try:
                reloaded = _load_bundle_from_pointer(
                    self._bundle_current_path,
                    expected_nlp_model_hash=self._expected_nlp_model_hash,
                    expected_skill_catalog_hash=self._expected_skill_catalog_hash,
                )
            except Exception:
                _LOGGER.exception(
                    "Failed to reload release bundle from %s; retaining previous bundle=%s",
                    self._bundle_current_path,
                    self._bundle.bundle_id,
                )
                return self._bundle

            self._bundle = reloaded
            self._pointer_sig = current_sig
            _LOGGER.info(
                "Atomically swapped release bundle bundleId=%s tfidfModelVersion=%s indexVersion=%s jobs=%d",
                reloaded.bundle_id,
                reloaded.tfidf_artifact.model_version,
                None if reloaded.job_index is None else reloaded.job_index.index_version,
                0 if reloaded.job_index is None else reloaded.job_index.job_count,
            )
            return self._bundle


__all__ = [
    "LoadedBundle",
    "RuntimeBundleHolder",
    "SUPPORTED_BUNDLE_POINTER_FORMAT_VERSION",
    "load_initial_bundle",
]
