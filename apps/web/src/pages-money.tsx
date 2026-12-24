import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { formatKes } from '@school/shared';
import { api, useLoad } from './api.ts';
import { useCan, useMe, type StudentSummary } from './session.tsx';
import { StudentLink } from './pages-students.tsx';
import { ActionButton, ActionForm, Alert, Badge, Field, Loaded, Options, Page, Panel, showDay, Table, words } from './ui.tsx';

interface ChargeRow { id: string; description: string; amount: number; waived: number; due: number; student: StudentSummary; paying: string | null; waiverPending: boolean }
interface PaymentRow { id: string; number: number; method: string; amount: number; receivedAmount: number | null; phone: string | null; status: string; reason: string | null; resolved: boolean; note: string | null; receipt: string | null; startedById: string; startedBy: string; createdAt: string; refunded: number; student: StudentSummary; items: { description: string; amount: number }[] }

const why: Record<string, string> = {
  not_sent: 'The prompt could not be sent.', cancelled: 'The payer cancelled.', wrong_pin: 'Wrong M-Pesa PIN.', insufficient_funds: 'Not enough money in the account.', no_response: 'The payer did not answer.', declined: 'M-Pesa declined it.',
  no_answer: 'M-Pesa never answered. Check the statement before trying again.', wrong_amount: 'A different amount arrived.', already_paid: 'The charge was already settled. Refund this money.', charge_changed: 'The charge changed before the money arrived.', rejected: 'The code was not on the statement.',
};

export function ChargesPage() {
  const can = useCan();
  const from = useLoad<ChargeRow[]>('/charges');
  const [chosen, setChosen] = useState<string[]>([]);
  const [paying, setPaying] = useState<string>();
  const picked = from.data?.filter((c) => chosen.includes(c.id)) ?? [];
  const student = picked[0]?.student;
  const done = async (id?: string) => { setChosen([]); setPaying(id); await from.reload(); };
  return (
    <Page title="Charges" intro="Lost and damaged items that still have to be paid for, replaced or waived.">
      {student && (
        <Panel title={`${student.name}: ${formatKes(picked.reduce((sum, c) => sum + c.due, 0))}`}>
          <ul className="list-disc pl-5">{picked.map((c) => <li key={c.id}>{c.description}, {formatKes(c.due)}</li>)}</ul>
          <div className="grid gap-6 lg:grid-cols-2">
            {can('payment.start') && (
              <ActionForm submit="Send M-Pesa prompt" onSend={async (v) => done((await api<{ id: string }>('/payments/prompt', 'POST', { studentId: student.id, chargeIds: chosen, phone: v.phone })).id)}>
                <Field label="Phone that will pay" help="It can be a parent's. They enter their PIN on that phone."><input name="phone" type="tel" className="field" placeholder="0712 345 678" required /></Field>
              </ActionForm>
            )}
            {can('payment.record') && (
              <ActionForm submit="Record by hand" onSend={async (v) => { await api('/payments/manual', 'POST', { studentId: student.id, chargeIds: chosen, receipt: v.receipt }); await done(); }}>
                <Field label="Or: M-Pesa code of a payment already made" help="It counts once a second person confirms it."><input name="receipt" className="field uppercase" placeholder="TLK4ABC123" required /></Field>
              </ActionForm>
            )}
          </div>
        </Panel>
      )}
      {paying && <Watch id={paying} onEnd={from.reload} />}
      <Panel>
        <Loaded from={from}>
          {(charges) => <Table head={['', 'Student', 'For', 'To pay', '']} empty="Nobody owes anything." rows={charges.map((c) => ({ key: c.id, cells: [
            can('payment.start') && <input type="checkbox" className="size-5" aria-label={`Pay ${c.description} for ${c.student.name}`} checked={chosen.includes(c.id)} disabled={Boolean(c.paying) || (student && student.id !== c.student.id)} onChange={(e) => setChosen(e.target.checked ? [...chosen, c.id] : chosen.filter((x) => x !== c.id))} />,
            <StudentLink student={c.student} />, c.description,
            <span className="whitespace-nowrap">{formatKes(c.due)}{c.waived > 0 && <span className="block text-sm text-slate-600">{formatKes(c.waived)} waived</span>}</span>,
            c.paying ? <Badge value={c.paying} label={c.paying === 'review' ? 'Payment in review' : 'Payment waiting'} /> : c.waiverPending ? <Badge value="pending" label="Waiver waiting" /> : can('waiver.request') && (
              <details><summary className="link cursor-pointer">Ask for a waiver</summary>
                <ActionForm className="mt-2 space-y-3" submit="Ask the principal" onSend={async (v) => { await api(`/charges/${c.id}/waivers`, 'POST', { amount: Number(v.amount), reason: v.reason, hardship: v.hardship === 'on' }); await from.reload(); }}>
                  <Field label="Amount to waive, KES"><input name="amount" type="number" min={1} max={c.due} defaultValue={c.due} className="field" required /></Field>
                  <Field label="Reason"><textarea name="reason" rows={2} className="field" required /></Field>
                  <label className="flex items-center gap-2"><input type="checkbox" name="hardship" className="size-5" /> The family is in financial difficulty</label>
                </ActionForm>
              </details>
            ),
          ] }))} />}
        </Loaded>
      </Panel>
    </Page>
  );
}

