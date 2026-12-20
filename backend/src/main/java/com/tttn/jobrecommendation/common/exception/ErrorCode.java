package com.tttn.jobrecommendation.common.exception;

import org.springframework.http.HttpStatus;

public enum ErrorCode {
    JOB_SKILLS_REQUIRED("JOB_SKILLS_REQUIRED", "Add at least one skill before submitting the job", HttpStatus.BAD_REQUEST),
    JOB_SKILL_VOCABULARY_PENDING("JOB_SKILL_VOCABULARY_PENDING", "The job has a skill outside the AI vocabulary", HttpStatus.CONFLICT),
    RECRUITMENT_STATE_CONFLICT("RECRUITMENT_STATE_CONFLICT", "State changed; reload before responding", HttpStatus.CONFLICT),
    INVITATION_ALREADY_PENDING("INVITATION_ALREADY_PENDING", "An invitation is already pending", HttpStatus.CONFLICT),
    REPORT_EXPORT_LIMIT_EXCEEDED("REPORT_EXPORT_LIMIT_EXCEEDED", "Report exceeds export row limit; narrow filters", HttpStatus.UNPROCESSABLE_ENTITY),
    SAVED_CANDIDATE_REVISION_CONFLICT("SAVED_CANDIDATE_REVISION_CONFLICT", "Note changed; reload and compare before saving", HttpStatus.CONFLICT),
    BAD_REQUEST("BAD_REQUEST", "Bad request", HttpStatus.BAD_REQUEST),
    VALIDATION_ERROR("VALIDATION_ERROR", "Validation error", HttpStatus.BAD_REQUEST),
    PROFILE_REVISION_CONFLICT("PROFILE_REVISION_CONFLICT", "Profile changed; reload and compare before saving", HttpStatus.CONFLICT),
    PROFILE_REVISION_REQUIRED("PROFILE_REVISION_REQUIRED", "A profile revision precondition is required", HttpStatus.PRECONDITION_REQUIRED),
    UPLOAD_TOO_LARGE("UPLOAD_TOO_LARGE", "Uploaded file or request exceeds the size limit", HttpStatus.PAYLOAD_TOO_LARGE),
    UNAUTHORIZED("UNAUTHORIZED", "Authentication is required", HttpStatus.UNAUTHORIZED),
    INVALID_CREDENTIALS("INVALID_CREDENTIALS", "Invalid email or password", HttpStatus.UNAUTHORIZED),
    ACCESS_DENIED("ACCESS_DENIED", "Access denied", HttpStatus.FORBIDDEN),
    ACCOUNT_DISABLED("ACCOUNT_DISABLED", "Account is not active", HttpStatus.FORBIDDEN),
    EMAIL_ALREADY_EXISTS("EMAIL_ALREADY_EXISTS", "Email already exists", HttpStatus.CONFLICT),
    FEATURE_NOT_SUPPORTED(
            "FEATURE_NOT_SUPPORTED",
            "Feature is not supported",
            HttpStatus.NOT_IMPLEMENTED
    ),
    CV_IN_USE("CV_IN_USE", "CV file is in use", HttpStatus.CONFLICT),
    APPLICATION_ALREADY_ACTIVE(
            "APPLICATION_ALREADY_ACTIVE",
            "An active application already exists for this job",
            HttpStatus.CONFLICT
    ),
    CV_ANALYSIS_NOT_READY(
            "CV_ANALYSIS_NOT_READY",
            "CV analysis is not ready",
            HttpStatus.CONFLICT
    ),
    CV_ANALYSIS_FAILED(
            "CV_ANALYSIS_FAILED",
            "CV analysis failed",
            HttpStatus.BAD_GATEWAY
    ),
    AI_SERVICE_UNAVAILABLE(
            "AI_SERVICE_UNAVAILABLE",
            "AI service is unavailable",
            HttpStatus.SERVICE_UNAVAILABLE
    ),
    AI_SERVICE_TIMEOUT(
            "AI_SERVICE_TIMEOUT",
            "AI service request timed out",
            HttpStatus.GATEWAY_TIMEOUT
    ),
    AI_SERVICE_INVALID_RESPONSE(
            "AI_SERVICE_INVALID_RESPONSE",
            "AI service returned an invalid response",
            HttpStatus.BAD_GATEWAY
    ),
    CV_UNSUPPORTED_LANGUAGE(
            "CV_UNSUPPORTED_LANGUAGE",
            "Only English CVs are supported for AI analysis",
            HttpStatus.UNPROCESSABLE_ENTITY
    ),
    CANDIDATE_RANKING_ALREADY_PROCESSING(
            "CANDIDATE_RANKING_ALREADY_PROCESSING",
            "Candidate ranking is already processing",
            HttpStatus.CONFLICT
    ),
    CANDIDATE_RANKING_CAPACITY_EXCEEDED(
            "CANDIDATE_RANKING_CAPACITY_EXCEEDED",
            "Candidate ranking capacity exceeded",
            HttpStatus.SERVICE_UNAVAILABLE
    ),
    CANDIDATE_RANKING_GENERATION_FAILED(
            "CANDIDATE_RANKING_GENERATION_FAILED",
            "Candidate ranking generation failed",
            HttpStatus.BAD_GATEWAY
    ),
    CANDIDATE_RANKING_RUN_NOT_FOUND(
            "CANDIDATE_RANKING_RUN_NOT_FOUND",
            "Candidate ranking run not found",
            HttpStatus.NOT_FOUND
    ),
    RECOMMENDATION_RUN_NOT_FOUND(
            "RECOMMENDATION_RUN_NOT_FOUND",
            "Recommendation run not found",
            HttpStatus.NOT_FOUND
    ),
    RECOMMENDATION_GENERATION_FAILED(
            "RECOMMENDATION_GENERATION_FAILED",
            "Recommendation generation failed",
            HttpStatus.BAD_GATEWAY
    ),
    RECOMMENDATION_ALREADY_PROCESSING(
            "RECOMMENDATION_ALREADY_PROCESSING",
            "Recommendation generation is already processing",
            HttpStatus.CONFLICT
    ),
    SAVED_CANDIDATE_ALREADY_EXISTS(
            "SAVED_CANDIDATE_ALREADY_EXISTS",
            "Candidate is already saved",
            HttpStatus.CONFLICT
    ),
    SAVED_CANDIDATE_NOT_FOUND(
            "SAVED_CANDIDATE_NOT_FOUND",
            "Saved candidate not found",
            HttpStatus.NOT_FOUND
    ),
    SAVED_SEARCH_ALREADY_EXISTS(
            "SAVED_SEARCH_ALREADY_EXISTS",
            "A saved search with this name already exists",
            HttpStatus.CONFLICT
    ),
    SAVED_SEARCH_NOT_FOUND(
            "SAVED_SEARCH_NOT_FOUND",
            "Saved search not found",
            HttpStatus.NOT_FOUND
    ),
    INVALID_CURRENT_PASSWORD(
            "INVALID_CURRENT_PASSWORD",
            "Current password is incorrect",
            HttpStatus.BAD_REQUEST
    ),
    SETTINGS_REVISION_REQUIRED("SETTINGS_REVISION_REQUIRED", "A captured settings If-Match ETag is required", HttpStatus.PRECONDITION_REQUIRED),
    SETTINGS_REVISION_CONFLICT("SETTINGS_REVISION_CONFLICT", "Settings changed; read the current values and review your draft", HttpStatus.CONFLICT),
    RESOURCE_NOT_FOUND("RESOURCE_NOT_FOUND", "Resource not found", HttpStatus.NOT_FOUND),
    INTERNAL_SERVER_ERROR("INTERNAL_SERVER_ERROR", "Internal server error", HttpStatus.INTERNAL_SERVER_ERROR);

    private final String code;
    private final String defaultMessage;
    private final HttpStatus httpStatus;

    ErrorCode(String code, String defaultMessage, HttpStatus httpStatus) {
        this.code = code;
        this.defaultMessage = defaultMessage;
        this.httpStatus = httpStatus;
    }

    public String getCode() {
        return code;
    }

    public String getDefaultMessage() {
        return defaultMessage;
    }

    public HttpStatus getHttpStatus() {
        return httpStatus;
    }
}
