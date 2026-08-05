import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  Eye, FileDown, Filter, Headphones, Loader2, Pencil, Play, Plus, Radio, RotateCcw, Sparkles, Trash2, Users,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { toast } from "../store/toast";
import Modal from "../components/Modal";
import EntryModal from "../components/EntryModal";
import {
  PMETA, STATUS_META, ROW_BG, TYPES, downloadJobPdf, fmtDateTime, ytEmbedId,
} from "../lib/media";
import type { Analyst, Job, JobStatus, Platform } from "../lib/media";

interface Filters {
  from: string; to: string; platformType: string; channelId: string; status: string; analystId: string;
}
const EMPTY_FILTERS: Filters = { from: "", to: "", platformType: "", channelId: "", status: "", analystId: "" };
const FILTER_KEY = "mp_filters";
const FILTER_HIST_KEY = "mp_filter_history";
function loadJSON<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function isEmptyFilter(f: Filters): boolean {
  return !f.from && !f.to && !f.platformType && !f.channelId && !f.status && !f.analystId;
}
function summarizeFilter(f: Filters, plats: Platform[], ans: Analyst[]): string {
  const parts: string[] = [];
  if (f.from || f.to) parts.push(`${f.from || "…"}→${f.to || "…"}`);
  if (f.platformType) parts.push(f.platformType);
  if (f.channelId) parts.push(plats.find((p) => p.id === f.channelId)?.channel_name ?? "channel");
  if (f.status) parts.push(STATUS_META[f.status as JobStatus]?.label ?? f.status);
  if (f.analystId) parts.push(ans.find((a) => a.id === f.analystId)?.name ?? "analyst");
  return parts.join(" · ") || "Filter";
}

