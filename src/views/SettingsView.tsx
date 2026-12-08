import React, { useState } from 'react';
import { CheckCircle2, Lock, Save } from 'lucide-react';
import { IntegrationStatusItem, WorkspaceSettings } from '../types';

interface SettingsViewProps {
  settings: WorkspaceSettings;
  integrations: IntegrationStatusItem[];
  demoMode: boolean;
  token: string | null;
  onSaveSettings: (next: WorkspaceSettings) => Promise<void>;
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  integrations,
  demoMode,
  token,
  onSaveSettings,
}) => {
  const [form, setForm] = useState<WorkspaceSettings>(settings);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const geminiItem = integrations.find((i) => i.id === 'gemini');

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (demoMode) return;
    setSaving(true);
    setSavedMsg(null);
    try {
      await onSaveSettings(form);
      setSavedMsg('Workspace settings persisted.');
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (demoMode || !token) return;
    setPwMsg(null);
    setPwErr(null);
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ currentPassword, newPassword }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setPwErr(data.error || 'Failed to update password.');
      return;
    }
    setCurrentPassword('');
    setNewPassword('');
    setPwMsg('Password updated.');
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">Settings</h1>
        <p className="text-sm text-slate-400 mt-1">
          Configure AI orchestration model defaults, browser viewport, retention, and account security.
        </p>
      </div>

      {/* Server-side AI configuration notice */}
      <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 flex items-center justify-between gap-4">
        <div>
          <div className="text-xs font-semibold text-slate-200">Gemini API Runtime Status</div>
          <div className="text-xs text-slate-400 mt-1">
            {geminiItem?.status === 'connected'
              ? 'Server-side Gemini API key is configured via Settings > Secrets and never exposed to the browser.'
              : 'Configure GEMINI_API_KEY in the platform Settings > Secrets panel to enable AI test orchestration.'}
          </div>
        </div>
        <span
          className={`text-xs font-mono shrink-0 ${
            geminiItem?.status === 'connected' ? 'text-emerald-400' : 'text-amber-400'
          }`}
        >
          {geminiItem?.status === 'connected' ? 'CONNECTED' : 'NOT CONFIGURED'}
        </span>
      </div>

      {/* Execution & Retention Settings */}
      <form onSubmit={handleSave} className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-5">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Default AI Model</label>
            <select
              value={form.ai_model}
              onChange={(e) => setForm({ ...form, ai_model: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
            >
              <option value="gemini-4-hydrogen">gemini-4-hydrogen (Fast / Default)</option>
              <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite (Lightweight)</option>
              <option value="gemini-4-neon">gemini-4-neon (Complex Reasoning — Paid Key)</option>
              <option value="gemini-4-carbon">gemini-4-carbon (Deep Audit — Paid Key)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Execution Limit (sec)</label>
            <input
              type="number"
              min={20}
              max={240}
              value={form.max_execution_sec}
              onChange={(e) => setForm({ ...form, max_execution_sec: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">Default Browser Viewport</label>
            <select
              value={form.browser_viewport}
              onChange={(e) => setForm({ ...form, browser_viewport: e.target.value })}
              className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
            >
              <option value="1440x900">1440x900 (Desktop)</option>
              <option value="1280x800">1280x800 (Laptop)</option>
              <option value="390x844">390x844 (Mobile)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1.5">APK Temp Retention (hours)</label>
            <input
              type="number"
              min={1}
              max={168}
              value={form.retention_hours}
              onChange={(e) => setForm({ ...form, retention_hours: Number(e.target.value) })}
              className="w-full px-3 py-2 text-sm font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
            />
          </div>
        </div>

        <div className="pt-2 border-t border-slate-800/80 space-y-2.5 text-xs">
          <div className="font-medium text-slate-300">Notification Preferences</div>
          <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.notifications.session_completed}
              onChange={(e) =>
                setForm({
                  ...form,
                  notifications: { ...form.notifications, session_completed: e.target.checked },
                })
              }
              className="rounded border-slate-700 bg-[#070B14]"
            />
            <span>Notify when autonomous test sessions complete</span>
          </label>
          <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.notifications.critical_bug_found}
              onChange={(e) =>
                setForm({
                  ...form,
                  notifications: { ...form.notifications, critical_bug_found: e.target.checked },
                })
              }
              className="rounded border-slate-700 bg-[#070B14]"
            />
            <span>Highlight confirmed high/critical severity defects</span>
          </label>
          <label className="flex items-center gap-2.5 text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={form.notifications.security_alert}
              onChange={(e) =>
                setForm({
                  ...form,
                  notifications: { ...form.notifications, security_alert: e.target.checked },
                })
              }
              className="rounded border-slate-700 bg-[#070B14]"
            />
            <span>Record security alerts on blocked SSRF or upload attempts</span>
          </label>
        </div>

        <div className="flex items-center justify-between pt-2">
          {savedMsg ? (
            <span className="inline-flex items-center gap-1.5 text-xs text-emerald-400">
              <CheckCircle2 className="w-3.5 h-3.5" />
              {savedMsg}
            </span>
          ) : (
            <span />
          )}
          <button
            type="submit"
            disabled={saving || demoMode}
            className="flex items-center gap-1.5 px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Settings'}</span>
          </button>
        </div>
      </form>

      {/* Account Password Update */}
      {!demoMode && (
        <form onSubmit={handleChangePassword} className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-slate-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">Account Security</h2>
          </div>

          {pwErr && <div className="text-xs text-red-400">{pwErr}</div>}
          {pwMsg && <div className="text-xs text-emerald-400">{pwMsg}</div>}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">Current Password</label>
              <input
                type="password"
                required
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-300 mb-1.5">New Password (min 8 chars)</label>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              className="px-4 py-2 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 text-xs font-medium text-slate-100 rounded-lg"
            >
              Update Password
            </button>
          </div>
        </form>
      )}
    </div>
  );
};
