import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.ts';
import { config } from './config.ts';

export const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: config.DATABASE_URL }) });

export type Tx = Prisma.TransactionClient;

/** Prisma stores a calendar day as midnight UTC. */
export const toDate = (day: string) => new Date(`${day}T00:00:00Z`);
export const toDay = (date: Date) => date.toISOString().slice(0, 10);
/** Today in Nairobi, which is UTC+3 all year. */
export const today = () => toDay(new Date(Date.now() + 3 * 60 * 60 * 1000));

export const isUniqueError = (err: unknown) => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
