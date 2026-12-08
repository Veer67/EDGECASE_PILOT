import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { createApiClient } from './api/client';
import { AuthGate } from './components/AuthGate';
import { WorkspaceShell } from './components/WorkspaceShell';
import { DEMO_BUGS, DEMO_PROJECTS, DEMO_SESSIONS } from './data/demoData';
import {
  AdbStatusInfo,
  AndroidRunner,
  AuditLogEntry,
  BugFinding,
  BugStatus,
  CloudProviderItem,
  IntegrationStatusItem,
  NavSectionId,
  PlatformType,
  Project,
  TestSession,
  UserProfile,
  WorkspaceSettings,
} from './types';

// Lazy-load primary and secondary views for fast initial load
const OverviewView = lazy(() =>
  import('./views/OverviewView').then((m) => ({ default: m.OverviewView }))
);
const ProjectsView = lazy(() =>
  import('./views/ProjectsView').then((m) => ({ default: m.ProjectsView }))
);
const NewTestView = lazy(() =>
  import('./views/NewTestView').then((m) => ({ default: m.NewTestView }))
);
const LiveSessionsView = lazy(() =>
  import('./views/LiveSessionsView').then((m) => ({ default: m.LiveSessionsView }))
);
const TestReportsView = lazy(() =>
  import('./views/TestReportsView').then((m) => ({ default: m.TestReportsView }))
);
const BugExplorerView = lazy(() =>
  import('./views/BugExplorerView').then((m) => ({ default: m.BugExplorerView }))
);
const TestHistoryView = lazy(() =>
  import('./views/TestHistoryView').then((m) => ({ default: m.TestHistoryView }))
);
const AIAgentView = lazy(() =>
  import('./views/AIAgentView').then((m) => ({ default: m.AIAgentView }))
);
const IntegrationsView = lazy(() =>
  import('./views/IntegrationsView').then((m) => ({ default: m.IntegrationsView }))
);
const SecurityCenterView = lazy(() =>
  import('./views/SecurityCenterView').then((m) => ({ default: m.SecurityCenterView }))
);
const SettingsView = lazy(() =>
  import('./views/SettingsView').then((m) => ({ default: m.SettingsView }))
);

const DEFAULT_SETTINGS: WorkspaceSettings = {
  ai_model: 'gemini-4-hydrogen',
  max_execution_sec: 90,
  browser_headless: true,
  browser_viewport: '1440x900',
  retention_hours: 24,
  notifications: {
    session_completed: true,
    critical_bug_found: true,
    security_alert: true,
  },
};

