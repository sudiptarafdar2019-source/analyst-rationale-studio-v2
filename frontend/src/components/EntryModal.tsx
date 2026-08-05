import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock, Check, ChevronDown, CloudUpload, FileMusic, Link2, Loader2, Users, X, Youtube,
} from "lucide-react";
import { api, ApiError } from "../lib/api";
import { toast } from "../store/toast";
import Modal from "./Modal";
import {
  AUDIO_ACCEPT, AUDIO_EXTS, PMETA, TYPES, fmtBytes, fmtTimecode, uploadWithProgress,
} from "../lib/media";
import type { Analyst, Job, Platform, PlatformType } from "../lib/media";

export interface ScheduleContext {
  schedule_id: string;
  occurrence_date: string;         // yyyy-mm-dd
  platform_id?: string | null;
  platform_type?: PlatformType | null;
  analyst_ids?: string[];          // prefill target analysts from the schedule
}
interface OccurrenceLite {
  schedule_id: string; date: string; title: string | null;
  start_time: string; end_time: string; platform_id: string | null; platform_name: string | null; status: string;
}

interface FormState {
  id?: string;
  platform_type: PlatformType;
  platform_id: string;
  analyst_ids: string[];
  title: string;
  youtube_url: string;
  video_date: string;
  video_time: string;
  extract_all_stocks: boolean;
  audioFile: File | null;
  trim: boolean;
  audioStart: string;
  audioEnd: string;
  scheduleId: string;              // linked schedule occurrence
}
const EMPTY: FormState = {
  platform_type: "youtube", platform_id: "", analyst_ids: [], title: "",
  youtube_url: "", video_date: "", video_time: "", extract_all_stocks: false, audioFile: null,
  trim: false, audioStart: "", audioEnd: "", scheduleId: "",
};

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
  editJob?: Job | null;
  schedule?: ScheduleContext | null;
}

