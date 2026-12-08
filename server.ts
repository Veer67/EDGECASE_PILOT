import crypto from 'crypto';
import dotenv from 'dotenv';
import express, { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import multer from 'multer';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  controlSession,
  executeManualBrowserAction,
  getGeminiStatus,
  getInteractiveBrowserState,
  isSessionActiveInMemory,
  runAndroidTestSession,
  runInteractiveAgentPrompt,
  runWebTestSession,
  sessionEventBus,
} from './server/aiOrchestrator.ts';
import {
  connectRemoteAdb,
  disconnectRemoteAdb,
  getAndroidRunnerSummary,
  probeAndroidRunner,
  registerAndroidRunner,
  verifyAndSaveCloudProvider,
} from './server/androidAdapter.ts';
import { APK_TMP_DIR, SCREENSHOTS_DIR, db, getDatabaseHealth } from './server/db.ts';
import { buildSessionReport, renderHtmlReport } from './server/reportExporter.ts';
import {
  SANDBOX_TEMPLATES,
  deleteSandboxFile,
  getActiveSandboxPort,
  getSandboxServerStatus,
  installSandboxTemplate,
  listSandboxFiles,
  readSandboxFile,
  runSandboxCommand,
  startSandboxServer,
  stopSandboxServer,
  writeSandboxFile,
} from './server/sandboxEngine.ts';
import {
  cleanupExpiredApkArtifacts,
  deleteSessionScreenshots,
  generateSessionToken,
  hashPassword,
  hashToken,
  recordAuditLog,
  resolveConfinedPath,
  sanitizeUntrustedText,
  validateApkBuffer,
  validateTargetUrl,
  verifyPassword,
} from './server/security.ts';
import { getPlaywrightStatus } from './server/webEngine.ts';

dotenv.config();

interface AuthedUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'qa_engineer' | 'viewer';
  created_at: string;
}

interface AuthedRequest extends Request {
  user?: AuthedUser;
  authTokenHash?: string;
}

const MAX_CONCURRENT_SESSIONS_PER_USER = 2;
const activeUserSessionCounts = new Map<string, number>();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 100 * 1024 * 1024,
    files: 1,
  },
});

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function getClientIp(req: Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string') return fwd.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const authHeader = req.headers.authorization || '';
  const match = authHeader.match(/^Bearer\s+([a-fA-F0-9]{64})$/);
  if (!match) {
    res.status(401).json({ error: 'Authentication required. Provide a valid Bearer token.' });
    return;
  }

  const tokenHash = hashToken(match[1]);
  const nowIso = new Date().toISOString();
  const row = db
    .prepare(
      `SELECT u.id, u.email, u.name, u.role, u.created_at
       FROM auth_sessions s
       JOIN users u ON s.user_id = u.id
       WHERE s.token_hash = ? AND s.expires_at > ?`
    )
    .get(tokenHash, nowIso) as AuthedUser | undefined;

  if (!row) {
    res.status(401).json({ error: 'Session expired or invalid. Please sign in again.' });
    return;
  }

  req.user = row;
  req.authTokenHash = tokenHash;
  next();
}

function createAuthTokenForUser(userId: string): string {
  const { rawToken, tokenHash } = generateSessionToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO auth_sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt,
    now.toISOString()
  );
  return rawToken;
}

