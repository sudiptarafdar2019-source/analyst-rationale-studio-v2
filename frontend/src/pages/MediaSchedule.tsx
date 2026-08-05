import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertTriangle, Ban, CalendarClock, Check, ChevronDown, ChevronLeft, ChevronRight,
  Loader2, Pencil, Plus, RotateCcw, Sparkles, Trash2, X,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { toast } from "../store/toast";
import Modal from "../components/Modal";
import EntryModal from "../components/EntryModal";
import type { ScheduleContext } from "../components/EntryModal";
import { PMETA, STATUS_META, TYPES } from "../lib/media";
import type { JobStatus, Platform, PlatformType } from "../lib/media";

interface JobMini { id: string; status: JobStatus; title: string | null; current_step: number | null }
interface Analyst { id: string; name: string; avatar_path: string | null }
interface Occurrence {
  schedule_id: string; date: string; weekday: number; title: string | null;
  start_time: string; end_time: string; recurrence: "once" | "weekly";
  platform_id: string | null; platform_name: string | null; platform_type: PlatformType | null;
  platform_logo: string | null;
  analyst_id: string | null; analyst_name: string | null; analyst_avatar: string | null;
  status: "scheduled" | "cancelled" | "entry_added";
  job: JobMini | null; overdue: boolean;
}

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const fmtLocal = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function sundayOf(d: Date): Date {
  const x = new Date(d);
  x.setDate(x.getDate() - x.getDay());
  x.setHours(0, 0, 0, 0);
  return x;
}
function fmt12(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const ap = h < 12 ? "AM" : "PM";
  const hh = h % 12 || 12;
  return `${hh}:${String(m).padStart(2, "0")} ${ap}`;
}

