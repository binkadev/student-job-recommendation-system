import { useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Building2, BriefcaseBusiness, CalendarDays, ChevronRight, Clock3, FileText, Globe, ListChecks, ShieldCheck, UserRoundCheck, Users } from "lucide-react";
import { Pagination } from "../../components/common/Pagination";
import { PageContainer } from "../../components/common/PageContainer";
import { LoadingState } from "../../components/feedback/LoadingState";
import { ErrorState } from "../../components/feedback/ErrorState";
import { EmptyState } from "../../components/feedback/EmptyState";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { useAsyncData } from "../../hooks/useAsyncData";
import { httpClient } from "../../services/api/httpClient";
import "./AdminDashboardPage.css";

type DateFilter = { fromDate: string; toDate: string };
type JobStatus = "DRAFT" | "PENDING_APPROVAL" | "ACTIVE" | "CLOSED" | "REJECTED" | "EXPIRED";
type Metric = { key: string; label: string; entity: "jobs" | "users" | "companies" | "applications"; status?: JobStatus };
type DayCount = { date: string; jobsCreated: number };
type ChartBucket = DateFilter & { count: number };
type Dashboard = DateFilter & {
  asOf: string;
  current: Record<string, number>;
  period: Record<string, number>;
  jobStatuses: Record<JobStatus, number>;
  dailyJobsCreated: DayCount[];
};
type Row = { id: number; label: string; status: string; eventAt: string };
type RecordPage = { items: Row[]; totalItems: number; totalPages: number };
type RecordSelection = { metric: Metric; range?: DateFilter };
type DialogContent = { records: RecordSelection; returnToSeries?: DateFilter } | { series: DateFilter };
type ApiResponse<T> = { data: T };

const overviewMetrics = [
  { key: "STUDENTS", label: "Tổng ứng viên", entity: "users", icon: Users },
  { key: "RECRUITERS", label: "Tổng nhà tuyển dụng", entity: "users", icon: UserRoundCheck },
  { key: "COMPANIES", label: "Tổng doanh nghiệp", entity: "companies", icon: Building2 },
  { key: "JOBS_ALL", label: "Tổng tin tuyển dụng", entity: "jobs", icon: BriefcaseBusiness },
  { key: "JOBS_PUBLIC", label: "Tin đang công khai", entity: "jobs", icon: Globe },
  { key: "APPLICATIONS_ALL", label: "Tổng đơn ứng tuyển", entity: "applications", icon: FileText },
] as const;

const jobsCreated: Metric = { key: "JOBS_CREATED", label: "Tin tạo mới", entity: "jobs" };
const periodMetrics: Metric[] = [
  jobsCreated,
  { key: "JOBS_FIRST_PUBLISHED", label: "Tin đăng lần đầu", entity: "jobs" },
  { key: "APPLICATIONS_APPLIED", label: "Lượt ứng tuyển", entity: "applications" },
  { key: "STUDENTS_CREATED", label: "Ứng viên đăng ký", entity: "users" },
  { key: "RECRUITERS_CREATED", label: "Nhà tuyển dụng đăng ký", entity: "users" },
  { key: "COMPANIES_CREATED", label: "Doanh nghiệp tạo mới", entity: "companies" },
];

const statusLabels: Record<JobStatus, string> = {
  ACTIVE: "Đang tuyển", CLOSED: "Đã đóng", PENDING_APPROVAL: "Chờ duyệt",
  DRAFT: "Nháp", REJECTED: "Từ chối", EXPIRED: "Đã chuyển hết hạn",
};
const statusMetrics: (Metric & { status: JobStatus })[] = (Object.keys(statusLabels) as JobStatus[]).map((status) => ({
  key: "JOBS_BY_STATUS", label: statusLabels[status], entity: "jobs", status,
}));
const queues = [
  { metric: { key: "JOBS_BY_STATUS", label: "Tin chờ duyệt", entity: "jobs", status: "PENDING_APPROVAL" },
    link: "Trang duyệt tin", to: "/admin/jobs/pending", icon: ListChecks },
  { metric: { key: "COMPANIES_PENDING", label: "Doanh nghiệp chờ xác thực", entity: "companies" },
    link: "Quản lý doanh nghiệp", to: "/admin/companies", icon: ShieldCheck },
] as const;

