import { useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import { PageContainer } from "../../components/common/PageContainer";
import { PageHeader } from "../../components/common/PageHeader";
import { Pagination } from "../../components/common/Pagination";
import { SectionHeader } from "../../components/common/SectionHeader";
import { EmptyState } from "../../components/feedback/EmptyState";
import { ErrorState } from "../../components/feedback/ErrorState";
import { LoadingState } from "../../components/feedback/LoadingState";
import { StatusBadge } from "../../components/feedback/StatusBadge";
import { Button, ButtonLink } from "../../components/ui/Button";
import { Card } from "../../components/ui/Card";
import { Checkbox } from "../../components/ui/Checkbox";
import { Input } from "../../components/ui/Input";
import { Modal } from "../../components/ui/Modal";
import { Select } from "../../components/ui/Select";
import { Table } from "../../components/ui/Table";
import { getApiErrorMessage } from "../../utils/apiErrors";
import { useAsyncData } from "../../hooks/useAsyncData";
import { useToast } from "../../hooks/useToast";
import { httpClient } from "../../services/api/httpClient";

type BackendJobType = "FULL_TIME" | "PART_TIME" | "INTERNSHIP" | "CONTRACT";
type BackendWorkingModel = "ONSITE" | "HYBRID" | "REMOTE";
type BackendJobStatus = "DRAFT" | "PENDING_APPROVAL" | "ACTIVE" | "CLOSED" | "REJECTED" | "EXPIRED";
type JobAction = "approve" | "reject" | "pending" | "close" | "reopen" | "bulkApprove" | "bulkClose" | null;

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

interface JobSkillResponse {
  id: number;
  skillId: number;
  skillName: string;
  aiSupported?: boolean;
  normalizedName: string;
  category: string | null;
}

interface JobResponse {
  id: number;
  companyId: number;
  companyName: string;
  title: string;
  location: string | null;
  jobType: BackendJobType | null;
  workingModel: BackendWorkingModel | null;
  status: BackendJobStatus;
  salaryMin: number | string | null;
  salaryMax: number | string | null;
  currency: string | null;
  deadline: string | null;
  skills: JobSkillResponse[];
  publishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
  moderationEventId?: number;
}

interface JobDetailResponse extends JobResponse {
  moderation?: { eventId: number; actor?: string; reason?: string };
  description: string | null;
  requirements: string | null;
  benefits: string | null;
}

interface JobFilters {
  keyword: string;
  location: string;
  jobType: string;
  workingModel: string;
  status: string;
  page: number;
}

const pageSize = 8;
const emptyOption = { label: "Tất cả", value: "" };

const JOB_TYPE_LABELS: Record<BackendJobType, string> = {
  FULL_TIME: "Toàn thời gian",
  PART_TIME: "Bán thời gian",
  INTERNSHIP: "Thực tập",
  CONTRACT: "Hợp đồng",
};

const WORKING_MODEL_LABELS: Record<BackendWorkingModel, string> = {
  ONSITE: "Tại văn phòng",
  HYBRID: "Kết hợp",
  REMOTE: "Từ xa",
};

const JOB_STATUS_LABELS: Record<BackendJobStatus, string> = {
  DRAFT: "Nháp",
  PENDING_APPROVAL: "Chờ duyệt",
  ACTIVE: "Đang tuyển",
  CLOSED: "Đã đóng",
  REJECTED: "Từ chối",
  EXPIRED: "Hết hạn",
};
const ALL_JOB_STATUSES = Object.keys(JOB_STATUS_LABELS) as BackendJobStatus[];

export function AdminJobsPage({ mode = "list" }: { mode?: "list" | "pending" | "detail" | "review" }) {
  const { jobId } = useParams();
  const { showToast } = useToast();
  const [reloadKey, setReloadKey] = useState(0);
  const [filters, setFilters] = useState<JobFilters>({
    keyword: "",
    location: "",
    jobType: "",
    workingModel: "",
    status: mode === "pending" ? "PENDING_APPROVAL" : "",
    page: 1,
  });
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [actionType, setActionType] = useState<JobAction>(null);
  const [actionTarget, setActionTarget] = useState<JobResponse | JobDetailResponse | null>(null);
  const [actionPending, setActionPending] = useState(false);

  const effectiveFilters = { ...filters, status: mode === "pending" ? "PENDING_APPROVAL" : filters.status };
  const jobsQuery = useAsyncData(() => getJobs(effectiveFilters), [
    reloadKey,
    effectiveFilters.keyword,
    effectiveFilters.location,
    effectiveFilters.jobType,
    effectiveFilters.workingModel,
    effectiveFilters.status,
    effectiveFilters.page,
  ]);
  const detailQuery = useAsyncData(() => jobId && (mode === "detail" || mode === "review") ? getJobDetail(jobId) : Promise.resolve(null), [jobId, mode, reloadKey]);

  const result = jobsQuery.data;
  const jobs = result?.items ?? [];
  const selectedJob = detailQuery.data ?? jobs.find((job) => String(job.id) === jobId) ?? null;
  const allPageSelected = jobs.length > 0 && jobs.every((job) => selectedIds.includes(job.id));
  const selectedPending = jobs.filter((job) => selectedIds.includes(job.id) && job.status === "PENDING_APPROVAL");
  const selectedHasPublicationBlock = selectedPending.some((job) => unsupportedSkillNames(job).length > 0);
  const selectedActiveIds = jobs.filter((job) => selectedIds.includes(job.id) && getEffectiveJobStatus(job) === "ACTIVE").map((job) => job.id);
  const filterOptions = useMemo(() => ({
    jobTypes: Object.entries(JOB_TYPE_LABELS).map(([value, label]) => ({ value, label })),
    workModes: Object.entries(WORKING_MODEL_LABELS).map(([value, label]) => ({ value, label })),
    statuses: Object.entries(JOB_STATUS_LABELS).map(([value, label]) => ({ value, label })),
  }), []);

  function updateFilter<Key extends keyof JobFilters>(key: Key, value: JobFilters[Key]) {
    setFilters((current) => ({ ...current, [key]: value, page: key === "page" ? Number(value) : 1 }));
    setSelectedIds([]);
  }

  function toggleSelected(id: number) {
    setSelectedIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  }

  function toggleSelectPage() {
    setSelectedIds((current) => allPageSelected ? current.filter((id) => !jobs.some((job) => job.id === id)) : unique([...current, ...jobs.map((job) => job.id)]));
  }

  function openAction(action: JobAction, job: JobResponse | JobDetailResponse | null = null) {
    if ((action === "approve" && job && unsupportedSkillNames(job).length > 0)
      || (action === "bulkApprove" && selectedHasPublicationBlock)) return;
    setActionType(action);
    setActionTarget(job);
  }

  async function confirmAction() {
    if (actionPending || (actionType === "bulkApprove" && selectedHasPublicationBlock)) return;
    setActionPending(true);
    const eventId = actionTarget && isJobDetail(actionTarget) ? actionTarget.moderation?.eventId : actionTarget?.moderationEventId;
    try {
      if (actionType === "bulkApprove") {
        await Promise.all(selectedPending.map((job) => updateJobStatus(job.id, "ACTIVE", job.moderationEventId)));
        showToast({ type: "success", title: "Đã duyệt các tin đã chọn" });
        setSelectedIds([]);
      }
      if (actionType === "bulkClose") {
        await Promise.all(selectedActiveIds.map((id) => updateJobStatus(id, "CLOSED")));
        showToast({ type: "success", title: "Đã đóng các tin đã chọn" });
        setSelectedIds([]);
      }
      if (actionTarget && actionType === "approve") {
        await updateJobStatus(actionTarget.id, "ACTIVE", eventId);
        showToast({ type: "success", title: "Đã duyệt tin tuyển dụng" });
      }
      if (actionTarget && actionType === "reject") {
        await updateJobStatus(actionTarget.id, "REJECTED", eventId);
        showToast({ type: "success", title: "Đã từ chối tin tuyển dụng" });
      }
      if (actionTarget && actionType === "pending") {
        await updateJobStatus(actionTarget.id, "PENDING_APPROVAL", eventId);
        showToast({ type: "success", title: "Đã chuyển tin về chờ duyệt" });
      }
      if (actionTarget && actionType === "close") {
        await updateJobStatus(actionTarget.id, "CLOSED", eventId);
        showToast({ type: "success", title: "Đã đóng tin tuyển dụng" });
      }
      if (actionTarget && actionType === "reopen") {
        await updateJobStatus(actionTarget.id, "DRAFT", eventId);
        showToast({ type: "success", title: "Đã đưa tin về nháp" });
      }
      setActionType(null);
      setActionTarget(null);
      setReloadKey((value) => value + 1);
    } catch (error) {
      setActionType(null);
      setReloadKey((value) => value + 1);
      showToast({ type: "error", title: "Không thể cập nhật trạng thái tin", message: getApiErrorMessage(error) });
    } finally {
      setActionPending(false);
    }
  }

  if ((jobsQuery.loading && !jobsQuery.data) || (detailQuery.loading && (mode === "detail" || mode === "review"))) {
    return <PageContainer><LoadingState /></PageContainer>;
  }

  if ((mode === "detail" || mode === "review") && selectedJob) {
    const blockedSkills = unsupportedSkillNames(selectedJob);
    const pendingApproval = getEffectiveJobStatus(selectedJob) === "PENDING_APPROVAL";
    const selectedJobDetail = isJobDetail(selectedJob) ? selectedJob : null;

    return (
      <PageContainer>
        <PageHeader title={mode === "review" ? "Duyệt tin tuyển dụng" : "Chi tiết tin tuyển dụng"} description="Thông tin chi tiết của tin tuyển dụng." />
        {detailQuery.error ? <div className="mb-5"><ErrorState message={detailQuery.error} /></div> : null}

        <div className="grid gap-5 lg:grid-cols-[1fr_340px]">
          <div className="space-y-5">
            <Card>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="break-words text-xl font-semibold text-slate-950">{selectedJob.title}</h2>
                  <p className="mt-1 break-words text-sm text-slate-600">{selectedJob.companyName} - {selectedJob.location || "Chưa cập nhật"} - {formatSalary(selectedJob)}</p>
                </div>
                <StatusBadge label={JOB_STATUS_LABELS[getEffectiveJobStatus(selectedJob)]} tone={getStatusTone(getEffectiveJobStatus(selectedJob))} />
              </div>
              <div className="mt-4 flex flex-wrap gap-2">
                <StatusBadge label={selectedJob.jobType ? JOB_TYPE_LABELS[selectedJob.jobType] : "Chưa cập nhật loại việc"} />
                <StatusBadge label={selectedJob.workingModel ? WORKING_MODEL_LABELS[selectedJob.workingModel] : "Chưa cập nhật hình thức"} />
                {(selectedJob.skills ?? []).map((skill) => <StatusBadge key={skill.id} label={skill.skillName} />)}
              </div>
              <div className="mt-5 grid gap-3 text-sm md:grid-cols-2">
                <Info label="ID" value={String(selectedJob.id)} />
                <Info label="Mã công ty" value={String(selectedJob.companyId)} />
                <Info label="Công ty" value={selectedJob.companyName} />
                <Info label="Địa điểm" value={selectedJob.location || "Chưa cập nhật"} />
                <Info label="Loại việc" value={selectedJob.jobType ? JOB_TYPE_LABELS[selectedJob.jobType] : "Chưa cập nhật"} />
                <Info label="Hình thức" value={selectedJob.workingModel ? WORKING_MODEL_LABELS[selectedJob.workingModel] : "Chưa cập nhật"} />
                <Info label="Lương" value={formatSalary(selectedJob)} />
                <Info label="Hạn nộp" value={formatDate(selectedJob.deadline)} />
                <Info label="Ngày đăng" value={formatDateTime(selectedJob.publishedAt)} />
                <Info label="Ngày đóng" value={formatDateTime(selectedJob.closedAt)} />
                <Info label="Ngày tạo" value={formatDateTime(selectedJob.createdAt)} />
                <Info label="Cập nhật" value={formatDateTime(selectedJob.updatedAt)} />
              </div>
            </Card>

            <ContentCard title="Mô tả công việc" value={selectedJobDetail?.description} emptyMessage="Tin tuyển dụng chưa có mô tả." />
            <ListContentCard title="Yêu cầu" value={selectedJobDetail?.requirements} emptyMessage="Tin tuyển dụng chưa có yêu cầu." />
            <ListContentCard title="Quyền lợi" value={selectedJobDetail?.benefits} emptyMessage="Tin tuyển dụng chưa có quyền lợi." />

            <Card>
              <SectionHeader title="Kỹ năng yêu cầu" />
              {selectedJob.skills?.length ? (
                <div className="grid gap-3 md:grid-cols-2">
                  {selectedJob.skills.map((skill) => (
                    <div key={skill.id} className="min-w-0 rounded-lg border border-slate-200 p-3 text-sm">
                      <p className="break-words font-medium text-slate-900">{skill.skillName}</p>
                      <p className="mt-1 text-slate-600">Mã kỹ năng: {skill.skillId}</p>
                      <p className="mt-1 break-words text-slate-600">Danh mục: {skill.category || "Chưa cập nhật"}</p>
                    </div>
                  ))}
                </div>
              ) : <EmptyState message="Tin tuyển dụng chưa có kỹ năng." />}
            </Card>
          </div>

          <aside className="space-y-4">
            <Card>
              <SectionHeader title={mode === "review" ? "Quyết định kiểm duyệt" : "Thao tác trạng thái"} />
              {selectedJobDetail?.moderation?.reason && (
                <div className="mb-3 rounded-xl border border-[#E2E8EE] bg-[#F7F8F6] p-3 text-sm leading-6 text-[#1B2533]">
                  <p className="font-semibold">Xử lý gần nhất</p>
                  <p>{selectedJobDetail.moderation.reason === "SKILL_VOCABULARY_PENDING"
                    ? "Khi gửi duyệt, tin có kỹ năng chưa được hệ thống gợi ý nhận diện."
                    : moderationReason(selectedJobDetail.moderation.reason)}</p>
                  {pendingApproval && selectedJobDetail.moderation.reason === "SKILL_VOCABULARY_PENDING" && blockedSkills.length === 0 && (
                    <p className="mt-1 text-[#134B43]">Các kỹ năng đã được bổ sung. Bạn có thể tiếp tục duyệt tin.</p>
                  )}
                </div>
              )}
              {pendingApproval && blockedSkills.length > 0 && (
                <p id="admin-approval-block" className="mb-3 break-words rounded-lg bg-[#fbefdb] p-3 text-sm text-[#78450d]">
                  Chưa thể duyệt vì hệ thống gợi ý chưa nhận diện các kỹ năng: <strong>{blockedSkills.join(", ")}</strong>.
                  Có thể từ chối để nhà tuyển dụng sửa tin và gửi duyệt lại.
                </p>
              )}
              <div className="grid gap-2">
                {pendingApproval && <Button disabled={blockedSkills.length > 0} aria-describedby={blockedSkills.length ? "admin-approval-block" : undefined} onClick={() => openAction("approve", selectedJob)}>Duyệt tin</Button>}
                {pendingApproval && <Button variant="danger" onClick={() => openAction("reject", selectedJob)}>Từ chối</Button>}
                {selectedJob.status === "DRAFT" ? <Button variant="secondary" onClick={() => openAction("pending", selectedJob)}>Gửi duyệt</Button> : null}
                {getEffectiveJobStatus(selectedJob) === "ACTIVE" ? <Button variant="secondary" onClick={() => openAction("close", selectedJob)}>Đóng tin</Button> : null}
                {getEffectiveJobStatus(selectedJob) === "CLOSED" ? <Button variant="secondary" onClick={() => openAction("reopen", selectedJob)}>Mở lại</Button> : null}
              </div>
            </Card>
          </aside>
        </div>

        <JobActionModal actionType={actionType} target={actionTarget} selectedCount={actionType === "bulkApprove" ? selectedPending.length : selectedActiveIds.length} pending={actionPending} onClose={() => setActionType(null)} onConfirm={() => void confirmAction()} />
      </PageContainer>
    );
  }

  return (
    <PageContainer>
      <PageHeader title={mode === "pending" ? "Tin chờ duyệt" : "Quản lý tin tuyển dụng"} description="Danh sách tin tuyển dụng theo bộ lọc hiện tại." />
      {jobsQuery.error ? <div className="mb-5"><ErrorState message={jobsQuery.error} /></div> : null}

      <Card className="mb-5">
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
          <Input label="Từ khóa" value={filters.keyword} onChange={(event) => updateFilter("keyword", event.target.value)} placeholder="Tên tin, công ty..." />
          <Input label="Địa điểm" value={filters.location} onChange={(event) => updateFilter("location", event.target.value)} placeholder="Tỉnh/thành phố" />
          <Select label="Loại việc" value={filters.jobType} onChange={(event) => updateFilter("jobType", event.target.value)} options={[emptyOption, ...filterOptions.jobTypes]} />
          <Select label="Hình thức" value={filters.workingModel} onChange={(event) => updateFilter("workingModel", event.target.value)} options={[emptyOption, ...filterOptions.workModes]} />
          <Select label="Trạng thái" value={effectiveFilters.status} disabled={mode === "pending"} onChange={(event) => updateFilter("status", event.target.value)} options={[emptyOption, ...filterOptions.statuses]} />
        </div>
      </Card>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Checkbox label="Chọn trang này" checked={allPageSelected} onChange={toggleSelectPage} />
          <span className="text-sm text-slate-500">Đã chọn {selectedIds.length} tin</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!selectedPending.length || selectedHasPublicationBlock} aria-describedby={selectedHasPublicationBlock ? "admin-bulk-approval-block" : undefined} onClick={() => openAction("bulkApprove")}>Duyệt nhiều tin</Button>
          <Button size="sm" variant="secondary" disabled={selectedActiveIds.length === 0} onClick={() => openAction("bulkClose")}>Đóng nhiều tin</Button>
        </div>
      </div>

      {selectedHasPublicationBlock && <p id="admin-bulk-approval-block" className="mb-3 text-sm text-[#78450d]">Bỏ chọn các tin có kỹ năng chưa được hệ thống gợi ý nhận diện để duyệt nhóm còn lại.</p>}

      {jobs.length ? (
        <Table
          rows={jobs}
          getRowKey={(job) => String(job.id)}
          columns={[
            { key: "select", header: "", render: (job) => <Checkbox aria-label={`Chọn ${job.title}`} label="" checked={selectedIds.includes(job.id)} onChange={() => toggleSelected(job.id)} /> },
            { key: "job", header: "Tin tuyển dụng", render: (job) => <JobSummary job={job} /> },
            { key: "type", header: "Loại/hình thức", render: (job) => <JobTypeSummary job={job} /> },
            { key: "salary", header: "Lương/hạn nộp", render: (job) => <SalarySummary job={job} /> },
            { key: "status", header: "Trạng thái", render: (job) => <StatusBadge label={JOB_STATUS_LABELS[getEffectiveJobStatus(job)]} tone={getStatusTone(getEffectiveJobStatus(job))} /> },
            { key: "actions", header: "Thao tác", render: (job) => <JobActions job={job} onOpen={openAction} /> },
          ]}
        />
      ) : (
        <Card><EmptyState message="Không có tin tuyển dụng phù hợp với bộ lọc hiện tại." /></Card>
      )}

      <div className="mt-5">
        <Pagination page={result?.page ?? filters.page} totalPages={result?.totalPages ?? 1} onPageChange={(page) => updateFilter("page", page)} />
      </div>

      <JobActionModal actionType={actionType} target={actionTarget} selectedCount={actionType === "bulkApprove" ? selectedPending.length : selectedActiveIds.length} pending={actionPending} onClose={() => setActionType(null)} onConfirm={() => void confirmAction()} />
    </PageContainer>
  );
}

