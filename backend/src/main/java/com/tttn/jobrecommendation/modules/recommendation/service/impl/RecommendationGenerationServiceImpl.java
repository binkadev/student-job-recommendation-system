package com.tttn.jobrecommendation.modules.recommendation.service.impl;

import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.infrastructure.ai.client.AiServiceClient;
import com.tttn.jobrecommendation.infrastructure.ai.config.RecommendationCorpusProperties;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiIndexedRecommendationRequest;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobIndexManifestResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Response;
import com.tttn.jobrecommendation.infrastructure.ai.exception.AiIndexVersionMismatchException;
import com.tttn.jobrecommendation.modules.recommendation.dto.request.GenerateRecommendationRequest;
import com.tttn.jobrecommendation.modules.recommendation.dto.response.RecommendationRunDetailResponse;
import com.tttn.jobrecommendation.modules.recommendation.service.RecommendationGenerationService;
import com.tttn.jobrecommendation.modules.recommendation.service.RecommendationQueryService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

@Service
public class RecommendationGenerationServiceImpl implements RecommendationGenerationService {

    private final RecommendationTransactionService transactionService;
    private final AiServiceClient aiServiceClient;
    private final AiRecommendationV3ResponseValidator responseValidator;
    private final RecommendationQueryService recommendationQueryService;
    private final JobIndexManifestCache manifestCache;
    private final RecommendationCorpusProperties corpusProperties;

    @Autowired
    public RecommendationGenerationServiceImpl(
            RecommendationTransactionService transactionService,
            AiServiceClient aiServiceClient,
            AiRecommendationV3ResponseValidator responseValidator,
            RecommendationQueryService recommendationQueryService,
            JobIndexManifestCache manifestCache,
            RecommendationCorpusProperties corpusProperties
    ) {
        this.transactionService = transactionService;
        this.aiServiceClient = aiServiceClient;
        this.responseValidator = responseValidator;
        this.recommendationQueryService = recommendationQueryService;
        this.manifestCache = manifestCache;
        this.corpusProperties = corpusProperties;
    }

    RecommendationGenerationServiceImpl(
            RecommendationTransactionService transactionService,
            AiServiceClient aiServiceClient,
            AiRecommendationV3ResponseValidator responseValidator,
            RecommendationQueryService recommendationQueryService
    ) {
        this(transactionService, aiServiceClient, responseValidator, recommendationQueryService, null, null);
    }

    @Override
    public RecommendationRunDetailResponse generate(Long userId, GenerateRecommendationRequest request) {
        boolean tryIndexed = manifestCache != null
                && corpusProperties != null
                && corpusProperties.isIndexedEnabled();

        if (tryIndexed) {
            AiJobIndexManifestResponse manifest = manifestCache.getManifest(false);
            if (manifest != null && manifest.available()) {
                return generateWithIndexedSupport(userId, request, manifest);
            }
        }
        return generateLegacy(userId, request);
    }

    private RecommendationRunDetailResponse generateWithIndexedSupport(
            Long userId,
            GenerateRecommendationRequest request,
            AiJobIndexManifestResponse manifest
    ) {
        RecommendationTransactionService.IndexedOrLegacyRunContext context =
                transactionService.createProcessingRunIndexedOrLegacy(userId, request, manifest);

        if (!context.indexed()) {
            return executeLegacyContext(userId, context.legacyContext());
        }

        try {
            AiIndexedRecommendationRequest aiRequest = context.indexedRequest();
            Set<Long> eligibleJobIds = context.eligibleJobIds();
            ValidatedRecommendationV3Response validated;

            if (aiRequest.indexedJobIds().isEmpty() && aiRequest.deltaJobs().isEmpty()) {
                validated = new ValidatedRecommendationV3Response(
                        RecommendationV3Contract.ALGORITHM,
                        RecommendationV3Contract.ALGORITHM_VERSION,
                        List.of()
                );
            } else {
                IndexedExecutionResult execution = executeIndexedWithSingleRetry(context, aiRequest, eligibleJobIds);
                AiRecommendationV3Response response = execution.response();
                Set<Long> activeEligibleIds = execution.eligibleJobIds();

                if (response == null || response.results() == null) {
                    throw new AppException(ErrorCode.AI_SERVICE_INVALID_RESPONSE);
                }
                List<Long> returnedJobIds = response.results().stream()
                        .map(AiRecommendationV3Response.Result::jobId)
                        .toList();
                for (Long returnedId : returnedJobIds) {
                    if (returnedId == null || !activeEligibleIds.contains(returnedId)) {
                        throw new AppException(ErrorCode.AI_SERVICE_INVALID_RESPONSE);
                    }
                }
                Map<Long, List<String>> returnedJobSkills =
                        transactionService.loadCanonicalSkillsForReturnedJobs(returnedJobIds);

                validated = responseValidator.validate(
                        execution.requestId(),
                        context.cvCanonicalSkills(),
                        returnedJobSkills,
                        aiRequest.threshold(),
                        aiRequest.limit(),
                        response
                );
            }
            transactionService.completeSuccessV3(context.runId(), validated);
            return recommendationQueryService.getMyRecommendationRun(userId, context.runId());
        } catch (RuntimeException exception) {
            transactionService.markFailed(context.runId(), exception);
            if (exception instanceof AppException appException) {
                throw appException;
            }
            throw new AppException(ErrorCode.RECOMMENDATION_GENERATION_FAILED);
        }
    }