const presets = [
  { days: 1, label: "Hôm nay" },
  { days: 7, label: "7 ngày qua" },
  { days: 30, label: "30 ngày qua" },
];
const dayMs = 86_400_000;
const vietnamDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh", year: "numeric", month: "2-digit", day: "2-digit",
});
const vietnamTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hour: "2-digit", minute: "2-digit", day: "2-digit", month: "2-digit", year: "numeric",
});
const formatCount = new Intl.NumberFormat("vi-VN").format;
const formatDay = (date: string) => date.split("-").reverse().join("/");
const shortDay = (date: string) => formatDay(date).slice(0, 5);
const formatRange = ({ fromDate, toDate }: DateFilter) =>
  fromDate === toDate ? formatDay(fromDate) : formatDay(fromDate) + " – " + formatDay(toDate);

function presetRange(days: number, today: string): DateFilter {
  // Shift an ISO calendar label in UTC, without interpreting it in the browser's time zone.
  return { fromDate: new Date(Date.parse(today) - (days - 1) * dayMs).toISOString().slice(0, 10), toDate: today };
}

function groupDays(daily: DayCount[]): ChartBucket[] {
  const step = Math.max(1, Math.ceil(daily.length / 7));
  const buckets: ChartBucket[] = [];
  for (let index = 0; index < daily.length; index += step) {
    const group = daily.slice(index, index + step);
    buckets.push({
      fromDate: group[0].date,
      toDate: group[group.length - 1].date,
      count: group.reduce((sum, day) => sum + day.jobsCreated, 0),
    });
  }
  return buckets;
}

function sameRange(left?: DateFilter | null, right?: DateFilter | null) {
  return left?.fromDate === right?.fromDate && left?.toDate === right?.toDate;
}

