import { z } from 'zod';

export const envSchema = z.object({
  PORT: z.string().regex(/^\d+$/).refine((value) => Number(value) >= 1 && Number(value) <= 65535, 'PORT must be between 1 and 65535').default('3002'),
  DATABASE_URL: z.string().url().refine((value) => /^postgres(?:ql)?:\/\//.test(value), 'DATABASE_URL must be a PostgreSQL URL'),
  CORS_ORIGIN: z.string().url().default('http://localhost:3001'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
});
