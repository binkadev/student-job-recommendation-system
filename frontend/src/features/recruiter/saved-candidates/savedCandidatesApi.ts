import { CanceledError } from "axios";
import { AUTH_TOKEN_STORAGE_KEY, httpClient } from "../../../services/api/httpClient";

export type ApplicationStatus = "PENDING" | "REVIEWED" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";
export const applicationStatusLabels: Record<ApplicationStatus, string> = {
  PENDING: "Chờ xử lý", REVIEWED: "Đã xem", ACCEPTED: "Đã nhận", REJECTED: "Từ chối", WITHDRAWN: "Ứng viên rút đơn",
};
export const SAVED_CANDIDATES_CHANGED_KEY = "job-system:saved-candidates-changed";
const SAVED_CANDIDATES_CHANGED_EVENT = "job-system:saved-candidates-changed";
const SAVED_CANDIDATES_PAGE_SIZE = 100;
const MAX_SAVED_CANDIDATE_PAGES = 100;

export interface SavedCandidate {
  id: number; applicationId: number; applicationStatus: ApplicationStatus; revision: number;
  studentId: number; studentName: string | null; studentEmail: string | null;
  university: string | null; major: string | null; headline: string | null;
  jobId: number; jobTitle: string; cvFileId: number | null; cvFileName: string | null;
  note: string | null; savedAt: string; updatedAt: string;
}
export interface SavedCandidatePage { items: SavedCandidate[]; page: number; size: number; totalItems: number; totalPages: number }
export async function listSavedCandidates(params: { page: number; size: number; keyword?: string; applicationStatus?: string; jobId?: string; studentId?: number; sort?: string }) {
  return (await httpClient.get<{ data: SavedCandidatePage }>("/companies/me/saved-candidates", { params })).data.data;
}
export async function listAllSavedCandidates(pageSize = SAVED_CANDIDATES_PAGE_SIZE): Promise<SavedCandidate[]> {
  const sessionToken = window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY);
  const collected: SavedCandidate[] = [];
  let page = 1;
  while (page <= MAX_SAVED_CANDIDATE_PAGES) {
    if (window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) !== sessionToken) {
      throw new CanceledError("Session changed while loading saved candidates");
    }
    const result = await listSavedCandidates({ page, size: pageSize, sort: "createdAt,desc" });
    if (window.sessionStorage.getItem(AUTH_TOKEN_STORAGE_KEY) !== sessionToken) {
      throw new CanceledError("Session changed while loading saved candidates");
    }
    const items = result?.items ?? [];
    collected.push(...items);
    const totalPages = result?.totalPages ?? 1;
    if (items.length === 0 || (result?.page ?? page) >= totalPages) break;
    page += 1;
  }
  return collected;
}
export async function saveCandidateByApplication(applicationId: number, note: string | null = null): Promise<SavedCandidate> {
  return (await httpClient.post<{ data: SavedCandidate }>("/companies/me/saved-candidates", { applicationId, note })).data.data;
}
export async function updateSavedNote(candidate: SavedCandidate, note: string) {
  return (await httpClient.patch<{ data: SavedCandidate }>(`/companies/me/saved-candidates/${candidate.id}/note`, { note, revision: candidate.revision })).data.data;
}
export async function removeSavedCandidate(id: number) {
  await httpClient.delete(`/companies/me/saved-candidates/${id}`);
}
export function indexSavedCandidatesByStudentId(candidates: SavedCandidate[]): Map<string, SavedCandidate> {
  const map = new Map<string, SavedCandidate>();
  for (const candidate of candidates) {
    map.set(String(candidate.studentId), candidate);
  }
  return map;
}
export function isSavedCandidateAlreadyExistsError(error: unknown): boolean {
  if (typeof error !== "object" || !error || !("response" in error)) return false;
  const response = (error as { response?: { status?: number; data?: { errorCode?: string | null } } }).response;
  return response?.status === 409 || response?.data?.errorCode === "SAVED_CANDIDATE_ALREADY_EXISTS";
}
export function formatSavedSourceLabel(saved: SavedCandidate): string {
  const statusLabel = applicationStatusLabels[saved.applicationStatus] ?? saved.applicationStatus;
  return `Đơn #${saved.applicationId} · ${saved.jobTitle} (${statusLabel})`;
}
export function notifySavedCandidatesChanged() {
  try {
    window.localStorage.setItem(SAVED_CANDIDATES_CHANGED_KEY, String(Date.now()));
  } catch {
    // Ignore storage quota or private-mode restrictions; in-tab event still fires.
  }
  window.dispatchEvent(new Event(SAVED_CANDIDATES_CHANGED_EVENT));
}
export function subscribeSavedCandidatesChanged(onChange: () => void) {
  const onStorage = (event: StorageEvent) => {
    if (event.key === SAVED_CANDIDATES_CHANGED_KEY) onChange();
  };
  window.addEventListener("focus", onChange);
  window.addEventListener("storage", onStorage);
  window.addEventListener(SAVED_CANDIDATES_CHANGED_EVENT, onChange);
  return () => {
    window.removeEventListener("focus", onChange);
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SAVED_CANDIDATES_CHANGED_EVENT, onChange);
  };
}
