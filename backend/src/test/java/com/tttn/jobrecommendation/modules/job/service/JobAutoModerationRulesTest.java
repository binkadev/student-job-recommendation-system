package com.tttn.jobrecommendation.modules.job.service;

import com.tttn.jobrecommendation.common.enums.JobType;
import com.tttn.jobrecommendation.common.enums.WorkingModel;
import com.tttn.jobrecommendation.modules.job.entity.Job;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class JobAutoModerationRulesTest {
    private static final LocalDate TODAY = LocalDate.of(2026, 12, 20);
    private final JobAutoModerationRules rules = new JobAutoModerationRules(false, "");

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
        AUTO_APPROVED_V1|Build Java APIs and take part in weekly code reviews.|Java and Git|true|false|true
        RISK_SIGNAL_V1|Ứng viên cần ĐẶT CỌC trước khi nhận lịch.|Java|true|false|true
        RISK_SIGNAL_V1|Send your passport before arranging the interview.|Java|true|false|true
        EXTERNAL_CONTACT_V1|Apply at https://example.invalid/forms.|Java|true|false|true
        EXTERNAL_CONTACT_V1|Reach our recruiter at jobs@example.invalid.|Java|true|false|true
        POSSIBLE_DUPLICATE_V1|Build Java APIs with a mentor.|Java|true|true|true
        MANUAL_HISTORY_V1|Build Java APIs with a mentor.|Java|false|false|true
        SKILL_VOCABULARY_PENDING|Build Java APIs with a mentor.|Unknown pilot skill|true|false|false
        MANUAL_ELIGIBILITY_V1|Build Java APIs with a mentor.||true|false|true
        """)
    void shadowLabeledFixtures(String expected, String description, String requirements,
                               boolean firstSubmission, boolean duplicate, boolean supported) {
        Job job = Job.builder().title("Backend engineering intern").description(description).requirements(requirements)
                .jobType(JobType.INTERNSHIP).workingModel(WorkingModel.REMOTE).deadline(TODAY.plusDays(10)).build();
        assertThat(rules.evaluate(job, TODAY, firstSubmission, duplicate, supported, Set.of("java"))).isEqualTo(expected);
    }

    @Test
    void configurationDefaultsToOffAndLimitsPilotToNamedCompanyIds() {
        assertThat(rules.enabledFor(1)).isFalse();
        var enabled = new JobAutoModerationRules(true, "3, 7");
        assertThat(enabled.enabledFor(3)).isTrue();
        assertThat(enabled.enabledFor(8)).isFalse();
    }
}