export default function MediaPresence() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api.get<Job[]>("/jobs") });
  const platforms = useQuery({ queryKey: ["platforms"], queryFn: () => api.get<Platform[]>("/platforms") });
  const analysts = useQuery({ queryKey: ["analysts"], queryFn: () => api.get<Analyst[]>("/analysts") });

  const [modalOpen, setModalOpen] = useState(false);
  const [editJob, setEditJob] = useState<Job | null>(null);
  const [confirmDel, setConfirmDel] = useState<Job | null>(null);
  const [playing, setPlaying] = useState<{ job: Job; mode: "video" | "audio" } | null>(null);
  const invalidate = () => qc.invalidateQueries({ queryKey: ["jobs"] });

  const [filters, setFilters] = useState<Filters>(() => loadJSON(FILTER_KEY, EMPTY_FILTERS));
  const [filterHistory, setFilterHistory] = useState<Filters[]>(() => loadJSON(FILTER_HIST_KEY, []));
  const setFilter = (k: keyof Filters, v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const clearFilters = () => setFilters(EMPTY_FILTERS);
  useEffect(() => { try { localStorage.setItem(FILTER_KEY, JSON.stringify(filters)); } catch { /* ignore */ } }, [filters]);
  useEffect(() => {
    if (isEmptyFilter(filters)) return;
    const t = setTimeout(() => {
      setFilterHistory((h) => {
        const next = [filters, ...h.filter((f) => JSON.stringify(f) !== JSON.stringify(filters))].slice(0, 5);
        try { localStorage.setItem(FILTER_HIST_KEY, JSON.stringify(next)); } catch { /* ignore */ }
        return next;
      });
    }, 1200);
    return () => clearTimeout(t);
  }, [filters]);
  const filtered = (jobs.data ?? []).filter((j) => {
    const d = j.video_date || (j.created_at || "").slice(0, 10);
    if (filters.from && d && d < filters.from) return false;
    if (filters.to && d && d > filters.to) return false;
    if (filters.platformType && j.platform_type !== filters.platformType) return false;
    if (filters.channelId && j.platform_id !== filters.channelId) return false;
    if (filters.status && j.status !== filters.status) return false;
    if (filters.analystId && !j.analysts.some((a) => a.id === filters.analystId)) return false;
    return true;
  });

  const openCreate = () => { setEditJob(null); setModalOpen(true); };
  const openEdit = (j: Job) => { setEditJob(j); setModalOpen(true); };

  // Open the edit modal when navigated here from AI Rationale (?edit=<id>).
  useEffect(() => {
    const editId = searchParams.get("edit");
    if (!editId || !jobs.data) return;
    const j = jobs.data.find((x) => x.id === editId);
    if (j) openEdit(j);
    searchParams.delete("edit");
    setSearchParams(searchParams, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams, jobs.data]);

  const del = useMutation({
    mutationFn: (id: string) => api.del(`/jobs/${id}`),
    onSuccess: () => { toast.success("Entry deleted"); setConfirmDel(null); invalidate(); qc.invalidateQueries({ queryKey: ["schedules-week"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete"),
  });
  const restart = useMutation({
    mutationFn: (id: string) => api.post(`/jobs/${id}/restart`),
    onSuccess: () => { toast.success("Restarting from step 1"); invalidate(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not restart"),
  });
  const start = useMutation({
    mutationFn: (id: string) => api.post(`/jobs/${id}/start`),
    onSuccess: (_d, id) => { toast.success("Pipeline started"); invalidate(); navigate(`/ai-rationale/${id}`); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not start"),
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700"><Radio size={20} /></span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Media Presence</h1>
            <p className="text-sm text-slate-500">Log each media appearance, then turn it into a compliance rationale.</p>
          </div>
        </div>
        <button className="btn-primary" onClick={openCreate}><Plus size={18} /> Add entry</button>
      </div>

      {/* Filters */}
      <div className="card p-4">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">From</label>
            <input type="date" className="input" value={filters.from} onChange={(e) => setFilter("from", e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">To</label>
            <input type="date" className="input" value={filters.to} onChange={(e) => setFilter("to", e.target.value)} />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Platform</label>
            <select className="input" value={filters.platformType} onChange={(e) => setFilter("platformType", e.target.value)}>
              <option value="">All</option>
              {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Channel</label>
            <select className="input" value={filters.channelId} onChange={(e) => setFilter("channelId", e.target.value)}>
              <option value="">All</option>
              {(platforms.data ?? []).filter((p) => !filters.platformType || p.platform_type === filters.platformType).map((p) => <option key={p.id} value={p.id}>{p.channel_name}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Status</label>
            <select className="input" value={filters.status} onChange={(e) => setFilter("status", e.target.value)}>
              <option value="">All</option>
              {(Object.keys(STATUS_META) as JobStatus[]).map((st) => <option key={st} value={st}>{STATUS_META[st].label}</option>)}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">Analyst</label>
            <select className="input" value={filters.analystId} onChange={(e) => setFilter("analystId", e.target.value)}>
              <option value="">All</option>
              {(analysts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </div>
        </div>
        {(!isEmptyFilter(filters) || filterHistory.length > 0) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {!isEmptyFilter(filters) && (
              <button className="text-xs font-medium text-slate-400 hover:text-brand" onClick={clearFilters}>Clear filters</button>
            )}
            {filterHistory.length > 0 && (
              <>
                <span className="ml-auto inline-flex items-center gap-1 text-xs text-slate-400"><Filter size={12} /> Recent:</span>
                {filterHistory.map((f, idx) => (
                  <button key={idx} onClick={() => setFilters(f)} title="Apply this filter"
                    className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-600 transition hover:border-brand/40 hover:bg-brand-50 hover:text-brand-700">
                    {summarizeFilter(f, platforms.data ?? [], analysts.data ?? [])}
                  </button>
                ))}
              </>
            )}
          </div>
        )}
      </div>

      {jobs.isLoading ? (
        <div className="grid h-40 place-items-center"><Loader2 className="animate-spin text-slate-300" /></div>
      ) : filtered.length > 0 ? (
        <div className="card divide-y divide-slate-100 overflow-x-auto">
          {filtered.map((j) => {
            const meta = PMETA[j.platform_type ?? "other"];
            const Icon = meta.icon;
            const st = STATUS_META[j.status];
            return (
              <div key={j.id} className={`group flex min-w-[680px] items-center gap-3 px-4 py-3 transition-colors ${ROW_BG[j.status]} hover:bg-brand-50/40`}>
                <span title={meta.label} className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${meta.color} transition-transform group-hover:scale-105`}><Icon size={16} /></span>
                {j.platform_logo ? (
                  <img src={j.platform_logo} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-slate-200" />
                ) : (
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs font-semibold text-slate-500">{(j.platform_name ?? "?")[0]?.toUpperCase()}</span>
                )}
                <div className="w-44 shrink-0">
                  <div className="truncate font-medium text-slate-800">{j.platform_name ?? "—"}</div>
                  <div className="truncate text-xs text-slate-400">{j.title || "Untitled appearance"}</div>
                </div>
                <div className="w-32 shrink-0 text-sm text-slate-600">{fmtDateTime(j.video_date, j.video_time)}</div>
                <div className="flex w-56 shrink-0 flex-wrap items-center gap-1">
                  {j.extract_all_stocks ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-1 text-xs font-medium text-slate-600"><Users size={12} /> All analysts</span>
                  ) : j.analysts.length ? (
                    j.analysts.map((a) => (
                      <span key={a.id} title={a.name} className="inline-flex max-w-full items-center gap-1 rounded-full bg-slate-100 py-0.5 pl-0.5 pr-2 text-xs">
                        {a.avatar_path ? (
                          <img src={a.avatar_path} alt="" className="h-5 w-5 rounded-full object-cover" />
                        ) : (
                          <span className="grid h-5 w-5 place-items-center rounded-full bg-brand-100 text-[9px] font-semibold text-brand-700">{a.name[0]?.toUpperCase()}</span>
                        )}
                        <span className="max-w-[88px] truncate font-medium text-slate-700">{a.name}</span>
                      </span>
                    ))
                  ) : <span className="text-xs text-slate-400">—</span>}
                </div>
                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  <div className="flex w-[68px] items-center justify-end gap-1">
                    {j.youtube_url && (
                      <button onClick={() => setPlaying({ job: j, mode: "video" })} title="Play video" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand"><Play size={16} /></button>
                    )}
                    {j.audio_url && (
                      <button onClick={() => setPlaying({ job: j, mode: "audio" })} title="Play audio" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand"><Headphones size={16} /></button>
                    )}
                  </div>
                  <div className="flex w-28 shrink-0 justify-center">
                    {j.status === "pending" ? (
                      <button onClick={() => start.mutate(j.id)} disabled={start.isPending} title="Start making rationale"
                        className="inline-flex h-8 w-full items-center justify-center gap-1 rounded-lg bg-brand px-2 text-xs font-medium text-white transition hover:bg-brand/90 disabled:opacity-50">
                        {start.isPending ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />} Start
                      </button>
                    ) : (
                      <button onClick={() => navigate(`/ai-rationale/${j.id}`)} title="Open pipeline"
                        className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition hover:ring-2 hover:ring-brand/20 ${st.cls}`}>
                        {st.pulse && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-current" />}{st.label}
                      </button>
                    )}
                  </div>
                  <div className="flex w-8 justify-center">
                    {(j.status === "completed" || j.status === "saved" || j.status === "signed") && j.pdf_url && (
                      <button onClick={() => downloadJobPdf(j)} title="Download PDF" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand"><FileDown size={16} /></button>
                    )}
                  </div>
                  <div className="flex w-8 justify-center">
                    {(j.status === "saved" || j.status === "signed") && (
                      <button onClick={() => navigate(`/admin/watchlist?job=${j.id}`)} title="View this job's calls in the watchlist" className="grid h-8 w-8 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand"><Eye size={16} /></button>
                    )}
                  </div>
                  {j.status === "signed" ? (
                    <span className="w-[104px] shrink-0 text-right text-[11px] font-medium text-emerald-600">Locked</span>
                  ) : (
                    <>
                      <button onClick={() => openEdit(j)} title="Edit" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand"><Pencil size={15} /></button>
                      <button onClick={() => restart.mutate(j.id)} disabled={restart.isPending} title="Reload pipeline" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-brand disabled:opacity-40"><RotateCcw size={15} /></button>
                      <button onClick={() => setConfirmDel(j)} title="Delete" className="grid h-8 w-8 shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-danger"><Trash2 size={15} /></button>
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="card grid place-items-center p-12 text-center">
          <span className="grid h-12 w-12 place-items-center rounded-full bg-slate-100 text-slate-400"><Radio size={22} /></span>
          <h2 className="mt-4 text-lg font-semibold">{(jobs.data?.length ?? 0) > 0 ? "No matching entries" : "No media appearances yet"}</h2>
          <p className="mt-1 text-sm text-slate-500">{(jobs.data?.length ?? 0) > 0 ? "Try adjusting or clearing the filters." : "Add an appearance to start building a rationale."}</p>
          {(jobs.data?.length ?? 0) > 0 ? (
            <button className="btn-ghost mt-4" onClick={clearFilters}>Clear filters</button>
          ) : (
            <button className="btn-primary mt-4" onClick={openCreate}><Plus size={18} /> Add entry</button>
          )}
        </div>
      )}

      <EntryModal open={modalOpen} onClose={() => setModalOpen(false)} editJob={editJob} onSaved={invalidate} />

      <PlayPopup playing={playing} onClose={() => setPlaying(null)} />

      <Modal open={confirmDel !== null} onClose={() => setConfirmDel(null)} title="Delete entry?" maxWidth="max-w-md">
        <p className="text-sm text-slate-600">
          Remove <span className="font-medium">{confirmDel?.title || confirmDel?.platform_name || "this entry"}</span>? This deletes the job and all of its files.
        </p>
        <div className="mt-5 flex justify-end gap-2">
          <button className="btn-ghost" onClick={() => setConfirmDel(null)}>Cancel</button>
          <button className="btn bg-danger text-white hover:bg-danger/90 focus:ring-danger/25" disabled={del.isPending} onClick={() => confirmDel && del.mutate(confirmDel.id)}>
            {del.isPending && <Loader2 size={18} className="animate-spin" />} Delete
          </button>
        </div>
      </Modal>
    </div>
  );
}

function PlayPopup({ playing, onClose }: { playing: { job: Job; mode: "video" | "audio" } | null; onClose: () => void }) {
  const job = playing?.job ?? null;
  const mode = playing?.mode ?? "video";
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const embedId = mode === "video" ? ytEmbedId(job?.youtube_url ?? null) : null;

  useEffect(() => {
    let revoked: string | null = null;
    setAudioUrl(null);
    if (job && mode === "audio" && job.audio_url) {
      setLoading(true);
      api.getBlob(`/jobs/${job.id}/audio`)
        .then((b) => { const u = URL.createObjectURL(b); revoked = u; setAudioUrl(u); })
        .catch(() => toast.error("Could not load audio"))
        .finally(() => setLoading(false));
    }
    return () => { if (revoked) URL.revokeObjectURL(revoked); };
  }, [job, mode]);

  return (
    <Modal open={playing !== null} onClose={onClose}
      title={`${mode === "audio" ? "🎧 " : "▶ "}${job?.title || job?.platform_name || "Playback"}`} maxWidth="max-w-2xl">
      {mode === "video" ? (
        embedId ? (
          <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
            <iframe className="h-full w-full" src={`https://www.youtube.com/embed/${embedId}`} title="Video"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowFullScreen />
          </div>
        ) : (
          <p className="text-sm text-slate-500">
            This entry has no embeddable video.
            {job?.youtube_url ? <> <a className="text-brand hover:underline" href={job.youtube_url} target="_blank" rel="noreferrer">Open the link</a>.</> : null}
          </p>
        )
      ) : loading ? (
        <div className="grid h-24 place-items-center"><Loader2 className="animate-spin text-slate-300" /></div>
      ) : audioUrl ? (
        <audio controls autoPlay className="w-full" src={audioUrl} />
      ) : (
        <p className="text-sm text-slate-500">Audio unavailable.</p>
      )}
    </Modal>
  );
}
