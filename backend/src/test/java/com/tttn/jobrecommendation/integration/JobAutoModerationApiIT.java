package com.tttn.jobrecommendation.integration;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.UserRole;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@TestPropertySource(properties = {"app.job-moderation.enabled=true", "app.job-moderation.pilot-company-ids=1"})
class JobAutoModerationApiIT extends AbstractPostgresWebIntegrationTest {
    @Autowired private ObjectMapper json;
    @Autowired private PlatformTransactionManager transactions;

    @Test
    void concurrentSubmissionDecidesAndNotifiesOnce() throws Exception {
        var owner = createCompany("pilot@auto.test", "Pilot", CompanyStatus.VERIFIED);
        String token = bearerToken(owner.getUser());
        JsonNode draft = draft(token, "Build Java APIs with a mentor.");
        long id = draft.path("id").asLong();
        long cycle = eventId(draft);
        var barrier = new CyclicBarrier(2);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var first = executor.submit(() -> { barrier.await(8, TimeUnit.SECONDS); return change(token, id, "PENDING_APPROVAL", cycle); });
            var second = executor.submit(() -> { barrier.await(8, TimeUnit.SECONDS); return change(token, id, "PENDING_APPROVAL", cycle); });
            assertThat(new int[]{first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS)})
                    .containsExactlyInAnyOrder(200, 409);
        }
        assertThat(jdbcTemplate.queryForObject("select status from jobs where id=?", String.class, id)).isEqualTo("ACTIVE");
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_moderation_events where job_id=? and actor_type='SYSTEM'", Long.class, id)).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("select count(*) from notifications where reference_id=? and type='JOB_STATUS_CHANGED'", Long.class, id)).isEqualTo(1);
        assertThat(change(token, id, "ACTIVE", cycle)).isEqualTo(403);
        mockMvc.perform(get("/api/public/jobs/{id}", id)).andExpect(status().isOk());
    }

    @Test
    void suspiciousAndLegacyRequestsStayManualAndStaleReviewCannotDecideNewCycle() throws Exception {
        var owner = createCompany("pilot@manual.test", "Pilot", CompanyStatus.VERIFIED);
        String token = bearerToken(owner.getUser());
        String admin = bearerToken(createUser("admin@manual.test", UserRole.ADMIN));
        JsonNode draft = draft(token, "Ứng viên nộp phí để nhận lịch.");
        long id = draft.path("id").asLong();
        assertThat(change(token, id, "PENDING_APPROVAL", eventId(draft))).isEqualTo(200);
        JsonNode first = detail(token, id);
        assertThat(first.path("moderation").path("reason").asText()).isEqualTo("RISK_SIGNAL_V1");
        assertThat(change(token, id, "DRAFT", eventId(first))).isEqualTo(200);
        assertThat(change(token, id, "PENDING_APPROVAL", eventId(detail(token, id)))).isEqualTo(200);
        assertThat(change(admin, id, "ACTIVE", eventId(first))).isEqualTo(409);
        assertThat(change(admin, id, "ACTIVE", null)).isEqualTo(409);
        assertThat(change(admin, id, "REJECTED", eventId(detail(admin, id)))).isEqualTo(200);
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_moderation_events where actor_type='SYSTEM'", Long.class)).isZero();

        JsonNode oldClientDraft = draft(token, "Build Java APIs with a mentor.");
        long legacyId = oldClientDraft.path("id").asLong();
        assertThat(change(token, legacyId, "PENDING_APPROVAL", null)).isEqualTo(200);
        assertThat(detail(token, legacyId).path("status").asText()).isEqualTo("PENDING_APPROVAL");
        assertThat(change(admin, legacyId, "ACTIVE", null)).isEqualTo(200);
    }

    @Test
    void auditFailureRollsBackStatusAndNotifications() throws Exception {
        var company = createCompany("rollback@auto.test", "Pilot", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        JsonNode draft = draft(token, "Build Java APIs with a mentor.");
        long id = draft.path("id").asLong();
        jdbcTemplate.execute("alter table job_moderation_events add constraint test_block_decision check (actor_type <> 'SYSTEM')");
        try {
            assertThat(change(token, id, "PENDING_APPROVAL", eventId(draft))).isEqualTo(500);
        } finally {
            jdbcTemplate.execute("alter table job_moderation_events drop constraint test_block_decision");
        }
        assertThat(detail(token, id).path("status").asText()).isEqualTo("DRAFT");
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_moderation_events where job_id=?", Long.class, id)).isEqualTo(1);
        assertThat(jdbcTemplate.queryForObject("select count(*) from notifications", Long.class)).isZero();
    }

    @Test
    void queuedSubmitRechecksCompanyVerificationAfterAcquiringLock() throws Exception {
        var company = createCompany("block@auto.test", "Pilot", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        JsonNode draft = draft(token, "Build Java APIs with a mentor.");
        long id = draft.path("id").asLong();
        try (var executor = Executors.newSingleThreadExecutor()) {
            var submit = new TransactionTemplate(transactions).execute(status -> {
                int holder = jdbcTemplate.queryForObject("select pg_backend_pid()", Integer.class);
                jdbcTemplate.update("update companies set status='BLOCKED' where id=?", company.getId());
                var queued = executor.submit(() -> change(token, id, "PENDING_APPROVAL", eventId(draft)));
                org.awaitility.Awaitility.await().atMost(java.time.Duration.ofSeconds(10)).until(() ->
                        jdbcTemplate.queryForObject(
                                "select count(*) from pg_stat_activity where ? = any(pg_blocking_pids(pid))",
                                Integer.class, holder) > 0);
                return queued;
            });
            assertThat(submit.get(15, TimeUnit.SECONDS)).isEqualTo(403);
        }
        assertThat(detail(token, id).path("status").asText()).isEqualTo("DRAFT");
        assertThat(jdbcTemplate.queryForObject("select count(*) from notifications", Long.class)).isZero();
    }

    @Test
    void notificationFailureRollsBackAlreadyWrittenDecisionAndSubmissionEvents() throws Exception {
        var company = createCompany("notice@auto.test", "Pilot", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        JsonNode draft = draft(token, "Build Java APIs with a mentor.");
        long id = draft.path("id").asLong();
        jdbcTemplate.execute("alter table notifications add constraint test_block_notice check (type <> 'JOB_STATUS_CHANGED')");
        try {
            assertThat(change(token, id, "PENDING_APPROVAL", eventId(draft))).isEqualTo(500);
        } finally {
            jdbcTemplate.execute("alter table notifications drop constraint test_block_notice");
        }
        assertThat(detail(token, id).path("status").asText()).isEqualTo("DRAFT");
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_moderation_events where job_id=?", Long.class, id)).isEqualTo(1);
    }

    private JsonNode draft(String token, String description) throws Exception {
        String result = mockMvc.perform(post("/api/jobs").header("Authorization", token)
                        .contentType("application/json").content(json.writeValueAsString(Map.of(
                                "title", "Backend Intern", "description", description, "requirements", "Java",
                                "jobType", "INTERNSHIP", "workingModel", "REMOTE", "status", "DRAFT",
                                "deadline", LocalDate.now(ZoneId.of("Asia/Ho_Chi_Minh")).plusDays(15).toString(),
                                "skills", java.util.List.of(Map.of("skillName", "java"))))))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(result).path("data");
    }

    private JsonNode detail(String token, long id) throws Exception {
        return json.readTree(mockMvc.perform(get("/api/jobs/{id}", id).header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.moderation.eventId").isNumber())
                .andReturn().getResponse().getContentAsString()).path("data");
    }

    private long eventId(JsonNode job) {
        return job.path("moderation").path("eventId").asLong();
    }

    private int change(String token, long id, String status, Long event) throws Exception {
        Map<String, ?> body = event == null ? Map.of("status", status) : Map.of("status", status, "expectedModerationEventId", event);
        return mockMvc.perform(patch("/api/jobs/{id}/status", id).header("Authorization", token)
                        .contentType("application/json").content(json.writeValueAsString(body)))
                .andReturn().getResponse().getStatus();
    }
}
