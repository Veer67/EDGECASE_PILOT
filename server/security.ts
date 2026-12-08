import crypto from 'crypto';
import dns from 'dns/promises';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { APK_TMP_DIR, SCREENSHOTS_DIR, db } from './db.ts';

const IN_MEMORY_VAULT_FALLBACK = crypto.randomBytes(32).toString('hex');

function getVaultKey(): Buffer {
  const secret = (process.env.EDGECASE_VAULT_SECRET || '').trim() || IN_MEMORY_VAULT_FALLBACK;
  return crypto.scryptSync(secret, 'edgecase-pilot-vault-salt', 32);
}

export function encryptSecret(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getVaultKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(ciphertext: string): string {
  const parts = ciphertext.split(':');
  if (parts.length !== 3) throw new Error('Invalid encrypted secret payload.');
  const [ivHex, tagHex, dataHex] = parts;
  const decipher = crypto.createDecipheriv('aes-256-gcm', getVaultKey(), Buffer.from(ivHex, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(dataHex, 'hex')), decipher.final()]).toString('utf8');
}

export async function validateAdbEndpoint(rawEndpoint: string): Promise<{
  valid: boolean;
  host?: string;
  port?: number;
  normalized?: string;
  reason?: string;
}> {
  const trimmed = (rawEndpoint || '').trim();
  const match = trimmed.match(/^([a-zA-Z0-9.-]+):(\d{1,5})$/);
  if (!match) {
    return { valid: false, reason: 'Provide ADB endpoint in host:port format (e.g. device-tunnel.example.com:5555).' };
  }
  const host = match[1];
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return { valid: false, reason: 'ADB port must be between 1 and 65535.' };
  }
  const urlCheck = await validateTargetUrl(`http://${host}:${port}`);
  if (!urlCheck.valid) {
    return { valid: false, reason: urlCheck.reason };
  }
  return { valid: true, host, port, normalized: `${host}:${port}` };
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function generateSessionToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function isPrivateOrReservedIp(ip: string): boolean {
  const cleaned = ip.replace(/^\[|\]$/g, '').toLowerCase();

  if (net.isIPv4(cleaned)) {
    const parts = cleaned.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0) return true; // 0.0.0.0/8
    if (a === 10) return true; // 10.0.0.0/8
    if (a === 127) return true; // 127.0.0.0/8 loopback
    if (a === 169 && b === 254) return true; // 169.254.0.0/16 cloud metadata & link-local
    if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
    if (a === 192 && b === 168) return true; // 192.168.0.0/16
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
    if (a >= 224) return true; // Multicast & reserved
    return false;
  }

  if (net.isIPv6(cleaned)) {
    if (cleaned === '::1' || cleaned === '::') return true;
    if (cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true; // Unique local fc00::/7
    if (cleaned.startsWith('fe80:') || cleaned.startsWith('fe80')) return true; // Link-local
    if (cleaned.startsWith('::ffff:')) {
      return isPrivateOrReservedIp(cleaned.slice(7));
    }
    return false;
  }

  return true;
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'metadata.google.internal',
  'metadata.goog',
  '169.254.169.254',
  '0.0.0.0',
  '::1',
]);

export interface UrlValidationResult {
  valid: boolean;
  normalizedUrl?: string;
  resolvedIps?: string[];
  reason?: string;
}

