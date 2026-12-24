import { useState } from 'react';
import { absenceLetters as letters, readPastedMarks, type PastedMark, type PastedMarks } from '@school/shared';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, useLoad } from './api.ts';
import { useCan, useStructure } from './session.tsx';
import { ActionButton, ActionForm, Alert, Badge, Field, Loaded, Options, Page, Panel, pct, showDay, Table } from './ui.tsx';

interface ExamRow { id: string; name: string; state: string; scheme: string }
export function ExamsPage() {
  const can = useCan();
  const from = useLoad<ExamRow[]>('/exams');
  return (
    <Page title="Exams and reports">
      <Panel><Loaded from={from}>{(exams) => <Table head={['Exam', 'Grading', 'State']} rows={exams.map((e) => ({ key: e.id, cells: [<Link className="link" to={`/exams/${e.id}`}>{e.name}</Link>, e.scheme, <Badge value={e.state} />] }))} empty="No exams yet." />}</Loaded></Panel>
      {can('exam.manage') && <NewExam onDone={from.reload} />}
    </Page>
  );
}

function NewExam({ onDone }: { onDone: () => Promise<void> }) {
  const structure = useStructure();
  const grading = useLoad<{ schemes: { id: string; name: string }[] }>('/grading');
  const [parts, setParts] = useState([{ name: 'Mid-term test', weight: 30, maxMark: 100 }, { name: 'End of term exam', weight: 70, maxMark: 100 }]);
  const set = (i: number, change: object) => setParts(parts.map((p, j) => (j === i ? { ...p, ...change } : p)));
  const total = parts.reduce((sum, p) => sum + p.weight, 0);
  const year = structure.data?.years.find((y) => y.current);
  if (grading.data?.schemes.length === 0) return <Alert>Set up grading first: <Link className="underline" to="/grading">choose letters, CBC levels or your own</Link>.</Alert>;
  return (
    <Panel title="New exam">
      <ActionForm submit="Create exam" done="Created. Teachers can enter marks now." onSend={async (v) => { await api('/exams', 'POST', { ...v, commentsDue: v.commentsDue || null, parts }); await onDone(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Stream"><select name="streamId" className="field" required><Options items={structure.data?.streams ?? []} /></select></Field>
          <Field label="Term"><select name="termId" className="field" required><Options items={year?.terms.map((t) => ({ id: t.id, name: `Term ${t.number}, ${year.year}` })) ?? []} /></select></Field>
          <Field label="Grading"><select name="schemeId" className="field" required><Options items={grading.data?.schemes ?? []} /></select></Field>
          <Field label="Comments are due"><input name="commentsDue" type="date" className="field" /></Field>
        </div>
        <Table head={['Part', 'Counts for %', 'Marked out of', '']} rows={parts.map((p, i) => ({ key: String(i), cells: [
          <input aria-label="Part" className="field min-w-40" value={p.name} onChange={(e) => set(i, { name: e.target.value })} />,
          <input aria-label="Weight" type="number" className="field w-24" value={p.weight} onChange={(e) => set(i, { weight: Number(e.target.value) })} />,
          <input aria-label="Marked out of" type="number" className="field w-24" value={p.maxMark} onChange={(e) => set(i, { maxMark: Number(e.target.value) })} />,
          parts.length > 1 && <button type="button" className="btn-quiet" onClick={() => setParts(parts.filter((_, j) => j !== i))}>Remove</button>,
        ] }))} />
        <button type="button" className="btn-quiet mr-2" onClick={() => setParts([...parts, { name: '', weight: 0, maxMark: 100 }])}>Add a part</button>
        {total !== 100 && <Alert>The parts add up to {total}%. They must add up to 100%.</Alert>}
      </ActionForm>
    </Panel>
  );
}

interface Exam { id: string; name: string; state: string; scheme: { name: string }; commentsDue: string | null; classes: { id: string; name: string; mine: boolean }[]; sheets: { groupId: string; name: string; teacher: string | null; size: number; state: string; returnNote: string | null }[] }
interface PublishProblems { marks: { student: string; subject: string }[]; sheets: string[]; comments: { student: string }[] }
export function ExamPage() {
  const id = useParams().id!;
  const can = useCan();
  const from = useLoad<Exam>(`/exams/${id}`);
  const [problems, setProblems] = useState<PublishProblems>();
  const some = (names: string[]) => `${names.slice(0, 8).join(', ')}${names.length > 8 ? ` and ${names.length - 8} more` : ''}`;
  return (
    <Loaded from={from}>
      {(e) => (
        <Page title={e.name} intro={`${e.scheme.name}${e.commentsDue ? `. Comments are due ${showDay(e.commentsDue)}` : ''}.`} actions={<><Badge value={e.state} />{can('results.read') && <Link className="btn-quiet" to={`/exams/${id}/results`}>Results</Link>}
          {can('exam.publish') && e.state === 'open' && <ActionButton quiet={false} confirm="Publish these results? After this, a mark can only be changed as a recorded correction." onAct={async () => {
            setProblems(undefined);
            try { await api(`/exams/${id}/publish`, 'POST'); await from.reload(); } catch (err: any) { if (err.code !== 'cannot_publish') throw err; setProblems(err.details); }
          }}>Publish</ActionButton>}</>}>
          {problems && (
            <Alert>
              <p>This can't be published yet.</p>
              <ul className="list-disc pl-5">
                {problems.marks.length > 0 && <li>Marks missing: {some(problems.marks.map((m) => `${m.student} (${m.subject})`))}</li>}
                {problems.sheets.length > 0 && <li>Not approved: {some(problems.sheets)}</li>}
                {problems.comments.length > 0 && <li>No class teacher's comment: {some(problems.comments.map((c) => c.student))}</li>}
              </ul>
            </Alert>
          )}
          {e.sheets.length > 0 && <Panel title="Marks"><Table head={['Group', 'Teacher', 'Students', 'State']} rows={e.sheets.map((s) => ({ key: s.groupId, cells: [<Link className="link" to={`/exams/${id}/marks/${s.groupId}`}>{s.name}</Link>, s.teacher ?? '–', s.size, <><Badge value={s.state} label={s.state === 'open' ? 'Entering marks' : undefined} />{s.returnNote && <span className="block text-sm text-red-800">Returned: {s.returnNote}</span>}</>] }))} /></Panel>}
          {can('comment.class', 'comment.principal') && e.classes.length > 0 && (
            <Panel title="Report cards">
              <p className="text-slate-600">Each student gets one A4 page with a space for the class teacher to sign. {e.state === 'open' && 'Until the results are published, pages are marked as drafts.'}</p>
              <Table head={['Class', '', '']} rows={e.classes.map((c) => ({ key: c.id, cells: [c.name, <Link className="btn-quiet" to={`/exams/${id}/comments/${c.id}`}>Comments</Link>, <a className="btn-quiet" target="_blank" rel="noreferrer" href={`/api/v1/exams/${id}/report-cards?classId=${c.id}`}>Print report cards</a>] }))} />
            </Panel>
          )}
        </Page>
      )}
    </Loaded>
  );
}

interface Cell { score: number | null; absence: string | null }
interface Sheet { group: { name: string }; state: string; returnNote: string | null; canEdit: boolean; canApprove: boolean; parts: { id: string; name: string; weight: number; maxMark: number }[]; students: { id: string; name: string; admissionNo: string; remark: string; marks: Record<string, Cell> }[] }
export function MarksPage() {
  const { id, groupId } = useParams();
  const path = `/exams/${id}/sheets/${groupId}`;
  const from = useLoad<Sheet>(path);
  // A new version makes a row show what was pasted. Other rows keep what is being typed in them.
  const [versions, setVersions] = useState<Record<string, number>>({});
  const savePasted = async (marks: PastedMark[]) => {
    await api(path, 'PUT', { marks, remarks: [] });
    await from.reload();
    setVersions((v) => ({ ...v, ...Object.fromEntries(marks.map((m) => [m.studentId, (v[m.studentId] ?? 0) + 1])) }));
  };
  const post = async (action: string, body?: object) => { await api(`${path}/${action}`, 'POST', body); await from.reload(); };
  return (
    <Loaded from={from}>
      {(s) => (
        <Page title={s.group.name} intro={s.canEdit ? 'Each row saves when you leave it. Type a mark, or A for absent, E for excused, N for not taking.' : undefined} actions={<><Badge value={s.state} label={s.state === 'open' ? 'Entering marks' : undefined} /><Link className="btn-quiet" to={`/exams/${id}`}>Back</Link></>}>
          {s.returnNote && <Alert>Returned for correction: {s.returnNote}</Alert>}
          <Panel>
            <div className="relative overflow-x-auto">
              <table className="w-full text-left">
                <thead><tr className="border-b border-slate-300 text-sm text-slate-600"><th className="px-2 py-2">Student</th>{s.parts.map((p) => <th key={p.id} className="px-2 py-2">{p.name}<span className="block font-normal">out of {p.maxMark}, {p.weight}%</span></th>)}<th className="px-2 py-2">Remark</th><th className="px-2 py-2"><span className="sr-only">Saved</span></th></tr></thead>
                <tbody>{s.students.map((x) => <MarkRow key={`${x.id}:${versions[x.id] ?? 0}`} student={x} sheet={s} path={path} />)}</tbody>
              </table>
            </div>
          </Panel>
          {s.canEdit && <PasteMarks parts={s.parts} load={() => api<Sheet>(path)} save={savePasted} />}
          {s.canEdit && <ActionButton quiet={false} confirm="Submit these marks for approval? You can't change them after that." onAct={() => post('submit')}>Submit for approval</ActionButton>}
          {s.canApprove && (
            <Panel title="Your decision">
              <ActionButton quiet={false} onAct={() => post('decide', { approve: true })}>Approve</ActionButton>
              <ActionForm submit="Return to the teacher" onSend={(v) => post('decide', { approve: false, note: v.note })}><Field label="What needs correcting"><input name="note" className="field" required /></Field></ActionForm>
            </Panel>
          )}
        </Page>
      )}
    </Loaded>
  );
}

const show = (cell?: Cell) => (cell?.absence ? Object.keys(letters).find((k) => letters[k] === cell.absence)! : (cell?.score?.toString() ?? ''));
function MarkRow({ student: x, sheet, path }: { student: Sheet['students'][number]; sheet: Sheet; path: string }) {
  const start = { ...Object.fromEntries(sheet.parts.map((p) => [p.id, show(x.marks[p.id])])), remark: x.remark };
  const [values, setValues] = useState<Record<string, string>>(start);
  const [saved, setSaved] = useState<Record<string, string>>(start);
  const [state, setState] = useState<'' | 'saving' | 'failed'>('');
  const dirty = Object.keys(values).some((k) => values[k] !== saved[k]);
  const wrong = sheet.parts.filter((p) => { const v = values[p.id]!.trim().toUpperCase(); return v && !letters[v] && !(Number(v) >= 0 && Number(v) <= p.maxMark); });
  async function save() {
    if (!dirty || wrong.length || state === 'saving') return;
    const sent = values;
    setState('saving');
    try {
      const marks = sheet.parts.filter((p) => sent[p.id] !== saved[p.id]).map((p) => { const v = sent[p.id]!.trim().toUpperCase(); return { studentId: x.id, partId: p.id, score: v && !letters[v] ? Number(v) : null, absence: letters[v] ?? null }; });
      await api(path, 'PUT', { marks, remarks: sent.remark !== saved.remark ? [{ studentId: x.id, text: sent.remark }] : [] });
      setSaved(sent);
      setState('');
    } catch { setState('failed'); }
  }
  const down = (e: React.KeyboardEvent<HTMLInputElement>, column: string) => {
    if (e.key !== 'Enter' && e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const all = [...e.currentTarget.closest('tbody')!.querySelectorAll<HTMLInputElement>(`input[data-column="${column}"]`)];
    all[all.indexOf(e.currentTarget) + (e.key === 'ArrowUp' ? -1 : 1)]?.focus();
  };
  return (
    <tr className="border-b border-slate-100" onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) void save(); }}>
      <td className="px-2 py-1.5">{x.name}<span className="block text-sm text-slate-600">{x.admissionNo}</span></td>
      {sheet.parts.map((p) => <td key={p.id} className="px-2 py-1.5"><input data-column={p.id} aria-label={`${p.name}, ${x.name}`} aria-invalid={wrong.includes(p)} className={`field w-20 ${wrong.includes(p) ? 'border-red-600 bg-red-50' : ''}`} inputMode="text" autoComplete="off" disabled={!sheet.canEdit} value={values[p.id]} onKeyDown={(e) => down(e, p.id)} onChange={(e) => setValues({ ...values, [p.id]: e.target.value })} /></td>)}
      <td className="px-2 py-1.5"><input data-column="remark" aria-label={`Remark, ${x.name}`} className="field min-w-44" maxLength={120} disabled={!sheet.canEdit} value={values.remark} onKeyDown={(e) => down(e, 'remark')} onChange={(e) => setValues({ ...values, remark: e.target.value })} /></td>
      <td className="px-2 py-1.5 text-sm whitespace-nowrap" aria-live="polite">{wrong.length ? <span className="text-red-800">Check the mark</span> : state === 'failed' ? <button className="link text-red-800" onClick={() => void save()}>Not saved. Try again</button> : state === 'saving' ? 'Saving' : dirty ? 'Not saved yet' : sheet.canEdit && Object.values(saved).some(Boolean) ? 'Saved' : ''}</td>
    </tr>
  );
}

interface Preview extends PastedMarks { changes: string[] }
function PasteMarks({ parts, load, save }: { parts: Sheet['parts']; load: () => Promise<Sheet>; save: (marks: PastedMark[]) => Promise<void> }) {
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<Preview>();
  const [done, setDone] = useState('');
  async function check() {
    setDone('');
    // Compare with what is saved now, not with what this page first loaded.
    const { students } = await load();
    const read = readPastedMarks(text, parts, students);
    const changes = read.marks.flatMap((m) => {
      const student = students.find((s) => s.id === m.studentId)!;
      const before = show(student.marks[m.partId]);
      const after = show(m);
      return before && before !== after ? [`${student.name}, ${parts.find((p) => p.id === m.partId)!.name}: ${before} becomes ${after}`] : [];
    });
    setPreview({ ...read, changes });
  }
  const people = new Set(preview?.marks.map((m) => m.studentId)).size;
  return (
    <Panel>
      <details>
        <summary className="link cursor-pointer">Paste marks from a spreadsheet</summary>
        <div className="mt-4 space-y-4">
          <p className="text-slate-600">In Excel or Google Sheets, copy the admission numbers and marks, with their headings if you can: <strong>{['Admission no.', ...parts.map((p) => p.name)].join(', ')}</strong>. Other columns are skipped. A, E and N work here too, and an empty cell leaves the mark as it is.</p>
          <Field label="Pasted cells"><textarea rows={6} className="field font-mono text-sm" value={text} onChange={(e) => { setText(e.target.value); setPreview(undefined); setDone(''); }} /></Field>
          <ActionButton disabled={!text.trim()} onAct={check}>Check</ActionButton>
          {preview && preview.problems.length > 0 && <Alert><p>Nothing has been saved. Correct these in your spreadsheet and paste again.</p><ul className="list-disc pl-5">{preview.problems.map((p, i) => <li key={i}>{p}</li>)}</ul></Alert>}
          {preview && preview.problems.length === 0 && (
            <div className="space-y-3">
              <p><strong>{preview.marks.length} marks for {people} {people === 1 ? 'student' : 'students'}.</strong> Nothing is saved yet.</p>
              {preview.changes.length > 0 && <div><p className="font-semibold">These marks will change:</p><ul className="list-disc pl-5">{preview.changes.map((c) => <li key={c}>{c}</li>)}</ul></div>}
              {preview.missing.length > 0 && <p>Not in what you pasted: {preview.missing.join(', ')}.</p>}
              {preview.ignored.length > 0 && <p className="text-slate-600">Columns skipped: {preview.ignored.join(', ')}.</p>}
              <ActionButton quiet={false} onAct={async () => { await save(preview.marks); setDone(`${preview.marks.length} marks saved.`); setText(''); setPreview(undefined); }}>Save these marks</ActionButton>
            </div>
          )}
          {done && <Alert good>{done}</Alert>}
        </div>
      </details>
    </Panel>
  );
}

interface CommentRow { studentId: string; name: string; admissionNo: string; mean: number | null; subjects: { subject: string; percent: number | null; grade: string | null }[]; activities: { name: string; role: string }[]; text: string; ready: boolean; principal: string; returnNote: string | null }
export function CommentsPage() {
  const { id, classId } = useParams();
  const can = useCan();
  const exam = useLoad<Exam>(`/exams/${id}`);
  const from = useLoad<CommentRow[]>(`/exams/${id}/comments?classId=${classId}`);
  const mine = exam.data?.classes.find((c) => c.id === classId)?.mine ?? false;
  const open = exam.data?.state === 'open';
  return (
    <Page title="Report comments" intro="Report cards are widely seen, so leave out health, family and discipline matters." actions={<Link className="btn-quiet" to={`/exams/${id}`}>Back</Link>}>
      <Loaded from={from}>
        {(rows) => (
          <>
            <p>{rows.filter((r) => r.ready).length} of {rows.length} ready{rows.some((r) => !r.ready) && `. Still waiting: ${rows.filter((r) => !r.ready).map((r) => r.name).join(', ')}`}.</p>
            {rows.map((r) => (
              <Panel key={r.studentId} title={`${r.name}, ${r.admissionNo}`} actions={<Badge value={r.ready ? 'approved' : 'pending'} label={r.ready ? 'Ready' : 'Not ready'} />}>
                <p className="text-sm">Average {pct(r.mean)}. {r.subjects.map((s) => `${s.subject} ${pct(s.percent)}${s.grade ? ` (${s.grade})` : ''}`).join(', ')}. Activities: {r.activities.map((a) => [a.name, a.role].filter(Boolean).join(', ')).join('; ') || 'none recorded'}.</p>
                {r.returnNote && <Alert>The principal returned this: {r.returnNote}</Alert>}
                {mine && open ? <CommentForm row={r} save={async (text, ready) => { await api(`/exams/${id}/comments/${r.studentId}`, 'PUT', { text, ready }); await from.reload(); }} /> : <p><strong>Class teacher:</strong> {r.text || 'Nothing yet.'}</p>}
                {can('comment.principal') && open ? (
                  <ActionForm keep submit="Save" done="Saved." onSend={async (v) => { await api(`/exams/${id}/principal-comments/${r.studentId}`, 'PUT', { text: v.text, returnNote: v.returnNote || null }); await from.reload(); }}>
                    <Field label="Principal's comment"><textarea name="text" rows={2} maxLength={600} className="field" defaultValue={r.principal} /></Field>
                    {r.ready && <Field label="Or return the class teacher's comment, saying why"><input name="returnNote" className="field" /></Field>}
                  </ActionForm>
                ) : r.principal && <p><strong>Principal:</strong> {r.principal}</p>}
              </Panel>
            ))}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function CommentForm({ row, save }: { row: CommentRow; save: (text: string, ready: boolean) => Promise<void> }) {
  const [text, setText] = useState(row.text);
  return (
    <div className="space-y-3">
      <Field label="Your comment" help={`${text.length} of 600 characters.`}><textarea rows={3} maxLength={600} className="field" value={text} onChange={(e) => setText(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2"><ActionButton onAct={() => save(text, false)}>Save draft</ActionButton><ActionButton quiet={false} disabled={!text.trim()} onAct={() => save(text, true)}>Ready</ActionButton></div>
    </div>
  );
}

interface Result { studentId: string; name: string; admissionNo: string; className: string | null; mean: number | null; meanGrade: string | null; overall: { label?: string; points?: number | null; reason?: string } | null; version: number; subjects: { subjectId: string; subject: string; percent: number | null; grade: string | null; state: string }[] }
interface Stat { students: number; mean: number | null; subjects: { subject: string; count: number; mean: number | null; highest: number | null; lowest: number | null; grades: { label: string; count: number }[] }[] }
export function ResultsPage() {
  const id = useParams().id!;
  const can = useCan();
  const [params, setParams] = useSearchParams();
  const structure = useStructure();
  const exam = useLoad<Exam>(`/exams/${id}`);
  const classId = params.get('classId') ?? '';
  const from = useLoad<Result[]>(`/exams/${id}/results${classId ? `?classId=${classId}` : ''}`);
  const summary = useLoad<{ bands: string[]; stream: Stat; classes: (Stat & { name: string })[] }>(`/exams/${id}/summary`);
  const stream = structure.data?.streams.find((s) => exam.data?.sheets.some((x) => s.groups.some((g) => g.id === x.groupId)));
  return (
    <Page title={exam.data ? `${exam.data.name}: results` : 'Results'} actions={<><a className="btn-quiet" href={`/api/v1/exams/${id}/results.csv${classId ? `?classId=${classId}` : ''}`}>Download for Excel</a><Link className="btn-quiet" to={`/exams/${id}`}>Back</Link></>}>
      <Loaded from={summary}>
        {(s) => (
          <Panel title="Each subject">
            <p className="text-slate-600">Averages count every student once, so a small class doesn't weigh as much as a big one.</p>
            <Table head={['Subject', 'Students', 'Average', ...s.classes.map((c) => c.name), 'Highest', 'Lowest', ...s.bands]} rows={s.stream.subjects.map((x) => ({ key: x.subject, cells: [x.subject, x.count, <strong>{pct(x.mean)}</strong>, ...s.classes.map((c) => pct(c.subjects.find((y) => y.subject === x.subject)?.mean)), pct(x.highest), pct(x.lowest), ...x.grades.map((g) => g.count)] }))} />
          </Panel>
        )}
      </Loaded>
      <Panel title="Each student">
        {stream && <Field label="Class" className="max-w-xs"><select className="field" value={classId} onChange={(e) => setParams(e.target.value ? { classId: e.target.value } : {})}><Options blank="Whole stream" items={stream.classes.map((c) => ({ id: c.id, name: `${stream.name} ${c.name}` }))} /></select></Field>}
        <Loaded from={from}>
          {(rows) => {
            const subjects = [...new Map(rows.flatMap((r) => r.subjects.map((s) => [s.subject, s.subject]))).values()].sort();
            return <Table head={['Student', ...subjects, 'Average', '']} rows={rows.map((r) => ({ key: r.studentId, cells: [
              <span><Link className="link" to={`/students/${r.studentId}`}>{r.name}</Link><span className="block text-sm text-slate-600">{r.className}{r.version > 1 && `, version ${r.version}`}</span></span>,
              ...subjects.map((name) => { const s = r.subjects.find((x) => x.subject === name); return !s ? '–' : s.state === 'incomplete' ? <Badge value="pending" label="Missing" /> : s.state === 'excused' ? 'Excused' : <span className="whitespace-nowrap">{pct(s.percent)} <strong>{s.grade}</strong></span>; }),
              <strong>{pct(r.mean)} {r.overall?.label ?? r.meanGrade}</strong>,
              can('report.print') && <a className="link" target="_blank" rel="noreferrer" href={`/api/v1/exams/${id}/report-cards?studentId=${r.studentId}`}>Report card</a>,
            ] }))} />;
          }}
        </Loaded>
      </Panel>
      {can('marks.approve') && exam.data?.state === 'published' && from.data && <Correction exam={id} results={from.data} reload={from.reload} />}
    </Page>
  );
}

function Correction({ exam, results, reload }: { exam: string; results: Result[]; reload: () => Promise<void> }) {
  const [student, setStudent] = useState('');
  const details = useLoad<{ parts: { id: string; name: string; maxMark: number }[] }>(`/exams/${exam}`);
  return (
    <Panel title="Correct a published mark">
      <p className="text-slate-600">This makes a new version of the student's report card. The old one is kept.</p>
      <ActionForm submit="Save the correction" done="Corrected. Print the new report card." onSend={async (v) => { await api(`/exams/${exam}/corrections`, 'POST', { studentId: student, subjectId: v.subjectId, partId: v.partId, score: Number(v.score), absence: null, reason: v.reason }); await reload(); }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Student"><select className="field" required value={student} onChange={(e) => setStudent(e.target.value)}><Options blank="Choose" items={results.map((r) => ({ id: r.studentId, name: `${r.name}, ${r.admissionNo}` }))} /></select></Field>
          <Field label="Subject"><select name="subjectId" className="field" required><Options items={results.find((r) => r.studentId === student)?.subjects.map((s) => ({ id: s.subjectId, name: s.subject })) ?? []} /></select></Field>
          <Field label="Part"><select name="partId" className="field" required><Options items={details.data?.parts.map((p) => ({ id: p.id, name: `${p.name}, out of ${p.maxMark}` })) ?? []} /></select></Field>
          <Field label="Correct mark"><input name="score" type="number" min={0} step="0.01" className="field" required /></Field>
        </div>
        <Field label="Reason"><input name="reason" className="field" minLength={3} required /></Field>
      </ActionForm>
    </Panel>
  );
}
