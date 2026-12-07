package com.tttn.jobrecommendation.infrastructure.ai.client;

import com.tttn.jobrecommendation.infrastructure.ai.dto.AiCandidateRankingV3Request;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiCandidateRankingV3Response;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiCvParseResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiIndexedRecommendationRequest;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobIndexManifestResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobPreprocessRequest;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobPreprocessResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Request;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Response;
import org.springframework.core.io.Resource;
import org.springframework.http.MediaType;

public interface AiServiceClient {

    AiCvParseResponse parseCv(Resource resource, String fileName, MediaType contentType);

    AiRecommendationV3Response recommendV3(AiRecommendationV3Request request);

    default AiJobIndexManifestResponse getJobIndexManifest() {
        return new AiJobIndexManifestResponse(false, null, null, null, 0, java.util.Map.of());
    }

    default AiRecommendationV3Response recommendIndexed(AiIndexedRecommendationRequest request) {
        throw new UnsupportedOperationException("Indexed recommendation is not supported by this client");
    }

    AiCandidateRankingV3Response rankCandidatesV3(
            AiCandidateRankingV3Request request,
            String transportRequestId
    );

    AiJobPreprocessResponse preprocessJobs(AiJobPreprocessRequest request);
}
