import React, { useState } from 'react';
import { Activity, FileBarChart2, Trash2 } from 'lucide-react';
import { TestSession } from '../types';

interface TestHistoryViewProps {
  sessions: TestSession[];
  selectedProjectId: string;
  searchQuery: string;
  demoMode: boolean;
  onOpenLive: (sessionId: string) => void;
  onOpenReport: (sessionId: string) => void;
  onDeleteSession: (sessionId: string) => Promise<void>;
}

export const TestHistoryView: React.FC<TestHistoryViewProps> = ({
  sessions,
  selectedProjectId,
  searchQuery,
  demoMode,
  onOpenLive,
  onOpenReport,
  onDeleteSession,
}) => {
  const [platformFilter, setPlatformFilter] = useState<'all' | 'web' | 'android'>('all');

  const filtered = sessions.filter((s) => {
    if (selectedProjectId !== 'all' && s.project_id !== selectedProjectId) return false;
    if (platformFilter !== 'all' && s.platform !== platformFilter) return false;
    const q = searchQuery.trim().toLowerCase();
    if (
      q &&
      !s.target.toLowerCase().includes(q) &&
      !(s.project_name || '').toLowerCase().includes(q) &&
      !s.status.toLowerCase().includes(q)
    ) {
      return false;
    }
    return true;
  });

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Test History</h1>
          <p className="text-xs text-slate-400 mt-1">
            Audit trail of Web and Android test executions across projects.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#0D1322] border border-slate-800 rounded-lg self-start">
          {(['all', 'web', 'android'] as const).map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => setPlatformFilter(p)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md uppercase transition-colors ${
                platformFilter === p ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {p}
            </button>
          ))}
        </div>
      </div>

      <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#090E1A] text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="py-3 px-4 font-medium">Session</th>
                <th className="py-3 px-4 font-medium">Project</th>
                <th className="py-3 px-4 font-medium">Platform</th>
                <th className="py-3 px-4 font-medium">Target</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Pass / Fail</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No test sessions match the current filters.
                  </td>
                </tr>
              ) : (
                filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-900/30">
                    <td className="py-3 px-4 font-mono text-slate-300">
                      <div>{s.id.slice(0, 10)}</div>
                      <div className="text-[11px] text-slate-500 tabular-nums">
                        {new Date(s.created_at).toLocaleString()}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-slate-200 font-medium">{s.project_name || 'Project'}</td>
                    <td className="py-3 px-4 font-mono uppercase text-slate-300">{s.platform}</td>
                    <td className="py-3 px-4 font-mono text-slate-400 max-w-[260px] truncate">{s.target}</td>
                    <td className="py-3 px-4 font-mono uppercase">
                      <span
                        className={
                          s.status === 'completed'
                            ? 'text-emerald-400'
                            : s.status === 'failed'
                            ? 'text-red-400'
                            : s.status === 'awaiting_runner'
                            ? 'text-amber-400'
                            : 'text-blue-400'
                        }
                      >
                        {s.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <span className="text-emerald-400">{s.summary?.passed ?? 0}</span>
                      <span className="text-slate-600"> / </span>
                      <span className="text-red-400">{s.summary?.failed ?? 0}</span>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => onOpenLive(s.id)}
                          title="Inspect Session"
                          className="p-1.5 text-slate-400 hover:text-blue-400 rounded-md hover:bg-slate-800/50"
                        >
                          <Activity className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onOpenReport(s.id)}
                          title="Open Report"
                          className="p-1.5 text-slate-400 hover:text-cyan-400 rounded-md hover:bg-slate-800/50"
                        >
                          <FileBarChart2 className="w-3.5 h-3.5" />
                        </button>
                        {!demoMode && (
                          <button
                            type="button"
                            onClick={() => onDeleteSession(s.id)}
                            title="Delete Session"
                            className="p-1.5 text-slate-400 hover:text-red-400 rounded-md hover:bg-red-950/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