export default function App() {
  // Token held strictly in React state memory
  const [authToken, setAuthToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [demoMode, setDemoMode] = useState(false);

  const [activeNav, setActiveNav] = useState<NavSectionId>('overview');
  const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [prefilledTargetUrl, setPrefilledTargetUrl] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Live workspace data
  const [overviewStats, setOverviewStats] = useState({
    totalProjects: 0,
    totalSessions: 0,
    testsPassed: 0,
    testsFailed: 0,
    issuesRequiringReview: 0,
  });
  const [projects, setProjects] = useState<Project[]>([]);
  const [sessions, setSessions] = useState<TestSession[]>([]);
  const [bugs, setBugs] = useState<BugFinding[]>([]);
  const [timeline, setTimeline] = useState<AuditLogEntry[]>([]);
  const [integrations, setIntegrations] = useState<IntegrationStatusItem[]>([]);
  const [runners, setRunners] = useState<AndroidRunner[]>([]);
  const [adbStatus, setAdbStatus] = useState<AdbStatusInfo>({
    installed: false,
    version: null,
    devices: [],
  });
  const [cloudProviders, setCloudProviders] = useState<CloudProviderItem[]>([]);
  const [settings, setSettings] = useState<WorkspaceSettings>(DEFAULT_SETTINGS);

  const api = useMemo(() => createApiClient(() => authToken), [authToken]);

  const loadWorkspaceData = useCallback(async () => {
    if (demoMode || !authToken) return;

    const [ov, projRes, sessRes, bugRes, intRes, setRes] = await Promise.all([
      api.request<{
        stats: typeof overviewStats;
        timeline: AuditLogEntry[];
      }>('/api/overview'),
      api.request<{ projects: Project[] }>('/api/projects'),
      api.request<{ sessions: TestSession[] }>('/api/sessions'),
      api.request<{ bugs: BugFinding[] }>('/api/bugs'),
      api.request<{
        items: IntegrationStatusItem[];
        runners: AndroidRunner[];
        adb: AdbStatusInfo;
        cloudProviders: CloudProviderItem[];
      }>('/api/integrations/status'),
      api.request<{ settings: WorkspaceSettings }>('/api/settings'),
    ]);

    setOverviewStats(ov.stats);
    setTimeline(ov.timeline);
    setProjects(projRes.projects);
    setSessions(sessRes.sessions);
    setBugs(bugRes.bugs);
    setIntegrations(intRes.items);
    setRunners(intRes.runners);
    setAdbStatus(intRes.adb || { installed: false, version: null, devices: [] });
    setCloudProviders(intRes.cloudProviders || []);
    setSettings(setRes.settings);
  }, [api, authToken, demoMode]);

  useEffect(() => {
    if (authToken && !demoMode) {
      loadWorkspaceData().catch((err) => {
        console.error('Failed to load workspace data:', err);
      });
    }
  }, [authToken, demoMode, loadWorkspaceData]);

  // Determine effective data (strictly isolated Demo Mode vs Real Workspace)
  const effectiveProjects = demoMode ? DEMO_PROJECTS : projects;
  const effectiveSessions = demoMode ? DEMO_SESSIONS : sessions;
  const effectiveBugs = demoMode ? DEMO_BUGS : bugs;
  const effectiveTimeline = demoMode ? [] : timeline;
  const effectiveStats = demoMode
    ? {
        totalProjects: DEMO_PROJECTS.length,
        totalSessions: DEMO_SESSIONS.length,
        testsPassed: 2,
        testsFailed: 1,
        issuesRequiringReview: 2,
      }
    : overviewStats;

  const effectiveIntegrations: IntegrationStatusItem[] = demoMode
    ? [
        { id: 'gemini', name: 'Gemini AI Orchestrator', status: 'not_configured', detail: 'Sample preview mode (not connected)' },
        { id: 'playwright', name: 'Playwright Web Runner', status: 'not_configured', detail: 'Sample preview mode' },
        { id: 'android_runner', name: 'Android Automation Runner', status: 'not_configured', detail: 'Sample preview mode' },
        { id: 'database', name: 'SQLite Persistent Store', status: 'connected', detail: 'Local database inactive during Demo Mode' },
        { id: 'report_exporter', name: 'Report Exporter (JSON / HTML)', status: 'connected', detail: 'Sample JSON export available' },
      ]
    : integrations;

  const notifications = useMemo(() => {
    if (demoMode) {
      return [
        {
          id: 'demo-n1',
          title: 'Demo Mode Active',
          detail: 'Viewing sample projects and findings. Switch to Live Workspace for real Playwright testing.',
          time: 'Sample',
        },
      ];
    }
    return timeline.slice(0, 5).map((t) => ({
      id: t.id,
      title: t.action.replace(/_/g, ' '),
      detail: `${t.resource_type}${t.severity === 'security' ? ' (security event)' : ''}`,
      time: new Date(t.created_at).toLocaleTimeString(),
    }));
  }, [demoMode, timeline]);

  if (!authToken && !demoMode) {
    return (
      <AuthGate
        onAuthenticated={(token, authedUser) => {
          setAuthToken(token);
          setUser(authedUser);
          setDemoMode(false);
        }}
        onEnterDemoMode={() => {
          setDemoMode(true);
          setActiveNav('overview');
        }}
      />
    );
  }

  return (
    <WorkspaceShell
      activeNav={activeNav}
      onSelectNav={setActiveNav}
      projects={effectiveProjects}
      selectedProjectId={selectedProjectId}
      onSelectProject={setSelectedProjectId}
      searchQuery={searchQuery}
      onSearchChange={setSearchQuery}
      user={user}
      demoMode={demoMode}
      onToggleDemoMode={() => {
        if (demoMode) {
          setDemoMode(false);
          setActiveSessionId(null);
          setSelectedProjectId('all');
        } else {
          setDemoMode(true);
          setActiveSessionId(DEMO_SESSIONS[0].id);
          setSelectedProjectId('all');
        }
      }}
      onSignOut={async () => {
        if (demoMode) {
          setDemoMode(false);
          return;
        }
        try {
          await api.request('/api/auth/logout', { method: 'POST' });
        } catch {
          // ignore
        }
        setAuthToken(null);
        setUser(null);
        setProjects([]);
        setSessions([]);
        setBugs([]);
      }}
      integrations={effectiveIntegrations}
      notifications={notifications}
    >
      <Suspense fallback={<div className="py-12 text-center text-xs text-slate-500">Loading workspace view...</div>}>
        {activeNav === 'overview' && (
          <OverviewView
            stats={effectiveStats}
            recentProjects={effectiveProjects.filter((p) => !p.archived).slice(0, 5)}
            recentBugs={effectiveBugs.slice(0, 5)}
            timeline={effectiveTimeline}
            integrations={effectiveIntegrations}
            demoMode={demoMode}
            onNavigate={setActiveNav}
            onSelectProjectAndNavigate={(pid, nav) => {
              setSelectedProjectId(pid);
              setActiveNav(nav);
            }}
          />
        )}

        {activeNav === 'projects' && (
          <ProjectsView
            projects={effectiveProjects}
            sessions={effectiveSessions}
            demoMode={demoMode}
            searchQuery={searchQuery}
            onCreateProject={async (payload: {
              name: string;
              description: string;
              platform_type: PlatformType;
              target_url: string;
              package_name: string;
              default_config: Record<string, unknown>;
            }) => {
              await api.request('/api/projects', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              await loadWorkspaceData();
            }}
            onUpdateProject={async (id, payload) => {
              await api.request(`/api/projects/${id}`, {
                method: 'PATCH',
                body: JSON.stringify(payload),
              });
              await loadWorkspaceData();
            }}
            onDeleteProject={async (id) => {
              await api.request(`/api/projects/${id}`, { method: 'DELETE' });
              if (selectedProjectId === id) setSelectedProjectId('all');
              await loadWorkspaceData();
            }}
            onLaunchTest={(pid) => {
              setSelectedProjectId(pid);
              setActiveNav('new-test');
            }}
            onNavigate={setActiveNav}
          />
        )}

        {activeNav === 'new-test' && (
          <NewTestView
            projects={effectiveProjects}
            selectedProjectId={selectedProjectId}
            runners={demoMode ? [] : runners}
            adb={demoMode ? { installed: false, version: null, devices: [] } : adbStatus}
            cloudProviders={demoMode ? [] : cloudProviders}
            demoMode={demoMode}
            token={authToken}
            prefilledTargetUrl={prefilledTargetUrl}
            onStartWebTest={async (payload) => {
              const res = await api.request<{ sessionId: string }>('/api/sessions/web', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              await loadWorkspaceData();
              setActiveSessionId(res.sessionId);
              setActiveNav('live-sessions');
              return res.sessionId;
            }}
            onStageAndroidTest={async (formData) => {
              const res = await api.request<{
                sessionId: string;
                status: string;
                executionTarget: string;
              }>('/api/sessions/android', {
                method: 'POST',
                body: formData,
              });
              await loadWorkspaceData();
              setActiveSessionId(res.sessionId);
              setActiveNav('live-sessions');
              return res;
            }}
            onNavigate={setActiveNav}
          />
        )}

        {activeNav === 'live-sessions' && (
          <LiveSessionsView
            sessions={effectiveSessions}
            activeSessionId={activeSessionId}
            onSelectSession={setActiveSessionId}
            token={authToken}
            demoMode={demoMode}
            onControlSession={async (sid, cmd) => {
              await api.request(`/api/sessions/${sid}/control`, {
                method: 'POST',
                body: JSON.stringify({ command: cmd }),
              });
            }}
            onRefreshSessions={loadWorkspaceData}
            onOpenReport={(sid) => {
              setActiveSessionId(sid);
              setActiveNav('test-reports');
            }}
            onNavigate={setActiveNav}
          />
        )}

        {activeNav === 'test-reports' && (
          <TestReportsView
            sessions={effectiveSessions}
            activeSessionId={activeSessionId}
            onSelectSession={setActiveSessionId}
            token={authToken}
            demoMode={demoMode}
            onDownloadReport={async (sid, format) => {
              await api.downloadWithAuth(
                `/api/reports/${sid}/download?format=${format}`,
                `edgecase-report-${sid.slice(0, 8)}.${format}`
              );
            }}
          />
        )}

        {activeNav === 'bug-explorer' && (
          <BugExplorerView
            bugs={effectiveBugs}
            token={authToken}
            demoMode={demoMode}
            searchQuery={searchQuery}
            selectedProjectId={selectedProjectId}
            onUpdateBugStatus={async (bugId, status: BugStatus) => {
              await api.request(`/api/bugs/${bugId}`, {
                method: 'PATCH',
                body: JSON.stringify({ status }),
              });
              await loadWorkspaceData();
            }}
          />
        )}

        {activeNav === 'test-history' && (
          <TestHistoryView
            sessions={effectiveSessions}
            selectedProjectId={selectedProjectId}
            searchQuery={searchQuery}
            demoMode={demoMode}
            onOpenLive={(sid) => {
              setActiveSessionId(sid);
              setActiveNav('live-sessions');
            }}
            onOpenReport={(sid) => {
              setActiveSessionId(sid);
              setActiveNav('test-reports');
            }}
            onDeleteSession={async (sid) => {
              await api.request(`/api/sessions/${sid}`, { method: 'DELETE' });
              if (activeSessionId === sid) setActiveSessionId(null);
              await loadWorkspaceData();
            }}
          />
        )}

        {activeNav === 'ai-agent' && (
          <AIAgentView
            settings={settings}
            integrations={effectiveIntegrations}
            sessions={effectiveSessions}
            token={authToken}
            demoMode={demoMode}
            onStartFullQaOnUrl={(url) => {
              setPrefilledTargetUrl(url);
              setActiveNav('new-test');
            }}
          />
        )}

        {activeNav === 'integrations' && (
          <IntegrationsView
            integrations={effectiveIntegrations}
            runners={demoMode ? [] : runners}
            adb={demoMode ? { installed: false, version: null, devices: [] } : adbStatus}
            cloudProviders={demoMode ? [] : cloudProviders}
            demoMode={demoMode}
            onRefreshStatus={loadWorkspaceData}
            onRegisterRunner={async (payload) => {
              const res = await api.request<{ id: string; runnerToken: string }>(
                '/api/runners/register',
                {
                  method: 'POST',
                  body: JSON.stringify(payload),
                }
              );
              await loadWorkspaceData();
              return res;
            }}
            onProbeRunner={async (id) => {
              const res = await api.request<{ reachable: boolean; status: string; message: string }>(
                `/api/runners/${id}/probe`,
                { method: 'POST' }
              );
              await loadWorkspaceData();
              return res;
            }}
            onDeleteRunner={async (id) => {
              await api.request(`/api/runners/${id}`, { method: 'DELETE' });
              await loadWorkspaceData();
            }}
            onConnectAdb={async (endpoint) => {
              const res = await api.request<{ connected: boolean; serial?: string; message: string }>(
                '/api/runners/adb/connect',
                {
                  method: 'POST',
                  body: JSON.stringify({ endpoint }),
                }
              );
              await loadWorkspaceData();
              return res;
            }}
            onDisconnectAdb={async (serial) => {
              await api.request('/api/runners/adb/disconnect', {
                method: 'POST',
                body: JSON.stringify({ serial }),
              });
              await loadWorkspaceData();
            }}
            onAddCloudProvider={async (payload) => {
              await api.request('/api/cloud-providers', {
                method: 'POST',
                body: JSON.stringify(payload),
              });
              await loadWorkspaceData();
            }}
            onDeleteCloudProvider={async (id) => {
              await api.request(`/api/cloud-providers/${id}`, { method: 'DELETE' });
              await loadWorkspaceData();
            }}
          />
        )}

        {activeNav === 'security-center' && (
          <SecurityCenterView token={authToken} demoMode={demoMode} />
        )}

        {activeNav === 'settings' && (
          <SettingsView
            settings={settings}
            integrations={effectiveIntegrations}
            demoMode={demoMode}
            token={authToken}
            onSaveSettings={async (next) => {
              await api.request('/api/settings', {
                method: 'PUT',
                body: JSON.stringify(next),
              });
              await loadWorkspaceData();
            }}
          />
        )}
      </Suspense>
    </WorkspaceShell>
  );
}
