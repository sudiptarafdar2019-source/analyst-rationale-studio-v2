import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  AlertTriangle, Ban, CalendarClock, CheckCircle2, ChevronRight, ClipboardCheck, Clock, Layers,
  LineChart as LineChartIcon, Loader2, Radio, Save, ShieldCheck, Sparkles, XCircle,
} from "lucide-react";
import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Pie, PieChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { api } from "../lib/api";
import { useAuthStore } from "../store/auth";

type JobStatus =
  | "pending" | "running" | "paused_review" | "completed" | "failed" | "saved" | "signed";
interface JobRow {
  id: string; title: string | null; platform_name: string | null;
  status: JobStatus; video_date: string | null; created_at: string;
}

const BRAND = "#6C4CF1";
const STATUS_ORDER: JobStatus[] = [
  "pending", "running", "paused_review", "completed", "saved", "signed", "failed",
];
const STATUS_META: Record<JobStatus, { label: string; color: string }> = {
  pending: { label: "Pending", color: "#94a3b8" },
  running: { label: "Running", color: "#3b82f6" },
  paused_review: { label: "Needs Review", color: "#f59e0b" },
  completed: { label: "Completed", color: "#10b981" },
  saved: { label: "Pending Review", color: BRAND },
  signed: { label: "Signed", color: "#0ea5e9" },
  failed: { label: "Failed", color: "#ef4444" },
};

const QUICK = [
  { to: "/media-presence", label: "New media entry", icon: Radio },
  { to: "/ai-rationale", label: "Open AI Rationale", icon: Sparkles },
  { to: "/generate-chart", label: "Generate a chart", icon: LineChartIcon },
  { to: "/saved", label: "Saved rationales", icon: Save },
];

type PresetKey = "today" | "week" | "month" | "quarter" | "all" | "custom";
const PRESETS: { key: Exclude<PresetKey, "custom">; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "This Week" },
  { key: "month", label: "This Month" },
  { key: "quarter", label: "This Quarter" },
  { key: "all", label: "All Time" },
];

/* ----- local date helpers (avoid UTC off-by-one from toISOString) ----- */
const fmt = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const parseISO = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
};
/** A job's reference date = the media appearance date, falling back to created. */
const jobDate = (r: JobRow) => r.video_date || (r.created_at || "").slice(0, 10);

