package com.tttn.jobrecommendation.integration;

import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.UserRole;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class JobSkillSubmissionApiIT extends AbstractPostgresWebIntegrationTest {
    @Autowired private ObjectMapper json;

    @Test
    void emptyDraftAllowedButBothSubmissionRoutesRequireSkill() throws Exception {
        var company = createCompany("owner@mandatory.test", "Company", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        long draft = create(token, "DRAFT", "[]");
        mockMvc.perform(post("/api/jobs").header("Authorization", token).contentType("application/json")
                        .content(payload("PENDING_APPROVAL", "[]")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.errorCode").value("JOB_SKILLS_REQUIRED"));
        mockMvc.perform(patch("/api/jobs/{id}/status", draft).header("Authorization", token)
                        .contentType("application/json").content("{\"status\":\"PENDING_APPROVAL\"}"))
                .andExpect(status().isBadRequest());
        assertThat(jdbcTemplate.queryForObject("select count(*) from jobs where status='DRAFT'", Long.class)).isEqualTo(1);
    }

    @Test
    void aliasAndCanonicalAreOneSkillAndRollbackOnDuplicate() throws Exception {
        var company = createCompany("owner@alias.test", "Company", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        mockMvc.perform(post("/api/jobs").header("Authorization", token).contentType("application/json")
                        .content(payload("PENDING_APPROVAL", "[{\"skillName\":\"JS\"},{\"skillName\":\"javascript\"}]")))
                .andExpect(status().isBadRequest());
        assertThat(jdbcTemplate.queryForObject("select count(*) from skills", Long.class)).isZero();
        create(token, "PENDING_APPROVAL", "[{\"skillName\":\"JS\"}]");
        create(token, "PENDING_APPROVAL", "[{\"skillName\":\"  JavaScript  \"}]");
        assertThat(jdbcTemplate.queryForList("select normalized_name from skills", String.class)).containsExactly("javascript");
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_skills", Long.class)).isEqualTo(2);
    }

    @Test
    void concurrentCompaniesReuseOneCatalogRow() throws Exception {
        String first = bearerToken(createCompany("first@upsert.test", "First", CompanyStatus.VERIFIED).getUser());
        String second = bearerToken(createCompany("second@upsert.test", "Second", CompanyStatus.VERIFIED).getUser());
        var start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var a = executor.submit(() -> { start.await(); return create(first, "DRAFT", "[{\"skillName\":\" Pilot Mesh \"}]"); });
            var b = executor.submit(() -> { start.await(); return create(second, "DRAFT", "[{\"skillName\":\"pilot  mesh\"}]"); });
            start.countDown();
            assertThat(a.get(20, TimeUnit.SECONDS)).isNotEqualTo(b.get(20, TimeUnit.SECONDS));
        }
        assertThat(jdbcTemplate.queryForList("select normalized_name from skills", String.class)).containsExactly("pilot mesh");
        assertThat(jdbcTemplate.queryForObject("select count(distinct skill_id) from job_skills", Long.class)).isEqualTo(1);
    }

    @Test
    void promotedCustomSkillsKeepExistingIdsAndCanPublish() throws Exception {
        var company = createCompany("owner@promoted.test", "Company", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        String admin = bearerToken(createUser("admin@promoted.test", UserRole.ADMIN));
        long claude = jdbcTemplate.queryForObject("""
                insert into skills(name, normalized_name) values ('Claude', 'claude') returning id
                """, Long.class);
        long gitleaks = jdbcTemplate.queryForObject("""
                insert into skills(name, normalized_name) values ('Gitleaks', 'gitleaks') returning id
                """, Long.class);
        long job = create(token, "PENDING_APPROVAL", """
                [{"skillName":"  CLAUDE   CODE  "},{"skillName":"Gitleaks"}]
                """);
        mockMvc.perform(patch("/api/jobs/{id}/status", job).header("Authorization", admin)
                        .contentType("application/json").content("{\"status\":\"ACTIVE\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("ACTIVE"));
        mockMvc.perform(get("/api/public/jobs/{id}", job))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.id").value(job));
        assertThat(jdbcTemplate.queryForList("select skill_id from job_skills where job_id = ?", Long.class, job))
                .containsExactlyInAnyOrder(claude, gitleaks);
        assertThat(jdbcTemplate.queryForObject("select count(*) from skills", Long.class)).isEqualTo(2);
    }

    @Test
    void unsupportedSkillIsStoredButCannotBePublishedOrIntroducedIntoHistoricalJob() throws Exception {
        var company = createCompany("owner@gate.test", "Company", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        String admin = bearerToken(createUser("admin@gate.test", UserRole.ADMIN));
        long job = create(token, "PENDING_APPROVAL", "[{\"skillName\":\"Uncatalogued Pilot Mesh\"}]");
        mockMvc.perform(patch("/api/jobs/{id}/status", job).header("Authorization", admin)
                        .contentType("application/json").content("{\"status\":\"ACTIVE\"}"))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.errorCode").value("JOB_SKILL_VOCABULARY_PENDING"));
        assertThat(jdbcTemplate.queryForObject("select status from jobs where id = ?", String.class, job)).isEqualTo("PENDING_APPROVAL");
        assertThat(jdbcTemplate.queryForObject("select count(*) from notifications", Long.class)).isZero();
        long historicalDraft = create(token, "DRAFT", "[{\"skillName\":\"java\"}]");
        jdbcTemplate.update("update jobs set published_at = current_timestamp where id = ?", historicalDraft);
        mockMvc.perform(put("/api/jobs/{id}", historicalDraft).header("Authorization", token)
                        .contentType("application/json").content("{\"skills\":[{\"skillName\":\"New Unsupported Requirement\"}]}"))
                .andExpect(status().isConflict());
        assertThat(jdbcTemplate.queryForObject("select count(*) from skills where normalized_name = 'new unsupported requirement'", Long.class)).isZero();
        assertThat(jdbcTemplate.queryForObject("select count(*) from job_skills where job_id = ?", Long.class, historicalDraft)).isEqualTo(1);
    }

    private long create(String token, String state, String skills) throws Exception {
        String body = mockMvc.perform(post("/api/jobs").header("Authorization", token)
                        .contentType("application/json").content(payload(state, skills)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).path("data").path("id").asLong();
    }

    private String payload(String state, String skills) {
        return """
                {"title":"Java Intern","description":"Build internal tools","requirements":"Java",
                 "jobType":"INTERNSHIP","workingModel":"REMOTE","status":"%s","skills":%s}
                """.formatted(state, skills);
    }
}
