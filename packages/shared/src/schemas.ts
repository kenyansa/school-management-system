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
