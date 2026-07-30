'use client';
import { useState } from 'react';
import { trpc } from '@/lib/trpc-client';
import { Calendar, List, Plus, Trash2, ChevronLeft, ChevronRight, X, Monitor, Layers, AlertTriangle } from 'lucide-react';
import { useSession } from 'next-auth/react';
import { ConfirmButton } from '@/components/ui/ConfirmButton';

// ─── constants ────────────────────────────────────────────────────────────────

const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899'];

function hashColor(id: string): string {
  const h = id.split('').reduce((acc, c) => (acc * 31 + c.charCodeAt(0)) | 0, 0);
  return COLORS[Math.abs(h) % COLORS.length];
}

function addDays(d: Date, n: number): Date {
  const r = new Date(d);
  r.setDate(r.getDate() + n);
  return r;
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

function toDateOnly(d: Date | string): Date {
  const r = new Date(d);
  r.setHours(0, 0, 0, 0);
  return r;
}

// ─── schedule visibility logic ────────────────────────────────────────────────

type Schedule = {
  id: string;
  name: string | null;
  playlistId: string;
  playlist: { id: string; name: string };
  startDate: Date | string;
  endDate: Date | string | null;
  startTime: string | null;
  endTime: string | null;
  recurrence: string;
  daysOfWeek: number[];
  screenIds: string[];
  groupIds: string[];
  priority: number;
  isActive: boolean;
};

function scheduleOnDay(s: Schedule, day: Date): boolean {
  const d    = toDateOnly(day);
  const start = toDateOnly(s.startDate);
  const end   = s.endDate ? toDateOnly(s.endDate) : null;

  if (d < start) return false;
  if (end && d > end) return false;

  switch (s.recurrence) {
    case 'ONCE':    return sameDay(d, start);
    case 'DAILY':   return true;
    case 'WEEKLY':  return s.daysOfWeek.includes(d.getDay());
    case 'MONTHLY': return d.getDate() === start.getDate();
    default:        return false;
  }
}

// ─── stat helpers ─────────────────────────────────────────────────────────────

type ScreenRow = { id: string; name: string; group: { id: string; name: string } | null };
type GroupRow  = { id: string; name: string };

// ─── conflict detection ───────────────────────────────────────────────────────
// Two schedules conflict on a day when priority ties leave it ambiguous which
// one should actually play: same priority, overlapping time window, overlapping
// target screens.

function resolveScreenSet(s: Schedule, screens: ScreenRow[]): Set<string> | 'ALL' {
  if (s.screenIds.length === 0 && s.groupIds.length === 0) return 'ALL';
  const set = new Set(s.screenIds);
  for (const screen of screens) {
    if (screen.group && s.groupIds.includes(screen.group.id)) set.add(screen.id);
  }
  return set;
}

function targetsOverlap(a: Schedule, b: Schedule, screens: ScreenRow[]): boolean {
  const setA = resolveScreenSet(a, screens);
  const setB = resolveScreenSet(b, screens);
  if (setA === 'ALL' || setB === 'ALL') return true;
  for (const id of setA) if (setB.has(id)) return true;
  return false;
}

function timesOverlap(a: Schedule, b: Schedule): boolean {
  const aStart = a.startTime ?? '00:00', aEnd = a.endTime ?? '24:00';
  const bStart = b.startTime ?? '00:00', bEnd = b.endTime ?? '24:00';
  return aStart < bEnd && bStart < aEnd;
}

function schedulesConflict(a: Schedule, b: Schedule, day: Date, screens: ScreenRow[]): boolean {
  if (a.id === b.id || !a.isActive || !b.isActive || a.priority !== b.priority) return false;
  if (!scheduleOnDay(a, day) || !scheduleOnDay(b, day)) return false;
  return timesOverlap(a, b) && targetsOverlap(a, b, screens);
}

// ─── day event card (side panel list item) ───────────────────────────────────

function DayEventCard({ schedule, onClick, hasConflict }: { schedule: Schedule; onClick: () => void; hasConflict?: boolean }) {
  const color = hashColor(schedule.playlist.id);
  const label = schedule.name || schedule.playlist.name;
  const time  = schedule.startTime
    ? `${schedule.startTime}${schedule.endTime ? ` – ${schedule.endTime}` : ''}`
    : 'All day';

  return (
    <button
      onClick={onClick}
      style={{ borderLeftColor: color, opacity: schedule.isActive ? 1 : 0.4 }}
      className="w-full text-left rounded-lg bg-gray-800 border border-gray-700 border-l-4 px-3 py-2 hover:bg-gray-700 transition-colors"
    >
      <div className="flex items-center gap-1.5 min-w-0">
        <p className={`text-sm font-medium text-white leading-tight truncate ${!schedule.isActive ? 'line-through' : ''}`}>
          {label}
        </p>
        {hasConflict && (
          <>
            <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
            <span className="sr-only">Conflicts with another schedule</span>
          </>
        )}
      </div>
      <p className="text-xs text-gray-400 mt-0.5">{time}</p>
    </button>
  );
}

// ─── detail panel ─────────────────────────────────────────────────────────────

function DetailPanel({
  schedule,
  screens,
  groups,
  isAdmin,
  onDelete,
  deletePending,
  deleteError,
  onClose,
  conflicts,
}: {
  schedule: Schedule;
  screens: ScreenRow[];
  groups: GroupRow[];
  isAdmin: boolean;
  onDelete: (id: string) => void;
  deletePending: boolean;
  deleteError?: string | null;
  onClose: () => void;
  conflicts?: Schedule[];
}) {
  const screenMap = Object.fromEntries(screens.map((s) => [s.id, s.name]));
  const groupMap  = Object.fromEntries(groups.map((g) => [g.id, g.name]));
  const color     = hashColor(schedule.playlist.id);
  const label     = schedule.name || schedule.playlist.name;

  return (
    <div className="rounded-xl border border-gray-700 bg-gray-900 shadow-2xl p-5 space-y-4 w-full">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: color }} />
          <p className="text-sm font-semibold text-white truncate">{label}</p>
        </div>
        <button onClick={onClose} className="text-gray-500 hover:text-white shrink-0">
          <X className="w-4 h-4" />
        </button>
      </div>

      {conflicts && conflicts.length > 0 && (
        <div className="rounded-lg border border-amber-900/50 bg-amber-950/30 p-2.5 flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <p className="text-xs text-amber-300">
            Same priority, overlapping time and screens as{' '}
            {conflicts.map((c) => c.name || c.playlist.name).join(', ')} on this day.
          </p>
        </div>
      )}

      <div className="space-y-1.5 text-xs">
        <Row label="Playlist"    value={schedule.playlist.name} />
        <Row label="Recurrence"  value={schedule.recurrence.charAt(0) + schedule.recurrence.slice(1).toLowerCase()} />
        {schedule.recurrence === 'WEEKLY' && schedule.daysOfWeek.length > 0 && (
          <Row label="Days" value={schedule.daysOfWeek.map((d) => DOW_LABELS[d]).join(', ')} />
        )}
        <Row label="Start"  value={toDateOnly(schedule.startDate).toLocaleDateString()} />
        {schedule.endDate && <Row label="End" value={toDateOnly(schedule.endDate).toLocaleDateString()} />}
        {schedule.startTime && (
          <Row label="Time" value={`${schedule.startTime}${schedule.endTime ? ` – ${schedule.endTime}` : ''}`} />
        )}
        <Row label="Priority" value={String(schedule.priority)} />
        <Row label="Status" value={schedule.isActive ? 'Active' : 'Inactive'} />
        {schedule.screenIds.length > 0 && (
          <div>
            <span className="text-gray-500 block mb-0.5">Screens</span>
            {schedule.screenIds.map((id) => (
              <span key={id} className="inline-flex items-center gap-1 bg-gray-800 rounded px-1.5 py-0.5 text-gray-300 mr-1 mb-1">
                <Monitor className="w-2.5 h-2.5" />{screenMap[id] ?? id}
              </span>
            ))}
          </div>
        )}
        {schedule.groupIds.length > 0 && (
          <div>
            <span className="text-gray-500 block mb-0.5">Groups</span>
            {schedule.groupIds.map((id) => (
              <span key={id} className="inline-flex items-center gap-1 bg-gray-800 rounded px-1.5 py-0.5 text-gray-300 mr-1 mb-1">
                <Layers className="w-2.5 h-2.5" />{groupMap[id] ?? id}
              </span>
            ))}
          </div>
        )}
        {schedule.screenIds.length === 0 && schedule.groupIds.length === 0 && (
          <Row label="Target" value="All screens" />
        )}
      </div>

      {isAdmin && (
        <ConfirmButton
          onConfirm={() => onDelete(schedule.id)}
          pending={deletePending}
          error={deleteError}
          title="Delete schedule?"
          message={<>Permanently delete <span className="font-medium text-white">{label}</span>? This can&rsquo;t be undone.</>}
          triggerClassName="flex items-center gap-1.5 text-xs text-red-400 hover:text-red-300 transition-colors"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Delete schedule
        </ConfirmButton>
      )}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline gap-2">
      <span className="text-gray-500 w-20 shrink-0">{label}</span>
      <span className="text-gray-300">{value}</span>
    </div>
  );
}

