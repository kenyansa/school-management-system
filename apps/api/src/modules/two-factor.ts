import { randomBytes } from 'node:crypto';
import { twoFactorCodeInput, type RecoveryCodes, type TwoFactorSetup } from '@school/shared';
import { db } from '../lib/db.ts';
import { ApiError } from '../lib/errors.ts';
import { limitTo } from '../lib/rate-limit.ts';
import { route } from '../lib/route.ts';
import { matchCode, newSecret, setupUri, toBase32 } from '../lib/totp.ts';
import { hashToken } from '../lib/tokens.ts';

const RECOVERY_CODES = 8;

/** Recovery codes are typed by hand, so ignore spaces, dashes and case. */
const hashRecoveryCode = (code: string) => hashToken(code.replace(/[\s-]/g, '').toUpperCase());

const newRecoveryCode = () => toBase32(randomBytes(10)).slice(0, 12).replace(/(.{4})(?=.)/g, '$1-');

// Counted per account, so changing address doesn't give more guesses at the six digits.
const codeLimit = limitTo(10, {
  skipSuccessfulRequests: true,
  keyGenerator: (_req, res) => res.locals.actor.id,
});

const setup = route('post', '/auth/2fa/setup', { access: 'password' }, async ({ actor: { id, email } }) => {
  const secret = newSecret();
  const { count } = await db.user.updateMany({
    where: { id, totpEnabledAt: null },
    data: { totpSecret: secret },
  });
  if (count === 0) throw new ApiError(409, 'already_set_up');
  return { secret, uri: setupUri(secret, email) } satisfies TwoFactorSetup;
});

const enable = route('post', '/auth/2fa/enable', { access: 'password', body: twoFactorCodeInput, before: [codeLimit] }, async ({ actor: { id }, body: { code }, res }) => {
  const { totpSecret, totpEnabledAt } = await db.user.findUniqueOrThrow({ where: { id } });
  if (totpEnabledAt || !totpSecret) throw new ApiError(409, 'already_set_up');
  const step = matchCode(totpSecret, code);
  if (step === null) throw new ApiError(400, 'wrong_code');

  const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
  await db.$transaction(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id, totpEnabledAt: null, totpSecret },
      data: { totpEnabledAt: new Date(), totpLastStep: step },
    });
    if (count === 0) throw new ApiError(409, 'already_set_up');
    await tx.recoveryCode.deleteMany({ where: { userId: id } });
    await tx.recoveryCode.createMany({
      data: codes.map((c) => ({ userId: id, codeHash: hashRecoveryCode(c) })),
    });
    // Any other login made with the password alone must prove itself again.
    await tx.session.deleteMany({ where: { userId: id, tokenHash: { not: res.locals.tokenHash } } });
    await tx.session.update({ where: { tokenHash: res.locals.tokenHash }, data: { verified: true } });
  });
  return { codes } satisfies RecoveryCodes;
});

const verify = route('post', '/auth/2fa/verify', { access: 'password', body: twoFactorCodeInput, before: [codeLimit] }, async ({ actor: { id }, body: { code }, res }) => {
  const { totpSecret, totpEnabledAt } = await db.user.findUniqueOrThrow({ where: { id } });
  if (!totpEnabledAt || !totpSecret) throw new ApiError(409, 'not_set_up');

  const step = matchCode(totpSecret, code);
  // Both are single conditional writes, so neither kind of code works twice.
  const { count } =
    step === null
      ? await db.recoveryCode.deleteMany({ where: { userId: id, codeHash: hashRecoveryCode(code) } })
      : await db.user.updateMany({
          where: { id, totpLastStep: { lt: step } },
          data: { totpLastStep: step },
        });
  if (count === 0) throw new ApiError(400, 'wrong_code');
  await db.session.update({ where: { tokenHash: res.locals.tokenHash }, data: { verified: true } });
});

export const twoFactorRoutes = [setup, enable, verify];
