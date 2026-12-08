import React, { useEffect, useState } from 'react';
import { CheckCircle2, Download, FileCode2, FileJson, XCircle } from 'lucide-react';
import { AuthorizedImage } from '../components/AuthorizedImage';
import {
  DEMO_BANNER_LABEL,
  DEMO_BUGS,
  DEMO_EVENTS,
  DEMO_SCREENSHOTS,
  DEMO_TEST_CASES,
} from '../data/demoData';
import { CompiledReportPayload } from '../../server/reportExporter';
import { TestSession } from '../types';

interface TestReportsViewProps {
  sessions: TestSession[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  token: string | null;
  demoMode: boolean;
  onDownloadReport: (sessionId: string, format: 'json' | 'html') => Promise<void>;
}

export const TestReportsView: React.FC<TestReportsViewProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  token,
  demoMode,
  onDownloadReport,
}) => {
  const currentId = activeSessionId || sessions[0]?.id || null;
  const [report, setReport] = useState<CompiledReportPayload | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!currentId) {
      setReport(null);
      return;
    }

    if (demoMode) {
      const s = sessions.find((item) => item.id === currentId);
      if (!s) {
        setReport(null);
        return;
      }
      const cases = DEMO_TEST_CASES[currentId] || [];
      const bugs = DEMO_BUGS.filter((b) => b.session_id === currentId);
      const shots = DEMO_SCREENSHOTS[currentId] || [];
      const logs = DEMO_EVENTS[currentId] || [];
      setReport({
        report_version: '1.0',
        generated_at: new Date().toISOString(),
        project: {
          id: s.project_id,
          name: s.project_name || 'Demo Project',
          description: 'Sample demonstration project',
          platform_type: s.platform,
        },
        session: {
          id: s.id,
          platform: s.platform,
          target: s.target,
          status: s.status,
          started_at: s.started_at,
          ended_at: s.ended_at,
          duration_ms: s.summary.duration_ms || 0,
        },
        execution_summary: {
          total_cases: s.summary.total_cases,
          passed: s.summary.passed,
          failed: s.summary.failed,
          inconclusive: s.summary.inconclusive,
          confirmed_bugs: bugs.filter((b) => b.status === 'confirmed').length,
          suspected_issues: bugs.filter((b) => b.status !== 'confirmed').length,
          app_overview: s.plan?.app_overview || '',
          ai_summary: s.plan?.summary || '',
          recommendations: s.plan?.recommendations || [],
        },
        test_cases: cases,
        confirmed_issues: bugs.filter((b) => b.status === 'confirmed') as unknown as Array<Record<string, unknown>>,
        suspected_issues: bugs.filter((b) => b.status !== 'confirmed') as unknown as Array<Record<string, unknown>>,
        logs,
        screenshots: shots.map((sh) => ({ id: sh.id, caption: sh.caption, created_at: sh.created_at, data_uri: sh.url })),
      });
      return;
    }

    if (!token) return;
    setLoading(true);
    fetch(`/api/reports/${currentId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { report: CompiledReportPayload } | null) => {
        setReport(data?.report || null);
      })
      .finally(() => setLoading(false));
  }, [currentId, demoMode, token, sessions]);

  const handleDemoJsonDownload = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify({ notice: DEMO_BANNER_LABEL, ...report }, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `demo-report-${report.session.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (sessions.length === 0) {
    return (
      <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-10 text-center">
        <h2 className="font-display text-lg font-semibold text-slate-100">No Test Reports Available</h2>
        <p className="text-xs text-slate-400 mt-1">
          Reports are automatically compiled from real test sessions with test cases, screenshots, logs, and AI recommendations.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Test Reports</h1>
          <p className="text-xs text-slate-400 mt-1">
            {demoMode
              ? DEMO_BANNER_LABEL
              : 'Evidence-based QA execution reports exportable in JSON and HTML formats.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={currentId || ''}
            onChange={(e) => onSelectSession(e.target.value)}
            className="bg-[#0D1322] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 max-w-xs truncate focus:outline-none focus:border-blue-500"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.project_name || 'Project'} · {s.platform.toUpperCase()} · {new Date(s.created_at).toLocaleDateString()}
              </option>
            ))}
          </select>

          {report && (
            <>
              <button
                type="button"
                onClick={() =>
                  demoMode ? handleDemoJsonDownload() : onDownloadReport(report.session.id, 'json')
                }
                className="flex items-center gap-1.5 px-3 py-2 bg-[#0D1322] hover:bg-[#111A2E] border border-slate-800 text-xs text-slate-200 rounded-lg whitespace-nowrap"
              >
                <FileJson className="w-3.5 h-3.5 text-cyan-400" />
                <span>Export JSON</span>
              </button>

              {!demoMode && (
                <button
                  type="button"
                  onClick={() => onDownloadReport(report.session.id, 'html')}
                  className="flex items-center gap-1.5 px-3 py-2 bg-blue-600 hover:bg-blue-500 text-xs font-medium text-white rounded-lg whitespace-nowrap"
                >
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>Download HTML</span>
                  <Download className="w-3 h-3" />
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {loading && <div className="text-xs text-slate-400">Loading compiled report...</div>}

      {report && (
        <div className="space-y-6">
          {/* Summary Header */}
          <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800/80 pb-4">
              <div>
                <div className="text-xs font-mono text-slate-400">
                  {report.project.name} · {report.session.platform.toUpperCase()} · {report.session.id.slice(0, 12)}
                </div>
                <h2 className="font-display text-lg font-semibold text-slate-100 mt-1">
                  {report.session.target}
                </h2>
              </div>
              <div className="text-xs font-mono text-slate-400">
                Duration: {(report.session.duration_ms / 1000).toFixed(1)}s · Status: {report.session.status.toUpperCase()}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 text-xs">
              <div>
                <div className="text-slate-500">Test Cases</div>
                <div className="text-xl font-mono tabular-nums text-slate-100 mt-1">
                  {report.execution_summary.total_cases}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Passed</div>
                <div className="text-xl font-mono tabular-nums text-emerald-400 mt-1">
                  {report.execution_summary.passed}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Failed</div>
                <div className="text-xl font-mono tabular-nums text-red-400 mt-1">
                  {report.execution_summary.failed}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Confirmed Bugs</div>
                <div className="text-xl font-mono tabular-nums text-red-300 mt-1">
                  {report.execution_summary.confirmed_bugs}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Needs Review</div>
                <div className="text-xl font-mono tabular-nums text-amber-400 mt-1">
                  {report.execution_summary.suspected_issues}
                </div>
              </div>
            </div>

            <div className="pt-2 border-t border-slate-800/70 space-y-2 text-xs">
              <div className="font-semibold text-slate-200">AI Analysis Summary</div>
              <p className="text-slate-300 leading-relaxed">{report.execution_summary.ai_summary}</p>
              {report.execution_summary.recommendations.length > 0 && (
                <div className="pt-2">
                  <div className="font-semibold text-slate-200 mb-1">Recommendations</div>
                  <ul className="list-disc pl-5 space-y-1 text-slate-400">
                    {report.execution_summary.recommendations.map((rec, i) => (
                      <li key={i}>{rec}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </div>

          {(report.execution_summary.apk_manifest || report.execution_summary.maestro_yaml) && (
            <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4 text-xs">
              {report.execution_summary.apk_manifest && (
                <div className="space-y-1.5">
                  <div className="font-semibold text-slate-200">APK Manifest Inspection</div>
                  <div className="font-mono text-slate-400">
                    Package: <span className="text-cyan-400">{report.execution_summary.apk_manifest.packageName}</span> ·
                    Version: {report.execution_summary.apk_manifest.versionName} · Activities:{' '}
                    {report.execution_summary.apk_manifest.activities?.length || 0} · Permissions:{' '}
                    {report.execution_summary.apk_manifest.permissions?.length || 0}
                  </div>
                </div>
              )}
              {report.execution_summary.maestro_yaml && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-200">Generated Maestro Test Suite</span>
                    <button
                      type="button"
                      onClick={() => {
                        const blob = new Blob([report.execution_summary.maestro_yaml || ''], { type: 'text/yaml' });
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `maestro-${report.session.id.slice(0, 8)}.yaml`;
                        a.click();
                        URL.revokeObjectURL(url);
                      }}
                      className="flex items-center gap-1 px-2.5 py-1 bg-[#070B14] border border-slate-800 hover:border-slate-700 rounded text-[11px] text-slate-200"
                    >
                      <Download className="w-3 h-3" />
                      <span>Download .yaml</span>
                    </button>
                  </div>
                  <pre className="p-3 rounded-lg bg-[#05080F] border border-slate-800 font-mono text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {report.execution_summary.maestro_yaml}
                  </pre>
                </div>
              )}
            </div>
          )}

          {/* Test Cases Table */}
          <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-800/80 text-xs font-semibold text-slate-200">
              Executed Test Cases
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#090E1A] text-slate-400 border-b border-slate-800/80">
                  <tr>
                    <th className="py-2.5 px-4 font-medium">Test Case</th>
                    <th className="py-2.5 px-4 font-medium">Priority</th>
                    <th className="py-2.5 px-4 font-medium">Category</th>
                    <th className="py-2.5 px-4 font-medium">Result</th>
                    <th className="py-2.5 px-4 font-medium">Observed Outcome</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {report.test_cases.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-6 text-center text-slate-500">
                        No test cases recorded for this session.
                      </td>
                    </tr>
                  ) : (
                    report.test_cases.map((tc) => (
                      <tr key={tc.id} className="hover:bg-slate-900/30">
                        <td className="py-3 px-4 font-medium text-slate-200">{tc.test_name}</td>
                        <td className="py-3 px-4 font-mono text-slate-400 uppercase">{tc.priority}</td>
                        <td className="py-3 px-4 text-slate-400">{tc.risk_category}</td>
                        <td className="py-3 px-4 font-mono">
                          <span
                            className={`inline-flex items-center gap-1 ${
                              tc.status === 'passed'
                                ? 'text-emerald-400'
                                : tc.status === 'failed'
                                ? 'text-red-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {tc.status === 'passed' ? (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            ) : (
                              <XCircle className="w-3.5 h-3.5" />
                            )}
                            {tc.status.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-slate-300 max-w-md">{tc.actual_result || '—'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Evidence Gallery */}
          {report.screenshots.length > 0 && (
            <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4">
              <div className="text-xs font-semibold text-slate-200">
                Captured Evidence ({report.screenshots.length})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {report.screenshots.map((shot) => (
                  <div key={shot.id} className="space-y-2">
                    <div className="text-[11px] text-slate-400 truncate">{shot.caption}</div>
                    <AuthorizedImage
                      src={
                        shot.data_uri ||
                        `/api/sessions/${report.session.id}/screenshots/${shot.id}`
                      }
                      alt={shot.caption}
                      token={token}
                      isDemo={demoMode}
                      className="w-full h-52 object-cover rounded-lg border border-slate-800 bg-[#05080F]"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