export default function EntryModal({ open, onClose, onSaved, editJob = null, schedule = null }: Props) {
  const qc = useQueryClient();
  const audioRef = useRef<HTMLInputElement>(null);
  const platforms = useQuery({ queryKey: ["platforms"], queryFn: () => api.get<Platform[]>("/platforms") });
  const analysts = useQuery({ queryKey: ["analysts"], queryFn: () => api.get<Analyst[]>("/analysts") });

  const [form, setForm] = useState<FormState>(EMPTY);
  const [channelOpen, setChannelOpen] = useState(false);
  const [analystOpen, setAnalystOpen] = useState(false);
  const [fetching, setFetching] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [schedTouched, setSchedTouched] = useState(false);  // user picked the schedule manually
  const isEdit = Boolean(form.id);

  // (Re)initialise the form whenever the modal opens.
  useEffect(() => {
    if (!open) return;
    if (editJob) {
      setForm({
        id: editJob.id,
        platform_type: editJob.platform_type ?? "youtube",
        platform_id: editJob.platform_id ?? "",
        analyst_ids: editJob.analysts.map((a) => a.id),
        title: editJob.title ?? "",
        youtube_url: editJob.youtube_url ?? "",
        video_date: editJob.video_date ?? "",
        video_time: editJob.video_time ?? "",
        extract_all_stocks: editJob.extract_all_stocks,
        audioFile: null, trim: false, audioStart: "", audioEnd: "", scheduleId: "",
      });
    } else {
      setForm({
        ...EMPTY,
        platform_type: schedule?.platform_type ?? "youtube",
        platform_id: schedule?.platform_id ?? "",
        analyst_ids: schedule?.analyst_ids ?? [],
        video_date: schedule?.occurrence_date ?? "",
        scheduleId: schedule?.schedule_id ?? "",
      });
    }
    setProgress(null);
    setSchedTouched(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editJob, schedule]);

  // Schedules on the video's date — shown ONLY in the Media Presence add flow
  // (from the Media Schedule page the slot is already known, so no picker).
  const showScheduleLink = !isEdit && !schedule;
  const daySchedules = useQuery({
    queryKey: ["schedules-day", form.video_date],
    queryFn: () => api.get<OccurrenceLite[]>(`/schedules/day?date=${form.video_date}`),
    enabled: open && showScheduleLink && !!form.video_date,
  });
  const linkOptions = (daySchedules.data ?? []).filter(
    (o) => o.status !== "cancelled" && (o.status !== "entry_added" || o.schedule_id === form.scheduleId),
  );

  // Auto-link to the day's scheduled show once schedules load — prefer the one on
  // the same channel; fall back to the only option. The user can still change it.
  useEffect(() => {
    if (!showScheduleLink || schedTouched || form.scheduleId || linkOptions.length === 0) return;
    const match = (form.platform_id && linkOptions.find((o) => o.platform_id === form.platform_id))
      || (linkOptions.length === 1 ? linkOptions[0] : null);
    if (match) setForm((s) => ({ ...s, scheduleId: match.schedule_id }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [daySchedules.data, form.platform_id, form.video_date]);

  const channels = (platforms.data ?? []).filter((p) => p.platform_type === form.platform_type);
  const selectedChannel = platforms.data?.find((p) => p.id === form.platform_id) ?? null;

  const setType = (t: PlatformType) =>
    setForm((s) => ({
      ...s,
      platform_type: t,
      platform_id: platforms.data?.some((p) => p.id === s.platform_id && p.platform_type === t) ? s.platform_id : "",
    }));

  const pickAudio = (f: File | undefined) => {
    if (!f) return;
    const ext = f.name.split(".").pop()?.toLowerCase() ?? "";
    if (!AUDIO_EXTS.includes(ext)) { toast.error("Audio must be mp3, m4a, wav or aac"); return; }
    setForm((s) => ({ ...s, audioFile: f }));
  };

  const fetchDetails = async () => {
    if (!form.youtube_url.trim()) { toast.error("Paste the video URL first"); return; }
    setFetching(true);
    try {
      const r = await api.get<{ channel: string; title: string; upload_date: string | null; upload_time: string | null }>(
        `/youtube/metadata?url=${encodeURIComponent(form.youtube_url.trim())}`,
      );
      const match = (platforms.data ?? []).find(
        (p) => p.platform_type === "youtube" && p.channel_name.trim().toLowerCase() === r.channel.trim().toLowerCase(),
      );
      setForm((s) => ({
        ...s,
        title: r.title || s.title,
        video_date: r.upload_date || s.video_date,
        video_time: r.upload_time || s.video_time,
        platform_id: match ? match.id : s.platform_id,
      }));
      toast.success(match ? `Matched channel: ${r.channel}` : `Fetched: ${r.channel} (no saved channel matched)`);
    } catch (e) {
      toast.error(e instanceof ApiError ? e.message : "Could not fetch video details");
    } finally {
      setFetching(false);
    }
  };

  const toggleAnalyst = (id: string) =>
    setForm((s) => ({
      ...s,
      analyst_ids: s.analyst_ids.includes(id) ? s.analyst_ids.filter((x) => x !== id) : [...s.analyst_ids, id],
    }));

  const save = useMutation({
    mutationFn: async () => {
      if (form.id) {
        return api.patch(`/jobs/${form.id}`, {
          platform_id: form.platform_id || null,
          analyst_ids: form.extract_all_stocks ? [] : form.analyst_ids,
          title: form.title || null,
          youtube_url: form.youtube_url || null,
          video_date: form.video_date || null,
          video_time: form.video_time || null,
          extract_all_stocks: form.extract_all_stocks,
        });
      }
      const fd = new FormData();
      fd.append("platform_id", form.platform_id);
      fd.append("extract_all_stocks", String(form.extract_all_stocks));
      if (!form.extract_all_stocks) form.analyst_ids.forEach((id) => fd.append("analyst_ids", id));
      if (form.youtube_url) fd.append("youtube_url", form.youtube_url);
      if (form.title) fd.append("title", form.title);
      if (form.video_date) fd.append("video_date", form.video_date);
      if (form.video_time) fd.append("video_time", form.video_time);
      if (form.scheduleId) {
        fd.append("schedule_id", form.scheduleId);
        if (form.video_date) fd.append("occurrence_date", form.video_date);
      }
      if (form.audioFile) fd.append("audio", form.audioFile);
      if (form.audioFile && form.trim && form.audioStart.trim() && form.audioEnd.trim()) {
        fd.append("audio_start", form.audioStart.trim());
        fd.append("audio_end", form.audioEnd.trim());
      }
      setProgress(0);
      return uploadWithProgress("/jobs", fd, setProgress);
    },
    onSuccess: () => {
      toast.success(isEdit ? "Entry updated" : "Media presence added");
      setProgress(null);
      qc.invalidateQueries({ queryKey: ["jobs"] });
      qc.invalidateQueries({ queryKey: ["schedules-week"] });
      onSaved?.();
      onClose();
    },
    onError: (e) => { setProgress(null); toast.error(e instanceof ApiError ? e.message : "Could not save entry"); },
  });

  return (
    <Modal open={open} onClose={onClose} title={isEdit ? "Edit entry" : "Add media presence"}
      description="Pick the platform and channel, add the video/audio, and choose target analysts." maxWidth="max-w-2xl">
      <div className="space-y-5">
        {/* Platform */}
        <div>
          <label className="label">Platform</label>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
            {TYPES.map((t) => {
              const Icon = t.icon;
              const active = form.platform_type === t.value;
              return (
                <button key={t.value} type="button" onClick={() => setType(t.value)}
                  className={`flex flex-col items-center gap-1.5 rounded-xl border px-2 py-3 text-xs font-medium transition ${
                    active ? "border-brand bg-brand-50 text-brand-700 ring-2 ring-brand/20" : "border-slate-200 text-slate-600 hover:border-slate-300"}`}>
                  <Icon size={20} /> {t.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Video URL */}
        <div>
          <label className="label">Video URL {form.platform_type === "youtube" && <span className="text-slate-400">(fetch to auto-detect channel + details)</span>}</label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Link2 size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
              <input className="input pl-9" value={form.youtube_url} placeholder="https://youtu.be/…"
                onChange={(e) => setForm((s) => ({ ...s, youtube_url: e.target.value }))} />
            </div>
            {form.platform_type === "youtube" && (
              <button type="button" className="btn-ghost whitespace-nowrap" disabled={fetching || !form.youtube_url.trim()} onClick={fetchDetails}>
                {fetching ? <Loader2 size={16} className="animate-spin" /> : <Youtube size={16} />} Fetch details
              </button>
            )}
          </div>
        </div>

        {/* Channel · Date · Time */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="sm:col-span-6">
            <label className="label">Channel</label>
            <div className="relative">
              <button type="button" onClick={() => setChannelOpen((o) => !o)} className="input flex items-center justify-between gap-2 text-left">
                {selectedChannel ? (
                  <span className="flex items-center gap-2 truncate">
                    {selectedChannel.channel_logo_path ? (
                      <img src={selectedChannel.channel_logo_path} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" />
                    ) : (
                      <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${PMETA[selectedChannel.platform_type].color}`}>
                        {(() => { const I = PMETA[selectedChannel.platform_type].icon; return <I size={12} />; })()}
                      </span>
                    )}
                    <span className="truncate text-slate-700">{selectedChannel.channel_name}</span>
                  </span>
                ) : (
                  <span className="truncate text-slate-400">
                    {channels.length ? `Select a ${PMETA[form.platform_type].label} channel…` : `No ${PMETA[form.platform_type].label} channels yet`}
                  </span>
                )}
                <ChevronDown size={16} className="shrink-0 text-slate-400" />
              </button>
              {channelOpen && (
                <>
                  <button className="fixed inset-0 z-10 cursor-default" onClick={() => setChannelOpen(false)} aria-hidden tabIndex={-1} />
                  <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                    {channels.length === 0 ? (
                      <div className="px-3 py-2 text-sm text-slate-400">Add one under Manage Platform first.</div>
                    ) : (
                      channels.map((p) => {
                        const I = PMETA[p.platform_type].icon;
                        return (
                          <button key={p.id} type="button"
                            onClick={() => { setForm((s) => ({ ...s, platform_id: p.id })); setChannelOpen(false); }}
                            className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                            {p.channel_logo_path ? (
                              <img src={p.channel_logo_path} alt="" className="h-6 w-6 shrink-0 rounded-md object-cover" />
                            ) : (
                              <span className={`grid h-6 w-6 shrink-0 place-items-center rounded-md ${PMETA[p.platform_type].color}`}><I size={12} /></span>
                            )}
                            <span className="truncate text-slate-700">{p.channel_name}</span>
                            {form.platform_id === p.id && <Check size={14} className="ml-auto text-brand" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
          <div className="sm:col-span-3">
            <label className="label">Date</label>
            <input type="date" className="input" value={form.video_date} onChange={(e) => setForm((s) => ({ ...s, video_date: e.target.value }))} />
          </div>
          <div className="sm:col-span-3">
            <label className="label">Time</label>
            <input type="time" step={1} className="input" value={form.video_time} onChange={(e) => setForm((s) => ({ ...s, video_time: e.target.value }))} />
          </div>
        </div>

        {/* Link to a scheduled show (Media Presence add flow) */}
        {showScheduleLink && (
          <div className="rounded-xl border border-brand/20 bg-brand-50/40 p-3">
            <label className="label flex items-center gap-1.5"><CalendarClock size={14} /> Link to a scheduled show <span className="text-slate-400">(optional)</span></label>
            {!form.video_date ? (
              <p className="text-xs text-slate-400">Set the <span className="font-medium text-slate-500">Date</span> above (or use Fetch details) to pick a scheduled show for that day.</p>
            ) : daySchedules.isLoading ? (
              <div className="flex h-10 items-center px-1 text-xs text-slate-400"><Loader2 size={14} className="mr-2 animate-spin" /> Loading schedules…</div>
            ) : linkOptions.length === 0 ? (
              <p className="text-xs text-slate-400">No open schedules on {form.video_date}. Add one under <span className="font-medium text-slate-500">Media Schedule</span>.</p>
            ) : (
              <select className="input" value={form.scheduleId} onChange={(e) => { setSchedTouched(true); setForm((s) => ({ ...s, scheduleId: e.target.value })); }}>
                <option value="">Not linked to a schedule</option>
                {linkOptions.map((o) => (
                  <option key={o.schedule_id} value={o.schedule_id}>
                    {o.start_time}–{o.end_time} · {o.platform_name ?? "—"}{o.title ? ` · ${o.title}` : ""}
                  </option>
                ))}
              </select>
            )}
          </div>
        )}

        {/* Title */}
        <div>
          <label className="label">Title</label>
          <input className="input" value={form.title} onChange={(e) => setForm((s) => ({ ...s, title: e.target.value }))} placeholder="Show / segment title" />
        </div>

        {/* Audio */}
        {!isEdit && (
          <div>
            <label className="label">Audio</label>
            {form.audioFile ? (
              <div className="flex items-center gap-3 rounded-xl border border-brand/30 bg-gradient-to-br from-brand-50 to-white px-4 py-3 shadow-sm">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-brand text-white shadow-sm"><FileMusic size={22} /></span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-slate-800">{form.audioFile.name}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                    <span className="rounded bg-white px-1.5 py-0.5 font-semibold uppercase tracking-wide text-slate-500 ring-1 ring-slate-200">{form.audioFile.name.split(".").pop() ?? "audio"}</span>
                    {fmtBytes(form.audioFile.size)}
                  </p>
                  {progress !== null && (
                    <div className="mt-2 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-white ring-1 ring-slate-200">
                        <div className="h-full rounded-full bg-brand transition-all" style={{ width: `${progress}%` }} />
                      </div>
                      <span className="w-9 text-right text-[10px] font-semibold text-brand">{progress}%</span>
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" onClick={() => audioRef.current?.click()} className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-brand transition hover:bg-white">Replace</button>
                  <button type="button" onClick={() => setForm((s) => ({ ...s, audioFile: null }))} className="grid h-7 w-7 place-items-center rounded-lg text-slate-400 transition hover:bg-white hover:text-danger" aria-label="Remove audio"><X size={15} /></button>
                </div>
              </div>
            ) : (
              <div onClick={() => audioRef.current?.click()} onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); pickAudio(e.dataTransfer.files?.[0]); }}
                className="flex cursor-pointer items-center gap-4 rounded-xl border-2 border-dashed border-slate-200 px-4 py-5 transition hover:border-brand/50 hover:bg-brand-50/40">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-slate-100 text-slate-500"><CloudUpload size={22} /></span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-slate-600">Drop audio here, or <span className="text-brand">browse</span></p>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {["MP3", "M4A", "WAV", "AAC"].map((x) => (
                      <span key={x} className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-slate-500">{x}</span>
                    ))}
                  </div>
                </div>
              </div>
            )}
            <input ref={audioRef} type="file" accept={AUDIO_ACCEPT} className="hidden" onChange={(e) => pickAudio(e.target.files?.[0] ?? undefined)} />
            {form.audioFile && (
              <div className="mt-3 rounded-xl border border-slate-200 p-3">
                <button type="button" onClick={() => setForm((s) => ({ ...s, trim: !s.trim }))} className="flex w-full items-center justify-between gap-2 text-sm">
                  <span className="text-left">
                    <span className="font-medium text-slate-700">Use the entire audio</span>
                    <span className="block text-xs text-slate-400">Turn off to transcribe only a portion</span>
                  </span>
                  <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${!form.trim ? "bg-brand" : "bg-slate-300"}`}>
                    <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${!form.trim ? "left-[18px]" : "left-0.5"}`} />
                  </span>
                </button>
                {form.trim && (
                  <div className="mt-3 grid grid-cols-2 gap-3">
                    <div>
                      <label className="label">Start time</label>
                      <input className="input" placeholder="HH:MM:SS" inputMode="numeric" maxLength={8} value={form.audioStart} onChange={(e) => setForm((s) => ({ ...s, audioStart: fmtTimecode(e.target.value) }))} />
                    </div>
                    <div>
                      <label className="label">End time</label>
                      <input className="input" placeholder="HH:MM:SS" inputMode="numeric" maxLength={8} value={form.audioEnd} onChange={(e) => setForm((s) => ({ ...s, audioEnd: fmtTimecode(e.target.value) }))} />
                    </div>
                    <p className="col-span-2 text-xs text-slate-400">The clip between these times is trimmed, saved, and used for transcription. Accepts HH:MM:SS, MM:SS or seconds.</p>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* Stocks + Target analysts */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label">Stocks</label>
            <button type="button" onClick={() => setForm((s) => ({ ...s, extract_all_stocks: !s.extract_all_stocks }))}
              className={`flex h-[46px] w-full items-center justify-between gap-2 rounded-xl border px-3 text-sm transition ${form.extract_all_stocks ? "border-brand bg-brand-50" : "border-slate-200 hover:border-slate-300"}`}>
              <span className="text-left text-slate-700">Extract stocks of all analysts</span>
              <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${form.extract_all_stocks ? "bg-brand" : "bg-slate-300"}`}>
                <span className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-all ${form.extract_all_stocks ? "left-[18px]" : "left-0.5"}`} />
              </span>
            </button>
          </div>
          <div>
            <label className="label">Target analysts {!form.extract_all_stocks && <span className="text-slate-400">(one or more)</span>}</label>
            {form.extract_all_stocks ? (
              <div className="flex h-[46px] items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-3 text-sm text-slate-500"><Users size={15} /> All analysts will be extracted</div>
            ) : analysts.data && analysts.data.length > 0 ? (
              <div className="space-y-2">
                <div className="relative">
                  <button type="button" onClick={() => setAnalystOpen((o) => !o)} className="input flex items-center justify-between gap-2 text-left">
                    <span className="text-slate-400">Add analyst…</span>
                    <ChevronDown size={16} className="shrink-0 text-slate-400" />
                  </button>
                  {analystOpen && (
                    <>
                      <button className="fixed inset-0 z-10 cursor-default" onClick={() => setAnalystOpen(false)} aria-hidden tabIndex={-1} />
                      <div className="absolute z-20 mt-1 max-h-56 w-full overflow-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                        {analysts.data.filter((a) => !form.analyst_ids.includes(a.id)).length === 0 ? (
                          <div className="px-3 py-2 text-sm text-slate-400">All analysts selected.</div>
                        ) : (
                          analysts.data
                            .filter((a) => !form.analyst_ids.includes(a.id))
                            .map((a) => (
                              <button key={a.id} type="button" onClick={() => { toggleAnalyst(a.id); setAnalystOpen(false); }}
                                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-slate-50">
                                {a.avatar_path ? (
                                  <img src={a.avatar_path} alt="" className="h-7 w-7 shrink-0 rounded-full object-cover ring-1 ring-slate-200" />
                                ) : (
                                  <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-slate-100 text-xs font-semibold text-slate-500">{a.name[0]?.toUpperCase() ?? "?"}</span>
                                )}
                                <span className="truncate text-slate-700">{a.name}</span>
                              </button>
                            ))
                        )}
                      </div>
                    </>
                  )}
                </div>
                {form.analyst_ids.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {form.analyst_ids.map((id) => {
                      const a = analysts.data!.find((x) => x.id === id);
                      if (!a) return null;
                      return (
                        <span key={id} className="inline-flex items-center gap-1.5 rounded-full border border-brand/30 bg-brand-50 py-1 pl-1 pr-2 text-sm">
                          {a.avatar_path ? (
                            <img src={a.avatar_path} alt="" className="h-6 w-6 rounded-full object-cover" />
                          ) : (
                            <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-[10px] font-semibold text-slate-500">{a.name[0]?.toUpperCase() ?? "?"}</span>
                          )}
                          <span className="font-medium text-slate-700">{a.name}</span>
                          <button type="button" onClick={() => toggleAnalyst(id)} className="text-slate-400 hover:text-danger" aria-label={`Remove ${a.name}`}><X size={14} /></button>
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            ) : (
              <p className="flex items-center gap-2 rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-sm text-slate-400"><Users size={14} /> No analysts yet — add under Analysts Profile.</p>
            )}
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <button className="btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn-primary" disabled={!form.platform_id || save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 size={18} className="animate-spin" />}{isEdit ? "Save changes" : "Add entry"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
