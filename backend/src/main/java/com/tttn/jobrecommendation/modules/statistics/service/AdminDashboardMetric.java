package com.tttn.jobrecommendation.modules.statistics.service;

public enum AdminDashboardMetric {
    STUDENTS(Source.STUDENT), RECRUITERS(Source.RECRUITER), COMPANIES(Source.COMPANY),
    COMPANIES_PENDING(Source.PENDING_COMPANY), JOBS_ALL(Source.JOB), JOBS_PUBLIC(Source.PUBLIC_JOB),
    JOBS_BY_STATUS(Source.JOB), APPLICATIONS_ALL(Source.APPLICATION),
    STUDENTS_CREATED(Source.STUDENT, "r.created_at"), RECRUITERS_CREATED(Source.RECRUITER, "r.created_at"),
    COMPANIES_CREATED(Source.COMPANY, "r.created_at"), JOBS_CREATED(Source.JOB, "r.created_at"),
    JOBS_FIRST_PUBLISHED(Source.JOB, "r.published_at"), APPLICATIONS_APPLIED(Source.APPLICATION, "r.applied_at");

    private final Source source;
    private final String periodColumn;

    AdminDashboardMetric(Source source) {
        this(source, null);
    }

    AdminDashboardMetric(Source source, String periodColumn) {
        this.source = source;
        this.periodColumn = periodColumn;
    }

    public String table() { return source.table; }
    public String label() { return source.label; }
    public String condition() { return source.condition; }
    public String timeColumn() { return isPeriod() ? periodColumn : source.time; }
    public boolean isPeriod() { return periodColumn != null; }

    private enum Source {
        STUDENT("users r", "r.full_name", "r.created_at", "r.role = 'STUDENT'"),
        RECRUITER("users r", "r.full_name", "r.created_at", "r.role = 'COMPANY'"),
        COMPANY("companies r", "r.company_name", "r.created_at", "true"),
        PENDING_COMPANY("companies r", "r.company_name", "r.created_at", "r.status = 'PENDING'"),
        JOB("jobs r", "r.title", "r.created_at", "true"),
        PUBLIC_JOB("jobs r join companies c on c.id = r.company_id", "r.title", "r.created_at",
                "r.status = 'ACTIVE' and c.status = 'VERIFIED' and (r.deadline is null or r.deadline >= :publicToday)"),
        APPLICATION("applications r join jobs j on j.id = r.job_id", "j.title", "r.applied_at", "true");

        private final String table;
        private final String label;
        private final String time;
        private final String condition;

        Source(String table, String label, String time, String condition) {
            this.table = table;
            this.label = label;
            this.time = time;
            this.condition = condition;
        }
    }
}
