import { useState } from 'react';
import { presets, rangeProblem, roles, type Band, type OverallRule, type Scheme, type StaffMember, type Total } from '@school/shared';
import { api, RequestError, useLoad } from './api.ts';
import { useMe, useStructure, type Structure, type StudentSummary } from './session.tsx';
import { ActionButton, ActionForm, Alert, Badge, Field, Loaded, Options, Page, Panel, Table, words } from './ui.tsx';

const TermDates = ({ year }: { year: number }) => (
  <div className="space-y-3">
    {[1, 2, 3].map((n) => (
      <fieldset key={n} className="grid gap-3 sm:grid-cols-2">
        <legend className="font-semibold">Term {n}, {year}</legend>
        <Field label="Opens"><input name={`from${n}`} type="date" className="field" required /></Field>
        <Field label="Closes"><input name={`to${n}`} type="date" className="field" required /></Field>
      </fieldset>
    ))}
  </div>
);
const termsFrom = (v: Record<string, string>) => [1, 2, 3].map((n) => ({ startsOn: v[`from${n}`], endsOn: v[`to${n}`] }));

export function SetupPage() {
  const from = useStructure();
  const save = async (path: string, method: string, body: object) => {
    await api(path, method, body);
    await from.reload();
  };
  return (
    <Page title="School setup" intro="Set these up in order: the year, departments, subjects, streams, classes, then who teaches what.">
      <Loaded from={from}>{(s) => <Setup s={s} save={save} />}</Loaded>
    </Page>
  );
}

