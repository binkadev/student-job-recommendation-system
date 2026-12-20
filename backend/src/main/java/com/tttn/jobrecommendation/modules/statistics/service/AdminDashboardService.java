package com.tttn.jobrecommendation.modules.statistics.service;

import com.tttn.jobrecommendation.common.enums.JobStatus;
import com.tttn.jobrecommendation.common.exception.AppException;
import com.tttn.jobrecommendation.common.exception.ErrorCode;
import com.tttn.jobrecommendation.common.response.PageResponse;
import com.tttn.jobrecommendation.modules.statistics.repository.AdminDashboardRepository;
import com.tttn.jobrecommendation.modules.statistics.repository.AdminDashboardRepository.RecordRow;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.EnumMap;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

@Service
@org.springframework.context.annotation.Profile("!no-db")
@RequiredArgsConstructor
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
public class AdminDashboardService {
    private static final ZoneId VIETNAM = ZoneId.of("Asia/Ho_Chi_Minh");
    private final AdminDashboardRepository repository;

    public record DayCount(LocalDate date, long jobsCreated) {}
    public record Summary(OffsetDateTime asOf, String timeZone, LocalDate fromDate, LocalDate toDate,
                          Map<AdminDashboardMetric, Long> current, Map<AdminDashboardMetric, Long> period,
                          Map<JobStatus, Long> jobStatuses, List<DayCount> dailyJobsCreated) {}
    private record Period(LocalDate from, LocalDate to) {}

    public Summary summarize(LocalDate from, LocalDate to) {
        OffsetDateTime asOf = OffsetDateTime.now(VIETNAM);
        Period range = period(from, to, asOf.toLocalDate());
        Map<String, Object> params = parameters(range);
        var current = new EnumMap<AdminDashboardMetric, Long>(AdminDashboardMetric.class);
        var periodCounts = new EnumMap<AdminDashboardMetric, Long>(AdminDashboardMetric.class);
        var statuses = new EnumMap<JobStatus, Long>(JobStatus.class);
        Map<String, Long> grouped = repository.jobStatuses();
        for (JobStatus status : JobStatus.values()) {
            statuses.put(status, grouped.getOrDefault(status.name(), 0L));
        }
        for (AdminDashboardMetric metric : AdminDashboardMetric.values()) {
            if (metric == AdminDashboardMetric.JOBS_BY_STATUS) {
                continue;
            }
            (metric.isPeriod() ? periodCounts : current).put(metric, repository.count(metric, params));
        }
        Map<LocalDate, Long> daily = repository.jobsByDay(params);
        List<DayCount> trend = range.from().datesUntil(range.to().plusDays(1))
                .map(date -> new DayCount(date, daily.getOrDefault(date, 0L))).toList();
        return new Summary(asOf, VIETNAM.getId(), range.from(), range.to(), current, periodCounts, statuses, trend);
    }

    public PageResponse<RecordRow> records(AdminDashboardMetric metric, JobStatus status, LocalDate from,
                                           LocalDate to, int page, int size) {
        if ((metric == AdminDashboardMetric.JOBS_BY_STATUS) != (status != null)) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Status is required only for JOBS_BY_STATUS");
        }
        if (!metric.isPeriod() && (from != null || to != null)) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Dates are only supported for period metrics");
        }
        Period range = metric.isPeriod() ? period(from, to, LocalDate.now(VIETNAM)) : null;
        Map<String, Object> params = parameters(range);
        if (status != null) {
            params.put("status", status.name());
        }
        params.put("limit", size);
        params.put("offset", ((long) page - 1) * size);
        long count = repository.count(metric, params);
        return new PageResponse<>(repository.page(metric, params), page, size, count,
                Math.toIntExact((count + size - 1) / size));
    }

    private Period period(LocalDate from, LocalDate to, LocalDate today) {
        if (from == null && to == null) {
            return new Period(today.minusDays(29), today);
        }
        if (from == null || to == null || from.isAfter(to) || to.isAfter(today)
                || ChronoUnit.DAYS.between(from, to) >= 366 || from.getYear() < 1) {
            throw new AppException(ErrorCode.BAD_REQUEST, "Provide both dates in chronological order, up to 366 days ending today or earlier");
        }
        return new Period(from, to);
    }

    private Map<String, Object> parameters(Period range) {
        Map<String, Object> params = new HashMap<>();
        // PublicStatistics uses the JVM calendar day. The V27 entry point pins it to Vietnam.
        params.put("publicToday", LocalDate.now());
        if (range != null) {
            // V27 writes Vietnam wall-clock LocalDateTime to legacy timestamp columns.
            params.put("start", range.from().atStartOfDay());
            params.put("end", range.to().plusDays(1).atStartOfDay());
        }
        return params;
    }
}
