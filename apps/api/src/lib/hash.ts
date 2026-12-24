import { hash } from '@node-rs/argon2';

export const hashPassword = (password: string) => hash(password);