function JobSummary({ job }: { job: JobResponse }) {
  return (
    <div className="min-w-[260px]">
      <p className="break-words font-medium text-slate-900">{job.title}</p>
      <p className="mt-1 break-words text-xs text-slate-500">{job.companyName} - Mã công ty: {job.companyId}</p>
      <p className="mt-1 break-words text-xs text-slate-500">{job.location || "Chưa cập nhật"}</p>
      <div className="mt-2 flex flex-wrap gap-1">
        {(job.skills ?? []).slice(0, 3).map((skill) => <StatusBadge key={skill.id} label={skill.skillName} />)}
        {(job.skills ?? []).length > 3 ? <StatusBadge label={`+${job.skills.length - 3}`} /> : null}
      </div>
    </div>
  );
}

function JobTypeSummary({ job }: { job: JobResponse }) {
  return (
    <div className="min-w-[130px] space-y-1 text-sm text-slate-700">
      <p>{job.jobType ? JOB_TYPE_LABELS[job.jobType] : "Chưa cập nhật"}</p>
      <p>{job.workingModel ? WORKING_MODEL_LABELS[job.workingModel] : "Chưa cập nhật"}</p>
    </div>
  );
}

function SalarySummary({ job }: { job: JobResponse }) {
  return (
    <div className="min-w-[140px] space-y-1 text-sm text-slate-700">
      <p>{formatSalary(job)}</p>
      <p className="text-xs text-slate-500">Hạn: {formatDate(job.deadline)}</p>
    </div>
  );
}

