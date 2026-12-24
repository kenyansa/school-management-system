import { expect, test } from '@playwright/test';
import { sql } from './database.ts';
import { as, isPdf, row } from './people.ts';

test('comments are written, results are published and report cards are printed', async ({ browser }) => {
  const principal = await as(browser, 'principal');
  await principal.goto('/exams');
  await principal.getByRole('link', { name: /^Grade 11, Term 3/ }).first().click();
  await principal.getByRole('button', { name: 'Publish' }).click();
  await expect(principal.getByRole('alert')).toContainText("No class teacher's comment");

  for (const [who, klass] of [['achieng', 'Grade 11 East'], ['otieno', 'Grade 11 West']] as const) {
    const teacher = await as(browser, who);
    await teacher.goto(principal.url());
    await row(teacher, 'Print report cards').filter({ hasText: klass }).getByRole('link', { name: 'Comments' }).click();
    for (let i = 0; i < 3; i++) {
      await expect(teacher.getByText(`${i} of 3 ready`)).toBeVisible();
      await teacher.getByLabel('Your comment').nth(i).fill('A steady term. Keep asking questions.');
      await teacher.getByRole('button', { name: 'Ready', exact: true }).nth(i).click();
    }
    await expect(teacher.getByText('3 of 3 ready')).toBeVisible();
  }

  await principal.getByRole('button', { name: 'Publish' }).click();
  await expect(principal.getByText('Published', { exact: true })).toBeVisible();
  await expect(principal.getByRole('button', { name: 'Publish' })).toHaveCount(0);
  const teacher = await as(browser, 'achieng');
  await teacher.goto(principal.url());
  expect(await isPdf(teacher, 'Print report cards')).toBe(true);
});

test('a textbook is taken back, given out again and lost', async ({ browser }) => {
  const teacher = await as(browser, 'achieng');
  await teacher.goto('/textbooks');
  await teacher.getByRole('link', { name: 'Grade 11 East English' }).first().click();
  await expect(teacher.getByRole('heading', { name: 'Grade 11 East English: books' })).toBeVisible();
  const student = teacher.getByRole('row').nth(1);
  const name = await student.getByRole('link').innerText();
  const number = /ENG-\d+/.exec(await student.innerText())![0];

  await teacher.getByLabel('Copy number', { exact: true }).last().fill(number);
  await teacher.getByRole('button', { name: 'Return', exact: true }).click();
  await expect(teacher.getByText(`returned for ${name}`)).toBeVisible();

  await teacher.getByLabel(`Copy number for ${name}`).fill('ENG-9999');
  await teacher.getByRole('button', { name: 'Give out 1 book' }).click();
  await expect(teacher.getByText('There is no copy of this title with that number')).toBeVisible();
  await teacher.getByLabel(`Copy number for ${name}`).fill(number);
  await teacher.getByRole('button', { name: 'Give out 1 book' }).click();
  await expect(student).toContainText(number);
  expect(await isPdf(teacher, 'Print list to sign')).toBe(true);

  await student.getByRole('button', { name: 'Lost' }).click();
  await expect(student).not.toContainText(number);
  await teacher.goto('/charges');
  await expect(row(teacher, number)).toContainText(name);
});

const owe = (studentId: string, copy: string, amount: number) =>
  sql(`insert into charges (id, student_id, loan_id, kind, description, amount) select gen_random_uuid(), student_id, id, kind, 'Lost: Atlas (${copy})', ${amount} from loans where student_id = '${studentId}' limit 1`);

