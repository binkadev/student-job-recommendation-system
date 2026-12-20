package com.tttn.jobrecommendation.modules.job.service;

import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.JobStatus;
import com.tttn.jobrecommendation.common.enums.SkillImportance;
import com.tttn.jobrecommendation.common.enums.UserRole;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.common.exception.ResourceNotFoundException;
import com.tttn.jobrecommendation.infrastructure.ai.dto.AiJobPreprocessResponse;
import com.tttn.jobrecommendation.infrastructure.ai.job.JobTextContentHasher;
import com.tttn.jobrecommendation.infrastructure.ai.skill.SkillCatalogCanonicalizer;
import com.tttn.jobrecommendation.modules.application.repository.JobApplicationRepository;
import com.tttn.jobrecommendation.modules.company.entity.Company;
import com.tttn.jobrecommendation.modules.company.repository.CompanyRepository;
import com.tttn.jobrecommendation.modules.job.dto.request.CreateJobRequest;
import com.tttn.jobrecommendation.modules.job.dto.request.JobSkillRequest;
import com.tttn.jobrecommendation.modules.job.dto.request.UpdateJobRequest;
import com.tttn.jobrecommendation.modules.job.dto.request.UpdateJobStatusRequest;
import com.tttn.jobrecommendation.modules.job.dto.response.JobDetailResponse;
import com.tttn.jobrecommendation.modules.job.entity.Job;
import com.tttn.jobrecommendation.modules.job.entity.JobSkill;
import com.tttn.jobrecommendation.modules.job.mapper.JobMapper;
import com.tttn.jobrecommendation.modules.job.repository.JobRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobModerationAuditRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobSkillRepository;
import com.tttn.jobrecommendation.modules.notification.service.NotificationService;
import com.tttn.jobrecommendation.modules.skill.entity.Skill;
import com.tttn.jobrecommendation.modules.skill.repository.SkillRepository;
import com.tttn.jobrecommendation.modules.skill.service.SkillCatalogService;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.StringUtils;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.List;
import java.util.Objects;
import java.util.Set;

@Service
@RequiredArgsConstructor
class JobPersistenceService {

    private final JobRepository jobRepository;
    private final JobSkillRepository jobSkillRepository;
    private final SkillRepository skillRepository;
    private final SkillCatalogService skillCatalogService;
    private final JobApplicationRepository applicationRepository;
    private final CompanyRepository companyRepository;
    private final JobMapper jobMapper;
    private final JobModerationPolicy moderationPolicy;
    private final JobModerationAuditRepository moderationAudit;
    private final JobAutoModerationRules autoModeration;
    private final NotificationService notificationService;
    private final SkillCatalogCanonicalizer skillCatalogCanonicalizer;

    record SnapshotTarget(
            Long jobId,
            JobStatus status,
            String title,
            String description,
            String requirements,
            String contentHash,
            boolean needsPreprocess
    ) {
    }

    record MutationResult(JobDetailResponse response, SnapshotTarget snapshotTarget) {
    }

    @Transactional
    public MutationResult createJob(CreateJobRequest request, Long userId, UserRole role) {
        assertCompanyOrAdmin(role);
        validateSalaryRange(request.getSalaryMin(), request.getSalaryMax());

        Company company = resolveCompanyForCreate(request, userId, role);
        JobStatus status = request.getStatus() == null ? JobStatus.DRAFT : request.getStatus();

        moderationPolicy.assertCreation(role, company.getStatus(), status);

        LocalDateTime now = LocalDateTime.now();
        Job job = Job.builder()
                .company(company)
                .title(request.getTitle().trim())
                .description(request.getDescription().trim())
                .requirements(trimToNull(request.getRequirements()))
                .benefits(trimToNull(request.getBenefits()))
                .location(trimToNull(request.getLocation()))
                .jobType(request.getJobType())
                .workingModel(request.getWorkingModel())
                .status(status)
                .salaryMin(request.getSalaryMin())
                .salaryMax(request.getSalaryMax())
                .currency(trimToNull(request.getCurrency()))
                .deadline(request.getDeadline())
                .publishedAt(status == JobStatus.ACTIVE ? now : null)
                .closedAt(status == JobStatus.CLOSED ? now : null)
                .build();

        Job savedJob = jobRepository.save(job);
        List<JobSkill> jobSkills = syncJobSkills(savedJob, request.getSkills());
        updateSkillsHash(savedJob, jobSkills);
        if (status == JobStatus.PENDING_APPROVAL) {
            requireSkills(jobSkills);
        }
        moderationAudit.append(savedJob.getId(), null, status, role.name(), userId,
                status == JobStatus.DRAFT ? "DRAFT_CREATED" : manualSubmissionReason(jobSkills));
        return new MutationResult(managedDetail(savedJob, jobSkills), buildSnapshotTarget(savedJob));
    }

