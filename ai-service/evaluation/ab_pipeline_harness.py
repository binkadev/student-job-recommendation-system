"""Reproducible Phase-0 A/B pipeline harness & parser-exclusion validation gate.

Supports two read-only diagnostic modes:
1. ``--golden``: Runs the current English NLP pipeline, language detector, and
   SkillExtractor over curated noisy CV/Job stress fixtures (faux-bold PDF text,
   mojibake, broken ligatures, CamelCase brands, plural acronyms, glued
   delimiters/PII, stopword aliases, OOV verbs, physical units, CV boilerplate,
   Job ``SKILLS:`` stripping) and prints structured metrics.
2. ``--compare-parser``: Evaluates token-level equivalence and CPU speedup of
   excluding spaCy's dependency ``parser`` pipe across real CVs & Jobs (from
   PostgreSQL via ``--database-url`` or from ``--bootstrap-dir`` CSVs), gating
   Decision 4 on ``< 0.5%`` semantically insignificant token diff.
"""

from __future__ import annotations

import argparse
from collections import Counter
import csv
from dataclasses import dataclass
import json
import os
from pathlib import Path
import sys
import time
from typing import Sequence

import spacy

from nlp.english_pipeline import (
    load_compiled_spacy_pipeline,
    preprocess_english_job,
    tokenize_english,
)
from nlp.language_detector import detect_language
from nlp.skill_canonicalizer import load_default_catalog
from nlp.skill_extractor import SkillExtractor


_SERVICE_ROOT = Path(__file__).resolve().parents[1]
_DEFAULT_SPACY_MODEL_DIR = _SERVICE_ROOT / "built_models" / "spacy_custom_model"
_DEFAULT_BOOTSTRAP_DIR = _SERVICE_ROOT / "data" / "bootstrap_raw"


@dataclass(frozen=True, slots=True)
class GoldenStressCase:
    """One reproducible noisy CV/Job test vector with expected clean invariants."""

    case_id: str
    kind: str  # "cv" | "job"
    text: str
    must_contain_tokens: tuple[str, ...]
    must_exclude_tokens: tuple[str, ...]
    must_not_extract_skills: tuple[str, ...] = ()