export async function validateTargetUrl(rawUrl: string): Promise<UrlValidationResult> {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    return { valid: false, reason: 'URL cannot be empty.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Invalid URL syntax. Provide a full http:// or https:// URL.' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { valid: false, reason: `Unsupported protocol "${parsed.protocol}". Only http: and https: are permitted.` };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Embedded credentials in URLs are blocked for security.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (BLOCKED_HOSTNAMES.has(host) || host.endsWith('.local') || host.endsWith('.internal')) {
    return { valid: false, reason: `Host "${host}" is blocked by SSRF policy (internal/metadata/loopback).` };
  }

  if (net.isIP(host)) {
    if (isPrivateOrReservedIp(host)) {
      return { valid: false, reason: `IP address "${host}" is within a restricted private or loopback range.` };
    }
    return { valid: true, normalizedUrl: parsed.toString(), resolvedIps: [host] };
  }

  try {
    const records = await dns.lookup(host, { all: true });
    if (!records || records.length === 0) {
      return { valid: false, reason: `DNS lookup failed for "${host}".` };
    }
    const resolvedIps = records.map((r) => r.address);
    for (const ip of resolvedIps) {
      if (isPrivateOrReservedIp(ip)) {
        return {
          valid: false,
          reason: `DNS resolved "${host}" to restricted IP "${ip}", blocked by SSRF protection.`,
        };
      }
    }
    return { valid: true, normalizedUrl: parsed.toString(), resolvedIps };
  } catch (err) {
    return {
      valid: false,
      reason: `Could not resolve hostname "${host}": ${err instanceof Error ? err.message : 'DNS error'}`,
    };
  }
}

export function maskSensitiveData(input: string): string {
  if (!input) return '';
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]')
    .replace(/\b(AIza[0-9A-Za-z_-]{20,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(sk-[A-Za-z0-9_-]{16,})\b/g, '[REDACTED_KEY]')
    .replace(/\b(ghp_[A-Za-z0-9]{20,})\b/g, '[REDACTED_TOKEN]')
    .replace(/(password["'\s:=]+)[^\s"'&,}]+/gi, '$1[REDACTED]')
    .replace(/(token["'\s:=]+)[^\s"'&,}]+/gi, '$1[REDACTED]')
    .replace(/(secret["'\s:=]+)[^\s"'&,}]+/gi, '$1[REDACTED]');
}

export function sanitizeUntrustedText(input: string, maxLen = 4000): string {
  const cleaned = maskSensitiveData(String(input || ''))
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .slice(0, maxLen);
  return cleaned;
}

export function wrapUntrustedObservation(label: string, content: string): string {
  const safeLabel = label.replace(/[^a-zA-Z0-9_-]/g, '_');
  const sanitized = sanitizeUntrustedText(content, 6000)
    .replace(/<\/untrusted_observation>/gi, '&lt;/untrusted_observation&gt;');
  return `<untrusted_observation source="${safeLabel}">\n${sanitized}\n</untrusted_observation>`;
}

export function resolveConfinedPath(baseDir: string, relativeParts: string[]): string {
  const normalizedBase = path.resolve(baseDir);
  const candidate = path.resolve(normalizedBase, ...relativeParts);
  if (candidate !== normalizedBase && !candidate.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal rejected: path escapes confined storage directory.');
  }
  return candidate;
}

export function validateApkBuffer(buffer: Buffer, originalFilename: string): { valid: boolean; reason?: string } {
  const safeExt = path.extname(originalFilename || '').toLowerCase();
  if (safeExt !== '.apk') {
    return { valid: false, reason: 'Only .apk files are permitted for Android testing.' };
  }
  if (buffer.length < 64) {
    return { valid: false, reason: 'APK file is too small or empty.' };
  }
  if (buffer.length > 100 * 1024 * 1024) {
    return { valid: false, reason: 'APK file exceeds 100 MB upload limit.' };
  }
  // APK files are ZIP archives starting with PK\x03\x04
  if (buffer[0] !== 0x50 || buffer[1] !== 0x4b || buffer[2] !== 0x03 || buffer[3] !== 0x04) {
    return { valid: false, reason: 'Invalid APK signature: file does not match Android APK/ZIP archive magic header.' };
  }
  return { valid: true };
}

export function cleanupExpiredApkArtifacts(): number {
  const nowIso = new Date().toISOString();
  const expired = db
    .prepare('SELECT id, stored_filename FROM apk_artifacts WHERE expires_at <= ?')
    .all(nowIso) as Array<{ id: string; stored_filename: string }>;

  let removed = 0;
  for (const row of expired) {
    try {
      const target = resolveConfinedPath(APK_TMP_DIR, [row.stored_filename]);
      if (fs.existsSync(target)) {
        fs.unlinkSync(target);
      }
      db.prepare('DELETE FROM apk_artifacts WHERE id = ?').run(row.id);
      removed++;
    } catch {
      // Ignore single-file cleanup failures
    }
  }
  return removed;
}

export function deleteSessionScreenshots(sessionId: string): void {
  try {
    const dir = resolveConfinedPath(SCREENSHOTS_DIR, [sessionId]);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function recordAuditLog(params: {
  userId?: string | null;
  actorEmail?: string;
  action: string;
  resourceType: string;
  resourceId?: string | null;
  severity?: 'info' | 'warning' | 'security';
  details?: Record<string, unknown>;
  ipAddress?: string | null;
}): void {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const safeDetails = params.details ? maskSensitiveData(JSON.stringify(params.details)) : null;

  db.prepare(
    `INSERT INTO audit_logs (id, user_id, actor_email, action, resource_type, resource_id, severity, details_json, ip_address, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    params.userId ?? null,
    params.actorEmail ?? 'system',
    params.action,
    params.resourceType,
    params.resourceId ?? null,
    params.severity ?? 'info',
    safeDetails,
    params.ipAddress ?? null,
    createdAt
  );
}
