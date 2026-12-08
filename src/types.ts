export type PlatformType = 'web' | 'android' | 'both';
export type SessionPlatform = 'web' | 'android';

export type SessionStatus =
  | 'queued'
  | 'planning'
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'stopped'
  | 'awaiting_runner';

export type TestCaseStatus =
  | 'pending'
  | 'running'
  | 'passed'
  | 'failed'
  | 'inconclusive'
  | 'skipped';

export type BugSeverity = 'critical' | 'high' | 'medium' | 'low';
export type BugConfidence = 'high' | 'medium' | 'low';
export type BugStatus = 'new' | 'confirmed' | 'needs_review' | 'resolved' | 'reopened';

export type IntegrationState = 'connected' | 'disconnected' | 'not_configured' | 'error';

export type NavSectionId =
  | 'overview'
  | 'projects'
  | 'new-test'
  | 'live-sessions'
  | 'test-reports'
  | 'bug-explorer'
  | 'test-history'
  | 'ai-agent'
  | 'integrations'
  | 'security-center'
  | 'settings';

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'qa_engineer' | 'viewer';
  created_at: string;
}

export interface Project {
  id: string;
  owner_id: string;
  name: string;
  description: string;
  platform_type: PlatformType;
  target_url: string | null;
  package_name: string | null;
  default_config: {
    scopes?: string[];
    max_execution_sec?: number;
    browser?: string;
    ai_model?: string;
  };
  archived: boolean;
  created_at: string;
  updated_at: string;
  session_count?: number;
  open_bug_count?: number;
  last_session_at?: string | null;
}

export interface TestCaseRecord {
  id: string;
  session_id: string;
  test_name: string;
  priority: 'high' | 'medium' | 'low';
  risk_category: string;
  steps: string[];
  expected_result: string;
  verification_method: string;
  status: TestCaseStatus;
  actual_result: string | null;
  duration_ms: number | null;
  created_at: string;
}

export interface SessionEventRecord {
  id: string;
  session_id: string;
  seq: number;
  event_type: string;
  phase: string;
  message: string;
  details: Record<string, unknown> | null;
  created_at: string;
}

export interface ScreenshotRecord {
  id: string;
  session_id: string;
  test_case_id: string | null;
  url: string;
  caption: string;
  masked: boolean;
  created_at: string;
}

export interface TestSession {
  id: string;
  project_id: string;
  project_name?: string;
  owner_id: string;
  platform: SessionPlatform;
  target: string;
  status: SessionStatus;
  config: {
    scopes?: string[];
    max_execution_sec?: number;
    browser?: string;
    ai_model?: string;
    test_username?: string;
    instructions?: string;
    runner_id?: string | null;
    execution_target?: 'static_only' | 'appetize' | 'browserstack' | 'adb';
    cloud_provider_id?: string | null;
    adb_serial?: string | null;
    apk_artifact_id?: string | null;
    apk_filename?: string | null;
    app_description?: string | null;
    authorized_confirmed?: boolean;
  };
  plan: {
    summary?: string;
    app_overview?: string;
    recommendations?: string[];
    maestro_yaml?: string;
    apk_manifest?: {
      packageName?: string;
      versionName?: string;
      activities?: string[];
      permissions?: string[];
    };
  } | null;
  summary: {
    total_cases: number;
    passed: number;
    failed: number;
    inconclusive: number;
    confirmed_bugs: number;
    suspected_issues: number;
    duration_ms: number;
    current_activity?: string;
    current_test_case?: string;
    progress_pct?: number;
    error_message?: string;
  };
  started_at: string | null;
  ended_at: string | null;
  created_at: string;
  is_demo?: boolean;
}

export interface BugFinding {
  id: string;
  project_id: string;
  project_name?: string;
  session_id: string;
  owner_id: string;
  title: string;
  severity: BugSeverity;
  confidence: BugConfidence;
  platform: SessionPlatform;
  status: BugStatus;
  reproducibility: 'reproducible' | 'intermittent' | 'unverified';
  screenshot_url: string | null;
  logs_excerpt: string | null;
  repro_steps: string[];
  expected_behavior: string;
  actual_behavior: string;
  ai_explanation: string;
  suggested_fix: string;
  created_at: string;
  updated_at: string;
  is_demo?: boolean;
}

export interface AndroidRunner {
  id: string;
  owner_id: string;
  name: string;
  runner_url: string;
  device_model: string | null;
  android_version: string | null;
  capabilities: {
    adb?: boolean;
    emulator?: boolean;
    maestro?: boolean;
    ui_automator?: boolean;
  };
  status: IntegrationState;
  last_heartbeat_at: string | null;
  created_at: string;
}

export interface ApkArtifact {
  id: string;
  project_id: string;
  session_id: string | null;
  original_filename: string;
  size_bytes: number;
  sha256: string;
  package_metadata: Record<string, unknown>;
  expires_at: string;
  created_at: string;
}

export interface IntegrationStatusItem {
  id: 'gemini' | 'playwright' | 'android_runner' | 'database' | 'report_exporter';
  name: string;
  status: IntegrationState;
  detail: string;
  metadata?: Record<string, unknown>;
}

export interface WorkspaceSettings {
  ai_model: string;
  max_execution_sec: number;
  browser_headless: boolean;
  browser_viewport: string;
  retention_hours: number;
  notifications: {
    session_completed: boolean;
    critical_bug_found: boolean;
    security_alert: boolean;
  };
}

export interface AuditLogEntry {
  id: string;
  user_id: string | null;
  actor_email: string;
  action: string;
  resource_type: string;
  resource_id: string | null;
  severity: 'info' | 'warning' | 'security';
  details: Record<string, unknown> | null;
  ip_address: string | null;
  created_at: string;
}

export interface AdbDeviceInfo {
  serial: string;
  state: string;
  model?: string;
}

export interface AdbStatusInfo {
  installed: boolean;
  version: string | null;
  devices: AdbDeviceInfo[];
}

export interface CloudProviderItem {
  id: string;
  provider: 'appetize' | 'browserstack';
  label: string;
  hint: string;
  status: string;
  last_verified_at: string | null;
  created_at: string;
}

export interface InteractiveBrowserState {
  open: boolean;
  url: string | null;
  title: string | null;
  statusCode: number | null;
  viewport: { width: number; height: number } | null;
  horizontalOverflow: boolean;
  screenshotDataUri: string | null;
  consoleErrors: string[];
  networkFailures: string[];
  interactiveElements: Array<{
    tag: string;
    role: string;
    text: string;
    selectorHint: string;
    disabled?: boolean;
  }>;
  textSnippet: string;
}

export interface SandboxServerState {
  running: boolean;
  port: number | null;
  url: string | null;
  entryFile: string | null;
  runtime: 'node' | 'python3' | null;
  logs: string[];
  startedAt: string | null;
}

export interface SandboxFileEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
}

export interface SandboxTemplateInfo {
  id: string;
  name: string;
  description: string;
  entryFile: string;
}
