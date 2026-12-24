import { useState } from 'react';
import { commentKinds, fillName, hideName, type SavedComment } from '@school/shared';
import { api, useLoad, type RequestError } from './api.ts';
import type { CommentRow } from './pages-exams.tsx';
import { useCan } from './session.tsx';
import { ActionButton, ActionForm, Badge, Field, Loaded, Options, Page, Panel, Table, words } from './ui.tsx';

export interface Bank { data?: SavedComment[]; error?: RequestError; reload: () => Promise<void> }
const MAX = 600;

/** Where a comment is written: by hand, or starting from a saved one. */
function CommentBox({ label, student, text, setText, bank }: { label: string; student: string; text: string; setText: (text: string) => void; bank: Bank }) {
  const [kept, setKept] = useState('');
  const comments = bank.data ?? [];
  const groups = [...commentKinds.map((k) => ({ name: words(k), items: comments.filter((c) => c.shared && c.kind === k) })), { name: 'Only yours', items: comments.filter((c) => !c.shared) }].filter((g) => g.items.length);
  const general = hideName(text.trim(), student);
  return (
    <div className="space-y-3">
      {groups.length > 0 && (
        <Field label={`Start from a saved comment${text.trim() ? ', added to the end' : ''}`}>
          <select className="field" value="" onChange={(e) => { const c = comments.find((x) => x.id === e.target.value); if (c) setText(`${text.trim()} ${fillName(c.text, student)}`.trim().slice(0, MAX)); }}>
            <option value="">Choose one to edit</option>
            {groups.map((g) => <optgroup key={g.name} label={g.name}>{g.items.map((c) => <option key={c.id} value={c.id}>{fillName(c.text, student)}</option>)}</optgroup>)}
          </select>
        </Field>
      )}
      <Field label={label} help={`${text.length} of ${MAX} characters.`}><textarea rows={3} maxLength={MAX} className="field" value={text} onChange={(e) => { setText(fillName(e.target.value, student)); setKept(''); }} /></Field>
      {text.trim().length >= 3 && general.length <= MAX && !comments.some((c) => c.text === general) && kept !== general && (
        <ActionButton onAct={async () => { await api('/saved-comments', 'POST', { text: general, kind: 'steady' }); setKept(general); await bank.reload(); }}>Save for other students</ActionButton>
      )}
    </div>
  );
}

export function CommentForm({ row, bank, save }: { row: CommentRow; bank: Bank; save: (text: string, ready: boolean) => Promise<void> }) {
  const [text, setText] = useState(row.text);
  return (
    <div className="space-y-3">
      <CommentBox label="Your comment" student={row.name} text={text} setText={setText} bank={bank} />
      <div className="flex flex-wrap gap-2"><ActionButton onAct={() => save(text, false)}>Save draft</ActionButton><ActionButton quiet={false} disabled={!text.trim()} onAct={() => save(text, true)}>Ready</ActionButton></div>
    </div>
  );
}

export function PrincipalForm({ row, bank, save }: { row: CommentRow; bank: Bank; save: (text: string, returnNote: string | null) => Promise<void> }) {
  const [text, setText] = useState(row.principal);
  return (
    <div className="space-y-3">
      <CommentBox label="Principal's comment" student={row.name} text={text} setText={setText} bank={bank} />
      <ActionForm submit="Save" done="Saved." onSend={(v) => save(text, v.returnNote || null)}>
        {row.ready && <Field label="Or return the class teacher's comment, saying why"><input name="returnNote" className="field" /></Field>}
      </ActionForm>
    </div>
  );
}

export function SavedCommentsPage() {
  const can = useCan();
  const from = useLoad<SavedComment[]>('/saved-comments');
  const list = (title: string, comments: SavedComment[], empty: string) => (
    <Panel title={title}>
      <Table head={['Comment', 'Kind', '']} empty={empty} rows={comments.map((c) => ({ key: c.id, cells: [
        c.text, c.shared && <Badge value="plain" label={words(c.kind)} />,
        c.canRemove && <ActionButton confirm="Remove this saved comment? Reports that already use it don't change." onAct={async () => { await api(`/saved-comments/${c.id}`, 'DELETE'); await from.reload(); }}>Remove</ActionButton>,
      ] }))} />
    </Panel>
  );
  return (
    <Page title="Saved comments" intro="Sentences to start a report comment from. {name} becomes the student's first name.">
      <Panel title="Add a comment">
        <ActionForm submit="Add" done="Added." onSend={async (v) => { await api('/saved-comments', 'POST', { text: v.text, kind: v.kind ?? 'steady', shared: v.shared === 'on' }); await from.reload(); }}>
          <Field label="Comment"><textarea name="text" rows={2} minLength={3} maxLength={MAX} className="field" placeholder="{name} asks good questions in class." required /></Field>
          {can('comment.principal') && (
            <>
              <Field label="Kind" className="max-w-xs"><select name="kind" className="field"><Options items={commentKinds.map((k) => ({ id: k, name: words(k) }))} /></select></Field>
              <label className="flex items-center gap-2"><input type="checkbox" name="shared" className="size-5" defaultChecked /> Share with every class teacher</label>
            </>
          )}
        </ActionForm>
      </Panel>
      <Loaded from={from}>{(all) => <>{list('Shared by the school', all.filter((c) => c.shared), 'None yet.')}{list('Only yours', all.filter((c) => !c.shared), 'None yet. You can also save one while writing a report comment.')}</>}</Loaded>
    </Page>
  );
}
