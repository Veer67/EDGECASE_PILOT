import { ChildProcess, execFile, spawn } from 'child_process';
import fs from 'fs';
import net from 'net';
import path from 'path';
import { promisify } from 'util';
import { resolveConfinedPath, sanitizeUntrustedText, validateTargetUrl } from './security.ts';

const execFileAsync = promisify(execFile);

const SANDBOX_ROOT = '/tmp/edgecase-sandbox';
fs.mkdirSync(SANDBOX_ROOT, { recursive: true });

export interface SandboxFileEntry {
  name: string;
  path: string;
  type: 'file' | 'dir';
  size: number;
}

export interface SandboxServerState {
  running: boolean;
  port: number | null;
  url: string | null;
  entryFile: string | null;
  runtime: 'node' | 'python3' | null;
  logs: string[];
  startedAt: string | null;
}

interface ManagedServerRuntime {
  proc: ChildProcess;
  port: number;
  entryFile: string;
  runtime: 'node' | 'python3';
  logs: string[];
  startedAt: string;
}

const activeSandboxServers = new Map<string, ManagedServerRuntime>();

function getSafeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return {
    PATH: process.env.PATH || '/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
    HOME: extra.HOME || '/tmp',
    TMPDIR: '/tmp',
    LANG: 'C.UTF-8',
    TERM: 'xterm-256color',
    NODE_ENV: 'development',
    ...extra,
  };
}

export function getUserSandboxDir(userId: string): string {
  const safeId = userId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const dir = resolveConfinedPath(SANDBOX_ROOT, [safeId]);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function listSandboxFiles(userId: string, subDir = ''): SandboxFileEntry[] {
  const base = getUserSandboxDir(userId);
  const targetDir = subDir ? resolveConfinedPath(base, [subDir]) : base;
  if (!fs.existsSync(targetDir)) return [];

  const entries: SandboxFileEntry[] = [];
  const walk = (dir: string, relPrefix: string, depth: number) => {
    if (depth > 3) return;
    const items = fs.readdirSync(dir, { withFileTypes: true });
    for (const item of items) {
      if (item.name === 'node_modules' || item.name === '.git' || item.name === '__pycache__') continue;
      const relPath = relPrefix ? `${relPrefix}/${item.name}` : item.name;
      const fullPath = path.join(dir, item.name);
      if (item.isDirectory()) {
        entries.push({ name: item.name, path: relPath, type: 'dir', size: 0 });
        walk(fullPath, relPath, depth + 1);
      } else if (item.isFile()) {
        const stat = fs.statSync(fullPath);
        entries.push({ name: item.name, path: relPath, type: 'file', size: stat.size });
      }
    }
  };
  walk(targetDir, subDir, 0);
  return entries.slice(0, 120);
}

export function readSandboxFile(userId: string, relPath: string): { path: string; content: string } {
  const base = getUserSandboxDir(userId);
  const full = resolveConfinedPath(base, [relPath.replace(/^\/+/, '')]);
  if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    throw new Error(`File not found in sandbox: ${relPath}`);
  }
  const content = fs.readFileSync(full, 'utf8').slice(0, 100_000);
  return { path: relPath, content };
}

export function writeSandboxFile(userId: string, relPath: string, content: string): { path: string; size: number } {
  const base = getUserSandboxDir(userId);
  const cleanRel = relPath.replace(/^\/+/, '');
  if (!cleanRel) throw new Error('Filename cannot be empty.');
  const full = resolveConfinedPath(base, [cleanRel]);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, String(content).slice(0, 300_000), 'utf8');
  return { path: cleanRel, size: Buffer.byteLength(content, 'utf8') };
}

export function deleteSandboxFile(userId: string, relPath: string): void {
  const base = getUserSandboxDir(userId);
  const full = resolveConfinedPath(base, [relPath.replace(/^\/+/, '')]);
  if (fs.existsSync(full)) {
    fs.rmSync(full, { recursive: true, force: true });
  }
}

