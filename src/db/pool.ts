import pg from "pg";
import { DATABASE_URL } from "../shared/config.js";

const { Pool } = pg;

const url = new URL(DATABASE_URL);
export const pool = new Pool({
  host: url.hostname || "localhost",
  port: parseInt(url.port || "5432", 10),
  database: url.pathname.slice(1) || "postgres",
  user: url.username || undefined,
  password: url.password || "",
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on("error", (err) => {
  console.error("Unexpected pg pool error:", err.message);
});

export async function query<T extends pg.QueryResultRow = pg.QueryResultRow>(
  text: string,
  params?: unknown[]
): Promise<pg.QueryResult<T>> {
  return pool.query<T>(text, params);
}

export async function getClient(): Promise<pg.PoolClient> {
  return pool.connect();
}
