import { execFile } from 'child_process';
import crypto from 'crypto';
import fs from 'fs';
import { promisify } from 'util';
import { SCREENSHOTS_DIR, db } from './db.ts';
import {
  decryptSecret,
  encryptSecret,
  hashToken,
  recordAuditLog,
  resolveConfinedPath,
  sanitizeUntrustedText,
  validateAdbEndpoint,
  validateTargetUrl,
} from './security.ts';

const execFileAsync = promisify(execFile);

export interface AndroidRunnerRow {
  id: string;
  owner_id: string;
  name: string;
  runner_url: string;
  token_hash: string;
  device_model: string | null;
  android_version: string | null;
  capabilities_json: string;
  status: 'connected' | 'disconnected' | 'error';
  last_heartbeat_at: string | null;
  created_at: string;
}

export interface CloudProviderPublic {
  id: string;
  provider: 'appetize' | 'browserstack';
  label: string;
  hint: string;
  status: string;
  last_verified_at: string | null;
  created_at: string;
}

export interface AdbDeviceInfo {
  serial: string;
  state: string;
  model?: string;
}

const HEARTBEAT_TTL_MS = 120_000;

export function detectAdbExecutable(): string | null {
  const candidates = [
    process.env.ADB_PATH,
    '/opt/android-sdk/platform-tools/adb',
    '/usr/bin/adb',
    '/usr/local/bin/adb',
  ].filter(Boolean) as string[];

  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export async function getAdbStatus(): Promise<{
  installed: boolean;
  executablePath: string | null;
  version: string | null;
  devices: AdbDeviceInfo[];
}> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) {
    return { installed: false, executablePath: null, version: null, devices: [] };
  }
  try {
    const { stdout } = await execFileAsync(adbPath, ['version'], { timeout: 6000 });
    const verMatch = stdout.match(/Version\s+([^\s\r\n]+)/);
    const devices = await listAdbDevices();
    return {
      installed: true,
      executablePath: adbPath,
      version: verMatch ? verMatch[1] : 'installed',
      devices,
    };
  } catch {
    return { installed: false, executablePath: adbPath, version: null, devices: [] };
  }
}

export async function listAdbDevices(): Promise<AdbDeviceInfo[]> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) return [];
  try {
    const { stdout } = await execFileAsync(adbPath, ['devices', '-l'], { timeout: 8000 });
    const lines = stdout.split(/\r?\n/).slice(1);
    const devices: AdbDeviceInfo[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(/\s+/);
      if (parts.length >= 2) {
        const serial = parts[0];
        const state = parts[1];
        const modelToken = parts.find((p) => p.startsWith('model:'));
        devices.push({
          serial,
          state,
          model: modelToken ? modelToken.slice(6) : undefined,
        });
      }
    }
    return devices;
  } catch {
    return [];
  }
}

export async function connectRemoteAdb(hostPort: string): Promise<{
  connected: boolean;
  serial?: string;
  message: string;
}> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) {
    return { connected: false, message: 'ADB binary is not installed on this server.' };
  }

  const check = await validateAdbEndpoint(hostPort);
  if (!check.valid || !check.normalized) {
    return { connected: false, message: check.reason || 'Invalid ADB host:port endpoint.' };
  }

  try {
    const { stdout, stderr } = await execFileAsync(adbPath, ['connect', check.normalized], {
      timeout: 12000,
    });
    const out = `${stdout} ${stderr}`.trim();
    const ok = /connected to|already connected/i.test(out) && !/failed|unable|refused/i.test(out);
    return {
      connected: ok,
      serial: ok ? check.normalized : undefined,
      message: sanitizeUntrustedText(out || 'ADB connect completed.', 300),
    };
  } catch (err) {
    return {
      connected: false,
      message: err instanceof Error ? err.message : 'ADB connect failed.',
    };
  }
}

export async function disconnectRemoteAdb(serial: string): Promise<void> {
  const adbPath = detectAdbExecutable();
  if (!adbPath || !/^[a-zA-Z0-9._:-]+$/.test(serial)) return;
  await execFileAsync(adbPath, ['disconnect', serial], { timeout: 5000 }).catch(() => {});
}

