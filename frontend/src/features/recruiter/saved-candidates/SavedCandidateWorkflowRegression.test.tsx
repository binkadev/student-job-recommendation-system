import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../../../app/providers/authContext";
import { ToastProvider } from "../../../components/feedback/ToastProvider";
import { AUTH_TOKEN_STORAGE_KEY, httpClient } from "../../../services/api/httpClient";
import { RecruiterCandidateRankingPage } from "../../../pages/recruiter/RecruiterCandidateRankingPage";
import { RecruiterCandidatesPage } from "../../../pages/recruiter/RecruiterCandidatesPage";
import { SavedCandidatesPage } from "./SavedCandidatesPage";
import { listAllSavedCandidates, type SavedCandidate } from "./savedCandidatesApi";

vi.mock("../../../services/api/httpClient", () => ({
  AUTH_TOKEN_STORAGE_KEY: "job-system:auth-token",
  httpClient: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}));

const envelope = (data: unknown) => ({ data: { success: true, message: "Success", errorCode: null, data } });
const pageOf = <T,>(items: T[], overrides: Partial<{ page: number; size: number; totalItems: number; totalPages: number }> = {}) => ({
  items,
  page: 1,
  size: 100,
  totalItems: items.length,
  totalPages: 1,
  ...overrides,
});

function makeSaved(overrides: Partial<SavedCandidate> = {}): SavedCandidate {
  return {
    id: 1,
    applicationId: 1,
    applicationStatus: "REVIEWED",
    revision: 0,
    studentId: 1,
    studentName: "Demo Student",
    studentEmail: "student@example.com",
    university: "PTIT",
    major: "CNTT",
    headline: "Java Backend Intern",
    jobId: 4,
    jobTitle: "Fullstack Developer Intern",
    cvFileId: 1,
    cvFileName: "demo_student_cv.pdf",
    note: "Hồ sơ nổi bật",
    savedAt: "2026-12-18T00:16:21",
    updatedAt: "2026-12-18T00:16:21",
    ...overrides,
  };
}

function makeApp(overrides: Record<string, unknown> = {}) {
  return {
    id: 9,
    status: "ACCEPTED",
    coverLetter: "Cover letter",
    studentId: 1,
    studentName: "Demo Student",
    studentEmail: "student@example.com",
    jobId: 2,
    jobTitle: "Java Spring Boot Intern",
    companyId: 1,
    companyName: "Demo Tech Company",
    cvFileId: 1,
    cvFileName: "demo_student_cv.pdf",
    appliedAt: "2026-12-19T13:58:38",
    reviewedAt: "2026-12-19T14:04:08",
    createdAt: "2026-12-19T13:58:38",
    updatedAt: "2026-12-19T14:04:08",
    ...overrides,
  };
}

function makeRankingApiRun(results: Record<string, unknown>[]) {
  return {
    id: 3,
    jobId: 2,
    jobTitle: "Java Spring Boot Intern",
    status: "SUCCESS",
    algorithm: "tfidf-cosine-hybrid",
    algorithmVersion: "bilingual-candidate-ranking-v3",
    startedAt: "2026-12-19T14:00:45",
    finishedAt: "2026-12-19T14:00:45",
    totalApplicationsScanned: results.length,
    eligibleCandidates: results.length,
    skippedNoCv: 0,
    skippedNotReady: 0,
    skippedTerminalStatus: 0,
    totalRanked: results.length,
    requestedPrimaryLimit: 30,
    requestedFallbackLimit: 30,
    results,
  };
}

function makeRankingApiResult(overrides: Record<string, unknown> = {}) {
  return {
    id: 7,
    applicationId: 9,
    studentId: 1,
    studentName: "Demo Student",
    studentEmail: "student@example.com",
    cvFileId: 1,
    cvFileName: "demo_student_cv.pdf",
    rankPosition: 1,
    rankingTier: "PRIMARY",
    tierRankPosition: 1,
    rankingScore: 0.51029,
    overallScore: 0.51029,
    textScore: 0.27059,
    skillScore: 0.75,
    scoringStrategy: "SAME_LANGUAGE_HYBRID",
    matchedSkills: ["Java", "Spring Boot"],
    missingSkills: ["Docker"],
    reason: "Phù hợp tốt",
    applicationStatus: "ACCEPTED",
    ...overrides,
  };
}