    @Transactional
    public JobDetailResponse updateJob(Long id, UpdateJobRequest request, Long userId, UserRole role) {
        assertCompanyOrAdmin(role);
        Job job = getJobForMutation(id);
        assertCanManage(job, userId, role);
        moderationPolicy.assertEditable(job.getStatus());

        BigDecimal salaryMin = request.getSalaryMin() == null ? job.getSalaryMin() : request.getSalaryMin();
        BigDecimal salaryMax = request.getSalaryMax() == null ? job.getSalaryMax() : request.getSalaryMax();
        validateSalaryRange(salaryMin, salaryMax);

        if (StringUtils.hasText(request.getTitle())) {
            job.setTitle(request.getTitle().trim());
        }
        if (StringUtils.hasText(request.getDescription())) {
            job.setDescription(request.getDescription().trim());
        }
        if (request.getRequirements() != null) {
            job.setRequirements(trimToNull(request.getRequirements()));
        }
        if (request.getBenefits() != null) {
            job.setBenefits(trimToNull(request.getBenefits()));
        }
        if (request.getLocation() != null) {
            job.setLocation(trimToNull(request.getLocation()));
        }
        if (request.getJobType() != null) {
            job.setJobType(request.getJobType());
        }
        if (request.getWorkingModel() != null) {
            job.setWorkingModel(request.getWorkingModel());
        }
        if (request.getSalaryMin() != null) {
            job.setSalaryMin(request.getSalaryMin());
        }
        if (request.getSalaryMax() != null) {
            job.setSalaryMax(request.getSalaryMax());
        }
        if (request.getCurrency() != null) {
            job.setCurrency(trimToNull(request.getCurrency()));
        }
        if (request.getDeadline() != null) {
            job.setDeadline(request.getDeadline());
        }

        String updatedHash = JobTextContentHasher.sha256(
                job.getTitle(), job.getDescription(), job.getRequirements()
        );
        if (job.getContentHash() != null && !updatedHash.equals(job.getContentHash())) {
            clearSnapshot(job);
        }

        Job savedJob = jobRepository.save(job);
        List<JobSkill> jobSkills = syncJobSkills(savedJob, request.getSkills());
        if (request.getSkills() != null || savedJob.getSkillsHash() == null) {
            updateSkillsHash(savedJob, jobSkills);
        }
        return managedDetail(savedJob, jobSkills);
    }

    @Transactional
    public MutationResult updateJobStatus(Long id, UpdateJobStatusRequest request, Long userId, UserRole role) {
        assertCompanyOrAdmin(role);
        Job job = getJobForMutation(id);
        assertCanManage(job, userId, role);
        JobStatus from = job.getStatus();
        JobStatus target = request.getStatus();
        moderationPolicy.assertRoleAndTarget(role, target);
        var latest = moderationAudit.latest(job.getId());
        Long expected = request.getExpectedModerationEventId();
        if (expected != null && expected != latest.eventId()) {
            throw new AppException(ErrorCode.RECRUITMENT_STATE_CONFLICT);
        }
        moderationPolicy.assertTransition(role, job.getCompany().getStatus(), from, target);
        List<JobSkill> skills = getJobSkills(job);
        if (from == target) {
            return new MutationResult(managedDetail(job, skills), buildSnapshotTarget(job));
        }
        boolean submits = target == JobStatus.PENDING_APPROVAL;
        boolean reviews = from == JobStatus.PENDING_APPROVAL && (target == JobStatus.ACTIVE || target == JobStatus.REJECTED);
        if (expected == null && (submits || reviews)
                && (job.getPublishedAt() != null || moderationAudit.hasEarlierReviewCycle(job.getId()))) {
            throw new AppException(ErrorCode.RECRUITMENT_STATE_CONFLICT);
        }
        if (submits) {
            requireSkills(skills);
            String reason = submissionReason(job, skills, role, expected, latest);
            boolean autoApprove = JobAutoModerationRules.APPROVED.equals(reason);
            transition(job, target, role.name(), userId, autoApprove ? "AUTO_ELIGIBLE_V1" : reason);
            if (autoApprove) {
                decide(job, JobStatus.ACTIVE, "SYSTEM", null, reason, skills);
            }
        } else if (reviews) {
            decide(job, target, role.name(), userId, target == JobStatus.ACTIVE ? "MANUAL_APPROVED" : "MANUAL_REJECTED", skills);
        } else {
            transition(job, target, role.name(), userId, "STATUS_CHANGED");
        }
        return new MutationResult(managedDetail(job, skills), buildSnapshotTarget(job));
    }

