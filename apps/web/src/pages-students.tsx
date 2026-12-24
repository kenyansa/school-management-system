import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { formatKes } from '@school/shared';
import { api, RequestError, useLoad } from './api.ts';
import { ProgressChart, type ProgressTerm } from './ProgressChart.tsx';
import { classesOf, useCan, useStructure, type StudentSummary } from './session.tsx';
import { ActionButton, ActionForm, Alert, Badge, Facts, Field, Loaded, Options, Page, Panel, showDay, Table, todayInNairobi, words } from './ui.tsx';

export const StudentLink = ({ student: s }: { student: StudentSummary }) => (
  <span>
    <Link className="link" to={`/students/${s.id}`}>{s.name}</Link>
    <span className="block text-sm text-slate-600">{s.admissionNo}{s.class && ` · ${s.class}`}</span>
  </span>
);

/** Finds a student by the exact admission number someone typed. */
export async function studentByNumber(admissionNo: string) {
  const { students: [found] } = await api<{ students: StudentSummary[] }>(`/students?admissionNo=${encodeURIComponent(admissionNo.trim())}`);
  if (!found) throw new RequestError('student_not_found');
  return found;
}

export function StudentsPage() {
  const can = useCan();
  const structure = useStructure();
  const [params, setParams] = useSearchParams();
  const page = Number(params.get('page') ?? 0);
  const query = new URLSearchParams([...params].filter(([, v]) => v));
  const list = useLoad<{ total: number; students: StudentSummary[] }>(`/students?${query}`);
  const set = (values: Record<string, string>) => setParams({ ...Object.fromEntries(params), page: '0', ...values }, { replace: true });
  return (
    <Page title="Students" actions={can('student.write') && <><Link className="btn" to="/students/new">Add a student</Link><Link className="btn-quiet" to="/students/import">Import a list</Link></>}>
      <Panel>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Name or admission number"><input type="search" className="field" defaultValue={params.get('q') ?? ''} onChange={(e) => set({ q: e.target.value })} /></Field>
          <Field label="Class"><select className="field" value={params.get('classId') ?? ''} onChange={(e) => set({ classId: e.target.value })}><Options blank="All" items={structure.data ? classesOf(structure.data) : []} /></select></Field>
          <Field label="Status"><select className="field" value={params.get('status') ?? ''} onChange={(e) => set({ status: e.target.value })}><Options blank="All" items={['active', 'away', 'finished', 'transferred', 'withdrawn'].map((s) => ({ id: s, name: words(s) }))} /></select></Field>
        </div>
        <Loaded from={list}>
          {({ total, students }) => (
            <>
              <p className="text-sm text-slate-600">{total} {total === 1 ? 'student' : 'students'}</p>
              <Table head={['Student', 'Status']} rows={students.map((s) => ({ key: s.id, cells: [<StudentLink student={s} />, <Badge value={s.status} />] }))} empty="No student matches." />
              {total > 60 && (
                <div className="flex gap-2">
                  <button className="btn-quiet" disabled={page === 0} onClick={() => set({ page: String(page - 1) })}>Previous</button>
                  <button className="btn-quiet" disabled={(page + 1) * 60 >= total} onClick={() => set({ page: String(page + 1) })}>Next</button>
                </div>
              )}
            </>
          )}
        </Loaded>
      </Panel>
    </Page>
  );
}

const guardianFields = (
  <>
    <Field label="Name"><input name="guardianName" className="field" /></Field>
    <Field label="Phone"><input name="guardianPhone" type="tel" className="field" placeholder="0712 345 678" /></Field>
    <Field label="Relationship"><input name="relationship" className="field" placeholder="Mother" /></Field>
  </>
);