export async function installAndLaunchApkAdb(
  serial: string,
  apkPath: string,
  packageName: string
): Promise<{ ok: boolean; log: string }> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) throw new Error('ADB not installed.');
  if (!/^[a-zA-Z0-9._:-]+$/.test(serial)) throw new Error('Invalid ADB serial.');
  if (!/^[a-zA-Z0-9_.]+$/.test(packageName)) throw new Error('Invalid Android package name.');

  const installRes = await execFileAsync(adbPath, ['-s', serial, 'install', '-r', apkPath], {
    timeout: 60000,
  });
  const launchRes = await execFileAsync(
    adbPath,
    ['-s', serial, 'shell', 'monkey', '-p', packageName, '-c', 'android.intent.category.LAUNCHER', '1'],
    { timeout: 15000 }
  );
  return {
    ok: true,
    log: `${installRes.stdout}\n${launchRes.stdout}`.trim(),
  };
}

export async function captureAdbScreenshot(
  serial: string,
  sessionId: string,
  caption: string,
  testCaseId: string | null = null
): Promise<{ screenshotId: string; screenshotBase64: string; screenshotUrl: string }> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) throw new Error('ADB not installed.');
  if (!/^[a-zA-Z0-9._:-]+$/.test(serial)) throw new Error('Invalid ADB serial.');

  const { stdout } = await execFileAsync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], {
    encoding: 'buffer',
    maxBuffer: 25 * 1024 * 1024,
    timeout: 15000,
  });

  if (!stdout || stdout.length < 100) {
    throw new Error('ADB screencap returned empty output.');
  }

  const screenshotId = crypto.randomUUID();
  const dir = resolveConfinedPath(SCREENSHOTS_DIR, [sessionId]);
  fs.mkdirSync(dir, { recursive: true });
  const filename = `${screenshotId}.png`;
  fs.writeFileSync(resolveConfinedPath(dir, [filename]), stdout);

  db.prepare(
    `INSERT INTO screenshots (id, session_id, test_case_id, filename, caption, masked, created_at)
     VALUES (?, ?, ?, ?, ?, 1, ?)`
  ).run(screenshotId, sessionId, testCaseId, filename, sanitizeUntrustedText(caption, 200), new Date().toISOString());

  return {
    screenshotId,
    screenshotBase64: stdout.toString('base64'),
    screenshotUrl: `/api/sessions/${sessionId}/screenshots/${screenshotId}`,
  };
}

export async function executeAdbUiAction(
  serial: string,
  action: { type: 'tap' | 'swipe' | 'input_text' | 'keyevent'; x?: number; y?: number; x2?: number; y2?: number; text?: string; keycode?: string }
): Promise<string> {
  const adbPath = detectAdbExecutable();
  if (!adbPath) throw new Error('ADB not installed.');
  if (!/^[a-zA-Z0-9._:-]+$/.test(serial)) throw new Error('Invalid ADB serial.');

  const clampCoord = (n: number | undefined, max: number) =>
    Math.min(Math.max(Math.round(Number(n) || 0), 0), max);

  if (action.type === 'tap') {
    const x = clampCoord(action.x, 3000);
    const y = clampCoord(action.y, 4000);
    await execFileAsync(adbPath, ['-s', serial, 'shell', 'input', 'tap', String(x), String(y)], {
      timeout: 8000,
    });
    return `adb tap (${x}, ${y})`;
  }

  if (action.type === 'swipe') {
    const x1 = clampCoord(action.x, 3000);
    const y1 = clampCoord(action.y, 4000);
    const x2 = clampCoord(action.x2 ?? x1, 3000);
    const y2 = clampCoord(action.y2 ?? Math.max(0, y1 - 400), 4000);
    await execFileAsync(
      adbPath,
      ['-s', serial, 'shell', 'input', 'swipe', String(x1), String(y1), String(x2), String(y2), '300'],
      { timeout: 8000 }
    );
    return `adb swipe (${x1},${y1}) -> (${x2},${y2})`;
  }

  if (action.type === 'input_text') {
    // Allow strictly safe ASCII characters for adb shell input text
    const safe = String(action.text || '')
      .replace(/[^a-zA-Z0-9@._+-]/g, '')
      .slice(0, 80);
    if (!safe) throw new Error('Empty or unsupported characters for ADB text input.');
    await execFileAsync(adbPath, ['-s', serial, 'shell', 'input', 'text', safe], { timeout: 8000 });
    return `adb input text "${safe}"`;
  }

  if (action.type === 'keyevent') {
    const allowedKeys = new Set(['KEYCODE_BACK', 'KEYCODE_HOME', 'KEYCODE_ENTER', 'KEYCODE_TAB']);
    const key = action.keycode || 'KEYCODE_BACK';
    if (!allowedKeys.has(key)) throw new Error(`Keycode ${key} is not allowlisted.`);
    await execFileAsync(adbPath, ['-s', serial, 'shell', 'input', 'keyevent', key], { timeout: 8000 });
    return `adb keyevent ${key}`;
  }

  throw new Error('Unsupported ADB action.');
}

