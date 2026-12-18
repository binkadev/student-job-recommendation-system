import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpClient } from "../../services/api/httpClient";
import { AdminDashboardPage } from "./AdminDashboardPage";

vi.mock("../../services/api/httpClient", () => ({
  httpClient: {
    get: vi.fn(),
  },
}));

vi.mock("recharts", () => ({
  ResponsiveContainer: ({ children }: { children: React.ReactNode }) => <div data-testid="chart">{children}</div>,
  BarChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  LineChart: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  CartesianGrid: () => null,
  XAxis: () => null,
  YAxis: () => null,
  Tooltip: () => null,
  Bar: () => null,
  Line: () => null,
}));

const mockedGet = vi.mocked(httpClient.get);

beforeEach(() => {
  vi.resetAllMocks();
  mockedGet.mockImplementation(async (url, config) => {
    const params = (config?.params ?? {}) as Record<string, unknown>;
    if (url === "/public/statistics") {
      return { data: { success: true, message: "Success", data: { totalJobs: 16, totalCompanies: 2, totalStudents: 8, totalApplications: 8 } } };
    }
    if (url === "/admin/users" && params.role === "STUDENT") {
      return { data: { success: true, message: "Success", data: { items: [], page: 1, size: 1, totalItems: 8, totalPages: 8 } } };
    }
    if (url === "/admin/users" && params.role === "COMPANY") {
      return { data: { success: true, message: "Success", data: { items: [], page: 1, size: 1, totalItems: 2, totalPages: 2 } } };
    }
    if (url === "/admin/companies" && params.status === "PENDING") {
      return { data: { success: true, message: "Success", data: { items: [], page: 1, size: 1, totalItems: 1, totalPages: 1 } } };
    }
    if (url === "/admin/companies") {
      return { data: { success: true, message: "Success", data: { items: [], page: 1, size: 1, totalItems: 2, totalPages: 2 } } };
    }
    if (url === "/jobs" && params.status === "PENDING_APPROVAL") {
      return {
        data: {
          success: true,
          message: "Success",
          data: {
            items: [{ id: 99, companyId: 2, companyName: "Apex Cloud", title: "Pending Job", status: "PENDING_APPROVAL", deadline: null, publishedAt: null, createdAt: "2026-12-18T10:00:00" }],
            page: 1,
            size: 100,
            totalItems: 1,
            totalPages: 1,
          },
        },
      };
    }
    return { data: { success: true, message: "Success", data: { items: [], page: 1, size: 100, totalItems: 0, totalPages: 0 } } };
  });
});

describe("AdminDashboardPage", () => {
  it("renders genuine backend KPIs and omits unsupported hardcoded zero cards", async () => {
    render(
      <MemoryRouter>
        <AdminDashboardPage />
      </MemoryRouter>,
    );

    expect(await screen.findByText("Tổng ứng viên")).toBeInTheDocument();
    expect(screen.getByText("Tổng nhà tuyển dụng")).toBeInTheDocument();
    expect(screen.getByText("Tổng doanh nghiệp")).toBeInTheDocument();
    expect(screen.getByText("Tổng việc làm")).toBeInTheDocument();
    expect(screen.getByText("Tổng đơn ứng tuyển")).toBeInTheDocument();
    expect(screen.getAllByText("Tin chờ duyệt").length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Công ty chờ xác thực")).toBeInTheDocument();

    expect(screen.queryByText("CV đã tải lên")).not.toBeInTheDocument();
    expect(screen.queryByText("Báo cáo chưa xử lý")).not.toBeInTheDocument();
  });
});
