import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Cloud,
  FileSearch,
  Globe,
  Play,
  ShieldAlert,
  Smartphone,
  Terminal,
  Upload,
} from 'lucide-react';
import {
  AdbStatusInfo,
  AndroidRunner,
  CloudProviderItem,
  NavSectionId,
  Project,
} from '../types';

interface NewTestViewProps {
  projects: Project[];
  selectedProjectId: string;
  runners: AndroidRunner[];
  adb: AdbStatusInfo;
  cloudProviders: CloudProviderItem[];
  demoMode: boolean;
  token: string | null;
  prefilledTargetUrl?: string | null;
  onStartWebTest: (payload: {
    project_id: string;
    target_url: string;
    test_username?: string;
    instructions?: string;
    scopes: string[];
    max_execution_sec: number;
    browser: string;
    authorized_confirmed: boolean;
  }) => Promise<string>;
  onStageAndroidTest: (formData: FormData) => Promise<{
    sessionId: string;
    status: string;
    executionTarget: string;
  }>;
  onNavigate: (nav: NavSectionId) => void;
}

const WEB_SCOPES = [
  'Basic functionality',
  'UI interaction',
  'Navigation',
  'Form validation',
  'Responsive layout',
  'Error detection',
  'Edge-case exploration',
];

export const NewTestView: React.FC<NewTestViewProps> = ({
  projects,
  selectedProjectId,
  runners,
  adb,
  cloudProviders,
  demoMode,
  token,
  prefilledTargetUrl,
  onStartWebTest,
  onStageAndroidTest,
  onNavigate,
}) => {
  const activeProjects = projects.filter((p) => !p.archived);
  const [mode, setMode] = useState<'web' | 'android'>('web');
  const [projectId, setProjectId] = useState<string>('');
  const [launchingSandboxTarget, setLaunchingSandboxTarget] = useState(false);

  // Web fields
  const [targetUrl, setTargetUrl] = useState('');
  const [testUsername, setTestUsername] = useState('');
  const [webInstructions, setWebInstructions] = useState('');
  const [scopes, setScopes] = useState<string[]>([
    'Basic functionality',
    'UI interaction',
    'Form validation',
    'Error detection',
    'Edge-case exploration',
  ]);
  const [maxWebSec, setMaxWebSec] = useState(90);
  const [browser, setBrowser] = useState('chromium-headless');
  const [authorizedConfirmed, setAuthorizedConfirmed] = useState(false);

  // Android fields
  const [apkFile, setApkFile] = useState<File | null>(null);
  const [appDescription, setAppDescription] = useState('');
  const [androidInstructions, setAndroidInstructions] = useState('');
  const [executionTarget, setExecutionTarget] = useState<
    'static_only' | 'appetize' | 'browserstack' | 'adb'
  >('static_only');
  const [selectedCloudProviderId, setSelectedCloudProviderId] = useState('');
  const [selectedAdbSerial, setSelectedAdbSerial] = useState('');
  const [selectedRunnerId, setSelectedRunnerId] = useState('');
  const [maxAndroidSec, setMaxAndroidSec] = useState(120);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const appetizeProviders = cloudProviders.filter((c) => c.provider === 'appetize' && c.status === 'connected');
  const browserstackProviders = cloudProviders.filter((c) => c.provider === 'browserstack' && c.status === 'connected');
  const attachedAdbDevices = adb.devices.filter((d) => d.state === 'device');

  useEffect(() => {
    if (prefilledTargetUrl) {
      setTargetUrl(prefilledTargetUrl);
      setMode('web');
    }
  }, [prefilledTargetUrl]);

  useEffect(() => {
    const initialProj =
      selectedProjectId !== 'all'
        ? activeProjects.find((p) => p.id === selectedProjectId)
        : activeProjects[0];
    if (initialProj) {
      setProjectId(initialProj.id);
      if (initialProj.target_url && !targetUrl && !prefilledTargetUrl) {
        setTargetUrl(initialProj.target_url);
      }
      if (initialProj.default_config?.scopes?.length) {
        setScopes(initialProj.default_config.scopes);
      }
    }
  }, [selectedProjectId, projects]);

  useEffect(() => {
    if (executionTarget === 'appetize') {
      setSelectedCloudProviderId(appetizeProviders[0]?.id || '');
    } else if (executionTarget === 'browserstack') {
      setSelectedCloudProviderId(browserstackProviders[0]?.id || '');
    } else {
      setSelectedCloudProviderId('');
    }
  }, [executionTarget, cloudProviders]);

  useEffect(() => {
    if (executionTarget === 'adb') {
      setSelectedAdbSerial(attachedAdbDevices[0]?.serial || '');
    }
  }, [executionTarget, adb]);

  const handleProjectChange = (newId: string) => {
    setProjectId(newId);
    const p = activeProjects.find((pr) => pr.id === newId);
    if (p?.target_url) setTargetUrl(p.target_url);
    if (p?.default_config?.scopes?.length) setScopes(p.default_config.scopes);
  };

  const toggleScope = (scope: string) => {
    setScopes((prev) => (prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope]));
  };

  const handleWebSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (demoMode) {
      setError('Cannot run live Playwright tests in Demo Mode. Switch to Live Workspace.');
      return;
    }
    if (!projectId) {
      setError('Create and select a project first.');
      return;
    }
    if (!authorizedConfirmed) {
      setError('You must confirm ownership or authorization before starting a test.');
      return;
    }
    let cleanTarget = targetUrl.trim();
    if (cleanTarget && !/^https?:\/\//i.test(cleanTarget)) {
      cleanTarget = `https://${cleanTarget}`;
      setTargetUrl(cleanTarget);
    }
    setSubmitting(true);
    try {
      await onStartWebTest({
        project_id: projectId,
        target_url: cleanTarget,
        test_username: testUsername.trim() || undefined,
        instructions: webInstructions.trim() || undefined,
        scopes,
        max_execution_sec: maxWebSec,
        browser,
        authorized_confirmed: authorizedConfirmed,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start web test session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApkChange = (file: File | null) => {
    setError(null);
    if (!file) {
      setApkFile(null);
      return;
    }
    if (!file.name.toLowerCase().endsWith('.apk')) {
      setError('Invalid file type. Only Android .apk packages are accepted.');
      setApkFile(null);
      return;
    }
    if (file.size > 100 * 1024 * 1024) {
      setError('APK exceeds 100 MB maximum limit.');
      setApkFile(null);
      return;
    }
    setApkFile(file);
  };

  const handleAndroidSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (demoMode) {
      setError('Cannot upload APKs in Demo Mode. Switch to Live Workspace.');
      return;
    }
    if (!projectId) {
      setError('Create and select a project first.');
      return;
    }
    if (!apkFile) {
      setError('Select a valid .apk file to upload.');
      return;
    }
    if ((executionTarget === 'appetize' || executionTarget === 'browserstack') && !selectedCloudProviderId) {
      setError(`Connect a ${executionTarget === 'appetize' ? 'Appetize.io' : 'BrowserStack'} account in Integrations first.`);
      return;
    }
    if (executionTarget === 'adb' && !selectedAdbSerial) {
      setError('Attach a remote ADB device in Integrations first.');
      return;
    }

    setSubmitting(true);
    try {
      const formData = new FormData();
      formData.append('project_id', projectId);
      formData.append('app_description', appDescription);
      formData.append('instructions', androidInstructions);
      formData.append('execution_target', executionTarget);
      if (selectedCloudProviderId) formData.append('cloud_provider_id', selectedCloudProviderId);
      if (selectedAdbSerial) formData.append('adb_serial', selectedAdbSerial);
      if (selectedRunnerId) formData.append('runner_id', selectedRunnerId);
      formData.append('max_execution_sec', String(maxAndroidSec));
      formData.append('apk', apkFile);

      await onStageAndroidTest(formData);
      setApkFile(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Android test session.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">New Autonomous Test</h1>
        <p className="text-sm text-slate-400 mt-1">
          Configure target scope, authorization, and launch AI-orchestrated execution.
        </p>
      </div>

      {/* Mode Switch */}
      <div className="inline-flex items-center gap-1 p-1 bg-[#0D1322] border border-slate-800 rounded-xl">
        <button
          type="button"
          onClick={() => {
            setMode('web');
            setError(null);
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
            mode === 'web' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Globe className="w-3.5 h-3.5" />
          <span>Web Application Testing</span>
        </button>

        <button
          type="button"
          onClick={() => {
            setMode('android');
            setError(null);
          }}
          className={`flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
            mode === 'android' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-slate-100'
          }`}
        >
          <Smartphone className="w-3.5 h-3.5" />
          <span>Android Application Testing</span>
        </button>
      </div>

      {activeProjects.length === 0 && !demoMode && (
        <div className="bg-[#0D1322] border border-amber-700/40 rounded-xl p-4 flex items-center justify-between gap-4">
          <div className="text-xs text-amber-200">
            Create a project before launching a test session.
          </div>
          <button
            type="button"
            onClick={() => onNavigate('projects')}
            className="px-3 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            Go to Projects
          </button>
        </div>
      )}

      {error && (
        <div className="p-3.5 rounded-xl bg-red-950/40 border border-red-900/60 text-xs text-red-300 flex items-start gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {mode === 'web' ? (
        <form onSubmit={handleWebSubmit} className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Project</label>
              <select
                required
                value={projectId}
                onChange={(e) => handleProjectChange(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="">Select project...</option>
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label className="block text-xs font-medium text-slate-300">Website URL</label>
                {!demoMode && token && (
                  <button
                    type="button"
                    disabled={launchingSandboxTarget}
                    onClick={async () => {
                      setLaunchingSandboxTarget(true);
                      setError(null);
                      try {
                        const res = await fetch('/api/agent/sandbox/template', {
                          method: 'POST',
                          headers: {
                            Authorization: `Bearer ${token}`,
                            'Content-Type': 'application/json',
                          },
                          body: JSON.stringify({ templateId: 'buggy-shop', autoStart: true }),
                        });
                        const data = await res.json();
                        if (!res.ok) throw new Error(data.error || 'Could not start sandbox target');
                        if (data.server?.url) setTargetUrl(data.server.url);
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Sandbox launch failed');
                      } finally {
                        setLaunchingSandboxTarget(false);
                      }
                    }}
                    className="text-[11px] text-cyan-400 hover:text-cyan-300"
                  >
                    {launchingSandboxTarget ? 'Starting Sandbox App...' : 'Use Built-in Buggy Practice App'}
                  </button>
                )}
              </div>
              <input
                type="text"
                required
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://example.com"
                className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Optional Test Username</label>
              <input
                type="text"
                value={testUsername}
                onChange={(e) => setTestUsername(e.target.value)}
                placeholder="qa-sandbox@example.com"
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Max Execution Time</label>
              <select
                value={maxWebSec}
                onChange={(e) => setMaxWebSec(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value={45}>45 seconds</option>
                <option value={90}>90 seconds</option>
                <option value={120}>120 seconds</option>
                <option value={180}>180 seconds</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Browser Engine</label>
              <select
                value={browser}
                onChange={(e) => setBrowser(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="chromium-headless">Chromium Headless (Playwright)</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">Testing Scope</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2">
              {WEB_SCOPES.map((sc) => {
                const active = scopes.includes(sc);
                return (
                  <button
                    key={sc}
                    type="button"
                    onClick={() => toggleScope(sc)}
                    className={`px-3 py-2 text-xs text-left rounded-lg border transition-colors ${
                      active
                        ? 'bg-blue-600/15 border-blue-500/50 text-blue-300 font-medium'
                        : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {sc}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">
              Optional Testing Instructions
            </label>
            <textarea
              rows={3}
              value={webInstructions}
              onChange={(e) => setWebInstructions(e.target.value)}
              placeholder="Focus on sign-up form validation, empty-state handling, and mobile viewport overflow."
              className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
            />
          </div>

          {/* Mandatory Authorization Checkbox */}
          <div className="p-4 rounded-lg bg-[#070B14] border border-slate-800">
            <label className="flex items-start gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={authorizedConfirmed}
                onChange={(e) => setAuthorizedConfirmed(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-slate-700 bg-[#0D1322] text-blue-600 focus:ring-blue-500"
              />
              <div>
                <div className="text-xs font-medium text-slate-100">
                  I own this application or have permission to test it.
                </div>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  Tests execute inside an isolated Playwright context with SSRF protection blocking localhost, private IPs, and real payment endpoints.
                </div>
              </div>
            </label>
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="submit"
              disabled={submitting || !authorizedConfirmed || demoMode}
              className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{submitting ? 'Starting Isolated Browser...' : 'Start Autonomous Web Test'}</span>
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleAndroidSubmit} className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-5">
          {/* Honest Infrastructure Readiness Banner */}
          <div className="p-4 rounded-lg border border-slate-800 bg-[#070B14] text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="font-medium text-slate-100 flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>
                  APK Manifest Audit & Maestro Generator Ready · ADB {adb.installed ? `v${adb.version}` : 'Unavailable'} ·{' '}
                  {cloudProviders.length} Cloud Provider(s) · {attachedAdbDevices.length} Remote ADB Device(s)
                </span>
              </div>
              <p className="text-slate-400 leading-relaxed">
                Every APK undergoes real binary manifest security inspection and Gemini test planning on this server. For live device UI testing without bloating the container, target <strong className="text-slate-200">Appetize.io</strong>, <strong className="text-slate-200">BrowserStack</strong>, or a <strong className="text-slate-200">Remote ADB</strong> device.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('integrations')}
              className="px-3 py-1.5 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 rounded-lg text-xs text-slate-200 whitespace-nowrap shrink-0 self-start"
            >
              Manage Runners
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Project</label>
              <select
                required
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value="">Select project...</option>
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Max Execution Time</label>
              <select
                value={maxAndroidSec}
                onChange={(e) => setMaxAndroidSec(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
              >
                <option value={60}>60 seconds</option>
                <option value={120}>120 seconds</option>
                <option value={180}>180 seconds</option>
                <option value={300}>300 seconds</option>
              </select>
            </div>
          </div>

          {/* Execution Engine Target */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-2">Android Execution Target</label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => setExecutionTarget('static_only')}
                className={`p-3.5 text-left rounded-lg border transition-colors ${
                  executionTarget === 'static_only'
                    ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold">
                  <FileSearch className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Server APK Audit + Maestro Suite</span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Instant binary manifest audit, vulnerability scan, & downloadable Maestro YAML.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExecutionTarget('appetize')}
                className={`p-3.5 text-left rounded-lg border transition-colors ${
                  executionTarget === 'appetize'
                    ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-2">
                    <Cloud className="w-3.5 h-3.5 text-blue-400" />
                    <span>Appetize.io Cloud Emulator</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {appetizeProviders.length} ready
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Uploads APK to Appetize Pixel emulator & runs Playwright + Gemini visual inspection.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExecutionTarget('adb')}
                className={`p-3.5 text-left rounded-lg border transition-colors ${
                  executionTarget === 'adb'
                    ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Remote ADB Device Loop</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {attachedAdbDevices.length} attached
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Installs & launches APK over ADB TCP, captures screenshots & logcat errors.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setExecutionTarget('browserstack')}
                className={`p-3.5 text-left rounded-lg border transition-colors ${
                  executionTarget === 'browserstack'
                    ? 'bg-blue-600/15 border-blue-500/60 text-slate-100'
                    : 'bg-[#070B14] border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2 text-xs font-semibold">
                  <span className="flex items-center gap-2">
                    <Cloud className="w-3.5 h-3.5 text-amber-400" />
                    <span>BrowserStack App Automate</span>
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {browserstackProviders.length} ready
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 mt-1">
                  Uploads APK to BrowserStack real-device cloud & returns bs:// artifact reference.
                </div>
              </button>
            </div>
          </div>

          {/* Target-specific credential/device selector */}
          {executionTarget === 'appetize' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Appetize.io Account</label>
              {appetizeProviders.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-950/20 border border-amber-800/40 text-xs text-amber-200 flex items-center justify-between gap-3">
                  <span>No Appetize.io API key connected yet.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('integrations')}
                    className="px-2.5 py-1 bg-[#111A2E] border border-slate-700 rounded text-slate-100"
                  >
                    Connect Appetize.io
                  </button>
                </div>
              ) : (
                <select
                  value={selectedCloudProviderId}
                  onChange={(e) => setSelectedCloudProviderId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
                >
                  {appetizeProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} ({p.hint})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {executionTarget === 'browserstack' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">BrowserStack Account</label>
              {browserstackProviders.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-950/20 border border-amber-800/40 text-xs text-amber-200 flex items-center justify-between gap-3">
                  <span>No BrowserStack credentials connected yet.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('integrations')}
                    className="px-2.5 py-1 bg-[#111A2E] border border-slate-700 rounded text-slate-100"
                  >
                    Connect BrowserStack
                  </button>
                </div>
              ) : (
                <select
                  value={selectedCloudProviderId}
                  onChange={(e) => setSelectedCloudProviderId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
                >
                  {browserstackProviders.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label} ({p.hint})
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {executionTarget === 'adb' && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Attached ADB Device</label>
              {attachedAdbDevices.length === 0 ? (
                <div className="p-3 rounded-lg bg-amber-950/20 border border-amber-800/40 text-xs text-amber-200 flex items-center justify-between gap-3">
                  <span>No remote ADB device attached right now.</span>
                  <button
                    type="button"
                    onClick={() => onNavigate('integrations')}
                    className="px-2.5 py-1 bg-[#111A2E] border border-slate-700 rounded text-slate-100"
                  >
                    Attach via adb connect
                  </button>
                </div>
              ) : (
                <select
                  value={selectedAdbSerial}
                  onChange={(e) => setSelectedAdbSerial(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
                >
                  {attachedAdbDevices.map((d) => (
                    <option key={d.serial} value={d.serial}>
                      {d.serial} {d.model ? `(${d.model})` : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>
          )}

          {runners.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1.5">Optional Webhook Runner Reference</label>
              <select
                value={selectedRunnerId}
                onChange={(e) => setSelectedRunnerId(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
              >
                <option value="">None</option>
                {runners.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name} ({r.status})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* APK Dropzone */}
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Android APK Package (.apk, max 100 MB)</label>
            <label className="flex flex-col items-center justify-center border border-dashed border-slate-700 hover:border-blue-500/60 bg-[#070B14] rounded-xl p-6 cursor-pointer transition-colors">
              <Upload className="w-5 h-5 text-slate-400 mb-2" />
              <span className="text-xs font-medium text-slate-200">
                {apkFile ? `${apkFile.name} (${(apkFile.size / (1024 * 1024)).toFixed(2)} MB)` : 'Choose .apk file for manifest audit & execution'}
              </span>
              <span className="text-[11px] text-slate-500 mt-1">
                Validated for .apk extension and ZIP magic header · Stored in isolated temporary storage
              </span>
              <input
                type="file"
                accept=".apk"
                className="hidden"
                onChange={(e) => handleApkChange(e.target.files?.[0] || null)}
              />
            </label>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">App Description</label>
            <input
              type="text"
              value={appDescription}
              onChange={(e) => setAppDescription(e.target.value)}
              placeholder="Fintech mobile wallet with biometric login and transfer flows"
              className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Optional Testing Instructions</label>
            <textarea
              rows={2}
              value={androidInstructions}
              onChange={(e) => setAndroidInstructions(e.target.value)}
              placeholder="Verify onboarding screens, permission dialogs, and offline error states."
              className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={submitting || !apkFile || demoMode}
              className="flex items-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg transition-colors"
            >
              <Play className="w-3.5 h-3.5" />
              <span>
                {submitting
                  ? 'Inspecting APK & Launching...'
                  : executionTarget === 'static_only'
                  ? 'Analyze APK & Generate Test Suite'
                  : 'Launch Autonomous Android Test'}
              </span>
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
