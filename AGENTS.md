# AGENTS.md

## Project

Student Job Recommendation System for IT students using Content-Based Filtering, English CV processing, TF-IDF, Cosine Similarity, and canonical skill matching.

## Source of Truth

- The canonical integration branch is `master`.
- New work must start from the latest `master` and return through a reviewed pull request.
- Do not use legacy branches such as `THI`, `Bao_RECOMMENDATION_Error`, `Bao_RECOMMENDATION_v2`, or similarly named personal branches as the source of domain behavior.
- A legacy branch may only be consulted for historical context, and every reused change must be reviewed against the current `master` contracts, migrations, and tests.

## Current Release Contract

The historical V3 migration and bilingual/65:35 documents are not the contract of current master. Read `docs/final-contract.md` and the current source and tests. Preserve the published V28 English CV pipeline, Global-IDF, snapshots, canonical skill mapping, and the 50:50 PRIMARY scoring and skill-only FALLBACK semantics. Do not change AI models or scoring without a reviewed change.

## Current Repository Scope

The repository currently contains:

- Frontend UI source under `frontend/`
- Spring Boot backend
- Stateless FastAPI AI Service
- PostgreSQL and Flyway migrations
- Backend and AI automated tests
- Performance tooling and benchmark evidence
- API and integration documentation

Frontend is integrated with Backend for verified flows. Validate specific claims against current source and end-to-end evidence; do not assume every feature has been verified.

## Current Architecture

### Backend responsibilities

The Spring Boot backend is the system of record. It owns:

- JWT authentication and role authorization
- Student, company, job, application, CV, notification, and saved-item business rules
- PostgreSQL persistence and Flyway migrations
- CV and application ownership checks
- Eligible-job filtering
- AI request orchestration and response validation
- Transaction boundaries
- Recommendation run state, ranking, and persistence
- Public API response and error contracts

### AI Service responsibilities

The FastAPI AI Service is stateless computation. It owns:

- PDF and DOCX text extraction
- English CV language detection and preprocessing
- Canonical skill extraction and alias mapping
- Same-language TF-IDF and Cosine Similarity
- Cross-language skill-only matching
- Deterministic recommendation explanations

The AI Service must not receive user JWTs, access the application database, or own public ranking persistence.

## Current AI Contract

The current internal endpoints and exact version metadata are documented in `docs/final-contract.md`. CV analysis requires a valid English CV and persists the READY snapshot used by recommendation and ranking. With declared job skills, PRIMARY uses `0.5 * textScore + 0.5 * skillScore`; without skills it uses textScore. FALLBACK uses skillScore and has null textScore and overallScore. Do not compare the two tiers as one calibrated scale. Backend validates, orders, ranks and persists results; Student uses a shared result limit, while Company ranks and limits tiers separately. Vocabulary publication is required before a newly created unsupported skill can be published on a job.

## Tech Stack

### Backend

- Java 21
- Spring Boot 3.5.x
- Maven
- PostgreSQL 17
- Spring Data JPA / Hibernate
- Spring Security + JWT
- Flyway
- Swagger/OpenAPI
- Testcontainers

### AI Service

- Python 3.11
- FastAPI
- Pydantic V2
- scikit-learn
- spaCy
- pdfplumber
- python-docx
- pytest

## Backend Package

Base package:

```text
com.tttn.jobrecommendation
```

Backend source root:

```text
backend/src/main/java/com/tttn/jobrecommendation
```

Modules follow the existing structure:

- `controller/`
- `service/`
- `service/impl/` or a `ServiceImpl` class
- `repository/`
- `entity/`
- `dto/request/`
- `dto/response/`
- `mapper/`

Do not rename established packages or move modules without an explicit architecture decision.

## General Rules

1. Do not change unrelated modules.
2. Do not introduce a dependency without explaining its purpose and locking its version where required.
3. Do not modify an already released Flyway migration. Add a new migration.
4. Do not use Hibernate `ddl-auto=create` or `create-drop` in committed runtime configuration.
5. Do not expose password hashes, internal storage paths, stored filenames, or private user data.
6. Do not hard-delete protected business data unless the established domain explicitly allows deletion.
7. All JSON APIs use `ApiResponse<T>` except successful raw CV file streaming responses.
8. All request DTOs use Jakarta validation where appropriate.
9. Company operations must remain scoped to the authenticated company.
10. Student operations must remain scoped to the authenticated student.
11. A student may reapply only when no PENDING/REVIEWED/ACCEPTED application exists and the latest application (applied_at DESC, id DESC) is REJECTED; reapplication creates a new PENDING history row. Latest WITHDRAWN blocks reapplication. Job eligibility and CV ownership checks still apply.
12. Saved Candidate uniqueness is `company_id + student_id`; `application_id` records the source application and does not redefine the domain as Saved Application.
13. Only one CV may be active for a student.
14. Recommendation generation may use only the selected CV's persisted READY analysis snapshot.
15. External AI calls must not run while holding a database transaction open.
16. Backend must reject malformed or semantically invalid AI responses before persistence.
17. Keep V1 compatibility behavior isolated from V2 behavior.
18. Keep documentation synchronized with executable behavior.
19. Verify frontend integration and error handling with current API contracts and runtime evidence.

