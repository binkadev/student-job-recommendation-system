import { beforeEach, describe, expect, it, vi } from "vitest";
import { candidateMenu, recruiterMenu } from "../../constants/menu";
import { httpClient } from "../../services/api/httpClient";
import {
  formatCompanyName,
  formatJobTitle,
  formatStudentName,
  resolveRecruitingNames,
} from "./recruitingContext";

vi.mock("../../services/api/httpClient", () => ({
  httpClient: { get: vi.fn() },
}));

function flattenMenuPaths(items: typeof candidateMenu): string[] {
  return items.flatMap((item) => [
    ...(item.path ? [item.path] : []),
    ...(item.children ? flattenMenuPaths(item.children) : []),
  ]);
}

describe("Recruitment navigation menus", () => {
  it("exposes interviews, invitations, and messages in candidateMenu", () => {
    const paths = flattenMenuPaths(candidateMenu);
    expect(paths).toContain("/candidate/applications");
    expect(paths).toContain("/candidate/interviews");
    expect(paths).toContain("/candidate/invitations");
    expect(paths).toContain("/candidate/messages");
  });

  it("exposes interviews, invitations, messages, and notifications in recruiterMenu", () => {
    const paths = flattenMenuPaths(recruiterMenu);
    expect(paths).toContain("/recruiter/candidates");
    expect(paths).toContain("/recruiter/saved-candidates");
    expect(paths).toContain("/recruiter/interviews");
    expect(paths).toContain("/recruiter/invitations");
    expect(paths).toContain("/recruiter/messages");
    expect(paths).toContain("/recruiter/settings/notifications");
  });
});

describe("resolveRecruitingNames", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  it("resolves candidate names from owned applications and public job fallback for unapplied invitations", async () => {
    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/students/me/applications") {
        return {
          data: {
            success: true,
            data: [
              {
                id: 284,
                studentId: 31,
                studentName: "Nguyễn Minh An",
                jobId: 83,
                jobTitle: "Data Analyst Intern",
                companyId: 7,
                companyName: "Minh Phát Technology Demo",
              },
            ],
          },
        };
      }
      if (url === "/public/jobs/85") {
        return {
          data: {
            success: true,
            data: { id: 85, title: "DevOps Intern", companyId: 7, companyName: "Minh Phát Technology Demo" },
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const lookup = await resolveRecruitingNames("candidate", [
      { companyId: 7, studentId: 31, jobId: 83, applicationId: 284 },
      { companyId: 7, studentId: 31, jobId: 85 },
    ]);

    expect(formatCompanyName(lookup, 7)).toBe("Minh Phát Technology Demo");
    expect(formatStudentName(lookup, 31)).toBe("Nguyễn Minh An");
    expect(formatJobTitle(lookup, 83)).toBe("Data Analyst Intern");
    expect(formatJobTitle(lookup, 85)).toBe("DevOps Intern");
  });

  it("resolves recruiter names from owned company, applications, jobs, and saved candidates", async () => {
    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/companies/me") {
        return { data: { success: true, data: { id: 7, companyName: "Minh Phát Technology Demo" } } };
      }
      if (url === "/companies/me/jobs") {
        return { data: { success: true, data: { items: [{ id: 85, title: "DevOps Intern" }] } } };
      }
      if (url === "/companies/me/applications") {
        return {
          data: {
            success: true,
            data: { items: [{ id: 284, studentId: 31, studentName: "Nguyễn Minh An", jobId: 83, jobTitle: "Data Analyst Intern" }] },
          },
        };
      }
      if (url === "/companies/me/saved-candidates") {
        return {
          data: {
            success: true,
            data: { items: [{ studentId: 33, studentName: "Lê Bình Demo", jobId: 83, jobTitle: "Data Analyst Intern" }] },
          },
        };
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    const lookup = await resolveRecruitingNames("recruiter", [
      { companyId: 7, studentId: 31, jobId: 85 },
      { companyId: 7, studentId: 33, jobId: 85 },
    ]);

    expect(formatCompanyName(lookup, 7)).toBe("Minh Phát Technology Demo");
    expect(formatStudentName(lookup, 31)).toBe("Nguyễn Minh An");
    expect(formatStudentName(lookup, 33)).toBe("Lê Bình Demo");
    expect(formatJobTitle(lookup, 85)).toBe("DevOps Intern");
  });

  it("falls back gracefully to numeric IDs when enrichment requests fail", async () => {
    vi.mocked(httpClient.get).mockRejectedValue(new Error("Network error"));

    const lookup = await resolveRecruitingNames("candidate", [{ companyId: 7, studentId: 31, jobId: 85 }]);

    expect(formatCompanyName(lookup, 7)).toBe("Công ty #7");
    expect(formatStudentName(lookup, 31)).toBe("Sinh viên #31");
    expect(formatJobTitle(lookup, 85)).toBe("Công việc #85");
  });
});
