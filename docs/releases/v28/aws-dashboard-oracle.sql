\set ON_ERROR_STOP on
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';
WITH args AS (SELECT :'from_date'::date AS first_day, :'to_date'::date AS last_day, :'public_today'::date AS current_day),
events AS (
 SELECT 'STUDENTS_CREATED' AS metric,u.id,u.full_name AS label,u.status,u.created_at AS ts FROM users u WHERE u.role='STUDENT'
 UNION ALL SELECT 'RECRUITERS_CREATED',u.id,u.full_name,u.status,u.created_at FROM users u WHERE u.role='COMPANY'
 UNION ALL SELECT 'COMPANIES_CREATED',c.id,c.company_name,c.status,c.created_at FROM companies c
 UNION ALL SELECT 'JOBS_CREATED',j.id,j.title,j.status,j.created_at FROM jobs j
 UNION ALL SELECT 'JOBS_FIRST_PUBLISHED',j.id,j.title,j.status,j.published_at FROM jobs j WHERE j.published_at IS NOT NULL
 UNION ALL SELECT 'APPLICATIONS_APPLIED',a.id,j.title,a.status,a.applied_at FROM applications a JOIN jobs j ON j.id=a.job_id
), ranked AS (
 SELECT e.*, row_number() OVER(PARTITION BY metric ORDER BY ts DESC,id DESC) AS rank
 FROM events e CROSS JOIN args x WHERE e.ts>=x.first_day::timestamp AND e.ts<(x.last_day+1)::timestamp
), metrics AS (
 SELECT unnest(ARRAY['STUDENTS_CREATED','RECRUITERS_CREATED','COMPANIES_CREATED','JOBS_CREATED','JOBS_FIRST_PUBLISHED','APPLICATIONS_APPLIED']) AS metric
), totals AS (
 SELECT m.metric,count(r.id) AS total FROM metrics m LEFT JOIN ranked r USING(metric) GROUP BY m.metric
), day_counts AS (
 SELECT ts::date AS day, count(*) AS n FROM ranked WHERE metric='JOBS_CREATED' GROUP BY ts::date
), public_count AS (
 SELECT count(*) AS n FROM jobs j JOIN companies c ON c.id=j.company_id CROSS JOIN args x
 WHERE j.status='ACTIVE' AND c.status='VERIFIED' AND (j.deadline IS NULL OR j.deadline>=x.current_day)
), statuses AS (SELECT status,count(*) AS n FROM jobs GROUP BY status)
SELECT jsonb_build_object(
 'current',jsonb_build_object(
  'STUDENTS',(SELECT count(*) FROM users WHERE role='STUDENT'),
  'RECRUITERS',(SELECT count(*) FROM users WHERE role='COMPANY'),
  'COMPANIES',(SELECT count(*) FROM companies),
  'COMPANIES_PENDING',(SELECT count(*) FROM companies WHERE status='PENDING'),
  'JOBS_ALL',(SELECT count(*) FROM jobs),
  'JOBS_PUBLIC',(SELECT n FROM public_count),
  'APPLICATIONS_ALL',(SELECT count(*) FROM applications)),
 'period',(SELECT jsonb_object_agg(metric,total) FROM totals),
 'jobStatuses',(SELECT jsonb_object_agg(s.status,coalesce(n,0)) FROM unnest(ARRAY['DRAFT','PENDING_APPROVAL','ACTIVE','CLOSED','REJECTED','EXPIRED']) AS s(status) LEFT JOIN statuses USING(status)),
 'chart',(SELECT jsonb_agg(jsonb_build_object('date', d.day::date,'jobsCreated',coalesce(c.n,0)) ORDER BY d.day)
    FROM args x CROSS JOIN LATERAL generate_series(x.first_day::timestamp,x.last_day::timestamp,interval '1 day') d(day) LEFT JOIN day_counts c ON c.day=d.day::date),
 'periodRecords',(SELECT coalesce(jsonb_agg(jsonb_build_object('metric',metric,'id',id,'label',label,'status',status,'eventAt',ts) ORDER BY metric,rank),'[]'::jsonb)
    FROM ranked WHERE rank> (:'page'::integer-1)*:'size'::integer AND rank<=:'page'::integer*:'size'::integer)
);
COMMIT;
