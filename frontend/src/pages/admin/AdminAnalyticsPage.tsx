import { Activity, BriefcaseBusiness, Building2, Database, ShieldCheck, UserCog } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { PageContainer } from "../../components/common/PageContainer";
import { PageHeader } from "../../components/common/PageHeader";
import { SectionHeader } from "../../components/common/SectionHeader";
import { EmptyState } from "../../components/feedback/EmptyState";
import { ErrorState } from "../../components/feedback/ErrorState";
import { LoadingState } from "../../components/feedback/LoadingState";
import { StatusBadge } from "../../components/feedback/StatusBadge";
import { Card } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { Select } from "../../components/ui/Select";
import { Table } from "../../components/ui/Table";
import { useAsyncData } from "../../hooks/useAsyncData";
import { httpClient } from "../../services/api/httpClient";

type BackendJobStatus = "DRAFT" | "PENDING_APPROVAL" | "ACTIVE" | "CLOSED" | "REJECTED" | "EXPIRED";
type AuditResult = "SUCCESS" | "FAILED" | "WARNING";

interface ApiResponse<T> {
  success: boolean;
  message: string;
  data: T;
  errorCode?: string;
}

interface PageResponse<T> {
  items: T[];
  page: number;
  size: number;
  totalItems: number;
  totalPages: number;
}

interface AnalyticsData {
  fromDate: string;
  toDate: string;
  current: Record<string, number>;
  jobStatuses: Record<BackendJobStatus, number>;
  dailyJobsCreated: { date: string; jobsCreated: number }[];
  adminUsers: number;
}

interface AuditLogRow {
  id: number;
  actorUserId: number;
  action: string;
  targetType: string;
  targetId: number;
  result: AuditResult;
  createdAt: string;
}

const statusLabels: Record<BackendJobStatus, string> = {
  DRAFT: "Nháp",
  PENDING_APPROVAL: "Chờ duyệt",
  ACTIVE: "Đang tuyển",
  CLOSED: "Đã đóng",
  REJECTED: "Từ chối",
  EXPIRED: "Hết hạn",
};

const auditResultLabels: Record<AuditResult, string> = {
  SUCCESS: "Thành công",
  FAILED: "Thất bại",
  WARNING: "Cảnh báo",
};

export function AdminAnalyticsPage({ mode = "analytics" }: { mode?: "analytics" | "audit" }) {
  if (mode === "audit") {
    return <AuditLogsPage />;
  }

  return <AnalyticsPage />;
}

function AnalyticsPage() {
  const analyticsQuery = useAsyncData(getAnalyticsData, []);
  const data = analyticsQuery.data;

  if (analyticsQuery.loading && !analyticsQuery.data) {
    return <PageContainer><LoadingState /></PageContainer>;
  }

  if (!data) {
    return <PageContainer><ErrorState message={analyticsQuery.error ?? "Không thể tải thống kê."} /></PageContainer>;
  }
  const statusChartData = (Object.keys(statusLabels) as BackendJobStatus[]).map((status) => ({
    label: statusLabels[status], value: data.jobStatuses[status],
  }));
  const trendChartData = data.dailyJobsCreated.map((day) => ({
    label: day.date.split("-").reverse().slice(0, 2).join("/"), jobs: day.jobsCreated,
  }));

  return (
    <PageContainer>
      <PageHeader title="Thống kê hệ thống" description="Theo dõi tình hình hoạt động của hệ thống." />
      {analyticsQuery.error ? <div className="mb-5"><ErrorState message={analyticsQuery.error} /></div> : null}

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
        <Metric icon={<BriefcaseBusiness size={20} />} label="Tổng việc làm" value={data.current.JOBS_ALL} />
        <Metric icon={<ShieldCheck size={20} />} label="Việc đang tuyển" value={data.jobStatuses.ACTIVE} />
        <Metric icon={<Activity size={20} />} label="Tin chờ duyệt" value={data.jobStatuses.PENDING_APPROVAL} />
        <Metric icon={<Database size={20} />} label="Tin không ở trạng thái đang tuyển" value={data.current.JOBS_ALL - data.jobStatuses.ACTIVE} />
        <Metric icon={<Building2 size={20} />} label="Doanh nghiệp" value={data.current.COMPANIES} />
        <Metric icon={<UserCog size={20} />} label="Người dùng" value={data.current.STUDENTS + data.current.RECRUITERS + data.adminUsers} />
        <Metric icon={<Activity size={20} />} label="Đơn ứng tuyển" value={data.current.APPLICATIONS_ALL} />
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-2">
        <ChartCard title="Việc làm theo trạng thái">
          <ResponsiveContainer>
            <BarChart data={statusChartData}>
              <CartesianGrid stroke="#E2E8EE" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "#4B5C73", fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fill: "#4B5C73", fontSize: 12 }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E2E8EE", boxShadow: "0 8px 24px rgba(12,17,28,0.08)" }} />
              <Bar dataKey="value" fill="#237D70" radius={[6, 6, 0, 0]} name="Số tin" />
            </BarChart>
          </ResponsiveContainer>
        </ChartCard>
        <ChartCard title={"Việc làm tạo mới (" + data.fromDate.split("-").reverse().join("/") + " – " + data.toDate.split("-").reverse().join("/") + ")"}>
          <ResponsiveContainer>
            <LineChart data={trendChartData}>
              <CartesianGrid stroke="#E2E8EE" strokeDasharray="3 3" vertical={false} />
              <XAxis dataKey="label" tick={{ fill: "#4B5C73", fontSize: 12 }} axisLine={false} tickLine={false} />
              <YAxis allowDecimals={false} tick={{ fill: "#4B5C73", fontSize: 12 }} axisLine={false} tickLine={false} />
              <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E2E8EE", boxShadow: "0 8px 24px rgba(12,17,28,0.08)" }} />
              <Line dataKey="jobs" stroke="#237D70" name="Việc làm" strokeWidth={2.5} dot={{ fill: "#0C111C", r: 3.5 }} />
            </LineChart>
          </ResponsiveContainer>
        </ChartCard>
      </div>
    </PageContainer>
  );
}

