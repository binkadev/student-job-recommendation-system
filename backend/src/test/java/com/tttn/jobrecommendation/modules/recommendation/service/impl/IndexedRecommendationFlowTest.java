package com.tttn.jobrecommendation.modules.recommendation.service.impl;

import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.JobStatus;
import com.tttn.jobrecommendation.common.enums.RecommendationRankingTier;
import com.tttn.jobrecommendation.common.enums.RecommendationScoringStrategy;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.infrastructure.ai.client.AiServiceClient;
import com.tttn.jobrecommendation.infrastructure.ai.config.RecommendationCorpusProperties;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiIndexedRecommendationRequest;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobIndexManifestResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Request;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Response;
import com.tttn.jobrecommendation.infrastructure.ai.exception.AiIndexVersionMismatchException;
import com.tttn.jobrecommendation.infrastructure.ai.job.JobTextContentHasher;
import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.job.entity.Job;
import com.tttn.jobrecommendation.modules.job.entity.JobSkill;
import com.tttn.jobrecommendation.modules.job.repository.JobRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobSkillRepository;
import com.tttn.jobrecommendation.modules.recommendation.dto.request.GenerateRecommendationRequest;
import com.tttn.jobrecommendation.modules.recommendation.dto.response.RecommendationRunDetailResponse;
import com.tttn.jobrecommendation.modules.recommendation.service.RecommendationQueryService;
import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class IndexedRecommendationFlowTest {

    @Test
    void manifestCacheRespectsTenMinuteTtlAndImmediateInvalidation() {
        AiServiceClient aiClient = mock(AiServiceClient.class);
        RecommendationCorpusProperties props = new RecommendationCorpusProperties();
        assertThat(props.getManifestCacheTtlSeconds()).isEqualTo(600L);

        AiJobIndexManifestResponse v1 = new AiJobIndexManifestResponse(
                true, "job-index-v1", "tfidf-v1", JobTextContentHasher.PROCESSING_VERSION, 1,
                Map.of("10", List.of("c10", "s10"))
        );
        AiJobIndexManifestResponse v2 = new AiJobIndexManifestResponse(
                true, "job-index-v2", "tfidf-v2", JobTextContentHasher.PROCESSING_VERSION, 2,
                Map.of("10", List.of("c10", "s10"), "11", List.of("c11", "s11"))
        );
        when(aiClient.getJobIndexManifest()).thenReturn(v1, v2);

        Clock fixedClock = Clock.fixed(Instant.parse("2026-05-01T00:00:00Z"), ZoneOffset.UTC);
        JobIndexManifestCache cache = new JobIndexManifestCache(aiClient, props, fixedClock);

        assertThat(cache.getManifest(false)).isSameAs(v1);
        assertThat(cache.getManifest(false)).isSameAs(v1);
        verify(aiClient, times(1)).getJobIndexManifest();

        cache.invalidateIfVersionMatches("job-index-v1");
        assertThat(cache.getManifest(false)).isSameAs(v2);
        verify(aiClient, times(2)).getJobIndexManifest();
    }

    @Test
    void prepareIndexedCorpusRoutesMatchingHashesToIndexAndNullSkillsHashToDelta() {
        JobRepository jobs = mock(JobRepository.class);
        JobSkillRepository jobSkills = mock(JobSkillRepository.class);
        RecommendationCorpusProperties props = new RecommendationCorpusProperties();
        LocalDate today = LocalDate.of(2026, 5, 1);

        JobRepository.EligibleJobIndexRow matchedRow = indexRow(10L, "c10", "s10");
        JobRepository.EligibleJobIndexRow nullSkillsHashRow = indexRow(11L, "c11", null);
        when(jobs.findEligibleIndexMetadata(JobStatus.ACTIVE, CompanyStatus.VERIFIED, today))
                .thenReturn(List.of(matchedRow, nullSkillsHashRow));

        Job deltaJob = Job.builder().id(11L).title("Java Dev").description("APIs").build();
        when(jobs.findWithCompanyByIdIn(List.of(11L))).thenReturn(List.of(deltaJob));
        when(jobSkills.findByJobIdInOrderByJobIdAscIdAsc(List.of(11L))).thenReturn(List.of(
                JobSkill.builder().job(deltaJob).skill(Skill.builder().name("Java").normalizedName("java").build()).build()
        ));

        AiJobIndexManifestResponse manifest = new AiJobIndexManifestResponse(
                true, "job-index-v1", "tfidf-v1", JobTextContentHasher.PROCESSING_VERSION, 2,
                Map.of("10", List.of("c10", "s10"), "11", List.of("c11", "s11"))
        );

        EligibleJobCorpusV3Builder builder = new EligibleJobCorpusV3Builder(
                jobs, jobSkills, new SkillCatalogCanonicalizer(), props
        );
        EligibleJobCorpusV3Builder.IndexedCorpusPlan plan = builder.prepareIndexedCorpus(today, manifest);

        assertThat(plan.useIndexed()).isTrue();
        assertThat(plan.totalEligibleJobs()).isEqualTo(2);
        assertThat(plan.indexedJobIds()).containsExactly(10L);
        assertThat(plan.deltaJobs()).extracting(AiRecommendationV3Request.JobInput::id).containsExactly(11L);
        assertThat(plan.eligibleJobIds()).containsExactlyInAnyOrder(10L, 11L);
    }

    @Test
    void indexedFlowRetriesOnceTransparentlyOn409IndexVersionMismatch() {
        RecommendationTransactionService tx = mock(RecommendationTransactionService.class);
        AiServiceClient ai = mock(AiServiceClient.class);
        AiRecommendationV3ResponseValidator validator = new AiRecommendationV3ResponseValidator(
                new SkillCatalogCanonicalizer()
        );
        RecommendationQueryService query = mock(RecommendationQueryService.class);
        RecommendationCorpusProperties props = new RecommendationCorpusProperties();
        JobIndexManifestCache cache = new JobIndexManifestCache(ai, props);

        AiJobIndexManifestResponse v1 = new AiJobIndexManifestResponse(
                true, "job-index-v1", "tfidf-v1", JobTextContentHasher.PROCESSING_VERSION, 1,
                Map.of("10", List.of("c10", "s10"))
        );
        AiJobIndexManifestResponse v2 = new AiJobIndexManifestResponse(
                true, "job-index-v2", "tfidf-v2", JobTextContentHasher.PROCESSING_VERSION, 1,
                Map.of("10", List.of("c10", "s10"))
        );
        when(ai.getJobIndexManifest()).thenReturn(v1, v2);

        LocalDate today = LocalDate.of(2026, 5, 1);
        AiRecommendationV3Request.CvInput cvInput = new AiRecommendationV3Request.CvInput(
                1L, "java docker", List.of("java"), "en", BigDecimal.ONE, JobTextContentHasher.PROCESSING_VERSION
        );
        AiIndexedRecommendationRequest initialReq = new AiIndexedRecommendationRequest(
                UUID.randomUUID(), "job-index-v1", cvInput, List.of(10L), List.of(),
                new BigDecimal("0.1"), 20
        );
        RecommendationTransactionService.IndexedOrLegacyRunContext runCtx =
                new RecommendationTransactionService.IndexedOrLegacyRunContext(
                        99L, true, today, initialReq, Set.of(10L), null, List.of("java")
                );
        when(tx.createProcessingRunIndexedOrLegacy(eq(7L), any(), eq(v1))).thenReturn(runCtx);

        EligibleJobCorpusV3Builder.IndexedCorpusPlan retryPlan =
                new EligibleJobCorpusV3Builder.IndexedCorpusPlan(
                        true, "job-index-v2", List.of(10L), List.of(), Set.of(10L), 1
                );
        when(tx.repartitionForIndexedRetry(today, v2)).thenReturn(retryPlan);
        when(tx.loadCanonicalSkillsForReturnedJobs(List.of(10L))).thenReturn(Map.of(10L, List.of("java")));

        when(ai.recommendIndexed(any())).thenAnswer(invocation -> {
            AiIndexedRecommendationRequest sent = invocation.getArgument(0);
            if ("job-index-v1".equals(sent.expectedIndexVersion())) {
                throw new AiIndexVersionMismatchException();
            }
            return new AiRecommendationV3Response(
                    sent.requestId(),
                    RecommendationV3Contract.ALGORITHM,
                    RecommendationV3Contract.ALGORITHM_VERSION,
                    List.of(new AiRecommendationV3Response.Result(
                            10L,
                            RecommendationRankingTier.PRIMARY,
                            new BigDecimal("0.75000000"),
                            new BigDecimal("0.75000000"),
                            new BigDecimal("0.50000000"),
                            new BigDecimal("1.00000000"),
                            RecommendationScoringStrategy.SAME_LANGUAGE_HYBRID,
                            List.of("java"),
                            List.of(),
                            "Matched 1 of 1 job skills: java."
                    ))
            );
        });

        RecommendationRunDetailResponse expectedDetail = RecommendationRunDetailResponse.builder().id(99L).build();
        when(query.getMyRecommendationRun(7L, 99L)).thenReturn(expectedDetail);

        RecommendationGenerationServiceImpl service = new RecommendationGenerationServiceImpl(
                tx, ai, validator, query, cache, props
        );
        GenerateRecommendationRequest req = new GenerateRecommendationRequest();
        req.setCvId(1L);
        req.setThreshold(new BigDecimal("0.1"));
        req.setLimit(20);

        RecommendationRunDetailResponse actual = service.generate(7L, req);

        assertThat(actual).isSameAs(expectedDetail);
        ArgumentCaptor<AiIndexedRecommendationRequest> captor =
                ArgumentCaptor.forClass(AiIndexedRecommendationRequest.class);
        verify(ai, times(2)).recommendIndexed(captor.capture());
        assertThat(captor.getAllValues().get(0).expectedIndexVersion()).isEqualTo("job-index-v1");
        assertThat(captor.getAllValues().get(1).expectedIndexVersion()).isEqualTo("job-index-v2");
        verify(tx).completeSuccessV3(eq(99L), any());
    }

    private JobRepository.EligibleJobIndexRow indexRow(Long id, String contentHash, String skillsHash) {
        return new JobRepository.EligibleJobIndexRow() {
            @Override public Long getId() { return id; }
            @Override public String getContentHash() { return contentHash; }
            @Override public String getSkillsHash() { return skillsHash; }
            @Override public String getProcessingVersion() { return JobTextContentHasher.PROCESSING_VERSION; }
            @Override public String getLanguageCode() { return "en"; }
            @Override public BigDecimal getLanguageConfidence() { return new BigDecimal("0.98"); }
        };
    }
}