function unsupportedSkillNames(job: JobResponse): string[] {
  return (job.skills ?? []).filter((skill) => skill.aiSupported === false).map((skill) => skill.skillName);
}

function JobActions({ job, onOpen }: { job: JobResponse; onOpen: (action: JobAction, job: JobResponse) => void }) {
  const status = getEffectiveJobStatus(job);

  return (
    <div className="grid w-[108px] gap-2">
      <ButtonLink to={`/admin/jobs/${job.id}${status === "PENDING_APPROVAL" ? "/review" : ""}`} className="w-full" size="sm" variant="secondary">Xem</ButtonLink>
      {status === "PENDING_APPROVAL" && <>
        <Button className="w-full" size="sm" disabled={unsupportedSkillNames(job).length > 0} onClick={() => onOpen("approve", job)}>Duyệt</Button>
        {unsupportedSkillNames(job).length > 0 && <span className="text-xs text-[#78450d]">Có kỹ năng chưa được nhận diện</span>}
      </>}
      {status === "PENDING_APPROVAL" ? <Button className="w-full" size="sm" variant="danger" onClick={() => onOpen("reject", job)}>Từ chối</Button> : null}
      {status === "ACTIVE" ? <Button className="w-full" size="sm" variant="secondary" onClick={() => onOpen("close", job)}>Đóng</Button> : null}
      {status === "CLOSED" ? <Button className="w-full" size="sm" variant="secondary" onClick={() => onOpen("reopen", job)}>Mở lại</Button> : null}
    </div>
  );
}

