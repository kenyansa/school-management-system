import { api, useLoad } from './api.ts';
import { classesOf, useStructure } from './session.tsx';
import { ActionButton, ActionForm, Badge, Field, Loaded, Options, Page, Panel, showDay, Table, todayInNairobi, words } from './ui.tsx';

interface StandIn { id: string; class: string; classTeacher: string | null; name: string; from: string; to: string; state: 'active' | 'upcoming' | 'ended'; namedBy: string }

export function StandInsPage() {
  const from = useLoad<StandIn[]>('/stand-ins');
  const structure = useStructure();
  const teacherName = (id: string | null) => structure.data?.teachers.find((t) => t.id === id)?.name ?? 'no class teacher';
  return (
    <Page title="Stand-ins" intro="Someone who covers for a class teacher who is away. They can write report comments, print report cards, record activities and see the class's records. It ends by itself after the last day.">
      <Loaded from={structure}>
        {(s) => (
          <Panel title="Name a stand-in">
            <ActionForm submit="Name stand-in" done="Saved. They can see the class from the first day." onSend={async (v) => { await api('/stand-ins', 'POST', v); await from.reload(); }}>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Class"><select name="classId" className="field" required><Options blank="Choose" items={classesOf(s).map((c) => ({ id: c.id, name: `${c.name} (${teacherName(c.classTeacherId)})` }))} /></select></Field>
                <Field label="Stand-in"><select name="userId" className="field" required><Options blank="Choose" items={s.teachers} /></select></Field>
                <Field label="First day"><input name="from" type="date" className="field" defaultValue={todayInNairobi()} required /></Field>
                <Field label="Last day" help="Up to 180 days. For longer, change the class teacher."><input name="to" type="date" min={todayInNairobi()} className="field" required /></Field>
              </div>
            </ActionForm>
          </Panel>
        )}
      </Loaded>
      <Panel title="Now, coming and past">
        <Loaded from={from}>
          {(rows) => <Table head={['Class', 'Stand-in', 'Days', 'State', '']} empty="Nobody has stood in yet." rows={rows.map((r) => ({ key: r.id, cells: [
            <span>{r.class}<span className="block text-sm text-slate-600">for {r.classTeacher ?? 'nobody'}</span></span>,
            <span>{r.name}<span className="block text-sm text-slate-600">Named by {r.namedBy}</span></span>,
            `${showDay(r.from)} to ${showDay(r.to)}`, <Badge value={r.state === 'active' ? 'active' : 'plain'} label={words(r.state)} />,
            r.state !== 'ended' && <ActionButton confirm={`Stop ${r.name} standing in for ${r.class} now?`} onAct={async () => { await api(`/stand-ins/${r.id}/end`, 'POST'); await from.reload(); }}>End now</ActionButton>,
          ] }))} />}
        </Loaded>
      </Panel>
    </Page>
  );
}