test('a payment typed in by hand counts once a second person confirms it', async ({ browser }) => {
  owe(sql(`select id from students where status = 'active' order by admission_no desc limit 1`), 'LIB-0777', 850);
  const finance = await as(browser, 'finance');
  await finance.goto('/charges');
  await row(finance, 'LIB-0777').getByRole('checkbox').check();
  await finance.getByLabel('Or: M-Pesa code of a payment already made').fill('TLO7ABC123');
  await finance.getByRole('button', { name: 'Record by hand' }).click();
  await expect(row(finance, 'LIB-0777')).toContainText('Payment waiting');
  await finance.goto('/payments');
  await expect(row(finance, 'TLO7ABC123')).toContainText('To be confirmed');
  await expect(finance.getByRole('button', { name: 'Confirm' })).toHaveCount(0);

  const principal = await as(browser, 'principal');
  await principal.goto('/payments');
  await row(principal, 'TLO7ABC123').getByRole('button', { name: 'Confirm' }).click();
  await expect(row(principal, 'TLO7ABC123')).toContainText('Paid');
  expect(await isPdf(principal, 'Receipt')).toBe(true);
  await finance.goto('/charges');
  await expect(finance.getByRole('heading', { name: 'Charges' })).toBeVisible();
  await expect(row(finance, 'LIB-0777')).toHaveCount(0);
});

/** A Grade 12 student with every recorded book returned and nothing owed. */
function leaver(place: number) {
  const id = sql(`select c.student_id from clearances c join students s on s.id = c.student_id order by s.admission_no offset ${place} limit 1`);
  sql(`update copies set state = 'available' where id in (select copy_id from loans where student_id = '${id}' and closed_on is null)`);
  sql(`update loans set closed_on = current_date, outcome = 'returned' where student_id = '${id}'`);
  sql(`update charges set status = 'cancelled' where student_id = '${id}'`);
  const [name, admissionNo] = sql(`select name, admission_no from students where id = '${id}'`).split('|');
  return { id, name: name!, admissionNo: admissionNo! };
}

test('a student is cleared by the teacher and then the office', async ({ browser }) => {
  const student = leaver(0);
  const teacher = await as(browser, 'nafula');
  await teacher.goto(`/clearances/${student.id}`);
  await expect(row(teacher, 'History')).toContainText('No book was ever recorded');
  await teacher.getByRole('button', { name: 'Nothing is owed' }).click();
  await expect(row(teacher, 'History')).toContainText('Checked by Esther Nafula');

  const office = await as(browser, 'clearance');
  await office.goto(`/clearances/${student.id}`);
  for (const item of ['School fees', 'Boarding', 'Games kit', 'School identity card']) {
    await row(office, item).getByRole('button', { name: 'Mark as settled' }).click();
    await expect(row(office, item).getByRole('button', { name: 'Undo' })).toBeVisible();
  }
  await office.getByRole('button', { name: 'Clear this student' }).click();
  await expect(office.getByText(/^Cleared by Clara Clearance/)).toBeVisible();
  expect(await isPdf(office, 'Print clearance letter')).toBe(true);
});

test('a student who owes money still collects the certificate, and the debt stays on the list', async ({ browser }) => {
  const student = leaver(1);
  owe(student.id, 'LIB-0888', 900);
  const office = await as(browser, 'clearance');
  await office.goto('/certificates');
  await office.getByLabel('Admission number').fill(student.admissionNo);
  await office.getByLabel('Certificate number').fill('KCSE-55501');
  await office.getByRole('button', { name: 'Record', exact: true }).click();
  const certificate = row(office, 'KCSE-55501');
  await certificate.getByText('Hand over (owes').click();
  await certificate.getByLabel('Identity document seen').fill('National ID');
  await certificate.getByLabel('What was agreed').fill('Will pay after the harvest');
  await certificate.getByRole('button', { name: 'Record collection' }).click();
  await expect(certificate).toContainText(`by ${student.name}`);
  await office.goto('/debts');
  await expect(row(office, 'LIB-0888')).toContainText('Financial difficulty');
  await expect(row(office, 'LIB-0888')).toContainText('Will pay after the harvest');
});

