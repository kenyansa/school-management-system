import { useState, type KeyboardEvent } from 'react';
import { cumulative } from '@school/shared';
import { pct, Table } from './ui.tsx';

export interface ProgressTerm { termId: string; label: string; className: string | null; mean: number | null; grade: string | null; streamMean: number | null; cumulative: number | null; subjects: { subject: string; percent: number | null; grade: string | null }[] }

// Checked for colour-blind readers. The dashes and the table mean colour is never the only signal.
const series = [
  { key: 'value', name: 'Each term', color: '#15803d', dash: undefined, width: 2 },
  { key: 'running', name: 'Average so far', color: '#2563eb', dash: '6 4', width: 2 },
  { key: 'stream', name: 'Whole stream', color: '#94a3b8', dash: undefined, width: 1.5 },
] as const;

const W = 720;
const H = 260;
const L = 40;
const R = 16;
const T = 14;
const B = 30;

/** Always 0 to 100%, so two students' graphs can be compared fairly. A missing term is a gap. */
export function ProgressChart({ terms, subject }: { terms: ProgressTerm[]; subject: string }) {
  const [at, setAt] = useState<number | null>(null);
  const values = terms.map((t) => (subject ? (t.subjects.find((s) => s.subject === subject)?.percent ?? null) : t.mean));
  const running = subject ? cumulative(values) : terms.map((t) => t.cumulative);
  const rows = terms.map((t, i) => ({ ...t, value: values[i]!, running: running[i]!, stream: subject ? null : t.streamMean, grade: subject ? (t.subjects.find((s) => s.subject === subject)?.grade ?? null) : t.grade }));
  const shown = series.filter((s) => rows.some((r) => r[s.key] !== null));
  const x = (i: number) => (rows.length === 1 ? (L + W - R) / 2 : L + 16 + (i * (W - L - R - 32)) / (rows.length - 1));
  const y = (v: number) => T + ((100 - v) * (H - T - B)) / 100;
  const path = (key: 'value' | 'running' | 'stream') => rows.map((r, i) => (r[key] === null ? '' : `${i === 0 || rows[i - 1]![key] === null ? 'M' : 'L'}${x(i)},${y(r[key])}`)).join('');
  const move = (clientX: number, box: DOMRect) => {
    const px = ((clientX - box.left) / box.width) * W;
    setAt(rows.reduce((best, _, i) => (Math.abs(x(i) - px) < Math.abs(x(best) - px) ? i : best), 0));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    setAt((now) => Math.min(rows.length - 1, Math.max(0, now === null ? rows.length - 1 : now + (e.key === 'ArrowLeft' ? -1 : 1))));
  };
  const active = at === null ? null : rows[at];
  const last = rows.findLastIndex((r) => r.value !== null);

  return (
    <div className="space-y-4">
      <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
        {shown.map((s) => (
          <li key={s.key} className="flex items-center gap-2">
            <svg aria-hidden width="22" height="8"><line x1="0" x2="22" y1="4" y2="4" stroke={s.color} strokeWidth={s.width + 0.5} strokeDasharray={s.dash} /></svg>
            {s.name}
          </li>
        ))}
      </ul>
      <div className="relative">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-pan-y" role="img" tabIndex={0} aria-label={`Graph of ${subject || 'average'} results by term. The table below has the same figures.`} onPointerMove={(e) => move(e.clientX, e.currentTarget.getBoundingClientRect())} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)} onKeyDown={key}>
          {[0, 25, 50, 75, 100].map((v) => (
            <g key={v}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="#e2e8f0" />
              <text x={L - 8} y={y(v) + 4} textAnchor="end" fontSize="12" fill="#475569">{v}</text>
            </g>
          ))}
          {rows.map((r, i) => (rows.length <= 9 || i % 2 === 0) && <text key={r.termId} x={x(i)} y={H - 8} textAnchor="middle" fontSize="12" fill="#475569">{r.label}</text>)}
          {rows.map((r, i) => i > 0 && r.className && rows[i - 1]!.className && r.className !== rows[i - 1]!.className && <line key={r.termId} x1={(x(i) + x(i - 1)) / 2} x2={(x(i) + x(i - 1)) / 2} y1={T} y2={H - B} stroke="#cbd5e1" strokeDasharray="2 4"><title>{`Moved to ${r.className}`}</title></line>)}
          {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="#64748b" />}
          {[...shown].reverse().map((s) => <path key={s.key} d={path(s.key)} fill="none" stroke={s.color} strokeWidth={s.width} strokeDasharray={s.dash} strokeLinejoin="round" />)}
          {rows.map((r, i) => r.value !== null && <circle key={r.termId} cx={x(i)} cy={y(r.value)} r={at === i ? 6 : 4.5} fill={series[0].color} stroke="#fff" strokeWidth="2" />)}
          {last >= 0 && at === null && <text x={Math.min(x(last), W - R - 18)} y={y(rows[last]!.value!) - 11} textAnchor="middle" fontSize="13" fontWeight="700" fill="#0f172a">{pct(rows[last]!.value)}</text>}
        </svg>
        {active && (
          <div className="pointer-events-none absolute top-0 rounded-lg border border-slate-200 bg-white p-3 text-sm shadow-lg" style={x(at!) > W / 2 ? { right: `${100 - (x(at!) / W) * 100 + 2}%` } : { left: `${(x(at!) / W) * 100 + 2}%` }}>
            <p className="font-semibold">{active.label}{active.className && ` · ${active.className}`}</p>
            {shown.map((s) => <p key={s.key} className="whitespace-nowrap"><strong>{pct(active[s.key])}</strong> <span className="text-slate-600">{s.name}{s.key === 'value' && active.grade ? ` (${active.grade})` : ''}</span></p>)}
          </div>
        )}
      </div>
      <Table head={['Term', 'Class', 'Result', 'Grade', 'Average so far', ...(subject ? [] : ['Whole stream'])]} rows={rows.map((r) => ({ key: r.termId, cells: [r.label, r.className ?? '–', pct(r.value), r.grade ?? '–', pct(r.running), ...(subject ? [] : [pct(r.stream)])] }))} />
      <p className="text-sm text-slate-600">Exams differ in difficulty, so treat a rise or fall as a question to ask, not as proof.</p>
    </div>
  );
}
