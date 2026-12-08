import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Browser, BrowserContext, Page, chromium } from 'playwright-core';
import { SCREENSHOTS_DIR, db } from './db.ts';
import {
  isPrivateOrReservedIp,
  maskSensitiveData,
  resolveConfinedPath,
  sanitizeUntrustedText,
  validateTargetUrl,
} from './security.ts';

const PAYMENT_BLOCKLIST = [
  'stripe.com',
  'checkout.stripe.com',
  'api.stripe.com',
  'paypal.com',
  'braintreegateway.com',
  'adyen.com',
  'checkout.razorpay.com',
];

export interface InteractiveElementInfo {
  tag: string;
  role: string;
  text: string;
  type?: string;
  name?: string;
  id?: string;
  placeholder?: string;
  href?: string;
  selectorHint: string;
  disabled?: boolean;
}

export interface PageObservation {
  url: string;
  title: string;
  statusCode: number | null;
  viewport: { width: number; height: number };
  horizontalOverflow: boolean;
  headings: string[];
  visibleErrors: string[];
  interactiveElements: InteractiveElementInfo[];
  textSnippet: string;
  consoleErrors: string[];
  networkFailures: string[];
  screenshotId: string;
  screenshotBase64: string;
  screenshotUrl: string;
}

export interface ValidatedBrowserAction {
  action:
    | 'navigate'
    | 'click'
    | 'fill'
    | 'press_key'
    | 'select_option'
    | 'scroll'
    | 'check_responsive'
    | 'assert_visible'
    | 'wait_ms'
    | 'capture_screenshot';
  selector?: string;
  value?: string;
  url?: string;
  reasoning?: string;
}

const ALLOWED_KEYS = new Set([
  'Enter',
  'Tab',
  'Escape',
  'ArrowDown',
  'ArrowUp',
  'Backspace',
  'Space',
]);

export function detectChromiumExecutable(): string | null {
  const candidates = [
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
  ].filter(Boolean) as string[];

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }

  try {
    const defaultPath = chromium.executablePath();
    if (defaultPath && fs.existsSync(defaultPath)) {
      return defaultPath;
    }
  } catch {
    // No default playwright browser installed
  }
  return null;
}

export async function getPlaywrightStatus(): Promise<{
  status: 'connected' | 'not_configured' | 'error';
  executablePath: string | null;
  version: string | null;
  detail: string;
}> {
  const executablePath = detectChromiumExecutable();
  if (!executablePath) {
    return {
      status: 'not_configured',
      executablePath: null,
      version: null,
      detail: 'No Chromium binary found on host. Configure PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH.',
    };
  }

  try {
    const browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });
    const version = browser.version();
    await browser.close();
    return {
      status: 'connected',
      executablePath,
      version,
      detail: `Playwright Chromium ${version} ready for isolated headless sessions.`,
    };
  } catch (err) {
    return {
      status: 'error',
      executablePath,
      version: null,
      detail: err instanceof Error ? err.message : 'Failed to launch Playwright Chromium.',
    };
  }
}

export class IsolatedWebSession {
  private browser: Browser | null = null;
  private context: BrowserContext | null = null;
  private page: Page | null = null;
  private consoleErrors: string[] = [];
  private networkFailures: string[] = [];
  private lastStatusCode: number | null = null;
  private sessionId: string;
  private viewport: { width: number; height: number };
  private allowedLocalPort: number | null = null;

  constructor(sessionId: string, viewportStr = '1440x900', allowedLocalPort: number | null = null) {
    this.sessionId = sessionId;
    this.allowedLocalPort = allowedLocalPort;
    const [w, h] = viewportStr.split('x').map((n) => parseInt(n, 10));
    this.viewport = {
      width: Number.isFinite(w) && w >= 320 && w <= 2560 ? w : 1440,
      height: Number.isFinite(h) && h >= 480 && h <= 1600 ? h : 900,
    };
  }

  setAllowedLocalPort(port: number | null): void {
    this.allowedLocalPort = port;
  }

