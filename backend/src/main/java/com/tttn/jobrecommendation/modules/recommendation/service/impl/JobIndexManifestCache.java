package com.tttn.jobrecommendation.modules.recommendation.service.impl;

import com.tttn.jobrecommendation.infrastructure.ai.client.AiServiceClient;
import com.tttn.jobrecommendation.infrastructure.ai.config.RecommendationCorpusProperties;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobIndexManifestResponse;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.Clock;
import java.util.Objects;
import java.util.concurrent.locks.ReentrantLock;

/**
 * In-memory cache for AI-Service's CSR Job Index manifest (default TTL: 600s / 10 min)
 * with immediate invalidation on 409 INDEX_VERSION_MISMATCH.
 */
@Component
@Slf4j
class JobIndexManifestCache {

    private final AiServiceClient aiServiceClient;
    private final RecommendationCorpusProperties properties;
    private final Clock clock;
    private final ReentrantLock refreshLock = new ReentrantLock();

    private volatile CachedManifest cached;

    @org.springframework.beans.factory.annotation.Autowired
    JobIndexManifestCache(AiServiceClient aiServiceClient, RecommendationCorpusProperties properties) {
        this(aiServiceClient, properties, Clock.systemUTC());
    }

    JobIndexManifestCache(
            AiServiceClient aiServiceClient,
            RecommendationCorpusProperties properties,
            Clock clock
    ) {
        this.aiServiceClient = aiServiceClient;
        this.properties = properties;
        this.clock = clock;
    }

    AiJobIndexManifestResponse getManifest(boolean forceRefresh) {
        long nowMs = clock.millis();
        long ttlMs = Math.max(1L, properties.getManifestCacheTtlSeconds()) * 1_000L;
        CachedManifest current = this.cached;
        if (!forceRefresh && current != null && (nowMs - current.fetchedAtMs) < ttlMs) {
            return current.manifest;
        }

        refreshLock.lock();
        try {
            nowMs = clock.millis();
            current = this.cached;
            if (!forceRefresh && current != null && (nowMs - current.fetchedAtMs) < ttlMs) {
                return current.manifest;
            }
            AiJobIndexManifestResponse fetched = aiServiceClient.getJobIndexManifest();
            if (fetched == null || !fetched.available() || !StringUtils.hasText(fetched.indexVersion())) {
                this.cached = new CachedManifest(null, nowMs);
                return null;
            }
            this.cached = new CachedManifest(fetched, nowMs);
            return fetched;
        } catch (RuntimeException exception) {
            log.warn("Failed to fetch AI job index manifest; falling back to legacy recommendation path: {}",
                    exception.getClass().getSimpleName());
            return null;
        } finally {
            refreshLock.unlock();
        }
    }

    void invalidateIfVersionMatches(String staleIndexVersion) {
        if (staleIndexVersion == null) {
            return;
        }
        CachedManifest current = this.cached;
        if (current != null && current.manifest != null
                && Objects.equals(staleIndexVersion, current.manifest.indexVersion())) {
            refreshLock.lock();
            try {
                CachedManifest inside = this.cached;
                if (inside != null && inside.manifest != null
                        && Objects.equals(staleIndexVersion, inside.manifest.indexVersion())) {
                    this.cached = null;
                }
            } finally {
                refreshLock.unlock();
            }
        }
    }

    private record CachedManifest(AiJobIndexManifestResponse manifest, long fetchedAtMs) {
    }
}
