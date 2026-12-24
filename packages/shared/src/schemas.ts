import { z } from 'zod';
import { roles, type Permission, type Role } from './permissions.ts';

export const text = (max = 120) => z.string().trim().min(1).max(max);
export const optionalText = (max = 500) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const day = z.iso.date();
const email = z.string().trim().toLowerCase().pipe(z.email());
const password = z.string().min(12).max(200);

/** Accepts 07…, 01…, +254… and 254…, and returns 254…. */
export const phone = z
  .string()
  .transform((v) => v.replace(/[\s()-]/g, '').replace(/^\+/, '').replace(/^0(?=\d{9}$)/, '254'))
  .pipe(z.string().regex(/^254[17]\d{8}$/, 'Enter a Kenyan mobile number'));

export const loginInput = z.object({ email, password: z.string().max(200) });
export const forgotPasswordInput = z.object({ email });
export const passwordLinkInput = z.object({ token: z.string().min(20).max(100) });
export const setPasswordInput = passwordLinkInput.extend({ password });
export const twoFactorCodeInput = z.object({ code: z.string().trim().min(6).max(20) });

export const staffInput = z.object({ name: text(), email, roles: z.array(z.enum(roles)).transform((r) => [...new Set(r)]) });
export const updateStaffInput = z.object({ name: text(), roles: staffInput.shape.roles, active: z.boolean() }).partial();

export interface Me {
  id: string;
  name: string;
  roles: Role[];
  permissions: Permission[];
  next: 'enter_code' | 'set_up_2fa' | null;
}
export interface PasswordLinkView { kind: 'invite' | 'reset'; name: string; email: string }
export interface TwoFactorSetup { secret: string; uri: string }
export interface RecoveryCodes { codes: string[] }
export interface StaffMember { id: string; name: string; email: string; roles: Role[]; status: 'active' | 'invited' | 'invite_expired' | 'off' }

const id = z.uuid();
const termDates = z.object({ startsOn: day, endsOn: day }).refine((t) => t.startsOn < t.endsOn, 'A term must end after it starts');
const terms = z
  .array(termDates)
  .length(3)
  .refine((t) => t[0]!.endsOn < t[1]!.startsOn && t[1]!.endsOn < t[2]!.startsOn, 'Terms must not overlap');
export const yearInput = z.object({ year: z.number().int().min(2020).max(2100), terms });
export const promoteInput = yearInput.extend({ repeat: z.array(id).default([]) });
export const streamInput = z.object({ name: text(40), level: z.number().int().min(1).max(13), final: z.boolean().default(false) });
export const classInput = z.object({ streamId: id, name: text(40), classTeacherId: id.nullish() });
export const departmentInput = z.object({ name: text(60), headId: id.nullish() });
export const subjectKinds = ['mathematics', 'language', 'other'] as const;
export const subjectInput = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2,6}$/),
  name: text(60),
  departmentId: id,
  kind: z.enum(subjectKinds).default('other'),
  /** False for subjects that never give out books, so clearance doesn't ask about them. */
  lendsItems: z.boolean().default(true),
});
/** With a class, everyone in the class belongs. Without one, members are chosen: an elective. */
export const groupInput = z.object({ streamId: id, classId: id.nullish(), subjectId: id, teacherId: id.nullish(), name: text(60).optional() });

export const sexes = ['female', 'male'] as const;
export const guardianInput = z.object({ name: text(), phone, email: z.union([email, z.literal('')]).nullish().transform((v) => v || null), relationship: text(40), receivesReports: z.boolean().default(true) });
export const studentInput = z.object({
  admissionNo: z.string().trim().toUpperCase().regex(/^[A-Z0-9/-]{1,20}$/, 'Use letters, numbers, / and -'),
  name: text(),
  sex: z.enum(sexes),
  bornOn: day.nullish(),
  nationalNo: optionalText(30),
  pathway: optionalText(40),
  admittedOn: day,
});
export const newStudentInput = studentInput.extend({ classId: id, guardians: z.array(guardianInput).max(4).default([]) });
export const studentStatuses = ['active', 'away', 'finished', 'transferred', 'withdrawn'] as const;
export type StudentStatus = (typeof studentStatuses)[number];
export const statusInput = z.object({ status: z.enum(studentStatuses), on: day, reason: optionalText(300) });
export const consentInput = z.object({ purpose: text(80), givenBy: text(), givenOn: day, proof: text(200) });

