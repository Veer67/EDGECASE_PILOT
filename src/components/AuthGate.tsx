import React, { useEffect, useState } from 'react';
import { ShieldCheck, Lock, ArrowRight, PlayCircle } from 'lucide-react';
import { UserProfile } from '../types';

interface AuthGateProps {
  onAuthenticated: (token: string, user: UserProfile) => void;
  onEnterDemoMode: () => void;
}

export const AuthGate: React.FC<AuthGateProps> = ({ onAuthenticated, onEnterDemoMode }) => {
  const [loadingBootstrap, setLoadingBootstrap] = useState(true);
  const [hasUsers, setHasUsers] = useState(true);
  const [mode, setMode] = useState<'claim' | 'login' | 'register'>('login');

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/auth/bootstrap')
      .then((r) => r.json())
      .then((data: { hasUsers: boolean }) => {
        setHasUsers(data.hasUsers);
        setMode(data.hasUsers ? 'login' : 'claim');
      })
      .catch(() => {
        setError('Unable to reach backend authentication service.');
      })
      .finally(() => setLoadingBootstrap(false));
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      const endpoint =
        mode === 'claim' ? '/api/auth/claim' : mode === 'register' ? '/api/auth/register' : '/api/auth/login';
      const body = mode === 'login' ? { email, password } : { name, email, password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      const payload = (await res.json().catch(() => ({}))) as {
        token?: string;
        user?: UserProfile;
        error?: string;
      };

      if (!res.ok || !payload.token || !payload.user) {
        throw new Error(payload.error || 'Authentication failed.');
      }

      onAuthenticated(payload.token, payload.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication error.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#070B14] text-slate-100 flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-md">
        {/* Brand header */}
        <div className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 rounded-lg bg-[#0D1322] border border-slate-800 flex items-center justify-center">
            <svg viewBox="0 0 24 24" className="w-5 h-5 text-blue-400" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3z" />
              <path d="M12 12l8-4.5M12 12v9M12 12L4 7.5" />
            </svg>
          </div>
          <div>
            <h1 className="font-display text-lg font-semibold tracking-tight text-slate-100">
              EDGECASE PILOT
            </h1>
            <p className="text-xs text-slate-400">
              Autonomous AI Quality Engineering Platform
            </p>
          </div>
        </div>

        {/* Auth Panel */}
        <div className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-6">
          {loadingBootstrap ? (
            <div className="py-8 text-center text-sm text-slate-400">Checking workspace security state...</div>
          ) : (
            <>
              <div className="mb-5">
                <div className="flex items-center gap-2 text-xs text-blue-400 font-medium mb-1">
                  <Lock className="w-3.5 h-3.5" />
                  <span>
                    {mode === 'claim'
                      ? 'First-Run Workspace Setup'
                      : mode === 'register'
                      ? 'Create Engineer Account'
                      : 'Sign In to Workspace'}
                  </span>
                </div>
                <h2 className="font-display text-xl font-semibold text-slate-100">
                  {mode === 'claim'
                    ? 'Claim Owner Access'
                    : mode === 'register'
                    ? 'Register QA Engineer'
                    : 'Authenticate Session'}
                </h2>
                <p className="text-xs text-slate-400 mt-1 leading-relaxed">
                  {mode === 'claim'
                    ? 'No owner account exists yet. Set up your admin credentials to isolate projects, sessions, and security logs.'
                    : 'Sessions are protected with server-verified Bearer tokens held strictly in memory.'}
                </p>
              </div>

              {hasUsers && (
                <div className="flex items-center gap-1 p-1 bg-[#070B14] border border-slate-800/80 rounded-lg mb-5">
                  <button
                    type="button"
                    onClick={() => {
                      setMode('login');
                      setError(null);
                    }}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      mode === 'login' ? 'bg-[#162038] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('register');
                      setError(null);
                    }}
                    className={`flex-1 py-1.5 text-xs font-medium rounded-md transition-colors ${
                      mode === 'register' ? 'bg-[#162038] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Create Account
                  </button>
                </div>
              )}

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
                  {error}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {(mode === 'claim' || mode === 'register') && (
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Full Name</label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Mercer"
                      className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Work Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="qa-lead@company.com"
                    className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3 py-2 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full flex items-center justify-center gap-2 py-2.5 px-4 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-sm font-medium rounded-lg transition-colors whitespace-nowrap"
                >
                  <span>
                    {submitting
                      ? 'Verifying...'
                      : mode === 'claim'
                      ? 'Initialize Workspace & Sign In'
                      : mode === 'register'
                      ? 'Create Account'
                      : 'Sign In'}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            </>
          )}
        </div>

        {/* Demo Mode Entry */}
        <div className="mt-4 bg-[#0D1322] border border-slate-800/80 rounded-xl p-4 flex items-center justify-between gap-4">
          <div>
            <div className="text-xs font-medium text-slate-200">Preview with Sample Data</div>
            <div className="text-xs text-slate-400 mt-0.5">
              Inspect reports and Bug Explorer in read-only Demo Mode.
            </div>
          </div>
          <button
            type="button"
            onClick={onEnterDemoMode}
            className="flex items-center gap-1.5 px-3 py-2 bg-[#111A2E] hover:bg-[#18233D] border border-slate-700/70 text-xs font-medium text-slate-200 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <PlayCircle className="w-3.5 h-3.5 text-cyan-400" />
            <span>Demo Mode</span>
          </button>
        </div>

        <div className="mt-6 flex items-center justify-center gap-2 text-xs text-slate-500">
          <ShieldCheck className="w-3.5 h-3.5 text-slate-400" />
          <span>Passwords hashed with scrypt · SSRF & prompt-injection guards active</span>
        </div>
      </div>
    </div>
  );
};