function Setup({ s, save }: { s: Structure; save: (path: string, method: string, body: object) => Promise<void> }) {
  const year = s.years.find((y) => y.current);
  const thisYear = new Date().getFullYear();
  const [members, setMembers] = useState<{ id: string; name: string; classIds: string[] }>();
  if (!year) {
    return (
      <Panel title="First academic year">
        <ActionForm submit="Create the year" onSend={(v) => save('/years', 'POST', { year: Number(v.year), terms: termsFrom(v) })}>
          <Field label="Year"><input name="year" type="number" className="field" defaultValue={thisYear} required /></Field>
          <TermDates year={thisYear} />
        </ActionForm>
      </Panel>
    );
  }
  const teacher = (id: string | null, path: string, field: string) => (
    <select aria-label="Teacher" className="field min-w-40" value={id ?? ''} onChange={(e) => void save(path, 'PATCH', { [field]: e.target.value || null }).catch(() => alert('That was not saved. Reload and try again.'))}>
      <Options blank="Nobody yet" items={s.teachers} />
    </select>
  );
  return (
    <>
      <Panel title={`Departments and subjects`}>
        <Table head={['Department', 'Head']} rows={s.departments.map((d) => ({ key: d.id, cells: [d.name, teacher(d.headId, `/departments/${d.id}`, 'headId')] }))} />
        <Table head={['Subject', 'Code', 'Department', 'Lends books']} rows={s.subjects.map((x) => ({ key: x.id, cells: [x.name, x.code, s.departments.find((d) => d.id === x.departmentId)?.name, x.lendsItems ? 'Yes' : 'No'] }))} />
        <div className="grid gap-5 lg:grid-cols-2">
          <details><summary className="link cursor-pointer">Add a department</summary>
            <ActionForm className="mt-3 space-y-4" submit="Add department" onSend={(v) => save('/departments', 'POST', { name: v.name })}>
              <Field label="Name"><input name="name" className="field" placeholder="Languages" required /></Field>
            </ActionForm>
          </details>
          <details><summary className="link cursor-pointer">Add a subject</summary>
            <ActionForm className="mt-3 space-y-4" submit="Add subject" onSend={({ lendsItems, ...v }) => save('/subjects', 'POST', { ...v, lendsItems: lendsItems === 'on' })}>
              <Field label="Name"><input name="name" className="field" placeholder="English" required /></Field>
              <Field label="Code" help="Two to six letters. It starts each textbook's number."><input name="code" className="field" placeholder="ENG" required /></Field>
              <Field label="Department"><select name="departmentId" className="field" required><Options items={s.departments} /></select></Field>
              <Field label="For overall grades, this counts as"><select name="kind" className="field"><Options items={[{ id: 'other', name: 'An ordinary subject' }, { id: 'mathematics', name: 'Mathematics' }, { id: 'language', name: 'A language' }]} /></select></Field>
              <label className="flex items-center gap-2"><input type="checkbox" name="lendsItems" defaultChecked className="size-5" /> Gives out books or items</label>
            </ActionForm>
          </details>
        </div>
      </Panel>
      {s.streams.map((x) => (
        <Panel key={x.id} title={`${x.name}, ${year.year}${x.final ? ' (final year)' : ''}`}>
          <Table head={['Class', 'Students', 'Class teacher']} rows={x.classes.map((c) => ({ key: c.id, cells: [`${x.name} ${c.name}`, c.size, teacher(c.classTeacherId, `/classes/${c.id}`, 'classTeacherId')] }))} empty="No classes yet." />
          <Table head={['Subject group', 'Students', 'Teacher', '']} rows={x.groups.map((g) => ({ key: g.id, cells: [g.name, g.size, teacher(g.teacherId, `/groups/${g.id}`, 'teacherId'), g.classId ? 'Whole class' : <button className="btn-quiet" onClick={() => setMembers({ id: g.id, name: g.name, classIds: x.classes.map((c) => c.id) })}>Choose students</button>] }))} empty="No subject groups yet." />
          {members && x.groups.some((g) => g.id === members.id) && <Members key={members.id} group={members} save={save} close={() => setMembers(undefined)} />}
          <div className="grid gap-5 lg:grid-cols-2">
            <details><summary className="link cursor-pointer">Add a class</summary>
              <ActionForm className="mt-3 space-y-4" submit="Add class" onSend={(v) => save('/classes', 'POST', { ...v, streamId: x.id })}>
                <Field label="Name" help={`Only the last part: "East" becomes "${x.name} East".`}><input name="name" className="field" required /></Field>
              </ActionForm>
            </details>
            <details><summary className="link cursor-pointer">Add a subject group</summary>
              <ActionForm className="mt-3 space-y-4" submit="Add group" onSend={(v) => save('/groups', 'POST', { streamId: x.id, subjectId: v.subjectId, teacherId: v.teacherId || null, classId: v.classId || null, name: v.name || undefined })}>
                <Field label="Subject"><select name="subjectId" className="field" required><Options items={s.subjects} /></select></Field>
                <Field label="Who takes it"><select name="classId" className="field"><Options blank="Chosen students (an elective)" items={x.classes.map((c) => ({ id: c.id, name: `All of ${x.name} ${c.name}` }))} /></select></Field>
                <Field label="Group name" help="Needed for an elective, such as Grade 10 Business."><input name="name" className="field" /></Field>
                <Field label="Teacher"><select name="teacherId" className="field"><Options blank="Nobody yet" items={s.teachers} /></select></Field>
              </ActionForm>
            </details>
          </div>
        </Panel>
      ))}
      <Panel title="Add a stream">
        <ActionForm submit="Add stream" onSend={(v) => save('/streams', 'POST', { name: v.name, level: Number(v.level), final: v.final === 'on' })}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><input name="name" className="field" placeholder="Grade 10" required /></Field>
            <Field label="Level" help="A number for the order: 10, 11, 12. Use 12 for Form 4."><input name="level" type="number" min={1} max={13} className="field" required /></Field>
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" name="final" className="size-5" /> Students finish school after this stream</label>
        </ActionForm>
      </Panel>
      {s.streams.length > 0 && <Promote year={year.year + 1} s={s} save={save} />}
    </>
  );
}

function Members({ group, save, close }: { group: { id: string; name: string; classIds: string[] }; save: (path: string, method: string, body: object) => Promise<void>; close: () => void }) {
  const from = useLoad<{ students: (StudentSummary & { member: boolean })[] }>(`/groups/${group.id}/candidates`);
  return (
    <div className="rounded-lg bg-slate-50 p-4">
      <h3 className="mb-3">Students in {group.name}</h3>
      <Loaded from={from}>
        {({ students }) => (
          <ActionForm submit="Save students" onSend={async (_, form) => { await save(`/groups/${group.id}/members`, 'PUT', { studentIds: form.getAll('student') }); close(); }}>
            <div className="grid max-h-96 gap-1 overflow-y-auto sm:grid-cols-2">
              {students.map((x) => <label key={x.id} className="flex min-h-9 items-center gap-2"><input type="checkbox" name="student" value={x.id} defaultChecked={x.member} className="size-5" /> {x.name} <span className="text-sm text-slate-600">{x.admissionNo}, {x.class}</span></label>)}
            </div>
          </ActionForm>
        )}
      </Loaded>
    </div>
  );
}

