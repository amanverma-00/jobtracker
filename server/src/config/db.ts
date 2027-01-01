import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { env } from './env.js';
import { databaseReady } from '../readiness.js';

export const pool = new pg.Pool({
  connectionString: env.DATABASE_URL,
  max: env.NODE_ENV === 'production' ? 20 : 5,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

export const db = drizzle({ client: pool });

export const connectDB = async (): Promise<void> => {
  if (!(await databaseReady(pool))) {
    throw new Error('Database schema is missing. Run npm run db:migrate before starting the server.');
  }
  console.log('Database connection and capture schema verified.');
};
