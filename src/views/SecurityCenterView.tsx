import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileWarning, Lock, Shield, Trash2, XCircle } from 'lucide-react';
import { ApkArtifact, AuditLogEntry } from '../types';

interface SecurityCenterViewProps {
  token: string | null;
  demoMode: boolean;
}

export const SecurityCenterView: React.FC<SecurityCenterViewProps> = ({ token, demoMode }) => {
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [apks, setApks] = useState<ApkArtifact[]>([]);
  const [probeUrl, setProbeUrl] = useState('http://169.254.169.254/latest/meta-data/');
  const [probeResult, setProbeResult] = useState<{ valid: boolean; reason?: string; normalizedUrl?: string } | null>(
    null
  );
  const [purging, setPurging] = useState(false);

  const loadSecurityData = async () => {
    if (demoMode || !token) return;
    const res = await fetch('/api/security/audit-logs', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { logs: AuditLogEntry[]; apkArtifacts: ApkArtifact[] };
      setLogs(data.logs);
      setApks(data.apkArtifacts);
    }
  };

  useEffect(() => {
    loadSecurityData();
  }, [token, demoMode]);

  const handleTestSsrf = async (e: React.FormEvent) => {
    e.preventDefault();
    if (demoMode || !token) return;
    const res = await fetch('/api/security/validate-url', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ url: probeUrl }),
    });
    const data = (await res.json()) as { valid: boolean; reason?: string; normalizedUrl?: string };
    setProbeResult(data);
    await loadSecurityData();
  };

  const handlePurgeApks = async () => {
    if (demoMode || !token) return;
    setPurging(true);
    try {
      await fetch('/api/security/cleanup-apks', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
      await loadSecurityData();
    } finally {
      setPurging(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold text-slate-100">Security Center</h1>
        <p className="text-sm text-slate-400 mt-1">
          Enforced isolation boundaries, request validation, temporary file confinement, and audit logging.
        </p>
      </div>

      {/* Safeguard Summary Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Lock className="w-4 h-4 text-emerald-400" />
            <span>Authentication & Secret Boundary</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            API keys reside exclusively in server environment variables. User credentials are hashed with per-user scrypt salts and verified on every route.
          </p>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <Shield className="w-4 h-4 text-blue-400" />
            <span>SSRF & Browser Isolation</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            Playwright runs inside ephemeral contexts blocking loopback, private IPv4/IPv6 ranges, cloud metadata endpoints, and payment processors.
          </p>
        </div>

        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-2">
          <div className="flex items-center gap-2 font-semibold text-slate-100">
            <FileWarning className="w-4 h-4 text-cyan-400" />
            <span>Prompt-Injection & Upload Defense</span>
          </div>
          <p className="text-slate-400 leading-relaxed">
            External DOM observations are delimited as untrusted data. Uploaded APKs require ZIP magic headers, generated UUID names, and confined storage.
          </p>
        </div>
      </div>

      {/* Interactive SSRF Policy Verifier */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4">
        <div>
          <h2 className="font-display text-sm font-semibold text-slate-100">URL & SSRF Policy Verifier</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Test any target URL against the backend DNS & private-IP security validator.
          </p>
        </div>

        <form onSubmit={handleTestSsrf} className="flex flex-col sm:flex-row gap-3">
          <input
            type="text"
            value={probeUrl}
            onChange={(e) => setProbeUrl(e.target.value)}
            className="flex-1 px-3 py-2 text-xs font-mono bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={demoMode}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            Validate Target URL
          </button>
        </form>

        {probeResult && (
          <div
            className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${
              probeResult.valid
                ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-300'
                : 'bg-red-950/30 border-red-800/60 text-red-300'
            }`}
          >
            {probeResult.valid ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <XCircle className="w-4 h-4 shrink-0" />
            )}
            <span>
              {probeResult.valid
                ? `Allowed: ${probeResult.normalizedUrl}`
                : `Blocked: ${probeResult.reason}`}
            </span>
          </div>
        )}
      </section>

      {/* Isolated Temporary APK Storage */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-slate-100">
              Isolated Temporary APK Artifacts ({apks.length})
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Stored outside web root with randomized filenames and automatic expiration.
            </p>
          </div>
          <button
            type="button"
            disabled={demoMode || purging || apks.length === 0}
            onClick={handlePurgeApks}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-[#070B14] border border-slate-800 hover:border-red-800/70 text-xs text-slate-300 hover:text-red-300 rounded-lg disabled:opacity-50"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{purging ? 'Purging...' : 'Purge Temp APKs'}</span>
          </button>
        </div>

        {apks.length === 0 ? (
          <div className="text-xs text-slate-500">No temporary APK artifacts currently retained.</div>
        ) : (
          <div className="divide-y divide-slate-800/70 border border-slate-800 rounded-lg text-xs">
            {apks.map((a) => (
              <div key={a.id} className="p-3 flex items-center justify-between gap-4">
                <div>
                  <div className="font-medium text-slate-200">{a.original_filename}</div>
                  <div className="font-mono text-[11px] text-slate-500">
                    SHA-256: {a.sha256.slice(0, 16)}... · {(a.size_bytes / (1024 * 1024)).toFixed(2)} MB
                  </div>
                </div>
                <div className="font-mono text-[11px] text-slate-400">
                  Expires {new Date(a.expires_at).toLocaleString()}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Audit Log Ledger */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-800/80 flex items-center justify-between">
          <span className="text-xs font-semibold text-slate-200">Security & Audit Trail</span>
          <span className="text-[11px] font-mono text-slate-500">{logs.length} recent events</span>
        </div>
        <div className="overflow-x-auto max-h-80 overflow-y-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#090E1A] text-slate-400 border-b border-slate-800/80">
              <tr>
                <th className="py-2.5 px-4 font-medium">Timestamp</th>
                <th className="py-2.5 px-4 font-medium">Severity</th>
                <th className="py-2.5 px-4 font-medium">Actor</th>
                <th className="py-2.5 px-4 font-medium">Action</th>
                <th className="py-2.5 px-4 font-medium">Resource</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {demoMode ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    Audit logs are recorded exclusively in Live Workspace.
                  </td>
                </tr>
              ) : logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-6 text-center text-slate-500">
                    No audit records yet.
                  </td>
                </tr>
              ) : (
                logs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-900/30">
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-400">
                      {new Date(log.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-4 font-mono uppercase">
                      <span
                        className={
                          log.severity === 'security'
                            ? 'text-red-400'
                            : log.severity === 'warning'
                            ? 'text-amber-400'
                            : 'text-slate-400'
                        }
                      >
                        {log.severity}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-300">{log.actor_email}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-200">{log.action}</td>
                    <td className="py-2.5 px-4 font-mono text-slate-400">{log.resource_type}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