  private isAllowedSandboxUrl(rawUrl: string): string | null {
    if (!this.allowedLocalPort) return null;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'http:') return null;
      const host = parsed.hostname.toLowerCase();
      const port = Number(parsed.port || 80);
      if ((host === '127.0.0.1' || host === 'localhost') && port === this.allowedLocalPort) {
        return parsed.toString();
      }
      return null;
    } catch {
      return null;
    }
  }

  async start(initialUrl: string): Promise<void> {
    const executablePath = detectChromiumExecutable();
    if (!executablePath) {
      throw new Error('Playwright Chromium executable is not available in this environment.');
    }

    const sandboxUrl = this.isAllowedSandboxUrl(initialUrl);
    let normalizedStartUrl = sandboxUrl;
    if (!normalizedStartUrl) {
      const urlCheck = await validateTargetUrl(initialUrl);
      if (!urlCheck.valid || !urlCheck.normalizedUrl) {
        throw new Error(urlCheck.reason || 'Target URL blocked by SSRF policy.');
      }
      normalizedStartUrl = urlCheck.normalizedUrl;
    }

    this.browser = await chromium.launch({
      executablePath,
      headless: true,
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
    });

    this.context = await this.browser.newContext({
      viewport: this.viewport,
      ignoreHTTPSErrors: false,
      userAgent: 'EdgeCasePilot-QA-Agent/1.0 (Authorized Autonomous Testing)',
    });

    // Enforce SSRF & payment blocklist on every browser network request
    await this.context.route('**/*', async (route) => {
      const reqUrl = route.request().url();
      try {
        if (this.isAllowedSandboxUrl(reqUrl)) {
          return route.continue();
        }
        const parsed = new URL(reqUrl);
        if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') {
          return route.continue();
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          return route.abort('blockedbyclient');
        }
        const host = parsed.hostname.toLowerCase();
        if (
          host === 'localhost' ||
          host.endsWith('.local') ||
          host.endsWith('.internal') ||
          host === '169.254.169.254' ||
          (isPrivateOrReservedIp(host) && /^\d+\.\d+\.\d+\.\d+$/.test(host))
        ) {
          this.networkFailures.push(`Blocked restricted host request: ${maskSensitiveData(reqUrl)}`);
          return route.abort('blockedbyclient');
        }
        if (PAYMENT_BLOCKLIST.some((domain) => host === domain || host.endsWith(`.${domain}`))) {
          this.networkFailures.push(`Blocked real payment endpoint for safety: ${host}`);
          return route.abort('blockedbyclient');
        }
        return route.continue();
      } catch {
        return route.abort('blockedbyclient');
      }
    });

    this.page = await this.context.newPage();
    this.page.setDefaultTimeout(8000);
    this.page.setDefaultNavigationTimeout(15000);

    this.page.on('console', (msg) => {
      if (msg.type() === 'error') {
        this.consoleErrors.push(sanitizeUntrustedText(msg.text(), 400));
      }
    });

    this.page.on('pageerror', (err) => {
      this.consoleErrors.push(sanitizeUntrustedText(`Uncaught PageError: ${err.message}`, 400));
    });

    this.page.on('response', (res) => {
      if (res.status() >= 400) {
        this.networkFailures.push(`HTTP ${res.status()} ${res.request().method()} ${maskSensitiveData(res.url())}`);
      }
    });

    this.page.on('requestfailed', (req) => {
      const errText = req.failure()?.errorText || 'failed';
      if (errText !== 'net::ERR_ABORTED') {
        this.networkFailures.push(`RequestFailed (${errText}): ${maskSensitiveData(req.url())}`);
      }
    });

    const response = await this.page.goto(normalizedStartUrl, {
      waitUntil: 'domcontentloaded',
      timeout: 15000,
    });
    this.lastStatusCode = response ? response.status() : null;

    // Validate post-redirect destination against SSRF (unless explicitly targeting allowed sandbox port)
    const finalUrl = this.page.url();
    if (!this.isAllowedSandboxUrl(finalUrl)) {
      const postCheck = await validateTargetUrl(finalUrl);
      if (!postCheck.valid) {
        throw new Error(`Redirect destination blocked by SSRF policy: ${postCheck.reason}`);
      }
    }

    await this.page.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
  }

  isOpen(): boolean {
    return Boolean(this.page && !this.page.isClosed());
  }

  async observe(caption: string, testCaseId: string | null = null, persist = true): Promise<PageObservation> {
    if (!this.page) throw new Error('Browser session is not initialized.');

    const domSnapshot = await this.page.evaluate(() => {
      const headings = Array.from(document.querySelectorAll('h1, h2, h3'))
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean)
        .slice(0, 12);

      const errorCandidates = Array.from(
        document.querySelectorAll('[role="alert"], .error, .alert-danger, .text-red-500, .text-red-600, [aria-invalid="true"]')
      )
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean)
        .slice(0, 10);

      const interactiveEls = Array.from(
        document.querySelectorAll('a, button, input, select, textarea, [role="button"]')
      ).slice(0, 40);

      const interactiveElements = interactiveEls.map((el, idx) => {
        const tag = el.tagName.toLowerCase();
        const type = el.getAttribute('type') || undefined;
        const id = el.getAttribute('id') || undefined;
        const name = el.getAttribute('name') || undefined;
        const ariaLabel = el.getAttribute('aria-label') || undefined;
        const placeholder = el.getAttribute('placeholder') || undefined;
        const role = el.getAttribute('role') || tag;
        const href = tag === 'a' ? el.getAttribute('href') || undefined : undefined;
        const disabled = (el as HTMLButtonElement).disabled || el.getAttribute('aria-disabled') === 'true';

        let rawText = (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 80);
        if (!rawText && ariaLabel) rawText = ariaLabel;
        if (!rawText && placeholder) rawText = placeholder;

        let selectorHint = '';
        if (id && /^[a-zA-Z][\w-]*$/.test(id)) {
          selectorHint = `#${id}`;
        } else if (el.getAttribute('data-testid')) {
          selectorHint = `[data-testid="${el.getAttribute('data-testid')}"]`;
        } else if (name && /^[a-zA-Z0-9_.-]+$/.test(name)) {
          selectorHint = `${tag}[name="${name}"]`;
        } else if (ariaLabel && ariaLabel.length < 60 && !ariaLabel.includes('"')) {
          selectorHint = `${tag}[aria-label="${ariaLabel}"]`;
        } else if (rawText && (tag === 'button' || tag === 'a') && !rawText.includes('"') && rawText.length < 50) {
          selectorHint = `${tag}:has-text("${rawText}")`;
        } else {
          selectorHint = `${tag}:nth-of-type(${idx + 1})`;
        }

        return {
          tag,
          role,
          text: rawText,
          type,
          name,
          id,
          placeholder,
          href,
          selectorHint,
          disabled,
        };
      });

      const bodyText = (document.body?.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 1500);
      const horizontalOverflow = document.documentElement.scrollWidth > window.innerWidth + 2;

      return {
        headings,
        visibleErrors: errorCandidates,
        interactiveElements,
        textSnippet: bodyText,
        horizontalOverflow,
      };
    });

    const screenshotBuffer = await this.page.screenshot({
      type: 'jpeg',
      quality: 75,
      fullPage: false,
    });

    const screenshotId = crypto.randomUUID();
    if (persist) {
      const sessionShotDir = resolveConfinedPath(SCREENSHOTS_DIR, [this.sessionId]);
      fs.mkdirSync(sessionShotDir, { recursive: true });
      const filename = `${screenshotId}.jpg`;
      const filePath = resolveConfinedPath(sessionShotDir, [filename]);
      fs.writeFileSync(filePath, screenshotBuffer);

      const createdAt = new Date().toISOString();
      db.prepare(
        `INSERT INTO screenshots (id, session_id, test_case_id, filename, caption, masked, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(screenshotId, this.sessionId, testCaseId, filename, sanitizeUntrustedText(caption, 200), 1, createdAt);
    }

    const recentConsole = this.consoleErrors.slice(-15);
    const recentNetwork = this.networkFailures.slice(-15);

    return {
      url: this.page.url(),
      title: sanitizeUntrustedText(await this.page.title(), 200),
      statusCode: this.lastStatusCode,
      viewport: this.page.viewportSize() || this.viewport,
      horizontalOverflow: domSnapshot.horizontalOverflow,
      headings: domSnapshot.headings.map((h) => sanitizeUntrustedText(h, 150)),
      visibleErrors: domSnapshot.visibleErrors.map((e) => sanitizeUntrustedText(e, 250)),
      interactiveElements: domSnapshot.interactiveElements.map((el) => ({
        ...el,
        text: sanitizeUntrustedText(el.text, 100),
      })),
      textSnippet: sanitizeUntrustedText(domSnapshot.textSnippet, 1500),
      consoleErrors: recentConsole,
      networkFailures: recentNetwork,
      screenshotId,
      screenshotBase64: screenshotBuffer.toString('base64'),
      screenshotUrl: `/api/sessions/${this.sessionId}/screenshots/${screenshotId}`,
    };
  }

  async executeAction(rawAction: ValidatedBrowserAction): Promise<{
    executed: boolean;
    summary: string;
    maskedLog: string;
  }> {
    if (!this.page) throw new Error('Browser session is not initialized.');

    const action = rawAction.action;

    switch (action) {
      case 'navigate': {
        if (!rawAction.url) throw new Error('Missing URL for navigate action.');
        let targetDest = this.isAllowedSandboxUrl(rawAction.url);
        if (!targetDest) {
          const check = await validateTargetUrl(rawAction.url);
          if (!check.valid || !check.normalizedUrl) {
            throw new Error(`Navigation blocked: ${check.reason}`);
          }
          targetDest = check.normalizedUrl;
        }
        const res = await this.page.goto(targetDest, { waitUntil: 'domcontentloaded', timeout: 12000 });
        this.lastStatusCode = res ? res.status() : null;
        if (!this.isAllowedSandboxUrl(this.page.url())) {
          const postCheck = await validateTargetUrl(this.page.url());
          if (!postCheck.valid) {
            throw new Error(`Redirect blocked by SSRF policy: ${postCheck.reason}`);
          }
        }
        await this.page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
        return {
          executed: true,
          summary: `Navigated to ${this.page.url()} (HTTP ${this.lastStatusCode ?? 'unknown'})`,
          maskedLog: `navigate -> ${this.page.url()}`,
        };
      }

      case 'click': {
        const selector = (rawAction.selector || '').trim();
        if (!selector || selector.length > 200) throw new Error('Invalid selector for click.');
        // Safety check: avoid clicking destructive/payment buttons
        const lowerSel = selector.toLowerCase();
        if (/(delete account|pay now|complete purchase|place order|confirm payment)/.test(lowerSel)) {
          throw new Error(`Action blocked by safety guard: refuses to click destructive/payment control (${selector}).`);
        }
        const locator = this.page.locator(selector).first();
        await locator.waitFor({ state: 'visible', timeout: 6000 });
        await locator.click({ timeout: 6000 });
        await this.page.waitForLoadState('networkidle', { timeout: 2500 }).catch(() => {});
        return {
          executed: true,
          summary: `Clicked element matching "${selector}"`,
          maskedLog: `click -> ${selector}`,
        };
      }

      case 'fill': {
        const selector = (rawAction.selector || '').trim();
        const value = rawAction.value ?? '';
        if (!selector || selector.length > 200) throw new Error('Invalid selector for fill.');
        const locator = this.page.locator(selector).first();
        await locator.waitFor({ state: 'visible', timeout: 6000 });
        const inputType = (await locator.getAttribute('type')) || '';
        const isSensitive =
          inputType.toLowerCase() === 'password' ||
          /(password|secret|token|cvv|card|ssn)/i.test(selector);
        await locator.fill(String(value).slice(0, 500), { timeout: 6000 });
        const safeValue = isSensitive ? '[REDACTED]' : sanitizeUntrustedText(value, 60);
        return {
          executed: true,
          summary: `Filled "${selector}" with "${safeValue}"`,
          maskedLog: `fill -> ${selector} = ${safeValue}`,
        };
      }

      case 'press_key': {
        const key = rawAction.value || 'Enter';
        if (!ALLOWED_KEYS.has(key)) {
          throw new Error(`Key "${key}" is not in the allowlisted keyboard actions.`);
        }
        if (rawAction.selector) {
          await this.page.locator(rawAction.selector).first().press(key, { timeout: 5000 });
        } else {
          await this.page.keyboard.press(key);
        }
        await this.page.waitForLoadState('networkidle', { timeout: 2000 }).catch(() => {});
        return {
          executed: true,
          summary: `Pressed key "${key}"`,
          maskedLog: `press_key -> ${key}`,
        };
      }

      case 'select_option': {
        const selector = (rawAction.selector || '').trim();
        const value = rawAction.value ?? '';
        if (!selector) throw new Error('Selector required for select_option.');
        await this.page.locator(selector).first().selectOption(value, { timeout: 5000 });
        return {
          executed: true,
          summary: `Selected option "${sanitizeUntrustedText(value, 50)}" on "${selector}"`,
          maskedLog: `select_option -> ${selector}`,
        };
      }

      case 'scroll': {
        const dir = (rawAction.value || 'down').toLowerCase();
        await this.page.evaluate((direction) => {
          if (direction === 'top') window.scrollTo(0, 0);
          else if (direction === 'bottom') window.scrollTo(0, document.body.scrollHeight);
          else if (direction === 'up') window.scrollBy(0, -500);
          else window.scrollBy(0, 500);
        }, dir);
        await this.page.waitForTimeout(350);
        return {
          executed: true,
          summary: `Scrolled page (${dir})`,
          maskedLog: `scroll -> ${dir}`,
        };
      }

      case 'check_responsive': {
        const mode = (rawAction.value || 'mobile').toLowerCase();
        const size = mode === 'desktop' ? { width: 1440, height: 900 } : { width: 390, height: 844 };
        await this.page.setViewportSize(size);
        await this.page.waitForTimeout(400);
        const overflow = await this.page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth + 2
        );
        return {
          executed: true,
          summary: `Switched viewport to ${size.width}x${size.height} (${mode}); horizontalOverflow=${overflow}`,
          maskedLog: `check_responsive -> ${size.width}x${size.height} overflow=${overflow}`,
        };
      }

      case 'assert_visible': {
        const selector = (rawAction.selector || '').trim();
        if (!selector) throw new Error('Selector required for assert_visible.');
        const isVisible = await this.page.locator(selector).first().isVisible();
        return {
          executed: true,
          summary: `Visibility assertion on "${selector}": ${isVisible ? 'VISIBLE' : 'NOT VISIBLE'}`,
          maskedLog: `assert_visible -> ${selector} (${isVisible})`,
        };
      }

      case 'wait_ms': {
        const ms = Math.min(Math.max(parseInt(rawAction.value || '1000', 10) || 1000, 100), 3000);
        await this.page.waitForTimeout(ms);
        return {
          executed: true,
          summary: `Waited ${ms}ms for async UI state`,
          maskedLog: `wait_ms -> ${ms}ms`,
        };
      }

      case 'capture_screenshot': {
        return {
          executed: true,
          summary: 'Captured verification screenshot',
          maskedLog: 'capture_screenshot',
        };
      }

      default:
        throw new Error(`Unsupported automation action: ${String(action)}`);
    }
  }

  getAllConsoleErrors(): string[] {
    return [...this.consoleErrors];
  }

  getAllNetworkFailures(): string[] {
    return [...this.networkFailures];
  }

  async close(): Promise<void> {
    try {
      await this.context?.close();
    } catch {
      // ignore
    }
    try {
      await this.browser?.close();
    } catch {
      // ignore
    }
    this.page = null;
    this.context = null;
    this.browser = null;
  }
}
