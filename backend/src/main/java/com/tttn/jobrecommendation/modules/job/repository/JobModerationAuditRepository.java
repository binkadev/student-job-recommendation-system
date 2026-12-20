package com.tttn.jobrecommendation.modules.job.repository;

import com.tttn.jobrecommendation.common.enums.JobStatus;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Collection;
import java.util.HashMap;
import java.util.Map;

@Repository
@RequiredArgsConstructor
public class JobModerationAuditRepository {
    private final JdbcTemplate jdbc;
    private final NamedParameterJdbcTemplate namedJdbc;

    public record Decision(long eventId, String actor, String reason) {
        public static final Decision LEGACY = new Decision(0, null, null);
    }

    public Decision latest(long jobId) {
        return latestForJobs(java.util.List.of(jobId)).getOrDefault(jobId, Decision.LEGACY);
    }

    public Map<Long, Decision> latestForJobs(Collection<Long> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        var decisions = new HashMap<Long, Decision>();
        namedJdbc.query("""
                select distinct on (job_id) job_id, id, actor_type, reason_code
                from job_moderation_events where job_id in (:ids)
                order by job_id, id desc
                """, Map.of("ids", ids), (org.springframework.jdbc.core.RowCallbackHandler) rs ->
                    decisions.put(rs.getLong(1), new Decision(rs.getLong(2), rs.getString(3), rs.getString(4))));
        return decisions;
    }

    public boolean hasEarlierReviewCycle(long jobId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from job_moderation_events where job_id = ?
                              and from_status in ('PENDING_APPROVAL', 'ACTIVE', 'REJECTED', 'CLOSED', 'EXPIRED'))
                """, Boolean.class, jobId));
    }

    public void append(long jobId, JobStatus from, JobStatus to, String actor, Long userId, String reason) {
        jdbc.update("""
                insert into job_moderation_events(job_id, from_status, to_status, actor_type, actor_user_id, reason_code)
                values (?, ?, ?, ?, ?, ?)
                """, jobId, from == null ? null : from.name(), to.name(), actor, userId, reason);
    }
}