test('one student who leaves early gets a checklist', async ({ browser }) => {
  const [id, admissionNo, name] = sql(`select id, admission_no, name from students s where status = 'active' and not exists (select 1 from clearances c where c.student_id = s.id) order by admission_no limit 1`).split('|');
  const office = await as(browser, 'clearance');
  await office.goto('/clearances');
  const number = office.getByLabel('Admission number');
  await number.fill('NOBODY');
  await office.getByRole('button', { name: 'Open checklist' }).click();
  await expect(office.getByText('No student has that admission number.')).toBeVisible();
  await number.fill(admissionNo!);
  await office.getByRole('button', { name: 'Open checklist' }).click();
  await expect(office).toHaveURL(`/clearances/${id}`);
  await expect(office.getByRole('heading', { name: `${name}: clearance` })).toBeVisible();
  // Their books are still out, so this isn't clear yet.
  await expect(office.getByText('Not returned:').first()).toBeVisible();
});

test('marks are pasted from a spreadsheet', async ({ browser }) => {
  const teacher = await as(browser, 'achieng');
  await teacher.goto('/exams');
  await teacher.getByRole('link', { name: /^Grade 10, Term 3/ }).first().click();
  await teacher.getByRole('link', { name: 'Grade 10 East English' }).click();
  await expect(teacher.getByRole('heading', { name: 'Grade 10 East English' })).toBeVisible();
  const [first, second] = [teacher.getByRole('row').nth(1), teacher.getByRole('row').nth(2)];
  const number = async (r: typeof first) => /\b\d{4}\b/.exec(await r.getByRole('cell').first().innerText())![0];
  const [a, b] = [await number(first), await number(second)];
  await first.getByRole('textbox').nth(1).fill('50');
  await first.getByRole('textbox').nth(1).press('Enter');
  await expect(first).toContainText('Saved');

  await teacher.getByText('Paste marks from a spreadsheet').click();
  const cells = teacher.getByLabel('Pasted cells');
  await cells.fill(`${a}\t99\t70`);
  await teacher.getByRole('button', { name: 'Check' }).click();
  await expect(teacher.getByRole('alert')).toContainText('99 is more than 40');
  await expect(teacher.getByRole('button', { name: 'Save these marks' })).toHaveCount(0);

  await cells.fill(`Name\tAdm no\tEnd of term exam\tMid-term test\nSecond\t${b}\tA\t22\nFirst\t${a}\t70\t31.5`);
  await teacher.getByRole('button', { name: 'Check' }).click();
  await expect(teacher.getByText('4 marks for 2 students.')).toBeVisible();
  await expect(teacher.getByText('End of term exam: 50 becomes 70')).toBeVisible();
  await teacher.getByRole('button', { name: 'Save these marks' }).click();
  await expect(teacher.getByText('4 marks saved.')).toBeVisible();
  // Still there after loading the page again.
  await teacher.reload();
  await expect(first.getByRole('textbox').nth(0)).toHaveValue('31.5');
  await expect(first.getByRole('textbox').nth(1)).toHaveValue('70');
  await expect(second.getByRole('textbox').nth(1)).toHaveValue('A');
});

test('a report comment starts from a saved one', async ({ browser }) => {
  const principal = await as(browser, 'principal');
  await principal.goto('/saved-comments');
  await principal.getByLabel('Comment', { exact: true }).fill('{name} leads by example.');
  await principal.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(row(principal, '{name} leads by example.')).toBeVisible();

  const teacher = await as(browser, 'nafula');
  await teacher.goto('/exams');
  await teacher.getByRole('link', { name: /^Grade 10, Term 3/ }).first().click();
  await row(teacher, 'Print report cards').filter({ hasText: 'Grade 10 East' }).getByRole('link', { name: 'Comments' }).click();
  await expect(teacher.getByRole('heading', { name: 'Report comments' })).toBeVisible();
  const card = (i: number) => teacher.locator('section').filter({ has: teacher.getByLabel('Your comment') }).nth(i);
  const firstName = async (i: number) => (await card(i).getByRole('heading').innerText()).split(' ')[0]!;
  const [a, b] = [await firstName(0), await firstName(1)];

  await card(0).getByRole('combobox').selectOption({ label: `${a} leads by example.` });
  await expect(card(0).getByLabel('Your comment')).toHaveValue(`${a} leads by example.`);
  // Choosing one approves nothing.
  await expect(card(0)).toContainText('Not ready');
  await card(0).getByLabel('Your comment').fill(`${a} chairs the science club well.`);
  await card(0).getByRole('button', { name: 'Save for other students' }).click();
  await expect(card(0).getByRole('button', { name: 'Save for other students' })).toHaveCount(0);

  await card(1).getByRole('combobox').selectOption({ label: `${b} chairs the science club well.` });
  await card(1).getByRole('button', { name: 'Ready', exact: true }).click();
  await expect(teacher.getByText('1 of 3 ready')).toBeVisible();
  await principal.reload();
  await expect(principal.getByRole('heading', { name: 'Saved comments' })).toBeVisible();
  await expect(row(principal, 'chairs the science club')).toHaveCount(0);
});