export const settingsInput = z.object({
  schoolName: text(),
  address: optionalText(200),
  phone: optionalText(40),
  email: optionalText(120),
  motto: optionalText(120),
  loanDays: z.number().int().min(1).max(120),
  loanLimit: z.number().int().min(1).max(20),
  maxRenewals: z.number().int().min(0).max(10),
  damagePercent: z.number().int().min(0).max(100),
  lateFeePerDay: z.number().int().min(0).max(1000),
  closedDays: z.array(day).max(200),
  examBody: text(40),
  officeItems: z.array(text(60)).max(20),
});

export const itemKinds = ['library', 'textbook'] as const;
export const titleInput = z
  .object({ kind: z.enum(itemKinds), name: text(200), author: optionalText(120), isbn: optionalText(20), subjectId: id.nullish(), price: z.number().int().min(1).max(200_000).nullish() })
  .refine((t) => t.kind === 'library' || t.subjectId, { path: ['subjectId'], message: 'Choose a subject' });
export const standInInput = z
  .object({ classId: id, userId: id, from: day, to: day })
  .refine((s) => s.from <= s.to, { path: ['to'], message: 'The last day is before the first' })
  .refine((s) => Date.parse(s.to) - Date.parse(s.from) <= 180 * 86_400_000, { path: ['to'], message: 'Longer than 180 days. Change the class teacher instead' });
export const conditions = ['new', 'good', 'worn', 'damaged'] as const;
const copyNumber = z.string().trim().toUpperCase().regex(/^[A-Z0-9/-]{1,30}$/);
export const copiesInput = z.object({ count: z.number().int().min(1).max(500), condition: z.enum(conditions).default('new') });
export const lendInput = z.object({ studentId: id, copyNumber, overrideReason: optionalText(200) });
export const issueInput = z.object({
  titleId: id,
  dueOn: day.optional(),
  items: z.array(z.object({ studentId: id, copyNumber })).min(1).max(200),
});
export const returnInput = z.object({ copyNumber, condition: z.enum(conditions), charge: z.boolean().default(false), expectedStudentId: id.optional() });
export const noteInput = z.object({ note: text(300) });
export const replaceInput = z.object({ condition: z.enum(conditions).default('new'), note: optionalText(300) });

export const paymentReasons = ['not_sent', 'cancelled', 'wrong_pin', 'insufficient_funds', 'no_response', 'declined', 'no_answer', 'wrong_amount', 'already_paid', 'charge_changed', 'rejected'] as const;
export type PaymentReason = (typeof paymentReasons)[number];
/** M-Pesa's own code for a transaction, such as TLK4ABC123. */
export const mpesaCode = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8,14}$/, 'Enter the M-Pesa code from the message');
const chargeIds = z.array(id).min(1).max(20).transform((ids) => [...new Set(ids)]);
export const promptInput = z.object({ studentId: id, chargeIds, phone });
export const manualPaymentInput = z.object({ studentId: id, chargeIds, receipt: mpesaCode });
export const refundInput = z.object({ amount: z.number().int().min(1), receipt: mpesaCode, note: text(300) });
export const waiverInput = z.object({ amount: z.number().int().min(1), reason: text(400), hardship: z.boolean().default(false) });
export const waiverDecisionInput = z.object({ approve: z.boolean(), note: optionalText(300) });

export const agreementReasons = ['financial_difficulty', 'disputed', 'other'] as const;
/** What the family and school agreed about money still owed. */
export const agreementInput = z.object({ reason: z.enum(agreementReasons), promiseOn: day.nullish(), note: optionalText(400) });
export const clearanceDecisionInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('clear') }),
  z.object({ action: z.literal('close_with_debt'), agreement: agreementInput }),
  z.object({ action: z.literal('reopen'), note: text(300) }),
]);
export const certificateInput = z.object({ admissionNo: studentInput.shape.admissionNo, number: text(40), receivedOn: day });
export const collectInput = z
  .object({ on: day, collectedBy: text(), isStudent: z.boolean(), idSeen: text(60), permissionNote: optionalText(300), agreement: agreementInput.nullish() })
  .refine((c) => c.isStudent || c.permissionNote, { path: ['permissionNote'], message: "Someone else needs the student's written permission" });
