import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  Link2,
  Plus,
  RefreshCw,
  Smartphone,
  Terminal,
  Trash2,
  Unplug,
  XCircle,
} from 'lucide-react';
import {
  AdbStatusInfo,
  AndroidRunner,
  CloudProviderItem,
  IntegrationStatusItem,
} from '../types';

interface IntegrationsViewProps {
  integrations: IntegrationStatusItem[];
  runners: AndroidRunner[];
  adb: AdbStatusInfo;
  cloudProviders: CloudProviderItem[];
  demoMode: boolean;
  onRefreshStatus: () => Promise<void>;
  onRegisterRunner: (payload: {
    name: string;
    runner_url: string;
    device_model?: string;
    android_version?: string;
  }) => Promise<{ id: string; runnerToken: string }>;
  onProbeRunner: (id: string) => Promise<{ reachable: boolean; status: string; message: string }>;
  onDeleteRunner: (id: string) => Promise<void>;
  onConnectAdb: (endpoint: string) => Promise<{ connected: boolean; serial?: string; message: string }>;
  onDisconnectAdb: (serial: string) => Promise<void>;
  onAddCloudProvider: (payload: {
    provider: 'appetize' | 'browserstack';
    label: string;
    api_key?: string;
    username?: string;
    access_key?: string;
  }) => Promise<void>;
  onDeleteCloudProvider: (id: string) => Promise<void>;
}

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  integrations,
  runners,
  adb,
  cloudProviders,
  demoMode,
  onRefreshStatus,
  onRegisterRunner,
  onProbeRunner,
  onDeleteRunner,
  onConnectAdb,
  onDisconnectAdb,
  onAddCloudProvider,
  onDeleteCloudProvider,
}) => {
  const [refreshing, setRefreshing] = useState(false);

  // Remote ADB state
  const [adbEndpoint, setAdbEndpoint] = useState('');
  const [adbConnecting, setAdbConnecting] = useState(false);
  const [adbFeedback, setAdbFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  // Cloud Provider state
  const [showCloudForm, setShowCloudForm] = useState(false);
  const [cloudType, setCloudType] = useState<'appetize' | 'browserstack'>('appetize');
  const [cloudLabel, setCloudLabel] = useState('');
  const [appetizeKey, setAppetizeKey] = useState('');
  const [bsUsername, setBsUsername] = useState('');
  const [bsAccessKey, setBsAccessKey] = useState('');
  const [cloudSaving, setCloudSaving] = useState(false);
  const [cloudError, setCloudError] = useState<string | null>(null);

  // Custom Runner state
  const [showRegister, setShowRegister] = useState(false);
  const [runnerName, setRunnerName] = useState('');
  const [runnerUrl, setRunnerUrl] = useState('');
  const [deviceModel, setDeviceModel] = useState('');
  const [androidVersion, setAndroidVersion] = useState('');
  const [createdToken, setCreatedToken] = useState<{ id: string; token: string } | null>(null);
  const [probeMessage, setProbeMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshStatus();
    } finally {
      setRefreshing(false);
    }
  };

  const handleConnectAdb = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdbFeedback(null);
    setAdbConnecting(true);
    try {
      const res = await onConnectAdb(adbEndpoint.trim());
      setAdbFeedback({ ok: res.connected, text: res.message });
      if (res.connected) setAdbEndpoint('');
    } catch (err) {
      setAdbFeedback({
        ok: false,
        text: err instanceof Error ? err.message : 'Failed to connect remote ADB endpoint.',
      });
    } finally {
      setAdbConnecting(false);
    }
  };

  const handleSaveCloud = async (e: React.FormEvent) => {
    e.preventDefault();
    setCloudError(null);
    setCloudSaving(true);
    try {
      await onAddCloudProvider({
        provider: cloudType,
        label: cloudLabel.trim() || (cloudType === 'appetize' ? 'Appetize.io Cloud' : 'BrowserStack App Automate'),
        api_key: cloudType === 'appetize' ? appetizeKey.trim() : undefined,
        username: cloudType === 'browserstack' ? bsUsername.trim() : undefined,
        access_key: cloudType === 'browserstack' ? bsAccessKey.trim() : undefined,
      });
      setCloudLabel('');
      setAppetizeKey('');
      setBsUsername('');
      setBsAccessKey('');
      setShowCloudForm(false);
    } catch (err) {
      setCloudError(err instanceof Error ? err.message : 'Cloud provider verification failed.');
    } finally {
      setCloudSaving(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setCreatedToken(null);
    try {
      const res = await onRegisterRunner({
        name: runnerName,
        runner_url: runnerUrl,
        device_model: deviceModel || undefined,
        android_version: androidVersion || undefined,
      });
      setCreatedToken({ id: res.id, token: res.runnerToken });
      setRunnerName('');
      setRunnerUrl('');
      setDeviceModel('');
      setAndroidVersion('');
      setShowRegister(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register runner.');
    }
  };

  const renderBadge = (status: string) => {
    if (status === 'connected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-400">
          <CheckCircle2 className="w-4 h-4" />
          Connected
        </span>
      );
    }
    if (status === 'disconnected') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400">
          <AlertTriangle className="w-4 h-4" />
          Standby
        </span>
      );
    }
    if (status === 'error') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-400">
          <XCircle className="w-4 h-4" />
          Error
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-400">
        <Clock className="w-4 h-4" />
        Not Configured
      </span>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">Integrations & Runners</h1>
          <p className="text-sm text-slate-400 mt-1">
            Server engines, hosted Android device clouds, and remote ADB bridge diagnostics.
          </p>
        </div>

        <button
          type="button"
          onClick={handleRefresh}
          disabled={refreshing || demoMode}
          className="flex items-center gap-1.5 px-3.5 py-2 bg-[#0D1322] hover:bg-[#111A2E] border border-slate-800 rounded-lg text-xs text-slate-200 disabled:opacity-50 self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>Verify Connections</span>
        </button>
      </div>

      {/* Platform Integrations Matrix */}
      <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl divide-y divide-slate-800/70">
        {integrations.map((item) => (
          <div key={item.id} className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="text-sm font-medium text-slate-100">{item.name}</div>
              <div className="text-xs text-slate-400">{item.detail}</div>
            </div>
            <div className="shrink-0">{renderBadge(item.status)}</div>
          </div>
        ))}
      </div>

      {/* Hosted Cloud Android Providers (Appetize.io / BrowserStack) */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cloud className="w-4 h-4 text-blue-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Hosted Android Device Clouds (Zero Local Bloat)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Run uploaded APKs on hosted Appetize.io emulators or BrowserStack real devices. Credentials are AES-256-GCM encrypted server-side.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={demoMode}
            onClick={() => setShowCloudForm((v) => !v)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Connect Cloud Provider</span>
          </button>
        </div>

        {cloudError && (
          <div className="p-3 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
            {cloudError}
          </div>
        )}

        {showCloudForm && (
          <form onSubmit={handleSaveCloud} className="p-4 rounded-lg bg-[#070B14] border border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Provider</label>
                <select
                  value={cloudType}
                  onChange={(e) => setCloudType(e.target.value as 'appetize' | 'browserstack')}
                  className="w-full px-3 py-2 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                >
                  <option value="appetize">Appetize.io (Live Browser Emulator + Gemini Vision)</option>
                  <option value="browserstack">BrowserStack App Automate (Real Device Upload)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Label</label>
                <input
                  type="text"
                  value={cloudLabel}
                  onChange={(e) => setCloudLabel(e.target.value)}
                  placeholder={cloudType === 'appetize' ? 'Appetize Staging Account' : 'BrowserStack QA Team'}
                  className="w-full px-3 py-2 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
            </div>

            {cloudType === 'appetize' ? (
              <div>
                <label className="block text-xs text-slate-300 mb-1">Appetize API Token (X-API-KEY)</label>
                <input
                  type="password"
                  required
                  value={appetizeKey}
                  onChange={(e) => setAppetizeKey(e.target.value)}
                  placeholder="tok_xxxxxxxxxxxxxxxxxxxx"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-300 mb-1">BrowserStack Username</label>
                  <input
                    type="text"
                    required
                    value={bsUsername}
                    onChange={(e) => setBsUsername(e.target.value)}
                    placeholder="qaengineer_abc123"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-300 mb-1">BrowserStack Access Key</label>
                  <input
                    type="password"
                    required
                    value={bsAccessKey}
                    onChange={(e) => setBsAccessKey(e.target.value)}
                    placeholder="xxxxxxxxxxxxxxxxxxxx"
                    className="w-full px-3 py-2 text-xs font-mono bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                  />
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCloudForm(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={cloudSaving}
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
              >
                {cloudSaving ? 'Verifying with Provider...' : 'Verify & Save Credentials'}
              </button>
            </div>
          </form>
        )}

        {cloudProviders.length === 0 ? (
          <div className="p-5 rounded-lg bg-[#070B14] border border-slate-800/80 text-xs text-slate-400 leading-relaxed">
            No hosted cloud providers connected yet. Connect <strong className="text-slate-200">Appetize.io</strong> to upload APKs and test them inside a live browser-streamed Android Pixel emulator driven by Playwright & Gemini, or connect <strong className="text-slate-200">BrowserStack App Automate</strong> to push builds directly to their device cloud.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg">
            {cloudProviders.map((cp) => (
              <div key={cp.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-medium text-slate-100">
                    {cp.label}{' '}
                    <span className="font-mono text-cyan-400 uppercase ml-1.5">{cp.provider}</span>
                  </div>
                  <div className="font-mono text-slate-400 mt-0.5">
                    Credential: {cp.hint}
                    {cp.last_verified_at ? ` · Verified ${new Date(cp.last_verified_at).toLocaleString()}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {renderBadge(cp.status)}
                  <button
                    type="button"
                    disabled={demoMode}
                    onClick={() => onDeleteCloudProvider(cp.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400 disabled:opacity-50"
                    title="Remove provider"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Built-in Server ADB Bridge */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Server ADB Bridge (Remote TCP Android Devices)
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {adb.installed
                  ? `Official Google Platform Tools ADB v${adb.version || 'installed'} active on server (outside app source).`
                  : 'ADB binary not detected on server.'}{' '}
                Because this cloud sandbox has no hardware KVM virtualization for local QEMU emulators, connect a remote ADB-over-TCP device or emulator.
              </p>
            </div>
          </div>
          <span className="font-mono text-xs text-slate-400 shrink-0">
            {adb.devices.filter((d) => d.state === 'device').length} attached
          </span>
        </div>

        <form onSubmit={handleConnectAdb} className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="text"
            required
            disabled={demoMode || !adb.installed}
            value={adbEndpoint}
            onChange={(e) => setAdbEndpoint(e.target.value)}
            placeholder="device-host.yourdomain.com:5555"
            className="flex-1 px-3 py-2 text-xs font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={demoMode || adbConnecting || !adb.installed || !adbEndpoint.trim()}
            className="flex items-center justify-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            <Link2 className="w-3.5 h-3.5" />
            <span>{adbConnecting ? 'Connecting...' : 'adb connect'}</span>
          </button>
        </form>

        {adbFeedback && (
          <div
            className={`p-3 rounded-lg border text-xs ${
              adbFeedback.ok
                ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/40 border-red-900/60 text-red-300'
            }`}
          >
            {adbFeedback.text}
          </div>
        )}

        {adb.devices.length === 0 ? (
          <div className="p-4 rounded-lg bg-[#070B14] border border-slate-800/80 text-xs text-slate-400">
            No remote ADB devices currently attached. SSRF policy blocks private/loopback targets (<code className="text-slate-300">127.0.0.1</code>, <code className="text-slate-300">10.x</code>, <code className="text-slate-300">169.254.x</code>); expose remote emulators via a public TLS/TCP tunnel or Ngrok TCP endpoint.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg">
            {adb.devices.map((dev) => (
              <div key={dev.serial} className="p-3.5 flex items-center justify-between gap-3 text-xs">
                <div>
                  <span className="font-mono text-slate-100">{dev.serial}</span>
                  {dev.model && <span className="text-slate-400 ml-2">({dev.model})</span>}
                </div>
                <div className="flex items-center gap-3">
                  <span className={`font-mono uppercase ${dev.state === 'device' ? 'text-emerald-400' : 'text-amber-400'}`}>
                    {dev.state}
                  </span>
                  <button
                    type="button"
                    disabled={demoMode}
                    onClick={() => onDisconnectAdb(dev.serial)}
                    className="flex items-center gap-1 px-2.5 py-1 bg-[#070B14] border border-slate-800 hover:border-slate-700 rounded text-slate-300"
                  >
                    <Unplug className="w-3 h-3" />
                    <span>Disconnect</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* External Custom Runner Registration */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-cyan-400" />
            <div>
              <h2 className="font-display text-base font-semibold text-slate-100">
                Custom Webhook Android Runners
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Optional self-hosted Maestro / UI Automator agent registering via heartbeat API.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={demoMode}
            onClick={() => setShowRegister((v) => !v)}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 disabled:opacity-50 text-slate-100 text-xs font-medium rounded-lg whitespace-nowrap self-start"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Register Runner</span>
          </button>
        </div>

        {createdToken && (
          <div className="p-4 rounded-lg bg-emerald-950/30 border border-emerald-800/60 text-xs space-y-2">
            <div className="font-semibold text-emerald-300">
              Runner Registered — Copy Bearer Token Now (Shown Once)
            </div>
            <div className="font-mono text-slate-100 bg-[#05080F] p-2.5 rounded border border-slate-800 break-all">
              Runner ID: {createdToken.id}
              <br />
              Token: {createdToken.token}
            </div>
          </div>
        )}

        {probeMessage && (
          <div className="p-3 rounded-lg bg-[#070B14] border border-slate-800 text-xs text-slate-200">
            {probeMessage}
          </div>
        )}

        {error && (
          <div className="p-3 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
            {error}
          </div>
        )}

        {showRegister && (
          <form onSubmit={handleRegister} className="p-4 rounded-lg bg-[#070B14] border border-slate-800 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs text-slate-300 mb-1">Runner Name</label>
                <input
                  type="text"
                  required
                  value={runnerName}
                  onChange={(e) => setRunnerName(e.target.value)}
                  placeholder="MacMini-Android-Lab-01"
                  className="w-full px-3 py-2 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Public HTTPS Endpoint</label>
                <input
                  type="url"
                  required
                  value={runnerUrl}
                  onChange={(e) => setRunnerUrl(e.target.value)}
                  placeholder="https://runner.yourdomain.com"
                  className="w-full px-3 py-2 text-xs font-mono bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Device / Emulator Model</label>
                <input
                  type="text"
                  value={deviceModel}
                  onChange={(e) => setDeviceModel(e.target.value)}
                  placeholder="Pixel 8 API 34"
                  className="w-full px-3 py-2 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-300 mb-1">Android Version</label>
                <input
                  type="text"
                  value={androidVersion}
                  onChange={(e) => setAndroidVersion(e.target.value)}
                  placeholder="14.0"
                  className="w-full px-3 py-2 text-xs bg-[#0D1322] border border-slate-800 rounded-lg text-slate-100"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRegister(false)}
                className="px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium rounded-lg"
              >
                Create Runner Credentials
              </button>
            </div>
          </form>
        )}

        {runners.length === 0 ? (
          <div className="p-4 rounded-lg bg-[#070B14] border border-slate-800/80 text-xs text-slate-400">
            No custom webhook runners registered. Heartbeat agents report via <code className="text-cyan-400">POST /api/runners/:id/heartbeat</code>.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg">
            {runners.map((r) => (
              <div key={r.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="font-medium text-slate-100">{r.name}</div>
                  <div className="font-mono text-slate-400 mt-0.5">
                    {r.runner_url} · {r.device_model || 'Unspecified device'}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  {renderBadge(r.status)}
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await onProbeRunner(r.id);
                      setProbeMessage(`${r.name}: ${res.message}`);
                    }}
                    className="px-2.5 py-1.5 bg-[#070B14] border border-slate-800 hover:border-slate-700 rounded-md text-slate-200"
                  >
                    Probe
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteRunner(r.id)}
                    className="p-1.5 text-slate-400 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};
