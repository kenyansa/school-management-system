import { Banknote, BookOpen, ClipboardCheck, GraduationCap, HandCoins, Home, Library, LogOut, Menu, ScrollText, Settings, SlidersHorizontal, TicketCheck, UserRoundCheck, Users, UsersRound, Wallet, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, NavLink, Route, Routes, useLocation } from 'react-router';
import type { Me, Permission } from '@school/shared';
import { api, useLoad } from './api.ts';
import { messageFor } from './messages.ts';
import { Login, SetUpTwoFactor, VerifyCode } from './pages-auth.tsx';
import { GroupBooksPage, LibraryPage, LoansPage, TextbooksPage, TitlesPage } from './pages-books.tsx';
import { CertificatesPage, ClearancePage, ClearancesPage } from './pages-clearance.tsx';
import { SavedCommentsPage } from './pages-comments.tsx';
import { CommentsPage, ExamPage, ExamsPage, MarksPage, ResultsPage } from './pages-exams.tsx';
import { ChargesPage, DebtsPage, PaymentsPage, WaiversPage } from './pages-money.tsx';
import { StandInsPage } from './pages-stand-ins.tsx';
import { AuditPage, GradingPage, SettingsPage, SetupPage, StaffPage } from './pages-school.tsx';
import { ImportPage, NewStudentPage, StudentPage, StudentsPage } from './pages-students.tsx';
import { MeContext, useCan, useMe, useStructure } from './session.tsx';
import { Alert, Loading, Logo, Page } from './ui.tsx';

const links: { to: string; icon: LucideIcon; label: string; about: string; any: Permission[] }[] = [
  { to: '/students', icon: GraduationCap, label: 'Students', about: 'Find a student and see their record', any: ['student.read'] },
  { to: '/exams', icon: ClipboardCheck, label: 'Exams and reports', about: 'Enter marks, write comments and print report cards', any: ['results.read', 'exam.manage'] },
  { to: '/textbooks', icon: BookOpen, label: 'Textbooks', about: 'Give out books to a group and take them back', any: ['textbook.lend'] },
  { to: '/library', icon: Library, label: 'Library desk', about: 'Lend and return library books', any: ['library.lend'] },
  { to: '/titles', icon: BookOpen, label: 'Books and items', about: 'Titles, copies and replacement prices', any: ['item.manage'] },
  { to: '/charges', icon: Wallet, label: 'Charges', about: 'Lost and damaged items to pay for', any: ['charge.read'] },
  { to: '/payments', icon: Banknote, label: 'Payments', about: 'M-Pesa payments, reviews and refunds', any: ['payment.review', 'payment.start'] },
  { to: '/waivers', icon: TicketCheck, label: 'Waivers', about: 'Requests to forgive a charge', any: ['waiver.approve', 'payment.record'] },
  { to: '/debts', icon: HandCoins, label: 'Money owed', about: 'Who to follow up, and what was agreed', any: ['payment.record', 'clearance.office', 'waiver.approve'] },
  { to: '/clearances', icon: ClipboardCheck, label: 'Clearance', about: 'Clear students who are leaving', any: ['clearance.read'] },
  { to: '/setup', icon: UsersRound, label: 'School setup', about: 'Years, classes, subjects and who teaches what', any: ['structure.write'] },
  { to: '/stand-ins', icon: UserRoundCheck, label: 'Stand-ins', about: "Name someone to cover for a class teacher who is away", any: ['standin.manage'] },
  { to: '/staff', icon: Users, label: 'Staff', about: 'Invite people and give them roles', any: ['user.manage'] },
  { to: '/grading', icon: SlidersHorizontal, label: 'Grading', about: 'Letters, CBC levels or your own', any: ['grading.manage'] },
  { to: '/settings', icon: Settings, label: 'Settings', about: 'School details, lending rules and clearance items', any: ['settings.manage'] },
  { to: '/audit', icon: ScrollText, label: 'Audit log', about: 'Who changed what', any: ['audit.read'] },
];

export function App() {
  const { data: me, error, reload } = useLoad<Me>('/auth/me');
  if (error?.code === 'not_logged_in') return <Login onDone={reload} />;
  if (error) return <div className="p-6"><Alert>{messageFor(error)}</Alert></div>;
  if (!me) return <div className="p-6"><Loading /></div>;
  if (me.next === 'set_up_2fa') return <SetUpTwoFactor onDone={reload} />;
  if (me.next === 'enter_code') return <VerifyCode onDone={reload} />;
  return <MeContext value={me}><Shell onLogout={async () => { await api('/auth/logout', 'POST').catch(() => undefined); await reload(); }} /></MeContext>;
}