    @Transactional
    public JobDetailResponse closeJob(Long id, Long userId, UserRole role) {
        assertCompanyOrAdmin(role);
        Job job = getJobForMutation(id);
        assertCanManage(job, userId, role);
        moderationPolicy.assertTransition(role, job.getCompany().getStatus(), job.getStatus(), JobStatus.CLOSED);
        if (job.getStatus() != JobStatus.CLOSED) {
            transition(job, JobStatus.CLOSED, role.name(), userId, "STATUS_CHANGED");
        }
        return managedDetail(job, getJobSkills(job));
    }

    @Transactional
    public void savePreprocessedSnapshotIfHashMatches(
            Long jobId,
            String expectedContentHash,
            AiJobPreprocessResponse.JobResult result
    ) {
        if (jobId == null || expectedContentHash == null || result == null
                || !StringUtils.hasText(result.languageCode())
                || result.languageConfidence() == null
                || !StringUtils.hasText(result.processingVersion())) {
            return;
        }
        Job job = getJobForMutation(jobId);
        if (job.getStatus() != JobStatus.ACTIVE) {
            return;
        }
        String currentHash = JobTextContentHasher.sha256(
                job.getTitle(), job.getDescription(), job.getRequirements()
        );
        if (!Objects.equals(expectedContentHash, currentHash)) {
            return;
        }
        job.setProcessedText(result.processedText());
        job.setLanguageCode(result.languageCode());
        job.setLanguageConfidence(result.languageConfidence());
        job.setProcessingVersion(result.processingVersion());
        job.setContentHash(currentHash);
        if (job.getSkillsHash() == null) {
            updateSkillsHashOnly(job, getJobSkills(job));
        }
        job.setAnalyzedAt(LocalDateTime.now());
        jobRepository.save(job);
    }

    private SnapshotTarget buildSnapshotTarget(Job job) {
        String contentHash = JobTextContentHasher.sha256(
                job.getTitle(), job.getDescription(), job.getRequirements()
        );
        boolean needsPreprocess = job.getStatus() == JobStatus.ACTIVE
                && !JobTextContentHasher.hasFreshSnapshot(job);
        return new SnapshotTarget(
                job.getId(),
                job.getStatus(),
                job.getTitle(),
                job.getDescription(),
                job.getRequirements(),
                contentHash,
                needsPreprocess
        );
    }

    private void clearSnapshot(Job job) {
        job.setProcessedText(null);
        job.setLanguageCode(null);
        job.setLanguageConfidence(null);
        job.setProcessingVersion(null);
        job.setContentHash(null);
        job.setAnalyzedAt(null);
    }

    private List<JobSkill> syncJobSkills(Job job, List<JobSkillRequest> skillRequests) {
        if (skillRequests == null) {
            return getJobSkills(job);
        }

        List<JobSkill> current = getJobSkills(job);
        List<JobSkill> selected = resolveJobSkills(job, skillRequests);
        Set<Long> existingIds = current.stream().map(js -> js.getSkill().getId()).collect(Collectors.toSet());
        boolean addsUnsupported = selected.stream().map(JobSkill::getSkill).anyMatch(
                skill -> !existingIds.contains(skill.getId()) && !skillCatalogCanonicalizer.supportsExtraction(skillName(skill)));
        if (addsUnsupported && (job.getPublishedAt() != null || applicationRepository.existsByJobId(job.getId()))) {
            throw new AppException(ErrorCode.JOB_SKILL_VOCABULARY_PENDING,
                    "Cannot add a skill outside the AI vocabulary to a job with publication or application history");
        }
        jobSkillRepository.deleteByJobId(job.getId());
        jobSkillRepository.flush();
        return jobSkillRepository.saveAll(selected);
    }

    private void updateSkillsHash(Job job, List<JobSkill> jobSkills) {
        updateSkillsHashOnly(job, jobSkills);
        jobRepository.save(job);
    }

