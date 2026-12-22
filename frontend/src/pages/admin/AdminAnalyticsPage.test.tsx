import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { httpClient } from "../../services/api/httpClient";
import { AdminAnalyticsPage } from "./AdminAnalyticsPage";

vi.mock("../../services/api/httpClient", () => ({ httpClient: { get: vi.fn() } }));
vi.mock("recharts", () => {
  const pass = ({ children }: { children?: React.ReactNode }) => <div>{children}</div>;
  return {
    ResponsiveContainer: pass, CartesianGrid: pass, XAxis: pass, YAxis: pass, Tooltip: pass,
    Bar: pass, Line: pass,
    BarChart: ({ data }: { data: unknown }) => <pre data-testid="statuses">{JSON.stringify(data)}</pre>,
    LineChart: ({ data }: { data: unknown }) => <pre data-testid="trend">{JSON.stringify(data)}</pre>,
  };
});

afterEach(() => { cleanup(); vi.resetAllMocks(); });

it("uses full dashboard aggregates and daily series without treating public jobs as ACTIVE", async () => {
  vi.mocked(httpClient.get).mockImplementation(async (url) => {
    if (url === "/admin/users") return { data: { data: { totalItems: 2 } } };
    expect(url).toBe("/admin/dashboard");
    return { data: { data: {
      fromDate: "2026-11-24", toDate: "2026-12-23",
      current: { JOBS_ALL: 15177, JOBS_PUBLIC: 120, APPLICATIONS_ALL: 330, COMPANIES: 40, STUDENTS: 100, RECRUITERS: 40 },
      jobStatuses: { DRAFT: 3, PENDING_APPROVAL: 4, ACTIVE: 170, CLOSED: 10000, REJECTED: 4000, EXPIRED: 1000 },
      dailyJobsCreated: [{ date: "2026-12-22", jobsCreated: 36 }, { date: "2026-12-23", jobsCreated: 42 }],
    } } };
  });
  render(<AdminAnalyticsPage />);
  expect(await screen.findByText("15.177")).toBeInTheDocument();
  expect(screen.getByText("15.007")).toBeInTheDocument();
  expect(screen.getByText("330")).toBeInTheDocument();
  expect(screen.getByText("170")).toBeInTheDocument();
  expect(screen.queryByText("CV")).not.toBeInTheDocument();
  expect(JSON.parse(screen.getByTestId("statuses").textContent!)).toEqual(expect.arrayContaining([
    { label: "Đang tuyển", value: 170 }, { label: "Đã đóng", value: 10000 },
  ]));
  expect(JSON.parse(screen.getByTestId("trend").textContent!)).toEqual([
    { label: "22/12", jobs: 36 }, { label: "23/12", jobs: 42 },
  ]);
  expect(screen.getByText("Việc làm tạo mới (24/11/2026 – 23/12/2026)")).toBeInTheDocument();
  expect(httpClient.get).toHaveBeenCalledTimes(2);
});

it("shows an error rather than zero metrics when the dashboard is unavailable", async () => {
  vi.mocked(httpClient.get).mockRejectedValue(new Error("offline"));
  render(<AdminAnalyticsPage />);
  expect(await screen.findByText(/offline|không thể/i)).toBeInTheDocument();
  expect(screen.queryByText("Tổng việc làm")).not.toBeInTheDocument();
});
