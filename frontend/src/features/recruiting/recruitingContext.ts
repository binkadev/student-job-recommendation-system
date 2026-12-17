import { useEffect, useMemo, useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { httpClient } from "../../services/api/httpClient";
import { sessionVersion } from "../../services/auth/sessionVersion";
import { useSessionAlive } from "../account/useSessionAlive";

export type ContextRole = "candidate" | "recruiter";

export interface ContextTarget {
  companyId: number;
  studentId: number;
  jobId: number;
  applicationId?: number;
}

export interface RecruitingNameLookup {
  companies: Record<number, string>;
  students: Record<number, string>;
  jobs: Record<number, string>;
}

const EMPTY_LOOKUP: RecruitingNameLookup = { companies: {}, students: {}, jobs: {} };

interface Envelope<T> {
  success?: boolean;
  data?: T;
}

interface PageData<T> {
  items?: T[];
}

interface ApplicationItem {
  id?: number;
  studentId?: number;
  studentName?: string | null;
  studentEmail?: string | null;
  jobId?: number;
  jobTitle?: string | null;
  companyId?: number;
  companyName?: string | null;
}

interface SavedCandidateItem {
  studentId?: number;
  studentName?: string | null;
  studentEmail?: string | null;
  jobId?: number;
  jobTitle?: string | null;
}

interface JobItem {
  id?: number;
  title?: string | null;
  companyId?: number;
  companyName?: string | null;
}

interface CompanyItem {
  id?: number;
  companyName?: string | null;
}

function cleanText(value?: string | null): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function ingestApplication(lookup: RecruitingNameLookup, item: ApplicationItem | null | undefined) {
  if (!item) return;
  const companyName = cleanText(item.companyName);
  const studentLabel = cleanText(item.studentName) ?? cleanText(item.studentEmail);
  const jobTitle = cleanText(item.jobTitle);
  if (item.companyId && companyName) lookup.companies[item.companyId] = companyName;
  if (item.studentId && studentLabel) lookup.students[item.studentId] = studentLabel;
  if (item.jobId && jobTitle) lookup.jobs[item.jobId] = jobTitle;
}

export async function resolveRecruitingNames(
  role: ContextRole,
  targets: ContextTarget[],
  signal?: AbortSignal,
): Promise<RecruitingNameLookup> {
  if (!targets.length) return EMPTY_LOOKUP;

  const lookup: RecruitingNameLookup = { companies: {}, students: {}, jobs: {} };
  const companyIds = Array.from(new Set(targets.map((t) => t.companyId).filter((id) => id > 0)));
  const studentIds = Array.from(new Set(targets.map((t) => t.studentId).filter((id) => id > 0)));
  const jobIds = Array.from(new Set(targets.map((t) => t.jobId).filter((id) => id > 0)));
  const applicationIds = Array.from(
    new Set(targets.map((t) => t.applicationId).filter((id): id is number => typeof id === "number" && id > 0)),
  );

  if (role === "candidate") {
    try {
      const response = await httpClient.get<Envelope<ApplicationItem[]>>("/students/me/applications", { signal });
      const items = Array.isArray(response.data?.data) ? response.data.data : [];
      items.forEach((item) => ingestApplication(lookup, item));
    } catch {
      // Fail-soft: preserve IDs if enrichment fails.
    }

    if (signal?.aborted) return lookup;

    const missingJobIds = jobIds.filter((id) => !lookup.jobs[id]);
    await Promise.all(
      missingJobIds.map(async (jobId) => {
        try {
          const response = await httpClient.get<Envelope<JobItem>>(`/public/jobs/${jobId}`, { signal });
          const job = response.data?.data;
          const title = cleanText(job?.title);
          const companyName = cleanText(job?.companyName);
          if (title) lookup.jobs[jobId] = title;
          if (job?.companyId && companyName) lookup.companies[job.companyId] = companyName;
        } catch {
          // Public job may be closed or unreachable; fall back to company lookup or ID.
        }
      }),
    );

    if (signal?.aborted) return lookup;

    const missingCompanyIds = companyIds.filter((id) => !lookup.companies[id]);
    await Promise.all(
      missingCompanyIds.map(async (companyId) => {
        try {
          const response = await httpClient.get<Envelope<CompanyItem>>(`/public/companies/${companyId}`, { signal });
          const companyName = cleanText(response.data?.data?.companyName);
          if (companyName) lookup.companies[companyId] = companyName;
        } catch {
          // Fail-soft.
        }
      }),
    );

    return lookup;
  }

  // Recruiter role: use only owned company endpoints.
  const tasks: Promise<void>[] = [];

  tasks.push(
    httpClient
      .get<Envelope<CompanyItem>>("/companies/me", { signal })
      .then((response) => {
        const company = response.data?.data;
        const name = cleanText(company?.companyName);
        if (name) {
          if (company?.id) lookup.companies[company.id] = name;
          companyIds.forEach((id) => {
            if (!lookup.companies[id]) lookup.companies[id] = name;
          });
        }
      })
      .catch(() => undefined),
  );

  if (applicationIds.length > 0) {
    applicationIds.forEach((appId) => {
      tasks.push(
        httpClient
          .get<Envelope<ApplicationItem>>(`/companies/me/applications/${appId}`, { signal })
          .then((response) => ingestApplication(lookup, response.data?.data))
          .catch(() => undefined),
      );
    });
  }

  await Promise.all(tasks);
  if (signal?.aborted) return lookup;

  const missingJobs = jobIds.some((id) => !lookup.jobs[id]);
  const missingStudents = studentIds.some((id) => !lookup.students[id]);

  const fallbackTasks: Promise<void>[] = [];
  if (missingJobs) {
    fallbackTasks.push(
      httpClient
        .get<Envelope<PageData<JobItem>>>("/companies/me/jobs", { params: { page: 1, size: 100 }, signal })
        .then((response) => {
          const items = response.data?.data?.items ?? [];
          items.forEach((job) => {
            const title = cleanText(job.title);
            if (job.id && title) lookup.jobs[job.id] = title;
          });
        })
        .catch(() => undefined),
    );
  }
  if (missingStudents) {
    fallbackTasks.push(
      httpClient
        .get<Envelope<PageData<ApplicationItem>>>("/companies/me/applications", { params: { page: 1, size: 100 }, signal })
        .then((response) => {
          const items = response.data?.data?.items ?? [];
          items.forEach((item) => ingestApplication(lookup, item));
        })
        .catch(() => undefined),
    );
    fallbackTasks.push(
      httpClient
        .get<Envelope<PageData<SavedCandidateItem>>>("/companies/me/saved-candidates", { params: { page: 1, size: 100 }, signal })
        .then((response) => {
          const items = response.data?.data?.items ?? [];
          items.forEach((item) => {
            const label = cleanText(item.studentName) ?? cleanText(item.studentEmail);
            const jobTitle = cleanText(item.jobTitle);
            if (item.studentId && label && !lookup.students[item.studentId]) lookup.students[item.studentId] = label;
            if (item.jobId && jobTitle && !lookup.jobs[item.jobId]) lookup.jobs[item.jobId] = jobTitle;
          });
        })
        .catch(() => undefined),
    );
  }

  if (fallbackTasks.length > 0) {
    await Promise.all(fallbackTasks);
  }

  return lookup;
}

export function useRecruitingContext(role: ContextRole, targets: ContextTarget[]): RecruitingNameLookup {
  const { currentUser } = useAuth();
  const alive = useSessionAlive();
  const [lookup, setLookup] = useState<RecruitingNameLookup>(EMPTY_LOOKUP);

  const signature = useMemo(() => {
    if (!targets.length) return "";
    return targets
      .map((t) => `${t.companyId}:${t.studentId}:${t.jobId}:${t.applicationId ?? 0}`)
      .sort()
      .join("|");
  }, [targets]);

  const scopeKey = `${role}:${currentUser?.id ?? "anon"}:${sessionVersion()}:${signature}`;

  useEffect(() => {
    if (!signature) {
      setLookup(EMPTY_LOOKUP);
      return;
    }

    const controller = new AbortController();
    setLookup(EMPTY_LOOKUP);

    void resolveRecruitingNames(role, targets, controller.signal).then((resolved) => {
      if (!controller.signal.aborted && alive()) {
        setLookup(resolved);
      }
    });

    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, alive]);

  return lookup;
}

export function formatCompanyName(lookup: RecruitingNameLookup, companyId: number) {
  return lookup.companies[companyId] ?? `Công ty #${companyId}`;
}

export function formatStudentName(lookup: RecruitingNameLookup, studentId: number) {
  return lookup.students[studentId] ?? `Sinh viên #${studentId}`;
}

export function formatJobTitle(lookup: RecruitingNameLookup, jobId: number) {
  return lookup.jobs[jobId] ?? `Công việc #${jobId}`;
}