// ─── calendar view ────────────────────────────────────────────────────────────

function CalendarView({
  schedules,
  screens,
  groups,
  isAdmin,
  onDelete,
  deletePending,
  deleteError,
}: {
  schedules: Schedule[];
  screens: ScreenRow[];
  groups: GroupRow[];
  isAdmin: boolean;
  onDelete: (id: string) => void;
  deletePending: boolean;
  deleteError?: string | null;
}) {
  const today = toDateOnly(new Date());
  const [monthOffset, setMonthOffset] = useState(0);
  const [selectedDay, setSelectedDay] = useState<Date>(today);
  const [selectedSchedule, setSelectedSchedule] = useState<Schedule | null>(null);

  const viewMonth   = new Date(today.getFullYear(), today.getMonth() + monthOffset, 1);
  const monthLabel  = viewMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const daysInMonth = new Date(viewMonth.getFullYear(), viewMonth.getMonth() + 1, 0).getDate();
  const firstWeekday = viewMonth.getDay(); // 0 = Sun
  const gridStart   = addDays(viewMonth, -firstWeekday);
  const totalCells  = Math.ceil((firstWeekday + daysInMonth) / 7) * 7;
  const gridDays    = Array.from({ length: totalCells }, (_, i) => addDays(gridStart, i));

  function selectDay(day: Date) {
    setSelectedDay(day);
    setSelectedSchedule(null);
  }

  const daySchedules = schedules
    .filter((s) => scheduleOnDay(s, selectedDay))
    .sort((a, b) => (a.startTime ?? '').localeCompare(b.startTime ?? ''));

  const conflictsFor = (s: Schedule) =>
    daySchedules.filter((o) => schedulesConflict(s, o, selectedDay, screens));

  return (
    <div className="flex flex-col lg:flex-row gap-4">
      {/* month grid */}
      <div className="flex-1 space-y-3 min-w-0">
        {/* month navigation */}
        <div className="flex items-center gap-3">
          <button
            onClick={() => setMonthOffset((n) => n - 1)}
            className="rounded-lg border border-gray-700 p-1.5 text-gray-400 hover:text-white hover:border-gray-600 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-medium text-gray-200 min-w-[140px] text-center">{monthLabel}</span>
          <button
            onClick={() => setMonthOffset((n) => n + 1)}
            className="rounded-lg border border-gray-700 p-1.5 text-gray-400 hover:text-white hover:border-gray-600 transition-colors"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
          {monthOffset !== 0 && (
            <button
              onClick={() => { setMonthOffset(0); selectDay(today); }}
              className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
            >
              Today
            </button>
          )}
        </div>

        {/* weekday headers */}
        <div className="grid grid-cols-7 gap-1.5">
          {DOW_LABELS.map((d) => (
            <p key={d} className="text-center text-xs font-medium text-gray-500 pb-1">{d}</p>
          ))}
        </div>

        {/* day cells */}
        <div className="grid grid-cols-7 gap-1.5">
          {gridDays.map((day, i) => {
            const inMonth      = day.getMonth() === viewMonth.getMonth();
            const isToday      = sameDay(day, today);
            const isSelected   = sameDay(day, selectedDay);
            const cellSchedules = schedules.filter((s) => scheduleOnDay(s, day));
            const dots          = cellSchedules.slice(0, 4);
            const hasConflict   = cellSchedules.some((s) => cellSchedules.some((o) => schedulesConflict(s, o, day, screens)));
            return (
              <button
                key={i}
                onClick={() => selectDay(day)}
                className={`min-h-[64px] rounded-lg p-1.5 text-left transition-colors ${
                  isSelected ? 'bg-blue-950/50 border border-blue-500'
                    : isToday ? 'bg-blue-950/30 border border-blue-900/40'
                    : 'bg-gray-900/60 border border-gray-800 hover:border-gray-700'
                } ${!inMonth ? 'opacity-40' : ''}`}
              >
                <div className="flex items-center justify-between gap-1">
                  <p className={`text-xs font-medium ${isToday ? 'text-blue-400' : 'text-gray-300'}`}>
                    {day.getDate()}
                  </p>
                  {hasConflict && (
                    <>
                      <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" aria-hidden="true" />
                      <span className="sr-only">Has a conflicting schedule</span>
                    </>
                  )}
                </div>
                {dots.length > 0 && (
                  <div className="flex flex-wrap items-center gap-0.5 mt-1.5">
                    {dots.map((s) => (
                      <span
                        key={s.id}
                        className="w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: hashColor(s.playlist.id) }}
                      />
                    ))}
                    {cellSchedules.length > dots.length && (
                      <span className="text-[9px] text-gray-500 leading-none">
                        +{cellSchedules.length - dots.length}
                      </span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* side panel — selected day's schedules */}
      <div className="w-full lg:w-80 shrink-0">
        {selectedSchedule ? (
          <DetailPanel
            schedule={selectedSchedule}
            screens={screens}
            groups={groups}
            isAdmin={isAdmin}
            onDelete={(id) => { onDelete(id); setSelectedSchedule(null); }}
            deletePending={deletePending}
            deleteError={deleteError}
            onClose={() => setSelectedSchedule(null)}
            conflicts={conflictsFor(selectedSchedule)}
          />
        ) : (
          <div className="rounded-xl border border-gray-700 bg-gray-900 shadow-2xl p-5 space-y-3">
            <p className="text-sm font-semibold text-white">
              {selectedDay.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
            </p>
            {daySchedules.length === 0 ? (
              <p className="text-sm text-gray-500">No schedules on this day.</p>
            ) : (
              <div className="space-y-2">
                {daySchedules.map((s) => (
                  <DayEventCard
                    key={s.id}
                    schedule={s}
                    onClick={() => setSelectedSchedule(s)}
                    hasConflict={conflictsFor(s).length > 0}
                  />
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ─── list view ────────────────────────────────────────────────────────────────

function ListView({
  schedules,
  isAdmin,
  onDelete,
  deletePending,
  deleteError,
}: {
  schedules: Schedule[];
  isAdmin: boolean;
  onDelete: (id: string) => void;
  deletePending: boolean;
  deleteError?: string | null;
}) {
  if (schedules.length === 0) {
    return <p className="text-center text-gray-500 py-12">No schedules yet.</p>;
  }
  return (
    <div className="space-y-2">
      {schedules.map((s) => {
        const color = hashColor(s.playlist.id);
        const label = s.name || s.playlist.name;
        return (
          <div key={s.id} className="flex items-center justify-between rounded-xl border border-gray-800 bg-gray-900 p-4">
            <div className="flex items-center gap-3 min-w-0">
              <span className="w-3 h-3 rounded-full shrink-0" style={{ backgroundColor: color }} />
              <div className="min-w-0">
                <p className="font-medium text-white text-sm">{label}</p>
                <p className="text-xs text-gray-400 mt-0.5">
                  {s.playlist.name} · {toDateOnly(s.startDate).toLocaleDateString()}
                  {s.endDate ? ` – ${toDateOnly(s.endDate).toLocaleDateString()}` : ''}
                  {s.startTime ? ` · ${s.startTime}${s.endTime ? `–${s.endTime}` : ''}` : ''}
                  {' · '}{s.recurrence.charAt(0) + s.recurrence.slice(1).toLowerCase()}
                  {s.recurrence === 'WEEKLY' && s.daysOfWeek.length > 0
                    ? ` (${s.daysOfWeek.map((d) => DOW_LABELS[d]).join(', ')})`
                    : ''}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0 ml-3">
              <span className={`text-xs rounded-full px-2 py-0.5 ${s.isActive ? 'bg-green-900 text-green-300' : 'bg-gray-800 text-gray-400'}`}>
                {s.isActive ? 'Active' : 'Inactive'}
              </span>
              {isAdmin && (
                <ConfirmButton
                  onConfirm={() => onDelete(s.id)}
                  pending={deletePending}
                  error={deleteError}
                  title="Delete schedule?"
                  message={<>Permanently delete <span className="font-medium text-white">{label}</span>? This can&rsquo;t be undone.</>}
                  triggerAriaLabel="Delete schedule"
                  triggerClassName="text-gray-600 hover:text-red-400 transition-colors"
                >
                  <Trash2 className="h-4 w-4" />
                </ConfirmButton>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ─── create form ──────────────────────────────────────────────────────────────

const EMPTY_FORM = {
  playlistId:  '',
  name:        '',
  startDate:   '',
  endDate:     '',
  startTime:   '',
  endTime:     '',
  recurrence:  'ONCE' as 'ONCE' | 'DAILY' | 'WEEKLY' | 'MONTHLY',
  daysOfWeek:  [] as number[],
  priority:    0,
  screenIds:   [] as string[],
  groupIds:    [] as string[],
};

function CreateModal({
  playlists,
  screens,
  groups,
  onClose,
  onCreated,
}: {
  playlists: { id: string; name: string }[];
  screens: ScreenRow[];
  groups: GroupRow[];
  onClose: () => void;
  onCreated: () => void;
}) {
  const [form, setForm] = useState(EMPTY_FORM);
  const create = trpc.schedules.create.useMutation({
    onSuccess: () => { onCreated(); onClose(); },
  });

  function toggleDay(d: number) {
    setForm((f) => ({
      ...f,
      daysOfWeek: f.daysOfWeek.includes(d) ? f.daysOfWeek.filter((x) => x !== d) : [...f.daysOfWeek, d],
    }));
  }

  function toggleScreen(id: string) {
    setForm((f) => ({
      ...f,
      screenIds: f.screenIds.includes(id) ? f.screenIds.filter((x) => x !== id) : [...f.screenIds, id],
    }));
  }

  function toggleGroup(id: string) {
    setForm((f) => ({
      ...f,
      groupIds: f.groupIds.includes(id) ? f.groupIds.filter((x) => x !== id) : [...f.groupIds, id],
    }));
  }

  // Group screens by group name for display
  const noGroup   = screens.filter((s) => !s.group);
  const byGroup   = groups.map((g) => ({ group: g, screens: screens.filter((s) => s.group?.id === g.id) })).filter((g) => g.screens.length > 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-xl rounded-xl border border-gray-800 bg-gray-900 p-6 space-y-4 overflow-y-auto max-h-[90vh]">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold text-white">New Schedule</h2>
          <button onClick={onClose} className="text-gray-500 hover:text-white"><X className="w-4 h-4" /></button>
        </div>

        <div className="space-y-3">
          {/* playlist */}
          <select
            className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
            value={form.playlistId}
            onChange={(e) => setForm((f) => ({ ...f, playlistId: e.target.value }))}
          >
            <option value="">Select playlist…</option>
            {playlists.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>

          {/* name */}
          <input
            className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white placeholder-gray-500"
            placeholder="Schedule name (optional)"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />

          {/* dates */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Start date</label>
              <input type="date" className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
                value={form.startDate} onChange={(e) => setForm((f) => ({ ...f, startDate: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">End date (optional)</label>
              <input type="date" className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
                value={form.endDate} onChange={(e) => setForm((f) => ({ ...f, endDate: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">Start time (optional)</label>
              <input type="time" className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
                value={form.startTime} onChange={(e) => setForm((f) => ({ ...f, startTime: e.target.value }))} />
            </div>
            <div>
              <label className="text-xs text-gray-400 mb-1 block">End time (optional)</label>
              <input type="time" className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
                value={form.endTime} onChange={(e) => setForm((f) => ({ ...f, endTime: e.target.value }))} />
            </div>
          </div>

          {/* recurrence */}
          <div>
            <label className="text-xs text-gray-400 mb-1 block">Recurrence</label>
            <select className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
              value={form.recurrence}
              onChange={(e) => setForm((f) => ({ ...f, recurrence: e.target.value as typeof form.recurrence }))}>
              <option value="ONCE">Once</option>
              <option value="DAILY">Daily</option>
              <option value="WEEKLY">Weekly</option>
              <option value="MONTHLY">Monthly</option>
            </select>
          </div>

          {/* days of week */}
          {form.recurrence === 'WEEKLY' && (
            <div>
              <label className="text-xs text-gray-400 mb-2 block">Days of week</label>
              <div className="flex gap-1.5 flex-wrap">
                {DOW_LABELS.map((d, i) => (
                  <button key={d} type="button" onClick={() => toggleDay(i)}
                    className={`rounded-lg px-3 py-1 text-sm transition-colors ${form.daysOfWeek.includes(i) ? 'bg-blue-600 text-white' : 'bg-gray-800 text-gray-400 hover:text-white'}`}>
                    {d}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* priority */}
          <div>
            <label className="text-xs text-gray-400 mb-1 block">Priority (higher = takes precedence)</label>
            <input type="number" min={0} max={100}
              className="w-full rounded-lg bg-gray-800 border border-gray-700 px-3 py-2 text-sm text-white"
              value={form.priority}
              onChange={(e) => setForm((f) => ({ ...f, priority: parseInt(e.target.value) || 0 }))} />
          </div>

          {/* target groups */}
          {groups.length > 0 && (
            <div>
              <label className="text-xs text-gray-400 mb-2 block flex items-center gap-1">
                <Layers className="w-3 h-3" /> Target groups (leave empty for all screens)
              </label>
              <div className="rounded-lg border border-gray-700 bg-gray-800 p-2 max-h-28 overflow-y-auto space-y-1">
                {groups.map((g) => (
                  <label key={g.id} className="flex items-center gap-2 cursor-pointer hover:bg-gray-700 rounded px-2 py-1">
                    <input type="checkbox" checked={form.groupIds.includes(g.id)} onChange={() => toggleGroup(g.id)}
                      className="accent-blue-500" />
                    <span className="text-sm text-gray-300">{g.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* target screens */}
          {screens.length > 0 && (
            <div>
              <label className="text-xs text-gray-400 mb-2 block flex items-center gap-1">
                <Monitor className="w-3 h-3" /> Target screens (leave empty for all screens)
              </label>
              <div className="rounded-lg border border-gray-700 bg-gray-800 p-2 max-h-36 overflow-y-auto space-y-1">
                {byGroup.map(({ group, screens: gs }) => (
                  <div key={group.id}>
                    <p className="text-[10px] text-gray-500 uppercase tracking-wider px-2 pt-1">{group.name}</p>
                    {gs.map((s) => (
                      <label key={s.id} className="flex items-center gap-2 cursor-pointer hover:bg-gray-700 rounded px-2 py-1">
                        <input type="checkbox" checked={form.screenIds.includes(s.id)} onChange={() => toggleScreen(s.id)}
                          className="accent-blue-500" />
                        <span className="text-sm text-gray-300">{s.name}</span>
                      </label>
                    ))}
                  </div>
                ))}
                {noGroup.map((s) => (
                  <label key={s.id} className="flex items-center gap-2 cursor-pointer hover:bg-gray-700 rounded px-2 py-1">
                    <input type="checkbox" checked={form.screenIds.includes(s.id)} onChange={() => toggleScreen(s.id)}
                      className="accent-blue-500" />
                    <span className="text-sm text-gray-300">{s.name}</span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        {create.error && <p className="text-sm text-red-400">{create.error.message}</p>}

        <div className="flex justify-end gap-2 pt-2">
          <button onClick={onClose} className="rounded-lg px-4 py-2 text-sm text-gray-400 hover:text-white transition-colors">
            Cancel
          </button>
          <button
            disabled={!form.playlistId || !form.startDate || create.isPending}
            onClick={() => create.mutate({
              ...form,
              startDate: new Date(form.startDate).toISOString(),
              endDate:   form.endDate ? new Date(form.endDate).toISOString() : undefined,
              startTime: form.startTime || undefined,
              endTime:   form.endTime   || undefined,
              name:      form.name      || undefined,
            })}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 disabled:opacity-50 transition-colors"
          >
            {create.isPending ? 'Creating…' : 'Create'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── page ─────────────────────────────────────────────────────────────────────

export default function SchedulesPage() {
  const { data: session } = useSession();
  const isAdmin = ['ADMIN', 'SUPER_ADMIN'].includes(session?.user?.role ?? '');

  const [view, setView]         = useState<'calendar' | 'list'>('calendar');
  const [showForm, setShowForm] = useState(false);

  const { data: schedules, refetch } = trpc.schedules.list.useQuery();
  const { data: playlists }          = trpc.playlists.list.useQuery();
  const { data: screens = [] }       = trpc.screens.list.useQuery();
  const { data: groups = [] }        = trpc.screenGroups.list.useQuery();

  const remove = trpc.schedules.delete.useMutation({ onSuccess: () => refetch() });

  const typedSchedules = (schedules ?? []) as Schedule[];

  return (
    <div className="space-y-6 max-w-6xl">
      {/* header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-2xl font-bold text-white">Schedules</h1>

        <div className="flex items-center gap-2">
          {/* view toggle */}
          <div className="flex rounded-lg border border-gray-700 overflow-hidden text-sm">
            <button
              onClick={() => setView('calendar')}
              className={`flex items-center gap-1.5 px-3 py-1.5 transition-colors ${view === 'calendar' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Calendar
            </button>
            <button
              onClick={() => setView('list')}
              className={`flex items-center gap-1.5 px-3 py-1.5 transition-colors ${view === 'list' ? 'bg-gray-700 text-white' : 'text-gray-400 hover:text-white hover:bg-gray-800'}`}
            >
              <List className="w-3.5 h-3.5" />
              List
            </button>
          </div>

          <button
            onClick={() => setShowForm(true)}
            className="flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-500 transition-colors"
          >
            <Plus className="h-4 w-4" />
            New Schedule
          </button>
        </div>
      </div>

      {/* views */}
      {view === 'calendar' ? (
        <CalendarView
          schedules={typedSchedules}
          screens={screens as ScreenRow[]}
          groups={groups as GroupRow[]}
          isAdmin={isAdmin}
          onDelete={(id) => remove.mutate({ id })}
          deletePending={remove.isPending}
          deleteError={remove.error?.message}
        />
      ) : (
        <ListView
          schedules={typedSchedules}
          isAdmin={isAdmin}
          onDelete={(id) => remove.mutate({ id })}
          deletePending={remove.isPending}
          deleteError={remove.error?.message}
        />
      )}

      {/* create modal */}
      {showForm && (
        <CreateModal
          playlists={playlists ?? []}
          screens={screens as ScreenRow[]}
          groups={groups as GroupRow[]}
          onClose={() => setShowForm(false)}
          onCreated={() => refetch()}
        />
      )}
    </div>
  );
}