function Shell({ onLogout }: { onLogout: () => Promise<void> }) {
  const me = useMe();
  const can = useCan();
  const { pathname } = useLocation();
  const [openAt, setOpenAt] = useState('');
  const structure = useStructure();
  const mine = links.filter((l) => can(...l.any));
  // Remembering where it was opened closes the menu on the next page.
  const open = openAt === pathname;
  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[16rem_1fr]">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-10 focus:bg-white focus:p-3">Skip to the page</a>
      <header className="bg-brand-deep text-white lg:sticky lg:top-0 lg:h-dvh lg:overflow-y-auto">
        <div className="flex items-center justify-between p-4">
          <Link to="/"><Logo name={structure.data?.schoolName} /></Link>
          <button className="flex min-h-11 items-center gap-2 px-2 font-semibold lg:hidden" aria-expanded={open} onClick={() => setOpenAt(open ? '' : pathname)}><Menu aria-hidden className="size-6" />Menu</button>
        </div>
        <nav className={`${open ? '' : 'max-lg:hidden'} space-y-0.5 px-3 pb-4`}>
          {[{ to: '/', icon: Home, label: 'Home' }, ...mine].map(({ to, icon: Icon, label }) => (
            <NavLink key={to} to={to} end={to === '/'} className="flex min-h-11 items-center gap-3 rounded-lg px-3 font-medium text-green-50 hover:bg-white/10 aria-[current=page]:bg-gold aria-[current=page]:font-semibold aria-[current=page]:text-brand-deep"><Icon aria-hidden className="size-5 shrink-0" />{label}</NavLink>
          ))}
          <button className="mt-3 flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left font-medium text-green-50 hover:bg-white/10" onClick={() => void onLogout()}><LogOut aria-hidden className="size-5" />Sign out {me.name}</button>
        </nav>
      </header>
      <main id="main" className="mx-auto w-full max-w-6xl min-w-0 px-4 py-6 sm:px-6">
        <Routes>
          <Route index element={<HomePage links={mine} />} />
          <Route path="students" element={<StudentsPage />} />
          <Route path="students/new" element={<NewStudentPage />} />
          <Route path="students/import" element={<ImportPage />} />
          <Route path="students/:id" element={<StudentPage />} />
          <Route path="exams" element={<ExamsPage />} />
          <Route path="exams/:id" element={<ExamPage />} />
          <Route path="exams/:id/results" element={<ResultsPage />} />
          <Route path="exams/:id/marks/:groupId" element={<MarksPage />} />
          <Route path="exams/:id/comments/:classId" element={<CommentsPage />} />
          <Route path="saved-comments" element={<SavedCommentsPage />} />
          <Route path="textbooks" element={<TextbooksPage />} />
          <Route path="textbooks/:id" element={<GroupBooksPage />} />
          <Route path="library" element={<LibraryPage />} />
          <Route path="loans" element={<LoansPage />} />
          <Route path="titles" element={<TitlesPage />} />
          <Route path="charges" element={<ChargesPage />} />
          <Route path="payments" element={<PaymentsPage />} />
          <Route path="waivers" element={<WaiversPage />} />
          <Route path="debts" element={<DebtsPage />} />
          <Route path="clearances" element={<ClearancesPage />} />
          <Route path="clearances/:id" element={<ClearancePage />} />
          <Route path="certificates" element={<CertificatesPage />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="stand-ins" element={<StandInsPage />} />
          <Route path="staff" element={<StaffPage />} />
          <Route path="grading" element={<GradingPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="*" element={<Page title="Page not found"><Link className="link" to="/">Go home</Link></Page>} />
        </Routes>
      </main>
    </div>
  );
}

function HomePage({ links: mine }: { links: typeof links }) {
  const me = useMe();
  return (
    <Page title={`Hello, ${me.name}`}>
      {mine.length === 0 && <Alert good>Your account works, but no classes or subjects are assigned to you yet. Ask an administrator.</Alert>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {mine.map(({ to, icon: Icon, label, about }) => (
          <li key={to}><Link to={to} className="panel flex h-full gap-3 transition-colors hover:border-brand"><Icon aria-hidden className="mt-0.5 size-6 shrink-0 text-brand" /><span><span className="block font-bold text-slate-900">{label}</span><span className="text-slate-600">{about}</span></span></Link></li>
        ))}
      </ul>
    </Page>
  );
}
