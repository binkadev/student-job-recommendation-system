package com.tttn.jobrecommendation.integration;

import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class CanonicalSkillSearchApiIT extends AbstractPostgresWebIntegrationTest {
    @Test
    void aliasesShareCanonicalResultAndPreferredIdWithoutChangingRecords() throws Exception {
        var company = createCompany("canonical-search@example.test", "Example", CompanyStatus.VERIFIED);
        String token = bearerToken(company.getUser());
        long alias = jdbcTemplate.queryForObject(
                "insert into skills(name, normalized_name) values ('Node.js','node.js') returning id", Long.class);
        long canonical = jdbcTemplate.queryForObject(
                "insert into skills(name, normalized_name) values ('NodeJS','nodejs') returning id", Long.class);
        mockMvc.perform(get("/api/skills/canonical").param("keyword", "node.js").header("Authorization", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].canonicalName").value("nodejs"))
                .andExpect(jsonPath("$.data.items[0].id").value(canonical));
        mockMvc.perform(get("/api/skills/canonical").param("keyword", "CLAUDE CODE").header("Authorization", token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].canonicalName").value("claude"))
                .andExpect(jsonPath("$.data.items[0].id").doesNotExist());
        mockMvc.perform(get("/api/skills/canonical").param("keyword", "node").param("page", "1")
                        .param("size", "1").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items.length()").value(1));
        mockMvc.perform(get("/api/skills/canonical")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/skills").param("keyword", "node.js").header("Authorization", token))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].id").value(alias));
        assertThat(jdbcTemplate.queryForObject("select count(*) from skills", Long.class)).isEqualTo(2);
    }
}