export default function MediaSchedule() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const deepDate = params.get("date");
  const deepSchedule = params.get("schedule");
  const [weekStart, setWeekStart] = useState<Date>(() => sundayOf(deepDate ? new Date(`${deepDate}T00:00:00`) : new Date()));
  const deepDone = useRef(false);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
    const d = new Date(weekStart); d.setDate(d.getDate() + i); return d;
  }), [weekStart]);
  const weekStartStr = fmtLocal(weekStart);
  const todayStr = fmtLocal(new Date());

  const week = useQuery({
    queryKey: ["schedules-week", weekStartStr],
    queryFn: () => api.get<Occurrence[]>(`/schedules/week?week_start=${weekStartStr}`),
  });
  const invalidate = () => qc.invalidateQueries({ queryKey: ["schedules-week"] });

  const [addFor, setAddFor] = useState<string | null>(null);        // add-schedule modal for a date
  const [editSched, setEditSched] = useState<Occurrence | null>(null);
  const [detail, setDetail] = useState<Occurrence | null>(null);    // occurrence action modal
  const [entryFor, setEntryFor] = useState<ScheduleContext | null>(null);

  const cancel = useMutation({
    mutationFn: (o: Occurrence) => api.post(`/schedules/${o.schedule_id}/occurrences/${o.date}/cancel`),
    onSuccess: () => { toast.success("Show cancelled"); setDetail(null); invalidate(); qc.invalidateQueries({ queryKey: ["pending-tasks"] }); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not cancel"),
  });
  const reopen = useMutation({
    mutationFn: (o: Occurrence) => api.post(`/schedules/${o.schedule_id}/occurrences/${o.date}/reopen`),
    onSuccess: () => { toast.success("Show reopened"); setDetail(null); invalidate(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not reopen"),
  });
  const delSched = useMutation({
    mutationFn: (id: string) => api.del(`/schedules/${id}`),
    onSuccess: () => { toast.success("Schedule deleted"); setDetail(null); setEditSched(null); invalidate(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not delete"),
  });
  const start = useMutation({
    mutationFn: (jobId: string) => api.post(`/jobs/${jobId}/start`),
    onSuccess: (_d, jobId) => { toast.success("Pipeline started"); setDetail(null); navigate(`/ai-rationale/${jobId}`); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not start"),
  });

  const occByDay = (dstr: string) => (week.data ?? []).filter((o) => o.date === dstr);

  // Deep link from a notification: open the referenced occurrence once loaded.
  useEffect(() => {
    if (deepDone.current || !deepDate || !deepSchedule || !week.data) return;
    const o = week.data.find((x) => x.schedule_id === deepSchedule && x.date === deepDate);
    if (o) {
      setDetail(o);
      deepDone.current = true;
      params.delete("date"); params.delete("schedule"); params.delete("_occ");
      setParams(params, { replace: true });
    }
  }, [week.data, deepDate, deepSchedule, params, setParams]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-brand-700"><CalendarClock size={20} /></span>
          <div>
            <h1 className="text-2xl font-bold tracking-tight">Media Schedule</h1>
            <p className="text-sm text-slate-500">Plan recurring shows and add each appearance against its slot.</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button className="btn-ghost" onClick={() => setWeekStart(sundayOf(new Date()))}>Today</button>
          <div className="flex items-center rounded-lg border border-slate-200">
            <button className="grid h-9 w-9 place-items-center text-slate-500 hover:bg-slate-50" onClick={() => setWeekStart((d) => { const n = new Date(d); n.setDate(n.getDate() - 7); return n; })}><ChevronLeft size={18} /></button>
            <span className="min-w-[150px] px-2 text-center text-sm font-medium text-slate-600">
              {weekStart.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – {days[6].toLocaleDateString(undefined, { month: "short", day: "numeric" })}
            </span>
            <button className="grid h-9 w-9 place-items-center text-slate-500 hover:bg-slate-50" onClick={() => setWeekStart((d) => { const n = new Date(d); n.setDate(n.getDate() + 7); return n; })}><ChevronRight size={18} /></button>
          </div>
        </div>
      </div>

      {week.isLoading ? (
        <div className="grid h-40 place-items-center"><Loader2 className="animate-spin text-slate-300" /></div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-7">
          {days.map((d) => {
            const dstr = fmtLocal(d);
            const isToday = dstr === todayStr;
            const occ = occByDay(dstr);
            return (
              <div key={dstr} className={`flex min-h-[220px] flex-col rounded-2xl border ${isToday ? "border-brand/40 bg-brand-50/30" : "border-slate-200 bg-white"}`}>
                <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
                  <div>
                    <div className={`text-xs font-semibold uppercase tracking-wide ${isToday ? "text-brand-700" : "text-slate-400"}`}>{DAY_NAMES[d.getDay()]}</div>
                    <div className={`text-lg font-bold ${isToday ? "text-brand-700" : "text-slate-700"}`}>{d.getDate()}</div>
                  </div>
                  <button onClick={() => setAddFor(dstr)} title="Add a schedule" className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-brand-50 hover:text-brand-700"><Plus size={16} /></button>
                </div>
                <div className="flex-1 space-y-2 p-2">
                  {occ.length === 0 ? (
                    <button onClick={() => setAddFor(dstr)} className="grid h-full min-h-[120px] w-full place-items-center rounded-xl border border-dashed border-slate-200 text-xs text-slate-300 transition hover:border-brand/40 hover:text-brand-500">
                      <span className="flex flex-col items-center gap-1"><Plus size={16} /> Add</span>
                    </button>
                  ) : occ.map((o) => <ScheduleCard key={o.schedule_id + o.date} o={o} onClick={() => setDetail(o)} />)}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add / edit schedule */}
      <ScheduleModal
        open={addFor !== null || editSched !== null}
        date={editSched ? editSched.date : (addFor ?? "")}
        edit={editSched}
        onClose={() => { setAddFor(null); setEditSched(null); }}
        onSaved={() => { setAddFor(null); setEditSched(null); invalidate(); }}
      />

      {/* Add entry against a schedule */}
      <EntryModal open={entryFor !== null} onClose={() => setEntryFor(null)} schedule={entryFor}
        onSaved={() => { setEntryFor(null); invalidate(); qc.invalidateQueries({ queryKey: ["jobs"] }); qc.invalidateQueries({ queryKey: ["pending-tasks"] }); }} />

      {/* Occurrence actions */}
      <Modal open={detail !== null} onClose={() => setDetail(null)} title="Scheduled show" maxWidth="max-w-md">
        {detail && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 p-3">
              <div className="flex items-center gap-2.5">
                {detail.platform_logo ? (
                  <img src={detail.platform_logo} alt="" className="h-9 w-9 shrink-0 rounded-lg object-cover ring-1 ring-slate-200" />
                ) : (
                  <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${PMETA[detail.platform_type ?? "other"].color}`}>
                    {(() => { const I = PMETA[detail.platform_type ?? "other"].icon; return <I size={16} />; })()}
                  </span>
                )}
                <div className="min-w-0">
                  <div className="truncate font-semibold text-slate-800">{detail.platform_name ?? "—"}</div>
                  <div className="text-xs text-slate-500">{fmt12(detail.start_time)} – {fmt12(detail.end_time)} · {detail.recurrence === "weekly" ? "Weekly" : "One-time"}</div>
                </div>
                <div className="ml-auto"><OccBadge o={detail} /></div>
              </div>
              {detail.analyst_id && (
                <div className="mt-2.5 flex items-center gap-2 border-t border-slate-100 pt-2.5">
                  {detail.analyst_avatar ? (
                    <img src={detail.analyst_avatar} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
                  ) : (
                    <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-brand-100 text-[11px] font-semibold text-brand-700">{detail.analyst_name?.[0]?.toUpperCase() ?? "?"}</span>
                  )}
                  <span className="truncate text-sm font-medium text-slate-700">{detail.analyst_name}</span>
                  <span className="ml-auto text-[11px] text-slate-400">Analyst</span>
                </div>
              )}
              {detail.title && <p className="mt-2 text-sm text-slate-600">{detail.title}</p>}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {detail.status === "cancelled" ? (
                <button className="btn-ghost col-span-2" onClick={() => reopen.mutate(detail)} disabled={reopen.isPending}><RotateCcw size={15} /> Reopen show</button>
              ) : detail.job ? (
                detail.job.status === "pending" ? (
                  <button className="btn-primary col-span-2" onClick={() => start.mutate(detail.job!.id)} disabled={start.isPending}>{start.isPending ? <Loader2 size={15} className="animate-spin" /> : <Sparkles size={15} />} Start rationale</button>
                ) : (
                  <button className="btn-primary col-span-2" onClick={() => { setDetail(null); navigate(`/ai-rationale/${detail.job!.id}`); }}>Open rationale ({STATUS_META[detail.job.status].label})</button>
                )
              ) : (
                <>
                  <button className="btn-primary" onClick={() => { setEntryFor({ schedule_id: detail.schedule_id, occurrence_date: detail.date, platform_id: detail.platform_id, platform_type: detail.platform_type, analyst_ids: detail.analyst_id ? [detail.analyst_id] : [] }); setDetail(null); }}><Plus size={15} /> Add entry</button>
                  <button className="btn-ghost" onClick={() => cancel.mutate(detail)} disabled={cancel.isPending}><Ban size={15} /> Cancel show</button>
                </>
              )}
            </div>

            <div className="flex items-center justify-between border-t border-slate-100 pt-3 text-sm">
              <button className="inline-flex items-center gap-1.5 text-slate-500 hover:text-brand" onClick={() => { setEditSched(detail); setDetail(null); }}><Pencil size={14} /> Edit schedule</button>
              <button className="inline-flex items-center gap-1.5 text-slate-400 hover:text-danger" onClick={() => delSched.mutate(detail.schedule_id)} disabled={delSched.isPending}><Trash2 size={14} /> Delete schedule</button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function OccBadge({ o }: { o: Occurrence }) {  // eslint-disable-line @typescript-eslint/no-use-before-define
  if (o.status === "cancelled") return <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-medium text-red-700">Cancelled</span>;
  if (o.job) {
    const s = STATUS_META[o.job.status];
    return <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium ${s.cls}`}><Check size={11} /> {s.label}</span>;
  }
  if (o.overdue) return <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-700"><AlertTriangle size={11} /> Pending</span>;
  return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-500">Scheduled</span>;
}

function ScheduleCard({ o, onClick }: { o: Occurrence; onClick: () => void }) {
  const cancelled = o.status === "cancelled";
  const linked = !!o.job;
  const PIcon = PMETA[o.platform_type ?? "other"].icon;
  return (
    <button onClick={onClick}
      className={`w-full overflow-hidden rounded-xl border text-left transition hover:shadow-sm ${
        cancelled ? "border-slate-200 bg-slate-50 opacity-70"
          : linked ? "border-emerald-300 bg-emerald-50/60 hover:border-emerald-400"
          : o.overdue ? "border-amber-300 bg-amber-50"
          : "border-slate-200 bg-white hover:border-brand/40"}`}>
      {/* Channel */}
      <div className="flex items-center gap-1.5 px-2 pt-2">
        {o.platform_logo ? (
          <img src={o.platform_logo} alt="" className="h-5 w-5 shrink-0 rounded-md object-cover ring-1 ring-slate-200" />
        ) : (
          <span className={`grid h-5 w-5 shrink-0 place-items-center rounded-md ${PMETA[o.platform_type ?? "other"].color}`}><PIcon size={11} /></span>
        )}
        <span className={`min-w-0 flex-1 truncate text-[11px] font-semibold ${cancelled ? "text-slate-400" : "text-slate-700"}`}>{o.platform_name ?? "—"}</span>
        {o.recurrence === "weekly" && <span title="Repeats weekly" className="shrink-0 text-[9px] font-bold uppercase text-brand-500">wk</span>}
      </div>
      {/* Time */}
      <div className={`px-2 pt-1 text-[11px] font-medium ${cancelled ? "text-slate-400 line-through" : "text-slate-600"}`}>
        {fmt12(o.start_time)} – {fmt12(o.end_time)}
      </div>
      {/* Analyst */}
      {o.analyst_id && (
        <div className="mt-1 flex items-center gap-1.5 px-2">
          {o.analyst_avatar ? (
            <img src={o.analyst_avatar} alt="" className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
          ) : (
            <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-brand-100 text-[9px] font-semibold text-brand-700">{o.analyst_name?.[0]?.toUpperCase() ?? "?"}</span>
          )}
          <span className="min-w-0 flex-1 truncate text-[11px] text-slate-500">{o.analyst_name}</span>
        </div>
      )}
      {(o.job?.title || o.title) && <div className="truncate px-2 pt-1 text-[10px] text-slate-400">{o.job?.title || o.title}</div>}
      <div className="flex items-center gap-1 px-2 pb-2 pt-1.5">
        <OccBadge o={o} />
        {linked && <span className="inline-flex items-center gap-0.5 text-[9px] font-semibold text-emerald-700"><Check size={9} /> Entry</span>}
      </div>
    </button>
  );
}

/* ------------------------ add / edit schedule modal ---------------------- */
function ScheduleModal({ open, date, edit, onClose, onSaved }:
  { open: boolean; date: string; edit: Occurrence | null; onClose: () => void; onSaved: () => void }) {
  const platforms = useQuery({ queryKey: ["platforms"], queryFn: () => api.get<Platform[]>("/platforms"), enabled: open });
  const analysts = useQuery({ queryKey: ["analysts"], queryFn: () => api.get<Analyst[]>("/analysts"), enabled: open });
  const [ptype, setPtype] = useState<PlatformType>("youtube");
  const [platformId, setPlatformId] = useState("");
  const [analystId, setAnalystId] = useState("");
  const [title, setTitle] = useState("");
  const [startT, setStartT] = useState("");
  const [endT, setEndT] = useState("");
  const [recurrence, setRecurrence] = useState<"once" | "weekly">("weekly");
  const [chanOpen, setChanOpen] = useState(false);
  const [initFor, setInitFor] = useState<string | null>(null);

  // Reset the form each time the modal (re)opens for a new date/edit target.
  const key = (edit ? `e:${edit.schedule_id}` : `a:${date}`) + (open ? ":o" : "");
  if (open && initFor !== key) {
    setInitFor(key);
    if (edit) {
      setPtype(edit.platform_type ?? "youtube");
      setPlatformId(edit.platform_id ?? "");
      setAnalystId(edit.analyst_id ?? "");
      setTitle(edit.title ?? "");
      setStartT(edit.start_time);
      setEndT(edit.end_time);
      setRecurrence(edit.recurrence);
    } else {
      setPtype("youtube"); setPlatformId(""); setAnalystId(""); setTitle(""); setStartT(""); setEndT(""); setRecurrence("weekly");
    }
  }
  if (!open && initFor !== null) setInitFor(null);

  const channels = (platforms.data ?? []).filter((p) => p.platform_type === ptype);
  const selected = platforms.data?.find((p) => p.id === platformId) ?? null;

  const save = useMutation({
    mutationFn: () => {
      const body = { platform_id: platformId, analyst_id: analystId || null, title: title || null, date, start_time: startT, end_time: endT, recurrence };
      return edit ? api.patch(`/schedules/${edit.schedule_id}`, body) : api.post("/schedules", body);
    },
    onSuccess: () => { toast.success(edit ? "Schedule updated" : "Show scheduled"); onSaved(); },
    onError: (e) => toast.error(e instanceof ApiError ? e.message : "Could not save schedule"),
  });

  const dateLabel = date ? new Date(`${date}T00:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" }) : "";

  return (
    <Modal open={open} onClose={onClose} title={edit ? "Edit schedule" : "Schedule a show"}
      description={dateLabel ? `On ${dateLabel}${recurrence === "weekly" ? " and every week after" : ""}` : undefined} maxWidth="max-w-lg">
      <div className="space-y-4">
        <div>
          <label className="label">Platform</label>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {TYPES.map((t) => {
              const Icon = t.icon;
              const active = ptype === t.value;
              return (
                <button key={t.value} type="button" onClick={() => { setPtype(t.value); if (!platforms.data?.some((p) => p.id === platformId && p.platform_type === t.value)) setPlatformId(""); }}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium transition ${active ? "border-brand bg-brand-50 text-brand-700 ring-2 ring-brand/20" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>
                  <Icon size={18} /> {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <label className="label">Channel</label>
          <div className="relative">
            <button type="button" onClick={() => setChanOpen((o) => !o)} className="input flex items-center justify-between gap-2 text-left">
              {selected ? (
                <span className="flex items-center gap-2 truncate">
                  {selected.channel_logo_path ? <img src={selected.channel_logo_path} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" />
                    : <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${PMETA[selected.platform_type].color}`}>{(() => { const I = PMETA[selected.platform_type].icon; return <I size={12} />; })()}</span>}
                  <span className="truncate text-slate-700">{selected.channel_name}</span>
                </span>
              ) : <span className="truncate text-slate-400">{channels.length ? `Select a ${PMETA[ptype].label} channel…` : `No ${PMETA[ptype].label} channels yet`}</span>}
              <ChevronDown size={16} className="shrink-0 text-slate-400" />
            </button>
            {chanOpen && (
              <>
                <button className="fixed inset-0 z-10 cursor-default" onClick={() => setChanOpen(false)} aria-hidden tabIndex={-1} />
                <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                  {channels.length === 0 ? <div className="px-3 py-2 text-sm text-slate-400">Add one under Manage Platform first.</div>
                    : channels.map((p) => {
                      const I = PMETA[p.platform_type].icon;
                      return (
                        <button key={p.id} type="button" onClick={() => { setPlatformId(p.id); setChanOpen(false); }} className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                          {p.channel_logo_path ? <img src={p.channel_logo_path} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" />
                            : <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${PMETA[p.platform_type].color}`}><I size={12} /></span>}
                          <span className="truncate text-slate-700">{p.channel_name}</span>
                          {platformId === p.id && <Check size={14} className="ml-auto text-brand" />}
                        </button>
                      );
                    })}
                </div>
              </>
            )}
          </div>
        </div>

        <div>
          <label className="label">Analyst <span className="text-slate-400">(who appears on this show)</span></label>
          <div className="relative">
            <select className="input pl-10" value={analystId} onChange={(e) => setAnalystId(e.target.value)}>
              <option value="">No analyst</option>
              {(analysts.data ?? []).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
            {(() => {
              const a = analysts.data?.find((x) => x.id === analystId);
              return (
                <span className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2">
                  {a?.avatar_path ? (
                    <img src={a.avatar_path} alt="" className="h-6 w-6 rounded-full object-cover ring-1 ring-slate-200" />
                  ) : (
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-slate-100 text-[10px] font-semibold text-slate-500">{a ? a.name[0]?.toUpperCase() : "?"}</span>
                  )}
                </span>
              );
            })()}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label">Start time</label>
            <input type="time" className="input" value={startT} onChange={(e) => setStartT(e.target.value)} />
          </div>
          <div>
            <label className="label">End time</label>
            <input type="time" className="input" value={endT} onChange={(e) => setEndT(e.target.value)} />
          </div>
        </div>

        <div>
          <label className="label">Repeat</label>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setRecurrence("once")} className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition ${recurrence === "once" ? "border-brand bg-brand-50 text-brand-700 ring-2 ring-brand/20" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>One-time (this week)</button>
            <button type="button" onClick={() => setRecurrence("weekly")} className={`rounded-xl border px-3 py-2.5 text-sm font-medium transition ${recurrence === "weekly" ? "border-brand bg-brand-50 text-brand-700 ring-2 ring-brand/20" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>Every week</button>
          </div>
        </div>

        <div className="flex items-center justify-between pt-1">
          {edit ? (
            <button className="inline-flex items-center gap-1.5 text-sm text-slate-400 hover:text-danger" onClick={onClose}><X size={15} /> Close</button>
          ) : <span />}
          <div className="flex gap-2">
            <button className="btn-ghost" onClick={onClose}>Cancel</button>
            <button className="btn-primary" disabled={!platformId || !startT || !endT || save.isPending} onClick={() => save.mutate()}>
              {save.isPending && <Loader2 size={16} className="animate-spin" />}{edit ? "Save" : "Schedule"}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
