import fs from 'node:fs';
import assert from 'node:assert/strict';
const doc=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const ns=doc.namespace;assert.match(ns,/^[a-z][a-z0-9-]{3,31}$/);
const rows=doc.jobs;assert.ok(rows.length>0&&rows.length<=26);
const legal=new Set(['DRAFT','PENDING_APPROVAL','ACTIVE','CLOSED','REJECTED','EXPIRED']);
const int=(number)=>{assert.ok(Number.isSafeInteger(number)&&number>0);return String(number);};
const quote=(value)=>"'"+value.replaceAll("'","''")+"'";
const records=rows.map(row=>{
  assert.match(row.created,/^2026-(07|08|09|10|11|12)-[0-3][0-9]T[0-2][0-9]:[0-5][0-9]:[0-5][0-9]$/);
  assert.ok(row.title.endsWith(' ['+ns+'] '+row.key));
  assert.match(row.key,/^job-[0-9]{1,2}$/);
  assert.ok(legal.has(row.status));
  return '('+[int(row.id),int(row.companyId),quote(row.title),quote(row.status),quote(row.created)].join(', ')+')';
});
console.log(String.raw`
\set ON_ERROR_STOP on
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '60s';
SET LOCAL TIME ZONE 'Asia/Ho_Chi_Minh';
CREATE TEMP TABLE signed_fixture(id bigint PRIMARY KEY, company_id bigint, title text, status text, created timestamp) ON COMMIT DROP;
INSERT INTO signed_fixture VALUES
`+records.join(',\n')+String.raw`;
CREATE TEMP TABLE guard(k text PRIMARY KEY, v text) ON COMMIT DROP;
INSERT INTO guard VALUES ('db', :'expected_db'), ('namespace', `+quote(ns)+String.raw`);
DO $body$
DECLARE hits integer;
BEGIN
  IF current_database()<>(SELECT v FROM guard WHERE k='db') THEN RAISE EXCEPTION 'Wrong database'; END IF;
  IF EXISTS(SELECT 1 FROM signed_fixture WHERE created<timestamp '2026-07-01' OR created+interval '1 hour'>localtimestamp)
  THEN RAISE EXCEPTION 'History must be elapsed, with enough room for dependent events'; END IF;
  PERFORM 1 FROM jobs j JOIN signed_fixture f ON f.id=j.id FOR UPDATE OF j;
  SELECT count(*) INTO hits FROM signed_fixture f JOIN jobs j USING(id)
  JOIN companies c ON c.id=j.company_id JOIN users u ON u.id=c.user_id
  WHERE j.title=f.title AND j.company_id=f.company_id AND j.status=f.status
  AND strpos(c.company_name,'['||(SELECT v FROM guard WHERE k='namespace')||']')>0
  AND strpos(lower(u.email),(SELECT v FROM guard WHERE k='namespace')||'-company-')=1
  AND (j.published_at IS NOT NULL)=(f.status IN ('ACTIVE','CLOSED','EXPIRED'));
  IF hits<>(SELECT count(*) FROM signed_fixture) THEN RAISE EXCEPTION 'Fixture owner, status, ID or publish history mismatch'; END IF;
  IF EXISTS(SELECT 1 FROM job_moderation_events e JOIN signed_fixture f ON e.job_id=f.id
      WHERE e.to_status NOT IN ('DRAFT','PENDING_APPROVAL','ACTIVE','REJECTED','CLOSED','EXPIRED'))
  THEN RAISE EXCEPTION 'Unexpected audit event'; END IF;
  IF EXISTS(SELECT 1 FROM signed_fixture f LEFT JOIN LATERAL
      (SELECT to_status FROM job_moderation_events WHERE job_id=f.id ORDER BY id DESC LIMIT 1) e ON true
      WHERE e.to_status IS DISTINCT FROM f.status)
  THEN RAISE EXCEPTION 'Audit history does not end at the manifest status'; END IF;
  IF EXISTS(SELECT 1 FROM signed_fixture f JOIN applications a ON a.job_id=f.id WHERE a.applied_at < f.created+interval '20 minutes')
  THEN RAISE EXCEPTION 'Application would predate publication'; END IF;
END $body$;
WITH company_start AS (SELECT company_id,min(created)-interval '1 hour' AS first_at FROM signed_fixture GROUP BY company_id),
adjust_company AS (
  UPDATE companies c SET created_at=least(c.created_at, x.first_at) FROM company_start x
  WHERE c.id=x.company_id RETURNING c.user_id,x.first_at
)
UPDATE users u SET created_at=least(u.created_at, x.first_at) FROM adjust_company x WHERE u.id=x.user_id;
UPDATE jobs j SET created_at=f.created,
 published_at=CASE WHEN j.published_at IS NOT NULL THEN f.created+interval '20 minutes' END,
 closed_at=CASE WHEN j.closed_at IS NOT NULL THEN f.created+interval '30 minutes' END
FROM signed_fixture f WHERE j.id=f.id;
UPDATE job_moderation_events a SET created_at=(f.created+CASE a.to_status
  WHEN 'DRAFT' THEN interval '0 minutes'
  WHEN 'PENDING_APPROVAL' THEN interval '10 minutes'
  WHEN 'ACTIVE' THEN interval '20 minutes'
  WHEN 'REJECTED' THEN interval '20 minutes'
  ELSE interval '30 minutes' END) AT TIME ZONE 'Asia/Ho_Chi_Minh'
FROM signed_fixture f WHERE a.job_id=f.id;
SELECT j.id, j.company_id, j.status, j.created_at, j.published_at, j.closed_at FROM jobs j JOIN signed_fixture f ON f.id=j.id
ORDER BY j.created_at, j.id;
\if :{?apply_history}
  \if :apply_history
    COMMIT;
  \else
    ROLLBACK;
  \endif
\else
  ROLLBACK;
\endif
`);