export async function pullAdbLogcatErrors(serial: string): Promise<string[]> {
  const adbPath = detectAdbExecutable();
  if (!adbPath || !/^[a-zA-Z0-9._:-]+$/.test(serial)) return [];
  try {
    const { stdout } = await execFileAsync(adbPath, ['-s', serial, 'logcat', '-d', '-t', '120', '*:E'], {
      timeout: 8000,
    });
    return stdout
      .split(/\r?\n/)
      .filter((l) => /FATAL EXCEPTION|AndroidRuntime|ANR in|Exception|Error/i.test(l))
      .slice(-20)
      .map((l) => sanitizeUntrustedText(l, 260));
  } catch {
    return [];
  }
}

// ==========================================
// HOSTED CLOUD PROVIDERS (APPETIZE.IO & BROWSERSTACK)
// ==========================================
export async function verifyAndSaveCloudProvider(params: {
  ownerId: string;
  actorEmail: string;
  provider: 'appetize' | 'browserstack';
  label: string;
  apiKey?: string;
  username?: string;
  accessKey?: string;
}): Promise<CloudProviderPublic> {
  let credsJson = '';
  let hint = '';

  if (params.provider === 'appetize') {
    const token = (params.apiKey || '').trim();
    if (!token) throw new Error('Appetize API token is required.');
    const res = await fetch('https://api.appetize.io/v1/apps', {
      headers: { 'X-API-KEY': token },
    });
    if (!res.ok) {
      throw new Error(`Appetize API verification failed (HTTP ${res.status}). Check your X-API-KEY.`);
    }
    credsJson = JSON.stringify({ apiKey: token });
    hint = `••••${token.slice(-4)}`;
  } else {
    const username = (params.username || '').trim();
    const accessKey = (params.accessKey || '').trim();
    if (!username || !accessKey) {
      throw new Error('BrowserStack username and access key are required.');
    }
    const basic = Buffer.from(`${username}:${accessKey}`).toString('base64');
    const res = await fetch('https://api-cloud.browserstack.com/app-automate/plan.json', {
      headers: { Authorization: `Basic ${basic}` },
    });
    if (!res.ok) {
      throw new Error(`BrowserStack verification failed (HTTP ${res.status}). Check username and access key.`);
    }
    credsJson = JSON.stringify({ username, accessKey });
    hint = `${username} (••••${accessKey.slice(-4)})`;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const encrypted = encryptSecret(credsJson);

  db.prepare(
    `INSERT INTO cloud_providers (id, owner_id, provider, label, encrypted_credentials, hint, status, last_verified_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'connected', ?, ?)`
  ).run(
    id,
    params.ownerId,
    params.provider,
    sanitizeUntrustedText(params.label || params.provider, 80),
    encrypted,
    hint,
    now,
    now
  );

  recordAuditLog({
    userId: params.ownerId,
    actorEmail: params.actorEmail,
    action: 'cloud_provider_connected',
    resourceType: 'cloud_provider',
    resourceId: id,
    severity: 'security',
    details: { provider: params.provider, label: params.label },
  });

  return {
    id,
    provider: params.provider,
    label: sanitizeUntrustedText(params.label || params.provider, 80),
    hint,
    status: 'connected',
    last_verified_at: now,
    created_at: now,
  };
}

export function listCloudProviders(ownerId: string): CloudProviderPublic[] {
  return db
    .prepare(
      `SELECT id, provider, label, hint, status, last_verified_at, created_at
       FROM cloud_providers WHERE owner_id = ? ORDER BY created_at DESC`
    )
    .all(ownerId) as CloudProviderPublic[];
}

export function getDecryptedCloudProvider(
  providerId: string,
  ownerId: string
): { provider: 'appetize' | 'browserstack'; creds: Record<string, string> } | null {
  const row = db
    .prepare('SELECT provider, encrypted_credentials FROM cloud_providers WHERE id = ? AND owner_id = ?')
    .get(providerId, ownerId) as { provider: 'appetize' | 'browserstack'; encrypted_credentials: string } | undefined;
  if (!row) return null;
  return {
    provider: row.provider,
    creds: JSON.parse(decryptSecret(row.encrypted_credentials)) as Record<string, string>,
  };
}

export async function uploadApkToAppetize(
  apiKey: string,
  apkPath: string,
  originalFilename: string,
  note?: string
): Promise<{ publicKey: string; embedUrl: string; appDisplayName?: string }> {
  const fileBuffer = fs.readFileSync(apkPath);
  const form = new FormData();
  form.append('file', new Blob([fileBuffer], { type: 'application/vnd.android.package-archive' }), originalFilename);
  form.append('platform', 'android');
  if (note) form.append('note', note.slice(0, 120));

  const res = await fetch('https://api.appetize.io/v1/apps', {
    method: 'POST',
    headers: { 'X-API-KEY': apiKey },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Appetize APK upload failed (HTTP ${res.status}): ${sanitizeUntrustedText(errText, 200)}`);
  }

  const data = (await res.json()) as { publicKey: string; appDisplayName?: string };
  if (!data.publicKey) {
    throw new Error('Appetize did not return an app publicKey.');
  }
  return {
    publicKey: data.publicKey,
    embedUrl: `https://appetize.io/embed/${data.publicKey}?device=pixel7&osVersion=13.0&autoplay=true`,
    appDisplayName: data.appDisplayName,
  };
}

export async function uploadApkToBrowserStack(
  username: string,
  accessKey: string,
  apkPath: string,
  originalFilename: string
): Promise<{ app_url: string }> {
  const fileBuffer = fs.readFileSync(apkPath);
  const form = new FormData();
  form.append('file', new Blob([fileBuffer], { type: 'application/vnd.android.package-archive' }), originalFilename);

  const basic = Buffer.from(`${username}:${accessKey}`).toString('base64');
  const res = await fetch('https://api-cloud.browserstack.com/app-automate/upload', {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}` },
    body: form,
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`BrowserStack upload failed (HTTP ${res.status}): ${sanitizeUntrustedText(errText, 200)}`);
  }

  const data = (await res.json()) as { app_url?: string };
  if (!data.app_url) throw new Error('BrowserStack did not return an app_url.');
  return { app_url: data.app_url };
}

// ==========================================
// COMBINED ANDROID INFRASTRUCTURE SUMMARY
// ==========================================
export async function getAndroidRunnerSummary(ownerId: string): Promise<{
  overallStatus: 'connected' | 'disconnected' | 'not_configured';
  adb: { installed: boolean; version: string | null; devices: AdbDeviceInfo[] };
  cloudProviders: CloudProviderPublic[];
  runners: Array<{
    id: string;
    name: string;
    runner_url: string;
    device_model: string | null;
    android_version: string | null;
    capabilities: Record<string, boolean>;
    status: 'connected' | 'disconnected' | 'error';
    last_heartbeat_at: string | null;
    created_at: string;
  }>;
  detail: string;
}> {
  const adb = await getAdbStatus();
  const cloudProviders = listCloudProviders(ownerId);
  const rows = db
    .prepare('SELECT * FROM android_runners WHERE owner_id = ? ORDER BY created_at DESC')
    .all(ownerId) as AndroidRunnerRow[];

  const now = Date.now();
  const runners = rows.map((row) => {
    const lastBeat = row.last_heartbeat_at ? Date.parse(row.last_heartbeat_at) : 0;
    const isFresh = lastBeat > 0 && now - lastBeat <= HEARTBEAT_TTL_MS;
    const effectiveStatus: 'connected' | 'disconnected' | 'error' =
      row.status === 'error' ? 'error' : isFresh ? 'connected' : 'disconnected';

    return {
      id: row.id,
      name: row.name,
      runner_url: row.runner_url,
      device_model: row.device_model,
      android_version: row.android_version,
      capabilities: safeJsonParse(row.capabilities_json, {}),
      status: effectiveStatus,
      last_heartbeat_at: row.last_heartbeat_at,
      created_at: row.created_at,
    };
  });

  const hasAdbDevice = adb.devices.some((d) => d.state === 'device');
  const hasCloud = cloudProviders.some((c) => c.status === 'connected');
  const hasCustomRunner = runners.some((r) => r.status === 'connected');

  const overallStatus =
    hasAdbDevice || hasCloud || hasCustomRunner
      ? 'connected'
      : adb.installed || runners.length > 0
      ? 'disconnected'
      : 'not_configured';

  const parts: string[] = [];
  if (adb.installed) {
    parts.push(`ADB ${adb.version} ready (${adb.devices.filter((d) => d.state === 'device').length} device(s) attached)`);
  }
  if (hasCloud) {
    parts.push(`${cloudProviders.length} hosted cloud provider(s) connected`);
  }
  if (hasCustomRunner) {
    parts.push(`${runners.filter((r) => r.status === 'connected').length} external runner(s) active`);
  }
  if (parts.length === 0) {
    parts.push('APK static analysis active; connect Appetize.io, BrowserStack, or a remote ADB device for live execution.');
  }

  return {
    overallStatus,
    adb,
    cloudProviders,
    runners,
    detail: parts.join(' · '),
  };
}

export async function registerAndroidRunner(params: {
  ownerId: string;
  actorEmail: string;
  name: string;
  runnerUrl: string;
  deviceModel?: string;
  androidVersion?: string;
}): Promise<{ id: string; runnerToken: string }> {
  const urlCheck = await validateTargetUrl(params.runnerUrl);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    throw new Error(urlCheck.reason || 'Invalid runner endpoint URL.');
  }

  const id = crypto.randomUUID();
  const runnerToken = `ecp_runner_${crypto.randomBytes(24).toString('hex')}`;
  const tokenHash = hashToken(runnerToken);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO android_runners (id, owner_id, name, runner_url, token_hash, device_model, android_version, capabilities_json, status, last_heartbeat_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.ownerId,
    params.name.trim().slice(0, 80),
    urlCheck.normalizedUrl,
    tokenHash,
    params.deviceModel?.trim().slice(0, 80) || null,
    params.androidVersion?.trim().slice(0, 30) || null,
    JSON.stringify({ adb: false, emulator: false, maestro: false, ui_automator: false }),
    'disconnected',
    null,
    now
  );

  recordAuditLog({
    userId: params.ownerId,
    actorEmail: params.actorEmail,
    action: 'android_runner_registered',
    resourceType: 'android_runner',
    resourceId: id,
    severity: 'info',
    details: { name: params.name, runner_url: urlCheck.normalizedUrl },
  });

  return { id, runnerToken };
}

export async function probeAndroidRunner(runnerId: string, ownerId: string): Promise<{
  reachable: boolean;
  status: 'connected' | 'disconnected' | 'error';
  message: string;
}> {
  const row = db
    .prepare('SELECT * FROM android_runners WHERE id = ? AND owner_id = ?')
    .get(runnerId, ownerId) as AndroidRunnerRow | undefined;

  if (!row) {
    throw new Error('Android runner not found.');
  }

  const urlCheck = await validateTargetUrl(row.runner_url);
  if (!urlCheck.valid || !urlCheck.normalizedUrl) {
    return {
      reachable: false,
      status: 'error',
      message: urlCheck.reason || 'Runner URL blocked by SSRF policy.',
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const healthUrl = new URL('/health', urlCheck.normalizedUrl).toString();
    const res = await fetch(healthUrl, { signal: controller.signal });
    clearTimeout(timer);

    if (!res.ok) {
      db.prepare('UPDATE android_runners SET status = ? WHERE id = ?').run('error', runnerId);
      return {
        reachable: false,
        status: 'error',
        message: `Runner returned HTTP ${res.status} on /health.`,
      };
    }

    const payload = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    const now = new Date().toISOString();
    const caps = {
      adb: Boolean(payload.adb),
      emulator: Boolean(payload.emulator),
      maestro: Boolean(payload.maestro),
      ui_automator: Boolean(payload.ui_automator),
    };
    db.prepare(
      `UPDATE android_runners SET status = ?, capabilities_json = ?, device_model = COALESCE(?, device_model), android_version = COALESCE(?, android_version), last_heartbeat_at = ? WHERE id = ?`
    ).run(
      'connected',
      JSON.stringify(caps),
      typeof payload.device_model === 'string' ? payload.device_model : null,
      typeof payload.android_version === 'string' ? payload.android_version : null,
      now,
      runnerId
    );

    return {
      reachable: true,
      status: 'connected',
      message: 'Android runner responded and reported healthy heartbeat.',
    };
  } catch (err) {
    db.prepare('UPDATE android_runners SET status = ? WHERE id = ?').run('disconnected', runnerId);
    return {
      reachable: false,
      status: 'disconnected',
      message: `Runner unreachable (${err instanceof Error ? err.message : 'connection failed'}).`,
    };
  }
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
