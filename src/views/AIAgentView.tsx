import React, { useEffect, useState } from 'react';
import {
  Bot,
  ExternalLink,
  FileCode2,
  FolderOpen,
  Globe,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Save,
  Send,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import {
  IntegrationStatusItem,
  InteractiveBrowserState,
  SandboxFileEntry,
  SandboxServerState,
  SandboxTemplateInfo,
  TestSession,
  WorkspaceSettings,
} from '../types';

interface AIAgentViewProps {
  settings: WorkspaceSettings;
  integrations: IntegrationStatusItem[];
  sessions: TestSession[];
  token: string | null;
  demoMode: boolean;
  onStartFullQaOnUrl: (url: string) => void;
}

interface AgentFeedItem {
  id: string;
  kind: 'status' | 'tool_call' | 'tool_result' | 'final' | 'error';
  text: string;
  detail?: string;
}

export const AIAgentView: React.FC<AIAgentViewProps> = ({
  settings,
  integrations,
  sessions,
  token,
  demoMode,
  onStartFullQaOnUrl,
}) => {
  const geminiStatus = integrations.find((i) => i.id === 'gemini');
  const playwrightStatus = integrations.find((i) => i.id === 'playwright');

  const [browser, setBrowser] = useState<InteractiveBrowserState>({
    open: false,
    url: null,
    title: null,
    statusCode: null,
    viewport: null,
    horizontalOverflow: false,
    screenshotDataUri: null,
    consoleErrors: [],
    networkFailures: [],
    interactiveElements: [],
    textSnippet: '',
  });
  const [sandboxServer, setSandboxServer] = useState<SandboxServerState>({
    running: false,
    port: null,
    url: null,
    entryFile: null,
    runtime: null,
    logs: [],
    startedAt: null,
  });
  const [files, setFiles] = useState<SandboxFileEntry[]>([]);
  const [templates, setTemplates] = useState<SandboxTemplateInfo[]>([]);

  // Interactive prompt & SSE feed
  const [prompt, setPrompt] = useState('');
  const [runningAgent, setRunningAgent] = useState(false);
  const [agentFeed, setAgentFeed] = useState<AgentFeedItem[]>([]);
  const [webSources, setWebSources] = useState<Array<{ title: string; uri: string }>>([]);

  // Manual Browser controls
  const [urlInput, setUrlInput] = useState('https://example.com');
  const [browserBusy, setBrowserBusy] = useState(false);
  const [browserError, setBrowserError] = useState<string | null>(null);
  const [browserTab, setBrowserTab] = useState<'viewport' | 'elements' | 'errors'>('viewport');

  // Linux Sandbox controls
  const [sandboxTab, setSandboxTab] = useState<'terminal' | 'files' | 'templates'>('terminal');
  const [cmdInput, setCmdInput] = useState('');
  const [cmdRunning, setCmdRunning] = useState(false);
  const [terminalLog, setTerminalLog] = useState<string[]>([
    'Linux Sandbox ready (/tmp/edgecase-sandbox). Allowed tools: python3, node, bash, curl, ls, cat, sqlite3, adb.',
  ]);
  const [selectedFile, setSelectedFile] = useState<string>('');
  const [fileContent, setFileContent] = useState<string>('');
  const [newFileName, setNewFileName] = useState<string>('');
  const [fileSaving, setFileSaving] = useState(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  const authHeaders = token ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' } : undefined;

  const refreshWorkspace = async () => {
    if (demoMode || !token) return;
    const res = await fetch('/api/agent/workspace', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return;
    const data = await res.json();
    setBrowser(data.browser);
    setSandboxServer(data.sandboxServer);
    setFiles(data.files || []);
    setTemplates(data.templates || []);
    if (data.browser?.url) setUrlInput(data.browser.url);
    else if (data.sandboxServer?.url && urlInput === 'https://example.com') setUrlInput(data.sandboxServer.url);
  };

  useEffect(() => {
    refreshWorkspace().catch(() => {});
  }, [token, demoMode]);

  const handleBrowserAction = async (payload: {
    action: 'open' | 'click' | 'fill' | 'scroll' | 'check_responsive' | 'refresh' | 'close';
    url?: string;
    selector?: string;
    value?: string;
  }) => {
    if (demoMode || !authHeaders) return;
    setBrowserError(null);
    setBrowserBusy(true);
    try {
      const res = await fetch('/api/agent/browser/action', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Browser action failed');
      setBrowser(data.browser);
      if (data.browser?.url) setUrlInput(data.browser.url);
    } catch (err) {
      setBrowserError(err instanceof Error ? err.message : 'Browser action failed');
    } finally {
      setBrowserBusy(false);
    }
  };

  const handleRunAgentPrompt = async (customPrompt?: string) => {
    const q = (customPrompt ?? prompt).trim();
    if (!q || demoMode || !authHeaders || runningAgent) return;

    setRunningAgent(true);
    setBrowserError(null);
    setSandboxError(null);
    setWebSources([]);
    setAgentFeed([{ id: 'start', kind: 'status', text: `Starting task: "${q}"` }]);

    try {
      const res = await fetch('/api/agent/prompt', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ prompt: q }),
      });

      if (!res.ok || !res.body) {
        const err = await res.json().catch(() => ({ error: 'Agent request failed' }));
        throw new Error(err.error || 'Agent request failed');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const frames = buf.split('\n\n');
        buf = frames.pop() || '';

        for (const frame of frames) {
          if (!frame.trim()) continue;
          let evName = 'message';
          let dataStr = '';
          for (const line of frame.split('\n')) {
            if (line.startsWith('event:')) evName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;
          const payload = JSON.parse(dataStr);

          if (evName === 'status') {
            setAgentFeed((prev) => [...prev, { id: `${Date.now()}-${prev.length}`, kind: 'status', text: payload.message }]);
          } else if (evName === 'tool_call') {
            setAgentFeed((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${prev.length}`,
                kind: 'tool_call',
                text: `Tool: ${payload.tool}`,
                detail: JSON.stringify(payload.args),
              },
            ]);
          } else if (evName === 'tool_result') {
            setAgentFeed((prev) => [
              ...prev,
              {
                id: `${Date.now()}-${prev.length}`,
                kind: 'tool_result',
                text: `${payload.tool} -> ${payload.ok ? 'OK' : 'ERR'}`,
                detail: String(payload.summary || ''),
              },
            ]);
          } else if (evName === 'browser_update' && payload.browser) {
            setBrowser(payload.browser);
            if (payload.browser.url) setUrlInput(payload.browser.url);
          } else if (evName === 'sandbox_update') {
            if (payload.files) setFiles(payload.files);
            if (payload.server) setSandboxServer(payload.server);
            if (payload.commandOutput) {
              const co = payload.commandOutput;
              setTerminalLog((prev) => [
                ...prev,
                `$ ${co.command}`,
                ...(co.stdout ? [co.stdout] : []),
                ...(co.stderr ? [`[stderr] ${co.stderr}`] : []),
              ]);
            }
          } else if (evName === 'web_sources' && Array.isArray(payload.sources)) {
            setWebSources(payload.sources);
          } else if (evName === 'final') {
            if (payload.browser) setBrowser(payload.browser);
            if (payload.sandboxServer) setSandboxServer(payload.sandboxServer);
            if (payload.files) setFiles(payload.files);
            setAgentFeed((prev) => [...prev, { id: 'final', kind: 'final', text: payload.answer }]);
          } else if (evName === 'error') {
            setAgentFeed((prev) => [...prev, { id: 'err', kind: 'error', text: payload.error }]);
          }
        }
      }
      if (!customPrompt) setPrompt('');
    } catch (err) {
      setAgentFeed((prev) => [
        ...prev,
        { id: 'err', kind: 'error', text: err instanceof Error ? err.message : 'Agent error' },
      ]);
    } finally {
      setRunningAgent(false);
    }
  };

  const handleRunCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cmdInput.trim() || demoMode || !authHeaders) return;
    setSandboxError(null);
    setCmdRunning(true);
    const cmd = cmdInput.trim();
    setCmdInput('');
    try {
      const res = await fetch('/api/agent/sandbox/command', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ command: cmd }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Command failed');
      setTerminalLog((prev) => [
        ...prev,
        `$ ${cmd}`,
        ...(data.stdout ? [data.stdout] : []),
        ...(data.stderr ? [`[stderr] ${data.stderr}`] : []),
      ]);
      if (data.files) setFiles(data.files);
      if (data.server) setSandboxServer(data.server);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Command error';
      setSandboxError(msg);
      setTerminalLog((prev) => [...prev, `$ ${cmd}`, `[blocked/error] ${msg}`]);
    } finally {
      setCmdRunning(false);
    }
  };

  const handleLoadFile = async (relPath: string) => {
    if (!token || demoMode) return;
    const res = await fetch(`/api/agent/sandbox/file?path=${encodeURIComponent(relPath)}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return;
    const data = await res.json();
    setSelectedFile(data.path);
    setFileContent(data.content);
  };

  const handleSaveFile = async () => {
    if (!authHeaders || !selectedFile) return;
    setFileSaving(true);
    try {
      const res = await fetch('/api/agent/sandbox/file', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ path: selectedFile, content: fileContent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save');
      setFiles(data.files || []);
    } catch (err) {
      setSandboxError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setFileSaving(false);
    }
  };

  const handleInstallTemplate = async (templateId: string) => {
    if (!authHeaders || demoMode) return;
    setSandboxError(null);
    const res = await fetch('/api/agent/sandbox/template', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ templateId, autoStart: true }),
    });
    const data = await res.json();
    if (!res.ok) {
      setSandboxError(data.error || 'Template install failed');
      return;
    }
    setFiles(data.files || []);
    setSandboxServer(data.server);
    if (data.server?.url) {
      setUrlInput(data.server.url);
      await handleBrowserAction({ action: 'open', url: data.server.url });
    }
  };

  const handleStartServer = async (entryFile: string) => {
    if (!authHeaders) return;
    setSandboxError(null);
    const res = await fetch('/api/agent/sandbox/server/start', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ entryFile }),
    });
    const data = await res.json();
    if (!res.ok) {
      setSandboxError(data.error || 'Server failed to start');
      return;
    }
    setSandboxServer(data.server);
    if (data.server?.url) setUrlInput(data.server.url);
  };

  const handleStopServer = async () => {
    if (!authHeaders) return;
    const res = await fetch('/api/agent/sandbox/server/stop', { method: 'POST', headers: authHeaders });
    const data = await res.json();
    setSandboxServer(data.server);
  };

  const sessionsWithPlans = sessions.filter((s) => s.plan && s.plan.summary);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold text-slate-100">
            AI Agent Browser & Linux Sandbox
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            Command the AI agent with a live Playwright Chromium browser, Google web search, and a confined Linux workspace.
          </p>
        </div>

        <div className="text-xs font-mono px-3 py-2 bg-[#0D1322] border border-slate-800 rounded-lg text-slate-300">
          Model: <span className="text-blue-400">{settings.ai_model}</span> ·{' '}
          <span className={geminiStatus?.status === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
            Gemini {geminiStatus?.status === 'connected' ? 'Ready' : 'Missing Key'}
          </span>{' '}
          ·{' '}
          <span className={playwrightStatus?.status === 'connected' ? 'text-emerald-400' : 'text-amber-400'}>
            Browser {playwrightStatus?.status === 'connected' ? 'Ready' : 'Unavailable'}
          </span>
        </div>
      </div>

      {/* Autonomous Agent Command Bar */}
      <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-xs font-semibold text-slate-200">
          <Bot className="w-4 h-4 text-blue-400" />
          <span>Autonomous AI Agent Command</span>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleRunAgentPrompt();
          }}
          className="flex flex-col sm:flex-row gap-2.5"
        >
          <input
            type="text"
            disabled={demoMode || runningAgent}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="e.g. Build a mini Node todo web app in my sandbox, start it, open it in the browser, and test adding an item"
            className="flex-1 px-3.5 py-2.5 text-sm bg-[#070B14] border border-slate-800 rounded-lg text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            disabled={demoMode || runningAgent || !prompt.trim()}
            className="flex items-center justify-center gap-2 px-5 py-2.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg whitespace-nowrap"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{runningAgent ? 'Agent Working...' : 'Run Agent'}</span>
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={demoMode || runningAgent}
            onClick={() =>
              handleRunAgentPrompt(
                'Build a Node.js web app in server.js listening on process.env.PORT || 4205 on 127.0.0.1 with an interactive form, start it with sandbox_start_server, open it in the browser, submit a test entry, and report what you observe.'
              )
            }
            className="px-3 py-1.5 text-xs bg-[#070B14] hover:bg-[#111A2E] border border-slate-800 rounded-lg text-slate-300"
          >
            Build & test Node web app
          </button>
          <button
            type="button"
            disabled={demoMode || runningAgent}
            onClick={() =>
              handleRunAgentPrompt(
                'Open https://example.com in the browser, inspect all links and headings, check mobile responsiveness, and summarize your findings.'
              )
            }
            className="px-3 py-1.5 text-xs bg-[#070B14] hover:bg-[#111A2E] border border-slate-800 rounded-lg text-slate-300"
          >
            Browse & audit example.com
          </button>
          <button
            type="button"
            disabled={demoMode || runningAgent}
            onClick={() =>
              handleRunAgentPrompt(
                'Use web_search to look up OWASP Top 10 web application security risks and write a concise checklist into checklists/owasp.txt inside the Linux sandbox.'
              )
            }
            className="px-3 py-1.5 text-xs bg-[#070B14] hover:bg-[#111A2E] border border-slate-800 rounded-lg text-slate-300"
          >
            Search web & save report to Linux
          </button>
        </div>

        {agentFeed.length > 0 && (
          <div className="mt-3 p-3.5 rounded-lg bg-[#05080F] border border-slate-800 max-h-64 overflow-y-auto space-y-2 text-xs">
            {agentFeed.map((item) => (
              <div
                key={item.id}
                className={
                  item.kind === 'error'
                    ? 'text-red-400'
                    : item.kind === 'final'
                    ? 'text-slate-100 pt-2 border-t border-slate-800 whitespace-pre-wrap leading-relaxed'
                    : item.kind === 'tool_call'
                    ? 'font-mono text-cyan-400'
                    : 'font-mono text-slate-400'
                }
              >
                <div>{item.text}</div>
                {item.detail && <div className="text-[11px] text-slate-500 pl-3 truncate">{item.detail}</div>}
              </div>
            ))}
          </div>
        )}

        {webSources.length > 0 && (
          <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
            <div className="text-[11px] font-semibold text-slate-400 uppercase">Grounded Web Sources</div>
            <div className="flex flex-wrap gap-2">
              {webSources.map((src, i) => (
                <a
                  key={i}
                  href={src.uri}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#070B14] border border-slate-800 hover:border-blue-500/60 rounded text-[11px] text-blue-300"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span className="truncate max-w-[240px]">{src.title || src.uri}</span>
                </a>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* Dual Workbench: Interactive Playwright Browser + Linux Sandbox */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Live Playwright Browser (7 cols) */}
        <section className="xl:col-span-7 bg-[#0D1322] border border-slate-800/90 rounded-xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Globe className="w-4 h-4 text-cyan-400" />
              <span>AI Live Chromium Browser</span>
              {browser.open && (
                <span className="font-mono text-[11px] text-emerald-400">
                  HTTP {browser.statusCode ?? 200}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={demoMode || browserBusy || !browser.open}
                onClick={() => handleBrowserAction({ action: 'check_responsive', value: 'desktop' })}
                className="px-2 py-1 text-[11px] bg-[#070B14] border border-slate-800 rounded text-slate-300 disabled:opacity-40 flex items-center gap-1"
                title="Desktop 1440x900"
              >
                <Monitor className="w-3 h-3" />
                <span>Desktop</span>
              </button>
              <button
                type="button"
                disabled={demoMode || browserBusy || !browser.open}
                onClick={() => handleBrowserAction({ action: 'check_responsive', value: 'mobile' })}
                className="px-2 py-1 text-[11px] bg-[#070B14] border border-slate-800 rounded text-slate-300 disabled:opacity-40 flex items-center gap-1"
                title="Mobile 390x844"
              >
                <Smartphone className="w-3 h-3" />
                <span>Mobile</span>
              </button>
              <button
                type="button"
                disabled={demoMode || browserBusy || !browser.open}
                onClick={() => handleBrowserAction({ action: 'refresh' })}
                className="p-1.5 bg-[#070B14] border border-slate-800 rounded text-slate-300 disabled:opacity-40"
                title="Refresh"
              >
                <RefreshCw className={`w-3 h-3 ${browserBusy ? 'animate-spin' : ''}`} />
              </button>
              {browser.open && (
                <button
                  type="button"
                  disabled={demoMode || browserBusy}
                  onClick={() => handleBrowserAction({ action: 'close' })}
                  className="p-1.5 bg-[#070B14] border border-slate-800 rounded text-slate-400 hover:text-red-400"
                  title="Close Browser"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>

          {/* URL Bar */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleBrowserAction({ action: 'open', url: urlInput });
            }}
            className="p-3 bg-[#090E1A] border-b border-slate-800/80 flex gap-2"
          >
            <input
              type="text"
              disabled={demoMode}
              value={urlInput}
              onChange={(e) => setUrlInput(e.target.value)}
              placeholder="https://example.com or sandbox http://127.0.0.1:<port>/"
              className="flex-1 px-3 py-1.5 text-xs font-mono bg-[#05080F] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
            />
            <button
              type="submit"
              disabled={demoMode || browserBusy || !urlInput.trim()}
              className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-xs font-medium rounded-lg"
            >
              {browserBusy ? 'Loading...' : 'Open'}
            </button>
            {browser.open && browser.url && (
              <button
                type="button"
                onClick={() => onStartFullQaOnUrl(browser.url!)}
                className="px-3 py-1.5 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 text-xs text-slate-200 rounded-lg whitespace-nowrap"
              >
                Run Full QA
              </button>
            )}
          </form>

          {browserError && (
            <div className="mx-3 mt-3 p-2.5 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
              {browserError}
            </div>
          )}

          {/* Browser Inspector Sub-tabs */}
          <div className="px-4 pt-3 flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#070B14] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setBrowserTab('viewport')}
                className={`px-3 py-1 text-xs rounded-md ${
                  browserTab === 'viewport' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Viewport
              </button>
              <button
                type="button"
                onClick={() => setBrowserTab('elements')}
                className={`px-3 py-1 text-xs rounded-md ${
                  browserTab === 'elements' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Elements ({browser.interactiveElements.length})
              </button>
              <button
                type="button"
                onClick={() => setBrowserTab('errors')}
                className={`px-3 py-1 text-xs rounded-md ${
                  browserTab === 'errors' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Console/Net ({browser.consoleErrors.length + browser.networkFailures.length})
              </button>
            </div>
            {browser.open && (
              <span className="text-[11px] font-mono text-slate-400">
                {browser.viewport?.width}x{browser.viewport?.height} · Overflow:{' '}
                <span className={browser.horizontalOverflow ? 'text-amber-400' : 'text-emerald-400'}>
                  {browser.horizontalOverflow ? 'YES' : 'No'}
                </span>
              </span>
            )}
          </div>

          <div className="p-4 flex-1 min-h-[380px]">
            {browserTab === 'viewport' && (
              browser.open && browser.screenshotDataUri ? (
                <div className="space-y-2">
                  <div className="text-xs text-slate-400 truncate">
                    {browser.title || browser.url}
                  </div>
                  <img
                    src={browser.screenshotDataUri}
                    alt={browser.title || 'Live Playwright Viewport'}
                    className="w-full max-h-[380px] object-contain rounded-lg border border-slate-800 bg-[#05080F]"
                  />
                </div>
              ) : (
                <div className="h-[340px] flex flex-col items-center justify-center text-center text-xs text-slate-500 border border-dashed border-slate-800 rounded-lg p-6">
                  <Globe className="w-6 h-6 text-slate-600 mb-2" />
                  <p className="text-slate-300 font-medium">Playwright Chromium Browser Standby</p>
                  <p className="mt-1 max-w-sm">
                    Enter any URL above, launch a Sandbox Practice App on the right, or ask the AI Agent to browse or build and test an app.
                  </p>
                </div>
              )
            )}

            {browserTab === 'elements' && (
              <div className="max-h-[360px] overflow-y-auto divide-y divide-slate-800/70 border border-slate-800 rounded-lg text-xs">
                {browser.interactiveElements.length === 0 ? (
                  <div className="p-6 text-center text-slate-500">No interactive elements captured yet.</div>
                ) : (
                  browser.interactiveElements.map((el, i) => (
                    <div key={i} className="p-2.5 flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-slate-200 truncate">{el.text || el.role}</div>
                        <div className="font-mono text-[11px] text-slate-500 truncate">{el.selectorHint}</div>
                      </div>
                      <button
                        type="button"
                        disabled={browserBusy || demoMode}
                        onClick={() => handleBrowserAction({ action: 'click', selector: el.selectorHint })}
                        className="px-2.5 py-1 bg-[#070B14] border border-slate-800 hover:border-blue-500/60 rounded text-[11px] text-slate-300 shrink-0"
                      >
                        Click
                      </button>
                    </div>
                  ))
                )}
              </div>
            )}

            {browserTab === 'errors' && (
              <div className="max-h-[360px] overflow-y-auto bg-[#05080F] border border-slate-800 rounded-lg p-3 font-mono text-[11px] space-y-1.5">
                {browser.consoleErrors.length === 0 && browser.networkFailures.length === 0 ? (
                  <div className="text-slate-500">No console errors or HTTP failures recorded in current browser session.</div>
                ) : (
                  <>
                    {browser.consoleErrors.map((e, i) => (
                      <div key={`c-${i}`} className="text-red-400">[CONSOLE] {e}</div>
                    ))}
                    {browser.networkFailures.map((n, i) => (
                      <div key={`n-${i}`} className="text-amber-400">[NETWORK] {n}</div>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>
        </section>

        {/* Confined Linux Sandbox Environment (5 cols) */}
        <section className="xl:col-span-5 bg-[#0D1322] border border-slate-800/90 rounded-xl flex flex-col overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-800/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-100">
              <Terminal className="w-4 h-4 text-emerald-400" />
              <span>Linux Sandbox Environment</span>
            </div>

            {sandboxServer.running ? (
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-emerald-400">:{sandboxServer.port}</span>
                <button
                  type="button"
                  onClick={handleStopServer}
                  className="flex items-center gap-1 px-2 py-1 bg-red-600/80 hover:bg-red-600 text-white text-[11px] rounded"
                >
                  <Square className="w-3 h-3" />
                  <span>Stop</span>
                </button>
              </div>
            ) : (
              <span className="font-mono text-[11px] text-slate-500">Server idle</span>
            )}
          </div>

          <div className="px-4 pt-3 flex items-center gap-1">
            <div className="inline-flex items-center gap-1 p-0.5 bg-[#070B14] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => setSandboxTab('terminal')}
                className={`px-3 py-1 text-xs rounded-md ${
                  sandboxTab === 'terminal' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Terminal
              </button>
              <button
                type="button"
                onClick={() => setSandboxTab('files')}
                className={`px-3 py-1 text-xs rounded-md ${
                  sandboxTab === 'files' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Files ({files.length})
              </button>
              <button
                type="button"
                onClick={() => setSandboxTab('templates')}
                className={`px-3 py-1 text-xs rounded-md ${
                  sandboxTab === 'templates' ? 'bg-[#17223B] text-slate-100' : 'text-slate-400'
                }`}
              >
                Practice Apps
              </button>
            </div>
          </div>

          {sandboxError && (
            <div className="mx-4 mt-3 p-2.5 rounded-lg bg-red-950/40 border border-red-900/60 text-xs text-red-300">
              {sandboxError}
            </div>
          )}

          <div className="p-4 flex-1 flex flex-col space-y-3">
            {sandboxTab === 'terminal' && (
              <>
                <div className="flex-1 min-h-[280px] max-h-[340px] overflow-y-auto bg-[#05080F] border border-slate-800 rounded-lg p-3 font-mono text-[11px] text-slate-300 space-y-1 whitespace-pre-wrap">
                  {terminalLog.map((line, idx) => (
                    <div key={idx} className={line.startsWith('$ ') ? 'text-cyan-400' : line.startsWith('[stderr]') || line.startsWith('[blocked') ? 'text-amber-400' : ''}>
                      {line}
                    </div>
                  ))}
                  {sandboxServer.logs.length > 0 && (
                    <div className="pt-2 mt-2 border-t border-slate-800/80 text-emerald-400/90">
                      {sandboxServer.logs.slice(-5).join('\n')}
                    </div>
                  )}
                </div>

                <form onSubmit={handleRunCommand} className="flex gap-2">
                  <input
                    type="text"
                    disabled={demoMode || cmdRunning}
                    value={cmdInput}
                    onChange={(e) => setCmdInput(e.target.value)}
                    placeholder="ls -la | python3 --version | node app.js | uname -a"
                    className="flex-1 px-3 py-2 text-xs font-mono bg-[#05080F] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={demoMode || cmdRunning || !cmdInput.trim()}
                    className="px-3.5 py-2 bg-[#111A2E] hover:bg-[#192542] border border-slate-700 text-xs text-slate-100 rounded-lg"
                  >
                    Run
                  </button>
                </form>
              </>
            )}

            {sandboxTab === 'files' && (
              <div className="space-y-3 text-xs">
                <div className="flex gap-2">
                  <input
                    type="text"
                    disabled={demoMode}
                    value={newFileName}
                    onChange={(e) => setNewFileName(e.target.value)}
                    placeholder="app.py or server.js"
                    className="flex-1 px-2.5 py-1.5 font-mono bg-[#05080F] border border-slate-800 rounded text-slate-100"
                  />
                  <button
                    type="button"
                    disabled={demoMode || !newFileName.trim()}
                    onClick={() => {
                      setSelectedFile(newFileName.trim());
                      setFileContent('');
                      setNewFileName('');
                    }}
                    className="flex items-center gap-1 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded"
                  >
                    <Plus className="w-3 h-3" />
                    <span>New</span>
                  </button>
                </div>

                <div className="max-h-28 overflow-y-auto divide-y divide-slate-800/70 border border-slate-800 rounded-lg">
                  {files.length === 0 ? (
                    <div className="p-3 text-slate-500 flex items-center gap-2">
                      <FolderOpen className="w-3.5 h-3.5" />
                      <span>Sandbox empty. Create a file or deploy a Practice App.</span>
                    </div>
                  ) : (
                    files
                      .filter((f) => f.type === 'file')
                      .map((f) => (
                        <div key={f.path} className="px-3 py-1.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => handleLoadFile(f.path)}
                            className="font-mono text-left text-slate-200 hover:text-cyan-400 truncate flex items-center gap-1.5"
                          >
                            <FileCode2 className="w-3 h-3 shrink-0" />
                            <span className="truncate">{f.path}</span>
                          </button>
                          <div className="flex items-center gap-2 shrink-0">
                            {(f.path.endsWith('.js') || f.path.endsWith('.py')) && (
                              <button
                                type="button"
                                onClick={() => handleStartServer(f.path)}
                                className="px-2 py-0.5 bg-[#070B14] border border-slate-700 rounded text-[11px] text-emerald-400"
                              >
                                Serve
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={async () => {
                                if (!token) return;
                                await fetch(`/api/agent/sandbox/file?path=${encodeURIComponent(f.path)}`, {
                                  method: 'DELETE',
                                  headers: { Authorization: `Bearer ${token}` },
                                });
                                refreshWorkspace();
                              }}
                              className="text-slate-500 hover:text-red-400"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      ))
                  )}
                </div>

                {selectedFile && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between font-mono text-[11px] text-cyan-400">
                      <span>{selectedFile}</span>
                      <button
                        type="button"
                        disabled={fileSaving}
                        onClick={handleSaveFile}
                        className="flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded"
                      >
                        <Save className="w-3 h-3" />
                        <span>{fileSaving ? 'Saving...' : 'Save'}</span>
                      </button>
                    </div>
                    <textarea
                      rows={8}
                      value={fileContent}
                      onChange={(e) => setFileContent(e.target.value)}
                      className="w-full p-2.5 font-mono text-[11px] bg-[#05080F] border border-slate-800 rounded-lg text-slate-100 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                )}
              </div>
            )}

            {sandboxTab === 'templates' && (
              <div className="space-y-2.5">
                {templates.map((tpl) => (
                  <div key={tpl.id} className="p-3.5 rounded-lg bg-[#070B14] border border-slate-800 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="text-xs font-semibold text-slate-100">{tpl.name}</div>
                      <button
                        type="button"
                        disabled={demoMode}
                        onClick={() => handleInstallTemplate(tpl.id)}
                        className="flex items-center gap-1 px-2.5 py-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] font-medium rounded shrink-0"
                      >
                        <Play className="w-3 h-3" />
                        <span>Deploy & Browse</span>
                      </button>
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">{tpl.description}</p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Recent Reasoning Plans */}
      {sessionsWithPlans.length > 0 && (
        <section className="bg-[#0D1322] border border-slate-800/90 rounded-xl p-5 space-y-3">
          <h2 className="font-display text-sm font-semibold text-slate-100">Recent Autonomous QA Session Plans</h2>
          <div className="space-y-2.5">
            {sessionsWithPlans.slice(0, 3).map((s) => (
              <div key={s.id} className="p-3.5 rounded-lg bg-[#070B14] border border-slate-800/80 text-xs space-y-1">
                <div className="flex items-center justify-between text-slate-400 font-mono">
                  <span>{s.project_name} · {s.target}</span>
                  <span>{new Date(s.created_at).toLocaleString()}</span>
                </div>
                <p className="text-slate-200">{s.plan?.summary}</p>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
