import { z } from 'zod';

const optional = z.string().trim().transform((v) => v || undefined).optional();

export const config = z
  .object({
    NODE_ENV: z.string().default('development'),
    DATABASE_URL: z.url(),
    PORT: z.coerce.number().int().default(4200),
    WEB_ORIGIN: z.url().default('http://localhost:5175'),
    /** Number of reverse proxies in front of the API, so rate limits see real addresses. */
    TRUST_PROXY: z.coerce.number().int().min(0).default(0),
    DARAJA_BASE_URL: z.url().default('https://sandbox.safaricom.co.ke'),
    DARAJA_CONSUMER_KEY: optional,
    DARAJA_CONSUMER_SECRET: optional,
    DARAJA_SHORTCODE: optional,
    DARAJA_PASSKEY: optional,
    DARAJA_TILL: optional,
    PUBLIC_API_URL: optional.pipe(z.url({ protocol: /^https$/ }).optional()),
    SMTP_HOST: optional.default('smtp.gmail.com'),
    SMTP_PORT: z.coerce.number().int().default(465),
    SMTP_USER: optional.pipe(z.email().optional()),
    SMTP_PASSWORD: optional,
  })
  .refine((c) => !c.SMTP_USER === !c.SMTP_PASSWORD, 'Set both SMTP_USER and SMTP_PASSWORD, or neither')
  .refine(
    (c) => c.PUBLIC_API_URL || !c.DARAJA_CONSUMER_KEY || c.DARAJA_BASE_URL.includes('//sandbox.'),
    'PUBLIC_API_URL is required for live M-Pesa payments',
  )
  .parse(process.env);

export const isProduction = config.NODE_ENV === 'production';
