import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileBarChart2,
  Pause,
  Play,
  Square,
  Terminal,
  XCircle,
} from 'lucide-react';
import { AuthorizedImage } from '../components/AuthorizedImage';
import {
  DEMO_BANNER_LABEL,
  DEMO_EVENTS,
  DEMO_SCREENSHOTS,
  DEMO_TEST_CASES,
} from '../data/demoData';
import {
  NavSectionId,
  ScreenshotRecord,
  SessionEventRecord,
  TestCaseRecord,
  TestSession,
} from '../types';

interface LiveSessionsViewProps {
  sessions: TestSession[];
  activeSessionId: string | null;
  onSelectSession: (id: string) => void;
  token: string | null;
  demoMode: boolean;
  onControlSession: (sessionId: string, cmd: 'pause' | 'resume' | 'stop') => Promise<void>;
  onRefreshSessions: () => Promise<void>;
  onOpenReport: (sessionId: string) => void;
  onNavigate: (nav: NavSectionId) => void;
}

export const LiveSessionsView: React.FC<LiveSessionsViewProps> = ({
  sessions,
  activeSessionId,
  onSelectSession,
  token,
  demoMode,
  onControlSession,
  onRefreshSessions,
  onOpenReport,
  onNavigate,
}) => {
  const currentId = activeSessionId || sessions[0]?.id || null;
  const [session, setSession] = useState<TestSession | null>(null);
  const [cases, setCases] = useState<TestCaseRecord[]>([]);
  const [events, setEvents] = useState<SessionEventRecord[]>([]);
  const [screenshots, setScreenshots] = useState<ScreenshotRecord[]>([]);
  const [activeInMemory, setActiveInMemory] = useState(false);

  const [rightTab, setRightTab] = useState<'screenshot' | 'logs' | 'cases' | 'android_suite'>('screenshot');
  const [selectedShotIdx, setSelectedShotIdx] = useState<number>(0);
  const [sseConnected, setSseConnected] = useState(false);
  const [copiedYaml, setCopiedYaml] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const loadSessionDetail = async (id: string) => {
    if (demoMode) {
      const demoSess = sessions.find((s) => s.id === id) || null;
      setSession(demoSess);
      setCases(DEMO_TEST_CASES[id] || []);
      setEvents(DEMO_EVENTS[id] || []);
      const shots = DEMO_SCREENSHOTS[id] || [];
      setScreenshots(shots);
      setSelectedShotIdx(Math.max(0, shots.length - 1));
      setActiveInMemory(false);
      return;
    }

    if (!token) return;
    const res = await fetch(`/api/sessions/${id}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = (await res.json()) as {
      session: TestSession;
      cases: TestCaseRecord[];
      events: SessionEventRecord[];
      screenshots: ScreenshotRecord[];
      activeInMemory: boolean;
    };
    setSession(data.session);
    setCases(data.cases);
    setEvents(data.events);
    setScreenshots(data.screenshots);
    setSelectedShotIdx(Math.max(0, data.screenshots.length - 1));
    setActiveInMemory(data.activeInMemory);
  };

  useEffect(() => {
    if (!currentId) {
      setSession(null);
      setCases([]);
      setEvents([]);
      setScreenshots([]);
      return;
    }
    loadSessionDetail(currentId);
  }, [currentId, demoMode, token]);

  // Subscribe to real SSE stream via fetch with Bearer header while session is running/queued/planning/paused
  useEffect(() => {
    if (demoMode || !currentId || !token) return;
    const isLiveStatus =
      session && ['queued', 'planning', 'running', 'paused'].includes(session.status);
    if (!isLiveStatus) {
      setSseConnected(false);
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;

    (async () => {
      try {
        const response = await fetch(`/api/sessions/${currentId}/stream`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        if (!response.ok || !response.body) return;
        setSseConnected(true);

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            if (!frame.trim() || frame.startsWith(':')) continue;
            const lines = frame.split('\n');
            let eventName = 'message';
            let dataStr = '';
            for (const line of lines) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
            }
            if (!dataStr) continue;

            try {
              const payload = JSON.parse(dataStr);
              if (eventName === 'session_event') {
                const evt = payload as SessionEventRecord;
                setEvents((prev) => (prev.some((e) => e.id === evt.id) ? prev : [...prev, evt]));
                if (
                  evt.event_type === 'screenshot' ||
                  evt.event_type === 'plan_ready' ||
                  evt.event_type === 'case_start' ||
                  evt.event_type === 'case_complete' ||
                  evt.event_type === 'session_finished' ||
                  evt.event_type === 'session_error'
                ) {
                  await loadSessionDetail(currentId);
                  if (evt.event_type === 'session_finished' || evt.event_type === 'session_error') {
                    await onRefreshSessions();
                  }
                }
              } else if (eventName === 'summary') {
                setSession((prev) => (prev ? { ...prev, summary: payload } : prev));
              }
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      } catch {
        // aborted or disconnected
      } finally {
        setSseConnected(false);
      }
    })();

    return () => {
      controller.abort();
      setSseConnected(false);
    };
  }, [currentId, session?.status, demoMode, token]);

  const handleControl = async (cmd: 'pause' | 'resume' | 'stop') => {
    if (!session) return;
    setControlError(null);
    try {
      await onControlSession(session.id, cmd);
      await loadSessionDetail(session.id);
      await onRefreshSessions();
    } catch (err) {
      setControlError(err instanceof Error ? err.message : 'Control command failed.');
    }
  };

  if (sessions.length === 0) {
    return (
      <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-10 text-center space-y-3">
        <Activity className="w-6 h-6 text-slate-500 mx-auto" />
        <h2 className="font-display text-lg font-semibold text-slate-100">No Test Sessions Yet</h2>
        <p className="text-xs text-slate-400 max-w-md mx-auto">
          Launch an autonomous Web test session or stage an Android APK to monitor real-time agent reasoning, screenshots, and logs.
        </p>
        <button
          type="button"
          onClick={() => onNavigate('new-test')}
          className="mt-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg"
        >
          Start New Test
        </button>
      </div>
    );
  }

  const activeShot = screenshots[selectedShotIdx] || screenshots[screenshots.length - 1] || null;
  const isLive = session && ['queued', 'planning', 'running', 'paused'].includes(session.status);

  return (
    <div className="space-y-5">
      {/* Header & Session Picker */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Live Testing Session</h1>
          <p className="text-xs text-slate-400 mt-1">
            {demoMode
              ? DEMO_BANNER_LABEL
              : 'Real-time Server-Sent Events stream from Playwright & Gemini orchestration.'}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <select
            value={currentId || ''}
            onChange={(e) => onSelectSession(e.target.value)}
            className="bg-[#0D1322] border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 max-w-xs truncate focus:outline-none focus:border-blue-500"
          >
            {sessions.map((s) => (
              <option key={s.id} value={s.id}>
                {s.project_name || 'Project'} · {s.platform.toUpperCase()} · {s.status} ({s.id.slice(0, 8)})
              </option>
            ))}
          </select>

          {session && (
            <button
              type="button"
              onClick={() => onOpenReport(session.id)}
              className="flex items-center gap-1.5 px-3 py-2 bg-[#0D1322] hover:bg-[#111A2E] border border-slate-800 rounded-lg text-xs text-slate-200 whitespace-nowrap"
            >
              <FileBarChart2 className="w-3.5 h-3.5 text-blue-400" />
              <span>View Report</span>
            </button>
          )}
        </div>
      </div>

      {session && (
        <>
          {/* Session Metadata & Real Controls */}
          <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <span className="font-mono text-slate-400">Session {session.id.slice(0, 12)}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-slate-200">{session.project_name}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono text-cyan-400">
                    {session.platform === 'web' ? 'Playwright Chromium' : 'Android Runner API'}
                  </span>
                  {sseConnected && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1.5 text-emerald-400">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                        SSE Live
                      </span>
                    </>
                  )}
                </div>
                <div className="text-sm font-mono text-slate-100 truncate">{session.target}</div>
              </div>

              {/* Control Buttons */}
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {!demoMode && isLive && activeInMemory && (
                  <>
                    {session.status === 'paused' ? (
                      <button
                        type="button"
                        onClick={() => handleControl('resume')}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg"
                      >
                        <Play className="w-3.5 h-3.5" />
                        <span>Resume</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleControl('pause')}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 text-slate-200 text-xs font-medium rounded-lg"
                      >
                        <Pause className="w-3.5 h-3.5" />
                        <span>Pause</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleControl('stop')}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-red-600/80 hover:bg-red-600 text-white text-xs font-medium rounded-lg"
                    >
                      <Square className="w-3.5 h-3.5" />
                      <span>Stop</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  onClick={() => setRightTab('logs')}
                  className="px-3 py-1.5 bg-[#070B14] border border-slate-800 hover:border-slate-700 text-xs text-slate-300 rounded-lg"
                >
                  View Logs
                </button>
                <button
                  type="button"
                  onClick={() => setRightTab('screenshot')}
                  className="px-3 py-1.5 bg-[#070B14] border border-slate-800 hover:border-slate-700 text-xs text-slate-300 rounded-lg"
                >
                  View Screenshot
                </button>
              </div>
            </div>

            {controlError && (
              <div className="p-2.5 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
                {controlError}
              </div>
            )}

            {/* Progress & Counters */}
            <div className="space-y-2 pt-2 border-t border-slate-800/70">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="text-slate-300 truncate">
                  <span className="text-slate-500">Agent Activity: </span>
                  {session.summary?.current_activity || session.status}
                  {session.summary?.current_test_case ? ` — ${session.summary.current_test_case}` : ''}
                </div>
                <div className="font-mono tabular-nums text-slate-400">
                  {session.summary?.progress_pct ?? 0}%
                </div>
              </div>
              <div className="w-full h-1.5 bg-[#070B14] rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${
                    session.status === 'failed'
                      ? 'bg-red-500'
                      : session.status === 'awaiting_runner'
                      ? 'bg-amber-500'
                      : 'bg-blue-500'
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, session.summary?.progress_pct ?? 0))}%` }}
                />
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 pt-2 text-xs">
                <div>
                  <span className="text-slate-500">Status: </span>
                  <span className="font-mono text-slate-200 uppercase">{session.status}</span>
                </div>
                <div>
                  <span className="text-slate-500">Passed: </span>
                  <span className="font-mono tabular-nums text-emerald-400">{session.summary?.passed ?? 0}</span>
                </div>
                <div>
                  <span className="text-slate-500">Failed: </span>
                  <span className="font-mono tabular-nums text-red-400">{session.summary?.failed ?? 0}</span>
                </div>
                <div>
                  <span className="text-slate-500">Needs Review: </span>
                  <span className="font-mono tabular-nums text-amber-400">
                    {(session.summary?.inconclusive ?? 0) + (session.summary?.suspected_issues ?? 0)}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500">Duration: </span>
                  <span className="font-mono tabular-nums text-slate-300">
                    {((session.summary?.duration_ms ?? 0) / 1000).toFixed(1)}s
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Two-Column Workbench: Event Timeline + Viewport/Logs/Cases */}
          <div className="grid grid-cols-1 lg:grid-cols-5 gap-5">
            {/* Event Timeline (2 cols) */}
            <div className="lg:col-span-2 bg-[#0D1322] border border-slate-800/90 rounded-xl flex flex-col max-h-[560px]">
              <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-200">Execution Timeline</span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">{events.length} events</span>
              </div>
              <div className="flex-1 overflow-y-auto p-4 space-y-3">
                {events.length === 0 ? (
                  <div className="text-xs text-slate-500 py-6 text-center">Waiting for execution events...</div>
                ) : (
                  events.map((ev) => (
                    <div key={ev.id} className="text-xs pb-3 border-b border-slate-800/60 last:border-b-0">
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-500">
                        <span className="text-blue-400 uppercase">#{ev.seq} · {ev.phase}</span>
                        <span>{new Date(ev.created_at).toLocaleTimeString()}</span>
                      </div>
                      <div className="text-slate-200 mt-1 leading-relaxed">{ev.message}</div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Right Inspector (3 cols) */}
            <div className="lg:col-span-3 bg-[#0D1322] border border-slate-800/90 rounded-xl flex flex-col max-h-[560px]">
              <div className="px-4 py-2.5 border-b border-slate-800/80 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1 p-0.5 bg-[#070B14] border border-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setRightTab('screenshot')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      rightTab === 'screenshot' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Screenshots ({screenshots.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab('cases')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      rightTab === 'cases' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Test Cases ({cases.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setRightTab('logs')}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      rightTab === 'logs' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Raw Logs
                  </button>
                  {session.platform === 'android' && (session.plan?.apk_manifest || session.plan?.maestro_yaml) && (
                    <button
                      type="button"
                      onClick={() => setRightTab('android_suite')}
                      className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                        rightTab === 'android_suite' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      APK & Maestro
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4">
                {rightTab === 'screenshot' && (
                  <div className="space-y-3">
                    {activeShot ? (
                      <>
                        <div className="text-xs text-slate-300 flex items-center justify-between">
                          <span className="truncate">{activeShot.caption}</span>
                          <span className="text-[11px] font-mono text-slate-500">
                            {new Date(activeShot.created_at).toLocaleTimeString()}
                          </span>
                        </div>
                        <AuthorizedImage
                          src={activeShot.url}
                          alt={activeShot.caption}
                          token={token}
                          isDemo={demoMode}
                          className="w-full max-h-[340px] object-contain rounded-lg border border-slate-800 bg-[#05080F]"
                        />
                        {screenshots.length > 1 && (
                          <div className="flex items-center gap-2 overflow-x-auto pb-1">
                            {screenshots.map((s, idx) => (
                              <button
                                key={s.id}
                                type="button"
                                onClick={() => setSelectedShotIdx(idx)}
                                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-mono border shrink-0 ${
                                  idx === selectedShotIdx
                                    ? 'bg-blue-600/20 border-blue-500 text-blue-300'
                                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                                }`}
                              >
                                Frame {idx + 1}
                              </button>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <div className="py-16 text-center text-xs text-slate-500">
                        {session.status === 'awaiting_runner'
                          ? 'Android runner not connected — screenshots will appear once an external runner executes the staged APK.'
                          : 'No screenshots captured yet for this session.'}
                      </div>
                    )}
                  </div>
                )}

                {rightTab === 'cases' && (
                  <div className="space-y-3">
                    {cases.length === 0 ? (
                      <div className="py-12 text-center text-xs text-slate-500">
                        No structured test cases generated yet.
                      </div>
                    ) : (
                      cases.map((tc) => (
                        <div key={tc.id} className="p-3.5 rounded-lg bg-[#070B14] border border-slate-800/80 space-y-1.5">
                          <div className="flex items-start justify-between gap-3">
                            <div className="text-xs font-semibold text-slate-100">{tc.test_name}</div>
                            <span
                              className={`inline-flex items-center gap-1 text-[11px] font-mono shrink-0 ${
                                tc.status === 'passed'
                                  ? 'text-emerald-400'
                                  : tc.status === 'failed'
                                  ? 'text-red-400'
                                  : 'text-amber-400'
                              }`}
                            >
                              {tc.status === 'passed' ? (
                                <CheckCircle2 className="w-3 h-3" />
                              ) : tc.status === 'failed' ? (
                                <XCircle className="w-3 h-3" />
                              ) : (
                                <Clock className="w-3 h-3" />
                              )}
                              {tc.status.toUpperCase()}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-400">
                            Priority: {tc.priority} · Category: {tc.risk_category}
                          </div>
                          {tc.actual_result && (
                            <div className="text-xs text-slate-300 pt-1">{tc.actual_result}</div>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                )}

                {rightTab === 'logs' && (
                  <div className="bg-[#05080F] border border-slate-800 rounded-lg p-3 font-mono text-[11px] text-slate-300 space-y-1.5">
                    <div className="flex items-center gap-1.5 text-slate-500 pb-2 border-b border-slate-800/70">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>Execution Output Stream</span>
                    </div>
                    {events.map((ev) => (
                      <div key={ev.id} className="leading-relaxed">
                        <span className="text-slate-500">[{new Date(ev.created_at).toISOString()}]</span>{' '}
                        <span className="text-cyan-400">[{ev.phase.toUpperCase()}]</span> {ev.message}
                      </div>
                    ))}
                  </div>
                )}

                {rightTab === 'android_suite' && session.platform === 'android' && (
                  <div className="space-y-4 text-xs">
                    {session.plan?.apk_manifest && (
                      <div className="p-4 rounded-lg bg-[#070B14] border border-slate-800 space-y-2">
                        <div className="font-semibold text-slate-100">Extracted APK Manifest</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 font-mono text-[11px]">
                          <div>
                            <span className="text-slate-500">Package: </span>
                            <span className="text-cyan-400">{session.plan.apk_manifest.packageName}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Version: </span>
                            <span className="text-slate-200">{session.plan.apk_manifest.versionName}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Activities: </span>
                            <span className="text-slate-200">{session.plan.apk_manifest.activities?.length ?? 0}</span>
                          </div>
                          <div>
                            <span className="text-slate-500">Permissions: </span>
                            <span className="text-slate-200">{session.plan.apk_manifest.permissions?.length ?? 0}</span>
                          </div>
                        </div>
                        {session.plan.apk_manifest.permissions && session.plan.apk_manifest.permissions.length > 0 && (
                          <div className="pt-2 border-t border-slate-800/70">
                            <div className="text-slate-400 mb-1">Declared Permissions:</div>
                            <div className="font-mono text-[11px] text-slate-300 max-h-24 overflow-y-auto space-y-0.5">
                              {session.plan.apk_manifest.permissions.map((perm) => (
                                <div key={perm}>{perm}</div>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {session.plan?.maestro_yaml && (
                      <div className="p-4 rounded-lg bg-[#05080F] border border-slate-800 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-slate-100">Generated Maestro UI Test Flow</span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(session.plan?.maestro_yaml || '');
                                setCopiedYaml(true);
                                setTimeout(() => setCopiedYaml(false), 1800);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1 bg-[#0D1322] border border-slate-800 hover:border-slate-700 rounded text-[11px] text-slate-200"
                            >
                              <Copy className="w-3 h-3" />
                              <span>{copiedYaml ? 'Copied' : 'Copy YAML'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const blob = new Blob([session.plan?.maestro_yaml || ''], { type: 'text/yaml' });
                                const url = URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `${session.plan?.apk_manifest?.packageName || 'android'}-maestro.yaml`;
                                a.click();
                                URL.revokeObjectURL(url);
                              }}
                              className="flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-500 rounded text-[11px] text-white"
                            >
                              <Download className="w-3 h-3" />
                              <span>Download .yaml</span>
                            </button>
                          </div>
                        </div>
                        <pre className="font-mono text-[11px] text-slate-300 overflow-x-auto whitespace-pre-wrap">
                          {session.plan.maestro_yaml}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