export function AdminDashboardPage() {
  const [filters, setFilters] = useState<DateFilter>();
  const [draft, setDraft] = useState<DateFilter>();
  const [dateError, setDateError] = useState<{ field: keyof DateFilter; message: string }>();
  const [dialog, setDialog] = useState<DialogContent>();
  const [refresh, setRefresh] = useState(0);
  const fromInput = useRef<HTMLInputElement>(null);
  const toInput = useRef<HTMLInputElement>(null);
  const dialogHeading = useRef<HTMLParagraphElement>(null);
  const dashboard = useAsyncData(async () => {
    const response = await httpClient.get<ApiResponse<Dashboard>>("/admin/dashboard", { params: filters });
    return response.data.data;
  }, [filters, refresh]);

  const data = dashboard.data;
  const today = vietnamDay.format(new Date());
  const fields = draft ?? filters ?? data ?? { fromDate: "", toDate: "" };
  const periodData = data && (!filters || sameRange(data, filters)) ? data : null;
  const buckets = groupDays(periodData?.dailyJobsCreated ?? []);

  function applyRange(range: DateFilter) {
    setDateError(undefined);
    setDraft(undefined);
    setFilters(range);
  }

  function applyDates(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { fromDate, toDate } = fields;
    const endOfToday = vietnamDay.format(new Date());
    if (!fromDate || !toDate || fromDate > toDate || toDate > endOfToday || Date.parse(toDate) - Date.parse(fromDate) >= 366 * dayMs) {
      const field = fromDate ? "toDate" : "fromDate";
      const message = !fromDate || !toDate ? "Nhập đủ ngày bắt đầu và ngày kết thúc."
        : fromDate > toDate ? "Đến ngày phải bằng hoặc sau Từ ngày."
          : "Chọn tối đa 366 ngày và kết thúc vào hôm nay hoặc sớm hơn.";
      setDateError({ field, message });
      (field === "fromDate" ? fromInput : toInput).current?.focus();
      return;
    }
    applyRange({ fromDate, toDate });
  }

  function openRecords(metric: Metric, range?: DateFilter) {
    setDialog({ records: { metric, range } });
  }

  function renderPeriodMetrics(periodDashboard: Dashboard, metrics: Metric[], compact = false) {
    return (
      <div className={compact ? "admin-period-secondary" : "admin-period-primary"}>
        {metrics.map((metric) => (
          <button className="admin-metric-action" key={metric.key} type="button" aria-label={metric.label + " " + formatCount(periodDashboard.period[metric.key])} onClick={() => openRecords(metric, periodDashboard)}>
            <span>{metric.label}</span><strong>{formatCount(periodDashboard.period[metric.key])}</strong>
            <ChevronRight size={14} aria-hidden="true" />
          </button>
        ))}
      </div>
    );
  }

  return (
    <PageContainer>
      <div className="admin-overview">
        <header className="admin-overview-heading">
          <div className="neo-page-header"><h1>Tổng quan quản trị</h1></div>
          {data?.asOf && <p className="admin-snapshot"><Clock3 size={14} aria-hidden="true" />
            Cập nhật {vietnamTime.format(new Date(data.asOf))} · Giờ Việt Nam
          </p>}
        </header>

        <section aria-labelledby="admin-current-title">
          <div className="admin-section-heading">
            <h2 id="admin-current-title">Hiện trạng hệ thống</h2>
            <p>Độc lập với bộ lọc ngày</p>
          </div>
          {data ? (
            <Card padding="none" className="admin-kpis">
              {overviewMetrics.map(({ icon: Icon, ...metric }) => (
                <button type="button" className="admin-kpi" key={metric.key} aria-label={metric.label + " " + formatCount(data.current[metric.key])} onClick={() => openRecords(metric)}>
                  <span className="admin-kpi-icon"><Icon size={19} aria-hidden="true" /></span>
                  <span className="admin-kpi-label">{metric.label}</span>
                  <strong>{formatCount(data.current[metric.key])}</strong>
                  <ArrowUpRight className="admin-kpi-arrow" size={16} aria-hidden="true" />
                </button>
              ))}
            </Card>
          ) : dashboard.loading && <LoadingState message="Đang tải hiện trạng hệ thống…" />}
        </section>

        <div className="admin-overview-grid">
          <Card padding="none" className="admin-activity">
            <div className="admin-section-heading">
              <div><h2>Hoạt động tuyển dụng</h2><p>Thống kê theo ngày Việt Nam (UTC+7)</p></div>
              {!dashboard.loading && !dashboard.error && periodData &&
                <span className="admin-period-label"><CalendarDays size={14} aria-hidden="true" />{formatRange(periodData)}</span>}
            </div>
            <form className="admin-date-form" onSubmit={applyDates} noValidate>
              <div role="group" aria-label="Khoảng ngày nhanh" className="admin-date-presets">
                {presets.map(({ days, label }) => (
                  <button type="button" key={days} aria-pressed={!draft && sameRange(fields, presetRange(days, today))}
                    onClick={() => applyRange(presetRange(days, vietnamDay.format(new Date())))}>{label}</button>
                ))}
              </div>
              <div className="admin-date-fields">
                <div className="admin-date-value"><Input ref={fromInput} type="date" lang="vi" label="Từ ngày" name="fromDate" value={fields.fromDate} min="0001-01-01" max={today} required
                  error={dateError?.field === "fromDate" ? dateError.message : undefined}
                  onChange={(event) => { setDraft({ fromDate: event.target.value, toDate: fields.toDate }); setDateError(undefined); }} />
                <span className="admin-date-text" aria-hidden="true">{fields.fromDate ? formatDay(fields.fromDate) : "dd/mm/yyyy"}</span></div>
                <div className="admin-date-value"><Input ref={toInput} type="date" lang="vi" label="Đến ngày" name="toDate" value={fields.toDate} min="0001-01-01" max={today} required
                  error={dateError?.field === "toDate" ? dateError.message : undefined}
                  onChange={(event) => { setDraft({ fromDate: fields.fromDate, toDate: event.target.value }); setDateError(undefined); }} />
                <span className="admin-date-text" aria-hidden="true">{fields.toDate ? formatDay(fields.toDate) : "dd/mm/yyyy"}</span></div>
                <Button type="submit">Áp dụng</Button>
              </div>
            </form>

            {dashboard.loading ? <LoadingState message="Đang tải hoạt động tuyển dụng…" /> : dashboard.error ? (
              <div className="space-y-3"><ErrorState message={dashboard.error} />
                <Button variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Tải lại</Button></div>
            ) : periodData && (
              <>
                {renderPeriodMetrics(periodData, periodMetrics.slice(0, 3))}
                {renderPeriodMetrics(periodData, periodMetrics.slice(3), true)}
                <div className="admin-chart-heading">
                  <h3>{periodData.dailyJobsCreated.length > 7 ? "Tin tạo mới theo nhóm ngày" : "Tin tạo mới theo ngày"}</h3>
                  <button className="admin-text-action" type="button" onClick={() => setDialog({ series: periodData })}>Xem số liệu <ArrowRight size={14} aria-hidden="true" /></button>
                </div>
                {periodData.period.JOBS_CREATED === 0 ? (
                  <div className="admin-chart-empty"><EmptyState message="Không có tin tạo mới trong kỳ. Chọn khoảng ngày khác để xem hoạt động tuyển dụng." /></div>
                ) : <ActivityChart buckets={buckets} onSelect={(bucket) => openRecords(jobsCreated, bucket)} />}
              </>
            )}
          </Card>

          <Card padding="none" className="admin-status-panel">
            <div className="admin-section-heading">
              <div><h2>Tin theo trạng thái</h2><p>Phân bố hiện tại</p></div>
            </div>
            {data && <>
              <p className="admin-status-total"><strong>{formatCount(data.current.JOBS_ALL)}</strong> tin trong hệ thống</p>
              <div className="admin-status-rows">
                {statusMetrics.map((metric) => {
                  const count = data.jobStatuses[metric.status];
                  return (
                    <button type="button" key={metric.status} className="admin-status-row" data-status={metric.status} aria-label={metric.label + " " + formatCount(count)} onClick={() => openRecords(metric)}>
                      <span>{metric.label}</span>
                      <span className="admin-status-track" aria-hidden="true"><i style={{ width: data.current.JOBS_ALL ? 100 * count / data.current.JOBS_ALL + "%" : 0 }} /></span>
                      <strong>{formatCount(count)}</strong><ChevronRight size={15} aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
              <p className="admin-status-note">“Đang tuyển” là trạng thái của tin. Để công khai, tin còn phải đáp ứng điều kiện về hạn nộp và thuộc doanh nghiệp đã xác thực.</p>
            </>}
          </Card>
        </div>

        <section aria-labelledby="admin-queue-title">
          <div className="admin-section-heading">
            <h2 id="admin-queue-title">Cần xử lý</h2><p>Hàng chờ hiện tại</p>
          </div>
          {data && <Card padding="none" className="admin-queues">
            {queues.map(({ metric, link, to, icon: Icon }) => (
              <div className="admin-queue" key={metric.key}>
                <button className="admin-queue-button" type="button" aria-label={metric.label + " " + formatCount(metric.key === "JOBS_BY_STATUS" ? data.jobStatuses.PENDING_APPROVAL : data.current.COMPANIES_PENDING)} onClick={() => openRecords(metric)}>
                  <span className="admin-queue-icon"><Icon size={19} aria-hidden="true" /></span>
                  <span>{metric.label}</span>
                  <strong>{formatCount(metric.key === "JOBS_BY_STATUS" ? data.jobStatuses.PENDING_APPROVAL : data.current.COMPANIES_PENDING)}</strong>
                </button>
                <ButtonLink size="sm" variant="ghost" to={to}>{link}<ArrowUpRight size={15} aria-hidden="true" /></ButtonLink>
              </div>
            ))}
          </Card>}
        </section>
      </div>

      {dialog && <Modal open size="lg" title={"records" in dialog ? dialog.records.metric.label : "Số liệu tin tạo mới"} onClose={() => setDialog(undefined)}>
        <p className="mb-3 text-sm text-slate-600" ref={dialogHeading} tabIndex={-1}>
          {"records" in dialog
            ? dialog.records.range ? formatRange(dialog.records.range) + " · Giờ Việt Nam" : "Hiện trạng hệ thống"
            : formatRange(dialog.series) + " · Giờ Việt Nam"}
        </p>
        {"records" in dialog ? <>
          {dialog.returnToSeries && <Button variant="ghost" onClick={() => {
            if (dialog.returnToSeries) setDialog({ series: dialog.returnToSeries });
            dialogHeading.current?.focus();
          }}>Về số liệu theo ngày</Button>}
          <Records key={dialog.records.metric.key + (dialog.records.metric.status ?? "") + (dialog.records.range ? formatRange(dialog.records.range) : "")} selection={dialog.records} />
        </> : (
          <div className="divide-y divide-slate-200">
            {buckets.map((bucket) => (
              <Button key={bucket.fromDate} variant="ghost" className="w-full !justify-between" onClick={() => {
                setDialog({ records: { metric: jobsCreated, range: bucket }, returnToSeries: dialog.series });
                dialogHeading.current?.focus();
              }}>
                <span>{formatRange(bucket)}</span><span>{formatCount(bucket.count)} tin <ChevronRight size={15} className="inline" aria-hidden="true" /></span>
              </Button>
            ))}
          </div>
        )}
      </Modal>}
    </PageContainer>
  );
}

function ActivityChart({ buckets, onSelect }: { buckets: ChartBucket[]; onSelect: (bucket: ChartBucket) => void }) {
  const scale = 4 * Math.ceil((Math.max(0, ...buckets.map(({ count }) => count)) + 1) / 4);

  return (
    <div className="admin-chart">
      <div className="admin-chart-ticks" aria-hidden="true">
        {[4, 3, 2, 1, 0].map((tick) => <span key={tick}>{formatCount(tick * scale / 4)}</span>)}
      </div>
      <div className="admin-chart-columns" role="group" aria-label="Số tin tạo mới" style={{ gridTemplateColumns: `repeat(${Math.max(1, buckets.length)}, minmax(0, 1fr))` }}>
        {buckets.map((bucket) => (
          <div className="admin-chart-column" key={bucket.fromDate}>
            <button className="admin-chart-bar" type="button" aria-label={formatRange(bucket) + " · " + formatCount(bucket.count) + " tin tạo mới"}
              onClick={() => onSelect(bucket)}>
              <span className="admin-chart-fill" data-empty={bucket.count === 0} style={{ height: 100 * bucket.count / scale + "%" }}>
                <strong>{formatCount(bucket.count)}</strong>
              </span>
            </button>
            <span className="admin-chart-date" aria-hidden="true">{shortDay(bucket.fromDate)}
              {bucket.fromDate !== bucket.toDate && <span>–{shortDay(bucket.toDate)}</span>}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

const recordLabels: Partial<Record<Metric["entity"], Record<string, string>>> = {
  jobs: statusLabels,
  users: { ACTIVE: "Hoạt động", INACTIVE: "Ngừng hoạt động", BLOCKED: "Đã khóa" },
  companies: { PENDING: "Chờ xác thực", VERIFIED: "Đã xác thực", BLOCKED: "Bị chặn" },
  applications: { PENDING: "Chờ xử lý", REVIEWED: "Đã xem", ACCEPTED: "Chấp nhận", REJECTED: "Từ chối", WITHDRAWN: "Đã rút" },
};

function recordPath(metric: Metric, record: Row) {
  const base = "/admin/" + metric.entity + "/" + record.id;
  if (metric.status === "PENDING_APPROVAL") return base + "/review";
  if (metric.key === "COMPANIES_PENDING") return base + "/verification";
  return base;
}

function Records({ selection }: { selection: RecordSelection }) {
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const resultHeading = useRef<HTMLParagraphElement>(null);
  const { metric, range } = selection;
  const query = useAsyncData(async () => {
    const params = {
      metric: metric.key, status: metric.status, page, size: 20,
      ...(range && { fromDate: range.fromDate, toDate: range.toDate }),
    };
    const response = await httpClient.get<ApiResponse<RecordPage>>("/admin/dashboard/records", { params });
    return { page, result: response.data.data };
  }, [metric, page, range, refresh]);
  const result = query.data?.page === page ? query.data.result : null;
  const timeLabel = metric.key === "JOBS_FIRST_PUBLISHED" ? "Đăng lần đầu" : metric.entity === "applications" ? "Nộp đơn" : "Tạo lúc";

  if (query.error && !query.loading) return <div className="space-y-3"><ErrorState message={query.error} />
    <Button variant="secondary" onClick={() => setRefresh((value) => value + 1)}>Tải lại bản ghi</Button></div>;
  return (
    <>
      <p ref={resultHeading} tabIndex={-1} aria-live="polite" className="mb-3 text-sm font-semibold">
        {!query.loading && result ? formatCount(result.totalItems) + " bản ghi" : ""}
      </p>
      {query.loading || !result ? <LoadingState message="Đang tải bản ghi…" /> : result.items.length === 0 ? (
        <EmptyState message="Không có bản ghi trong phạm vi này." />
      ) : (
        <>
          <div className="mb-3 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="bg-slate-50"><tr><th scope="col" className="p-2">Mã</th><th scope="col" className="p-2">Bản ghi</th>
                <th scope="col" className="p-2">Trạng thái</th><th scope="col" className="hidden p-2 sm:table-cell">{timeLabel} (UTC+7)</th></tr></thead>
              <tbody>{result.items.map((record) => {
                const time = formatDay(record.eventAt.slice(0, 10)) + " " + record.eventAt.slice(11, 16);
                return <tr key={record.id} className="border-t border-slate-200">
                  <td className="p-2">{record.id}</td>
                  <td className="break-words p-2"><Link className="font-semibold text-teal-800 underline underline-offset-2" to={recordPath(metric, record)}>{record.label}</Link>
                    <span className="mt-1 block text-xs text-slate-600 sm:hidden">{time}</span></td>
                  <td className="p-2">{recordLabels[metric.entity]?.[record.status] ?? record.status}</td>
                  <td className="hidden whitespace-nowrap p-2 sm:table-cell">{time}</td>
                </tr>;
              })}</tbody>
            </table>
          </div>
          {result.totalPages > 1 && <Pagination page={page} totalPages={result.totalPages} onPageChange={(next) => {
            resultHeading.current?.focus();
            setPage(next);
          }} />}
        </>
      )}
    </>
  );
}