function renderRankingRoute() {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={["/recruiter/jobs/2/candidate-ranking"]}>
        <Routes>
          <Route path="/recruiter/jobs/:jobId/candidate-ranking" element={<RecruiterCandidateRankingPage />} />
          <Route path="/recruiter/saved-candidates" element={<SavedCandidatesPage />} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "company-A-token");
  localStorage.clear();
});

describe("SavedCandidate workflow regression suite (BUG-01A, BUG-01B, BUG-02)", () => {
  it("1 & 2 & 6: loads existing saved candidates on ranking mount, marks previously saved student under another application, and keeps another student unsaved", async () => {
    const preSaved = makeSaved({ id: 1, studentId: 1, applicationId: 1, jobId: 4, jobTitle: "Fullstack Developer Intern" });
    const runDetail = makeRankingApiRun([
      makeRankingApiResult({ id: 7, applicationId: 9, studentId: 1, studentName: "Demo Student", tierRankPosition: 1 }),
      makeRankingApiResult({ id: 8, applicationId: 12, studentId: 2, studentName: "Nguyen Minh Khoa", studentEmail: "khoa@example.com", tierRankPosition: 2, applicationStatus: "PENDING" }),
    ]);

    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/jobs/2") return envelope({ id: 2, title: "Java Spring Boot Intern", status: "ACTIVE", location: "HCMC", jobType: "INTERNSHIP", workingModel: "HYBRID" });
      if (url === "/companies/me/jobs/2/candidate-ranking-runs") return envelope(pageOf([runDetail]));
      if (url === "/companies/me/jobs/2/candidate-ranking-runs/3") return envelope(runDetail);
      if (url === "/companies/me/saved-candidates") return envelope(pageOf([preSaved]));
      throw new Error(`Unexpected GET ${url}`);
    });

    renderRankingRoute();

    const rows = await screen.findAllByRole("row");
    const student1Row = rows.find((row) => row.textContent?.includes("Demo Student"))!;
    const student2Row = rows.find((row) => row.textContent?.includes("Nguyen Minh Khoa"))!;

    expect(within(student1Row).getByRole("button", { name: "Đã lưu" })).toBeDisabled();
    expect(within(student1Row).getByTestId("ranking-saved-source-9")).toHaveTextContent("Từ Đơn #1");
    expect(within(student1Row).getByRole("link", { name: "Hồ sơ đã lưu" })).toHaveAttribute("href", "/recruiter/saved-candidates");

    expect(within(student2Row).getByRole("button", { name: "Lưu" })).toBeEnabled();
    expect(within(student2Row).queryByTestId("ranking-saved-source-12")).not.toBeInTheDocument();
  });

  it("3 & 4: saves from candidate ranking and preserves saved state after refresh (remount)", async () => {
    const user = userEvent.setup();
    const serverSaved: SavedCandidate[] = [];
    const runDetail = makeRankingApiRun([
      makeRankingApiResult({ id: 8, applicationId: 12, studentId: 2, studentName: "Nguyen Minh Khoa", studentEmail: "khoa@example.com", tierRankPosition: 1, applicationStatus: "PENDING" }),
    ]);

    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/jobs/2") return envelope({ id: 2, title: "Java Spring Boot Intern", status: "ACTIVE", location: "HCMC", jobType: "INTERNSHIP", workingModel: "HYBRID" });
      if (url === "/companies/me/jobs/2/candidate-ranking-runs") return envelope(pageOf([runDetail]));
      if (url === "/companies/me/jobs/2/candidate-ranking-runs/3") return envelope(runDetail);
      if (url === "/companies/me/saved-candidates") return envelope(pageOf([...serverSaved]));
      throw new Error(`Unexpected GET ${url}`);
    });

    vi.mocked(httpClient.post).mockImplementation(async (url, body) => {
      if (url === "/companies/me/saved-candidates") {
        expect(body).toEqual({ applicationId: 12, note: null });
        const created = makeSaved({ id: 2, applicationId: 12, studentId: 2, studentName: "Nguyen Minh Khoa", jobId: 2, jobTitle: "Java Spring Boot Intern", applicationStatus: "PENDING" });
        serverSaved.push(created);
        return envelope(created);
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    const firstMount = renderRankingRoute();
    const saveButton = await screen.findByRole("button", { name: "Lưu" });
    await user.click(saveButton);

    expect(await screen.findByRole("button", { name: "Đã lưu" })).toBeDisabled();
    expect(httpClient.post).toHaveBeenCalledTimes(1);

    // Simulate browser refresh by unmounting and remounting fresh
    firstMount.unmount();
    renderRankingRoute();

    expect(await screen.findByRole("button", { name: "Đã lưu" })).toBeDisabled();
  });

  it("5: prevents duplicate save clicks while in flight and handles HTTP 409 SAVED_CANDIDATE_ALREADY_EXISTS gracefully", async () => {
    const user = userEvent.setup();
    let resolveSave!: (value: unknown) => void;
    let rejectSave!: (reason?: unknown) => void;
    let savedList: SavedCandidate[] = [];
    const runDetail = makeRankingApiRun([
      makeRankingApiResult({ id: 7, applicationId: 9, studentId: 1, studentName: "Demo Student", tierRankPosition: 1 }),
    ]);

    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/jobs/2") return envelope({ id: 2, title: "Java Spring Boot Intern", status: "ACTIVE", location: "HCMC", jobType: "INTERNSHIP", workingModel: "HYBRID" });
      if (url === "/companies/me/jobs/2/candidate-ranking-runs") return envelope(pageOf([runDetail]));
      if (url === "/companies/me/jobs/2/candidate-ranking-runs/3") return envelope(runDetail);
      if (url === "/companies/me/saved-candidates") return envelope(pageOf(savedList));
      throw new Error(`Unexpected GET ${url}`);
    });

    vi.mocked(httpClient.post).mockImplementation(() => new Promise((res, rej) => { resolveSave = res; rejectSave = rej; }) as never);

    renderRankingRoute();
    const saveBtn = await screen.findByRole("button", { name: "Lưu" });

    // Rapid double click triggers only 1 POST
    await user.click(saveBtn);
    await user.click(saveBtn);
    expect(httpClient.post).toHaveBeenCalledTimes(1);

    // Server responds 409 because another tab saved student #1 via app #1
    savedList = [makeSaved({ id: 1, studentId: 1, applicationId: 1, jobId: 4, jobTitle: "Fullstack Developer Intern" })];
    rejectSave({ response: { status: 409, data: { errorCode: "SAVED_CANDIDATE_ALREADY_EXISTS", message: "Candidate is already saved" } } });
    void resolveSave;

    expect(await screen.findByRole("button", { name: "Đã lưu" })).toBeDisabled();
    expect(await screen.findByText("Ứng viên đã được lưu trước đó")).toBeInTheDocument();
    expect(await screen.findByTestId("ranking-saved-source-9")).toHaveTextContent("Từ Đơn #1");
  });

  it("7 & 8 & 9: handles multiple applications of same student, ACCEPTED application saving, source banner, and SavedCandidatesPage filter clarity", async () => {
    const user = userEvent.setup();
    const app9Accepted = makeApp({ id: 9, studentId: 1, jobId: 2, jobTitle: "Java Spring Boot Intern", status: "ACCEPTED" });
    const app1Reviewed = makeApp({ id: 1, studentId: 1, jobId: 4, jobTitle: "Fullstack Developer Intern", status: "REVIEWED" });
    const app15AcceptedUnsaved = makeApp({ id: 15, studentId: 3, studentName: "Le Thi Mai", studentEmail: "mai@example.com", jobId: 2, jobTitle: "Java Spring Boot Intern", status: "ACCEPTED" });
    const savedList: SavedCandidate[] = [
      makeSaved({ id: 1, studentId: 1, applicationId: 1, jobId: 4, jobTitle: "Fullstack Developer Intern", applicationStatus: "REVIEWED" }),
    ];

    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      if (url === "/companies/me/jobs") return envelope(pageOf([{ id: 2, companyId: 1, title: "Java Spring Boot Intern" }, { id: 4, companyId: 1, title: "Fullstack Developer Intern" }]));
      if (url === "/companies/me/applications") return envelope(pageOf([app9Accepted, app1Reviewed, app15AcceptedUnsaved]));
      if (url === "/companies/me/applications/9") return envelope(app9Accepted);
      if (url === "/companies/me/saved-candidates") return envelope(pageOf([...savedList]));
      throw new Error(`Unexpected GET ${url}`);
    });
    vi.mocked(httpClient.post).mockImplementation(async (url, body) => {
      if (url === "/companies/me/saved-candidates") {
        expect(body).toEqual({ applicationId: 15, note: null });
        const created = makeSaved({ id: 3, studentId: 3, studentName: "Le Thi Mai", applicationId: 15, jobId: 2, jobTitle: "Java Spring Boot Intern", applicationStatus: "ACCEPTED" });
        savedList.push(created);
        return envelope(created);
      }
      throw new Error(`Unexpected POST ${url}`);
    });

    // A) Candidate list: both app #9 and app #1 of student #1 show saved consistently; app #9 explicitly cites source Đơn #1; unsaved ACCEPTED app #15 CAN be saved
    const listView = render(
      <ToastProvider>
        <MemoryRouter initialEntries={["/recruiter/candidates"]}>
          <Routes>
            <Route path="/recruiter/candidates" element={<RecruiterCandidatesPage mode="list" />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );

    expect(await screen.findByTestId("candidate-saved-source-9")).toHaveTextContent("Đã lưu ứng viên từ Đơn #1 (Fullstack Developer Intern)");
    expect(screen.getByTestId("candidate-saved-source-1")).toHaveTextContent("Đã lưu từ đơn này (#1)");

    const maiRow = screen.getAllByRole("row").find((row) => row.textContent?.includes("Le Thi Mai"))!;
    const saveAcceptedBtn = within(maiRow).getByRole("button", { name: "Lưu hồ sơ" });
    expect(saveAcceptedBtn).toBeEnabled();
    // ACCEPTED remains terminal: status button disabled
    expect(within(maiRow).getByRole("button", { name: "Trạng thái" })).toBeDisabled();
    await user.click(saveAcceptedBtn);

    await waitFor(() => expect(httpClient.post).toHaveBeenCalledWith("/companies/me/saved-candidates", { applicationId: 15, note: null }));
    expect(await within(maiRow).findByRole("button", { name: "Đã lưu ứng viên" })).toBeDisabled();
    listView.unmount();

    // B) Candidate detail on ACCEPTED app #9 displays source-application banner + links to source app #1 and saved list
    const detailView = render(
      <AuthContext.Provider value={{
        currentUser: { id: "3", name: "Demo Tech Company", email: "company@example.com", role: "recruiter" },
        currentRole: "recruiter",
        isAuthenticated: true,
        isInitializing: false,
        login: vi.fn(),
        logout: vi.fn(),
      }}>
        <ToastProvider>
          <MemoryRouter initialEntries={["/recruiter/candidates/9"]}>
            <Routes>
              <Route path="/recruiter/candidates/:candidateId" element={<RecruiterCandidatesPage mode="detail" />} />
            </Routes>
          </MemoryRouter>
        </ToastProvider>
      </AuthContext.Provider>,
    );

    const banner = await screen.findByTestId("saved-candidate-source-banner");
    expect(banner).toHaveTextContent("Đơn #1 · Fullstack Developer Intern (Đã xem)");
    expect(within(banner).getByRole("link", { name: "Mở đơn nguồn #1" })).toHaveAttribute("href", "/recruiter/candidates/1");
    expect(within(banner).getByRole("link", { name: "Xem danh sách hồ sơ đã lưu" })).toHaveAttribute("href", "/recruiter/saved-candidates");
    detailView.unmount();

    // C) SavedCandidatesPage clarifies source-application filter semantics
    render(
      <ToastProvider>
        <MemoryRouter initialEntries={["/recruiter/saved-candidates"]}>
          <SavedCandidatesPage />
        </MemoryRouter>
      </ToastProvider>,
    );
    expect(await screen.findByTestId("saved-candidates-source-scope-note")).toHaveTextContent(/đơn ứng tuyển nguồn/i);
  });

  it("11: paginates beyond 100 saved candidates when loading all company saved candidates", async () => {
    const page1Items = Array.from({ length: 100 }, (_, index) => makeSaved({ id: index + 1, studentId: index + 1, applicationId: index + 1 }));
    const page2Items = [makeSaved({ id: 105, studentId: 105, applicationId: 205, studentName: "Student 105" })];

    vi.mocked(httpClient.get).mockImplementation(async (_url, config) => {
      const requestedPage = (config as { params?: { page?: number } })?.params?.page;
      if (requestedPage === 1) return envelope(pageOf(page1Items, { page: 1, size: 100, totalItems: 101, totalPages: 2 }));
      if (requestedPage === 2) return envelope(pageOf(page2Items, { page: 2, size: 100, totalItems: 101, totalPages: 2 }));
      throw new Error(`Unexpected page ${requestedPage}`);
    });

    const all = await listAllSavedCandidates();
    expect(all).toHaveLength(101);
    expect(all.some((item) => item.studentId === 105)).toBe(true);
    expect(httpClient.get).toHaveBeenCalledTimes(2);
  });

  it("12: isolates saved-candidate state between different company accounts", async () => {
    const runDetail = makeRankingApiRun([
      makeRankingApiResult({ id: 7, applicationId: 9, studentId: 1, studentName: "Demo Student", tierRankPosition: 1 }),
    ]);

    vi.mocked(httpClient.get).mockImplementation(async (url) => {
      const activeToken = sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
      if (url === "/jobs/2") return envelope({ id: 2, title: "Java Spring Boot Intern", status: "ACTIVE", location: "HCMC", jobType: "INTERNSHIP", workingModel: "HYBRID" });
      if (url === "/companies/me/jobs/2/candidate-ranking-runs") return envelope(pageOf([runDetail]));
      if (url === "/companies/me/jobs/2/candidate-ranking-runs/3") return envelope(runDetail);
      if (url === "/companies/me/saved-candidates") {
        // Company A has student #1 saved; Company B has no saved candidates
        return envelope(pageOf(activeToken === "company-A-token" ? [makeSaved({ studentId: 1, applicationId: 1 })] : []));
      }
      throw new Error(`Unexpected GET ${url}`);
    });

    // Mount as Company A -> student #1 is saved
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "company-A-token");
    const view = renderRankingRoute();
    expect(await screen.findByRole("button", { name: "Đã lưu" })).toBeDisabled();

    // Switch to Company B -> key changes and saved state resets cleanly (no stale Company A state!)
    sessionStorage.setItem(AUTH_TOKEN_STORAGE_KEY, "company-B-token");
    view.rerender(
      <ToastProvider>
        <MemoryRouter initialEntries={["/recruiter/jobs/2/candidate-ranking"]}>
          <Routes>
            <Route path="/recruiter/jobs/:jobId/candidate-ranking" element={<RecruiterCandidateRankingPage />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>,
    );

    expect(await screen.findByRole("button", { name: "Lưu" })).toBeEnabled();
  });
});