test('a stand-in writes comments while the class teacher is away', async ({ browser }) => {
  const teacher = await as(browser, 'otieno');
  await teacher.goto('/exams');
  await teacher.getByRole('link', { name: /^Grade 10, Term 3/ }).first().click();
  await expect(teacher.getByRole('heading', { name: 'Marks' })).toBeVisible();
  const reports = row(teacher, 'Print report cards').filter({ hasText: 'Grade 10 East' });
  await expect(reports).toHaveCount(0);

  const principal = await as(browser, 'principal');
  await principal.goto('/stand-ins');
  await principal.getByRole('combobox', { name: /^Class/ }).selectOption({ label: 'Grade 10 East (Esther Nafula)' });
  await principal.getByRole('combobox', { name: /^Stand-in/ }).selectOption({ label: 'Peter Otieno' });
  await principal.getByLabel('Last day').fill(await principal.getByLabel('First day').inputValue());
  await principal.getByRole('button', { name: 'Name stand-in' }).click();
  await expect(row(principal, 'for Esther Nafula')).toContainText('Active');

  await teacher.reload();
  await reports.getByRole('link', { name: 'Comments' }).click();
  await expect(teacher.getByRole('heading', { name: 'Report comments' })).toBeVisible();
  const comment = teacher.getByLabel('Your comment').nth(2);
  await comment.fill('Written by the stand-in.');
  await teacher.getByRole('button', { name: 'Save draft' }).nth(2).click();
  await expect(teacher.getByRole('button', { name: 'Save draft' }).nth(2)).toBeEnabled();
  await teacher.reload();
  await expect(comment).toHaveValue('Written by the stand-in.');

  await principal.getByRole('button', { name: 'End now' }).click();
  await expect(row(principal, 'for Esther Nafula')).toContainText('Ended');
  await teacher.reload();
  await expect(teacher.getByLabel('Your comment')).toHaveCount(0);
});

test('a class teacher records results from a previous school', async ({ browser }) => {
  const teacher = await as(browser, 'nafula');
  await teacher.goto('/exams');
  await expect(teacher.getByRole('heading', { name: 'Exams and reports' })).toBeVisible();
  await teacher.goto('/students');
  await teacher.getByRole('row').filter({ hasText: 'Grade 10 East' }).first().getByRole('link').first().click();
  await expect(teacher.getByRole('heading', { name: 'Results from a previous school' })).toBeVisible();
  await teacher.getByText('Add a previous result').click();
  await teacher.getByLabel('School', { exact: true }).fill('Hillside School');
  await teacher.getByLabel('Year', { exact: true }).fill('2025');
  await teacher.getByLabel('Exam', { exact: true }).fill('Term 3');
  await teacher.getByLabel('Overall result').fill('62%, B-');
  await teacher.getByLabel('Subjects, one on each line').fill('English 64%\nMathematics 58%');
  await teacher.getByLabel('Document you copied it from').fill('Stamped report card');
  await teacher.getByRole('button', { name: 'Add result' }).click();
  await expect(row(teacher, 'Hillside School')).toContainText('Mathematics 58%');
  await teacher.setViewportSize({ width: 390, height: 900 });
  expect(await teacher.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  await row(teacher, 'Hillside School').getByRole('button', { name: 'Remove' }).click();
  await expect(row(teacher, 'Hillside School')).toHaveCount(0);
});
