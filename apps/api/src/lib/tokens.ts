import { createHash, randomBytes } from 'node:crypto';

export const newToken = () => randomBytes(32).toString('base64url');

/** Only hashes are stored, so a leaked database can't be used to log in or open orders. */
export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');
