package com.tttn.jobrecommendation.modules.recommendation.service.impl;

import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.JobStatus;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.infrastructure.ai.config.RecommendationCorpusProperties;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobIndexManifestResponse;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiRecommendationV3Request;
import com.tttn.jobrecommendation.infrastructure.ai.job.JobTextContentHasher;
import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.cv.entity.CvFile;
import com.tttn.jobrecommendation.modules.job.entity.Job;
import com.tttn.jobrecommendation.modules.job.entity.JobSkill;
import com.tttn.jobrecommendation.modules.job.repository.JobRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobSkillRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

@Component
class EligibleJobCorpusV3Builder {

    private static final int MAX_JOB_SKILLS = 100;
    private static final String EMPTY_SKILL_SENTINEL = "__sjrs_no_skill__";

    private final JobRepository jobRepository;
    private final JobSkillRepository jobSkillRepository;
    private final SkillCatalogCanonicalizer skillCatalogCanonicalizer;
    private final RecommendationCorpusProperties recommendationCorpusProperties;

    @Autowired
    EligibleJobCorpusV3Builder(
            JobRepository jobRepository,
            JobSkillRepository jobSkillRepository,
            SkillCatalogCanonicalizer skillCatalogCanonicalizer,
            RecommendationCorpusProperties recommendationCorpusProperties
    ) {
        this.jobRepository = jobRepository;
        this.jobSkillRepository = jobSkillRepository;
        this.skillCatalogCanonicalizer = skillCatalogCanonicalizer;
        this.recommendationCorpusProperties = recommendationCorpusProperties;
    }

    EligibleJobCorpusV3Builder(
            JobRepository jobRepository,
            JobSkillRepository jobSkillRepository,
            SkillCatalogCanonicalizer skillCatalogCanonicalizer
    ) {
        this(jobRepository, jobSkillRepository, skillCatalogCanonicalizer, new RecommendationCorpusProperties());
    }

    record EligibleJobCorpus(List<AiRecommendationV3Request.JobInput> jobs, int totalEligibleJobs) {
    }

    record IndexedCorpusPlan(
            boolean useIndexed,
            String indexVersion,
            List<Long> indexedJobIds,
            List<AiRecommendationV3Request.JobInput> deltaJobs,
            Set<Long> eligibleJobIds,
            int totalEligibleJobs
    ) {
    }

    List<AiRecommendationV3Request.JobInput> build(LocalDate today) {
        List<Job> jobs = jobRepository.findEligibleForRecommendation(
                JobStatus.ACTIVE, CompanyStatus.VERIFIED, today
        );
        return toJobInputs(jobs);
    }

    IndexedCorpusPlan prepareIndexedCorpus(LocalDate today, AiJobIndexManifestResponse manifest) {
        if (manifest == null || !manifest.available() || !StringUtils.hasText(manifest.indexVersion())) {
            return new IndexedCorpusPlan(false, null, List.of(), List.of(), Set.of(), 0);
        }
        List<JobRepository.EligibleJobIndexRow> rows = jobRepository.findEligibleIndexMetadata(
                JobStatus.ACTIVE, CompanyStatus.VERIFIED, today
        );
        int totalEligible = rows.size();
        if (totalEligible == 0) {
            return new IndexedCorpusPlan(true, manifest.indexVersion(), List.of(), List.of(), Set.of(), 0);
        }

        Map<String, List<String>> manifestEntries = manifest.entries() == null ? Map.of() : manifest.entries();
        List<Long> indexedJobIds = new ArrayList<>(totalEligible);
        List<Long> deltaJobIds = new ArrayList<>();
        Set<Long> eligibleJobIds = new HashSet<>(totalEligible);

        for (JobRepository.EligibleJobIndexRow row : rows) {
            Long id = row.getId();
            eligibleJobIds.add(id);
            List<String> manifestHashes = manifestEntries.get(String.valueOf(id));
            boolean matchesIndex = manifestHashes != null
                    && manifestHashes.size() == 2
                    && JobTextContentHasher.PROCESSING_VERSION.equals(row.getProcessingVersion())
                    && StringUtils.hasText(row.getContentHash())
                    && StringUtils.hasText(row.getSkillsHash())
                    && row.getContentHash().equals(manifestHashes.get(0))
                    && row.getSkillsHash().equals(manifestHashes.get(1));
            if (matchesIndex) {
                indexedJobIds.add(id);
            } else {
                deltaJobIds.add(id);
            }
        }

        int maxDelta = Math.max(1, recommendationCorpusProperties.getMaxCandidateJobs());
        if (deltaJobIds.size() > maxDelta) {
            return new IndexedCorpusPlan(false, null, List.of(), List.of(), Set.of(), totalEligible);
        }

        List<AiRecommendationV3Request.JobInput> deltaJobs = loadJobInputsByIds(deltaJobIds);
        return new IndexedCorpusPlan(
                true,
                manifest.indexVersion(),
                List.copyOf(indexedJobIds),
                deltaJobs,
                Set.copyOf(eligibleJobIds),
                totalEligible
        );
    }