function JobActionModal({
  actionType,
  target,
  selectedCount,
  pending,
  onClose,
  onConfirm,
}: {
  actionType: JobAction;
  target: JobResponse | JobDetailResponse | null;
  selectedCount: number;
  pending: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const title = getActionTitle(actionType);


  return (
    <Modal open={Boolean(actionType)} title={title} onClose={onClose}>
      <div className="space-y-4">
        <p className="break-words text-sm text-slate-700">{target ? <strong>{target.title}</strong> : <strong>{selectedCount} tin đã chọn</strong>}</p>
        <p className="text-sm text-slate-600">Xác nhận cập nhật trạng thái tin tuyển dụng.</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Hủy</Button>
          <Button variant={actionType === "reject" || actionType === "close" || actionType === "bulkClose" ? "danger" : "primary"} loading={pending} onClick={onConfirm}>Xác nhận</Button>
        </div>
      </div>
    </Modal>
  );
}

function ContentCard({ title, value, emptyMessage }: { title: string; value?: string | null; emptyMessage: string }) {
  return (
    <Card>
      <SectionHeader title={title} />
      {value ? <p className="whitespace-pre-line break-words text-sm leading-6 text-slate-700">{value}</p> : <EmptyState message={emptyMessage} />}
    </Card>
  );
}

function ListContentCard({ title, value, emptyMessage }: { title: string; value?: string | null; emptyMessage: string }) {
  const items = splitContent(value);
  return (
    <Card>
      <SectionHeader title={title} />
      {items.length ? (
        <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-slate-700">
          {items.map((item) => <li className="break-words" key={item}>{item}</li>)}
        </ul>
      ) : <EmptyState message={emptyMessage} />}
    </Card>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return <p className="text-slate-700"><span className="font-medium text-slate-500">{label}:</span> <span className="break-words font-medium text-slate-900">{value}</span></p>;
}

async function getJobs(filters: JobFilters): Promise<PageResponse<JobResponse>> {
  if (!filters.status) {
    const responses = await Promise.all(ALL_JOB_STATUSES.map((status) => fetchJobsByStatus(filters, status)));
    const items = responses
      .flat()
      .sort((left, right) => new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime());
    return paginateJobs(items, filters.page);
  }

  if (filters.status === "ACTIVE") {
    const activeJobs = await fetchJobsByStatus(filters, "ACTIVE");
    return paginateJobs(activeJobs.filter((job) => getEffectiveJobStatus(job) === "ACTIVE"), filters.page);
  }

  if (filters.status === "EXPIRED") {
    const [expiredJobs, activeJobs] = await Promise.all([
      fetchJobsByStatus(filters, "EXPIRED"),
      fetchJobsByStatus(filters, "ACTIVE"),
    ]);
    return paginateJobs([...expiredJobs, ...activeJobs].filter((job) => getEffectiveJobStatus(job) === "EXPIRED"), filters.page);
  }

  const response = await httpClient.get<ApiResponse<PageResponse<JobResponse>>>("/jobs", {
    params: {
      page: filters.page,
      size: pageSize,
      keyword: filters.keyword || undefined,
      location: filters.location || undefined,
      jobType: filters.jobType || undefined,
      workingModel: filters.workingModel || undefined,
      status: filters.status || undefined,
    },
  });
  return response.data.data;
}

async function getJobDetail(jobId: string): Promise<JobDetailResponse> {
  const response = await httpClient.get<ApiResponse<JobDetailResponse>>(`/jobs/${jobId}`);
  return response.data.data;
}

async function fetchJobsByStatus(filters: JobFilters, status: BackendJobStatus) {
  const response = await httpClient.get<ApiResponse<PageResponse<JobResponse>>>("/jobs", {
    params: {
      page: 1,
      size: 100,
      keyword: filters.keyword || undefined,
      location: filters.location || undefined,
      jobType: filters.jobType || undefined,
      workingModel: filters.workingModel || undefined,
      status,
    },
  });
  return response.data.data.items;
}

function paginateJobs(items: JobResponse[], page: number): PageResponse<JobResponse> {
  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const currentPage = Math.min(Math.max(page, 1), totalPages);
  const start = (currentPage - 1) * pageSize;

  return {
    items: items.slice(start, start + pageSize),
    page: currentPage,
    size: pageSize,
    totalItems,
    totalPages,
  };
}

async function updateJobStatus(jobId: number, status: BackendJobStatus, expectedModerationEventId?: number) {
  const payload = expectedModerationEventId === undefined ? { status } : { status, expectedModerationEventId };
  await httpClient.patch<ApiResponse<JobDetailResponse>>(`/jobs/${jobId}/status`, payload);
}

function moderationReason(reason: string) {
  const labels: Record<string, string> = {
    DRAFT_CREATED: "Lưu nháp", MANUAL_SUBMISSION: "Chờ Admin xem xét",
    MANUAL_APPROVED: "Admin đã duyệt", MANUAL_REJECTED: "Admin đã từ chối",
    AUTO_APPROVED_V1: "Hệ thống tự động duyệt",
    SKILL_VOCABULARY_PENDING: "Chờ bổ sung từ vựng AI", MANUAL_HISTORY_V1: "Cần xem lịch sử gửi duyệt",
    POSSIBLE_DUPLICATE_V1: "Có tin cùng tiêu đề", RISK_SIGNAL_V1: "Nội dung cần kiểm tra",
    EXTERNAL_CONTACT_V1: "Có liên kết hoặc thông tin liên hệ ngoài hệ thống",
    MANUAL_ELIGIBILITY_V1: "Chưa đủ điều kiện tự duyệt", STATUS_CHANGED: "Đã đổi trạng thái",
  };
  return labels[reason] ?? reason;
}

function getEffectiveJobStatus(job: Pick<JobResponse, "status" | "deadline">): BackendJobStatus {
  if (job.status === "ACTIVE" && isExpiredDeadline(job.deadline)) return "EXPIRED";
  return job.status;
}

function isExpiredDeadline(value?: string | null) {
  if (!value) return false;
  const deadline = new Date(value);
  if (Number.isNaN(deadline.getTime())) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  deadline.setHours(0, 0, 0, 0);
  return deadline.getTime() < today.getTime();
}

function getStatusTone(status: BackendJobStatus) {
  if (status === "ACTIVE") return "success" as const;
  if (status === "DRAFT" || status === "PENDING_APPROVAL") return "warning" as const;
  if (status === "CLOSED" || status === "REJECTED" || status === "EXPIRED") return "danger" as const;
  return "neutral" as const;
}

function getActionTitle(actionType: JobAction) {
  if (actionType === "approve" || actionType === "bulkApprove") return "Duyệt tin tuyển dụng";
  if (actionType === "reject") return "Từ chối tin tuyển dụng";
  if (actionType === "pending") return "Chuyển về chờ duyệt";
  if (actionType === "close" || actionType === "bulkClose") return "Đóng tin tuyển dụng";
  if (actionType === "reopen") return "Mở lại tin tuyển dụng";
  return "Thao tác tin tuyển dụng";
}

function formatSalary(job: Pick<JobResponse, "salaryMin" | "salaryMax" | "currency">) {
  if (job.salaryMin == null && job.salaryMax == null) return "Thỏa thuận";
  const currency = job.currency || "đồng";
  const min = job.salaryMin != null ? formatMoney(job.salaryMin) : "";
  const max = job.salaryMax != null ? formatMoney(job.salaryMax) : "";
  if (min && max) return `${min} - ${max} ${currency}`;
  return `${min || max} ${currency}`;
}

function formatMoney(value: number | string) {
  const numberValue = Number(value);
  if (!Number.isFinite(numberValue)) return String(value);
  return new Intl.NumberFormat("vi-VN").format(numberValue);
}

function formatDate(value?: string | null) {
  if (!value) return "Chưa cập nhật";
  return new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric" }).format(new Date(value));
}

function formatDateTime(value?: string | null) {
  if (!value) return "Chưa cập nhật";
  return new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

function splitContent(value?: string | null) {
  if (!value) return [];
  return value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function isJobDetail(job: JobResponse | JobDetailResponse): job is JobDetailResponse {
  return "description" in job;
}

function unique<T>(values: T[]) {
  return Array.from(new Set(values));
}