function presetRange(key: Exclude<PresetKey, "custom">): { from: string; to: string } {
  const now = new Date();
  const today = fmt(now);
  if (key === "all") return { from: "", to: "" };
  if (key === "today") return { from: today, to: today };
  if (key === "week") {
    const d = new Date(now);
    const dow = (d.getDay() + 6) % 7; // Monday = 0
    d.setDate(d.getDate() - dow);
    return { from: fmt(d), to: today };
  }
  if (key === "month") return { from: fmt(new Date(now.getFullYear(), now.getMonth(), 1)), to: today };
  // quarter
  const q = Math.floor(now.getMonth() / 3) * 3;
  return { from: fmt(new Date(now.getFullYear(), q, 1)), to: today };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Bucket entries across the range: daily for short spans, monthly for long. */
function buildSeries(rows: JobRow[], fromStr: string, toStr: string) {
  const all = rows.map(jobDate).filter(Boolean).sort();
  const start = fromStr || all[0] || fmt(new Date());
  const end = toStr || all[all.length - 1] || fmt(new Date());
  const startD = parseISO(start);
  const endD = parseISO(end);
  if (endD < startD) return [];
  const spanDays = Math.round((endD.getTime() - startD.getTime()) / 86400000) + 1;
  const monthly = spanDays > 62;
  const buckets = new Map<string, number>();
  if (monthly) {
    const d = new Date(startD.getFullYear(), startD.getMonth(), 1);
    while (d <= endD) {
      buckets.set(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, 0);
      d.setMonth(d.getMonth() + 1);
    }
  } else {
    const d = new Date(startD);
    while (d <= endD) { buckets.set(fmt(d), 0); d.setDate(d.getDate() + 1); }
  }
  rows.forEach((r) => {
    const jd = jobDate(r);
    if (!jd) return;
    const key = monthly ? jd.slice(0, 7) : jd;
    if (buckets.has(key)) buckets.set(key, (buckets.get(key) || 0) + 1);
  });
  return [...buckets.entries()].map(([k, v]) => {
    if (monthly) {
      const [y, m] = k.split("-").map(Number);
      return { label: `${MONTHS[m - 1]} ${String(y).slice(2)}`, count: v };
    }
    const d = parseISO(k);
    return { label: `${d.getDate()} ${MONTHS[d.getMonth()]}`, count: v };
  });
}

interface PendingTask {
  schedule_id: string; date: string; title: string | null; platform_name: string | null;
  start_time: string; end_time: string; reason: string; message: string; link: string; job_id: string | null;
}
interface ScheduleStats { schedules: number; success: number; cancelled: number; pending: number }

export default function Dashboard() {
  const user = useAuthStore((s) => s.user)!;
  const navigate = useNavigate();
  const jobs = useQuery({ queryKey: ["jobs"], queryFn: () => api.get<JobRow[]>("/jobs") });
  const rows = jobs.data ?? [];

  const [preset, setPreset] = useState<PresetKey>("month");
  const initial = presetRange("month");
  const [from, setFrom] = useState(initial.from);
  const [to, setTo] = useState(initial.to);

  const applyPreset = (key: Exclude<PresetKey, "custom">) => {
    const r = presetRange(key);
    setFrom(r.from); setTo(r.to); setPreset(key);
  };

  const schedQs = (() => {
    const q = new URLSearchParams();
    if (from) q.set("from", from);
    if (to) q.set("to", to);
    const s = q.toString();
    return s ? `?${s}` : "";
  })();
  const stats = useQuery({ queryKey: ["schedule-stats", from, to], queryFn: () => api.get<ScheduleStats>(`/schedules/stats${schedQs}`) });
  const pending = useQuery({ queryKey: ["pending-tasks"], queryFn: () => api.get<PendingTask[]>("/schedules/pending-tasks"), refetchInterval: 60000 });
  const st = stats.data ?? { schedules: 0, success: 0, cancelled: 0, pending: 0 };
  const tasks = pending.data ?? [];

  const { byStatus, statusData, series, total, recent } = useMemo(() => {
    const inRange = rows.filter((r) => {
      const d = jobDate(r);
      if (!d) return false;
      if (from && d < from) return false;
      if (to && d > to) return false;
      return true;
    });
    const bs = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0])) as Record<JobStatus, number>;
    inRange.forEach((r) => { if (r.status in bs) bs[r.status] += 1; });
    const sData = STATUS_ORDER.filter((s) => bs[s] > 0)
      .map((s) => ({ key: s, name: STATUS_META[s].label, value: bs[s], color: STATUS_META[s].color }));
    return {
      byStatus: bs,
      statusData: sData,
      series: buildSeries(inRange, from, to),
      total: inRange.length,
      recent: [...inRange].sort((a, b) => (b.created_at || "").localeCompare(a.created_at || "")).slice(0, 6),
    };
  }, [rows, from, to]);

  const rangeLabel = !from && !to ? "All time"
    : preset !== "custom" ? PRESETS.find((p) => p.key === preset)?.label ?? "Custom"
    : `${from || "…"} → ${to || "…"}`;

  const tiles = [
    { label: "Total entries", value: total, icon: Layers, cls: "bg-slate-100 text-slate-700" },
    { label: "Needs Review", value: byStatus.paused_review, icon: ClipboardCheck, cls: "bg-amber-50 text-amber-700" },
    { label: "Completed", value: byStatus.completed, icon: CheckCircle2, cls: "bg-emerald-50 text-emerald-700" },
    { label: "Pending Review", value: byStatus.saved, icon: Clock, cls: "bg-brand-50 text-brand-700" },
    { label: "Signed", value: byStatus.signed, icon: ShieldCheck, cls: "bg-sky-50 text-sky-700" },
    { label: "Failed", value: byStatus.failed, icon: XCircle, cls: "bg-red-50 text-red-700" },
  ];

  const dateInput = "rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-600 outline-none focus:border-brand focus:ring-2 focus:ring-brand/20";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Welcome, {user.first_name}</h1>
          <p className="mt-1 text-sm text-slate-500">Your compliance workspace — <span className="font-medium text-slate-600">{rangeLabel}</span>.</p>
        </div>
      </div>

      {/* Date range control */}
      <div className="card flex flex-wrap items-center gap-2 p-3">
        {PRESETS.map((p) => (
          <button
            key={p.key}
            onClick={() => applyPreset(p.key)}
            className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              preset === p.key ? "bg-brand text-white shadow-sm" : "text-slate-500 hover:bg-slate-100"
            }`}
          >
            {p.label}
          </button>
        ))}
        <div className="ml-auto flex items-center gap-2">
          <input type="date" value={from} max={to || undefined}
            onChange={(e) => { setFrom(e.target.value); setPreset("custom"); }}
            className={dateInput} aria-label="From date" />
          <span className="text-slate-400">→</span>
          <input type="date" value={to} min={from || undefined}
            onChange={(e) => { setTo(e.target.value); setPreset("custom"); }}
            className={dateInput} aria-label="To date" />
        </div>
      </div>

      {/* Pending tasks — surfaced at the top so alerts aren't missed */}
      {tasks.length > 0 && <PendingTasksCard tasks={tasks} onOpen={(link) => navigate(link)} />}

      {jobs.isLoading ? (
        <div className="grid h-40 place-items-center"><Loader2 className="animate-spin text-slate-300" /></div>
      ) : (
        <>
          {/* KPI tiles — all statuses */}
          <div className="grid gap-4 grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
            {tiles.map((s) => (
              <div key={s.label} className="card flex items-center gap-3 p-4">
                <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-xl ${s.cls}`}><s.icon size={20} /></span>
                <div className="min-w-0">
                  <div className="text-2xl font-bold tabular-nums">{s.value}</div>
                  <div className="truncate text-xs text-slate-500">{s.label}</div>
                </div>
              </div>
            ))}
          </div>

          {/* Charts */}
          <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
            <div className="card p-5">
              <h3 className="text-sm font-semibold">Entries over time</h3>
              {series.length === 0 || total === 0 ? (
                <EmptyChart label="No entries in this range" />
              ) : (
                <div className="mt-3 h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={series} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                      <defs>
                        <linearGradient id="act" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={BRAND} stopOpacity={0.35} />
                          <stop offset="100%" stopColor={BRAND} stopOpacity={0} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} minTickGap={16} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                      <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                      <Area type="monotone" dataKey="count" name="Entries" stroke={BRAND} strokeWidth={2} fill="url(#act)" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </div>

            <div className="card p-5">
              <h3 className="text-sm font-semibold">Status distribution</h3>
              {statusData.length === 0 ? (
                <EmptyChart label="No jobs in this range" />
              ) : (
                <div className="relative mt-3 h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={statusData} dataKey="value" nameKey="name" cx="50%" cy="50%"
                        innerRadius={58} outerRadius={84} paddingAngle={2} stroke="none">
                        {statusData.map((d) => <Cell key={d.key} fill={d.color} />)}
                      </Pie>
                      <Tooltip contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                      <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="pointer-events-none absolute inset-0 grid place-items-center" style={{ top: "-22px" }}>
                    <div className="text-center">
                      <div className="text-2xl font-bold tabular-nums">{total}</div>
                      <div className="text-[11px] text-slate-400">total</div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Status counts bar (all statuses, colored) */}
          <div className="card p-5">
            <h3 className="text-sm font-semibold">Jobs by status</h3>
            {statusData.length === 0 ? (
              <EmptyChart label="No jobs in this range" />
            ) : (
              <div className="mt-3 h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={statusData} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#eef2f7" vertical={false} />
                    <XAxis dataKey="name" tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "#64748b" }} axisLine={false} tickLine={false} />
                    <Tooltip cursor={{ fill: "#f1f5f9" }} contentStyle={{ borderRadius: 12, border: "1px solid #e2e8f0", fontSize: 12 }} />
                    <Bar dataKey="value" name="Jobs" radius={[6, 6, 0, 0]} maxBarSize={56}>
                      {statusData.map((d) => <Cell key={d.key} fill={d.color} />)}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>

          {/* Media schedule stats */}
          <div className="card p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Media schedule</h3>
              <Link to="/media-schedule" className="inline-flex items-center gap-1 text-xs font-medium text-brand hover:underline">Open calendar <ChevronRight size={13} /></Link>
            </div>
            <div className="mt-3 grid grid-cols-3 gap-3">
              <SchedTile label="Scheduled" value={st.schedules} icon={CalendarClock} cls="bg-slate-100 text-slate-700" />
              <SchedTile label="Successful" value={st.success} icon={CheckCircle2} cls="bg-emerald-50 text-emerald-700" />
              <SchedTile label="Cancelled" value={st.cancelled} icon={Ban} cls="bg-red-50 text-red-700" />
            </div>
            <p className="mt-3 text-xs text-slate-400">A show is “successful” once an entry is added and it isn’t cancelled.</p>
          </div>

          {/* Recent + quick actions */}
          <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
            <div className="card overflow-hidden">
              <div className="border-b border-slate-100 px-5 py-3"><h3 className="text-sm font-semibold">Recent rationales</h3></div>
              {recent.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-400">No media appearances in this range.</div>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {recent.map((r) => (
                    <li key={r.id}>
                      <Link to={`/ai-rationale/${r.id}`} className="flex items-center gap-3 px-5 py-3 transition hover:bg-slate-50">
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{r.title || "Untitled appearance"}</span>
                          <span className="block truncate text-xs text-slate-400">{r.platform_name ?? "—"}</span>
                        </span>
                        <StatusPill status={r.status} />
                        <ChevronRight size={16} className="shrink-0 text-slate-300" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card p-3">
              <h3 className="px-2 py-1 text-sm font-semibold">Quick actions</h3>
              <div className="mt-1 space-y-1">
                {QUICK.map((q) => (
                  <Link key={q.to} to={q.to} className="flex items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm transition hover:bg-slate-50">
                    <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-50 text-brand-700"><q.icon size={18} /></span>
                    <span className="flex-1 font-medium text-slate-700">{q.label}</span>
                    <ChevronRight size={16} className="text-slate-300" />
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: JobStatus }) {
  const m = STATUS_META[status];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={{ color: m.color, backgroundColor: `${m.color}1a` }}>
      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: m.color }} />
      {m.label}
    </span>
  );
}

function PendingTasksCard({ tasks, onOpen }: { tasks: PendingTask[]; onOpen: (link: string) => void }) {
  return (
    <div className="card overflow-hidden border-amber-200">
      <div className="flex items-center justify-between border-b border-amber-100 bg-amber-50/50 px-5 py-3">
        <h3 className="inline-flex items-center gap-2 text-sm font-semibold text-amber-800"><AlertTriangle size={16} className="text-amber-500" /> Pending tasks</h3>
        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-700">{tasks.length}</span>
      </div>
      <ul className="max-h-80 divide-y divide-slate-100 overflow-auto">
        {tasks.map((t) => (
          <li key={t.schedule_id + t.date}>
            <button onClick={() => onOpen(t.link)} className="flex w-full items-start gap-3 px-5 py-4 text-left transition hover:bg-amber-50/50">
              <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-600">
                {t.reason === "stuck" ? <AlertTriangle size={16} /> : <Clock size={16} />}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold text-slate-800">{t.platform_name ?? "Show"} · {t.start_time}–{t.end_time}</div>
                <div className="mt-1 text-[13px] leading-relaxed text-slate-600">{t.message}</div>
                <div className="mt-1 text-[11px] text-slate-400">{t.date}</div>
              </div>
              <ChevronRight size={16} className="mt-1 shrink-0 text-slate-300" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SchedTile({ label, value, icon: Icon, cls }:
  { label: string; value: number; icon: typeof CalendarClock; cls: string }) {
  return (
    <div className="rounded-xl border border-slate-100 p-3">
      <span className={`grid h-8 w-8 place-items-center rounded-lg ${cls}`}><Icon size={16} /></span>
      <div className="mt-2 text-xl font-bold tabular-nums">{value}</div>
      <div className="text-[11px] text-slate-500">{label}</div>
    </div>
  );
}

function EmptyChart({ label }: { label: string }) {
  return <div className="mt-3 grid h-56 place-items-center text-sm text-slate-400">{label}</div>;
}