function Promote({ year, s, save }: { year: number; s: Structure; save: (path: string, method: string, body: object) => Promise<void> }) {
  return (
    <Panel title={`Start ${year}`}>
      <details>
        <summary className="link cursor-pointer">Move everyone up to the new year</summary>
        <div className="mt-3 space-y-4">
          <p>Each class moves up with its class teacher and subject teachers. Final-year students finish. An empty {s.streams[0]!.name} is made for new students. Do this once, after all exams are published.</p>
          <ActionForm submit={`Start ${year}`} done={`${year} has started.`} onSend={async (v) => {
            const wanted = v.repeat!.split(/[\s,]+/).filter(Boolean);
            const repeat = await Promise.all(wanted.map(async (no) => {
              const { students } = await api<{ students: StudentSummary[] }>(`/students?q=${encodeURIComponent(no)}`);
              const found = students.find((x) => x.admissionNo === no.toUpperCase());
              if (!found) throw new RequestError('student_not_found');
              return found.id;
            }));
            if (window.confirm(`Start ${year}? This moves every student and can't be undone.`)) await save('/years/promote', 'POST', { year, terms: termsFrom(v), repeat });
          }}>
            <TermDates year={year} />
            <Field label="Repeating the year" help="Admission numbers, separated by commas. Leave empty if nobody repeats."><input name="repeat" className="field" /></Field>
          </ActionForm>
        </div>
      </details>
    </Panel>
  );
}

const roleHelp: Record<string, string> = { admin: 'accounts, students and setup', principal: 'approves and publishes', librarian: 'library desk', finance: 'payments', clearance: 'clearance office and certificates' };
const RoleBoxes = ({ chosen = [] }: { chosen?: string[] }) => (
  <fieldset className="space-y-1">
    <legend className="font-semibold">Extra roles</legend>
    <p className="text-sm text-slate-600">Teachers need none: what they can do follows from the classes and subjects you give them.</p>
    {roles.map((r) => <label key={r} className="flex min-h-9 items-center gap-2"><input type="checkbox" name="roles" value={r} defaultChecked={chosen.includes(r)} className="size-5" /> {words(r)} <span className="text-sm text-slate-600">{roleHelp[r]}</span></label>)}
  </fieldset>
);

export function StaffPage() {
  const from = useLoad<StaffMember[]>('/staff');
  const me = useMe();
  const act = async (path: string, method: string, body?: object) => { await api(path, method, body); await from.reload(); };
  return (
    <Page title="Staff">
      <Panel title="Invite someone">
        <ActionForm submit="Send invitation" done="Invitation sent." onSend={(v, form) => act('/staff', 'POST', { name: v.name, email: v.email, roles: form.getAll('roles') })}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Name"><input name="name" className="field" required /></Field>
            <Field label="Email"><input name="email" type="email" className="field" required /></Field>
          </div>
          <RoleBoxes />
        </ActionForm>
      </Panel>
      <Panel title="Everyone">
        <Loaded from={from}>
          {(staff) => <Table head={['Name', 'Roles', 'State', '']} rows={staff.map((u) => ({ key: u.id, cells: [
            <span>{u.name}<span className="block text-sm text-slate-600">{u.email}</span></span>,
            u.roles.map(words).join(', ') || 'Teacher or none',
            <Badge value={u.status} />,
            u.id !== me.id && (
              <div className="flex flex-wrap gap-2">
                {u.status.startsWith('invite') && <ActionButton onAct={() => act(`/staff/${u.id}/invite`, 'POST')}>Send again</ActionButton>}
                <ActionButton confirm={u.status === 'off' ? undefined : `Turn off ${u.name}'s account? They are signed out at once.`} onAct={() => act(`/staff/${u.id}`, 'PATCH', { active: u.status === 'off' })}>{u.status === 'off' ? 'Turn on' : 'Turn off'}</ActionButton>
                <details><summary className="link cursor-pointer py-2">Roles</summary><ActionForm keep submit="Save roles" onSend={(_, form) => act(`/staff/${u.id}`, 'PATCH', { roles: form.getAll('roles') })}><RoleBoxes chosen={u.roles} /></ActionForm></details>
              </div>
            ),
          ] }))} />}
        </Loaded>
      </Panel>
    </Page>
  );
}

