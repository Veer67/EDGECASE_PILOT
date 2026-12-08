import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bug, CheckCircle2, Search } from 'lucide-react';
import { AuthorizedImage } from '../components/AuthorizedImage';
import { DEMO_BANNER_LABEL } from '../data/demoData';
import { BugFinding, BugStatus } from '../types';

interface BugExplorerViewProps {
  bugs: BugFinding[];
  token: string | null;
  demoMode: boolean;
  searchQuery: string;
  selectedProjectId: string;
  onUpdateBugStatus: (bugId: string, status: BugStatus) => Promise<void>;
}

const BUG_STATUSES: Array<{ value: BugStatus; label: string }> = [
  { value: 'new', label: 'New' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'needs_review', label: 'Needs Review' },
  { value: 'resolved', label: 'Resolved' },
  { value: 'reopened', label: 'Reopened' },
];

export const BugExplorerView: React.FC<BugExplorerViewProps> = ({
  bugs,
  token,
  demoMode,
  searchQuery,
  selectedProjectId,
  onUpdateBugStatus,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | BugStatus>('all');
  const [severityFilter, setSeverityFilter] = useState<string>('all');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedBugId, setSelectedBugId] = useState<string | null>(bugs[0]?.id || null);

  const filtered = useMemo(() => {
    const q = (localSearch || searchQuery).trim().toLowerCase();
    return bugs.filter((b) => {
      if (selectedProjectId !== 'all' && b.project_id !== selectedProjectId) return false;
      if (statusFilter !== 'all' && b.status !== statusFilter) return false;
      if (severityFilter !== 'all' && b.severity !== severityFilter) return false;
      if (
        q &&
        !b.title.toLowerCase().includes(q) &&
        !b.ai_explanation.toLowerCase().includes(q) &&
        !(b.project_name || '').toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [bugs, selectedProjectId, statusFilter, severityFilter, localSearch, searchQuery]);

  const activeBug = filtered.find((b) => b.id === selectedBugId) || filtered[0] || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Bug Explorer</h1>
          <p className="text-xs text-slate-400 mt-1">
            {demoMode
              ? DEMO_BANNER_LABEL
              : 'Distinguishes verified defects from suspected edge cases requiring engineer confirmation.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filter issues..."
              className="pl-8 pr-3 py-1.5 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | BugStatus)}
            className="bg-[#0D1322] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="all">All Statuses</option>
            {BUG_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>

          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            className="bg-[#0D1322] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-200"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-10 text-center space-y-2">
          <Bug className="w-6 h-6 text-slate-500 mx-auto" />
          <p className="text-sm font-medium text-slate-200">No matching issues found</p>
          <p className="text-xs text-slate-500">
            Confirmed bugs and suspected edge cases discovered during test sessions will be cataloged here.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
          {/* Issue List (2 cols) */}
          <div className="lg:col-span-2 bg-[#0D1322] border border-slate-800/90 rounded-xl divide-y divide-slate-800/70 max-h-[680px] overflow-y-auto">
            {filtered.map((bug) => {
              const selected = activeBug?.id === bug.id;
              return (
                <button
                  key={bug.id}
                  type="button"
                  onClick={() => setSelectedBugId(bug.id)}
                  className={`w-full text-left p-4 transition-colors ${
                    selected ? 'bg-blue-600/10' : 'hover:bg-slate-900/40'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <span
                      className={
                        bug.severity === 'critical' || bug.severity === 'high'
                          ? 'text-red-400'
                          : bug.severity === 'medium'
                          ? 'text-amber-400'
                          : 'text-slate-400'
                      }
                    >
                      {bug.severity.toUpperCase()} · {bug.platform.toUpperCase()}
                    </span>
                    <span className="text-slate-500">{bug.status.replace('_', ' ')}</span>
                  </div>
                  <div className="text-xs font-medium text-slate-100 mt-1.5 leading-snug">{bug.title}</div>
                  <div className="text-[11px] text-slate-500 mt-1.5">
                    {bug.project_name || 'Project'} · {new Date(bug.created_at).toLocaleDateString()}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Issue Detail Inspector (3 cols) */}
          {activeBug && (
            <div className="lg:col-span-3 bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-5 max-h-[680px] overflow-y-auto">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-800/80 pb-4">
                <div>
                  <div className="text-[11px] font-mono text-slate-400">
                    ID: {activeBug.id.slice(0, 12)} · Confidence: {activeBug.confidence.toUpperCase()} ·{' '}
                    {activeBug.reproducibility}
                  </div>
                  <h2 className="font-display text-lg font-semibold text-slate-100 mt-1">
                    {activeBug.title}
                  </h2>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <select
                    disabled={demoMode}
                    value={activeBug.status}
                    onChange={(e) => onUpdateBugStatus(activeBug.id, e.target.value as BugStatus)}
                    className="bg-[#070B14] border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-100 disabled:opacity-60"
                  >
                    {BUG_STATUSES.map((s) => (
                      <option key={s.value} value={s.value}>
                        {s.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Confirmed vs Needs Review Notice */}
              <div className="flex items-center gap-2 text-xs">
                {activeBug.status === 'confirmed' ? (
                  <span className="inline-flex items-center gap-1.5 text-red-400 font-medium">
                    <CheckCircle2 className="w-4 h-4" />
                    Confirmed Defect (backed by execution evidence)
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-400 font-medium">
                    <AlertTriangle className="w-4 h-4" />
                    Suspected / {activeBug.status.replace('_', ' ')} — verify before production triage
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div className="p-3.5 rounded-lg bg-[#070B14] border border-slate-800/80">
                  <div className="text-slate-500 font-medium mb-1">Expected Behavior</div>
                  <div className="text-slate-200 leading-relaxed">{activeBug.expected_behavior}</div>
                </div>
                <div className="p-3.5 rounded-lg bg-[#070B14] border border-slate-800/80">
                  <div className="text-slate-500 font-medium mb-1">Actual Behavior</div>
                  <div className="text-slate-200 leading-relaxed">{activeBug.actual_behavior}</div>
                </div>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-200">AI Root-Cause Explanation</div>
                <p className="text-slate-300 leading-relaxed">{activeBug.ai_explanation}</p>
              </div>

              <div className="space-y-2 text-xs">
                <div className="font-semibold text-slate-200">Suggested Fix</div>
                <p className="text-emerald-300/90 leading-relaxed">{activeBug.suggested_fix}</p>
              </div>

              {activeBug.repro_steps.length > 0 && (
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-200">Reproduction Steps</div>
                  <ol className="list-decimal pl-5 space-y-1 text-slate-300">
                    {activeBug.repro_steps.map((step, idx) => (
                      <li key={idx}>{step}</li>
                    ))}
                  </ol>
                </div>
              )}

              {activeBug.screenshot_url && (
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-200">Screenshot Evidence</div>
                  <AuthorizedImage
                    src={activeBug.screenshot_url}
                    alt={activeBug.title}
                    token={token}
                    isDemo={demoMode}
                    className="w-full max-h-64 object-contain rounded-lg border border-slate-800 bg-[#05080F]"
                  />
                </div>
              )}

              {activeBug.logs_excerpt && (
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-200">Captured Logs</div>
                  <pre className="p-3 rounded-lg bg-[#05080F] border border-slate-800 font-mono text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap">
                    {activeBug.logs_excerpt}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