    List<AiRecommendationV3Request.JobInput> loadJobInputsByIds(List<Long> jobIds) {
        if (jobIds == null || jobIds.isEmpty()) {
            return List.of();
        }
        Map<Long, Job> jobsById = new HashMap<>(jobIds.size());
        for (Job job : jobRepository.findWithCompanyByIdIn(jobIds)) {
            jobsById.put(job.getId(), job);
        }
        List<Job> orderedJobs = jobIds.stream()
                .map(jobsById::get)
                .filter(Objects::nonNull)
                .toList();
        return toJobInputs(orderedJobs);
    }

    Map<Long, List<String>> loadCanonicalSkillsByJobIds(Collection<Long> jobIds) {
        if (jobIds == null || jobIds.isEmpty()) {
            return Map.of();
        }
        List<Long> idList = List.copyOf(jobIds);
        Map<Long, List<String>> rawSkillsByJob = new HashMap<>();
        for (JobSkill jobSkill : jobSkillRepository.findByJobIdInOrderByJobIdAscIdAsc(idList)) {
            String skill = StringUtils.hasText(jobSkill.getSkill().getNormalizedName())
                    ? jobSkill.getSkill().getNormalizedName()
                    : jobSkill.getSkill().getName();
            if (StringUtils.hasText(skill)) {
                rawSkillsByJob.computeIfAbsent(jobSkill.getJob().getId(), ignored -> new ArrayList<>()).add(skill);
            }
        }
        Map<Long, List<String>> canonicalByJob = new HashMap<>(idList.size());
        for (Long jobId : idList) {
            canonicalByJob.put(
                    jobId,
                    skillCatalogCanonicalizer.canonicalizeAllSorted(rawSkillsByJob.getOrDefault(jobId, List.of()))
            );
        }
        return Map.copyOf(canonicalByJob);
    }

    EligibleJobCorpus buildForCv(LocalDate today, CvFile cvFile) {
        int totalEligible = Math.toIntExact(jobRepository.countEligibleForRecommendation(
                JobStatus.ACTIVE, CompanyStatus.VERIFIED, today
        ));
        if (totalEligible == 0) {
            return new EligibleJobCorpus(List.of(), 0);
        }

        List<String> cvSkills = skillCatalogCanonicalizer.canonicalizeAllSorted(
                cvFile.getExtractedSkills() == null ? List.of() : cvFile.getExtractedSkills()
        );
        List<String> querySkills = cvSkills.isEmpty() ? List.of(EMPTY_SKILL_SENTINEL) : cvSkills;
        int maxCandidates = Math.max(1, recommendationCorpusProperties.getMaxCandidateJobs());

        List<Long> candidateIds = jobRepository.findTopCandidateJobIdsForRecommendation(
                today, querySkills, maxCandidates
        );
        if (candidateIds.isEmpty()) {
            return new EligibleJobCorpus(List.of(), totalEligible);
        }

        return new EligibleJobCorpus(loadJobInputsByIds(candidateIds), totalEligible);
    }

    private List<AiRecommendationV3Request.JobInput> toJobInputs(List<Job> jobs) {
        if (jobs.isEmpty()) {
            return List.of();
        }
        List<Long> ids = jobs.stream().map(Job::getId).toList();
        Map<Long, List<String>> rawSkillsByJob = new HashMap<>();
        for (JobSkill jobSkill : jobSkillRepository.findByJobIdInOrderByJobIdAscIdAsc(ids)) {
            String skill = StringUtils.hasText(jobSkill.getSkill().getNormalizedName())
                    ? jobSkill.getSkill().getNormalizedName() : jobSkill.getSkill().getName();
            if (StringUtils.hasText(skill)) {
                rawSkillsByJob.computeIfAbsent(jobSkill.getJob().getId(), ignored -> new ArrayList<>()).add(skill);
            }
        }
        return jobs.stream().map(job -> {
            List<String> skills = skillCatalogCanonicalizer.canonicalizeAllSorted(
                    rawSkillsByJob.getOrDefault(job.getId(), List.of())
            );
            if (skills.size() > MAX_JOB_SKILLS) {
                throw new AppException(ErrorCode.RECOMMENDATION_GENERATION_FAILED);
            }
            if (JobTextContentHasher.hasFreshSnapshot(job)) {
                return new AiRecommendationV3Request.JobInput(
                        job.getId(),
                        null,
                        skills,
                        job.getProcessedText(),
                        job.getLanguageCode(),
                        job.getLanguageConfidence(),
                        job.getProcessingVersion()
                );
            }
            return new AiRecommendationV3Request.JobInput(
                    job.getId(),
                    JobTextContentHasher.formatJobTextWithSkills(
                            job.getTitle(),
                            job.getDescription(),
                            job.getRequirements(),
                            skills
                    ),
                    skills
            );
        }).toList();
    }
}
