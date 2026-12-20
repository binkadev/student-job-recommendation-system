package com.tttn.jobrecommendation.modules.statistics.repository;

import com.tttn.jobrecommendation.modules.statistics.service.AdminDashboardMetric;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Map;

@Repository
@org.springframework.context.annotation.Profile("!no-db")
@RequiredArgsConstructor
public class AdminDashboardRepository {
    private final NamedParameterJdbcTemplate jdbc;

    public record RecordRow(long id, String label, String status, LocalDateTime eventAt) {}

    public long count(AdminDashboardMetric metric, Map<String, Object> parameters) {
        return jdbc.queryForObject("select count(*)" + source(metric), parameters, Long.class);
    }

    public java.util.List<RecordRow> page(AdminDashboardMetric metric, Map<String, Object> parameters) {
        String time = metric.timeColumn();
        String sql = "select r.id, " + metric.label() + ", r.status, " + time + source(metric)
                + " order by " + time + " desc, r.id desc limit :limit offset :offset";
        return jdbc.query(sql, parameters, (rs, row) -> new RecordRow(
                rs.getLong(1), rs.getString(2), rs.getString(3), rs.getObject(4, LocalDateTime.class)));
    }

    public Map<LocalDate, Long> jobsByDay(Map<String, Object> parameters) {
        var counts = new java.util.HashMap<LocalDate, Long>();
        jdbc.query("select cast(r.created_at as date) as day, count(*) as n"
                        + source(AdminDashboardMetric.JOBS_CREATED) + " group by 1", parameters,
                (org.springframework.jdbc.core.RowCallbackHandler) rs ->
                        counts.put(rs.getObject("day", LocalDate.class), rs.getLong("n")));
        return counts;
    }

    public Map<String, Long> jobStatuses() {
        var counts = new java.util.HashMap<String, Long>();
        jdbc.query("select r.status, count(*) as n" + source(AdminDashboardMetric.JOBS_ALL) + " group by 1",
                (org.springframework.jdbc.core.RowCallbackHandler) rs -> counts.put(rs.getString("status"), rs.getLong("n")));
        return counts;
    }

    private String source(AdminDashboardMetric metric) {
        String sql = " from " + metric.table() + " where " + metric.condition();
        if (metric.isPeriod()) {
            sql += " and " + metric.timeColumn() + " >= :start and " + metric.timeColumn() + " < :end";
        }
        if (metric == AdminDashboardMetric.JOBS_BY_STATUS) {
            sql += " and r.status = :status";
        }
        return sql;
    }
}