function ensureUserSettings(userId: string): void {
  const existing = db.prepare('SELECT owner_id FROM settings WHERE owner_id = ?').get(userId);
  if (!existing) {
    db.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?, ?)').run(userId, new Date().toISOString());
  }
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Periodic cleanup of expired temporary APK artifacts
  setInterval(() => {
    cleanupExpiredApkArtifacts();
  }, 15 * 60 * 1000);

  // ==========================================
  // AUTHENTICATION & WORKSPACE CLAIM ROUTES
  // ==========================================
  app.get('/api/auth/bootstrap', (_req: Request, res: Response) => {
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    const envPasscodeSet = Boolean((process.env.EDGECASE_ADMIN_PASSCODE || '').trim());
    res.json({
      hasUsers: countRow.cnt > 0,
      passcodeConfigured: envPasscodeSet,
    });
  });

  app.post('/api/auth/claim', (req: Request, res: Response) => {
    const { name, email, password } = req.body || {};
    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    if (countRow.cnt > 0) {
      res.status(403).json({ error: 'Workspace already claimed. Use standard sign in.' });
      return;
    }

    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = sanitizeUntrustedText(String(name || 'Lead QA Engineer'), 80).trim();
    const rawPassword = String(password || '');

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Valid email address is required.' });
      return;
    }
    if (rawPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const userId = crypto.randomUUID();
    const now = new Date().toISOString();
    const passwordHash = hashPassword(rawPassword);

    db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      userId,
      cleanEmail,
      cleanName || 'Lead QA Engineer',
      'admin',
      passwordHash,
      now
    );
    ensureUserSettings(userId);
    const token = createAuthTokenForUser(userId);

    recordAuditLog({
      userId,
      actorEmail: cleanEmail,
      action: 'workspace_owner_claimed',
      resourceType: 'user',
      resourceId: userId,
      severity: 'security',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      token,
      user: { id: userId, email: cleanEmail, name: cleanName || 'Lead QA Engineer', role: 'admin', created_at: now },
    });
  });

  app.post('/api/auth/register', (req: Request, res: Response) => {
    const { name, email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = sanitizeUntrustedText(String(name || ''), 80).trim();
    const rawPassword = String(password || '');

    if (!cleanName || !cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      res.status(400).json({ error: 'Name and valid email are required.' });
      return;
    }
    if (rawPassword.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters.' });
      return;
    }

    const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
    if (existing) {
      res.status(409).json({ error: 'An account with this email already exists.' });
      return;
    }

    const countRow = db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number };
    const role: 'admin' | 'qa_engineer' = countRow.cnt === 0 ? 'admin' : 'qa_engineer';
    const userId = crypto.randomUUID();
    const now = new Date().toISOString();

    db.prepare('INSERT INTO users (id, email, name, role, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(
      userId,
      cleanEmail,
      cleanName,
      role,
      hashPassword(rawPassword),
      now
    );
    ensureUserSettings(userId);
    const token = createAuthTokenForUser(userId);

    recordAuditLog({
      userId,
      actorEmail: cleanEmail,
      action: 'user_registered',
      resourceType: 'user',
      resourceId: userId,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      token,
      user: { id: userId, email: cleanEmail, name: cleanName, role, created_at: now },
    });
  });

  app.post('/api/auth/login', (req: Request, res: Response) => {
    const { email, password } = req.body || {};
    const cleanEmail = String(email || '').trim().toLowerCase();
    const rawPassword = String(password || '');
    const envPasscode = (process.env.EDGECASE_ADMIN_PASSCODE || '').trim();

    if (!cleanEmail || !rawPassword) {
      res.status(400).json({ error: 'Email and password are required.' });
      return;
    }

    const user = db
      .prepare('SELECT id, email, name, role, password_hash, created_at FROM users WHERE email = ?')
      .get(cleanEmail) as (AuthedUser & { password_hash: string }) | undefined;

    if (!user) {
      recordAuditLog({
        actorEmail: cleanEmail,
        action: 'auth_login_failed',
        resourceType: 'auth',
        severity: 'security',
        details: { reason: 'unknown_user' },
        ipAddress: getClientIp(req),
      });
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    const passcodeOverrideValid =
      user.role === 'admin' &&
      envPasscode.length > 0 &&
      rawPassword.length === envPasscode.length &&
      crypto.timingSafeEqual(Buffer.from(rawPassword), Buffer.from(envPasscode));

    if (!passcodeOverrideValid && !verifyPassword(rawPassword, user.password_hash)) {
      recordAuditLog({
        userId: user.id,
        actorEmail: cleanEmail,
        action: 'auth_login_failed',
        resourceType: 'auth',
        severity: 'security',
        details: { reason: 'invalid_password' },
        ipAddress: getClientIp(req),
      });
      res.status(401).json({ error: 'Invalid credentials.' });
      return;
    }

    ensureUserSettings(user.id);
    const token = createAuthTokenForUser(user.id);

    recordAuditLog({
      userId: user.id,
      actorEmail: user.email,
      action: 'auth_login_success',
      resourceType: 'auth',
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.json({
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        created_at: user.created_at,
      },
    });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res: Response) => {
    if (req.authTokenHash) {
      db.prepare('DELETE FROM auth_sessions WHERE token_hash = ?').run(req.authTokenHash);
    }
    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'auth_logout',
      resourceType: 'auth',
      severity: 'info',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.post('/api/auth/change-password', requireAuth, (req: AuthedRequest, res: Response) => {
    const { currentPassword, newPassword } = req.body || {};
    if (!currentPassword || !newPassword || String(newPassword).length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters.' });
      return;
    }
    const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as {
      password_hash: string;
    };
    if (!verifyPassword(String(currentPassword), row.password_hash)) {
      res.status(403).json({ error: 'Current password is incorrect.' });
      return;
    }
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(String(newPassword)),
      req.user!.id
    );
    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'password_changed',
      resourceType: 'user',
      resourceId: req.user!.id,
      severity: 'security',
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // ==========================================
  // OVERVIEW & INTEGRATIONS
  // ==========================================
  app.get('/api/overview', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.id;
    const totalProjects = (
      db.prepare('SELECT COUNT(*) AS cnt FROM projects WHERE owner_id = ? AND archived = 0').get(uid) as { cnt: number }
    ).cnt;
    const totalSessions = (
      db.prepare('SELECT COUNT(*) AS cnt FROM test_sessions WHERE owner_id = ?').get(uid) as { cnt: number }
    ).cnt;

    const caseStats = db
      .prepare(
        `SELECT tc.status, COUNT(*) AS cnt
         FROM test_cases tc
         JOIN test_sessions ts ON tc.session_id = ts.id
         WHERE ts.owner_id = ?
         GROUP BY tc.status`
      )
      .all(uid) as Array<{ status: string; cnt: number }>;

    const testsPassed = caseStats.find((r) => r.status === 'passed')?.cnt || 0;
    const testsFailed = caseStats.find((r) => r.status === 'failed')?.cnt || 0;

    const issuesRequiringReview = (
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM bugs WHERE owner_id = ? AND status IN ('new', 'needs_review', 'reopened')`)
        .get(uid) as { cnt: number }
    ).cnt;

    const recentProjects = db
      .prepare('SELECT * FROM projects WHERE owner_id = ? AND archived = 0 ORDER BY updated_at DESC LIMIT 5')
      .all(uid) as Array<Record<string, any>>;

    const recentBugs = db
      .prepare(
        `SELECT b.*, p.name AS project_name
         FROM bugs b
         JOIN projects p ON b.project_id = p.id
         WHERE b.owner_id = ?
         ORDER BY b.created_at DESC LIMIT 6`
      )
      .all(uid) as Array<Record<string, any>>;

    const timeline = db
      .prepare(
        `SELECT id, action, resource_type, resource_id, severity, details_json, created_at
         FROM audit_logs
         WHERE user_id = ?
         ORDER BY created_at DESC LIMIT 12`
      )
      .all(uid) as Array<Record<string, any>>;

    res.json({
      stats: {
        totalProjects,
        totalSessions,
        testsPassed,
        testsFailed,
        issuesRequiringReview,
      },
      recentProjects: recentProjects.map((p) => ({
        ...p,
        archived: Boolean(p.archived),
        default_config: safeJsonParse(p.default_config_json, {}),
      })),
      recentBugs: recentBugs.map((b) => ({
        ...b,
        repro_steps: safeJsonParse(b.repro_steps_json, []),
        screenshot_url: b.screenshot_id ? `/api/sessions/${b.session_id}/screenshots/${b.screenshot_id}` : null,
      })),
      timeline: timeline.map((t) => ({
        ...t,
        details: safeJsonParse(t.details_json, null),
      })),
    });
  });

  app.get('/api/integrations/status', requireAuth, async (req: AuthedRequest, res: Response) => {
    const gemini = getGeminiStatus();
    const playwright = await getPlaywrightStatus();
    const android = await getAndroidRunnerSummary(req.user!.id);
    const dbHealth = getDatabaseHealth();

    res.json({
      items: [
        {
          id: 'gemini',
          name: 'Gemini AI Orchestrator',
          status: gemini.status,
          detail: gemini.detail,
          metadata: { models: gemini.availableModels },
        },
        {
          id: 'playwright',
          name: 'Playwright Web Runner',
          status: playwright.status,
          detail: playwright.detail,
          metadata: { version: playwright.version, executablePath: playwright.executablePath ? 'Detected' : 'Missing' },
        },
        {
          id: 'android_runner',
          name: 'Android Automation & Cloud Runners',
          status: android.overallStatus,
          detail: android.detail,
          metadata: {
            runner_count: android.runners.length,
            adb_installed: android.adb.installed,
            cloud_providers: android.cloudProviders.length,
          },
        },
        {
          id: 'database',
          name: 'SQLite Persistent Store',
          status: dbHealth.ok ? 'connected' : 'error',
          detail: dbHealth.ok ? 'SQLite WAL database healthy and enforcing parameterized queries.' : 'Database unreachable.',
        },
        {
          id: 'report_exporter',
          name: 'Report Exporter (JSON / HTML)',
          status: 'connected',
          detail: 'Modular JSON and standalone escaped HTML exporter active.',
        },
      ],
      runners: android.runners,
      adb: android.adb,
      cloudProviders: android.cloudProviders,
    });
  });

  // ==========================================
  // PROJECTS CRUD
  // ==========================================
  app.get('/api/projects', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT p.*,
          (SELECT COUNT(*) FROM test_sessions ts WHERE ts.project_id = p.id) AS session_count,
          (SELECT COUNT(*) FROM bugs b WHERE b.project_id = p.id AND b.status != 'resolved') AS open_bug_count,
          (SELECT MAX(created_at) FROM test_sessions ts WHERE ts.project_id = p.id) AS last_session_at
         FROM projects p
         WHERE p.owner_id = ?
         ORDER BY p.archived ASC, p.updated_at DESC`
      )
      .all(req.user!.id) as Array<Record<string, any>>;

    res.json({
      projects: rows.map((p) => ({
        id: p.id,
        owner_id: p.owner_id,
        name: p.name,
        description: p.description,
        platform_type: p.platform_type,
        target_url: p.target_url,
        package_name: p.package_name,
        default_config: safeJsonParse(p.default_config_json, {}),
        archived: Boolean(p.archived),
        created_at: p.created_at,
        updated_at: p.updated_at,
        session_count: p.session_count || 0,
        open_bug_count: p.open_bug_count || 0,
        last_session_at: p.last_session_at || null,
      })),
    });
  });

  app.post('/api/projects', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { name, description, platform_type, target_url, package_name, default_config } = req.body || {};
    const cleanName = sanitizeUntrustedText(String(name || ''), 120).trim();
    if (!cleanName) {
      res.status(400).json({ error: 'Project name is required.' });
      return;
    }

    const pType = ['web', 'android', 'both'].includes(platform_type) ? platform_type : 'web';
    let normalizedUrl: string | null = null;
    if (target_url && String(target_url).trim()) {
      const check = await validateTargetUrl(String(target_url));
      if (!check.valid) {
        recordAuditLog({
          userId: req.user!.id,
          actorEmail: req.user!.email,
          action: 'ssrf_url_blocked',
          resourceType: 'project',
          severity: 'security',
          details: { target_url: String(target_url), reason: check.reason },
          ipAddress: getClientIp(req),
        });
        res.status(400).json({ error: check.reason });
        return;
      }
      normalizedUrl = check.normalizedUrl || null;
    }

    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO projects (id, owner_id, name, description, platform_type, target_url, package_name, default_config_json, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
    ).run(
      id,
      req.user!.id,
      cleanName,
      sanitizeUntrustedText(String(description || ''), 500),
      pType,
      normalizedUrl,
      package_name ? sanitizeUntrustedText(String(package_name), 160) : null,
      JSON.stringify(default_config || {}),
      now,
      now
    );

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'project_created',
      resourceType: 'project',
      resourceId: id,
      severity: 'info',
      details: { name: cleanName, platform_type: pType },
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      project: {
        id,
        owner_id: req.user!.id,
        name: cleanName,
        description: sanitizeUntrustedText(String(description || ''), 500),
        platform_type: pType,
        target_url: normalizedUrl,
        package_name: package_name || null,
        default_config: default_config || {},
        archived: false,
        created_at: now,
        updated_at: now,
      },
    });
  });

  app.patch('/api/projects/:id', requireAuth, async (req: AuthedRequest, res: Response) => {
    const existing = db
      .prepare('SELECT * FROM projects WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as Record<string, any> | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const { name, description, platform_type, target_url, package_name, default_config, archived } = req.body || {};

    let normalizedUrl = existing.target_url;
    if (target_url !== undefined) {
      if (!target_url || !String(target_url).trim()) {
        normalizedUrl = null;
      } else {
        const check = await validateTargetUrl(String(target_url));
        if (!check.valid) {
          res.status(400).json({ error: check.reason });
          return;
        }
        normalizedUrl = check.normalizedUrl || null;
      }
    }

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE projects
       SET name = ?, description = ?, platform_type = ?, target_url = ?, package_name = ?, default_config_json = ?, archived = ?, updated_at = ?
       WHERE id = ? AND owner_id = ?`
    ).run(
      name !== undefined ? sanitizeUntrustedText(String(name), 120).trim() || existing.name : existing.name,
      description !== undefined ? sanitizeUntrustedText(String(description), 500) : existing.description,
      ['web', 'android', 'both'].includes(platform_type) ? platform_type : existing.platform_type,
      normalizedUrl,
      package_name !== undefined ? (package_name ? sanitizeUntrustedText(String(package_name), 160) : null) : existing.package_name,
      default_config !== undefined ? JSON.stringify(default_config) : existing.default_config_json,
      archived !== undefined ? (archived ? 1 : 0) : existing.archived,
      now,
      req.params.id,
      req.user!.id
    );

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: archived !== undefined ? (archived ? 'project_archived' : 'project_unarchived') : 'project_updated',
      resourceType: 'project',
      resourceId: req.params.id,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.delete('/api/projects/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const existing = db
      .prepare('SELECT id, name FROM projects WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as { id: string; name: string } | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }

    const sessions = db
      .prepare('SELECT id FROM test_sessions WHERE project_id = ? AND owner_id = ?')
      .all(req.params.id, req.user!.id) as Array<{ id: string }>;
    for (const s of sessions) {
      controlSession(s.id, 'stop');
      deleteSessionScreenshots(s.id);
    }

    db.prepare('DELETE FROM projects WHERE id = ? AND owner_id = ?').run(req.params.id, req.user!.id);

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'project_deleted',
      resourceType: 'project',
      resourceId: req.params.id,
      severity: 'warning',
      details: { name: existing.name },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ==========================================
  // WEB & ANDROID TEST SESSIONS + SSE STREAM
  // ==========================================
  app.get('/api/sessions', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT ts.*, p.name AS project_name
         FROM test_sessions ts
         JOIN projects p ON ts.project_id = p.id
         WHERE ts.owner_id = ?
         ORDER BY ts.created_at DESC`
      )
      .all(req.user!.id) as Array<Record<string, any>>;

    res.json({
      sessions: rows.map((s) => ({
        id: s.id,
        project_id: s.project_id,
        project_name: s.project_name,
        owner_id: s.owner_id,
        platform: s.platform,
        target: s.target,
        status: s.status,
        config: safeJsonParse(s.config_json, {}),
        plan: safeJsonParse(s.plan_json, null),
        summary: safeJsonParse(s.summary_json, {}),
        started_at: s.started_at,
        ended_at: s.ended_at,
        created_at: s.created_at,
      })),
    });
  });

  app.post('/api/sessions/web', requireAuth, async (req: AuthedRequest, res: Response) => {
    const {
      project_id,
      target_url,
      test_username,
      instructions,
      scopes,
      max_execution_sec,
      browser,
      authorized_confirmed,
    } = req.body || {};

    if (!authorized_confirmed) {
      res.status(400).json({ error: 'Explicit authorization confirmation is required before running a test.' });
      return;
    }

    const project = db
      .prepare('SELECT id, name FROM projects WHERE id = ? AND owner_id = ?')
      .get(project_id, req.user!.id) as { id: string; name: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }

    const rawUrlStr = String(target_url || '').trim();
    const activeSandboxPort = getActiveSandboxPort(req.user!.id);
    let normalizedTargetUrl: string | null = null;
    let allowedLocalPort: number | null = null;

    if (activeSandboxPort && rawUrlStr) {
      try {
        const parsed = new URL(rawUrlStr);
        if (
          parsed.protocol === 'http:' &&
          (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
          Number(parsed.port || 80) === activeSandboxPort
        ) {
          normalizedTargetUrl = parsed.toString();
          allowedLocalPort = activeSandboxPort;
        }
      } catch {
        // fall through to normal validation
      }
    }

    if (!normalizedTargetUrl) {
      const urlCheck = await validateTargetUrl(rawUrlStr);
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        recordAuditLog({
          userId: req.user!.id,
          actorEmail: req.user!.email,
          action: 'ssrf_url_blocked',
          resourceType: 'test_session',
          severity: 'security',
          details: { target_url: rawUrlStr, reason: urlCheck.reason },
          ipAddress: getClientIp(req),
        });
        res.status(400).json({ error: urlCheck.reason });
        return;
      }
      normalizedTargetUrl = urlCheck.normalizedUrl;
    }

    const currentCount = activeUserSessionCounts.get(req.user!.id) || 0;
    if (currentCount >= MAX_CONCURRENT_SESSIONS_PER_USER) {
      res.status(429).json({
        error: `Concurrency limit reached (${MAX_CONCURRENT_SESSIONS_PER_USER} active sessions max). Stop or wait for an active run.`,
      });
      return;
    }

    const gemini = getGeminiStatus();
    if (gemini.status !== 'connected') {
      res.status(503).json({ error: gemini.detail });
      return;
    }

    const pw = await getPlaywrightStatus();
    if (pw.status !== 'connected') {
      res.status(503).json({ error: pw.detail });
      return;
    }

    const userSettings = db.prepare('SELECT * FROM settings WHERE owner_id = ?').get(req.user!.id) as
      | Record<string, any>
      | undefined;

    const sessionId = crypto.randomUUID();
    const now = new Date().toISOString();
    const cleanScopes = Array.isArray(scopes) && scopes.length > 0 ? scopes.map(String) : ['Basic functionality', 'Error detection'];
    const execLimit = Math.min(Math.max(Number(max_execution_sec) || userSettings?.max_execution_sec || 90, 20), 240);
    const aiModel = userSettings?.ai_model || 'gemini-4-hydrogen';
    const viewport = userSettings?.browser_viewport || '1440x900';

    const config = {
      scopes: cleanScopes,
      max_execution_sec: execLimit,
      browser: browser || 'chromium-headless',
      ai_model: aiModel,
      test_username: test_username ? sanitizeUntrustedText(String(test_username), 100) : undefined,
      instructions: instructions ? sanitizeUntrustedText(String(instructions), 800) : undefined,
      authorized_confirmed: true,
    };

    const initialSummary = {
      total_cases: 0,
      passed: 0,
      failed: 0,
      inconclusive: 0,
      confirmed_bugs: 0,
      suspected_issues: 0,
      duration_ms: 0,
      current_activity: 'Queued for isolated browser execution...',
      progress_pct: 0,
    };

    db.prepare(
      `INSERT INTO test_sessions (id, project_id, owner_id, platform, target, status, config_json, summary_json, created_at)
       VALUES (?, ?, ?, 'web', ?, 'queued', ?, ?, ?)`
    ).run(sessionId, project.id, req.user!.id, normalizedTargetUrl, JSON.stringify(config), JSON.stringify(initialSummary), now);

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'web_test_session_created',
      resourceType: 'test_session',
      resourceId: sessionId,
      severity: 'info',
      details: { target: normalizedTargetUrl, scopes: cleanScopes, max_execution_sec: execLimit },
      ipAddress: getClientIp(req),
    });

    activeUserSessionCounts.set(req.user!.id, currentCount + 1);
    runWebTestSession({
      sessionId,
      projectId: project.id,
      ownerId: req.user!.id,
      actorEmail: req.user!.email,
      targetUrl: normalizedTargetUrl,
      scopes: cleanScopes,
      maxExecutionSec: execLimit,
      aiModel,
      viewport,
      testUsername: config.test_username,
      instructions: config.instructions,
      allowedLocalPort,
    }).finally(() => {
      const c = activeUserSessionCounts.get(req.user!.id) || 1;
      activeUserSessionCounts.set(req.user!.id, Math.max(0, c - 1));
    });

    res.status(201).json({ sessionId, status: 'queued' });
  });

  app.post('/api/sessions/android', requireAuth, upload.single('apk'), async (req: AuthedRequest, res: Response) => {
    const {
      project_id,
      app_description,
      instructions,
      runner_id,
      max_execution_sec,
      execution_target,
      cloud_provider_id,
      adb_serial,
    } = req.body || {};

    const project = db
      .prepare('SELECT id, name FROM projects WHERE id = ? AND owner_id = ?')
      .get(project_id, req.user!.id) as { id: string; name: string } | undefined;
    if (!project) {
      res.status(404).json({ error: 'Selected project not found.' });
      return;
    }

    if (!req.file) {
      res.status(400).json({ error: 'APK file upload is required.' });
      return;
    }

    const validation = validateApkBuffer(req.file.buffer, req.file.originalname);
    if (!validation.valid) {
      recordAuditLog({
        userId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'apk_upload_rejected',
        resourceType: 'apk_artifact',
        severity: 'security',
        details: { filename: req.file.originalname, reason: validation.reason },
        ipAddress: getClientIp(req),
      });
      res.status(400).json({ error: validation.reason });
      return;
    }

    const artifactId = crypto.randomUUID();
    const storedFilename = `${artifactId}.apk`;
    const storedPath = resolveConfinedPath(APK_TMP_DIR, [storedFilename]);
    fs.writeFileSync(storedPath, req.file.buffer);

    const sha256 = crypto.createHash('sha256').update(req.file.buffer).digest('hex');
    const now = new Date();
    const userSettings = db.prepare('SELECT ai_model, retention_hours FROM settings WHERE owner_id = ?').get(req.user!.id) as
      | { ai_model: string; retention_hours: number }
      | undefined;
    const retentionHours = userSettings?.retention_hours || 24;
    const expiresAt = new Date(now.getTime() + retentionHours * 3600 * 1000).toISOString();

    const sessionId = crypto.randomUUID();

    db.prepare(
      `INSERT INTO apk_artifacts (id, project_id, session_id, owner_id, original_filename, stored_filename, size_bytes, sha256, package_metadata_json, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      artifactId,
      project.id,
      sessionId,
      req.user!.id,
      sanitizeUntrustedText(req.file.originalname, 120),
      storedFilename,
      req.file.size,
      sha256,
      JSON.stringify({ app_description: sanitizeUntrustedText(String(app_description || ''), 500) }),
      expiresAt,
      now.toISOString()
    );

    const targetMode: 'static_only' | 'appetize' | 'browserstack' | 'adb' = ['appetize', 'browserstack', 'adb'].includes(
      execution_target
    )
      ? execution_target
      : 'static_only';

    const execLimit = Math.min(Math.max(Number(max_execution_sec) || 120, 30), 300);
    const aiModel = userSettings?.ai_model || 'gemini-4-hydrogen';

    const config = {
      max_execution_sec: execLimit,
      runner_id: runner_id || null,
      execution_target: targetMode,
      cloud_provider_id: cloud_provider_id || null,
      adb_serial: adb_serial || null,
      apk_artifact_id: artifactId,
      apk_filename: sanitizeUntrustedText(req.file.originalname, 120),
      app_description: sanitizeUntrustedText(String(app_description || ''), 500),
      instructions: instructions ? sanitizeUntrustedText(String(instructions), 800) : undefined,
    };

    const summary = {
      total_cases: 0,
      passed: 0,
      failed: 0,
      inconclusive: 0,
      confirmed_bugs: 0,
      suspected_issues: 0,
      duration_ms: 0,
      current_activity: 'Queued for APK binary analysis and Android execution...',
      progress_pct: 5,
    };

    db.prepare(
      `INSERT INTO test_sessions (id, project_id, owner_id, platform, target, status, config_json, summary_json, created_at)
       VALUES (?, ?, ?, 'android', ?, 'queued', ?, ?, ?)`
    ).run(
      sessionId,
      project.id,
      req.user!.id,
      sanitizeUntrustedText(req.file.originalname, 120),
      JSON.stringify(config),
      JSON.stringify(summary),
      now.toISOString()
    );

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'android_session_started',
      resourceType: 'test_session',
      resourceId: sessionId,
      severity: 'info',
      details: { filename: req.file.originalname, size_bytes: req.file.size, sha256, execution_target: targetMode },
      ipAddress: getClientIp(req),
    });

    runAndroidTestSession({
      sessionId,
      projectId: project.id,
      ownerId: req.user!.id,
      actorEmail: req.user!.email,
      apkPath: storedPath,
      originalFilename: req.file.originalname,
      appDescription: config.app_description,
      instructions: config.instructions,
      maxExecutionSec: execLimit,
      aiModel,
      executionTarget: targetMode,
      cloudProviderId: cloud_provider_id ? String(cloud_provider_id) : null,
      adbSerial: adb_serial ? String(adb_serial) : null,
    });

    res.status(201).json({
      sessionId,
      artifactId,
      status: 'queued',
      executionTarget: targetMode,
    });
  });

  app.get('/api/sessions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const session = db
      .prepare(
        `SELECT ts.*, p.name AS project_name
         FROM test_sessions ts
         JOIN projects p ON ts.project_id = p.id
         WHERE ts.id = ? AND ts.owner_id = ?`
      )
      .get(req.params.id, req.user!.id) as Record<string, any> | undefined;

    if (!session) {
      res.status(404).json({ error: 'Test session not found.' });
      return;
    }

    const cases = db
      .prepare('SELECT * FROM test_cases WHERE session_id = ? ORDER BY created_at ASC')
      .all(req.params.id) as Array<Record<string, any>>;

    const events = db
      .prepare('SELECT * FROM session_events WHERE session_id = ? ORDER BY seq ASC')
      .all(req.params.id) as Array<Record<string, any>>;

    const screenshots = db
      .prepare('SELECT id, session_id, test_case_id, caption, masked, created_at FROM screenshots WHERE session_id = ? ORDER BY created_at ASC')
      .all(req.params.id) as Array<Record<string, any>>;

    res.json({
      session: {
        id: session.id,
        project_id: session.project_id,
        project_name: session.project_name,
        owner_id: session.owner_id,
        platform: session.platform,
        target: session.target,
        status: session.status,
        config: safeJsonParse(session.config_json, {}),
        plan: safeJsonParse(session.plan_json, null),
        summary: safeJsonParse(session.summary_json, {}),
        started_at: session.started_at,
        ended_at: session.ended_at,
        created_at: session.created_at,
      },
      cases: cases.map((c) => ({
        ...c,
        steps: safeJsonParse(c.steps_json, []),
      })),
      events: events.map((e) => ({
        ...e,
        details: safeJsonParse(e.details_json, null),
      })),
      screenshots: screenshots.map((s) => ({
        ...s,
        masked: Boolean(s.masked),
        url: `/api/sessions/${session.id}/screenshots/${s.id}`,
      })),
      activeInMemory: isSessionActiveInMemory(session.id),
    });
  });

  app.post('/api/sessions/:id/control', requireAuth, (req: AuthedRequest, res: Response) => {
    const session = db
      .prepare('SELECT id, status FROM test_sessions WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as { id: string; status: string } | undefined;

    if (!session) {
      res.status(404).json({ error: 'Test session not found.' });
      return;
    }

    const command = req.body?.command;
    if (!['pause', 'resume', 'stop'].includes(command)) {
      res.status(400).json({ error: 'Invalid control command.' });
      return;
    }

    const ok = controlSession(session.id, command);
    if (!ok) {
      res.status(409).json({ error: 'Session is not currently executing in memory.' });
      return;
    }

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: `session_control_${command}`,
      resourceType: 'test_session',
      resourceId: session.id,
      severity: 'info',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.delete('/api/sessions/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const session = db
      .prepare('SELECT id FROM test_sessions WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    controlSession(req.params.id, 'stop');
    deleteSessionScreenshots(req.params.id);
    db.prepare('DELETE FROM test_sessions WHERE id = ? AND owner_id = ?').run(req.params.id, req.user!.id);

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'session_deleted',
      resourceType: 'test_session',
      resourceId: req.params.id,
      severity: 'warning',
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  app.get('/api/sessions/:id/stream', requireAuth, (req: AuthedRequest, res: Response) => {
    const session = db
      .prepare('SELECT id FROM test_sessions WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id);
    if (!session) {
      res.status(404).json({ error: 'Session not found.' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const onEvent = (evt: unknown) => {
      res.write(`event: session_event\ndata: ${JSON.stringify(evt)}\n\n`);
    };
    const onSummary = (summary: unknown) => {
      res.write(`event: summary\ndata: ${JSON.stringify(summary)}\n\n`);
    };

    sessionEventBus.on(`session:${req.params.id}`, onEvent);
    sessionEventBus.on(`summary:${req.params.id}`, onSummary);

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sessionEventBus.off(`session:${req.params.id}`, onEvent);
      sessionEventBus.off(`summary:${req.params.id}`, onSummary);
    });
  });

  app.get('/api/sessions/:sessionId/screenshots/:shotId', requireAuth, (req: AuthedRequest, res: Response) => {
    const row = db
      .prepare(
        `SELECT sc.filename
         FROM screenshots sc
         JOIN test_sessions ts ON sc.session_id = ts.id
         WHERE sc.id = ? AND sc.session_id = ? AND ts.owner_id = ?`
      )
      .get(req.params.shotId, req.params.sessionId, req.user!.id) as { filename: string } | undefined;

    if (!row) {
      res.status(404).json({ error: 'Screenshot not found.' });
      return;
    }

    try {
      const filePath = resolveConfinedPath(SCREENSHOTS_DIR, [req.params.sessionId, row.filename]);
      if (!fs.existsSync(filePath)) {
        res.status(404).json({ error: 'Screenshot file removed.' });
        return;
      }
      res.setHeader('Content-Type', row.filename.endsWith('.png') ? 'image/png' : 'image/jpeg');
      res.setHeader('Cache-Control', 'private, max-age=300');
      res.sendFile(filePath);
    } catch {
      res.status(403).json({ error: 'Access denied.' });
    }
  });

  // ==========================================
  // REPORTS (JSON + HTML)
  // ==========================================
  app.get('/api/reports/:sessionId', requireAuth, (req: AuthedRequest, res: Response) => {
    const report = buildSessionReport(req.params.sessionId, req.user!.id, false);
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }
    res.json({ report });
  });

  app.get('/api/reports/:sessionId/download', requireAuth, (req: AuthedRequest, res: Response) => {
    const format = req.query.format === 'html' ? 'html' : 'json';
    const report = buildSessionReport(req.params.sessionId, req.user!.id, format === 'html');
    if (!report) {
      res.status(404).json({ error: 'Report not found.' });
      return;
    }

    if (format === 'html') {
      const html = renderHtmlReport(report);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="edgecase-report-${req.params.sessionId.slice(0, 8)}.html"`);
      res.send(html);
      return;
    }

    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="edgecase-report-${req.params.sessionId.slice(0, 8)}.json"`);
    res.send(JSON.stringify(report, null, 2));
  });

  // ==========================================
  // BUG EXPLORER
  // ==========================================
  app.get('/api/bugs', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare(
        `SELECT b.*, p.name AS project_name
         FROM bugs b
         JOIN projects p ON b.project_id = p.id
         WHERE b.owner_id = ?
         ORDER BY b.created_at DESC`
      )
      .all(req.user!.id) as Array<Record<string, any>>;

    res.json({
      bugs: rows.map((b) => ({
        ...b,
        repro_steps: safeJsonParse(b.repro_steps_json, []),
        screenshot_url: b.screenshot_id ? `/api/sessions/${b.session_id}/screenshots/${b.screenshot_id}` : null,
      })),
    });
  });

  app.patch('/api/bugs/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    const bug = db
      .prepare('SELECT id, title FROM bugs WHERE id = ? AND owner_id = ?')
      .get(req.params.id, req.user!.id) as { id: string; title: string } | undefined;
    if (!bug) {
      res.status(404).json({ error: 'Bug not found.' });
      return;
    }

    const { status, severity } = req.body || {};
    const validStatuses = ['new', 'confirmed', 'needs_review', 'resolved', 'reopened'];
    const validSeverities = ['critical', 'high', 'medium', 'low'];

    if (status && !validStatuses.includes(status)) {
      res.status(400).json({ error: 'Invalid bug status.' });
      return;
    }
    if (severity && !validSeverities.includes(severity)) {
      res.status(400).json({ error: 'Invalid bug severity.' });
      return;
    }

    const now = new Date().toISOString();
    if (status) {
      db.prepare('UPDATE bugs SET status = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
        status,
        now,
        req.params.id,
        req.user!.id
      );
    }
    if (severity) {
      db.prepare('UPDATE bugs SET severity = ?, updated_at = ? WHERE id = ? AND owner_id = ?').run(
        severity,
        now,
        req.params.id,
        req.user!.id
      );
    }

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'bug_triaged',
      resourceType: 'bug',
      resourceId: req.params.id,
      severity: 'info',
      details: { status, severity },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ==========================================
  // ANDROID RUNNERS API
  // ==========================================
  app.post('/api/runners/register', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { name, runner_url, device_model, android_version } = req.body || {};
    if (!name || !runner_url) {
      res.status(400).json({ error: 'Runner name and endpoint URL are required.' });
      return;
    }

    try {
      const result = await registerAndroidRunner({
        ownerId: req.user!.id,
        actorEmail: req.user!.email,
        name: String(name),
        runnerUrl: String(runner_url),
        deviceModel: device_model ? String(device_model) : undefined,
        androidVersion: android_version ? String(android_version) : undefined,
      });
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to register runner.' });
    }
  });

  app.post('/api/runners/:id/probe', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await probeAndroidRunner(req.params.id, req.user!.id);
      res.json(result);
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'Runner probe failed.' });
    }
  });

  app.delete('/api/runners/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM android_runners WHERE id = ? AND owner_id = ?').run(req.params.id, req.user!.id);
    res.json({ ok: true });
  });

  // Remote ADB connect / disconnect
  app.post('/api/runners/adb/connect', requireAuth, async (req: AuthedRequest, res: Response) => {
    const endpoint = String(req.body?.endpoint || '');
    const result = await connectRemoteAdb(endpoint);
    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: result.connected ? 'adb_remote_connected' : 'adb_remote_connect_failed',
      resourceType: 'android_runner',
      severity: result.connected ? 'info' : 'warning',
      details: { endpoint, message: result.message },
      ipAddress: getClientIp(req),
    });
    if (!result.connected) {
      res.status(400).json({ error: result.message });
      return;
    }
    res.json(result);
  });

  app.post('/api/runners/adb/disconnect', requireAuth, async (req: AuthedRequest, res: Response) => {
    const serial = String(req.body?.serial || '');
    await disconnectRemoteAdb(serial);
    res.json({ ok: true });
  });

  // Hosted Cloud Android Providers (Appetize.io / BrowserStack)
  app.post('/api/cloud-providers', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { provider, label, api_key, username, access_key } = req.body || {};
    if (provider !== 'appetize' && provider !== 'browserstack') {
      res.status(400).json({ error: 'Unsupported provider. Choose appetize or browserstack.' });
      return;
    }
    try {
      const saved = await verifyAndSaveCloudProvider({
        ownerId: req.user!.id,
        actorEmail: req.user!.email,
        provider,
        label: String(label || provider),
        apiKey: api_key ? String(api_key) : undefined,
        username: username ? String(username) : undefined,
        accessKey: access_key ? String(access_key) : undefined,
      });
      res.status(201).json({ provider: saved });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cloud provider verification failed.' });
    }
  });

  app.delete('/api/cloud-providers/:id', requireAuth, (req: AuthedRequest, res: Response) => {
    db.prepare('DELETE FROM cloud_providers WHERE id = ? AND owner_id = ?').run(req.params.id, req.user!.id);
    res.json({ ok: true });
  });

  // External runner heartbeat endpoint (authenticated via runner token)
  app.post('/api/runners/:id/heartbeat', (req: Request, res: Response) => {
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
    if (!token) {
      res.status(401).json({ error: 'Runner Bearer token required.' });
      return;
    }

    const runner = db.prepare('SELECT id, token_hash FROM android_runners WHERE id = ?').get(req.params.id) as
      | { id: string; token_hash: string }
      | undefined;
    if (!runner || runner.token_hash !== hashToken(token)) {
      res.status(401).json({ error: 'Invalid runner credentials.' });
      return;
    }

    const { device_model, android_version, capabilities } = req.body || {};
    db.prepare(
      `UPDATE android_runners
       SET status = 'connected', device_model = COALESCE(?, device_model), android_version = COALESCE(?, android_version), capabilities_json = ?, last_heartbeat_at = ?
       WHERE id = ?`
    ).run(
      device_model ? sanitizeUntrustedText(String(device_model), 80) : null,
      android_version ? sanitizeUntrustedText(String(android_version), 30) : null,
      JSON.stringify(capabilities || {}),
      new Date().toISOString(),
      runner.id
    );
    res.json({ ok: true });
  });

  // ==========================================
  // SECURITY CENTER & SETTINGS
  // ==========================================
  app.post('/api/security/validate-url', requireAuth, async (req: AuthedRequest, res: Response) => {
    const result = await validateTargetUrl(String(req.body?.url || ''));
    if (!result.valid) {
      recordAuditLog({
        userId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'ssrf_probe_blocked',
        resourceType: 'security',
        severity: 'security',
        details: { url: String(req.body?.url || ''), reason: result.reason },
        ipAddress: getClientIp(req),
      });
    }
    res.json(result);
  });

  app.get('/api/security/audit-logs', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT * FROM audit_logs WHERE user_id = ? OR user_id IS NULL ORDER BY created_at DESC LIMIT 100')
      .all(req.user!.id) as Array<Record<string, any>>;

    const apkArtifacts = db
      .prepare(
        'SELECT id, project_id, session_id, original_filename, size_bytes, sha256, expires_at, created_at FROM apk_artifacts WHERE owner_id = ? ORDER BY created_at DESC'
      )
      .all(req.user!.id);

    res.json({
      logs: rows.map((r) => ({
        ...r,
        details: safeJsonParse(r.details_json, null),
      })),
      apkArtifacts,
    });
  });

  app.post('/api/security/cleanup-apks', requireAuth, (req: AuthedRequest, res: Response) => {
    const rows = db
      .prepare('SELECT id, stored_filename FROM apk_artifacts WHERE owner_id = ?')
      .all(req.user!.id) as Array<{ id: string; stored_filename: string }>;

    let removed = 0;
    for (const r of rows) {
      try {
        const target = resolveConfinedPath(APK_TMP_DIR, [r.stored_filename]);
        if (fs.existsSync(target)) fs.unlinkSync(target);
        db.prepare('DELETE FROM apk_artifacts WHERE id = ?').run(r.id);
        removed++;
      } catch {
        // skip
      }
    }

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'apk_temp_storage_purged',
      resourceType: 'security',
      severity: 'info',
      details: { removed_count: removed },
      ipAddress: getClientIp(req),
    });

    res.json({ removed });
  });

  app.get('/api/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    ensureUserSettings(req.user!.id);
    const row = db.prepare('SELECT * FROM settings WHERE owner_id = ?').get(req.user!.id) as Record<string, any>;
    res.json({
      settings: {
        ai_model: row.ai_model,
        max_execution_sec: row.max_execution_sec,
        browser_headless: Boolean(row.browser_headless),
        browser_viewport: row.browser_viewport,
        retention_hours: row.retention_hours,
        notifications: safeJsonParse(row.notifications_json, {
          session_completed: true,
          critical_bug_found: true,
          security_alert: true,
        }),
      },
    });
  });

  app.put('/api/settings', requireAuth, (req: AuthedRequest, res: Response) => {
    const { ai_model, max_execution_sec, browser_headless, browser_viewport, retention_hours, notifications } =
      req.body || {};

    const allowedModels = ['gemini-4-hydrogen', 'gemini-4-neon', 'gemini-4-carbon', 'gemini-3.1-flash-lite'];
    const cleanModel = allowedModels.includes(ai_model) ? ai_model : 'gemini-4-hydrogen';
    const cleanExec = Math.min(Math.max(Number(max_execution_sec) || 90, 20), 240);
    const cleanRetention = Math.min(Math.max(Number(retention_hours) || 24, 1), 168);
    const cleanViewport = ['1440x900', '1280x800', '390x844'].includes(browser_viewport)
      ? browser_viewport
      : '1440x900';

    ensureUserSettings(req.user!.id);
    db.prepare(
      `UPDATE settings
       SET ai_model = ?, max_execution_sec = ?, browser_headless = ?, browser_viewport = ?, retention_hours = ?, notifications_json = ?, updated_at = ?
       WHERE owner_id = ?`
    ).run(
      cleanModel,
      cleanExec,
      browser_headless === false ? 0 : 1,
      cleanViewport,
      cleanRetention,
      JSON.stringify(notifications || { session_completed: true, critical_bug_found: true, security_alert: true }),
      new Date().toISOString(),
      req.user!.id
    );

    recordAuditLog({
      userId: req.user!.id,
      actorEmail: req.user!.email,
      action: 'settings_updated',
      resourceType: 'settings',
      severity: 'info',
      details: { ai_model: cleanModel, max_execution_sec: cleanExec },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  });

  // ==========================================
  // AI AGENT INTERACTIVE BROWSER & LINUX SANDBOX
  // ==========================================
  app.get('/api/agent/workspace', requireAuth, (req: AuthedRequest, res: Response) => {
    const uid = req.user!.id;
    res.json({
      browser: getInteractiveBrowserState(uid),
      sandboxServer: getSandboxServerStatus(uid),
      files: listSandboxFiles(uid),
      templates: SANDBOX_TEMPLATES.map((t) => ({
        id: t.id,
        name: t.name,
        description: t.description,
        entryFile: t.entryFile,
      })),
    });
  });

  app.post('/api/agent/browser/action', requireAuth, async (req: AuthedRequest, res: Response) => {
    try {
      const result = await executeManualBrowserAction(req.user!.id, req.body || {});
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Browser action failed.' });
    }
  });

  app.post('/api/agent/sandbox/command', requireAuth, async (req: AuthedRequest, res: Response) => {
    const cmd = String(req.body?.command || '');
    try {
      const result = await runSandboxCommand(req.user!.id, cmd);
      recordAuditLog({
        userId: req.user!.id,
        actorEmail: req.user!.email,
        action: 'sandbox_command_executed',
        resourceType: 'sandbox',
        severity: 'info',
        details: { command: cmd.slice(0, 120), exitCode: result.exitCode },
        ipAddress: getClientIp(req),
      });
      res.json({
        ...result,
        files: listSandboxFiles(req.user!.id),
        server: getSandboxServerStatus(req.user!.id),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sandbox command rejected.' });
    }
  });

  app.get('/api/agent/sandbox/file', requireAuth, (req: AuthedRequest, res: Response) => {
    const filePath = String(req.query.path || '');
    try {
      res.json(readSandboxFile(req.user!.id, filePath));
    } catch (err) {
      res.status(404).json({ error: err instanceof Error ? err.message : 'File not found.' });
    }
  });

  app.post('/api/agent/sandbox/file', requireAuth, (req: AuthedRequest, res: Response) => {
    const { path: filePath, content } = req.body || {};
    try {
      const saved = writeSandboxFile(req.user!.id, String(filePath || ''), String(content ?? ''));
      res.json({ ...saved, files: listSandboxFiles(req.user!.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not save file.' });
    }
  });

  app.delete('/api/agent/sandbox/file', requireAuth, (req: AuthedRequest, res: Response) => {
    const filePath = String(req.query.path || '');
    try {
      deleteSandboxFile(req.user!.id, filePath);
      res.json({ ok: true, files: listSandboxFiles(req.user!.id) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not delete file.' });
    }
  });

  app.post('/api/agent/sandbox/template', requireAuth, async (req: AuthedRequest, res: Response) => {
    const { templateId, autoStart } = req.body || {};
    try {
      const result = await installSandboxTemplate(req.user!.id, String(templateId || ''), autoStart !== false);
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not install sandbox template.' });
    }
  });

  app.post('/api/agent/sandbox/server/start', requireAuth, async (req: AuthedRequest, res: Response) => {
    const entryFile = String(req.body?.entryFile || 'server.js');
    try {
      const server = await startSandboxServer(req.user!.id, entryFile);
      res.json({ server });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start sandbox server.' });
    }
  });

  app.post('/api/agent/sandbox/server/stop', requireAuth, async (req: AuthedRequest, res: Response) => {
    await stopSandboxServer(req.user!.id);
    res.json({ server: getSandboxServerStatus(req.user!.id) });
  });

  app.post('/api/agent/prompt', requireAuth, async (req: AuthedRequest, res: Response) => {
    const prompt = String(req.body?.prompt || '').trim();
    if (!prompt) {
      res.status(400).json({ error: 'Prompt is required.' });
      return;
    }

    const userSettings = db.prepare('SELECT ai_model FROM settings WHERE owner_id = ?').get(req.user!.id) as
      | { ai_model: string }
      | undefined;
    const aiModel = userSettings?.ai_model || 'gemini-4-hydrogen';

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      await runInteractiveAgentPrompt({
        userId: req.user!.id,
        actorEmail: req.user!.email,
        prompt,
        model: aiModel,
        onEvent: (evt) => sendEvent(evt.type, evt.data),
      });
    } catch (err) {
      sendEvent('error', { error: err instanceof Error ? err.message : 'Agent run failed.' });
    } finally {
      res.end();
    }
  });

  // Vite middleware in dev, static serving in production
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = 3000;
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EDGECASE PILOT server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start EDGECASE PILOT server:', err);
  process.exit(1);
});
