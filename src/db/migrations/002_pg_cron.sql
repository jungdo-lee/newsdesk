-- 002_pg_cron.sql: TTL auto-cleanup (requires pg_cron extension)
-- Run manually if pg_cron is available

-- CREATE EXTENSION IF NOT EXISTS pg_cron;

-- SELECT cron.schedule('cleanup-expired', '0 3 * * *', $$
--   DELETE FROM articles  WHERE expires_at < NOW();
--   DELETE FROM events    WHERE expires_at < NOW();
--   DELETE FROM summaries WHERE expires_at < NOW();
--   DELETE FROM job_runs  WHERE started_at < NOW() - INTERVAL '30 days';
-- $$);