const list = (value: string) => value.split(/\n/).map((x) => x.trim()).filter(Boolean);
export function SettingsPage() {
  const from = useLoad<Record<string, any>>('/settings');
  const text = (name: string, label: string, s: Record<string, any>, required = false) => <Field label={label}><input name={name} className="field" defaultValue={s[name] ?? ''} required={required} /></Field>;
  const number = (name: string, label: string, s: Record<string, any>, help?: string) => <Field label={label} help={help}><input name={name} type="number" min={0} className="field" defaultValue={s[name]} required /></Field>;
  return (
    <Page title="Settings">
      <Loaded from={from}>
        {(s) => (
          <ActionForm keep submit="Save settings" done="Saved." onSend={(v) => api('/settings', 'PUT', { ...v, ...Object.fromEntries(['loanDays', 'loanLimit', 'maxRenewals', 'damagePercent', 'lateFeePerDay'].map((k) => [k, Number(v[k])])), closedDays: list(v.closedDays!), officeItems: list(v.officeItems!) })}>
            <Panel title="School"><p className="text-slate-600">These appear at the top of report cards and letters.</p><div className="grid gap-4 sm:grid-cols-2">{text('schoolName', 'Name', s, true)}{text('motto', 'Motto', s)}{text('address', 'Address', s)}{text('phone', 'Phone', s)}{text('email', 'Email', s)}{text('examBody', 'National exam body', s, true)}</div></Panel>
            <Panel title="Lending"><div className="grid gap-4 sm:grid-cols-2">{number('loanDays', 'Library loan, days', s)}{number('loanLimit', 'Library books at once', s)}{number('maxRenewals', 'Renewals', s)}{number('damagePercent', 'Charge for damage, % of the price', s)}{number('lateFeePerDay', 'Late fee per school day, KES', s, '0 turns it off.')}</div>
              <Field label="Closed days" help="One date on each line, such as 2027-06-01. Weekends are already closed."><textarea name="closedDays" rows={4} className="field" defaultValue={s.closedDays.join('\n')} /></Field></Panel>
            <Panel title="Clearance"><Field label="What the clearance office checks" help="One on each line. A change applies to clearances opened from now on."><textarea name="officeItems" rows={5} className="field" defaultValue={s.officeItems.join('\n')} /></Field></Panel>
          </ActionForm>
        )}
      </Loaded>
    </Page>
  );
}

type SavedScheme = Scheme & { id: string; version: number };
export function GradingPage() {
  const from = useLoad<{ schemes: SavedScheme[] }>('/grading');
  const [draft, setDraft] = useState<Scheme>();
  return (
    <Page title="Grading" intro="Use letters such as A, B, C, or CBC levels such as EE, ME, AE, BE, or make your own. Published results keep the grades they had.">
      <Loaded from={from}>
        {({ schemes }) => (
          <>
            <Panel title="Your grading schemes">
              <Table head={['Name', 'Grades', '']} rows={schemes.map((x) => ({ key: x.id, cells: [`${x.name}${x.version > 1 ? `, version ${x.version}` : ''}`, x.bands.map((b) => b.label).join(', '), <button className="btn-quiet" onClick={() => setDraft({ name: x.name, bands: x.bands, overall: x.overall, totals: x.totals, secondLanguageCounts: x.secondLanguageCounts })}>Change</button>] }))} empty="None yet. Start from one below." />
            </Panel>
            <Panel title="Start from"><div className="flex flex-wrap gap-2">{presets.map((x) => <button key={x.name} className="btn-quiet" onClick={() => setDraft(structuredClone(x))}>{x.name}</button>)}</div></Panel>
            {draft && <SchemeEditor key={draft.name} start={draft} onSaved={async () => { setDraft(undefined); await from.reload(); }} />}
          </>
        )}
      </Loaded>
    </Page>
  );
}

