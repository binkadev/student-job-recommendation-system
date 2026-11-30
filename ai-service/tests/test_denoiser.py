"""Unit tests for Stage 1: deterministic English regex denoising."""

from __future__ import annotations

import pytest

from nlp.denoiser import denoise_english_text


def test_repairs_glued_delimiters_and_camelcase_prose() -> None:
    raw = "SoftwareEngineer experienced in Java,SpringBoot and Docker/Kubernetes;MachineLearning(Python)"
    denoised = denoise_english_text(raw)

    assert "Software Engineer" in denoised
    assert "Java , SpringBoot" in denoised
    assert "Docker / Kubernetes" in denoised
    assert "Machine Learning" in denoised
    assert "Python" in denoised


def test_preserves_technical_punctuation_and_brand_casing() -> None:
    raw = (
        "Built ASP.NET, .NET, C++, C#, Node.js, Next.js, CI/CD, and scikit-learn "
        "services with JavaScript, TypeScript, PostgreSQL, MySQL, GraphQL, FastAPI, PyTorch, TensorFlow."
    )
    denoised = denoise_english_text(raw)

    for token in (
        "ASP.NET",
        ".NET",
        "C++",
        "C#",
        "Node.js",
        "Next.js",
        "CI/CD",
        "scikit-learn",
        "JavaScript",
        "TypeScript",
        "PostgreSQL",
        "MySQL",
        "GraphQL",
        "FastAPI",
        "PyTorch",
        "TensorFlow",
    ):
        assert token in denoised


def test_strips_structured_pii_urls_emails_and_phones() -> None:
    raw = (
        "Contact: alice.dev@example.com | +84 909-123-456 | (415) 555-0199 | "
        "https://github.com/alice-dev | www.alice.dev\n"
        "Built Java backend services in 2025."
    )
    denoised = denoise_english_text(raw)

    assert "alice.dev@example.com" not in denoised
    assert "909-123-456" not in denoised
    assert "555-0199" not in denoised
    assert "https://github.com" not in denoised
    assert "www.alice.dev" not in denoised
    assert "Java backend services" in denoised


def test_normalizes_bullets_and_rejects_non_string() -> None:
    assert "Java" in denoise_english_text("• Java ▪ Spring Boot — Docker")
    with pytest.raises(TypeError, match="must be a string"):
        denoise_english_text(123)  # type: ignore[arg-type]


def test_splits_glued_periods_dashes_hashtags_and_digit_letter_boundaries() -> None:
    raw = (
        "1.ability 1.experience aws.experience java.experience sql.knowledge "
        "10springboot skills.- academic-------------------------------------------------- "
        "certification#li-eb1#li-remote operations.#cjcyber#lonewolf#lw#cjcyber "
        "board200872.16 GPA 3.85"
    )
    denoised = denoise_english_text(raw)

    assert "1 . ability" in denoised
    assert "1 . experience" in denoised
    assert "aws . experience" in denoised
    assert "java . experience" in denoised
    assert "sql . knowledge" in denoised
    assert "10 springboot" in denoised
    assert "skills ." in denoised
    assert "academic" in denoised
    assert "---" not in denoised
    assert "#li-eb1" not in denoised
    assert "#cjcyber" not in denoised
    assert "board" in denoised
    assert "200872" not in denoised
    # Decimals remain intact
    assert "3.85" in denoised


def test_preserves_plural_acronyms_and_catalog_brands() -> None:
    raw = (
        "Worked with REST APIs, SDKs, LLMs, URLs, KPIs, VMware, PowerShell, "
        "NumPy, OpenAI, LangChain, HuggingFace, iPhones, k8s, s3, ec2, html5, "
        "http/2, draw.io, F#, and 1password."
    )
    denoised = denoise_english_text(raw)

    for token in (
        "APIs",
        "SDKs",
        "LLMs",
        "URLs",
        "KPIs",
        "VMware",
        "PowerShell",
        "NumPy",
        "OpenAI",
        "LangChain",
        "HuggingFace",
        "iPhones",
        "k8s",
        "s3",
        "ec2",
        "html5",
        "http/2",
        "draw.io",
        "F#",
        "1password",
    ):
        assert token in denoised


def test_strips_glued_phones_dobs_passports_pins_and_req_ids() -> None:
    raw = (
        "9099039845address 7488305425contact 02111987male PIN-110008 "
        "Passport P0341970 K0030014 Req CREQ140771 CSCO11376898 ADV0004ZJ "
        "Java developer"
    )
    denoised = denoise_english_text(raw)

    for leaked in (
        "9099039845",
        "7488305425",
        "02111987",
        "110008",
        "P0341970",
        "K0030014",
        "CREQ140771",
        "CSCO11376898",
        "ADV0004ZJ",
    ):
        assert leaked not in denoised
    assert "address" in denoised
    assert "contact" in denoised
    assert "Java developer" in denoised


def test_repairs_mojibake_faux_bold_and_conservative_ligatures() -> None:
    raw = (
        "EEXXPPEERRIIEENNCCEE trackingÂ ï¼ Microsoft O fice, Sta f, Insta led, "
        "and opened a file in production."
    )
    denoised = denoise_english_text(raw)

    assert "EXPERIENCE" in denoised
    assert "EEXXPPEERRIIEENNCCEE" not in denoised
    assert "tracking" in denoised
    assert "Â" not in denoised
    assert "ï¼" not in denoised
    assert "Microsoft Office" in denoised
    assert "Staff" in denoised
    assert "Installed" in denoised
    # Conservative ligature rule must never corrupt ordinary English "a file"
    assert "a file" in denoised