    private void updateSkillsHashOnly(Job job, List<JobSkill> jobSkills) {
        List<String> rawSkillNames = jobSkills.stream()
                .map(js -> StringUtils.hasText(js.getSkill().getNormalizedName())
                        ? js.getSkill().getNormalizedName()
                        : js.getSkill().getName())
                .filter(StringUtils::hasText)
                .toList();
        List<String> canonicalSkills = skillCatalogCanonicalizer.canonicalizeAllSorted(rawSkillNames);
        job.setSkillsHash(JobTextContentHasher.skillsSha256(canonicalSkills));
    }

    private List<JobSkill> resolveJobSkills(Job job, List<JobSkillRequest> requests) {
        if (requests.isEmpty()) {
            return List.of();
        }
        Map<JobSkillRequest, String> keys = new IdentityHashMap<>();
        Map<String, String> names = new TreeMap<>();
        for (JobSkillRequest request : requests) {
            if (request == null || (request.getSkillId() == null) == (request.getSkillName() == null)) {
                throw new AppException(ErrorCode.BAD_REQUEST, "Provide exactly one of skillId or skillName");
            }
            if (request.getSkillName() != null) {
                String key = skillCatalogService.jobCatalogKey(request.getSkillName());
                keys.put(request, key);
                if (names.putIfAbsent(key, request.getSkillName()) != null) {
                    throw new AppException(ErrorCode.BAD_REQUEST, "Duplicate job skill is not allowed");
                }
            }
        }
        Map<String, Long> resolved = new java.util.HashMap<>();
        names.forEach((key, name) -> resolved.put(key, skillCatalogService.resolveJobSkill(name, key)));
        List<Long> ids = requests.stream()
                .map(request -> request.getSkillId() != null ? request.getSkillId() : resolved.get(keys.get(request)))
                .toList();
        Map<Long, Skill> skills = skillRepository.lockByIds(ids).stream()
                .collect(Collectors.toMap(Skill::getId, Function.identity()));
        var selected = new ArrayList<JobSkill>();
        Set<String> canonicalNames = new HashSet<>();
        for (int index = 0; index < requests.size(); index++) {
            JobSkillRequest request = requests.get(index);
            Skill skill = skills.get(ids.get(index));
            if (skill == null) {
                throw new ResourceNotFoundException("Skill not found");
            }
            String canonical = skillCatalogCanonicalizer.canonicalize(skillName(skill));
            String requestedKey = keys.get(request);
            if (requestedKey != null && !canonical.equals(skillCatalogCanonicalizer.canonicalize(requestedKey))) {
                throw new AppException(ErrorCode.RECRUITMENT_STATE_CONFLICT, "Skill changed; reload the catalog");
            }
            if (!canonicalNames.add(canonical)) {
                throw new AppException(ErrorCode.BAD_REQUEST, "Duplicate job skill is not allowed");
            }
            selected.add(JobSkill.builder().job(job).skill(skill)
                    .importance(request.getImportance() == null ? SkillImportance.REQUIRED : request.getImportance())
                    .minLevel(request.getMinLevel()).build());
        }
        return selected;
    }

    private String skillName(Skill skill) {
        return StringUtils.hasText(skill.getNormalizedName()) ? skill.getNormalizedName() : skill.getName();
    }

    private void requireSkills(List<JobSkill> skills) {
        if (skills.isEmpty()) {
            throw new AppException(ErrorCode.JOB_SKILLS_REQUIRED);
        }
    }

    private String manualSubmissionReason(List<JobSkill> skills) {
        return allSkillsSupported(skills) ? "MANUAL_SUBMISSION" : "SKILL_VOCABULARY_PENDING";
    }

    private boolean allSkillsSupported(List<JobSkill> skills) {
        return skills.stream().allMatch(js -> skillCatalogCanonicalizer.supportsExtraction(skillName(js.getSkill())));
    }

    private void requireSupportedSkills(List<JobSkill> skills) {
        if (!allSkillsSupported(skills)) {
            throw new AppException(ErrorCode.JOB_SKILL_VOCABULARY_PENDING);
        }
    }

    private List<JobSkill> getJobSkills(Job job) {
        return jobSkillRepository.findByJobIdOrderByIdAsc(job.getId());
    }

    private JobDetailResponse managedDetail(Job job, List<JobSkill> skills) {
        return jobMapper.toJobDetailResponse(job, skills).toBuilder().moderation(moderationAudit.latest(job.getId())).build();
    }