function AuditLogsPage() {
  const [filters, setFilters] = useState({
    actorUserId: "",
    action: "",
    targetType: "",
    result: "",
    dateFrom: "",
    dateTo: "",
  });

  function updateFilter(key: keyof typeof filters, value: string) {
    setFilters((current) => ({ ...current, [key]: value }));
  }

  return (
    <PageContainer>
      <PageHeader title="Nhật ký hoạt động" description="Theo dõi các hoạt động quản trị trong hệ thống." />
      <Card className="mb-5">
        <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Input label="Mã người thao tác" value={filters.actorUserId} onChange={(event) => updateFilter("actorUserId", event.target.value)} placeholder="0" disabled />
          <Input label="Hành động" value={filters.action} onChange={(event) => updateFilter("action", event.target.value)} placeholder="Hành động" disabled />
          <Input label="Loại đối tượng" value={filters.targetType} onChange={(event) => updateFilter("targetType", event.target.value)} placeholder="Loại đối tượng" disabled />
          <Select label="Kết quả" value={filters.result} onChange={(event) => updateFilter("result", event.target.value)} options={[{ label: "Tất cả", value: "" }, ...Object.entries(auditResultLabels).map(([value, label]) => ({ value, label }))]} disabled />
          <Input label="Từ ngày" type="date" value={filters.dateFrom} onChange={(event) => updateFilter("dateFrom", event.target.value)} disabled />
          <Input label="Đến ngày" type="date" value={filters.dateTo} onChange={(event) => updateFilter("dateTo", event.target.value)} disabled />
        </div>
      </Card>

      <Card className="mb-5">
        <p className="text-sm font-medium text-slate-900">Tổng nhật ký: 0</p>
      </Card>

      <Table
        rows={[] as AuditLogRow[]}
        getRowKey={(log) => String(log.id)}
        columns={[
          { key: "time", header: "Thời gian", render: (log) => formatDateTime(log.createdAt) },
          { key: "actor", header: "Người thao tác", render: (log) => `Người dùng #${log.actorUserId}` },
          { key: "action", header: "Hành động", render: (log) => log.action },
          { key: "target", header: "Đối tượng", render: (log) => `${log.targetType} #${log.targetId}` },
          { key: "result", header: "Kết quả", render: (log) => <StatusBadge label={auditResultLabels[log.result]} tone={getAuditTone(log.result)} /> },
        ]}
      />
      <div className="mt-4">
        <EmptyState message="Chưa có nhật ký hoạt động." />
      </div>
    </PageContainer>
  );
}

function ChartCard({ title, children }: { title: string; children: ReactNode }) {
  return <Card><SectionHeader title={title} /><div className="h-72">{children}</div></Card>;
}

function Metric({ icon, label, value }: { icon: ReactNode; label: string; value: number }) {
  return (
    <Card className="transition-all duration-200 hover:-translate-y-0.5 hover:shadow-card">
      <div className="flex items-start gap-3.5">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0C111C] text-[#D5F36A] shadow-inner">{icon}</span>
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-[#4B5C73]">{label}</p>
          <p className="mt-1 text-2xl font-extrabold text-[#0C111C] tabular-nums">{new Intl.NumberFormat("vi-VN").format(value)}</p>
        </div>
      </div>
    </Card>
  );
}

async function getAnalyticsData(): Promise<AnalyticsData> {
  const [dashboard, admins] = await Promise.all([
    httpClient.get<ApiResponse<AnalyticsData>>("/admin/dashboard"),
    httpClient.get<ApiResponse<PageResponse<unknown>>>("/admin/users", {
      params: { page: 1, size: 1, role: "ADMIN" },
    }),
  ]);
  return { ...dashboard.data.data, adminUsers: admins.data.data.totalItems };
}

function getAuditTone(result: AuditResult) {
  if (result === "SUCCESS") return "success" as const;
  if (result === "WARNING") return "warning" as const;
  if (result === "FAILED") return "danger" as const;
  return "neutral" as const;
}

function formatDateTime(value?: string | null) {
  if (!value) return "Chưa cập nhật";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}
