import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { httpClient } from "../../services/api/httpClient";
import { AdminDashboardPage } from "./AdminDashboardPage";

vi.mock("../../services/api/httpClient", () => ({ httpClient: { get: vi.fn() } }));

const get = vi.mocked(httpClient.get);
const current = { STUDENTS: 12, RECRUITERS: 4, COMPANIES: 3, JOBS_ALL: 6, JOBS_PUBLIC: 2, APPLICATIONS_ALL: 1, COMPANIES_PENDING: 1 };
const period = { STUDENTS_CREATED: 2, RECRUITERS_CREATED: 1, COMPANIES_CREATED: 1, JOBS_CREATED: 1, JOBS_FIRST_PUBLISHED: 1, APPLICATIONS_APPLIED: 0 };
const jobStatuses = { ACTIVE: 3, CLOSED: 1, DRAFT: 1, PENDING_APPROVAL: 1, REJECTED: 0, EXPIRED: 0 };
const dashboard = (fromDate = "2026-01-01", toDate = "2026-01-30") => ({
  fromDate, toDate, asOf: "2026-01-30T00:30:00+07:00", current, period, jobStatuses,
  dailyJobsCreated: [{ date: fromDate, jobsCreated: 1 }],
});
const renderDashboard = () => render(<MemoryRouter><AdminDashboardPage /></MemoryRouter>);

beforeEach(() => {
  vi.setSystemTime(new Date("2026-01-29T17:30:00Z"));
  get.mockImplementation(async (url, config) => {
    const params = config?.params as Record<string, string | undefined> | undefined;
    if (url.endsWith("/records")) {
      const company = params?.metric === "COMPANIES_PENDING";
      const empty = params?.status === "REJECTED";
      return { data: { data: {
        items: empty ? [] : [{ id: 99, label: company ? "Doanh nghiệp thử nghiệm" : "Java intern", status: company ? "PENDING" : "DRAFT", eventAt: "2026-01-10T00:00:00" }],
        totalItems: empty ? 0 : 1, totalPages: empty ? 0 : 1,
      } } };
    }
    return { data: { data: dashboard(params?.fromDate, params?.toDate) } };
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.resetAllMocks();
});

it("uses the applied inclusive Vietnam date for both the metric and the chart's record query", async () => {
  renderDashboard();
  await screen.findByRole("button", { name: "Tổng ứng viên 12" });
  fireEvent.change(screen.getByLabelText("Từ ngày"), { target: { value: "2026-01-10" } });
  fireEvent.change(screen.getByLabelText("Đến ngày"), { target: { value: "2026-01-10" } });
  fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
  await screen.findByRole("button", { name: "10/01/2026 · 1 tin tạo mới" });
  fireEvent.click(screen.getByRole("button", { name: "Tin tạo mới 1" }));
  const dialog = await screen.findByRole("dialog");
  expect(await within(dialog).findByRole("link", { name: "Java intern" })).toHaveAttribute("href", "/admin/jobs/99");
  expect(get).toHaveBeenLastCalledWith("/admin/dashboard/records", { params: {
    metric: "JOBS_CREATED", status: undefined, page: 1, size: 20, fromDate: "2026-01-10", toDate: "2026-01-10",
  } });

  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "10/01/2026 · 1 tin tạo mới" }));
  await within(await screen.findByRole("dialog")).findByText("1 bản ghi");
  expect(get).toHaveBeenLastCalledWith("/admin/dashboard/records", { params: expect.objectContaining({
    metric: "JOBS_CREATED", fromDate: "2026-01-10", toDate: "2026-01-10",
  }) });
});

it("uses Vietnam midnight for all three date presets and leaves current metric requests unfiltered", async () => {
  renderDashboard();
  await screen.findByRole("button", { name: "Tin đang công khai 2" });
  for (const [label, fromDate] of [["Hôm nay", "2026-01-30"], ["7 ngày qua", "2026-01-24"], ["30 ngày qua", "2026-01-01"]]) {
    fireEvent.click(screen.getByRole("button", { name: label }));
    await waitFor(() => expect(get).toHaveBeenLastCalledWith("/admin/dashboard", { params: { fromDate, toDate: "2026-01-30" } }));
    expect(screen.getByLabelText("Từ ngày")).toHaveValue(fromDate);
  }

  expect(screen.getByRole("button", { name: "Đang tuyển 3" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Tin đang công khai 2" }));
  await within(await screen.findByRole("dialog")).findByText("1 bản ghi");
  expect(get).toHaveBeenLastCalledWith("/admin/dashboard/records", { params: {
    metric: "JOBS_PUBLIC", status: undefined, page: 1, size: 20,
  } });
});

it("validates custom dates and opens the verification queue and empty status as distinct metrics", async () => {
  renderDashboard();
  await screen.findByRole("button", { name: "Doanh nghiệp chờ xác thực 1" });
  const initialCalls = get.mock.calls.length;
  fireEvent.change(screen.getByLabelText("Từ ngày"), { target: { value: "2026-01-30" } });
  fireEvent.change(screen.getByLabelText("Đến ngày"), { target: { value: "2026-01-10" } });
  fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
  expect(screen.getByRole("alert")).toHaveTextContent("Đến ngày phải bằng hoặc sau Từ ngày.");
  expect(get).toHaveBeenCalledTimes(initialCalls);
  fireEvent.click(screen.getByRole("button", { name: "Doanh nghiệp chờ xác thực 1" }));
  const link = await within(await screen.findByRole("dialog")).findByRole("link", { name: "Doanh nghiệp thử nghiệm" });
  expect(link).toHaveAttribute("href", "/admin/companies/99/verification");
  fireEvent.keyDown(document, { key: "Escape" });
  fireEvent.click(screen.getByRole("button", { name: "Từ chối 0" }));
  expect(await screen.findByText("Không có bản ghi trong phạm vi này.")).toBeVisible();
  expect(get).toHaveBeenLastCalledWith("/admin/dashboard/records", { params: {
    metric: "JOBS_BY_STATUS", status: "REJECTED", page: 1, size: 20,
  } });
});