    private String submissionReason(Job job, List<JobSkill> skills, UserRole role, Long expected,
                                    JobModerationAuditRepository.Decision latest) {
        Set<String> names = skillCatalogCanonicalizer.canonicalizeAll(
                skills.stream().map(js -> skillName(js.getSkill())).toList());
        boolean supported = skillCatalogCanonicalizer.canonicalSkills().containsAll(names);
        if (!supported) {
            return "SKILL_VOCABULARY_PENDING";
        }
        if (role != UserRole.COMPANY || expected == null || !autoModeration.enabledFor(job.getCompany().getId())) {
            return "MANUAL_SUBMISSION";
        }
        boolean first = job.getPublishedAt() == null && "DRAFT_CREATED".equals(latest.reason());
        return autoModeration.evaluate(job, LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")), first,
                jobRepository.hasSimilarPendingOrActiveJob(job.getCompany().getId(), job.getId(), job.getTitle()),
                supported, names);
    }

    private void decide(Job job, JobStatus target, String actor, Long userId, String reason, List<JobSkill> skills) {
        if (job.getStatus() != JobStatus.PENDING_APPROVAL) {
            throw new AppException(ErrorCode.RECRUITMENT_STATE_CONFLICT);
        }
        if (target == JobStatus.ACTIVE) {
            if (job.getCompany().getStatus() != CompanyStatus.VERIFIED) {
                throw new AppException(ErrorCode.ACCESS_DENIED);
            }
            requireSupportedSkills(skills);
        }
        transition(job, target, actor, userId, reason);
        notificationService.createJobModerationNotification(job, target);
    }

    private void transition(Job job, JobStatus target, String actor, Long userId, String reason) {
        JobStatus from = job.getStatus();
        applyStatus(job, target);
        jobRepository.save(job);
        moderationAudit.append(job.getId(), from, target, actor, userId, reason);
    }

    private void applyStatus(Job job, JobStatus status) {
        job.setStatus(status);
        LocalDateTime now = LocalDateTime.now();
        if (status == JobStatus.ACTIVE && job.getPublishedAt() == null) {
            job.setPublishedAt(now);
        }
        if (status == JobStatus.CLOSED) {
            job.setClosedAt(now);
        }
        if (status != JobStatus.CLOSED) {
            job.setClosedAt(null);
        }
    }

    private Company resolveCompanyForCreate(CreateJobRequest request, Long userId, UserRole role) {
        if (role == UserRole.COMPANY) {
            return companyRepository.findByUserIdForUpdate(userId)
                    .orElseThrow(() -> new ResourceNotFoundException("Company profile not found"));
        }

        if (request.getCompanyId() == null) {
            throw new AppException(ErrorCode.BAD_REQUEST, "companyId is required for admin job creation");
        }

        return companyRepository.findByIdForUpdate(request.getCompanyId())
                .orElseThrow(() -> new ResourceNotFoundException("Company not found"));
    }

    private Job getJobForMutation(Long id) {
        Long companyId = jobRepository.findCompanyIdById(id)
                .orElseThrow(() -> new ResourceNotFoundException("Job not found"));
        companyRepository.findByIdForUpdate(companyId)
                .orElseThrow(() -> new ResourceNotFoundException("Company not found"));
        return jobRepository.findByIdForUpdate(id)
                .orElseThrow(() -> new ResourceNotFoundException("Job not found"));
    }

    private void assertCanManage(Job job, Long userId, UserRole role) {
        if (role == UserRole.ADMIN) {
            return;
        }
        if (role == UserRole.COMPANY && isOwnJob(job, userId)) {
            return;
        }
        throw new AppException(ErrorCode.ACCESS_DENIED);
    }

    private void assertCompanyOrAdmin(UserRole role) {
        if (role != UserRole.COMPANY && role != UserRole.ADMIN) {
            throw new AppException(ErrorCode.ACCESS_DENIED);
        }
    }

    private boolean isOwnJob(Job job, Long userId) {
        return job.getCompany().getUser().getId().equals(userId);
    }

    private void validateSalaryRange(BigDecimal salaryMin, BigDecimal salaryMax) {
        if (salaryMin != null && salaryMax != null && salaryMin.compareTo(salaryMax) > 0) {
            throw new AppException(ErrorCode.BAD_REQUEST, "salaryMin must be less than or equal to salaryMax");
        }
    }

    private String trimToNull(String value) {
        if (!StringUtils.hasText(value)) {
            return null;
        }
        return value.trim();
    }
}