    private IndexedExecutionResult executeIndexedWithSingleRetry(
            RecommendationTransactionService.IndexedOrLegacyRunContext context,
            AiIndexedRecommendationRequest initialRequest,
            Set<Long> initialEligibleJobIds
    ) {
        try {
            AiRecommendationV3Response response = aiServiceClient.recommendIndexed(initialRequest);
            return new IndexedExecutionResult(initialRequest.requestId(), response, initialEligibleJobIds);
        } catch (AiIndexVersionMismatchException mismatch) {
            manifestCache.invalidateIfVersionMatches(initialRequest.expectedIndexVersion());
            AiJobIndexManifestResponse refreshed = manifestCache.getManifest(true);
            if (refreshed == null || !refreshed.available()) {
                throw new AppException(ErrorCode.AI_SERVICE_UNAVAILABLE);
            }
            EligibleJobCorpusV3Builder.IndexedCorpusPlan plan =
                    transactionService.repartitionForIndexedRetry(context.snapshotDate(), refreshed);
            if (!plan.useIndexed()) {
                throw new AppException(ErrorCode.AI_SERVICE_UNAVAILABLE);
            }
            UUID retryRequestId = UUID.randomUUID();
            AiIndexedRecommendationRequest retryRequest = new AiIndexedRecommendationRequest(
                    retryRequestId,
                    plan.indexVersion(),
                    initialRequest.cv(),
                    plan.indexedJobIds(),
                    plan.deltaJobs(),
                    initialRequest.threshold(),
                    initialRequest.limit()
            );
            try {
                AiRecommendationV3Response response = aiServiceClient.recommendIndexed(retryRequest);
                return new IndexedExecutionResult(retryRequestId, response, plan.eligibleJobIds());
            } catch (AiIndexVersionMismatchException secondMismatch) {
                throw new AppException(ErrorCode.AI_SERVICE_UNAVAILABLE);
            }
        }
    }

    private RecommendationRunDetailResponse generateLegacy(Long userId, GenerateRecommendationRequest request) {
        RecommendationGenerationV3Context context = transactionService.createProcessingRunV3(userId, request);
        return executeLegacyContext(userId, context);
    }

    private RecommendationRunDetailResponse executeLegacyContext(
            Long userId,
            RecommendationGenerationV3Context context
    ) {
        try {
            ValidatedRecommendationV3Response validated;
            if (context.request().jobs().isEmpty()) {
                validated = new ValidatedRecommendationV3Response(
                        RecommendationV3Contract.ALGORITHM, RecommendationV3Contract.ALGORITHM_VERSION, List.of());
            } else {
                AiRecommendationV3Response response = aiServiceClient.recommendV3(context.request());
                validated = responseValidator.validate(
                        context.request().requestId(),
                        context.cvCanonicalSkills(),
                        context.jobSkillsById(),
                        context.request().threshold(),
                        context.request().limit(),
                        response
                );
            }
            transactionService.completeSuccessV3(context.runId(), validated);
            return recommendationQueryService.getMyRecommendationRun(userId, context.runId());
        } catch (RuntimeException exception) {
            transactionService.markFailed(context.runId(), exception);
            if (exception instanceof AppException appException) {
                throw appException;
            }
            throw new AppException(ErrorCode.RECOMMENDATION_GENERATION_FAILED);
        }
    }

    private record IndexedExecutionResult(
            UUID requestId,
            AiRecommendationV3Response response,
            Set<Long> eligibleJobIds
    ) {
    }
}
