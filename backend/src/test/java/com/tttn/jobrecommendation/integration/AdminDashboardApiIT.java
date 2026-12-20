package com.tttn.jobrecommendation.integration;

import com.tttn.jobrecommendation.common.enums.ApplicationStatus;
import com.tttn.jobrecommendation.common.enums.CompanyStatus;
import com.tttn.jobrecommendation.common.enums.JobStatus;
import com.tttn.jobrecommendation.common.enums.UserRole;
import org.junit.jupiter.api.Test;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AdminDashboardApiIT extends AbstractPostgresWebIntegrationTest {
    private static final String PATH = "/api/admin/dashboard";

    @Test
    void currentAndPeriodUseIndependentCountsAndIdenticalDrillDownPredicates() throws Exception {
        String admin = bearerToken(createUser("admin@dashboard.test", UserRole.ADMIN));
        var verified = createCompany("company@dashboard.test", "Verified", CompanyStatus.VERIFIED);
        var pending = createCompany("pending@dashboard.test", "Pending", CompanyStatus.PENDING);
        var student = createStudent("student@dashboard.test");
        var open = createJob(verified, "Open", JobStatus.ACTIVE);
        createJob(pending, "Hidden", JobStatus.ACTIVE);
        var draft = createJob(verified, "Draft", JobStatus.DRAFT);
        var cv = createCv(student, "dashboard.pdf", true);
        var application = createApplication(student, open, cv, ApplicationStatus.WITHDRAWN);
        jdbcTemplate.update("update jobs set created_at = timestamp '2026-01-10 00:00:00', published_at = timestamp '2026-01-10 23:59:59.999999' where id = ?", open.getId());
        jdbcTemplate.update("update jobs set created_at = timestamp '2026-01-11 00:00:00' where id = ?", draft.getId());
        jdbcTemplate.update("update applications set applied_at = timestamp '2026-01-10 23:59:59.999999' where id = ?", application.getId());
        jdbcTemplate.update("update users set created_at = timestamp '2026-01-10 00:00:00' where id = ?", student.getUser().getId());

        mockMvc.perform(get(PATH).header("Authorization", admin).param("fromDate", "2026-01-10").param("toDate", "2026-01-10"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.timeZone").value("Asia/Ho_Chi_Minh"))
                .andExpect(jsonPath("$.data.current.JOBS_ALL").value(3))
                .andExpect(jsonPath("$.data.current.JOBS_PUBLIC").value(1))
                .andExpect(jsonPath("$.data.jobStatuses.ACTIVE").value(2))
                .andExpect(jsonPath("$.data.period.JOBS_CREATED").value(1))
                .andExpect(jsonPath("$.data.period.STUDENTS_CREATED").value(1))
                .andExpect(jsonPath("$.data.period.JOBS_FIRST_PUBLISHED").value(1))
                .andExpect(jsonPath("$.data.period.APPLICATIONS_APPLIED").value(1))
                .andExpect(jsonPath("$.data.dailyJobsCreated[0].jobsCreated").value(1));
        for (String metric : new String[]{"JOBS_CREATED", "JOBS_FIRST_PUBLISHED", "APPLICATIONS_APPLIED", "STUDENTS_CREATED"}) {
            mockMvc.perform(get(PATH + "/records").header("Authorization", admin)
                            .param("metric", metric).param("fromDate", "2026-01-10").param("toDate", "2026-01-10"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.totalItems").value(1));
        }
        mockMvc.perform(get("/api/public/statistics"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.totalJobs").value(1));
    }

    @Test
    void largeStatusGroupHasStableDatabasePaging() throws Exception {
        String admin = bearerToken(createUser("admin@paging.test", UserRole.ADMIN));
        var company = createCompany("company@paging.test", "Verified", CompanyStatus.VERIFIED);
        jdbcTemplate.update("""
                insert into jobs(company_id,title,description,job_type,working_model,status,created_at)
                select ?, 'Pending ' || n, 'Description', 'INTERNSHIP', 'REMOTE', 'PENDING_APPROVAL', timestamp '2026-01-01'
                from generate_series(1,131) n
                """, company.getId());
        mockMvc.perform(get(PATH).header("Authorization", admin))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.jobStatuses.PENDING_APPROVAL").value(131));
        for (int page : new int[]{1, 2}) {
            mockMvc.perform(get(PATH + "/records").header("Authorization", admin)
                            .param("metric", "JOBS_BY_STATUS").param("status", "PENDING_APPROVAL")
                            .param("size", "100").param("page", String.valueOf(page)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.data.items.length()").value(page == 1 ? 100 : 31))
                    .andExpect(jsonPath("$.data.items[0].id").value(page == 1 ? 131 : 31))
                    .andExpect(jsonPath("$.data.totalItems").value(131))
                    .andExpect(jsonPath("$.data.totalPages").value(2));
        }
    }

    @Test
    void rejectsUnauthorizedQueriesAndInvalidRanges() throws Exception {
        String admin = bearerToken(createUser("admin@dates.test", UserRole.ADMIN));
        String student = bearerToken(createUser("student@dates.test", UserRole.STUDENT));
        mockMvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mockMvc.perform(get(PATH + "/records").param("metric", "JOBS_ALL").header("Authorization", student))
                .andExpect(status().isForbidden());
        mockMvc.perform(get(PATH).header("Authorization", admin).param("fromDate", "2026-01-01"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get(PATH).header("Authorization", admin).param("fromDate", "2026-02-30").param("toDate", "2026-03-01"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get(PATH + "/records").header("Authorization", admin).param("metric", "JOBS_ALL").param("size", "101"))
                .andExpect(status().isBadRequest());
    }
}
