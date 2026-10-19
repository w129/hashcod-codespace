import { chromium, type Browser, type BrowserContext, type Page, type Route, type Frame, type Locator, type Dialog } from 'playwright';
import { homedir } from 'node:os';
import { join } from 'node:path';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const PRIVACY_SELECTOR = 'input, textarea, [contenteditable="true"], [data-webmcp-private], [data-ai-result="secret"], [data-webmcp-sensitive], [data-file-code], [data-otp]';
type Outcome = { kind: 'result'; result: unknown } | { kind: 'error'; error: unknown };

export function platformOrigin(value = 'https://hashcodcodespace.dev'): string {
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname)))) {
    throw new Error('HASHCOD_PLATFORM_ORIGIN must be an HTTPS origin, or HTTP loopback origin.');
  }
  return url.origin;
}

export function cdpEndpoint(value: string): string {
  const url = new URL(value);
  if (!LOOPBACK.has(url.hostname) || url.username || url.password ||
      !['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol)) {
    throw new Error('HASHCOD_CDP_URL must be an explicit loopback CDP endpoint.');
  }
  return url.href;
}

export class HashcodBrowser {
  readonly origin: string;
  private browser?: Browser;
  private context?: BrowserContext;
  private page?: Page;
  private attached = false;
  private startup?: Promise<Page>;
  private navigationGuard?: (route: Route) => Promise<void>;
  private paused: boolean | undefined;
  private pendingDialog?: { dialog: Dialog; origin: string; allowed: boolean; type: string; message: string };
  private dialogWaiter?: () => void;
  private operation?: Promise<Outcome>;

  constructor(private env: NodeJS.ProcessEnv = process.env) {
    this.origin = platformOrigin(env.HASHCOD_PLATFORM_ORIGIN);
    if (env.HASHCOD_CDP_URL) cdpEndpoint(env.HASHCOD_CDP_URL);
  }

  private async start(): Promise<Page> {
    if (this.env.HASHCOD_CDP_URL) {
      this.attached = true;
      this.browser = await chromium.connectOverCDP(cdpEndpoint(this.env.HASHCOD_CDP_URL));
      this.context = this.browser.contexts()[0];
      if (!this.context) throw new Error('The CDP browser has no browser context.');
      // Use our own tab; never inspect or manipulate unrelated user tabs.
      this.page = await this.context.newPage();
    } else {
      this.context = await chromium.launchPersistentContext(
        this.env.HASHCOD_BROWSER_PROFILE || join(homedir(), '.hashcod', 'mcp-browser-profile'),
        { headless: this.env.HASHCOD_MCP_HEADLESS === '1',
          executablePath: this.env.CHROMIUM_PATH || undefined,
          viewport: { width: 1440, height: 1000 }, acceptDownloads: false,
          serviceWorkers: 'block' }
      );
      this.page = this.context.pages()[0] || await this.context.newPage();
    }
    const page = this.page;
    this.navigationGuard = async route => {
      // Subresources may use the site's existing CDN; document navigation cannot leave its origin.
      const request = route.request();
      if (!request.isNavigationRequest()) { await route.continue(); return; }
      const requestPage = request.frame().page();
      // In CDP mode this shared context can include unrelated user tabs. Leave them untouched.
      if (requestPage !== page && await requestPage.opener() !== page) {
        await route.continue();
        return;
      }
      if (request.isNavigationRequest() && new URL(request.url()).origin !== this.origin) {
        await route.abort('blockedbyclient');
      } else await route.continue();
    };
    // Context routing also blocks the first navigation of a popup, before its page event fires.
    await this.context.route('**/*', this.navigationGuard);
    page.on('popup', popup => { void popup.close(); });
    // Track the bridge's manual stop state even while a native dialog blocks page JavaScript.
    await page.exposeBinding('__hashcodMcpPauseState', ({ frame }, paused) => {
      if (frame === page.mainFrame() && typeof paused === 'boolean') this.paused = paused;
    });
    await page.addInitScript(() => {
      window.addEventListener('hashcod:webmcp-status', () => {
        const bridge = (window as any).HashcodWebMCP;
        if (bridge) void (window as any).__hashcodMcpPauseState(Boolean(bridge.status().paused)).catch(() => {});
      });
    });
    page.on('dialog', dialog => {
      const pending = this.pendingDialog = { dialog, origin: new URL(page.url()).origin,
        allowed: this.paused === false, type: dialog.type(), message: dialog.message().slice(0, 1200) };
      this.dialogWaiter?.();
      // Fixed, read-free probe resumes only after a person or hashcod_dialog handles the modal.
      // This also clears stale state after direct human interaction in the headed browser.
      void page.evaluate(() => true).then(() => {
        if (this.pendingDialog === pending) this.pendingDialog = undefined;
      }).catch(() => { if (this.pendingDialog === pending) this.pendingDialog = undefined; });
    });
    let openedDialog: () => void = () => {};
    const startupDialog = new Promise<void>(resolve => { openedDialog = () => resolve(); page.once('dialog', openedDialog); });
    try {
      await Promise.race([page.goto(this.origin, { waitUntil: 'domcontentloaded', timeout: 30000 }), startupDialog]);
    } finally { page.off('dialog', openedDialog); }
    return page;
  }

  private async ready(reconnect = false): Promise<Page> {
    if (!this.startup) this.startup = this.start().catch(error => { this.startup = undefined; throw error; });
    const page = await this.startup;
    if (page.isClosed()) throw new Error('Hashcod browser tab closed. Restart this MCP server.');
    if (new URL(page.url()).origin !== this.origin) {
      if (!reconnect) throw new Error('Browser is outside the configured Hashcod origin. Run hashcod_connect to reopen it.');
      await page.goto(this.origin, { waitUntil: 'domcontentloaded', timeout: 30000 });
    }
    if (!this.pendingDialog) {
      await page.waitForFunction(() => Boolean((window as any).HashcodWebMCP?.execute), { }, { timeout: 15000 });
      this.paused = await page.evaluate(() => Boolean((window as any).HashcodWebMCP.status().paused));
    }
    return page;
  }

  private dialogInfo(): { type: string; message: string } | undefined {
    return this.pendingDialog && this.paused !== true ? { type: this.pendingDialog.type, message: this.pendingDialog.message } : undefined;
  }

  private async awaitOperation(): Promise<unknown> {
    if (this.pendingDialog) return { ok: true, operationPending: Boolean(this.operation), dialog: this.dialogInfo() };
    if (!this.operation) return { ok: true, operationPending: false };
    const operation = this.operation;
    let timer: NodeJS.Timeout | undefined;
    const signal = new Promise<{ kind: 'dialog' }>(resolve => { this.dialogWaiter = () => resolve({ kind: 'dialog' }); });
    const timeout = new Promise<{ kind: 'timeout' }>(resolve => { timer = setTimeout(() => resolve({ kind: 'timeout' }), 10000); });
    try {
      const outcome = await Promise.race([operation, signal, timeout]);
      if (outcome.kind === 'dialog' || outcome.kind === 'timeout') return { ok: true, operationPending: true, ...(this.pendingDialog ? { dialog: this.dialogInfo() } : {}) };
      if (this.operation === operation) this.operation = undefined;
      if (outcome.kind === 'error') throw outcome.error;
      return outcome.result;
    } finally {
      if (timer) clearTimeout(timer);
      this.dialogWaiter = undefined;
    }
  }

  async connect(): Promise<unknown> {
    const page = await this.ready(true);
    if (this.pendingDialog && this.paused === true) return { ok: false, error: 'paused' };
    if (this.pendingDialog) return { connected: true, operationPending: Boolean(this.operation), dialog: this.dialogInfo() };
    if (this.operation) return this.awaitOperation();
    return page.evaluate(() => {
      const bridge = (window as any).HashcodWebMCP;
      return { connected: true, version: bridge.version, status: bridge.status(), tools: bridge.listTools() };
    });
  }

  async execute(name: string, args: Record<string, unknown>): Promise<unknown> {
    const page = await this.ready();
    if (this.pendingDialog && this.paused === true) return { ok: false, error: 'paused' };
    if (this.pendingDialog) return { ok: false, error: 'native_dialog_pending', dialog: this.dialogInfo() };
    if (this.operation) return this.awaitOperation();
    // This function is fixed application code. No model-provided JavaScript or selectors are accepted.
    const work = page.evaluate(async ({ name, args, origin }) => {
      if (location.origin !== origin) throw new Error('Origin changed.');
      return (window as any).HashcodWebMCP.execute(name, args);
    }, { name, args, origin: this.origin });
    this.operation = work.then(result => ({ kind: 'result' as const, result }), error => ({ kind: 'error' as const, error }));
    const operation = this.operation;
    // Keep a completed result until awaitOperation consumes it, including after manual dialog handling.
    const result = await this.awaitOperation();
    if (!(result && typeof result === 'object' && 'operationPending' in result && result.operationPending)) {
      if (this.operation === operation) this.operation = undefined;
    }
    return result;
  }

  async dialog(action: 'accept' | 'dismiss', promptText?: string): Promise<unknown> {
    const page = this.page, pending = this.pendingDialog;
    if (!page || page.isClosed() || !pending) return { ok: false, error: 'no_pending_dialog' };
    if (new URL(page.url()).origin !== this.origin || pending.origin !== this.origin) return { ok: false, error: 'dialog_origin_changed' };
    if (this.paused === true) return { ok: false, error: 'paused' };
    if (!pending.allowed || this.paused !== false) return { ok: false, error: 'manual_dialog_handoff_required' };
    if (promptText !== undefined && (pending.type !== 'prompt' || action !== 'accept')) return { ok: false, error: 'prompt_text_requires_prompt_accept' };
    if (action === 'accept') await pending.dialog.accept(promptText);
    else await pending.dialog.dismiss();
    if (this.pendingDialog === pending) this.pendingDialog = undefined;
    if (!this.operation) return { ok: true, dialogHandled: true };
    const operation = this.operation;
    const result = await this.awaitOperation();
    const waiting = Boolean(result && typeof result === 'object' && 'operationPending' in result && result.operationPending);
    if (!waiting && this.operation === operation) this.operation = undefined;
    return { ok: !(result && typeof result === 'object' && 'ok' in result && result.ok === false), dialogHandled: true,
      ...(waiting ? { operationPending: true, ...(this.pendingDialog ? { dialog: this.dialogInfo() } : {}) } : {}), result };
  }

  async screenshot(): Promise<Buffer> {
    const page = await this.ready();
    if (this.pendingDialog) throw new Error('A native dialog is pending. Use hashcod_dialog or handle it manually in the browser.');
    const selectors = await page.evaluate(() => {
      const bridge = (window as any).HashcodWebMCP;
      if (bridge.status().paused) throw new Error('AI access is paused. Resume it manually in Hashcod.');
      return Array.isArray(bridge.privacySelectors) ? bridge.privacySelectors.filter((s: unknown) => typeof s === 'string') : [];
    });
    const masks: Locator[] = [];
    let framesVisited = 0;
    const maskFrame = async (frame: Frame, depth: number): Promise<void> => {
      framesVisited++;
      masks.push(frame.locator(PRIVACY_SELECTOR), ...selectors.map((selector: string) => frame.locator(selector)));
      for (const element of await frame.locator('iframe, frame').all()) {
        let child: Frame | null = null;
        let sameOrigin = false;
        try {
          const handle = await element.elementHandle();
          child = await handle?.contentFrame() || null;
          await handle?.dispose();
          // window.origin accounts for inherited origins (about:blank / srcdoc) and opaque sandboxes.
          sameOrigin = Boolean(child && await child.evaluate(origin => window.origin === origin, this.origin));
        } catch { /* Detached, opaque or unreadable frames are masked in full. */ }
        if (!child || !sameOrigin || depth >= 8 || framesVisited >= 100) masks.push(element);
        else await maskFrame(child, depth + 1);
      }
    };
    await maskFrame(page.mainFrame(), 0);
    // Same-origin embedded apps remain visible, with their fields/private scopes masked recursively.
    // Cross-origin/unreadable frames are masked in full. No cookies, storage or hidden DOM are captured.
    const pixels = await page.screenshot({ type: 'png', fullPage: false,
      mask: masks,
      maskColor: '#171717', animations: 'disabled' });
    // A stop during capture also prevents delivery of the captured frame.
    const paused = await page.evaluate(origin => {
      if (location.origin !== origin || !(window as any).HashcodWebMCP) throw new Error('Origin changed during capture.');
      return Boolean((window as any).HashcodWebMCP.status().paused);
    }, this.origin);
    if (paused) throw new Error('AI access is paused. Resume it manually in Hashcod.');
    return pixels;
  }

  async close(): Promise<void> {
    if (this.navigationGuard) await this.context?.unroute('**/*', this.navigationGuard).catch(() => {});
    if (this.attached) {
      await this.page?.close().catch(() => {});
      // Disconnecting Playwright's CDP connection does not close the user's external browser.
      await this.browser?.close().catch(() => {});
    } else await this.context?.close().catch(() => {});
  }
}
