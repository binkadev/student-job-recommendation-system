package com.tttn.jobrecommendation.infrastructure.ai.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

public record AiIndexedRecommendationRequest(
        UUID requestId,
        String expectedIndexVersion,
        AiRecommendationV3Request.CvInput cv,
        List<Long> indexedJobIds,
        List<AiRecommendationV3Request.JobInput> deltaJobs,
        BigDecimal threshold,
        Integer limit
) {
    @JsonAnySetter
    public void rejectUnknownField(String fieldName, Object value) {
        throw new IllegalArgumentException("Unsupported field: " + fieldName);
    }
}
