import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatKes } from '@school/shared';
import { api, useLoad } from './api.ts';
import { AgreementFields, agreementFrom } from './pages-money.tsx';
import { studentByNumber, StudentLink } from './pages-students.tsx';
import { useCan, useStructure, type StudentSummary } from './session.tsx';
import { ActionButton, ActionForm, Alert, Badge, Field, Loaded, Options, Page, Panel, showDay, Table, todayInNairobi } from './ui.tsx';

interface Line { key: string; type: 'subject' | 'library' | 'office'; name: string; handler: string | null; state: string; details: { text: string; owed: number }[]; checkedBy: string | null }
interface Clearance { student: StudentSummary; state: string; note: string | null; decidedBy: string | null; decidedAt: string | null; owed: number; lines: Line[] }

const stateNames: Record<string, string> = { open: 'In departments', with_office: 'Ready for the office', cleared: 'Cleared', closed_with_debt: 'Left with something owed' };

export function ClearancesPage() {
  const can = useCan();
  const structure = useStructure();
  const go = useNavigate();
  const from = useLoad<Clearance[]>('/clearances');
  const [show, setShow] = useState('todo');
  const office = can('clearance.office');
  const waiting = (c: Clearance) => c.lines.some((l) => l.state !== 'clear' && (office || l.type !== 'office'));
  return (
    <Page title="Clearance" intro="Lines clear by themselves when books come back or charges are paid." actions={office && <Link className="btn-quiet" to="/certificates">Certificates</Link>}>
      {office && (
        <div className="grid items-start gap-5 lg:grid-cols-2">
          <Panel title="Open clearance for a stream">
            <ActionForm submit="Open" done="Opened for everyone in that stream." onSend={async (v) => { await api('/clearances', 'POST', { streamId: v.streamId }); await from.reload(); }}>
              <Field label="Stream" className="max-w-xs"><select name="streamId" className="field" required><Options items={[...(structure.data?.streams ?? [])].reverse()} /></select></Field>
            </ActionForm>
          </Panel>
          <Panel title="Open clearance for one student">
            <ActionForm submit="Open checklist" onSend={async (v) => {
              const { id } = await studentByNumber(v.admissionNo!);
              // Opening it twice is harmless: the checklist already there is kept.
              await api('/clearances', 'POST', { studentId: id });
              await go(`/clearances/${id}`);
            }}>
              <Field label="Admission number" help="For someone leaving early, such as a transfer." className="max-w-xs"><input name="admissionNo" className="field uppercase" autoComplete="off" required /></Field>
            </ActionForm>
          </Panel>
        </div>
      )}
      <Panel>
        <Field label="Show" className="max-w-xs"><select className="field" value={show} onChange={(e) => setShow(e.target.value)}><Options items={[{ id: 'todo', name: 'Something to sort out' }, { id: 'all', name: 'Everyone' }, ...Object.entries(stateNames).map(([id, name]) => ({ id, name }))]} /></select></Field>
        <Loaded from={from}>
          {(all) => {
            const rows = all.filter((c) => (show === 'all' ? true : show === 'todo' ? c.state !== 'cleared' && waiting(c) : c.state === show));
            return <Table head={['Student', 'State', 'Waiting for', 'Owes', '']} empty="Nobody here." rows={rows.map((c) => ({ key: c.student.id, cells: [
              <StudentLink student={c.student} />, <Badge value={c.state} label={stateNames[c.state]} />,
              c.lines.filter((l) => l.state !== 'clear').map((l) => <span key={l.key} className="block">{l.name}{l.details.length > 0 && <span className="block text-sm text-slate-600">{l.details.map((d) => d.text).join('; ')}</span>}</span>),
              c.owed ? formatKes(c.owed) : '–', <Link className="btn-quiet" to={`/clearances/${c.student.id}`}>Open</Link>,
            ] }))} />;
          }}
        </Loaded>
      </Panel>
    </Page>
  );
}