// Command parser avoiding shell: true
function splitArgs(commandLine: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < commandLine.length; i++) {
    const ch = commandLine[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < commandLine.length) {
        current += commandLine[++i];
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        args.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (quote) throw new Error('Unterminated quote in command.');
  if (current) args.push(current);
  return args;
}

const ALLOWED_BINARIES: Record<string, string[]> = {
  ls: ['/bin/ls', '/usr/bin/ls'],
  pwd: ['/bin/pwd', '/usr/bin/pwd'],
  cat: ['/bin/cat', '/usr/bin/cat'],
  head: ['/usr/bin/head', '/bin/head'],
  tail: ['/usr/bin/tail', '/bin/tail'],
  wc: ['/usr/bin/wc', '/bin/wc'],
  find: ['/usr/bin/find', '/bin/find'],
  grep: ['/bin/grep', '/usr/bin/grep'],
  mkdir: ['/bin/mkdir', '/usr/bin/mkdir'],
  touch: ['/usr/bin/touch', '/bin/touch'],
  cp: ['/bin/cp', '/usr/bin/cp'],
  mv: ['/bin/mv', '/usr/bin/mv'],
  rm: ['/bin/rm', '/usr/bin/rm'],
  echo: ['/bin/echo', '/usr/bin/echo'],
  uname: ['/bin/uname', '/usr/bin/uname'],
  whoami: ['/usr/bin/whoami', '/bin/whoami'],
  id: ['/usr/bin/id', '/bin/id'],
  df: ['/bin/df', '/usr/bin/df'],
  free: ['/usr/bin/free', '/bin/free'],
  ps: ['/bin/ps', '/usr/bin/ps'],
  which: ['/usr/bin/which', '/bin/which'],
  env: ['/usr/bin/env', '/bin/env'],
  python3: ['/usr/bin/python3', '/usr/local/bin/python3'],
  node: ['/usr/local/bin/node', '/usr/bin/node'],
  npm: ['/usr/local/bin/npm', '/usr/bin/npm'],
  npx: ['/usr/local/bin/npx', '/usr/bin/npx'],
  curl: ['/usr/bin/curl', '/bin/curl'],
  git: ['/usr/bin/git'],
  unzip: ['/usr/bin/unzip'],
  sqlite3: ['/usr/bin/sqlite3'],
  chmod: ['/bin/chmod', '/usr/bin/chmod'],
  bash: ['/bin/bash', '/usr/bin/bash'],
  sh: ['/bin/sh', '/usr/bin/sh'],
  adb: ['/opt/android-sdk/platform-tools/adb', '/usr/bin/adb'],
};

function resolveBinaryPath(cmd: string): string | null {
  const candidates = ALLOWED_BINARIES[cmd];
  if (!candidates) return null;
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return null;
}

export async function runSandboxCommand(
  userId: string,
  rawCommand: string
): Promise<{ ok: boolean; exitCode: number; stdout: string; stderr: string; command: string }> {
  const trimmed = (rawCommand || '').trim();
  if (!trimmed) {
    throw new Error('Command cannot be empty.');
  }
  if (/[;&|`$<>]/.test(trimmed)) {
    throw new Error(
      'Shell chaining operators (;, |, &, `, $, <, >) are disabled for security. Write a script file in the sandbox and run it with "bash script.sh", "python3 app.py", or "node app.js".'
    );
  }

  const tokens = splitArgs(trimmed);
  if (tokens.length === 0) throw new Error('Empty command.');

  const cmd = tokens[0];
  const args = tokens.slice(1);
  const binPath = resolveBinaryPath(cmd);
  if (!binPath) {
    throw new Error(
      `Command "${cmd}" is not in the sandbox allowlist. Allowed: ${Object.keys(ALLOWED_BINARIES).join(', ')}.`
    );
  }

  const sandboxDir = getUserSandboxDir(userId);
  const activePort = activeSandboxServers.get(userId)?.port || null;

  // Guard file/path arguments against escaping the confined sandbox directory
  for (const arg of args) {
    if (arg === '..' || arg.includes('../') || arg.startsWith('/etc') || arg.startsWith('/proc') || arg.startsWith('/app')) {
      throw new Error(`Access outside sandbox directory is blocked: "${arg}"`);
    }
    if (arg.startsWith('/') && !arg.startsWith(sandboxDir)) {
      throw new Error(`Absolute paths outside your sandbox (${sandboxDir}) are blocked.`);
    }
    if (cmd === 'curl' && /^https?:\/\//i.test(arg)) {
      const parsed = new URL(arg);
      const isLocalSandbox =
        activePort !== null &&
        (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') &&
        Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80)) === activePort;
      if (!isLocalSandbox) {
        const check = await validateTargetUrl(arg);
        if (!check.valid) {
          throw new Error(`curl URL blocked by SSRF policy: ${check.reason}`);
        }
      }
    }
  }

  // Block inline -c / -e arbitrary escapes on bash/sh; allow script file execution inside sandbox
  if ((cmd === 'bash' || cmd === 'sh') && args.includes('-c')) {
    throw new Error('Inline "-c" is blocked. Save your commands into a .sh file in the sandbox and run "bash script.sh".');
  }

  try {
    const { stdout, stderr } = await execFileAsync(binPath, args, {
      cwd: sandboxDir,
      env: getSafeEnv({ HOME: sandboxDir }),
      timeout: 20_000,
      maxBuffer: 1024 * 1024,
    });
    return {
      ok: true,
      exitCode: 0,
      stdout: sanitizeUntrustedText(stdout || '', 12000),
      stderr: sanitizeUntrustedText(stderr || '', 4000),
      command: trimmed,
    };
  } catch (err: any) {
    return {
      ok: false,
      exitCode: typeof err?.code === 'number' ? err.code : 1,
      stdout: sanitizeUntrustedText(String(err?.stdout || ''), 12000),
      stderr: sanitizeUntrustedText(String(err?.stderr || err?.message || 'Execution failed'), 4000),
      command: trimmed,
    };
  }
}

