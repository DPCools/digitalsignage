'use client';
import { useState } from 'react';
import { Download } from 'lucide-react';
import { trpc } from '@/lib/trpc-client';
import { fmtMs, fmtType, downloadCsv } from '@/lib/format';
import { DrillDownModal, type DrillDownSubject } from '@/components/analytics/DrillDownModal';

// ─── helpers ────────────────────────────────────────────────────────────────

function fmtNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}

const ONLINE_MS = 90_000;
function screenIsOnline(d: Date | string | null): boolean {
  if (!d) return false;
  return Date.now() - new Date(d).getTime() < ONLINE_MS;
}

// ─── impressions-by-day bar chart (pure SVG) ─────────────────────────────────

type DayRow = { date: string; plays: number; totalMs: number };

function PlaysBarChart({ rows }: { rows: DayRow[] }) {
  if (rows.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-gray-600">No impression data for this period.</p>
    );
  }

  const W = 800; const H = 160;
  const PL = 48; const PR = 8; const PT = 8; const PB = 32;
  const cW = W - PL - PR; const cH = H - PT - PB;

  const max = Math.max(...rows.map((r) => r.plays), 1);
  const barW = Math.max(4, cW / rows.length - 2);
  const gap  = cW / rows.length;
  const yTicks = [0, 0.5, 1].map((f) => Math.round(f * max));
  const step = rows.length <= 14 ? 1 : rows.length <= 31 ? 3 : 7;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: H }}>
      {yTicks.map((v) => {
        const y = PT + cH - (v / max) * cH;
        return (
          <g key={v}>
            <line x1={PL} x2={W - PR} y1={y} y2={y} stroke="#374151" strokeWidth={0.5} strokeDasharray="4 4" />
            <text x={PL - 6} y={y + 4} textAnchor="end" fill="#6b7280" fontSize={10}>{fmtNum(v)}</text>
          </g>
        );
      })}
      {rows.map((r, i) => {
        const bH = Math.max(2, (r.plays / max) * cH);
        const x  = PL + i * gap + (gap - barW) / 2;
        const y  = PT + cH - bH;
        const label = new Date(r.date + 'T12:00:00Z').toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
        return (
          <g key={r.date}>
            <rect x={x} y={y} width={barW} height={bH} rx={2} fill="#3b82f6" opacity={0.8} />
            {i % step === 0 && (
              <text x={x + barW / 2} y={H - 4} textAnchor="middle" fill="#6b7280" fontSize={9}>{label}</text>
            )}
          </g>
        );
      })}
      <line x1={PL} x2={W - PR} y1={PT + cH} y2={PT + cH} stroke="#374151" strokeWidth={1} />
    </svg>
  );
}


// ─── period selector ─────────────────────────────────────────────────────────

const PERIODS = [
  { label: '7 days',  value: 7  },
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
] as const;

type Days = (typeof PERIODS)[number]['value'];

// ─── stat card ───────────────────────────────────────────────────────────────

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-xl border border-gray-800 bg-gray-900 p-5">
      <p className="text-xs text-gray-400 uppercase tracking-wider">{label}</p>
      <p className="text-3xl font-bold text-white mt-1">{value}</p>
      {sub && <p className="text-xs text-gray-500 mt-0.5">{sub}</p>}
    </div>
  );
}

// ─── by-content table ────────────────────────────────────────────────────────

