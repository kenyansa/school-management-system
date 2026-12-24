import { useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { conditions, formatKes } from '@school/shared';
import { api, useLoad } from './api.ts';
import { useCan, useStructure, type StudentSummary } from './session.tsx';
import { StudentLink } from './pages-students.tsx';
import { ActionButton, ActionForm, Alert, Badge, Field, Loaded, Options, Page, Panel, showDay, Table, words } from './ui.tsx';

interface Loan { id: string; kind: string; title: string; number: string; issuedOn: string; dueOn: string; overdue: boolean; renewals: number; outcome: string | null }
interface Desk { student: StudentSummary; loans: Loan[]; limit: number; dueOn: string }

const conditionOptions = <Options items={conditions.map((c) => ({ id: c, name: words(c) }))} />;

/** Takes any lent item back by its number. The copy decides whose loan it closes. */
export function ReturnBox({ onDone }: { onDone?: () => unknown }) {
  const [result, setResult] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return (
    <Panel title="Take something back">
      <ActionForm submit="Return" onSend={async (v) => {
        setResult('');
        const r = await api<{ student: StudentSummary; title: string; charged: number }>('/returns', 'POST', { copyNumber: v.copyNumber, condition: v.condition, charge: v.charge === 'on' });
        setResult(`${r.title} returned for ${r.student.name}, ${r.student.admissionNo}.${r.charged ? ` Charged ${formatKes(r.charged)}.` : ''}`);
        input.current?.focus();
        await onDone?.();
      }}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Copy number"><input ref={input} name="copyNumber" className="field uppercase" autoComplete="off" placeholder="ENG-0012" required /></Field>
          <Field label="Condition"><select name="condition" className="field" defaultValue="good">{conditionOptions}</select></Field>
        </div>
        <label className="flex items-center gap-2"><input type="checkbox" name="charge" className="size-5" /> Charge for damage, if damaged</label>
      </ActionForm>
      {result && <Alert good>{result}</Alert>}
    </Panel>
  );
}

export function LoanActions({ loan, reload }: { loan: Loan; reload: () => Promise<void> }) {
  const act = async (path: string, body: object = {}) => { await api(`/loans/${loan.id}/${path}`, 'POST', body); await reload(); };
  return (
    <div className="flex flex-wrap gap-2">
      {loan.outcome === 'lost' ? (
        <><ActionButton onAct={() => act('found', { condition: 'good' })}>Found</ActionButton><ActionButton confirm="Did the family bring a new copy of the same title?" onAct={() => act('replaced')}>Replaced</ActionButton></>
      ) : (
        <>{loan.kind === 'library' && <ActionButton onAct={() => act('renew')}>Renew</ActionButton>}<ActionButton confirm={`Record ${loan.title} (${loan.number}) as lost? The student is charged its full price.`} onAct={() => act('lost', { note: 'Reported lost' })}>Lost</ActionButton></>
      )}
    </div>
  );
}

export function LibraryPage() {
  const [desk, setDesk] = useState<Desk>();
  const [needsReason, setNeedsReason] = useState(false);
  const copy = useRef<HTMLInputElement>(null);
  const load = async (admissionNo: string) => setDesk(await api<Desk>(`/library/desk?admissionNo=${encodeURIComponent(admissionNo)}`));
  return (
    <Page title="Library desk" actions={<Link className="btn-quiet" to="/loans?kind=library&overdue=1">Overdue books</Link>}>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Panel title="Lend a book">
          <ActionForm submit="Find student" onSend={async (v) => { setNeedsReason(false); await load(v.admissionNo!); setTimeout(() => copy.current?.focus()); }}>
            <Field label="Admission number"><input name="admissionNo" className="field uppercase" autoComplete="off" autoFocus required /></Field>
          </ActionForm>
          {desk && (
            <div className="space-y-4 border-t border-slate-200 pt-4">
              <p className="flex items-start justify-between gap-2"><StudentLink student={desk.student} /><Badge value={desk.student.status} /></p>
              <Table head={['Book', 'Due', '']} rows={desk.loans.map((l) => ({ key: l.id, cells: [`${l.title} (${l.number})`, <>{showDay(l.dueOn)} {l.overdue && <Badge value="overdue" />}</>, <LoanActions loan={l} reload={() => load(desk.student.admissionNo)} />] }))} empty="Nothing on loan." />
              <ActionForm submit="Lend" done="Lent." onSend={async (v) => {
                try {
                  await api('/library/loans', 'POST', { studentId: desk.student.id, copyNumber: v.copyNumber, overrideReason: v.overrideReason });
                } catch (err) { setNeedsReason(true); throw err; }
                setNeedsReason(false);
                await load(desk.student.admissionNo);
              }}>
                <Field label="Copy number" help={`Due back ${showDay(desk.dueOn)}. ${desk.loans.length} of ${desk.limit} books used.`}><input ref={copy} name="copyNumber" className="field uppercase" autoComplete="off" required /></Field>
                {needsReason && <Field label="Reason to lend anyway"><input name="overrideReason" className="field" /></Field>}
              </ActionForm>
            </div>
          )}
        </Panel>
        <ReturnBox onDone={() => desk && load(desk.student.admissionNo)} />
      </div>
    </Page>
  );
}

export function LoansPage() {
  const query = new URLSearchParams(location.search);
  const [view, setView] = useState(query.get('lost') ? 'lost' : query.get('overdue') ? 'overdue' : 'out');
  const filter = view === 'lost' ? 'lost=1' : view === 'overdue' ? 'overdue=1' : '';
  const from = useLoad<(Loan & { student: StudentSummary })[]>(`/loans?${filter}`);
  return (
    <Page title="On loan" actions={<a className="btn-quiet" href={`/api/v1/loans.csv?${filter}`}>Download for Excel</a>}>
      <Panel>
        <Field label="Show" className="max-w-xs"><select className="field" value={view} onChange={(e) => setView(e.target.value)}><Options items={[{ id: 'out', name: 'Everything on loan' }, { id: 'overdue', name: 'Overdue' }, { id: 'lost', name: 'Lost' }]} /></select></Field>
        <Loaded from={from}>{(loans) => <Table head={['Student', 'Item', 'Due', '']} rows={loans.map((l) => ({ key: l.id, cells: [<StudentLink student={l.student} />, `${l.title} (${l.number})`, <>{showDay(l.dueOn)} {l.overdue && <Badge value="overdue" />}</>, <LoanActions loan={l} reload={from.reload} />] }))} empty="Nothing to show." />}</Loaded>
      </Panel>
    </Page>
  );
}

interface TitleRow { id: string; kind: string; name: string; author: string | null; price: number | null; subject: string | null; copies: Record<string, number>; canEdit: boolean }
export function TitlesPage() {
  const can = useCan();
  const from = useLoad<TitleRow[]>('/titles');
  const structure = useStructure();
  const [made, setMade] = useState<{ text: string; labels: string }>();
  return (
    <Page title="Books and items" intro="Every title the school lends, with its copies and replacement price. Dictionaries and calculators belong here too.">
      {can('item.manage') && (
        <Panel title="Add a title">
          <ActionForm submit="Add title" done="Added. Now add its copies below." onSend={async (v) => { await api('/titles', 'POST', { ...v, subjectId: v.subjectId || null, price: v.price ? Number(v.price) : null }); await from.reload(); }}>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Title"><input name="name" className="field" required /></Field>
              <Field label="Author"><input name="author" className="field" /></Field>
              <Field label="Kind"><select name="kind" className="field"><Options items={[...(can('textbook.lend') ? [{ id: 'textbook', name: 'Given out by a department' }] : []), ...(can('library.lend') ? [{ id: 'library', name: 'Library' }] : [])]} /></select></Field>
              <Field label="Subject"><select name="subjectId" className="field"><Options blank="None" items={structure.data?.subjects ?? []} /></select></Field>
              <Field label="Replacement price, KES" help="Charged when a copy is lost."><input name="price" type="number" min={1} className="field" /></Field>
            </div>
          </ActionForm>
        </Panel>
      )}
      <Panel title="Titles">
        {made && <Alert good>{made.text} <a className="underline" target="_blank" rel="noreferrer" href={made.labels}>Print these labels</a></Alert>}
        <Loaded from={from}>
          {(titles) => <Table head={['Title', 'Price', 'Available', 'On loan', 'Lost', '']} rows={titles.map((t) => ({ key: t.id, cells: [
            <span>{t.name}<span className="block text-sm text-slate-600">{t.subject ?? words(t.kind)}{t.author && ` · ${t.author}`}</span></span>,
            t.price ? formatKes(t.price) : <Badge value="failed" label="No price" />, t.copies.available ?? 0, t.copies.on_loan ?? 0, t.copies.lost ?? 0,
            t.canEdit && (
              <details><summary className="link cursor-pointer">Change</summary>
                <ActionForm className="mt-2 space-y-2" submit="Add copies" onSend={async (v) => { const { numbers } = await api<{ numbers: string[] }>(`/titles/${t.id}/copies`, 'POST', { count: Number(v.count) }); setMade({ text: `Added ${numbers.length} copies of ${t.name}: ${numbers[0]} to ${numbers.at(-1)}. Write each number inside its copy, or print labels.`, labels: `/api/v1/titles/${t.id}/labels?from=${numbers[0]}&to=${numbers.at(-1)}` }); await from.reload(); }}><Field label="New copies"><input name="count" type="number" min={1} max={500} className="field" required /></Field></ActionForm>
                <ActionForm className="mt-4 space-y-2" submit="Save price" onSend={async (v) => { await api(`/titles/${t.id}`, 'PATCH', { price: Number(v.price) }); await from.reload(); }}><Field label="Price, KES"><input name="price" type="number" min={1} defaultValue={t.price ?? ''} className="field" required /></Field></ActionForm>
                {Object.keys(t.copies).length > 0 && <p className="mt-4"><a className="link" target="_blank" rel="noreferrer" href={`/api/v1/titles/${t.id}/labels`}>Print all barcode labels</a><span className="block text-sm text-slate-600">24 to an A4 sheet, 70 by 37 mm. Print at 100% size.</span></p>}
              </details>
            ),
          ] }))} />}
        </Loaded>
      </Panel>
    </Page>
  );
}

interface Group { id: string; name: string; subject: string; teacher: string | null; year: number; size: number; mine: boolean }
export function TextbooksPage() {
  const from = useLoad<Group[]>('/groups');
  return (
    <Page title="Textbooks" intro="Choose a group to give out books, or take a book back by its number." actions={<Link className="btn-quiet" to="/loans">All on loan</Link>}>
      <ReturnBox />
      <Panel title="Groups"><Loaded from={from}>{(groups) => <Table head={['Group', 'Year', 'Students', 'Teacher']} rows={groups.map((g) => ({ key: g.id, cells: [<Link className="link" to={`/textbooks/${g.id}`}>{g.name}</Link>, g.year, g.size, g.teacher ?? '–'] }))} empty="No groups are assigned to you yet." />}</Loaded></Panel>
    </Page>
  );
}

interface GroupBooks { group: Group; dueOn: string; titles: { id: string; name: string; available: string[] }[]; students: (StudentSummary & { loans: (Loan & { titleId: string })[] })[] }
export function GroupBooksPage() {
  const id = useParams().id!;
  const from = useLoad<GroupBooks>(`/groups/${id}/books`);
  return <Loaded from={from}>{(data) => <Page title={`${data.group.name}: books`} actions={<a className="btn-quiet" target="_blank" rel="noreferrer" href={`/api/v1/groups/${id}/book-list`}>Print list to sign</a>}><IssueSheet key={data.titles.map((t) => t.available.length).join()} data={data} reload={from.reload} /><ReturnBox onDone={from.reload} /></Page>}</Loaded>;
}

function IssueSheet({ data, reload }: { data: GroupBooks; reload: () => Promise<void> }) {
  const [titleId, setTitleId] = useState(data.titles[0]?.id ?? '');
  const [numbers, setNumbers] = useState<Record<string, string>>({});
  const [clashes, setClashes] = useState<Record<string, string>>({});
  const [done, setDone] = useState('');
  const title = data.titles.find((t) => t.id === titleId);
  if (!title) return <Alert>No textbook titles for this subject yet. The head of department adds them under Books and items.</Alert>;
  const without = data.students.filter((s) => !s.loans.some((l) => l.titleId === titleId));
  const filled = Object.entries(numbers).filter(([, n]) => n.trim());
  return (
    <Panel title="Give out books">
      <Field label="Title" help={`${title.available.length} copies available. Due back ${showDay(data.dueOn)}.`} className="max-w-md"><select className="field" value={titleId} onChange={(e) => { setTitleId(e.target.value); setNumbers({}); setClashes({}); }}><Options items={data.titles} /></select></Field>
      <button className="btn-quiet" disabled={!without.length || !title.available.length} onClick={() => setNumbers(Object.fromEntries(without.slice(0, title.available.length).map((s, i) => [s.id, title.available[i]!])))}>Fill in the next available numbers</button>
      <form className="space-y-4" onSubmit={(e) => e.preventDefault()}>
        <Table head={['Student', 'Has now', 'Copy number']} rows={data.students.map((s) => ({ key: s.id, cells: [
          <StudentLink student={s} />,
          s.loans.map((l) => <span key={l.id} className="block">{l.title} ({l.number})</span>),
          without.includes(s) ? <span><input aria-label={`Copy number for ${s.name}`} aria-invalid={Boolean(clashes[s.id])} className="field min-w-36 uppercase" value={numbers[s.id] ?? ''} autoComplete="off"
            onChange={(e) => setNumbers({ ...numbers, [s.id]: e.target.value })}
            onKeyDown={(e) => { if (e.key !== 'Enter') return; e.preventDefault(); const all = [...e.currentTarget.form!.querySelectorAll('input')]; all[all.indexOf(e.currentTarget) + 1]?.focus(); }} />
            {clashes[s.id] && <span role="alert" className="mt-1 block text-sm font-medium text-red-800">{clashes[s.id]}</span>}</span> : s.loans.filter((l) => l.titleId === titleId).map((l) => <LoanActions key={l.id} loan={l} reload={reload} />),
        ] }))} />
        {done && <Alert good>{done}</Alert>}
        {Object.keys(clashes).length > 0 && <Alert>Nothing was saved. Correct the marked numbers and try again.</Alert>}
        <ActionButton quiet={false} disabled={!filled.length} onAct={async () => {
          setClashes({});
          try {
            const { issued } = await api<{ issued: number }>(`/groups/${data.group.id}/issue`, 'POST', { titleId, items: filled.map(([studentId, copyNumber]) => ({ studentId, copyNumber })) });
            setNumbers({});
            setDone(`${issued} ${issued === 1 ? 'book' : 'books'} given out.`);
            await reload();
          } catch (err: any) {
            if (err.code !== 'issue_clashes') throw err;
            setClashes(Object.fromEntries(err.details.map((c: { studentId: string; problem: string }) => [c.studentId, c.problem])));
          }
        }}>Give out {filled.length === 1 ? '1 book' : `${filled.length || ''} books`}</ActionButton>
      </form>
    </Panel>
  );
}
