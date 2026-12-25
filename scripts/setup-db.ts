import 'dotenv/config';
import { readFileSync } from 'fs';
import { Pool } from 'pg';

const dbUrl = new URL(process.env.DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/postgres');
const pool = new Pool({
  host: dbUrl.hostname || 'localhost',
  port: parseInt(dbUrl.port || '5432', 10),
  database: dbUrl.pathname.slice(1) || 'postgres',
  user: dbUrl.username || undefined,
  password: dbUrl.password || '',
});

async function main() {
  const sql = readFileSync('src/db/migrations/001_init.sql', 'utf-8');
  await pool.query(sql);
  console.log('Migrations applied successfully');
  await pool.end();
}

main().catch((err) => { console.error('Migration failed:', err); process.exit(1); });