function ByContentTable({ days, onSelect }: { days: Days; onSelect: (subject: DrillDownSubject) => void }) {
  const { data, isLoading } = trpc.analytics.byContent.useQuery({ days });

  function exportCsv() {
    if (!data) return;
    const header = ['Content Name', 'Type', 'Plays', 'Total Time'];
    const rows   = data.map((r) => [r.name, fmtType(r.type), String(r.plays), fmtMs(r.totalMs)]);
    downloadCsv(`proof-of-play-by-content-${days}d.csv`, [header, ...rows]);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
          By Content
        </h2>
        <button
          onClick={exportCsv}
          disabled={!data?.length}
          className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white disabled:opacity-40 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>
      <div className="rounded-xl border border-gray-800 bg-gray-900 overflow-hidden">
        {isLoading ? (
          <div className="py-12 text-center text-gray-500 text-sm">Loading…</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-800 text-xs text-gray-500 uppercase tracking-wider text-left">
                <th className="px-5 py-3 font-medium">Content</th>
                <th className="px-5 py-3 font-medium hidden sm:table-cell">Type</th>
                <th className="px-5 py-3 font-medium text-right">Plays</th>
                <th className="px-5 py-3 font-medium text-right hidden md:table-cell">Total time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {data?.map((row) => (
                <tr
                  key={row.contentItemId}
                  onClick={() => onSelect({ type: 'content', id: row.contentItemId, name: row.name })}
                  className="hover:bg-gray-800/20 transition-colors cursor-pointer"
                >
                  <td className="px-5 py-3 text-white font-medium max-w-[240px]">
                    <span className="block truncate" title={row.name}>{row.name}</span>
                  </td>
                  <td className="px-5 py-3 text-gray-400 hidden sm:table-cell">
                    {fmtType(row.type)}
                  </td>
                  <td className="px-5 py-3 text-white tabular-nums text-right">{row.plays.toLocaleString()}</td>
                  <td className="px-5 py-3 text-gray-400 tabular-nums text-right hidden md:table-cell">{fmtMs(row.totalMs)}</td>
                </tr>
              ))}
              {!data?.length && (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-gray-500">No impressions recorded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ─── by-screen table ─────────────────────────────────────────────────────────

function ByScreenTable({ days, onSelect }: { days: Days; onSelect: (subject: DrillDownSubject) => void }) {
  const { data, isLoading } = trpc.analytics.byScreen.useQuery({ days });

  function exportCsv() {
    if (!data) return;
    const header = ['Screen', 'Plays', 'Unique Content Items', 'Total Time'];
    const rows   = data.map((r) => [r.name, String(r.plays), String(r.uniqueContent), fmtMs(r.totalMs)]);
    downloadCsv(`proof-of-play-by-screen-${days}d.csv`, [header, ...rows]);
  }

  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider">
          By Screen
        </h2>
        <button
          onClick={exportCsv}
          disabled={!data?.length}
          className="flex items-center gap-1.5 text-xs text-gray-400 hover:text-white disabled:opacity-40 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          Export CSV
        </button>
      </div>
      <div className="rounded-xl border border-gray-800 bg-gray-900 overflow-hidden">
        {isLoading ? (
          <div className="py-12 text-center text-gray-500 text-sm">Loading…</div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-gray-800 text-xs text-gray-500 uppercase tracking-wider text-left">
                <th className="px-5 py-3 font-medium">Screen</th>
                <th className="px-5 py-3 font-medium text-right">Plays</th>
                <th className="px-5 py-3 font-medium text-right hidden sm:table-cell">Unique items</th>
                <th className="px-5 py-3 font-medium text-right hidden md:table-cell">Total time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {data?.map((row) => (
                <tr
                  key={row.screenId}
                  onClick={() => onSelect({ type: 'screen', id: row.screenId, name: row.name })}
                  className="hover:bg-gray-800/20 transition-colors cursor-pointer"
                >
                  <td className="px-5 py-3 text-white font-medium">{row.name}</td>
                  <td className="px-5 py-3 text-white tabular-nums text-right">{row.plays.toLocaleString()}</td>
                  <td className="px-5 py-3 text-gray-400 tabular-nums text-right hidden sm:table-cell">{row.uniqueContent}</td>
                  <td className="px-5 py-3 text-gray-400 tabular-nums text-right hidden md:table-cell">{fmtMs(row.totalMs)}</td>
                </tr>
              ))}
              {!data?.length && (
                <tr>
                  <td colSpan={4} className="py-12 text-center text-gray-500">No impressions recorded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ─── page ────────────────────────────────────────────────────────────────────

export default function AnalyticsPage() {
  const [days, setDays] = useState<Days>(30);
  const [drillDown, setDrillDown] = useState<DrillDownSubject | null>(null);

  const { data: byContent }  = trpc.analytics.byContent.useQuery({ days });
  const { data: byScreen  }  = trpc.analytics.byScreen.useQuery({ days });
  const { data: summary   }  = trpc.analytics.summary.useQuery({ days });
  const { data: byDayData, isLoading: dayLoading } = trpc.analytics.byDay.useQuery({ days });

  const totalPlays    = byContent?.reduce((s, r) => s + r.plays, 0) ?? 0;
  const totalMs       = byContent?.reduce((s, r) => s + r.totalMs, 0) ?? 0;
  const activeScreens = byScreen?.length ?? 0;
  const screens       = summary?.screenUptime ?? [];
  const onlineCount   = screens.filter((s) => screenIsOnline(s.lastHeartbeat)).length;

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div className="flex items-center justify-between gap-4 flex-wrap">
        <h1 className="text-2xl font-bold text-white">Proof of Play</h1>

        {/* Period selector */}
        <div className="flex rounded-lg border border-gray-700 overflow-hidden text-sm">
          {PERIODS.map((p) => (
            <button
              key={p.value}
              onClick={() => setDays(p.value)}
              className={`px-3 py-1.5 transition-colors ${
                days === p.value
                  ? 'bg-gray-700 text-white'
                  : 'text-gray-400 hover:text-white hover:bg-gray-800'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary cards */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        <StatCard label="Total plays"    value={totalPlays.toLocaleString()} sub={`last ${days} days`} />
        <StatCard label="Total play time" value={fmtMs(totalMs)} />
        <StatCard label="Active screens" value={String(activeScreens)} sub="played in period" />
        <StatCard
          label="Screens online"
          value={`${onlineCount} / ${screens.length}`}
          sub="right now"
        />
      </div>

      {/* Plays per day chart */}
      <div className="rounded-xl border border-gray-800 bg-gray-900 px-5 py-4">
        <h2 className="text-sm font-semibold text-gray-400 uppercase tracking-wider mb-4">
          Plays per day
        </h2>
        {dayLoading ? (
          <p className="py-10 text-center text-sm text-gray-600">Loading…</p>
        ) : (
          <PlaysBarChart rows={byDayData ?? []} />
        )}
      </div>

      {/* Per-content breakdown */}
      <ByContentTable days={days} onSelect={setDrillDown} />

      {/* Per-screen breakdown */}
      <ByScreenTable days={days} onSelect={setDrillDown} />

      {drillDown && (
        <DrillDownModal
          subject={drillDown}
          days={days}
          onClose={() => setDrillDown(null)}
          onPivot={setDrillDown}
        />
      )}
    </div>
  );
}
