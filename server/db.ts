import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const SCREENSHOTS_DIR = path.join(DATA_DIR, 'screenshots');
export const APK_TMP_DIR = path.join(DATA_DIR, 'tmp_apks');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(APK_TMP_DIR, { recursive: true });

const DB_PATH = path.join(DATA_DIR, 'edgecase.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'qa_engineer', 'viewer')),
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS auth_sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    platform_type TEXT NOT NULL CHECK(platform_type IN ('web', 'android', 'both')),
    target_url TEXT,
    package_name TEXT,
    default_config_json TEXT NOT NULL DEFAULT '{}',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_sessions (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    platform TEXT NOT NULL CHECK(platform IN ('web', 'android')),
    target TEXT NOT NULL,
    status TEXT NOT NULL,
    config_json TEXT NOT NULL DEFAULT '{}',
    plan_json TEXT,
    summary_json TEXT NOT NULL DEFAULT '{}',
    started_at TEXT,
    ended_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_cases (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    test_name TEXT NOT NULL,
    priority TEXT NOT NULL,
    risk_category TEXT NOT NULL,
    steps_json TEXT NOT NULL DEFAULT '[]',
    expected_result TEXT NOT NULL,
    verification_method TEXT NOT NULL,
    status TEXT NOT NULL,
    actual_result TEXT,
    duration_ms INTEGER,
    created_at TEXT NOT NULL,
    FOREIGN KEY(session_id) REFERENCES test_sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS session_events (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    event_type TEXT NOT NULL,
    phase TEXT NOT NULL,
    message TEXT NOT NULL,
    details_json TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(session_id) REFERENCES test_sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS screenshots (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL,
    test_case_id TEXT,
    filename TEXT NOT NULL,
    caption TEXT NOT NULL,
    masked INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    FOREIGN KEY(session_id) REFERENCES test_sessions(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bugs (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    owner_id TEXT NOT NULL,
    title TEXT NOT NULL,
    severity TEXT NOT NULL,
    confidence TEXT NOT NULL,
    platform TEXT NOT NULL,
    status TEXT NOT NULL,
    reproducibility TEXT NOT NULL,
    screenshot_id TEXT,
    logs_excerpt TEXT,
    repro_steps_json TEXT NOT NULL DEFAULT '[]',
    expected_behavior TEXT NOT NULL,
    actual_behavior TEXT NOT NULL,
    ai_explanation TEXT NOT NULL,
    suggested_fix TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY(session_id) REFERENCES test_sessions(id) ON DELETE CASCADE,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS android_runners (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    name TEXT NOT NULL,
    runner_url TEXT NOT NULL,
    token_hash TEXT NOT NULL,
    device_model TEXT,
    android_version TEXT,
    capabilities_json TEXT NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'disconnected',
    last_heartbeat_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS apk_artifacts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    session_id TEXT,
    owner_id TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    stored_filename TEXT NOT NULL,
    size_bytes INTEGER NOT NULL,
    sha256 TEXT NOT NULL,
    package_metadata_json TEXT NOT NULL DEFAULT '{}',
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id) ON DELETE CASCADE,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    owner_id TEXT PRIMARY KEY,
    ai_model TEXT NOT NULL DEFAULT 'gemini-4-hydrogen',
    max_execution_sec INTEGER NOT NULL DEFAULT 90,
    browser_headless INTEGER NOT NULL DEFAULT 1,
    browser_viewport TEXT NOT NULL DEFAULT '1440x900',
    retention_hours INTEGER NOT NULL DEFAULT 24,
    notifications_json TEXT NOT NULL DEFAULT '{"session_completed":true,"critical_bug_found":true,"security_alert":true}',
    updated_at TEXT NOT NULL,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    actor_email TEXT NOT NULL,
    action TEXT NOT NULL,
    resource_type TEXT NOT NULL,
    resource_id TEXT,
    severity TEXT NOT NULL CHECK(severity IN ('info', 'warning', 'security')),
    details_json TEXT,
    ip_address TEXT,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cloud_providers (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    provider TEXT NOT NULL CHECK(provider IN ('appetize', 'browserstack')),
    label TEXT NOT NULL,
    encrypted_credentials TEXT NOT NULL,
    hint TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'connected',
    last_verified_at TEXT,
    created_at TEXT NOT NULL,
    FOREIGN KEY(owner_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_project ON test_sessions(project_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_owner ON test_sessions(owner_id);
  CREATE INDEX IF NOT EXISTS idx_cases_session ON test_cases(session_id);
  CREATE INDEX IF NOT EXISTS idx_events_session ON session_events(session_id, seq);
  CREATE INDEX IF NOT EXISTS idx_bugs_owner ON bugs(owner_id);
  CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
`);

export function cleanupOrphanedSessionsOnBoot(): void {
  const now = new Date().toISOString();
  const rows = db
    .prepare(`SELECT id, summary_json FROM test_sessions WHERE status IN ('queued', 'planning', 'running', 'paused')`)
    .all() as Array<{ id: string; summary_json: string }>;

  for (const row of rows) {
    let summary: Record<string, unknown> = {};
    try {
      summary = row.summary_json ? JSON.parse(row.summary_json) : {};
    } catch {
      summary = {};
    }
    summary.current_activity = 'Session interrupted by server restart. Launch a new session to run.';
    summary.progress_pct = 100;
    db.prepare(`UPDATE test_sessions SET status = 'stopped', ended_at = ?, summary_json = ? WHERE id = ?`).run(
      now,
      JSON.stringify(summary),
      row.id
    );
  }
}

cleanupOrphanedSessionsOnBoot();

export function getDatabaseHealth(): { ok: boolean; path: string } {
  try {
    const row = db.prepare('SELECT 1 AS ok').get() as { ok: number } | undefined;
    return { ok: row?.ok === 1, path: DB_PATH };
  } catch {
    return { ok: false, path: DB_PATH };
  }
}

