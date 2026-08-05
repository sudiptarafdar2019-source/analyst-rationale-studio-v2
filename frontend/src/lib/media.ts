import {
  Facebook, Globe, Instagram, MessageCircle, Send, Youtube,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { api, ApiError } from "./api";
import { pdfFileName } from "./pdfName";
import { useAuthStore } from "../store/auth";
import { toast } from "../store/toast";

export type PlatformType = "youtube" | "facebook" | "instagram" | "telegram" | "whatsapp" | "other";
export type JobStatus = "pending" | "running" | "paused_review" | "completed" | "failed" | "saved" | "signed";

export interface Platform {
  id: string;
  platform_type: PlatformType;
  channel_name: string;
  channel_logo_path: string | null;
}
export interface Analyst {
  id: string;
  name: string;
  avatar_path: string | null;
}
export interface AnalystRef {
  id: string;
  name: string;
  avatar_path: string | null;
}
export interface Job {
  id: string;
  platform_id: string | null;
  platform_name: string | null;
  platform_type: PlatformType | null;
  platform_logo: string | null;
  analysts: AnalystRef[];
  title: string | null;
  youtube_url: string | null;
  video_date: string | null;
  video_time: string | null;
  extract_all_stocks: boolean;
  status: JobStatus;
  audio_url: string | null;
  pdf_url: string | null;
  created_at: string;
}

export const TYPES: { value: PlatformType; label: string; icon: LucideIcon; color: string }[] = [
  { value: "youtube", label: "YouTube", icon: Youtube, color: "text-red-600 bg-red-50" },
  { value: "facebook", label: "Facebook", icon: Facebook, color: "text-blue-600 bg-blue-50" },
  { value: "instagram", label: "Instagram", icon: Instagram, color: "text-pink-600 bg-pink-50" },
  { value: "telegram", label: "Telegram", icon: Send, color: "text-sky-600 bg-sky-50" },
  { value: "whatsapp", label: "WhatsApp", icon: MessageCircle, color: "text-emerald-600 bg-emerald-50" },
  { value: "other", label: "Other", icon: Globe, color: "text-slate-600 bg-slate-100" },
];
export const PMETA = Object.fromEntries(TYPES.map((t) => [t.value, t])) as Record<PlatformType, (typeof TYPES)[number]>;

export const STATUS_META: Record<JobStatus, { label: string; cls: string; pulse?: boolean }> = {
  pending: { label: "Pending", cls: "bg-slate-100 text-slate-600" },
  running: { label: "Running", cls: "bg-blue-100 text-blue-700", pulse: true },
  paused_review: { label: "Needs review", cls: "bg-amber-100 text-amber-700" },
  completed: { label: "Completed", cls: "bg-emerald-100 text-emerald-700" },
  failed: { label: "Failed", cls: "bg-red-100 text-red-700" },
  saved: { label: "Pending review", cls: "bg-violet-100 text-violet-700" },
  signed: { label: "Signed", cls: "bg-emerald-100 text-emerald-700" },
};
export const ROW_BG: Record<JobStatus, string> = {
  pending: "bg-white",
  running: "bg-slate-50",
  paused_review: "bg-amber-50/50",
  completed: "bg-emerald-50/50",
  failed: "bg-red-50/40",
  saved: "bg-violet-50/40",
  signed: "bg-emerald-50/60",
};

export const AUDIO_ACCEPT = ".mp3,.m4a,.wav,.aac,audio/*";
export const AUDIO_EXTS = ["mp3", "m4a", "wav", "aac"];

export function ytEmbedId(url: string | null): string | null {
  if (!url) return null;
  const m =
    url.match(/youtu\.be\/([\w-]{11})/) ||
    url.match(/[?&]v=([\w-]{11})/) ||
    url.match(/youtube\.com\/(?:shorts|live|embed)\/([\w-]{11})/);
  return m ? m[1] : null;
}

export function fmtBytes(n: number): string {
  if (!n) return "0 B";
  const u = ["B", "KB", "MB", "GB"];
  const i = Math.min(u.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i ? 1 : 0)} ${u[i]}`;
}

export function fmtTimecode(raw: string): string {
  const d = raw.replace(/\D/g, "").slice(0, 6);
  const hh = d.slice(0, 2);
  let mm = d.slice(2, 4);
  let ss = d.slice(4, 6);
  if (mm.length === 2 && Number(mm) > 59) mm = "59";
  if (ss.length === 2 && Number(ss) > 59) ss = "59";
  let out = hh;
  if (d.length >= 2) out += ":";
  if (d.length > 2) out += mm;
  if (d.length >= 4) out += ":";
  if (d.length > 4) out += ss;
  return out;
}

export function fmtDateTime(d: string | null, t: string | null): string {
  if (!d) return "—";
  const date = new Date(`${d}T${t ?? "00:00:00"}`);
  if (Number.isNaN(date.getTime())) return `${d}${t ? " " + t : ""}`;
  return date.toLocaleString(undefined, {
    day: "2-digit", month: "short", year: "numeric",
    ...(t ? { hour: "2-digit", minute: "2-digit" } : {}),
  });
}

export async function downloadJobPdf(job: Job): Promise<void> {
  try {
    const blob = await api.getBlob(job.status === "signed" ? `/review/${job.id}/signed-pdf` : `/jobs/${job.id}/pdf`);
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = pdfFileName(job, job.status === "signed");
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  } catch (e) { toast.error(e instanceof ApiError ? e.message : "Could not download PDF"); }
}

export function uploadWithProgress(
  path: string,
  fd: FormData,
  onProgress: (pct: number) => void,
  token?: string,
  allowRetry = true,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api${path}`);
    const tk = token ?? useAuthStore.getState().accessToken;
    if (tk) xhr.setRequestHeader("Authorization", `Bearer ${tk}`);
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(xhr.responseText ? JSON.parse(xhr.responseText) : null);
        return;
      }
      if (xhr.status === 401 && allowRetry) {
        api.refresh().then((nt) => {
          if (nt) resolve(uploadWithProgress(path, fd, onProgress, nt, false));
          else reject(new ApiError(401, "Your session has expired. Please sign in again."));
        });
        return;
      }
      let detail = `Upload failed (HTTP ${xhr.status})`;
      try {
        const b = JSON.parse(xhr.responseText);
        if (typeof b.detail === "string") detail = b.detail;
        else if (Array.isArray(b.detail) && b.detail.length) {
          detail = b.detail
            .map((d: { loc?: unknown[]; msg?: string }) => {
              const field = Array.isArray(d.loc) ? String(d.loc[d.loc.length - 1]) : "";
              return field ? `${field}: ${d.msg ?? ""}` : d.msg ?? "";
            })
            .join("; ");
        }
      } catch { /* non-JSON body */ }
      reject(new ApiError(xhr.status, detail));
    };
    xhr.onerror = () => reject(new ApiError(0, "Network error during upload"));
    xhr.send(fd);
  });
}
