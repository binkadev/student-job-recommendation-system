import { useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Pagination } from "../../components/common/Pagination";
import { PageContainer } from "../../components/common/PageContainer";
import { PageHeader } from "../../components/common/PageHeader";
import { LoadingState } from "../../components/feedback/LoadingState";
import { ErrorState } from "../../components/feedback/ErrorState";
import { EmptyState } from "../../components/feedback/EmptyState";
import { Button } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { useAsyncData } from "../../hooks/useAsyncData";
import { httpClient } from "../../services/api/httpClient";

type DateFilter = { fromDate: string; toDate: string };
type JobStatus = "DRAFT" | "PENDING_APPROVAL" | "ACTIVE" | "CLOSED" | "REJECTED" | "EXPIRED";
type Metric = { key: string; label: string; entity: string; period?: boolean; status?: JobStatus };
type Dashboard = DateFilter & {
  asOf: string;
  current: Record<string, number>;
  period: Record<string, number>;
  jobStatuses: Record<JobStatus, number>;
  dailyJobsCreated: { date: string; jobsCreated: number }[];
};
type Row = { id: number; label: string; status: string; eventAt: string };
type RecordPage = { items: Row[]; totalItems: number; totalPages: number };
type RecordSelection = { metric: Metric; date?: string };
type ApiResponse<T> = { data: T };

const currentMetrics: Metric[] = [
  { key: "STUDENTS", label: "Tổng ứng viên", entity: "users" },
  { key: "RECRUITERS", label: "Tổng nhà tuyển dụng", entity: "users" },
  { key: "COMPANIES", label: "Tổng doanh nghiệp", entity: "companies" },
  { key: "COMPANIES_PENDING", label: "Công ty chờ xác thực", entity: "companies" },
  { key: "JOBS_ALL", label: "Tổng việc làm", entity: "jobs" },
  { key: "JOBS_PUBLIC", label: "Tin đang công khai", entity: "jobs" },
  { key: "APPLICATIONS_ALL", label: "Tổng đơn ứng tuyển", entity: "applications" },
];
const periodMetrics: Metric[] = [
  { key: "STUDENTS_CREATED", label: "Ứng viên đăng ký", entity: "users", period: true },
  { key: "RECRUITERS_CREATED", label: "Nhà tuyển dụng đăng ký", entity: "users", period: true },
  { key: "COMPANIES_CREATED", label: "Doanh nghiệp tạo mới", entity: "companies", period: true },
  { key: "JOBS_CREATED", label: "Tin tạo mới", entity: "jobs", period: true },
  { key: "JOBS_FIRST_PUBLISHED", label: "Tin đăng lần đầu", entity: "jobs", period: true },
  { key: "APPLICATIONS_APPLIED", label: "Lượt ứng tuyển", entity: "applications", period: true },
];
const statusLabels: Record<JobStatus, string> = {
  DRAFT: "Tin nháp", PENDING_APPROVAL: "Tin chờ duyệt", ACTIVE: "Tin ở trạng thái Active",
  CLOSED: "Tin đã đóng", REJECTED: "Tin bị từ chối", EXPIRED: "Tin đã chuyển hết hạn",
};
const statusMetrics: Metric[] = (Object.keys(statusLabels) as JobStatus[]).map((status) => ({
  key: "JOBS_BY_STATUS", label: statusLabels[status], entity: "jobs", status,
}));
const formatCount = (value: number) => new Intl.NumberFormat("vi-VN").format(value);
const formatDay = (date: string) => date.split("-").reverse().join("/");