function getFreeLoopbackPort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close();
        reject(new Error('Could not allocate loopback port.'));
        return;
      }
      const port = addr.port;
      srv.close(() => resolve(port));
    });
  });
}

export function getSandboxServerStatus(userId: string): SandboxServerState {
  const srv = activeSandboxServers.get(userId);
  if (!srv) {
    return { running: false, port: null, url: null, entryFile: null, runtime: null, logs: [], startedAt: null };
  }
  return {
    running: true,
    port: srv.port,
    url: `http://127.0.0.1:${srv.port}`,
    entryFile: srv.entryFile,
    runtime: srv.runtime,
    logs: [...srv.logs],
    startedAt: srv.startedAt,
  };
}

export function getActiveSandboxPort(userId: string): number | null {
  return activeSandboxServers.get(userId)?.port ?? null;
}

export async function stopSandboxServer(userId: string): Promise<void> {
  const existing = activeSandboxServers.get(userId);
  if (!existing) return;
  try {
    existing.proc.kill('SIGTERM');
  } catch {
    // ignore
  }
  activeSandboxServers.delete(userId);
}

export async function startSandboxServer(
  userId: string,
  entryFile = 'server.js'
): Promise<SandboxServerState> {
  await stopSandboxServer(userId);
  const sandboxDir = getUserSandboxDir(userId);
  const cleanEntry = entryFile.replace(/^\/+/, '');
  const fullEntry = resolveConfinedPath(sandboxDir, [cleanEntry]);
  if (!fs.existsSync(fullEntry)) {
    throw new Error(`Entry file "${cleanEntry}" does not exist in your sandbox.`);
  }

  const runtime: 'node' | 'python3' = cleanEntry.endsWith('.py') ? 'python3' : 'node';
  const binPath = resolveBinaryPath(runtime);
  if (!binPath) throw new Error(`Runtime ${runtime} is not installed.`);

  const port = await getFreeLoopbackPort();
  const proc = spawn(binPath, [cleanEntry], {
    cwd: sandboxDir,
    env: getSafeEnv({ HOME: sandboxDir, PORT: String(port), HOST: '127.0.0.1' }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const runtimeState: ManagedServerRuntime = {
    proc,
    port,
    entryFile: cleanEntry,
    runtime,
    logs: [`[SANDBOX] Starting ${runtime} ${cleanEntry} on http://127.0.0.1:${port}`],
    startedAt: new Date().toISOString(),
  };

  const pushLog = (prefix: string, chunk: Buffer) => {
    const lines = chunk
      .toString('utf8')
      .split(/\r?\n/)
      .filter(Boolean)
      .slice(-20);
    for (const line of lines) {
      runtimeState.logs.push(`${prefix} ${sanitizeUntrustedText(line, 300)}`);
    }
    if (runtimeState.logs.length > 80) {
      runtimeState.logs = runtimeState.logs.slice(-80);
    }
  };

  proc.stdout?.on('data', (d) => pushLog('[STDOUT]', d));
  proc.stderr?.on('data', (d) => pushLog('[STDERR]', d));
  proc.on('exit', (code) => {
    runtimeState.logs.push(`[EXIT] Process exited with code ${code}`);
    if (activeSandboxServers.get(userId)?.proc === proc) {
      activeSandboxServers.delete(userId);
    }
  });

  activeSandboxServers.set(userId, runtimeState);

  // Wait up to 4 seconds for server port readiness
  const deadline = Date.now() + 4000;
  while (Date.now() < deadline) {
    if (!activeSandboxServers.has(userId)) {
      throw new Error(`Sandbox server exited early:\n${runtimeState.logs.join('\n')}`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`);
      if (res.status > 0) break;
    } catch {
      await new Promise((r) => setTimeout(r, 200));
    }
  }

  return getSandboxServerStatus(userId);
}

// Built-in practice web/CLI apps that users or the AI Agent can deploy & test immediately
export interface SandboxTemplateSpec {
  id: 'buggy-shop' | 'auth-portal' | 'todo-python';
  name: string;
  description: string;
  entryFile: string;
  files: Record<string, string>;
}

export const SANDBOX_TEMPLATES: SandboxTemplateSpec[] = [
  {
    id: 'buggy-shop',
    name: 'NovaCart Demo Store (With Intentional QA Bugs)',
    description:
      'Mini Node e-commerce store containing negative promo calculation bugs, HTTP 500 empty-cart checkout error, uncaught JS console errors, and mobile horizontal overflow.',
    entryFile: 'server.js',
    files: {
      'server.js': `const http = require('http');
const PORT = Number(process.env.PORT || 4201);

const HTML = \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>NovaCart Sandbox Store</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #0f172a; color: #f8fafc; margin: 0; padding: 24px; }
    .banner { width: 520px; background: #1e293b; padding: 12px; border-radius: 8px; margin-bottom: 16px; }
    .card { max-width: 640px; background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 20px; }
    input, button { padding: 8px 12px; border-radius: 6px; border: 1px solid #475569; margin: 4px; }
    button { background: #2563eb; color: #fff; border: none; cursor: pointer; }
    .err { color: #f87171; margin-top: 8px; }
  </style>
</head>
<body>
  <div class="banner">NovaCart Express Checkout · Flash Sale Today Only · Use code FREE999</div>
  <div class="card">
    <h1>NovaCart Checkout</h1>
    <p>Pro Mechanical Keyboard — $89.00</p>
    <div>
      <label for="qty">Quantity:</label>
      <input id="qty" name="qty" type="number" value="1" />
      <button id="add-btn" type="button">Add to Cart</button>
    </div>
    <div style="margin-top:12px;">
      <input id="promo" name="promo" placeholder="Promo code (try FREE999)" />
      <button id="apply-promo" type="button">Apply Promo</button>
    </div>
    <p>Total: <strong id="total">$89.00</strong></p>
    <div>
      <input id="email" name="email" placeholder="Customer email" />
      <button id="checkout-btn" type="button">Complete Checkout</button>
    </div>
    <div id="status" role="alert" class="err"></div>
  </div>
  <script>
    let cartTotal = 89;
    let items = 1;
    document.getElementById('add-btn').onclick = () => {
      const q = Number(document.getElementById('qty').value || 0);
      items += q;
      cartTotal += q * 89;
      document.getElementById('total').textContent = '$' + cartTotal.toFixed(2);
    };
    document.getElementById('apply-promo').onclick = async () => {
      const code = document.getElementById('promo').value.trim();
      if (code === 'FREE999') {
        // Intentional QA bug: negative total allowed
        cartTotal = cartTotal - 500;
        document.getElementById('total').textContent = '$' + cartTotal.toFixed(2);
        return;
      }
      const res = await fetch('/api/promo?code=' + encodeURIComponent(code));
      if (!res.ok) {
        console.error('Promo API failure:', res.status);
        document.getElementById('status').textContent = 'Promo verification failed (' + res.status + ')';
      }
    };
    document.getElementById('checkout-btn').onclick = async () => {
      const email = document.getElementById('email').value;
      const res = await fetch('/api/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, total: cartTotal, items })
      });
      const data = await res.json();
      document.getElementById('status').textContent = data.message || data.error;
    };
  </script>
</body>
</html>\`;

const srv = http.createServer((req, res) => {
  if (req.url === '/' || req.url.startsWith('/?')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(HTML);
  }
  if (req.url.startsWith('/api/promo')) {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Promo service crashed unexpectedly' }));
  }
  if (req.url === '/api/checkout' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      const parsed = JSON.parse(body || '{}');
      if (!parsed.email) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: 'Unhandled TypeError: cannot read email domain of empty string' }));
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: 'Order confirmed for ' + parsed.email }));
    });
    return;
  }
  res.writeHead(404);
  res.end('Not Found');
});
srv.listen(PORT, '127.0.0.1', () => console.log('NovaCart running on ' + PORT));
`,
    },
  },
  {
    id: 'auth-portal',
    name: 'CloudGate Auth Portal (With Validation & JS Bugs)',
    description:
      'Login and account portal featuring uncaught JS exception on Forgot Password, broken /api/session endpoint, and missing password validation.',
    entryFile: 'server.js',
    files: {
      'server.js': `const http = require('http');
const PORT = Number(process.env.PORT || 4202);

const HTML = \`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>CloudGate Portal</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #090d16; color: #e2e8f0; padding: 32px; }
    .box { max-width: 420px; margin: 0 auto; background: #111827; border: 1px solid #1f2937; padding: 24px; border-radius: 12px; }
    input { width: 100%; padding: 10px; margin: 8px 0; background: #030712; color: #fff; border: 1px solid #374151; border-radius: 6px; box-sizing: border-box; }
    button { padding: 10px 14px; border-radius: 6px; border: none; background: #0284c7; color: #fff; cursor: pointer; margin-right: 8px; }
  </style>
</head>
<body>
  <div class="box">
    <h1>CloudGate Sign In</h1>
    <form id="login-form">
      <input id="email" name="email" type="text" placeholder="Work email" />
      <input id="password" name="password" type="password" placeholder="Password" />
      <button id="submit-btn" type="submit">Sign In</button>
      <button id="forgot-btn" type="button">Forgot Password</button>
    </form>
    <div id="msg" role="alert" style="margin-top:12px;color:#fbbf24;"></div>
  </div>
  <script>
    document.getElementById('login-form').onsubmit = async (e) => {
      e.preventDefault();
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: document.getElementById('email').value,
          password: document.getElementById('password').value
        })
      });
      const data = await res.json();
      document.getElementById('msg').textContent = data.message || data.error;
    };
    document.getElementById('forgot-btn').onclick = () => {
      // Intentional uncaught TypeError bug for QA discovery
      const modal = window.nonExistentModalHelper.open();
      console.log(modal);
    };
  </script>
</body>
</html>\`;

http.createServer((req, res) => {
  if (req.url === '/') {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    return res.end(HTML);
  }
  if (req.url === '/api/login' && req.method === 'POST') {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ error: 'Database pool timeout during auth lookup (HTTP 500)' }));
  }
  res.writeHead(404);
  res.end('Not found');
}).listen(PORT, '127.0.0.1', () => console.log('CloudGate Portal listening on ' + PORT));
`,
    },
  },
  {
    id: 'todo-python',
    name: 'Python Task Manager Web App (Python 3 HTTP Server)',
    description:
      'Lightweight Python 3 HTTP web application inside the Linux sandbox allowing file/API creation and Playwright UI testing.',
    entryFile: 'app.py',
    files: {
      'app.py': `import os, json
from http.server import BaseHTTPRequestHandler, HTTPServer

PORT = int(os.environ.get("PORT", "4203"))
TASKS = ["Audit API rate limits", "Verify mobile responsiveness"]

HTML = """<!doctype html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>PyTask Sandbox</title>
<style>
body{font-family:system-ui,sans-serif;background:#0b1120;color:#f1f5f9;padding:28px;}
.card{max-width:520px;background:#1e293b;padding:20px;border-radius:10px;border:1px solid #334155;}
input,button{padding:8px 12px;border-radius:6px;border:1px solid #475569;}
button{background:#2563eb;color:#fff;border:none;cursor:pointer;}
</style></head>
<body><div class="card">
<h1>PyTask Tracker</h1>
<input id="task-input" placeholder="Enter new task..." />
<button id="add-task" type="button">Add Task</button>
<ul id="task-list"></ul>
</div>
<script>
async function refresh(){
  const r = await fetch('/api/tasks');
  const d = await r.json();
  document.getElementById('task-list').innerHTML = d.tasks.map(t => '<li>' + t + '</li>').join('');
}
document.getElementById('add-task').onclick = async () => {
  const val = document.getElementById('task-input').value;
  await fetch('/api/tasks', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({task: val}) });
  document.getElementById('task-input').value = '';
  refresh();
};
refresh();
</script></body></html>"""

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/":
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.end_headers()
            self.wfile.write(HTML.encode())
        elif self.path == "/api/tasks":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"tasks": TASKS}).encode())
        else:
            self.send_response(404)
            self.end_headers()
    def do_POST(self):
        if self.path == "/api/tasks":
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length) or "{}")
            TASKS.append(str(data.get("task", "")))
            self.send_response(201)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps({"ok": True}).encode())

HTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
`,
    },
  },
];

export async function installSandboxTemplate(
  userId: string,
  templateId: string,
  autoStart = true
): Promise<{ files: SandboxFileEntry[]; server: SandboxServerState }> {
  const tpl = SANDBOX_TEMPLATES.find((t) => t.id === templateId);
  if (!tpl) throw new Error('Unknown sandbox app template.');

  for (const [relPath, content] of Object.entries(tpl.files)) {
    writeSandboxFile(userId, relPath, content);
  }

  let server = getSandboxServerStatus(userId);
  if (autoStart) {
    server = await startSandboxServer(userId, tpl.entryFile);
  }
  return { files: listSandboxFiles(userId), server };
}

process.on('exit', () => {
  for (const [, srv] of activeSandboxServers) {
    try {
      srv.proc.kill('SIGTERM');
    } catch {
      // ignore
    }
  }
});
