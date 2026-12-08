import fs from 'fs';
import { SCREENSHOTS_DIR, db } from './db.ts';
import { resolveConfinedPath } from './security.ts';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface CompiledReportPayload {
  report_version: string;
  generated_at: string;
  project: {
    id: string;
    name: string;
    description: string;
    platform_type: string;
  };
  session: {
    id: string;
    platform: string;
    target: string;
    status: string;
    started_at: string | null;
    ended_at: string | null;
    duration_ms: number;
  };
  execution_summary: {
    total_cases: number;
    passed: number;
    failed: number;
    inconclusive: number;
    confirmed_bugs: number;
    suspected_issues: number;
    app_overview: string;
    ai_summary: string;
    recommendations: string[];
    maestro_yaml?: string;
    apk_manifest?: {
      packageName?: string;
      versionName?: string;
      activities?: string[];
      permissions?: string[];
    };
  };
  test_cases: Array<{
    id: string;
    test_name: string;
    priority: string;
    risk_category: string;
    steps: string[];
    expected_result: string;
    actual_result: string | null;
    status: string;
    duration_ms: number | null;
  }>;
  confirmed_issues: Array<Record<string, unknown>>;
  suspected_issues: Array<Record<string, unknown>>;
  logs: Array<{ seq: number; phase: string; event_type: string; message: string; created_at: string }>;
  screenshots: Array<{ id: string; caption: string; created_at: string; data_uri?: string }>;
}

export function buildSessionReport(sessionId: string, ownerId: string, includeEmbeddedImages = false): CompiledReportPayload | null {
  const session = db
    .prepare(
      `SELECT ts.*, p.name AS project_name, p.description AS project_description, p.platform_type AS project_platform_type
       FROM test_sessions ts
       JOIN projects p ON ts.project_id = p.id
       WHERE ts.id = ? AND ts.owner_id = ?`
    )
    .get(sessionId, ownerId) as Record<string, any> | undefined;

  if (!session) return null;

  const plan = session.plan_json ? JSON.parse(session.plan_json) : {};
  const summary = session.summary_json ? JSON.parse(session.summary_json) : {};

  const cases = (
    db.prepare('SELECT * FROM test_cases WHERE session_id = ? ORDER BY created_at ASC').all(sessionId) as Array<
      Record<string, any>
    >
  ).map((c) => ({
    id: c.id,
    test_name: c.test_name,
    priority: c.priority,
    risk_category: c.risk_category,
    steps: safeJson(c.steps_json, []),
    expected_result: c.expected_result,
    actual_result: c.actual_result,
    status: c.status,
    duration_ms: c.duration_ms,
  }));

  const allBugs = (
    db.prepare('SELECT * FROM bugs WHERE session_id = ? ORDER BY created_at ASC').all(sessionId) as Array<
      Record<string, any>
    >
  ).map((b) => ({
    id: b.id,
    title: b.title,
    severity: b.severity,
    confidence: b.confidence,
    status: b.status,
    reproducibility: b.reproducibility,
    repro_steps: safeJson(b.repro_steps_json, []),
    expected_behavior: b.expected_behavior,
    actual_behavior: b.actual_behavior,
    ai_explanation: b.ai_explanation,
    suggested_fix: b.suggested_fix,
    logs_excerpt: b.logs_excerpt,
    created_at: b.created_at,
  }));

  const confirmed = allBugs.filter((b) => b.status === 'confirmed');
  const suspected = allBugs.filter((b) => b.status !== 'confirmed');

  const events = db
    .prepare('SELECT seq, phase, event_type, message, created_at FROM session_events WHERE session_id = ? ORDER BY seq ASC')
    .all(sessionId) as Array<{ seq: number; phase: string; event_type: string; message: string; created_at: string }>;

  const shotRows = db
    .prepare('SELECT id, filename, caption, created_at FROM screenshots WHERE session_id = ? ORDER BY created_at ASC')
    .all(sessionId) as Array<{ id: string; filename: string; caption: string; created_at: string }>;

  const screenshots = shotRows.map((s) => {
    let dataUri: string | undefined;
    if (includeEmbeddedImages) {
      try {
        const filePath = resolveConfinedPath(SCREENSHOTS_DIR, [sessionId, s.filename]);
        if (fs.existsSync(filePath)) {
          const mime = s.filename.endsWith('.png') ? 'image/png' : 'image/jpeg';
          dataUri = `data:${mime};base64,${fs.readFileSync(filePath).toString('base64')}`;
        }
      } catch {
        // omit unreadable image
      }
    }
    return {
      id: s.id,
      caption: s.caption,
      created_at: s.created_at,
      ...(dataUri ? { data_uri: dataUri } : {}),
    };
  });

  return {
    report_version: '1.0',
    generated_at: new Date().toISOString(),
    project: {
      id: session.project_id,
      name: session.project_name,
      description: session.project_description,
      platform_type: session.project_platform_type,
    },
    session: {
      id: session.id,
      platform: session.platform,
      target: session.target,
      status: session.status,
      started_at: session.started_at,
      ended_at: session.ended_at,
      duration_ms: summary.duration_ms || 0,
    },
    execution_summary: {
      total_cases: summary.total_cases || cases.length,
      passed: summary.passed || cases.filter((c) => c.status === 'passed').length,
      failed: summary.failed || cases.filter((c) => c.status === 'failed').length,
      inconclusive: summary.inconclusive || cases.filter((c) => c.status === 'inconclusive').length,
      confirmed_bugs: confirmed.length,
      suspected_issues: suspected.length,
      app_overview: plan.app_overview || 'No application overview recorded.',
      ai_summary: plan.summary || 'No AI summary recorded.',
      recommendations: Array.isArray(plan.recommendations) ? plan.recommendations : [],
      ...(plan.maestro_yaml ? { maestro_yaml: String(plan.maestro_yaml) } : {}),
      ...(plan.apk_manifest ? { apk_manifest: plan.apk_manifest } : {}),
    },
    test_cases: cases,
    confirmed_issues: confirmed,
    suspected_issues: suspected,
    logs: events,
    screenshots,
  };
}

