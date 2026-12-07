package com.tttn.jobrecommendation.infrastructure.ai.config;

import jakarta.validation.constraints.Positive;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.validation.annotation.Validated;

@Validated
@ConfigurationProperties(prefix = "app.recommendation")
public class RecommendationCorpusProperties {

    @Positive
    private int maxCandidateJobs = 500;

    private boolean indexedEnabled = true;

    @Positive
    private long manifestCacheTtlSeconds = 600L;

    public int getMaxCandidateJobs() {
        return maxCandidateJobs;
    }

    public void setMaxCandidateJobs(int maxCandidateJobs) {
        this.maxCandidateJobs = maxCandidateJobs;
    }

    public boolean isIndexedEnabled() {
        return indexedEnabled;
    }

    public void setIndexedEnabled(boolean indexedEnabled) {
        this.indexedEnabled = indexedEnabled;
    }

    public long getManifestCacheTtlSeconds() {
        return manifestCacheTtlSeconds;
    }

    public void setManifestCacheTtlSeconds(long manifestCacheTtlSeconds) {
        this.manifestCacheTtlSeconds = manifestCacheTtlSeconds;
    }
}
