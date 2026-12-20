package com.tttn.jobrecommendation;

import com.tttn.jobrecommendation.modules.application.repository.JobApplicationRepository;
import com.tttn.jobrecommendation.modules.candidateranking.repository.CandidateRankingResultRepository;
import com.tttn.jobrecommendation.modules.candidateranking.repository.CandidateRankingRunRepository;
import com.tttn.jobrecommendation.modules.company.repository.CompanyRepository;
import com.tttn.jobrecommendation.modules.company.repository.SavedCandidateRepository;
import com.tttn.jobrecommendation.modules.cv.repository.CvFileRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobModerationAuditRepository;
import com.tttn.jobrecommendation.modules.job.repository.JobSkillRepository;
import com.tttn.jobrecommendation.modules.job.repository.SavedJobRepository;
import com.tttn.jobrecommendation.modules.recommendation.repository.RecommendationResultRepository;
import com.tttn.jobrecommendation.modules.recommendation.repository.RecommendationRunRepository;
import com.tttn.jobrecommendation.modules.notification.repository.UserNotificationSettingsRepository;
import com.tttn.jobrecommendation.modules.skill.repository.SkillRepository;
import com.tttn.jobrecommendation.modules.skill.repository.StudentSkillRepository;
import com.tttn.jobrecommendation.modules.student.repository.StudentProfileRepository;
import com.tttn.jobrecommendation.modules.student.repository.StudentRepository;
import com.tttn.jobrecommendation.modules.student.repository.SavedSearchRepository;
import com.tttn.jobrecommendation.modules.statistics.repository.PublicStatisticsRepository;
import com.tttn.jobrecommendation.modules.user.repository.UserRepository;
import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;

@SpringBootTest
@ActiveProfiles("no-db")
class JobRecommendationApplicationTests {

    @MockitoBean
    private PlatformTransactionManager transactionManager;

    @MockitoBean
    private UserRepository userRepository;

    @MockitoBean
    private StudentRepository studentRepository;

    @MockitoBean
    private SavedSearchRepository savedSearchRepository;

    @MockitoBean
    private StudentProfileRepository studentProfileRepository;

    @MockitoBean
    private CompanyRepository companyRepository;

    @MockitoBean
    private SavedCandidateRepository savedCandidateRepository;

    @MockitoBean
    private JobRepository jobRepository;

    @MockitoBean
    private JobModerationAuditRepository jobModerationAuditRepository;

    @MockitoBean
    private JobSkillRepository jobSkillRepository;

    @MockitoBean
    private SavedJobRepository savedJobRepository;

    @MockitoBean
    private SkillRepository skillRepository;

    @MockitoBean
    private StudentSkillRepository studentSkillRepository;

    @MockitoBean
    private JobApplicationRepository jobApplicationRepository;

    @MockitoBean
    private CvFileRepository cvFileRepository;

    @MockitoBean
    private RecommendationRunRepository recommendationRunRepository;

    @MockitoBean
    private RecommendationResultRepository recommendationResultRepository;

    @MockitoBean
    private CandidateRankingRunRepository candidateRankingRunRepository;

    @MockitoBean
    private CandidateRankingResultRepository candidateRankingResultRepository;

    @MockitoBean
    private UserNotificationSettingsRepository userNotificationSettingsRepository;

    @MockitoBean
    private PublicStatisticsRepository publicStatisticsRepository;

    @MockitoBean
    private com.tttn.jobrecommendation.modules.interview.repository.InterviewRepository interviewRepository;

    @MockitoBean
    private com.tttn.jobrecommendation.modules.invitation.repository.JobInvitationRepository jobInvitationRepository;

    @MockitoBean
    private com.tttn.jobrecommendation.modules.message.repository.ConversationRepository conversationRepository;

    @MockitoBean
    private com.tttn.jobrecommendation.modules.message.repository.MessageRepository messageRepository;

    @Test
    void contextLoads() {
    }
}