export function ClearancePage() {
  const id = useParams().id!;
  const can = useCan();
  const from = useLoad<Clearance>(`/clearances/${id}`);
  const act = async (path: string, body: object) => { await api(`/clearances/${id}/${path}`, 'POST', body); await from.reload(); };
  const office = can('clearance.office');
  return (
    <Loaded from={from}>
      {(c) => (
        <Page title={`${c.student.name}: clearance`} intro={`${c.student.admissionNo}${c.student.class ? ` · ${c.student.class}` : ''}`} actions={<><Badge value={c.state} label={stateNames[c.state]} /><Link className="btn-quiet" to="/clearances">Back</Link></>}>
          {c.note && <Alert>{c.note}</Alert>}
          <Panel title="Checklist">
            <Table head={['Line', 'Handled by', 'State', 'Next step']} rows={c.lines.map((l) => ({ key: l.key, cells: [
              <strong>{l.name}</strong>, l.handler ?? 'Nobody assigned',
              <Badge value={l.state} label={{ clear: 'Clear', pending: 'Not clear', needs_check: 'Needs a check' }[l.state]} />,
              l.state === 'needs_check' ? (
                <span>No book was ever recorded for this subject.{can('clearance.check') && <span className="mt-2 block"><ActionButton confirm={`Confirm that ${c.student.name} owes nothing for ${l.name}?`} onAct={() => act('checks', { subjectId: l.key })}>Nothing is owed</ActionButton></span>}</span>
              ) : l.type === 'office' ? (office && c.state !== 'cleared' ? <ActionButton onAct={() => act('office', { item: l.key, done: l.state !== 'clear' })}>{l.state === 'clear' ? 'Undo' : 'Mark as settled'}</ActionButton> : l.checkedBy) : l.details.length ? (
                <ul className="list-disc pl-5">{l.details.map((d) => <li key={d.text}>{d.text}{d.owed > 0 && <>: pay {formatKes(d.owed)}, replace it, or ask for a waiver</>}</li>)}</ul>
              ) : l.checkedBy ? `Checked by ${l.checkedBy}` : 'Nothing to do',
            ] }))} />
            {can('charge.read') && c.owed > 0 && <Link className="link" to="/charges">Take a payment or ask for a waiver</Link>}
          </Panel>
          {office && (
            <Panel title="Decision">
              {c.decidedBy && <p>{stateNames[c.state]} by {c.decidedBy}, {showDay(c.decidedAt)}.</p>}
              <div className="flex flex-wrap gap-2">
                {(c.state === 'cleared' || c.state === 'closed_with_debt') && <a className="btn" target="_blank" rel="noreferrer" href={`/api/v1/clearances/${id}/letter`}>{c.state === 'cleared' ? 'Print clearance letter' : 'Print statement of what is owed'}</a>}
                {c.state === 'with_office' && <ActionButton quiet={false} onAct={() => act('decide', { action: 'clear' })}>Clear this student</ActionButton>}
              </div>
              {c.state === 'open' && (
                <details><summary className="link cursor-pointer">The student is leaving with something still owed</summary>
                  <ActionForm className="mt-3 space-y-4" submit="Close with money owed" onSend={(v) => act('decide', { action: 'close_with_debt', agreement: agreementFrom(v) })}>
                    <p>The debt stays open and is listed under Money owed. The student can still collect their national certificate.</p>
                    <AgreementFields />
                  </ActionForm>
                </details>
              )}
              {c.state === 'cleared' && <details><summary className="link cursor-pointer">Open it again</summary><ActionForm className="mt-3 space-y-4" submit="Open again" onSend={(v) => act('decide', { action: 'reopen', note: v.note })}><Field label="Reason"><input name="note" className="field" required /></Field></ActionForm></details>}
            </Panel>
          )}
        </Page>
      )}
    </Loaded>
  );
}

interface CertificateRow { studentId: string; number: string; receivedOn: string; collectedOn: string | null; collectedBy: string | null; student: StudentSummary; owed: number }
export function CertificatesPage() {
  const from = useLoad<{ examBody: string; certificates: CertificateRow[] }>('/certificates');
  return (
    <Page title="Certificates" intro="The law does not allow a school to withhold a national certificate, so money owed is shown here but never stops collection.">
      <Panel title="Certificate received from the exam body">
        <ActionForm submit="Record" done="Recorded." onSend={async (v) => { await api('/certificates', 'POST', v); await from.reload(); }}>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Admission number"><input name="admissionNo" className="field uppercase" required /></Field>
            <Field label="Certificate number"><input name="number" className="field" required /></Field>
            <Field label="Received on"><input name="receivedOn" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
          </div>
        </ActionForm>
      </Panel>
      <Loaded from={from}>
        {({ examBody, certificates }) => (
          <Panel title={`${examBody} certificates`}>
            <Table head={['Student', 'Number', 'Received', 'Collected']} empty="None recorded yet." rows={certificates.map((c) => ({ key: c.studentId, cells: [
              <StudentLink student={c.student} />, c.number, showDay(c.receivedOn),
              c.collectedOn ? `${showDay(c.collectedOn)} by ${c.collectedBy}` : <Collect row={c} reload={from.reload} />,
            ] }))} />
          </Panel>
        )}
      </Loaded>
    </Page>
  );
}

function Collect({ row, reload }: { row: CertificateRow; reload: () => Promise<void> }) {
  const [self, setSelf] = useState(true);
  return (
    <details>
      <summary className="link cursor-pointer">Hand over{row.owed > 0 && ` (owes ${formatKes(row.owed)})`}</summary>
      <ActionForm className="mt-3 min-w-72 space-y-4" submit="Record collection" onSend={async (v) => {
        await api(`/certificates/${row.studentId}/collect`, 'POST', { on: v.on, collectedBy: self ? row.student.name : v.collectedBy, isStudent: self, idSeen: v.idSeen, permissionNote: v.permissionNote, agreement: row.owed > 0 ? agreementFrom(v) : null });
        await reload();
      }}>
        <Field label="Collected by"><select className="field" value={self ? 'self' : 'other'} onChange={(e) => setSelf(e.target.value === 'self')}><option value="self">{row.student.name}</option><option value="other">Someone else</option></select></Field>
        {!self && <><Field label="Their name"><input name="collectedBy" className="field" required /></Field><Field label="The student's written permission"><input name="permissionNote" className="field" placeholder="Letter dated 3 December, on file" required /></Field></>}
        <Field label="Identity document seen"><input name="idSeen" className="field" placeholder="National ID" required /></Field>
        <Field label="On"><input name="on" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
        {row.owed > 0 && <><p className="font-medium">{formatKes(row.owed)} is still owed. This does not stop collection. Note what was agreed, so it can be followed up.</p><AgreementFields /></>}
      </ActionForm>
    </details>
  );
}