/** Follows one prompt until M-Pesa has answered. */
function Watch({ id, onEnd }: { id: string; onEnd: () => Promise<void> }) {
  const from = useLoad<{ payments: PaymentRow[] }>('/payments');
  const p = from.data?.payments.find((x) => x.id === id);
  const waiting = !p || p.status === 'pending';
  useEffect(() => {
    if (!waiting) return void onEnd();
    const timer = setInterval(() => void from.reload(), 3000);
    return () => clearInterval(timer);
  }, [waiting]);
  if (waiting) return <Alert good>Prompt sent. Waiting for the payer to enter their M-Pesa PIN.</Alert>;
  return p.status === 'paid' ? <Alert good>Paid. <a className="underline" target="_blank" rel="noreferrer" href={`/api/v1/payments/${id}/receipt`}>Print the receipt</a></Alert> : <Alert>{why[p.reason ?? ''] ?? 'Not paid.'}</Alert>;
}

export function PaymentsPage() {
  const can = useCan();
  const me = useMe();
  const [status, setStatus] = useState('');
  const from = useLoad<{ promptsOn: boolean; payments: PaymentRow[] }>(`/payments${status ? `?status=${status}` : ''}`);
  const act = async (id: string, path: string, body?: object) => { await api(`/payments/${id}/${path}`, 'POST', body); await from.reload(); };
  const form = (label: string, id: string, path: string, field: string) => <details><summary className="link cursor-pointer">{label}</summary><ActionForm className="mt-2 space-y-3" submit={label} onSend={(v) => act(id, path, { note: v.note })}><Field label={field}><input name="note" className="field" required /></Field></ActionForm></details>;
  return (
    <Page title="Payments">
      <Loaded from={from}>
        {({ promptsOn, payments }) => (
          <>
            {!promptsOn && <Alert>M-Pesa prompts are off until the school's Daraja keys are added to the server. Payments can be recorded by hand.</Alert>}
            <Panel>
              <Field label="Show" className="max-w-xs"><select className="field" value={status} onChange={(e) => setStatus(e.target.value)}><Options blank="All" items={['pending', 'review', 'paid', 'failed', 'reversed'].map((s) => ({ id: s, name: words(s) }))} /></select></Field>
              <Table head={['Payment', 'Student', 'Amount', 'State', '']} empty="No payments." rows={payments.map((p) => ({ key: p.id, cells: [
                <span>R-{String(p.number).padStart(6, '0')}<span className="block text-sm text-slate-600">{showDay(p.createdAt)}, {p.startedBy}</span><span className="block text-sm text-slate-600">{p.receipt ?? (p.phone && `+${p.phone}`)}</span></span>,
                <StudentLink student={p.student} />,
                <span>{formatKes(p.amount)}{p.receivedAmount !== null && p.receivedAmount !== p.amount && <span className="block text-sm text-red-800">{formatKes(p.receivedAmount)} received</span>}{p.refunded > 0 && <span className="block text-sm">{formatKes(p.refunded)} refunded</span>}</span>,
                <span><Badge value={p.resolved ? (p.status === 'review' ? 'settled' : p.status) : 'review'} label={p.status === 'pending' && p.method === 'manual' ? 'To be confirmed' : undefined} />{p.reason && <span className="mt-1 block max-w-56 text-sm">{why[p.reason]}</span>}{p.note && <span className="block max-w-56 text-sm text-slate-600">{p.note}</span>}</span>,
                <div className="space-y-2">
                  {p.method === 'manual' && p.status === 'pending' && can('payment.review') && p.startedById !== me.id && <div className="flex flex-wrap gap-2"><ActionButton quiet={false} confirm={`Is ${p.receipt} for ${formatKes(p.amount)} on the M-Pesa statement?`} onAct={() => act(p.id, 'decide', { confirm: true })}>Confirm</ActionButton><ActionButton onAct={() => act(p.id, 'decide', { confirm: false })}>Not on statement</ActionButton></div>}
                  {p.status === 'paid' && <a className="link block" target="_blank" rel="noreferrer" href={`/api/v1/payments/${p.id}/receipt`}>Receipt</a>}
                  {can('payment.record') && (
                    <>
                      {p.status === 'review' && !p.resolved && p.reason === 'no_answer' && <ActionButton onAct={() => act(p.id, 'check')}>Ask M-Pesa again</ActionButton>}
                      {p.status === 'review' && !p.resolved && form('Close without refund', p.id, 'resolve', 'What you found')}
                      {(p.status === 'paid' || (p.status === 'review' && p.reason !== 'no_answer')) && p.refunded < (p.receivedAmount ?? p.amount) && (
                        <details><summary className="link cursor-pointer">Record a refund</summary><ActionForm className="mt-2 space-y-3" submit="Record refund" onSend={(v) => act(p.id, 'refund', { amount: Number(v.amount), receipt: v.receipt, note: v.note })}><p className="text-sm">Send the money first. This only records it.</p><Field label="Amount, KES"><input name="amount" type="number" min={1} className="field" required /></Field><Field label="M-Pesa code"><input name="receipt" className="field uppercase" required /></Field><Field label="Reason"><input name="note" className="field" required /></Field></ActionForm></details>
                      )}
                      {p.status === 'paid' && form('M-Pesa reversed it', p.id, 'reverse', 'What happened')}
                    </>
                  )}
                </div>,
              ] }))} />
            </Panel>
          </>
        )}
      </Loaded>
    </Page>
  );
}

interface WaiverRow { id: string; amount: number; reason: string; hardship: boolean; status: string; requestedById: string; requestedBy: string; decidedBy: string | null; note: string | null; description: string; due: number; student: StudentSummary }
export function WaiversPage() {
  const can = useCan();
  const me = useMe();
  const from = useLoad<WaiverRow[]>('/waivers');
  const decide = async (id: string, approve: boolean) => { await api(`/waivers/${id}/decide`, 'POST', { approve }); await from.reload(); };
  return (
    <Page title="Waivers" intro="A waived amount is recorded as waived, never as paid.">
      <Panel><Loaded from={from}>{(rows) => <Table head={['Student', 'For', 'Waive', 'Reason', '']} empty="Nobody has asked for a waiver." rows={rows.map((w) => ({ key: w.id, cells: [
        <StudentLink student={w.student} />, w.description, formatKes(w.amount),
        <span className="block max-w-72">{w.hardship && <Badge value="plain" label="Financial difficulty" />} {w.reason}<span className="block text-sm text-slate-600">Asked by {w.requestedBy}</span></span>,
        w.status !== 'pending' ? <span><Badge value={w.status} /><span className="block text-sm text-slate-600">{w.decidedBy}</span></span> : !can('waiver.approve') ? <Badge value="pending" /> : w.requestedById === me.id ? 'Someone else must decide' : <div className="flex flex-wrap gap-2"><ActionButton quiet={false} onAct={() => decide(w.id, true)}>Approve</ActionButton><ActionButton onAct={() => decide(w.id, false)}>Refuse</ActionButton></div>,
      ] }))} />}</Loaded></Panel>
    </Page>
  );
}

interface DebtRow extends StudentSummary { owed: number; items: string[]; guardians: { name: string; phone: string; relationship: string }[]; agreement: { reason: string; note: string | null; promiseOn: string | null; late: boolean } | null }
export const AgreementFields = () => (
  <div className="grid gap-4 sm:grid-cols-2">
    <Field label="Why it is unpaid"><select name="reason" className="field"><Options items={[{ id: 'financial_difficulty', name: 'Financial difficulty' }, { id: 'disputed', name: 'The family disputes it' }, { id: 'other', name: 'Another reason' }]} /></select></Field>
    <Field label="They will pay by"><input name="promiseOn" type="date" className="field" /></Field>
    <Field label="What was agreed" className="sm:col-span-2"><input name="agreementNote" className="field" placeholder="Will pay after the harvest" /></Field>
  </div>
);
export const agreementFrom = (v: Record<string, string>) => ({ reason: v.reason, promiseOn: v.promiseOn || null, note: v.agreementNote });

export function DebtsPage() {
  const can = useCan();
  const from = useLoad<DebtRow[]>('/debts');
  return (
    <Page title="Money owed" intro="Follow these up with the family. Agree a date, or ask the principal for a waiver if they are in difficulty." actions={<a className="btn-quiet" href="/api/v1/debts.csv">Download for Excel</a>}>
      <Loaded from={from}>
        {(rows) => (
          <Panel title={`${formatKes(rows.reduce((sum, r) => sum + r.owed, 0))} from ${rows.length} students`}>
            <Table head={['Student', 'Owes', 'Family', 'Agreed', '']} empty="Nobody owes anything." rows={rows.map((r) => ({ key: r.id, cells: [
              <span><StudentLink student={r} />{r.status !== 'active' && <Badge value={r.status} />}</span>,
              <span><strong className="whitespace-nowrap">{formatKes(r.owed)}</strong><span className="block text-sm text-slate-600">{r.items.join('; ')}</span></span>,
              r.guardians.map((g) => <span key={g.phone + g.name} className="block">{g.name} <a className="link whitespace-nowrap" href={`tel:+${g.phone}`}>+{g.phone}</a></span>),
              r.agreement ? <span>{words(r.agreement.reason)}{r.agreement.promiseOn && <span className="block text-sm">By {showDay(r.agreement.promiseOn)} {r.agreement.late && <Badge value="overdue" label="Date passed" />}</span>}<span className="block text-sm text-slate-600">{r.agreement.note}</span></span> : 'Nothing yet',
              can('clearance.office', 'payment.record') && <details><summary className="link cursor-pointer whitespace-nowrap">Record agreement</summary><ActionForm className="mt-2 min-w-64 space-y-3" submit="Save" onSend={async (v) => { await api(`/students/${r.id}/agreements`, 'POST', agreementFrom(v)); await from.reload(); }}><AgreementFields /></ActionForm></details>,
            ] }))} />
          </Panel>
        )}
      </Loaded>
      <Link className="link" to="/charges">Take a payment</Link>
    </Page>
  );
}
