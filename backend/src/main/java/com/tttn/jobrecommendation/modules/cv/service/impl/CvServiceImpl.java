package com.tttn.jobrecommendation.modules.cv.service.impl;

import com.tttn.jobrecommendation.common.enums.CvAnalysisStatus;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.common.exception.ResourceNotFoundException;
import com.tttn.jobrecommendation.modules.application.repository.JobApplicationRepository;
import com.tttn.jobrecommendation.modules.candidateranking.repository.CandidateRankingResultRepository;
import com.tttn.jobrecommendation.modules.cv.dto.response.CvFileDownload;
import com.tttn.jobrecommendation.modules.cv.dto.response.CvFileResponse;
import com.tttn.jobrecommendation.modules.cv.entity.CvFile;
import com.tttn.jobrecommendation.modules.cv.mapper.CvFileMapper;
import com.tttn.jobrecommendation.modules.cv.repository.CvFileRepository;
import com.tttn.jobrecommendation.modules.cv.service.CvService;
import com.tttn.jobrecommendation.modules.cv.service.CvStorageService;
import com.tttn.jobrecommendation.modules.recommendation.repository.RecommendationRunRepository;
import com.tttn.jobrecommendation.modules.student.entity.Student;
import com.tttn.jobrecommendation.modules.student.repository.StudentRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.util.StringUtils;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.util.List;
import java.util.Locale;
import java.util.HashSet;
import java.util.Set;
import java.util.UUID;

@Service
@Slf4j
@RequiredArgsConstructor
public class CvServiceImpl implements CvService {

    private static final Set<String> SUPPORTED_CONTENT_TYPES = Set.of(
            "application/pdf",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    );
    private static final String OCTET_STREAM = "application/octet-stream";
    private static final String RELATIVE_CV_PATH_PREFIX = "uploads/cvs";

    private final CvFileRepository cvFileRepository;
    private final StudentRepository studentRepository;
    private final CvFileMapper cvFileMapper;
    private final JobApplicationRepository applicationRepository;
    private final RecommendationRunRepository recommendationRunRepository;
    private final CandidateRankingResultRepository candidateRankingResultRepository;
    private final CvStorageService cvStorageService;

    @Value("${app.upload.cv.storage-dir}")
    private String storageDir;

    @Value("${app.upload.cv.max-file-size-bytes}")
    private long maxFileSizeBytes;

    @Override
    @Transactional
    public CvFileResponse uploadCv(Long userId, MultipartFile file, boolean active) {
        Student student = getStudentByUserId(userId);
        validateFile(file);

        String originalFileName = sanitizeFileName(file.getOriginalFilename());
        String extension = getExtension(originalFileName);
        String storedFileName = student.getId() + "_" + UUID.randomUUID() + extension;
        Path storagePath = Paths.get(storageDir).toAbsolutePath().normalize();
        Path targetPath = storagePath.resolve(storedFileName).normalize();

        if (!targetPath.startsWith(storagePath)) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Invalid file path");
        }

