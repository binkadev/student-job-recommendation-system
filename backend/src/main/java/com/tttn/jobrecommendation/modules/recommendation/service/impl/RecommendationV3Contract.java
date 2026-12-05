package com.tttn.jobrecommendation.modules.recommendation.service.impl;

import com.tttn.jobrecommendation.infrastructure.ai.job.JobTextContentHasher;

final class RecommendationV3Contract {

    static final String ALGORITHM = "tfidf-cosine-hybrid";
    static final String ALGORITHM_VERSION = "english-global-idf-recommendation-v2";
    static final String PROCESSING_VERSION = JobTextContentHasher.PROCESSING_VERSION;

    private RecommendationV3Contract() {
    }
}