GOLDEN_STRESS_CASES: tuple[GoldenStressCase, ...] = (
    GoldenStressCase(
        case_id="glued_delimiters_and_digits",
        kind="cv",
        text=(
            "1.ability 1.experience aws.experience java.experience sql.knowledge "
            "10springboot skills.- academic-------------------------------------------------- "
            "certification#li-eb1#li-remote operations.#cjcyber#lonewolf#lw#cjcyber"
        ),
        must_contain_tokens=("ability", "experience", "aws", "java", "sql", "knowledge", "spring_boot", "skill", "certification", "operation"),
        must_exclude_tokens=("1.ability", "1.experience", "aws.experience", "10springboot", "skills.-"),
    ),
    GoldenStressCase(
        case_id="pii_and_ner_leakage",
        kind="cv",
        text=(
            "Abhishek Rajesh Mohammed lives in Chicago, Houston, Canada, Australia, Chennai "
            "and worked at Infosys. Contact 9099039845address 7488305425contact 02111987male "
            "PIN-110008 Passport P0341970 K0030014 ReqID CREQ140771 CSCO11376898 ADV0004ZJ. "
            "Experienced backend engineer building Java and PostgreSQL services."
        ),
        must_contain_tokens=("backend_engineer", "java", "postgresql", "service"),
        must_exclude_tokens=(
            "abhishek", "rajesh", "mohammed", "chicago", "houston", "canada",
            "australia", "chennai", "infosys", "9099039845address", "7488305425contact",
            "02111987male", "pin-110008", "p0341970", "k0030014", "creq140771",
            "csco11376898", "adv0004zj",
        ),
    ),
    GoldenStressCase(
        case_id="pdf_faux_bold_ligatures_mojibake_brands",
        kind="cv",
        text=(
            "EEXXPPEERRIIEENNCCEE in Microsoft O fice, Sta f onboarding, Insta led VMware, "
            "PowerShell, NumPy, OpenAI, LangChain, HuggingFace, and iPhones. "
            "Project trackingÂ ï¼ board200872.16 using REST APIs, SDKs, LLMs, k8s, http/2, and draw.io."
        ),
        must_contain_tokens=("experience", "vmware", "powershell", "numpy", "openai", "langchain", "huggingface", "rest_api", "kubernetes", "http/2", "draw.io"),
        must_exclude_tokens=("eexxppeerriieennccee", "fice", "sta", "insta", "trackingÂ", "ï¼", "board200872.16", "ap", "mware", "shel"),
    ),
    GoldenStressCase(
        case_id="stopword_aliases_and_oov_lemmatization",
        kind="cv",
        text=(
            "I am a developer who can make his code less slow than it was before and saw an ad. "
            "Having benchmarked, onboarded, architected, and refactored distributed microservices. "
            "EXPERIENCE DEVELOPERS APPLICATIONS SKILLS SYSTEMS daily activities and responsibilities. "
            "Visit https://github.com/alice-dev or email alice.spring@example.com."
        ),
        must_contain_tokens=("developer", "benchmark", "onboard", "architect", "refactor", "activity", "responsibility", "experience", "system"),
        must_exclude_tokens=("am", "can", "his", "less", "make", "was", "have", "benchmarke", "onboarde", "architecte", "refactore", "activitie", "responsibilitie", "https", "email"),
        must_not_extract_skills=("am", "can", "his", "less", "make", "was", "ad", "https", "git", "email", "spring"),
    ),
    GoldenStressCase(
        case_id="units_and_cv_boilerplate",
        kind="cv",
        text=(
            "Electrical load 11kv 100kva 500kw weight 58kgs. "
            "I hereby declare that all the particulars given above are true to the best of my knowledge. "
            "Marital status: Unmarried. Nationality: Indian. Religion: Hindu. Passport available. "
            "Hobbies: reading. Curriculum vitae biodata lorem ipsum dolor sit amet. "
            "Built Python and Docker pipelines."
        ),
        must_contain_tokens=("python", "docker", "pipeline"),
        must_exclude_tokens=(
            "11kv", "100kva", "500kw", "58kgs", "kv", "kva", "kw", "kgs",
            "declaration", "marital", "unmarried", "nationality", "religion",
            "passport", "hobby", "biodata", "vitae", "lorem", "ipsum",
        ),
    ),
    GoldenStressCase(
        case_id="job_skills_section_stripping",
        kind="job",
        text=(
            "TITLE:\nSenior Backend Engineer\n"
            "DESCRIPTION:\nWe architect and maintain scalable Java and Spring Boot services.\n"
            "REQUIREMENTS:\nExperience with PostgreSQL, Docker, and CI/CD.\n"
            "SKILLS:\nKubernetes, Terraform, Cassandra\n"
        ),
        must_contain_tokens=("backend_engineer", "architect", "maintain", "scalable", "java", "spring_boot", "postgresql", "docker", "ci/cd"),
        must_exclude_tokens=("kubernetes", "terraform", "cassandra"),
    ),
)


