import { BookmarkCheck, BookmarkPlus, Eye, Search } from "lucide-react";
import { Link } from "react-router-dom";
import { StatusBadge } from "../../../components/feedback/StatusBadge";
import { Avatar } from "../../../components/ui/Avatar";
import { Button } from "../../../components/ui/Button";
import { RecruiterDataTable } from "../RecruiterDataTable";
import { getEmpiricalMatchBand, getScorePresentation } from "../../shared/ranking/rankingScoreTypes";
import { ScoreMeter } from "../../shared/ranking/ScoreMeter";
import { formatScore } from "./candidateRankingMappers";
import type { CandidateRankingApplicationStatus, CandidateRankingResult } from "./candidateRankingTypes";
import type { SavedCandidate } from "../saved-candidates/savedCandidatesApi";

const applicationStatusLabels: Record<CandidateRankingApplicationStatus | "UNKNOWN", string> = {
  PENDING: "Chờ xử lý",
  REVIEWED: "Đã xem",
  ACCEPTED: "Đã nhận",
  REJECTED: "Từ chối",
  WITHDRAWN: "Ứng viên rút đơn",
  UNKNOWN: "Chưa cập nhật",
};

interface CandidateRankingTableProps {
  label?: string;
  results: CandidateRankingResult[];
  savedByStudentId?: Map<string, SavedCandidate>;
  savedStudentIds?: Set<string>;
  savingStudentIds?: Set<string>;
  saveDisabled?: boolean;
  onAnalyze: (result: CandidateRankingResult) => void;
  onSave: (result: CandidateRankingResult) => void;
}

export function CandidateRankingTable({
  results,
  savedByStudentId,
  savedStudentIds,
  savingStudentIds,
  saveDisabled = false,
  onAnalyze,
  onSave,
  label,
}: CandidateRankingTableProps) {
  return (
    <div className="xl:[&_table]:w-full xl:[&_table]:table-fixed xl:[&_table_th]:!px-2.5 xl:[&_table_th]:!py-3 xl:[&_table_th]:!whitespace-normal xl:[&_table_td]:!px-2.5 xl:[&_table_td]:!py-3.5 xl:[&_table_td]:align-top xl:[&_table_th:nth-child(1)]:w-16 xl:[&_table_th:nth-child(2)]:w-[21%] xl:[&_table_th:nth-child(3)]:w-[21%] xl:[&_table_th:nth-child(5)]:w-[104px] xl:[&_table_th:nth-child(6)]:w-[144px]">
      <RecruiterDataTable
        label={label}
        rows={results}
        getRowKey={(result) => `${result.applicationId}-${result.rankingTier}-${result.tierRankPosition}-${result.id}`}
        columns={[
          {
            key: "rank",
            header: "Hạng",
            render: (result) => (
              <strong
                className={`inline-flex h-9 min-w-9 items-center justify-center rounded-xl px-2 text-sm tabular-nums ${
                  result.rankingTier === "FALLBACK" ? "bg-amber-50 text-amber-900" : "bg-brand-50 text-brand-800"
                }`}
              >
                {result.tierRankPosition ? `#${result.tierRankPosition}` : "—"}
              </strong>
            ),
          },
          { key: "candidate", header: "Ứng viên", render: (result) => <CandidateCell result={result} /> },
          { key: "score", header: "Kết quả đối sánh", render: (result) => <ScoreCell result={result} /> },
          { key: "skills", header: "Kỹ năng phù hợp / thiếu", render: (result) => <SkillComparisonCell result={result} /> },
          {
            key: "status",
            header: "Trạng thái",
            render: (result) => (
              <div className="whitespace-nowrap">
                <StatusBadge label={applicationStatusLabels[result.applicationStatus]} tone={statusTone(result.applicationStatus)} />
              </div>
            ),
          },
          {
            key: "actions",
            header: "Thao tác",
            render: (result) => {
              const savedRecord = savedByStudentId?.get(result.studentId);
              const saved = Boolean(savedRecord) || Boolean(savedStudentIds?.has(result.studentId));
              const saving = Boolean(savingStudentIds?.has(result.studentId));
              return (
                <Actions
                  result={result}
                  saved={saved}
                  savedRecord={savedRecord}
                  saving={saving}
                  saveDisabled={saveDisabled}
                  onAnalyze={onAnalyze}
                  onSave={onSave}
                />
              );
            },
          },
        ]}
      />
    </div>
  );
}

function CandidateCell({ result }: { result: CandidateRankingResult }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <div className="hidden shrink-0 2xl:block">
        <Avatar name={result.studentName || result.studentEmail} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="font-semibold leading-snug text-slate-900 break-words">{result.studentName}</p>
        <p className="mt-0.5 truncate text-xs text-slate-500" title={result.studentEmail}>
          {result.studentEmail}
        </p>
        <p className="mt-1 truncate text-xs text-slate-500" title={result.cvFileName || undefined}>
          {result.cvFileName || "Chưa có CV"}
        </p>
      </div>
    </div>
  );
}

