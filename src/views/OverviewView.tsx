import React from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bug,
  CheckCircle2,
  Clock,
  FolderKanban,
  Plus,
  XCircle,
} from 'lucide-react';
import { AuditLogEntry, BugFinding, IntegrationStatusItem, NavSectionId, Project } from '../types';
import { DEMO_BANNER_LABEL } from '../data/demoData';

interface OverviewViewProps {
  stats: {
    totalProjects: number;
    totalSessions: number;
    testsPassed: number;
    testsFailed: number;
    issuesRequiringReview: number;
  };
  recentProjects: Project[];
  recentBugs: BugFinding[];
  timeline: AuditLogEntry[];
  integrations: IntegrationStatusItem[];
  demoMode: boolean;
  onNavigate: (nav: NavSectionId) => void;
  onSelectProjectAndNavigate: (projectId: string, nav: NavSectionId) => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  stats,
  recentProjects,
  recentBugs,
  timeline,
  integrations,
  demoMode,
  onNavigate,
  onSelectProjectAndNavigate,
}) => {
  const aiIntegration = integrations.find((i) => i.id === 'gemini');
  const pwIntegration = integrations.find((i) => i.id === 'playwright');
  const androidIntegration = integrations.find((i) => i.id === 'android_runner');

  const formatTime = (iso: string) => {
    try {
      return new Date(iso).toLocaleString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso;
    }
  };

  const renderStatusLabel = (status: string) => {
    if (status === 'connected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Connected
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-red-400">
          <XCircle className="w-3.5 h-3.5" />
          Error
        </span>
      );
    }
    if (status === 'disconnected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs text-amber-400">
          <AlertTriangle className="w-3.5 h-3.5" />
          Disconnected
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-slate-400">
        <Clock className="w-3.5 h-3.5" />
        Not Configured
      </span>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-100">
            Quality Engineering Overview
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Find the bugs your test cases never thought of.
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="px-3.5 py-2 text-xs font-medium bg-[#0D1322] hover:bg-[#111A2E] border border-slate-800 text-slate-200 rounded-lg transition-colors whitespace-nowrap"
          >
            Manage Projects
          </button>
          <button
            type="button"
            onClick={() => onNavigate('new-test')}
            className="flex items-center gap-1.5 px-4 py-2 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Run Autonomous Test</span>
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-4">
          <div className="text-xs text-slate-400">Total Projects</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100 mt-2">
            {stats.totalProjects}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {demoMode ? DEMO_BANNER_LABEL : 'Active targets'}
          </div>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-4">
          <div className="text-xs text-slate-400">Test Sessions</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-slate-100 mt-2">
            {stats.totalSessions}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Web & Android runs</div>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-4">
          <div className="text-xs text-slate-400">Tests Passed</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-emerald-400 mt-2">
            {stats.testsPassed}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Verified assertions</div>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-4">
          <div className="text-xs text-slate-400">Tests Failed</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-red-400 mt-2">
            {stats.testsFailed}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Reproducible failures</div>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-4 col-span-2 sm:col-span-1">
          <div className="text-xs text-slate-400">Needs Review</div>
          <div className="text-2xl font-semibold font-mono tabular-nums text-amber-400 mt-2">
            {stats.issuesRequiringReview}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Unresolved / suspected</div>
        </div>
      </div>

      {/* Main Split Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Recent Projects + Latest Bug Discoveries (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          {/* Recent Projects */}
          <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FolderKanban className="w-4 h-4 text-blue-400" />
                <h2 className="font-display text-sm font-semibold text-slate-100">Recent Projects</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('projects')}
                className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
              >
                <span>View all</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentProjects.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-300 font-medium">No projects configured yet</p>
                <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                  Create a Web or Android project to define target URLs, default testing scopes, and start autonomous runs.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="mt-4 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg transition-colors"
                >
                  Create First Project
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {recentProjects.map((proj) => (
                  <div
                    key={proj.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-900/40 transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-slate-100 truncate">{proj.name}</div>
                      <div className="text-xs text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                        <span className="uppercase font-mono text-[11px] text-slate-300">{proj.platform_type}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[320px]">
                          {proj.target_url || proj.package_name || 'No target configured'}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">{formatTime(proj.updated_at)}</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onSelectProjectAndNavigate(proj.id, 'new-test')}
                      className="px-3 py-1.5 text-xs font-medium bg-[#111A2E] hover:bg-[#192542] border border-slate-700/70 text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      Launch Test
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Latest Bug Discoveries */}
          <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl">
            <div className="px-5 py-4 border-b border-slate-800/80 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bug className="w-4 h-4 text-amber-400" />
                <h2 className="font-display text-sm font-semibold text-slate-100">Latest Bug Discoveries</h2>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('bug-explorer')}
                className="text-xs text-blue-400 hover:text-blue-300 flex items-center gap-1"
              >
                <span>Open Bug Explorer</span>
                <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentBugs.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-300 font-medium">No defects discovered yet</p>
                <p className="text-xs text-slate-500 mt-1">
                  Confirmed bugs and suspected issues from executed sessions will appear here with evidence and logs.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/70">
                {recentBugs.map((bug) => (
                  <div
                    key={bug.id}
                    onClick={() => onNavigate('bug-explorer')}
                    className="px-5 py-3.5 hover:bg-slate-900/40 cursor-pointer transition-colors"
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-100 truncate">{bug.title}</div>
                        <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-2">
                          <span
                            className={`font-medium ${
                              bug.severity === 'critical' || bug.severity === 'high'
                                ? 'text-red-400'
                                : bug.severity === 'medium'
                                ? 'text-amber-400'
                                : 'text-slate-300'
                            }`}
                          >
                            {bug.severity.toUpperCase()}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{bug.status === 'confirmed' ? 'Confirmed Bug' : 'Needs Review'}</span>
                          <span aria-hidden="true">·</span>
                          <span>{bug.project_name || 'Project'}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{formatTime(bug.created_at)}</span>
                        </div>
                      </div>
                      <span className="text-[11px] font-mono text-slate-500 shrink-0">
                        {bug.platform.toUpperCase()}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Infrastructure & Activity Timeline */}
        <div className="space-y-6">
          {/* Runner & AI Agent Health */}
          <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-sm font-semibold text-slate-100">Engine & Runner Status</h2>
              <button
                type="button"
                onClick={() => onNavigate('integrations')}
                className="text-xs text-blue-400 hover:text-blue-300"
              >
                Details
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <div>
                  <div className="text-slate-200 font-medium">AI Quality Engineer</div>
                  <div className="text-slate-500 mt-0.5">Gemini orchestration</div>
                </div>
                {renderStatusLabel(aiIntegration?.status || 'not_configured')}
              </div>

              <div className="flex items-center justify-between py-2 border-b border-slate-800/70">
                <div>
                  <div className="text-slate-200 font-medium">Web Engine</div>
                  <div className="text-slate-500 mt-0.5">Playwright Chromium</div>
                </div>
                {renderStatusLabel(pwIntegration?.status || 'not_configured')}
              </div>

              <div className="flex items-center justify-between py-1">
                <div>
                  <div className="text-slate-200 font-medium">Android Runner</div>
                  <div className="text-slate-500 mt-0.5">External ADB / Maestro</div>
                </div>
                {renderStatusLabel(androidIntegration?.status || 'not_configured')}
              </div>
            </div>
          </section>

          {/* Activity Timeline */}
          <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h2 className="font-display text-sm font-semibold text-slate-100">Activity Timeline</h2>
            </div>

            {timeline.length === 0 ? (
              <div className="py-6 text-center text-xs text-slate-500">
                {demoMode
                  ? 'DEMO DATA — Activity audit stream is active only in Live Workspace.'
                  : 'No activity recorded yet. Actions, runs, and security events appear here.'}
              </div>
            ) : (
              <div className="space-y-3">
                {timeline.slice(0, 8).map((ev) => (
                  <div key={ev.id} className="text-xs pb-3 border-b border-slate-800/60 last:border-b-0 last:pb-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-200">{ev.action.replace(/_/g, ' ')}</span>
                      <span className="text-[11px] font-mono tabular-nums text-slate-500">
                        {formatTime(ev.created_at)}
                      </span>
                    </div>
                    <div className="text-slate-400 mt-0.5">
                      {ev.resource_type}
                      {ev.severity === 'security' ? ' · security audit' : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
};
