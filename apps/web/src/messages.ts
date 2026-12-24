import { formatKes } from '@school/shared';
import type { RequestError } from './api.ts';

const messages: Record<string, string> = {
  network: "Can't reach the server. Check your connection and try again.",
  server_error: 'Something went wrong on our side. Try again.',
  not_found: 'Not found, or not yours to see.',
  not_allowed: "Your account can't do this.",
  not_logged_in: 'You have been signed out. Reload the page and sign in.',
  too_many_requests: 'Too many attempts. Wait 15 minutes and try again.',
  wrong_login: 'Wrong email or password.',
  wrong_code: 'That code is wrong or already used. Wait for a new one and try again.',
  link_expired: 'This link has expired or was already used. Ask for a new one.',
  email_unavailable: "Email isn't set up, so no link can be sent.",
  email_not_sent: 'Saved, but the email could not be sent. Use "Send again".',
  member_exists: 'Someone with this email address is already on the staff list.',
  not_yourself: "You can't change your own account here. Ask another administrator.",
  changed: 'This has just changed. Reload and check it again.',
  no_year: 'Set up the academic year first, under School setup.',
  year_not_later: 'The new year must be later than the current one.',
  exams_not_published: "Publish all of this year's exams first.",
  name_taken: 'That name or code is already used.',
  group_follows_class: 'This group always has the same students as its class.',
  admission_no_taken: 'That admission number is already used.',
  student_not_found: 'No student has that admission number.',
  status_not_allowed: "The student's status can't change that way.",
  cannot_move: "This student can't move to that class.",
  bad_row_count: 'The file must have between 1 and 3,000 students.',
  copy_not_found: 'No library copy has that number.',
  copy_taken: 'That copy is not available. It may be on loan.',
  student_not_active: 'Only students who are in school can borrow.',
  has_overdue: 'A book is overdue. Return it first, or give a reason to lend anyway.',
  renewal_limit: 'This loan was already renewed as often as allowed.',
  already_paid: 'This was already paid.',
  exam_exists: 'This stream already has an exam for that term.',
  already_published: 'These results are published. Use a correction instead.',
  sheet_closed: 'These marks were already submitted.',
  stand_in_overlaps: 'That class already has a stand-in on some of those days. End that one first.',
  already_class_teacher: 'That person is already the class teacher.',
  stand_in_over: 'The last day has already passed.',
  comment_exists: 'That comment is already saved.',
  own_marks: 'You entered some of these marks, so someone else must approve them.',
  payments_unavailable: "M-Pesa prompts aren't set up yet. Finance can record a payment by hand.",
  too_many_prompts: 'This phone already got five prompts. Wait 15 minutes.',
  cannot_pay: 'One of these charges is no longer open. Reload and check again.',
  payment_in_progress: 'A payment for this is still open. Wait until it ends.',
  receipt_used: 'That M-Pesa code is already recorded.',
  own_payment: 'You recorded this payment, so someone else must confirm it.',
  own_waiver: 'You asked for this waiver, so someone else must decide.',
  waiver_pending: 'A waiver for this charge is already waiting.',
  nothing_to_refund: 'No confirmed money to refund.',
  nothing_owed: 'Nothing is outstanding in the departments or library.',
  line_not_waiting: 'This line does not need a check.',
  certificate_exists: 'That student or certificate number is already recorded.',
};

export function messageFor({ code, details }: RequestError): string {
  switch (code) {
    case 'invalid_input':
      return Array.isArray(details) ? details.map((d: { path: string; message: string }) => (d.path ? `${d.path}: ${d.message}` : d.message)).join('. ') : 'Check what you entered.';
    case 'no_price':
      return `"${details.title}" has no replacement price yet. Ask the head of department or librarian to set one.`;
    case 'loan_limit':
      return `This student already has ${details.limit} books. Return one, or give a reason to lend anyway.`;
    case 'mark_too_high':
      return `${details.student}: the most is ${details.max}.`;
    case 'marks_missing':
      return `Enter a mark or a reason for: ${details.map((d: { student: string }) => d.student).join(', ')}.`;
    case 'not_clear':
      return `Still waiting for: ${details.join(', ')}.`;
    case 'waiver_too_large':
    case 'refund_too_large':
      return `At most ${formatKes(details.left)}.`;
    case 'missing_columns':
      return `The file needs these columns: ${details.missing.join(', ')}.`;
    default:
      return messages[code] ?? messages.server_error!;
  }
}