## API Response Format

Success:

```json
{
  "success": true,
  "message": "Success",
  "errorCode": null,
  "data": {}
}
```

Error:

```json
{
  "success": false,
  "message": "Error message",
  "errorCode": "ERROR_CODE",
  "data": null
}
```

Pagination data:

```json
{
  "items": [],
  "page": 1,
  "size": 10,
  "totalItems": 100,
  "totalPages": 10
}
```

Page numbers are 1-based in public API responses.

## Security Rules

Public endpoints include:

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/public/companies/**`
- `GET /api/public/jobs/**`
- `GET /api/public/statistics`
- `/swagger-ui/**`
- `/v3/api-docs/**`

All other public backend APIs require authentication unless explicitly documented.

Roles:

- `STUDENT`: manage own profile, skills, CVs, saved jobs, saved searches, applications, notifications, and recommendations
- `COMPANY`: manage own company profile, jobs, applications, saved candidates, and notification settings
- `ADMIN`: manage system users, companies, jobs, applications, and skills according to existing endpoint rules

Company verification and Job moderation follow [the policy](docs/datn/company-job-moderation-policy.md): COMPANY registration creates PENDING; only Admin verifies/blocks Company. Any Company can save DRAFT; VERIFIED is required for PENDING_APPROVAL and ACTIVE. Admin may review PENDING_APPROVAL into ACTIVE/REJECTED; the V28 automatic moderation pilot is disabled by default and may approve only eligible configured jobs through the authoritative Backend logic. Content edits require DRAFT for both Company and Admin; reopening requires draft and review again. Wrong role/ownership is 403, unsupported edges 400. Do not cascade status changes to existing Jobs when Company verification changes; visibility requires VERIFIED. Keep moderation authoritative in Backend and E2E setup on valid Admin APIs.

Application status mutation locks the Application row before ownership/state checks and writes in the same transaction. Preserve STUDENT PENDING→WITHDRAWN only, Company/Admin PENDING→REVIEWED and PENDING/REVIEWED→ACCEPTED/REJECTED, terminal/no-op rejection400 and foreign mutation403. Latest WITHDRAWN must never be reset to make a fixture reusable. Frontend must preserve confirmed application state on failure, treat unknown as unverified and isolate sessions; cross-tab signals only invalidate/refetch. See [lifecycle evidence](docs/datn/student-application-lifecycle-results.md).

Student profile edits use `/api/students/me/profile-aggregate`, one transaction and the persisted Student profile revision (V19). All three legacy PUTs (`/students/me`, `/students/me/profile`, `/students/me/skills`) require the captured `If-Match` ETag: missing 428, stale 409. Every successful aggregate/legacy mutation increments once; rollback also rolls back the revision and new custom skills. Never fetch a fresh revision to overwrite an old draft or auto-retry a conflict. Aggregate manualSkills replaces only MANUAL rows; retain non-MANUAL confirmed rows and all CV analysis snapshots. See [API/design/evidence](docs/datn/student-profile-atomic-save-results.md).

## Database Rules

Company Job management uses `GET /api/companies/me/jobs`: JWT-derived ownership, database filtering/counting/pagination, fixed `createdAt DESC, id DESC`, page size 1–100 and no total-result cap. Reject client ownership/sort parameters. PENDING/BLOCKED Companies can read their own Jobs; moderation gates still control writes/public visibility. Do not replace management with the mixed-scope generic `/jobs` discovery list or client filtering after LIMIT. See [evidence](docs/datn/company-jobs-pagination-b06-results.md).

- Use PostgreSQL.
- Use existing BIGSERIAL identifiers and VARCHAR-backed enums unless a new reviewed design changes them.
- Business tables use `created_at` and `updated_at` where established.
- Use status transitions instead of destructive deletion for protected business records.
- Add indexes for verified query patterns, not speculatively.
- Preserve established unique constraints, including:
  - `users.email`
  - `students.user_id`
  - `companies.user_id`
  - `student_profiles.student_id`
  - `applications(student_id, job_id)` only where status is `PENDING`, `REVIEWED`, or `ACCEPTED` (V18 partial unique index; no lifetime uniqueness)
  - `saved_jobs(student_id, job_id)`
  - `saved_candidates(company_id, student_id)`
  - `student_skills(student_id, skill_id)`
  - `job_skills(job_id, skill_id)`

## Verification Before Finishing

Backend fast tests:

```bash
cd backend
./mvnw -B -ntp test
```

Backend full PostgreSQL integration lifecycle:

```bash
cd backend
./mvnw -B -ntp clean verify
```

AI Service environment and tests:

```bash
cd ai-service
python -m pip install --require-hashes -r requirements.lock
python -m pip check
python -m pytest
```

Also verify:

- no unrelated file changes
- no broken imports
- no missing migration
- no secret or local environment file committed
- AI metadata and language claims match the current released implementation
- documentation matches the current contract and limitations
- frontend integration claims are supported by current runtime evidence