export function NewStudentPage() {
  const structure = useStructure();
  const go = useNavigate();
  return (
    <Page title="Add a student">
      <Panel>
        <Loaded from={structure}>
          {(s) => (
            <ActionForm submit="Add student" onSend={async ({ guardianName, guardianPhone, relationship, bornOn, ...v }) => {
              const { id } = await api<{ id: string }>('/students', 'POST', { ...v, bornOn: bornOn || null, guardians: guardianName ? [{ name: guardianName, phone: guardianPhone, relationship: relationship || 'Guardian' }] : [] });
              await go(`/students/${id}`);
            }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Admission number"><input name="admissionNo" className="field" required /></Field>
                <Field label="Full name"><input name="name" className="field" required /></Field>
                <Field label="Sex"><select name="sex" className="field" required><Options blank="Choose" items={[{ id: 'female', name: 'Female' }, { id: 'male', name: 'Male' }]} /></select></Field>
                <Field label="Class"><select name="classId" className="field" required><Options blank="Choose" items={classesOf(s)} /></select></Field>
                <Field label="Date of birth"><input name="bornOn" type="date" className="field" /></Field>
                <Field label="Admitted on"><input name="admittedOn" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
                <Field label="Pathway"><input name="pathway" className="field" placeholder="STEM" /></Field>
                <Field label="National learner number"><input name="nationalNo" className="field" /></Field>
              </div>
              <h2 className="text-lg">Parent or guardian</h2>
              <div className="grid gap-4 sm:grid-cols-3">{guardianFields}</div>
            </ActionForm>
          )}
        </Loaded>
      </Panel>
    </Page>
  );
}

export function ImportPage() {
  const [csv, setCsv] = useState('');
  const [result, setResult] = useState<{ rows: number; saved: number; errors: { row: number; problem: string }[] }>();
  const send = async (save: boolean) => setResult(await api('/students/import', 'POST', { csv, save }));
  return (
    <Page title="Import students" intro="Save your spreadsheet as CSV. Every problem is listed first, and nothing is saved until the whole file is right.">
      <Panel>
        <p>Columns: <code>admission_no, name, sex, class, admitted_on</code>, and if you have them <code>born_on, pathway, guardian_name, guardian_phone, relationship</code>. Write dates as 2027-01-05 and classes as they appear here, such as "Grade 10 East".</p>
        <Field label="CSV file"><input type="file" accept=".csv,text/csv" className="field py-2" onChange={(e) => { setResult(undefined); void e.target.files?.[0]?.text().then(setCsv); }} /></Field>
        <div className="flex flex-wrap gap-2">
          <ActionButton disabled={!csv} onAct={() => send(false)}>Check the file</ActionButton>
          <ActionButton quiet={false} disabled={!result || result.errors.length > 0 || result.saved > 0} onAct={() => send(true)}>Save all students</ActionButton>
        </div>
        {result && (result.saved > 0 ? <Alert good>{result.saved} students added.</Alert> : result.errors.length === 0 ? <Alert good>All {result.rows} rows are fine. You can save them.</Alert> : (
          <><Alert>Correct these, then check the file again.</Alert><Table head={['Row', 'Problem']} rows={result.errors.map((e, i) => ({ key: String(i), cells: [e.row, e.problem] }))} /></>
        ))}
      </Panel>
    </Page>
  );
}

interface FullStudent extends StudentSummary {
  sex?: string; bornOn: string | null; admittedOn: string; nationalNo: string | null; pathway: string | null; leftOn: string | null; leftReason: string | null;
  guardians: { id: string; name: string; phone: string; email: string | null; relationship: string; receivesReports: boolean }[];
  consents: { id: string; purpose: string; givenBy: string; givenOn: string; proof: string }[];
  classes: { class: string; year: number; from: string; to: string | null }[];
  subjects: { groupId: string; name: string; teacher: string | null }[];
}

export function StudentPage() {
  const id = useParams().id!;
  const can = useCan();
  const student = useLoad<FullStudent>(`/students/${id}`);
  return (
    <Loaded from={student}>
      {(s) => (
        <Page title={s.name} intro={`${s.admissionNo}${s.class ? ` · ${s.class}` : ''}`} actions={<Badge value={s.status} />}>
          {can('results.read') && <Progress id={id} />}
          {can('charge.read') && <Items id={id} />}
          {s.sex && (
            <>
              <Panel title="Details">
                <Facts items={[['Sex', words(s.sex)], ['Date of birth', showDay(s.bornOn)], ['Admitted', showDay(s.admittedOn)], ['Pathway', s.pathway], ['National number', s.nationalNo], ...(s.leftOn ? [['Left', `${showDay(s.leftOn)}${s.leftReason ? `: ${s.leftReason}` : ''}`] as [string, string]] : [])]} />
                <Table head={['Subject', 'Teacher']} rows={s.subjects.map((x) => ({ key: x.groupId, cells: [x.name, x.teacher ?? '–'] }))} empty="No subjects yet." />
                <Table head={['Class', 'Year', 'From', 'To']} rows={s.classes.map((c, i) => ({ key: String(i), cells: [c.class, c.year, showDay(c.from), c.to ? showDay(c.to) : 'Now'] }))} />
              </Panel>
              <Panel title="Parents and guardians">
                <Table head={['Name', 'Phone', 'Relationship', 'Gets reports']} rows={s.guardians.map((g) => ({ key: g.id, cells: [g.name, <a className="link" href={`tel:+${g.phone}`}>+{g.phone}</a>, g.relationship, g.receivesReports ? 'Yes' : 'No'] }))} />
                {can('student.write') && (
                  <details>
                    <summary className="link cursor-pointer">Add a parent or guardian</summary>
                    <ActionForm className="mt-3 space-y-4" submit="Add" onSend={async (v) => { await api(`/students/${id}/guardians`, 'POST', { name: v.guardianName, phone: v.guardianPhone, relationship: v.relationship }); await student.reload(); }}>
                      <div className="grid gap-4 sm:grid-cols-3">{guardianFields}</div>
                    </ActionForm>
                  </details>
                )}
              </Panel>
              <Panel title="Consent">
                <Table head={['For', 'Given by', 'On', 'Proof']} rows={s.consents.map((c) => ({ key: c.id, cells: [c.purpose, c.givenBy, showDay(c.givenOn), c.proof] }))} empty="No consent recorded. The law requires a parent's consent to keep a child's data." />
                {can('student.write') && (
                  <details>
                    <summary className="link cursor-pointer">Record consent</summary>
                    <ActionForm className="mt-3 space-y-4" submit="Record" onSend={async (v) => { await api(`/students/${id}/consents`, 'POST', v); await student.reload(); }}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="What for"><input name="purpose" className="field" defaultValue="Keeping school records" required /></Field>
                        <Field label="Given by"><input name="givenBy" className="field" required /></Field>
                        <Field label="On"><input name="givenOn" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
                        <Field label="Proof"><input name="proof" className="field" placeholder="Signed form, file 12" required /></Field>
                      </div>
                    </ActionForm>
                  </details>
                )}
              </Panel>
            </>
          )}
          {can('student.write') && <Changes student={s} reload={student.reload} />}
        </Page>
      )}
    </Loaded>
  );
}

function Changes({ student: s, reload }: { student: FullStudent; reload: () => Promise<void> }) {
  const structure = useStructure();
  const next: Record<string, string[]> = { active: ['away', 'transferred', 'withdrawn', 'finished'], away: ['active', 'transferred', 'withdrawn'], transferred: ['active'], withdrawn: ['active'], finished: [] };
  if (s.status === 'finished') return null;
  return (
    <div className="grid gap-5 lg:grid-cols-2">
      <Panel title="Move to another class">
        <ActionForm submit="Move" done="Moved." onSend={async (v) => { await api(`/students/${s.id}/class`, 'POST', v); await reload(); }}>
          <Field label="Class"><select name="classId" className="field" required><Options blank="Choose" items={structure.data ? classesOf(structure.data) : []} /></select></Field>
          <Field label="From"><input name="from" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
        </ActionForm>
      </Panel>
      <Panel title="Change status">
        <ActionForm submit="Change" done="Changed." onSend={async (v) => { await api(`/students/${s.id}/status`, 'POST', v); await reload(); }}>
          <Field label="New status"><select name="status" className="field" required><Options blank="Choose" items={next[s.status]!.map((x) => ({ id: x, name: words(x) }))} /></select></Field>
          <Field label="On"><input name="on" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
          <Field label="Reason"><input name="reason" className="field" /></Field>
        </ActionForm>
      </Panel>
    </div>
  );
}

interface PreviousResult { id: string; school: string; year: number; exam: string; result: string; subjects: string; proof: string; addedBy: string }

function Progress({ id }: { id: string }) {
  const can = useCan();
  const structure = useStructure();
  const from = useLoad<{ whole: boolean; terms: ProgressTerm[]; activities: { id: string; term: string; name: string; role: string; achievement: string }[]; previous: PreviousResult[] }>(`/students/${id}/progress`);
  const [subject, setSubject] = useState('');
  const terms = structure.data?.years.flatMap((y) => y.terms.map((t) => ({ id: t.id, name: `Term ${t.number} ${y.year}` }))) ?? [];
  return (
    <Loaded from={from}>
      {({ whole, terms: rows, activities, previous }) => {
        const subjects = [...new Set(rows.flatMap((r) => r.subjects.map((x) => x.subject)))].sort();
        return (
          <>
            <Panel title="Results since admission">
              {rows.every((r) => r.subjects.length === 0) ? <p className="text-slate-600">No published results yet.</p> : (
                <>
                  <Field label="Show" className="max-w-xs"><select className="field" value={subject} onChange={(e) => setSubject(e.target.value)}><Options blank={whole ? 'Average of all subjects' : 'Choose a subject'} items={subjects.map((x) => ({ id: x, name: x }))} /></select></Field>
                  {(whole || subject) && <ProgressChart terms={rows} subject={subject} />}
                </>
              )}
            </Panel>
            {whole && (previous.length > 0 || can('previous.write')) && (
              <Panel title="Results from a previous school">
                <p className="text-sm text-slate-600">Copied from that school's documents. They are not part of the graph or the averages, because each school sets and grades its own exams.</p>
                <Table head={['Exam', 'Result', 'Copied from', '']} empty="None recorded." rows={previous.map((p) => ({ key: p.id, cells: [
                  <span>{p.exam}, {p.year}<span className="block text-sm text-slate-600">{p.school}</span></span>,
                  <span>{p.result}{p.subjects && <span className="block whitespace-pre-line text-sm text-slate-600">{p.subjects}</span>}</span>,
                  <span>{p.proof}<span className="block text-sm text-slate-600">Added by {p.addedBy}</span></span>,
                  can('previous.write') && <ActionButton confirm={`Remove ${p.exam}, ${p.year}?`} onAct={async () => { await api(`/previous-results/${p.id}`, 'DELETE'); await from.reload(); }}>Remove</ActionButton>,
                ] }))} />
                {can('previous.write') && (
                  <details>
                    <summary className="link cursor-pointer">Add a previous result</summary>
                    <ActionForm className="mt-3 space-y-4" submit="Add result" onSend={async (v) => { await api(`/students/${id}/previous-results`, 'POST', v); await from.reload(); }}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="School"><input name="school" className="field" maxLength={100} required /></Field>
                        <Field label="Year"><input name="year" type="number" min={2000} max={todayInNairobi().slice(0, 4)} className="field" required /></Field>
                        <Field label="Exam"><input name="exam" className="field" maxLength={100} placeholder="Term 2 end of term" required /></Field>
                        <Field label="Overall result"><input name="result" className="field" maxLength={100} placeholder="62%, B-" required /></Field>
                        <Field label="Subjects, one on each line"><textarea name="subjects" rows={4} maxLength={1000} className="field" placeholder={'English 64%\nMathematics 58%'} /></Field>
                        <Field label="Document you copied it from"><input name="proof" className="field" maxLength={100} placeholder="Stamped report card" required /></Field>
                      </div>
                    </ActionForm>
                  </details>
                )}
              </Panel>
            )}
            {whole && (
              <Panel title="Co-curricular activities">
                <Table head={['Term', 'Activity', 'Role', 'Achievement', '']} rows={activities.map((a) => ({ key: a.id, cells: [a.term, a.name, a.role || '–', a.achievement || '–', can('activity.write') && <ActionButton confirm={`Remove ${a.name}?`} onAct={async () => { await api(`/activities/${a.id}`, 'DELETE'); await from.reload(); }}>Remove</ActionButton>] }))} empty="None recorded." />
                {can('activity.write') && (
                  <details>
                    <summary className="link cursor-pointer">Add an activity</summary>
                    <ActionForm className="mt-3 space-y-4" submit="Add" onSend={async (v) => { await api(`/students/${id}/activities`, 'POST', v); await from.reload(); }}>
                      <div className="grid gap-4 sm:grid-cols-2">
                        <Field label="Term"><select name="termId" className="field" required><Options items={terms} /></select></Field>
                        <Field label="Activity"><input name="name" className="field" placeholder="Drama club" required /></Field>
                        <Field label="Role"><input name="role" className="field" placeholder="Stage manager" /></Field>
                        <Field label="Achievement"><input name="achievement" className="field" placeholder="County finals" /></Field>
                      </div>
                    </ActionForm>
                  </details>
                )}
              </Panel>
            )}
          </>
        );
      }}
    </Loaded>
  );
}

function Items({ id }: { id: string }) {
  const from = useLoad<{ loans: { id: string; title: string; number: string; dueOn: string; overdue: boolean; outcome: string | null }[]; charges: { id: string; description: string; amount: number; waived: number; status: string }[] }>(`/students/${id}/items`);
  return (
    <Loaded from={from}>
      {({ loans, charges }) => (
        <Panel title="Books and charges">
          <Table head={['Item', 'Number', 'Due', 'State']} rows={loans.map((l) => ({ key: l.id, cells: [l.title, l.number, showDay(l.dueOn), <Badge value={l.outcome ?? (l.overdue ? 'overdue' : 'on_loan')} />] }))} empty="Nothing borrowed." />
          {charges.length > 0 && <Table head={['Charge', 'Amount', 'State']} rows={charges.map((c) => ({ key: c.id, cells: [c.description, `${formatKes(c.amount)}${c.waived ? `, ${formatKes(c.waived)} waived` : ''}`, <Badge value={c.status} />] }))} />}
        </Panel>
      )}
    </Loaded>
  );
}