function SchemeEditor({ start, onSaved }: { start: Scheme; onSaved: () => Promise<void> }) {
  const [scheme, setScheme] = useState(start);
  const set = (change: Partial<Scheme>) => setScheme({ ...scheme, ...change });
  const band = (i: number, change: Partial<Band>) => set({ bands: scheme.bands.map((b, j) => (j === i ? { ...b, ...change } : b)) });
  const totalRow = (i: number, change: Partial<Total>) => set({ totals: scheme.totals.map((t, j) => (j === i ? { ...t, ...change } : t)) });
  const problem = rangeProblem(scheme.bands, 0, 100);
  const cell = (label: string, value: string | number, change: (v: string) => void, number = false) => <input aria-label={label} className={`field ${number ? 'w-20' : 'min-w-24'}`} type={number ? 'number' : 'text'} value={value} onChange={(e) => change(e.target.value)} />;
  return (
    <Panel title="Edit the scheme">
      <Field label="Name" help="Saving under an existing name replaces it for exams that aren't published yet."><input className="field" value={scheme.name} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Table head={['Grade', 'Meaning', 'From %', 'To %', 'Points', '']} rows={scheme.bands.map((b, i) => ({ key: String(i), cells: [
        cell('Grade', b.label, (v) => band(i, { label: v })), cell('Meaning', b.meaning, (v) => band(i, { meaning: v })),
        cell('From', b.min, (v) => band(i, { min: Number(v) }), true), cell('To', b.max, (v) => band(i, { max: Number(v) }), true), cell('Points', b.points, (v) => band(i, { points: Number(v) }), true),
        <button className="btn-quiet" onClick={() => set({ bands: scheme.bands.filter((_, j) => j !== i) })}>Remove</button>,
      ] }))} />
      <button className="btn-quiet" onClick={() => set({ bands: [...scheme.bands, { label: '', meaning: '', min: 0, max: 0, points: 0 }] })}>Add a grade</button>
      {problem && <Alert>{problem}</Alert>}
      <Field label="Overall grade"><select className="field" value={scheme.overall} onChange={(e) => set({ overall: e.target.value as OverallRule })}><Options items={[{ id: 'none', name: 'None: grades for each subject only (CBC)' }, { id: 'mean', name: 'From the average of all subjects' }, { id: 'best_seven', name: 'Points: Mathematics, best language and five best others (8-4-4)' }]} /></select></Field>
      {scheme.overall === 'best_seven' && (
        <>
          <Table head={['Overall grade', 'From points', 'To points']} rows={scheme.totals.map((t, i) => ({ key: String(i), cells: [cell('Overall grade', t.label, (v) => totalRow(i, { label: v })), cell('From', t.min, (v) => totalRow(i, { min: Number(v) }), true), cell('To', t.max, (v) => totalRow(i, { max: Number(v) }), true)] }))} />
          <label className="flex items-center gap-2"><input type="checkbox" className="size-5" checked={scheme.secondLanguageCounts} onChange={(e) => set({ secondLanguageCounts: e.target.checked })} /> A second language can be one of the five others</label>
        </>
      )}
      <ActionButton quiet={false} disabled={Boolean(problem)} onAct={async () => { await api('/grading', 'POST', scheme); await onSaved(); }}>Save scheme</ActionButton>
    </Panel>
  );
}

export function AuditPage() {
  const [page, setPage] = useState(0);
  const from = useLoad<{ id: string; at: string; actor: string; action: string; entity: string; details: unknown }[]>(`/audit?page=${page}`);
  return (
    <Page title="Audit log" intro="Who changed what. Nobody can edit or delete these entries.">
      <Panel>
        <Loaded from={from}>
          {(rows) => (
            <>
              <Table head={['When', 'Who', 'What', 'Details']} rows={rows.map((r) => ({ key: r.id, cells: [new Date(r.at).toLocaleString('en-GB', { timeZone: 'Africa/Nairobi' }), r.actor, `${words(r.action)}: ${words(r.entity)}`, r.details ? <details><summary className="link cursor-pointer">Show</summary><pre className="max-w-md overflow-x-auto text-xs">{JSON.stringify(r.details, null, 1)}</pre></details> : ''] }))} />
              <div className="flex gap-2"><button className="btn-quiet" disabled={page === 0} onClick={() => setPage(page - 1)}>Newer</button><button className="btn-quiet" disabled={rows.length < 50} onClick={() => setPage(page + 1)}>Older</button></div>
            </>
          )}
        </Loaded>
      </Panel>
    </Page>
  );
}