export function AdminDashboardPage() {
  const [filters, setFilters] = useState<DateFilter>();
  const [selection, setSelection] = useState<RecordSelection>();
  const [refresh, setRefresh] = useState(0);
  const dashboard = useAsyncData(async () => {
    const response = await httpClient.get<ApiResponse<Dashboard>>("/admin/dashboard", { params: filters });
    return response.data.data;
  }, [filters, refresh]);

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSelection(undefined);
    setFilters({ fromDate: String(form.get("fromDate")), toDate: String(form.get("toDate")) });
  }

  const data = dashboard.data;
  return (
    <PageContainer>
      <PageHeader title="Tổng quan quản trị" description="Thống kê theo ngày Việt Nam (UTC+7)." />
      <form onSubmit={applyDates} className="mb-5 flex flex-wrap items-end gap-3"
        key={filters ? filters.fromDate + filters.toDate : data?.fromDate}>
        <Input label="Từ ngày" type="date" name="fromDate" required defaultValue={filters?.fromDate ?? data?.fromDate} />
        <Input label="Đến ngày" type="date" name="toDate" required defaultValue={filters?.toDate ?? data?.toDate} />
        <Button type="submit" disabled={dashboard.loading}>Áp dụng</Button>
        <Button type="button" variant="secondary" disabled={dashboard.loading} onClick={() => setRefresh(refresh + 1)}>Tải lại</Button>
      </form>
      {dashboard.loading && <LoadingState />}
      {!dashboard.loading && dashboard.error && <ErrorState message={dashboard.error} />}
      {!dashboard.loading && !dashboard.error && data && (
        <div className="space-y-6">
          <MetricGroup title="Hiện tại" metrics={currentMetrics} values={data.current}
            onSelect={(metric) => setSelection({ metric })} />
          <MetricGroup title="Tin theo trạng thái lưu" metrics={statusMetrics} values={data.jobStatuses}
            onSelect={(metric) => setSelection({ metric })} />
          <MetricGroup title={"Phát sinh từ " + formatDay(data.fromDate) + " đến " + formatDay(data.toDate)}
            metrics={periodMetrics} values={data.period} onSelect={(metric) => setSelection({ metric })} />
          {selection && <Records key={selection.metric.key + (selection.metric.status ?? "") + (selection.date ?? "")}
            selection={selection} range={data} onClose={() => setSelection(undefined)} />}
          <Card>
            <h2 className="mb-3 text-lg font-semibold">Tin tạo mới theo ngày</h2>
            <div className="h-64">
              <ResponsiveContainer>
                <LineChart data={data.dailyJobsCreated} onClick={(state) => {
                  const date = state.activeLabel;
                  if (typeof date === "string") setSelection({ metric: periodMetrics[3], date });
                }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="date" tickFormatter={(date: string) => formatDay(date).slice(0, 5)} />
                  <YAxis allowDecimals={false} />
                  <Tooltip labelFormatter={(date) => formatDay(String(date))} />
                  <Line dataKey="jobsCreated" name="Số tin" stroke="#237D70" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}

function MetricGroup({ title, metrics, values, onSelect }: {
  title: string; metrics: Metric[]; values: Record<string, number>; onSelect: (metric: Metric) => void;
}) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-semibold">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {metrics.map((metric) => (
          <button type="button" key={metric.status ?? metric.key}
            className="rounded-2xl border border-slate-200 bg-white p-4 text-left hover:border-teal-600"
            onClick={() => onSelect(metric)}>
            <span className="block text-sm font-medium text-slate-600">{metric.label}</span>
            <span className="block text-2xl font-bold tabular-nums">{formatCount(values[metric.status ?? metric.key])}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

function Records({ selection, range, onClose }: { selection: RecordSelection; range: DateFilter; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const { metric, date } = selection;
  const fromDate = date ?? range.fromDate;
  const toDate = date ?? range.toDate;
  const query = useAsyncData(async () => {
    const params = { metric: metric.key, status: metric.status, page, size: 20, ...(metric.period ? { fromDate, toDate } : {}) };
    const response = await httpClient.get<ApiResponse<RecordPage>>("/admin/dashboard/records", { params });
    return response.data.data;
  }, [metric, page, fromDate, toDate]);

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold">{metric.label}{date ? " - " + formatDay(date) : ""}</h2>
        <Button variant="secondary" onClick={onClose}>Đóng chi tiết</Button>
      </div>
      {query.loading && <LoadingState />}
      {!query.loading && query.error && <ErrorState message={query.error} />}
      {!query.loading && !query.error && query.data && (
        <>
          <p className="mb-3 text-sm" aria-live="polite">{formatCount(query.data.totalItems)} bản ghi</p>
          {query.data.items.length === 0 ? <EmptyState message="Không có bản ghi trong phạm vi này." /> :
            <div className="mb-3 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead><tr><th className="p-2">Mã</th><th className="p-2">Bản ghi</th><th className="p-2">Trạng thái</th><th className="p-2">Thời điểm (UTC+7)</th></tr></thead>
                <tbody>{query.data.items.map((record) => (
                  <tr key={record.id} className="border-t border-slate-200">
                    <td className="p-2">{record.id}</td>
                    <td className="p-2">
                      <Link className="text-teal-800 underline" to={"/admin/" + metric.entity + "/" + record.id
                        + (metric.status === "PENDING_APPROVAL" ? "/review" : "")}>{record.label}</Link>
                    </td>
                    <td className="p-2">{metric.entity === "jobs" ? (statusLabels[record.status as JobStatus] ?? record.status) : record.status}</td>
                    <td className="whitespace-nowrap p-2">{formatDay(record.eventAt.slice(0, 10))} {record.eventAt.slice(11, 16)}</td>
                  </tr>
                ))}</tbody>
              </table>
            </div>}
          <Pagination page={page} totalPages={query.data.totalPages} onPageChange={setPage} />
        </>
      )}
    </Card>
  );
}