def evaluate_golden_cases(
    *,
    spacy_model_dir: Path = _DEFAULT_SPACY_MODEL_DIR,
) -> dict[str, object]:
    """Evaluate golden noisy stress cases against the live NLP modules."""

    pipeline = load_compiled_spacy_pipeline(spacy_model_dir)
    catalog = load_default_catalog()
    extractor = SkillExtractor.from_catalog(catalog)

    results: list[dict[str, object]] = []
    total_checks = 0
    passed_checks = 0

    for case in GOLDEN_STRESS_CASES:
        if case.kind == "job":
            out = preprocess_english_job(case.text, nlp=pipeline.nlp)
            tokens = out.tokens
            lang_code = out.language.language_code.value
            lang_conf = out.language.confidence
            extracted_skills: tuple[str, ...] = ()
        else:
            detection = detect_language(case.text)
            lang_code = detection.language_code.value
            lang_conf = detection.confidence
            tokens = tokenize_english(case.text, nlp=pipeline.nlp)
            extracted_skills = extractor.extract(case.text)

        token_set = set(tokens)
        skill_set = set(extracted_skills)

        missing_required = [t for t in case.must_contain_tokens if t not in token_set]
        leaked_forbidden = [t for t in case.must_exclude_tokens if t in token_set]
        leaked_skills = [s for s in case.must_not_extract_skills if s in skill_set]

        checks = (
            len(case.must_contain_tokens)
            + len(case.must_exclude_tokens)
            + len(case.must_not_extract_skills)
        )
        failures = len(missing_required) + len(leaked_forbidden) + len(leaked_skills)
        total_checks += checks
        passed_checks += checks - failures

        results.append(
            {
                "caseId": case.case_id,
                "language": f"{lang_code} ({lang_conf:.4f})",
                "tokenCount": len(tokens),
                "missingRequired": missing_required,
                "leakedForbidden": leaked_forbidden,
                "leakedSkills": leaked_skills,
                "tokens": list(tokens),
            }
        )

    return {
        "spacyModelDir": str(spacy_model_dir),
        "nlpModelHash": pipeline.model_hash,
        "pipes": list(pipeline.nlp.pipe_names),
        "passedChecks": passed_checks,
        "totalChecks": total_checks,
        "passRatePercent": round((100.0 * passed_checks / total_checks) if total_checks else 100.0, 2),
        "cases": results,
    }


def _load_sample_corpus(
    *,
    database_url: str | None,
    bootstrap_dir: Path,
    sample_cvs: int,
    sample_jobs: int,
) -> list[tuple[str, str]]:
    docs: list[tuple[str, str]] = []
    if database_url:
        import psycopg  # type: ignore[import-not-found]

        with psycopg.connect(database_url) as conn:
            with conn.cursor() as cur:
                cur.execute(
                    """
                    SELECT id, extracted_text
                    FROM cv_files
                    WHERE analysis_status = 'READY'
                      AND language_code = 'en'
                      AND extracted_text IS NOT NULL
                      AND BTRIM(extracted_text) <> ''
                    ORDER BY id ASC
                    LIMIT %s
                    """,
                    (sample_cvs,),
                )
                for row_id, raw_text in cur.fetchall():
                    docs.append((f"cv:{row_id}", str(raw_text)))

                cur.execute(
                    """
                    SELECT j.id, j.title, j.description, j.requirements
                    FROM jobs j
                    JOIN companies c ON c.id = j.company_id
                    WHERE j.status = 'ACTIVE'
                      AND c.status = 'VERIFIED'
                      AND j.language_code = 'en'
                    ORDER BY j.id ASC
                    LIMIT %s
                    """,
                    (sample_jobs,),
                )
                for job_id, title, description, requirements in cur.fetchall():
                    parts = [str(title or ""), str(description or ""), str(requirements or "")]
                    docs.append((f"job:{job_id}", "\n".join(p for p in parts if p.strip())))
        return docs

    resumes_csv = bootstrap_dir / "resumes.csv"
    jobs_csv = bootstrap_dir / "jobs.csv"
    if resumes_csv.is_file():
        with resumes_csv.open("r", encoding="utf-8-sig") as handle:
            for row in csv.DictReader(handle):
                raw_text = (row.get("raw_text") or "").strip()
                if raw_text:
                    docs.append((f"bootstrap_cv:{row.get('id', '')}", raw_text))
    if jobs_csv.is_file():
        with jobs_csv.open("r", encoding="utf-8-sig") as handle:
            for row in csv.DictReader(handle):
                parts = [
                    (row.get("title") or "").strip(),
                    (row.get("description") or "").strip(),
                    (row.get("requirements") or "").strip(),
                ]
                docs.append((f"bootstrap_job:{row.get('id', '')}", "\n".join(p for p in parts if p)))
    return docs


