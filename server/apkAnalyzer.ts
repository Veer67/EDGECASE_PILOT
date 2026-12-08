// @ts-expect-error app-info-parser ships CommonJS without bundled d.ts types
import AppInfoParser from 'app-info-parser';
import { sanitizeUntrustedText } from './security.ts';

export interface ParsedApkMetadata {
  packageName: string;
  versionName: string;
  versionCode: string;
  minSdkVersion: string | null;
  targetSdkVersion: string | null;
  permissions: string[];
  activities: string[];
  services: string[];
  receivers: string[];
  debuggable: boolean;
  allowBackup: boolean;
  usesCleartextTraffic: boolean;
  securityFindings: Array<{
    title: string;
    severity: 'high' | 'medium' | 'low';
    status: 'confirmed' | 'needs_review';
    expected: string;
    actual: string;
    explanation: string;
    fix: string;
  }>;
}

const HIGH_RISK_PERMISSIONS = new Set([
  'android.permission.READ_SMS',
  'android.permission.RECEIVE_SMS',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.WRITE_EXTERNAL_STORAGE',
  'android.permission.READ_CALL_LOG',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.CAMERA',
  'android.permission.RECORD_AUDIO',
]);

export async function analyzeApkFile(filePath: string): Promise<ParsedApkMetadata> {
  const parser = new AppInfoParser(filePath);
  const info = (await parser.parse()) as Record<string, any>;

  const packageName = sanitizeUntrustedText(String(info.package || 'unknown.package'), 160);
  const versionName = sanitizeUntrustedText(String(info.versionName || 'unknown'), 60);
  const versionCode = sanitizeUntrustedText(String(info.versionCode || '0'), 30);

  const usesSdk = info.usesSdk || {};
  const minSdkVersion = usesSdk.minSdkVersion ? String(usesSdk.minSdkVersion) : null;
  const targetSdkVersion = usesSdk.targetSdkVersion ? String(usesSdk.targetSdkVersion) : null;

  const rawPermissions: Array<{ name?: string } | string> = Array.isArray(info.usesPermissions)
    ? info.usesPermissions
    : [];
  const permissions = rawPermissions
    .map((p) => (typeof p === 'string' ? p : p?.name || ''))
    .filter(Boolean)
    .map((p) => sanitizeUntrustedText(p, 160));

  const appNode = info.application || {};
  const debuggable = Boolean(appNode.debuggable === true || appNode.debuggable === 'true');
  const allowBackup = appNode.allowBackup === undefined ? true : Boolean(appNode.allowBackup === true || appNode.allowBackup === 'true');
  const usesCleartextTraffic = Boolean(
    appNode.usesCleartextTraffic === true || appNode.usesCleartextTraffic === 'true'
  );

  const activities: string[] = Array.isArray(appNode.activities)
    ? appNode.activities.map((a: any) => sanitizeUntrustedText(String(a?.name || ''), 160)).filter(Boolean)
    : [];
  const services: string[] = Array.isArray(appNode.services)
    ? appNode.services.map((s: any) => sanitizeUntrustedText(String(s?.name || ''), 160)).filter(Boolean)
    : [];
  const receivers: string[] = Array.isArray(appNode.receivers)
    ? appNode.receivers.map((r: any) => sanitizeUntrustedText(String(r?.name || ''), 160)).filter(Boolean)
    : [];

  const securityFindings: ParsedApkMetadata['securityFindings'] = [];

  if (debuggable) {
    securityFindings.push({
      title: 'APK built with android:debuggable="true"',
      severity: 'high',
      status: 'confirmed',
      expected: 'Release builds must set android:debuggable="false".',
      actual: 'AndroidManifest.xml declares debuggable=true, allowing runtime JDWP inspection and memory dumping.',
      explanation: 'Confirmed directly from binary AndroidManifest.xml inside the uploaded APK.',
      fix: 'Set debuggable false in release buildTypes inside build.gradle.',
    });
  }

  if (usesCleartextTraffic) {
    securityFindings.push({
      title: 'APK allows unencrypted HTTP traffic (usesCleartextTraffic="true")',
      severity: 'high',
      status: 'confirmed',
      expected: 'Production Android apps should enforce HTTPS via network_security_config.',
      actual: 'AndroidManifest.xml enables cleartext HTTP traffic.',
      explanation: 'Confirmed in AndroidManifest.xml application attributes; exposes network requests to interception.',
      fix: 'Set android:usesCleartextTraffic="false" and configure a strict network_security_config.xml.',
    });
  }

  if (allowBackup) {
    securityFindings.push({
      title: 'Application allows ADB backup extraction (allowBackup=true)',
      severity: 'medium',
      status: 'needs_review',
      expected: 'Sensitive apps should disable android:allowBackup or restrict backup rules.',
      actual: 'allowBackup is enabled or defaulted to true in AndroidManifest.xml.',
      explanation: 'May allow local data extraction over ADB if not mitigated by Android 12+ backup rules.',
      fix: 'Set android:allowBackup="false" or define dataExtractionRules.',
    });
  }

  const flaggedPerms = permissions.filter((p) => HIGH_RISK_PERMISSIONS.has(p));
  if (flaggedPerms.length > 0) {
    securityFindings.push({
      title: `Sensitive Android permissions requested (${flaggedPerms.length})`,
      severity: 'medium',
      status: 'needs_review',
      expected: 'Request only minimal runtime permissions strictly needed by core features.',
      actual: `Manifest declares: ${flaggedPerms.join(', ')}`,
      explanation: 'Flagged permissions require runtime consent verification and least-privilege review.',
      fix: 'Audit each permission usage and remove any unused permissions from AndroidManifest.xml.',
    });
  }

  const exportedNoPerm = [
    ...(Array.isArray(appNode.activities) ? appNode.activities : []),
    ...(Array.isArray(appNode.services) ? appNode.services : []),
    ...(Array.isArray(appNode.receivers) ? appNode.receivers : []),
  ].filter(
    (comp: any) =>
      (comp?.exported === true || comp?.exported === 'true') &&
      !comp?.permission &&
      !(Array.isArray(comp?.intentFilters) &&
        comp.intentFilters.some((f: any) =>
          Array.isArray(f?.actions) && f.actions.some((act: any) => act?.name === 'android.intent.action.MAIN')
        ))
  );

  if (exportedNoPerm.length > 0) {
    securityFindings.push({
      title: `Exported Android components without explicit permission guard (${exportedNoPerm.length})`,
      severity: 'medium',
      status: 'needs_review',
      expected: 'Exported non-launcher activities, services, and receivers should enforce signature/custom permissions.',
      actual: `Components: ${exportedNoPerm
        .slice(0, 5)
        .map((c: any) => c?.name || 'unnamed')
        .join(', ')}`,
      explanation: 'Third-party apps on the same device may invoke exported components via Intents.',
      fix: 'Set android:exported="false" or add android:permission protection.',
    });
  }

  return {
    packageName,
    versionName,
    versionCode,
    minSdkVersion,
    targetSdkVersion,
    permissions: permissions.slice(0, 40),
    activities: activities.slice(0, 30),
    services: services.slice(0, 20),
    receivers: receivers.slice(0, 20),
    debuggable,
    allowBackup,
    usesCleartextTraffic,
    securityFindings,
  };
}