export function renderHtmlReport(report: CompiledReportPayload): string {
  const renderIssueBlock = (issue: Record<string, any>, label: string) => `
    <div class="card">
      <div class="meta">${escapeHtml(label)} · Severity: ${escapeHtml(String(issue.severity).toUpperCase())} · Confidence: ${escapeHtml(issue.confidence)} · ${escapeHtml(issue.reproducibility)}</div>
      <h3>${escapeHtml(issue.title)}</h3>
      <p><strong>Expected:</strong> ${escapeHtml(issue.expected_behavior)}</p>
      <p><strong>Actual:</strong> ${escapeHtml(issue.actual_behavior)}</p>
      <p><strong>AI Explanation:</strong> ${escapeHtml(issue.ai_explanation)}</p>
      <p><strong>Suggested Fix:</strong> ${escapeHtml(issue.suggested_fix)}</p>
      ${
        Array.isArray(issue.repro_steps) && issue.repro_steps.length > 0
          ? `<ol>${issue.repro_steps.map((s: string) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`
          : ''
      }
    </div>`;

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>EDGECASE PILOT Report — ${escapeHtml(report.project.name)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #070B14; color: #E2E8F0; margin: 0; padding: 32px; line-height: 1.55; }
    .container { max-width: 1080px; margin: 0 auto; }
    h1, h2, h3 { color: #F8FAFC; margin-top: 0; }
    .meta { font-size: 12px; color: #94A3B8; font-family: monospace; margin-bottom: 6px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin: 20px 0; }
    .stat { background: #0D1322; border: 1px solid #1E293B; border-radius: 8px; padding: 14px; }
    .stat-val { font-size: 24px; font-weight: 700; font-family: monospace; }
    .card { background: #0D1322; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin-bottom: 12px; }
    table { width: 100%; border-collapse: collapse; background: #0D1322; border: 1px solid #1E293B; margin-bottom: 24px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid #1E293B; font-size: 13px; }
    th { color: #94A3B8; font-weight: 600; }
    .shots { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px; }
    .shots img { width: 100%; border-radius: 6px; border: 1px solid #1E293B; }
    pre { background: #05080F; border: 1px solid #1E293B; padding: 12px; border-radius: 6px; overflow-x: auto; font-size: 12px; }
  </style>
</head>
<body>
  <div class="container">
    <div class="meta">EDGECASE PILOT · QA EXECUTION REPORT · GENERATED ${escapeHtml(report.generated_at)}</div>
    <h1>${escapeHtml(report.project.name)} — ${escapeHtml(report.session.platform.toUpperCase())} Test Report</h1>
    <p class="meta">Session ID: ${escapeHtml(report.session.id)} · Target: ${escapeHtml(report.session.target)} · Status: ${escapeHtml(report.session.status)}</p>

    <div class="grid">
      <div class="stat"><div class="meta">TOTAL CASES</div><div class="stat-val">${report.execution_summary.total_cases}</div></div>
      <div class="stat"><div class="meta">PASSED</div><div class="stat-val" style="color:#10B981">${report.execution_summary.passed}</div></div>
      <div class="stat"><div class="meta">FAILED</div><div class="stat-val" style="color:#EF4444">${report.execution_summary.failed}</div></div>
      <div class="stat"><div class="meta">CONFIRMED BUGS</div><div class="stat-val" style="color:#F59E0B">${report.execution_summary.confirmed_bugs}</div></div>
    </div>

    <div class="card">
      <h2>Execution Summary</h2>
      <p>${escapeHtml(report.execution_summary.ai_summary)}</p>
      ${
        report.execution_summary.recommendations.length > 0
          ? `<h3>AI Recommendations</h3><ul>${report.execution_summary.recommendations.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`
          : ''
      }
    </div>

    ${
      report.execution_summary.apk_manifest
        ? `<div class="card"><h2>APK Manifest Metadata</h2><p class="meta">Package: ${escapeHtml(report.execution_summary.apk_manifest.packageName)} · Version: ${escapeHtml(report.execution_summary.apk_manifest.versionName)} · Activities: ${report.execution_summary.apk_manifest.activities?.length || 0} · Permissions: ${report.execution_summary.apk_manifest.permissions?.length || 0}</p></div>`
        : ''
    }

    ${
      report.execution_summary.maestro_yaml
        ? `<div class="card"><h2>Generated Maestro UI Test Suite</h2><pre>${escapeHtml(report.execution_summary.maestro_yaml)}</pre></div>`
        : ''
    }

    <h2>Test Cases</h2>
    <table>
      <thead><tr><th>Test Case</th><th>Priority</th><th>Category</th><th>Status</th><th>Actual Result</th></tr></thead>
      <tbody>
        ${report.test_cases
          .map(
            (tc) =>
              `<tr><td>${escapeHtml(tc.test_name)}</td><td>${escapeHtml(tc.priority)}</td><td>${escapeHtml(tc.risk_category)}</td><td>${escapeHtml(tc.status.toUpperCase())}</td><td>${escapeHtml(tc.actual_result || '—')}</td></tr>`
          )
          .join('')}
      </tbody>
    </table>

    <h2>Confirmed Issues (${report.confirmed_issues.length})</h2>
    ${report.confirmed_issues.length ? report.confirmed_issues.map((i) => renderIssueBlock(i, 'CONFIRMED BUG')).join('') : '<p class="meta">No confirmed issues recorded.</p>'}

    <h2>Suspected Issues Requiring Review (${report.suspected_issues.length})</h2>
    ${report.suspected_issues.length ? report.suspected_issues.map((i) => renderIssueBlock(i, 'NEEDS REVIEW')).join('') : '<p class="meta">No suspected issues recorded.</p>'}

    <h2>Captured Evidence (${report.screenshots.length})</h2>
    <div class="shots">
      ${report.screenshots
        .filter((s) => s.data_uri)
        .map((s) => `<div class="card"><div class="meta">${escapeHtml(s.caption)}</div><img src="${escapeHtml(s.data_uri)}" alt="${escapeHtml(s.caption)}" /></div>`)
        .join('')}
    </div>

    <h2>Execution Logs</h2>
    <pre>${report.logs.map((l) => `[#${l.seq}] [${l.phase.toUpperCase()}] ${l.message}`).join('\n')}</pre>
  </div>
</body>
</html>`;
}

function safeJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
