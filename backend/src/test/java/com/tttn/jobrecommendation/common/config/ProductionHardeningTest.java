package com.tttn.jobrecommendation.common.config;

import com.tttn.jobrecommendation.common.security.JwtTokenProvider;
import com.tttn.jobrecommendation.modules.application.repository.JobApplicationRepository;
import com.tttn.jobrecommendation.modules.candidateranking.repository.CandidateRankingResultRepository;
import com.tttn.jobrecommendation.modules.company.dto.response.VerificationDocumentDownload;
import com.tttn.jobrecommendation.modules.company.entity.Company;
import com.tttn.jobrecommendation.modules.company.repository.CompanyRepository;
import com.tttn.jobrecommendation.modules.company.service.impl.CompanyVerificationDocumentService;
import com.tttn.jobrecommendation.modules.company.service.impl.CompanyVerificationDocumentStorage;
import com.tttn.jobrecommendation.modules.cv.entity.CvFile;
import com.tttn.jobrecommendation.modules.cv.mapper.CvFileMapper;
import com.tttn.jobrecommendation.modules.cv.repository.CvFileRepository;
import com.tttn.jobrecommendation.modules.cv.service.CvStorageService;
import com.tttn.jobrecommendation.modules.cv.service.impl.CvServiceImpl;
import com.tttn.jobrecommendation.modules.recommendation.repository.RecommendationRunRepository;
import com.tttn.jobrecommendation.modules.student.entity.Student;
import com.tttn.jobrecommendation.modules.student.repository.StudentRepository;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.cors.CorsConfiguration;

import java.util.Optional;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ProductionHardeningTest {

    @AfterEach
    void cleanupTxSync() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void corsConfigParsesConfiguredOriginsList() {
        CorsConfig cors = new CorsConfig(" https://jobs.example.com , , https://admin.example.com , https://jobs.example.com ");
        CorsConfiguration cfg = cors.corsConfigurationSource().getCorsConfiguration(new MockHttpServletRequest("GET", "/api/jobs"));
        assertThat(cfg).isNotNull();
        assertThat(cfg.getAllowedOrigins()).containsExactly("https://jobs.example.com", "https://admin.example.com");
    }

    @Test
    void jwtTokenProviderFailsFastOnShortOrBlankSecret() {
        assertThatThrownBy(() -> new JwtTokenProvider("", 60_000L))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new JwtTokenProvider("short-secret-under-32-bytes", 60_000L))
                .isInstanceOf(IllegalArgumentException.class);
        JwtTokenProvider valid = new JwtTokenProvider("0123456789abcdef0123456789abcdef", 60_000L);
        assertThat(valid.getExpirationMs()).isEqualTo(60_000L);
    }

    @Test
    void verificationDocumentDownloadsDoNotAcquireForUpdateRowLocks() {
        CompanyRepository companies = mock(CompanyRepository.class);
        CompanyVerificationDocumentStorage storage = mock(CompanyVerificationDocumentStorage.class);
        PlatformTransactionManager txManager = mock(PlatformTransactionManager.class);
        Company company = Company.builder().id(12L).verificationDocumentKey("12345678-1234-1234-1234-123456789abc.pdf").build();
        VerificationDocumentDownload expected = new VerificationDocumentDownload(new byte[]{1, 2}, "application/pdf", "pdf");

        when(companies.findByUserId(5L)).thenReturn(Optional.of(company));
        when(companies.findById(12L)).thenReturn(Optional.of(company));
        when(storage.load(company.getVerificationDocumentKey())).thenReturn(expected);

        CompanyVerificationDocumentService service = new CompanyVerificationDocumentService(companies, storage, txManager);
        assertThat(service.companyDownload(5L)).isSameAs(expected);
        assertThat(service.adminDownload(12L)).isSameAs(expected);

        verify(companies, never()).findByUserIdForUpdate(5L);
        verify(companies, never()).findByIdForUpdate(12L);
    }

    @Test
    void cvDeleteDefersPhysicalRemovalUntilTransactionCommit() {
        CvFileRepository cvRepo = mock(CvFileRepository.class);
        StudentRepository studentRepo = mock(StudentRepository.class);
        CvFileMapper mapper = mock(CvFileMapper.class);
        JobApplicationRepository appRepo = mock(JobApplicationRepository.class);
        RecommendationRunRepository recRepo = mock(RecommendationRunRepository.class);
        CandidateRankingResultRepository rankRepo = mock(CandidateRankingResultRepository.class);
        CvStorageService storage = mock(CvStorageService.class);

        Student student = Student.builder().id(10L).build();
        CvFile cvFile = CvFile.builder().id(77L).student(student).storedFileName("10_abc.pdf").build();
        when(studentRepo.findByUserId(1L)).thenReturn(Optional.of(student));
        when(cvRepo.findByIdAndStudentId(77L, 10L)).thenReturn(Optional.of(cvFile));

        CvServiceImpl service = new CvServiceImpl(cvRepo, studentRepo, mapper, appRepo, recRepo, rankRepo, storage);

        TransactionSynchronizationManager.initSynchronization();
        service.deleteMyCvFile(1L, 77L);

        // Must NOT delete physical file before transaction commits
        verify(storage, never()).delete(cvFile);

        // Simulate rollback -> still must NOT delete physical file
        for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
            sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK);
        }
        verify(storage, never()).delete(cvFile);

        // Simulate commit -> NOW deletes physical file
        for (TransactionSynchronization sync : TransactionSynchronizationManager.getSynchronizations()) {
            sync.afterCompletion(TransactionSynchronization.STATUS_COMMITTED);
        }
        verify(storage).delete(cvFile);
    }
}
