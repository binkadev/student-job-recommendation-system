import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { expect, it, vi } from "vitest";
import { httpClient } from "../../services/api/httpClient";
import { AdminDashboardPage } from "./AdminDashboardPage";

vi.mock("../../services/api/httpClient", () => ({ httpClient: { get: vi.fn() } }));
vi.mock("recharts", () => ({
  ResponsiveContainer: () => null, LineChart: () => null, CartesianGrid: () => null,
  XAxis: () => null, YAxis: () => null, Tooltip: () => null, Line: () => null,
}));

it("sends Vietnam calendar strings and opens drill-down using the applied range", async () => {
  const get = vi.mocked(httpClient.get);
  get.mockImplementation(async (url, config) => url.endsWith("/records") ? {
    data: { data: { items: [{ id: 99, label: "Java intern", status: "DRAFT", eventAt: "2026-01-10T00:00:00" }],
      totalItems: 1, totalPages: 1 } },
  } : {
    data: { data: {
      fromDate: (config?.params as Record<string, string> | undefined)?.fromDate ?? "2026-01-01", toDate: (config?.params as Record<string, string> | undefined)?.toDate ?? "2026-01-30",
      current: { STUDENTS: 12 }, period: { JOBS_CREATED: 1 }, jobStatuses: {}, dailyJobsCreated: [],
    } },
  });
  render(<MemoryRouter><AdminDashboardPage /></MemoryRouter>);
  await screen.findByText("Tổng ứng viên");
  fireEvent.change(screen.getByLabelText("Từ ngày"), { target: { value: "2026-01-10" } });
  fireEvent.change(screen.getByLabelText("Đến ngày"), { target: { value: "2026-01-10" } });
  fireEvent.click(screen.getByRole("button", { name: "Áp dụng" }));
  fireEvent.click(await screen.findByRole("button", { name: /Tin tạo mới/ }));
  expect(await screen.findByRole("link", { name: "Java intern" })).toHaveAttribute("href", "/admin/jobs/99");
  expect(get).toHaveBeenCalledWith("/admin/dashboard/records", { params: expect.objectContaining({
    metric: "JOBS_CREATED", fromDate: "2026-01-10", toDate: "2026-01-10", page: 1,
  }) });
});
