import { useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, CircleCheck, GraduationCap } from 'lucide-react';
import { oneDecimal } from '@school/shared';
import { toRequestError, type RequestError } from './api.ts';
import { messageFor } from './messages.ts';

export const Logo = ({ name = 'School Management' }: { name?: string }) => (
  <span className="flex items-center gap-2.5 text-white">
    <GraduationCap aria-hidden className="size-8 shrink-0 text-gold" />
    <span className="text-lg leading-tight font-bold">{name}</span>
  </span>
);

export const Alert = ({ children, good = false }: { children: ReactNode; good?: boolean }) => (
  <div role={good ? 'status' : 'alert'} className={`flex gap-2.5 rounded-lg p-3 font-medium ring-1 ${good ? 'bg-green-50 text-green-900 ring-green-200' : 'bg-red-50 text-red-900 ring-red-200'}`}>
    {good ? <CircleCheck aria-hidden className="mt-0.5 size-5 shrink-0" /> : <CircleAlert aria-hidden className="mt-0.5 size-5 shrink-0" />}
    <div>{children}</div>
  </div>
);

export const Loading = () => (
  <div role="status" className="animate-pulse space-y-3 py-4">
    <span className="sr-only">Loading</span>
    <div className="h-7 w-52 rounded bg-slate-200" />
    <div className="h-40 rounded-xl bg-slate-200" />
  </div>
);

/** Shows loading and errors, so pages only deal with data. */
export function Loaded<T>({ from, children }: { from: { data?: T; error?: RequestError; reload: () => Promise<void> }; children: (data: T) => ReactNode }) {
  if (from.data === undefined && !from.error) return <Loading />;
  return (
    <>
      {from.error && (
        <Alert>
          {messageFor(from.error)}{' '}
          <button className="underline" onClick={() => void from.reload()}>Try again</button>
        </Alert>
      )}
      {from.data !== undefined && children(from.data)}
    </>
  );
}

export function Page({ title, intro, actions, children }: { title: string; intro?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-5">
      <title>{`${title} · School Management`}</title>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl">{title}</h1>
          {intro && <p className="mt-1 max-w-prose text-slate-600">{intro}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </div>
  );
}

export const Panel = ({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) => (
  <section className="panel space-y-4">
    {title && (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg">{title}</h2>
        {actions}
      </div>
    )}
    {children}
  </section>
);

export const Field = ({ label, help, children, className = '' }: { label: string; help?: string; children: ReactNode; className?: string }) => (
  <label className={`block ${className}`}>
    <span className="mb-1 block font-semibold text-slate-900">{label}</span>
    {children}
    {help && <span className="mt-1 block text-sm text-slate-600">{help}</span>}
  </label>
);

type Values = Record<string, string>;
/** A form that sends its named fields, and shows what went wrong or that it worked. */
export function ActionForm({ onSend, children, submit, done, className = 'space-y-4', keep = false }: { onSend: (values: Values, form: FormData) => Promise<unknown>; children?: ReactNode; submit: string; done?: string; className?: string; keep?: boolean }) {
  const [state, setState] = useState<{ error?: string; ok?: boolean; sending?: boolean }>({});
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const element = e.currentTarget;
    const form = new FormData(element);
    setState({ sending: true });
    try {
      await onSend(Object.fromEntries([...form].filter((x): x is [string, string] => typeof x[1] === 'string')), form);
      if (!keep) element.reset();
      setState({ ok: true });
    } catch (err) {
      setState({ error: messageFor(toRequestError(err)) });
    }
  }
  return (
    <form onSubmit={(e) => void send(e)} className={className}>
      {children}
      {state.error && <Alert>{state.error}</Alert>}
      {state.ok && done && <Alert good>{done}</Alert>}
      <button className="btn" disabled={state.sending}>{submit}</button>
    </form>
  );
}

/** A button for one action. `confirm` asks first, for things that are hard to undo. */
export function ActionButton({ onAct, children, confirm, quiet = true, disabled }: { onAct: () => Promise<unknown>; children: ReactNode; confirm?: string; quiet?: boolean; disabled?: boolean }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function act() {
    if (confirm && !window.confirm(confirm)) return;
    setBusy(true);
    setError('');
    try {
      await onAct();
    } catch (err) {
      setError(messageFor(toRequestError(err)));
    }
    setBusy(false);
  }
  return (
    <span className="inline-block">
      <button type="button" className={quiet ? 'btn-quiet' : 'btn'} disabled={busy || disabled} onClick={() => void act()}>{children}</button>
      {error && <span role="alert" className="mt-1 block max-w-72 text-sm font-medium text-red-800">{error}</span>}
    </span>
  );
}

export function Table({ head, rows, empty = 'Nothing here yet.' }: { head: ReactNode[]; rows: { key: string; cells: ReactNode[] }[]; empty?: string }) {
  if (rows.length === 0) return <p className="text-slate-600">{empty}</p>;
  return (
    <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label="Table">
      <table className="w-full text-left">
        <thead>
          <tr className="border-b border-slate-300 text-sm text-slate-600">
            {head.map((h, i) => <th key={i} scope="col" className="px-2 py-2 font-semibold whitespace-nowrap">{h}</th>)}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-slate-100 last:border-0">
              {r.cells.map((c, i) => <td key={i} className="px-2 py-2 align-top tabular-nums">{c}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const tones = { good: 'bg-green-100 text-green-900', wait: 'bg-amber-100 text-amber-950', bad: 'bg-red-100 text-red-900', plain: 'bg-slate-100 text-slate-800' };
const toneOf: Record<string, keyof typeof tones> = {
  active: 'good', clear: 'good', cleared: 'good', paid: 'good', approved: 'good', published: 'good', available: 'good', returned: 'good', settled: 'good',
  pending: 'wait', submitted: 'wait', with_office: 'wait', needs_check: 'wait', invited: 'wait', on_loan: 'wait', away: 'wait', open: 'wait',
  review: 'bad', failed: 'bad', lost: 'bad', overdue: 'bad', closed_with_debt: 'bad', rejected: 'bad', reversed: 'bad', invite_expired: 'bad', damaged: 'bad',
};
export const words = (value: string) => (value.charAt(0).toUpperCase() + value.slice(1)).replaceAll('_', ' ');
export const Badge = ({ value, label }: { value: string; label?: string }) => <span className={`inline-block rounded-full px-2.5 py-0.5 text-sm font-semibold whitespace-nowrap ${tones[toneOf[value] ?? 'plain']}`}>{label ?? words(value)}</span>;

export const Facts = ({ items }: { items: [string, ReactNode][] }) => (
  <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
    {items.map(([k, v]) => (
      <div key={k}>
        <dt className="text-sm text-slate-600">{k}</dt>
        <dd className="font-semibold text-slate-900">{v || '–'}</dd>
      </div>
    ))}
  </dl>
);

export const pct = (value: number | null | undefined) => (value === null || value === undefined ? '–' : `${oneDecimal(value)}%`);
export const showDay = (day: string | null | undefined) => (day ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeZone: 'Africa/Nairobi' }).format(new Date(day)) : '–');
export const todayInNairobi = () => new Date(Date.now() + 3 * 3_600_000).toISOString().slice(0, 10);
export const Options = ({ items, blank }: { items: { id: string; name: string }[]; blank?: string }) => (
  <>
    {blank !== undefined && <option value="">{blank}</option>}
    {items.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
  </>
);