        try {
            Files.createDirectories(storagePath);
            file.transferTo(targetPath);
        } catch (IOException exception) {
            throw new AppException(ErrorCode.INTERNAL_SERVER_ERROR, "Failed to store CV file");
        }

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status == STATUS_ROLLED_BACK) {
                        deleteUploadedFileQuietly(targetPath);
                    }
                }
            });
        }

        try {
            if (active) {
                cvFileRepository.deactivateActiveCvFiles(student.getId());
            }

            String relativeFilePath = RELATIVE_CV_PATH_PREFIX + "/" + storedFileName;
            CvFile cvFile = CvFile.builder()
                    .student(student)
                    .fileName(originalFileName)
                    .originalFileName(originalFileName)
                    .storedFileName(storedFileName)
                    .fileUrl(relativeFilePath)
                    .filePath(relativeFilePath)
                    .contentType(resolveContentType(file, extension))
                    .fileSize(file.getSize())
                    .extractedText(null)
                    .processedText(null)
                    .extractedSkills(List.of())
                    .analysisStatus(CvAnalysisStatus.NOT_READY)
                    .analysisError(null)
                    .languageCode(null)
                    .languageConfidence(null)
                    .processingVersion(null)
                    .analysisWarnings(List.of())
                    .analyzedAt(null)
                    .active(active)
                    .build();

            return cvFileMapper.toCvFileResponse(cvFileRepository.save(cvFile), true);
        } catch (RuntimeException exception) {
            if (!TransactionSynchronizationManager.isSynchronizationActive()) {
                deleteUploadedFileQuietly(targetPath);
            }
            throw exception;
        }
    }

    @Override
    @Transactional(readOnly = true)
    public List<CvFileResponse> getMyCvFiles(Long userId) {
        Student student = getStudentByUserId(userId);
        List<CvFile> cvFiles = cvFileRepository.findByStudentIdOrderByUploadedAtDesc(student.getId());
        Set<Long> blockedCvIds = findBlockedCvIds(cvFiles);
        return cvFiles
                .stream()
                .map(cvFile -> cvFileMapper.toCvFileResponse(cvFile, !blockedCvIds.contains(cvFile.getId())))
                .toList();
    }

    @Override
    @Transactional(readOnly = true)
    public CvFileResponse getActiveCv(Long userId) {
        Student student = getStudentByUserId(userId);
        return cvFileRepository.findFirstByStudentIdAndActiveTrueOrderByUploadedAtDesc(student.getId())
                .map(cvFile -> cvFileMapper.toCvFileResponse(cvFile, !isCvInUse(cvFile.getId())))
                .orElse(null);
    }

    @Override
    @Transactional(readOnly = true)
    public CvFileResponse getMyCvFile(Long userId, Long id) {
        Student student = getStudentByUserId(userId);
        CvFile cvFile = getStudentCvFile(id, student);
        return cvFileMapper.toCvFileResponse(cvFile, !isCvInUse(cvFile.getId()));
    }

    @Override
    @Transactional(readOnly = true)
    public CvFileDownload getMyCvFileDownload(Long userId, Long cvId) {
        Student student = getStudentByUserId(userId);
        CvFile cvFile = getStudentCvFile(cvId, student);
        return cvStorageService.load(cvFile);
    }

    @Override
    @Transactional
    public void deleteMyCvFile(Long userId, Long cvId) {
        Student student = getStudentByUserId(userId);
        CvFile cvFile = getStudentCvFile(cvId, student);
        if (isCvInUse(cvId)) {
            throw new AppException(ErrorCode.CV_IN_USE);
        }

        try {
            cvFileRepository.delete(cvFile);
            cvFileRepository.flush();
        } catch (DataIntegrityViolationException exception) {
            throw new AppException(ErrorCode.CV_IN_USE);
        }

        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCompletion(int status) {
                    if (status == STATUS_COMMITTED) {
                        try {
                            cvStorageService.delete(cvFile);
                        } catch (RuntimeException ex) {
                            log.warn("Deferred CV physical file cleanup failed for cvId={}: {}",
                                    cvFile.getId(), ex.getMessage());
                        }
                    }
                }
            });
        } else {
            cvStorageService.delete(cvFile);
        }
    }

    private void deleteUploadedFileQuietly(Path targetPath) {
        try {
            Files.deleteIfExists(targetPath);
        } catch (IOException ex) {
            log.warn("Failed to remove rolled-back CV upload at {}", targetPath.getFileName());
        }
    }

    @Override
    @Transactional
    public CvFileResponse activateCv(Long userId, Long id) {
        Student student = getStudentByUserId(userId);
        CvFile cvFile = getStudentCvFile(id, student);

        cvFileRepository.deactivateOtherActiveCvFiles(student.getId(), cvFile.getId());
        if (!cvFile.isActive()) {
            cvFile.setActive(true);
            cvFile = cvFileRepository.save(cvFile);
        }

        return cvFileMapper.toCvFileResponse(cvFile, !isCvInUse(cvFile.getId()));
    }

    private Student getStudentByUserId(Long userId) {
        return studentRepository.findByUserId(userId)
                .orElseThrow(() -> new ResourceNotFoundException("Student profile not found"));
    }

    private CvFile getStudentCvFile(Long id, Student student) {
        return cvFileRepository.findByIdAndStudentId(id, student.getId())
                .orElseThrow(() -> new ResourceNotFoundException("CV file not found"));
    }

    private void validateFile(MultipartFile file) {
        if (file == null || file.isEmpty()) {
            throw new AppException(ErrorCode.BAD_REQUEST, "CV file must not be empty");
        }

        if (file.getSize() > maxFileSizeBytes) {
            throw new AppException(ErrorCode.BAD_REQUEST, "CV file exceeds maximum allowed size");
        }

        String originalFileName = sanitizeFileName(file.getOriginalFilename());
        String extension = getExtension(originalFileName);
        if (!extension.equals(".pdf") && !extension.equals(".docx")) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Only PDF and DOCX files are supported");
        }

        String contentType = file.getContentType();
        if (StringUtils.hasText(contentType)
                && !OCTET_STREAM.equalsIgnoreCase(contentType)
                && !SUPPORTED_CONTENT_TYPES.contains(contentType.toLowerCase(Locale.ROOT))) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Only PDF and DOCX files are supported");
        }
    }

    private String sanitizeFileName(String fileName) {
        if (!StringUtils.hasText(fileName)) {
            throw new AppException(ErrorCode.BAD_REQUEST, "CV file name is required");
        }

        String cleanFileName = Paths.get(fileName).getFileName().toString();
        return cleanFileName.replaceAll("[^A-Za-z0-9._-]", "_");
    }

    private String getExtension(String fileName) {
        int extensionIndex = fileName.lastIndexOf('.');
        if (extensionIndex < 0) {
            return "";
        }
        return fileName.substring(extensionIndex).toLowerCase(Locale.ROOT);
    }

    private String resolveContentType(MultipartFile file, String extension) {
        if (StringUtils.hasText(file.getContentType()) && !OCTET_STREAM.equalsIgnoreCase(file.getContentType())) {
            return file.getContentType();
        }
        return extension.equals(".pdf")
                ? "application/pdf"
                : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    }

    private boolean isCvInUse(Long cvFileId) {
        return applicationRepository.existsByCvFileId(cvFileId)
                || recommendationRunRepository.existsByCvFileId(cvFileId)
                || candidateRankingResultRepository.existsByCvFileId(cvFileId);
    }

    private Set<Long> findBlockedCvIds(List<CvFile> cvFiles) {
        Set<Long> cvFileIds = cvFiles.stream().map(CvFile::getId).collect(java.util.stream.Collectors.toSet());
        if (cvFileIds.isEmpty()) {
            return Set.of();
        }
        Set<Long> blockedCvIds = new HashSet<>();
        blockedCvIds.addAll(applicationRepository.findReferencedCvFileIds(cvFileIds));
        blockedCvIds.addAll(recommendationRunRepository.findReferencedCvFileIds(cvFileIds));
        blockedCvIds.addAll(candidateRankingResultRepository.findReferencedCvFileIds(cvFileIds));
        return blockedCvIds;
    }
}