function ScoreCell({ result }: { result: CandidateRankingResult }) {
  const presentation = getScorePresentation(result);
  const matchBand = result.rankingTier === "PRIMARY" ? getEmpiricalMatchBand(result) : null;

  return (
    <div
      className={`rounded-xl border p-2.5 ${
        result.rankingTier === "FALLBACK" ? "border-amber-200 bg-amber-50/60" : "border-brand-100 bg-brand-50/60"
      }`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
        <p className={`text-[11px] font-semibold uppercase tracking-wide ${result.rankingTier === "FALLBACK" ? "text-amber-900" : "text-brand-700"}`}>
          {presentation.label}
        </p>
        <p className="whitespace-nowrap text-lg font-extrabold tabular-nums text-slate-950">{formatScore(presentation.value)}</p>
      </div>
      <div className="mt-1">
        <ScoreMeter value={presentation.value} label={presentation.label} tier={result.rankingTier} />
      </div>
      {matchBand ? <div className="mt-1.5"><StatusBadge label={matchBand.label} tone={matchBand.tone} /></div> : null}
      {result.rankingTier === "FALLBACK" ? <p className="mt-1 text-xs text-amber-900">Chỉ đối sánh kỹ năng</p> : null}
      <div className="mt-1.5 space-y-0.5 text-xs leading-5 text-slate-600">
        <p className="tabular-nums">Điểm tổng thể: {formatScore(result.overallScore)}</p>
        <p className="tabular-nums">Điểm nội dung: {formatScore(result.textScore)}</p>
        <p className="tabular-nums">Điểm kỹ năng: {formatScore(result.skillScore)}</p>
      </div>
    </div>
  );
}

function SkillComparisonCell({ result }: { result: CandidateRankingResult }) {
  return (
    <div className="space-y-2">
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-800">Phù hợp</p>
        <SkillChips skills={result.matchedSkills} />
      </div>
      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-amber-800">Thiếu</p>
        <SkillChips skills={result.missingSkills} tone="warning" />
      </div>
    </div>
  );
}

function SkillChips({ skills, tone = "neutral" }: { skills: string[]; tone?: "neutral" | "warning" }) {
  if (!skills.length) return <span className="text-xs text-slate-500">Không có dữ liệu</span>;
  return (
    <div className="flex flex-wrap gap-1">
      {skills.slice(0, 3).map((skill) => <StatusBadge key={skill} label={skill} tone={tone} />)}
      {skills.length > 3 ? <StatusBadge label={`+${skills.length - 3}`} /> : null}
    </div>
  );
}

interface ActionsProps {
  result: CandidateRankingResult;
  saved: boolean;
  savedRecord?: SavedCandidate;
  saving: boolean;
  saveDisabled: boolean;
  onAnalyze: (result: CandidateRankingResult) => void;
  onSave: (result: CandidateRankingResult) => void;
}

function Actions({ result, saved, savedRecord, saving, saveDisabled, onAnalyze, onSave }: ActionsProps) {
  const buttonClass = "w-full justify-start whitespace-nowrap px-2";
  const savedFromAnotherApplication = Boolean(savedRecord && String(savedRecord.applicationId) !== result.applicationId);

  return (
    <div className="grid w-full gap-1.5">
      <Link to={`/recruiter/candidates/${result.applicationId}`} className="block">
        <Button className={buttonClass} size="sm" variant="secondary" icon={<Eye size={14} />}>Chi tiết</Button>
      </Link>
      <Button className={buttonClass} size="sm" variant="secondary" icon={<Search size={14} />} onClick={() => onAnalyze(result)}>Phân tích</Button>
      <Button
        className={buttonClass}
        size="sm"
        variant="secondary"
        loading={saving}
        icon={saved ? <BookmarkCheck size={14} /> : <BookmarkPlus size={14} />}
        disabled={saved || saving || saveDisabled}
        title={savedFromAnotherApplication && savedRecord ? `Đã lưu từ Đơn #${savedRecord.applicationId} · ${savedRecord.jobTitle}` : undefined}
        onClick={() => onSave(result)}
      >
        {saved ? "Đã lưu" : "Lưu"}
      </Button>
      {savedFromAnotherApplication && savedRecord ? (
        <div className="rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] leading-4 text-slate-600" data-testid={`ranking-saved-source-${result.applicationId}`}>
          <span>Từ Đơn #{savedRecord.applicationId}</span>
          {" · "}
          <Link to="/recruiter/saved-candidates" className="font-medium text-brand-700 underline underline-offset-2">
            Hồ sơ đã lưu
          </Link>
        </div>
      ) : null}
    </div>
  );
}

function statusTone(status: CandidateRankingApplicationStatus | "UNKNOWN") {
  if (status === "ACCEPTED") return "success" as const;
  if (status === "REJECTED" || status === "WITHDRAWN") return "danger" as const;
  if (status === "REVIEWED") return "warning" as const;
  return "neutral" as const;
}