def compare_parser_exclusion(
    *,
    spacy_model_dir: Path = _DEFAULT_SPACY_MODEL_DIR,
    database_url: str | None = None,
    bootstrap_dir: Path = _DEFAULT_BOOTSTRAP_DIR,
    sample_cvs: int = 100,
    sample_jobs: int = 100,
) -> dict[str, object]:
    """Compare tokenize_english with parser enabled vs. disabled over real docs."""

    docs = _load_sample_corpus(
        database_url=database_url,
        bootstrap_dir=bootstrap_dir,
        sample_cvs=sample_cvs,
        sample_jobs=sample_jobs,
    )
    nlp_with = spacy.load(spacy_model_dir)
    if "parser" not in nlp_with.pipe_names:
        raise ValueError(
            f"Model at {spacy_model_dir} already excludes 'parser'; pass a model "
            "containing 'parser' to run the A/B exclusion gate."
        )
    nlp_without = spacy.load(spacy_model_dir, disable=["parser"])

    t0 = time.perf_counter()
    out_with = [tokenize_english(text, nlp=nlp_with) for _key, text in docs]
    t1 = time.perf_counter()
    out_without = [tokenize_english(text, nlp=nlp_without) for _key, text in docs]
    t2 = time.perf_counter()

    total_tokens = 0
    diff_tokens = 0
    diff_docs = 0
    only_with_counter: Counter[str] = Counter()
    only_without_counter: Counter[str] = Counter()

    for (_key, _text), toks_a, toks_b in zip(docs, out_with, out_without, strict=True):
        ca, cb = Counter(toks_a), Counter(toks_b)
        total_tokens += max(len(toks_a), 1)
        delta_a = ca - cb
        delta_b = cb - ca
        doc_diff = sum(delta_a.values()) + sum(delta_b.values())
        if doc_diff > 0:
            diff_docs += 1
            diff_tokens += doc_diff
            only_with_counter.update(delta_a)
            only_without_counter.update(delta_b)

    with_ms = (t1 - t0) * 1000.0
    without_ms = (t2 - t1) * 1000.0
    diff_rate_pct = (100.0 * diff_tokens / total_tokens) if total_tokens else 0.0

    return {
        "docCount": len(docs),
        "cvCount": sum(1 for key, _ in docs if "cv:" in key),
        "jobCount": sum(1 for key, _ in docs if "job:" in key),
        "totalTokensWithParser": total_tokens,
        "diffTokenCount": diff_tokens,
        "tokenDiffRatePercent": round(diff_rate_pct, 4),
        "passesHalfPercentGate": diff_rate_pct < 0.5,
        "diffDocCount": diff_docs,
        "withParserMs": round(with_ms, 2),
        "withoutParserMs": round(without_ms, 2),
        "speedup": round(with_ms / max(without_ms, 1e-6), 3),
        "topOnlyWithParser": only_with_counter.most_common(20),
        "topOnlyWithoutParser": only_without_counter.most_common(20),
    }


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--spacy-model-dir", type=Path, default=_DEFAULT_SPACY_MODEL_DIR)
    parser.add_argument("--golden", action="store_true")
    parser.add_argument("--compare-parser", action="store_true")
    parser.add_argument(
        "--database-url",
        default=os.environ.get("AI_TRAINER_DATABASE_URL"),
    )
    parser.add_argument("--bootstrap-dir", type=Path, default=_DEFAULT_BOOTSTRAP_DIR)
    parser.add_argument("--sample-cvs", type=int, default=100)
    parser.add_argument("--sample-jobs", type=int, default=100)
    args = parser.parse_args(argv)

    run_golden = args.golden or not args.compare_parser
    output: dict[str, object] = {}
    if run_golden:
        output["golden"] = evaluate_golden_cases(spacy_model_dir=args.spacy_model_dir)
    if args.compare_parser:
        output["parserComparison"] = compare_parser_exclusion(
            spacy_model_dir=args.spacy_model_dir,
            database_url=args.database_url,
            bootstrap_dir=args.bootstrap_dir,
            sample_cvs=args.sample_cvs,
            sample_jobs=args.sample_jobs,
        )
    print(json.dumps(output, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
