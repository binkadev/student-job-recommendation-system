package com.tttn.jobrecommendation.modules.job.service;

import com.tttn.jobrecommendation.common.enums.JobType;
import com.tttn.jobrecommendation.common.enums.WorkingModel;
import com.tttn.jobrecommendation.modules.job.entity.Job;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import org.springframework.util.StringUtils;

import java.text.Normalizer;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

@Component
class JobAutoModerationRules {
    static final String APPROVED = "AUTO_APPROVED_V1";
    private static final Set<String> TECHNICAL = Set.of("java", "python", "javascript", "typescript", "sql", "postgresql", "react");
    private static final Pattern RISK = Pattern.compile(
            "đặt cọc|đóng phí|nộp phí|thu phí|chuyển khoản|căn cước|hộ chiếu|mật khẩu|"
            + "upfront fee|deposit|wire transfer|passport|bank account|password");
    private static final Pattern EXTERNAL = Pattern.compile(
            "https?\\s*:|www\\.|[\\p{L}\\p{N}-]+\\.(?:com|vn|net|org|io)(?:\\W|$)|"
            + "\\b[\\w.+-]+@[\\w.-]+\\b|(?:\\d[\\s().-]*){9,}");

    private final boolean enabled;
    private final Set<Long> pilotCompanies;

    JobAutoModerationRules(@Value("${app.job-moderation.enabled:false}") boolean enabled,
                           @Value("${app.job-moderation.pilot-company-ids:}") String ids) {
        this.enabled = enabled;
        this.pilotCompanies = Arrays.stream(ids.split(",")).map(String::strip).filter(value -> !value.isEmpty())
                .map(Long::valueOf).collect(Collectors.toUnmodifiableSet());
    }

    boolean enabledFor(long companyId) {
        return enabled && pilotCompanies.contains(companyId);
    }

    String evaluate(Job job, LocalDate today, boolean firstTrackedSubmission, boolean duplicate,
                    boolean supported, Set<String> canonicalSkills) {
        if (!firstTrackedSubmission) return "MANUAL_HISTORY_V1";
        if (!supported) return "SKILL_VOCABULARY_PENDING";
        if (duplicate) return "POSSIBLE_DUPLICATE_V1";
        if (job.getJobType() != JobType.INTERNSHIP || job.getWorkingModel() == null
                || (job.getWorkingModel() != WorkingModel.REMOTE && !StringUtils.hasText(job.getLocation()))
                || !StringUtils.hasText(job.getRequirements()) || !StringUtils.hasText(job.getDescription())
                || job.getDeadline() == null || job.getDeadline().isBefore(today)
                || canonicalSkills.stream().noneMatch(TECHNICAL::contains)) {
            return "MANUAL_ELIGIBILITY_V1";
        }
        String contents = Normalizer.normalize(String.join(" ", job.getTitle(), job.getDescription(),
                        job.getRequirements(), job.getBenefits() == null ? "" : job.getBenefits(),
                        job.getLocation() == null ? "" : job.getLocation()), Normalizer.Form.NFKC)
                .toLowerCase(Locale.ROOT).replaceAll("[\\p{Z}\\s]+", " ");
        if (RISK.matcher(contents).find()) return "RISK_SIGNAL_V1";
        if (EXTERNAL.matcher(contents).find()) return "EXTERNAL_CONTACT_V1";
        return APPROVED;
    }
}
