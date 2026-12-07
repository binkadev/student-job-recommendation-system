package com.tttn.jobrecommendation.infrastructure.ai.dto;

import com.fasterxml.jackson.annotation.JsonAnySetter;

import java.util.List;
import java.util.Map;

public record AiJobIndexManifestResponse(
        boolean available,
        String indexVersion,
        String tfidfModelVersion,
        String processingVersion,
        int jobCount,
        Map<String, List<String>> entries
) {
    @JsonAnySetter
    public void rejectUnknownField(String fieldName, Object value) {
        throw new IllegalArgumentException("Unsupported field: " + fieldName);
    }
}
