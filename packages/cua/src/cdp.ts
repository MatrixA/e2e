/**
 * A Chrome DevTools Protocol channel into the page a Chromium app (Electron,
 * WebView2) renders. UI Automation sees only the shell of such a window, so
 * this is how the engine reads the page's own controls and types into them.
 * The app must be started with `--remote-debugging-port=<port>`; the engine
 * never starts or restarts it.
 */

/** One page control as the DOM snapshot reports it. */
export interface DomNode {
  readonly index: number;
  readonly role: string;
  readonly name: string;
  readonly testId: string | undefined;
  readonly value: string | undefined;
  readonly checked: boolean | undefined;
  readonly disabled: boolean;
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
}

/** A target from `http://127.0.0.1:<port>/json/list`. */
interface CdpTarget {
  readonly type: string;
  readonly title: string;
  readonly url: string;
  readonly webSocketDebuggerUrl: string;
}

const MAX_NODES = 400;
const CONNECT_TIMEOUT_MS = 10_000;

/** The DOM snapshot, as one expression: visible controls with role, name, value and rect. */
const SNAPSHOT_EXPRESSION = `(() => {
  const MAX = ${String(MAX_NODES)};
  const refs = [];
  const out = [];
  const visible = (el) => {
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return false;
    const style = getComputedStyle(el);
    return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity || 1) > 0;
  };
  const roleFor = (el) => {
    const explicit = el.getAttribute('role');
    if (explicit) return explicit;
    const tag = el.tagName.toLowerCase();
    if (tag === 'button') return 'button';
    if (tag === 'a') return 'link';
    if (tag === 'textarea') return 'textbox';
    if (tag === 'select') return 'combobox';
    if (tag === 'input') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') return 'checkbox';
      if (type === 'submit' || type === 'button') return 'button';
      return 'textbox';
    }
    if (el.isContentEditable) return 'textbox';
    return undefined;
  };
  const nameFor = (el) => {
    const own = el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title') || el.getAttribute('alt');
    if (own) return own.trim();
    return (el.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 80);
  };
  const candidates = document.querySelectorAll('[role],button,a[href],input,textarea,select,[contenteditable="true"],[contenteditable=""],[data-testid]');
  for (const el of candidates) {
    if (out.length >= MAX) break;
    if (!visible(el)) continue;
    const rect = el.getBoundingClientRect();
    const role = roleFor(el) || 'generic';
    let value;
    if (typeof el.value === 'string') value = el.value;
    else if (el.isContentEditable) value = (el.innerText || '').trim();
    const checked = el.tagName.toLowerCase() === 'input' && (el.type === 'checkbox' || el.type === 'radio') ? !!el.checked : (el.getAttribute('aria-checked') === 'true' ? true : undefined);
    refs.push(el);
    out.push({
      index: out.length,
      role,
      name: nameFor(el),
      testId: el.getAttribute('data-testid') || undefined,
      value: value === undefined || value === '' ? undefined : value,
      checked,
      disabled: el.disabled === true || el.getAttribute('aria-disabled') === 'true',
      rect: { x: Math.round(rect.x), y: Math.round(rect.y), width: Math.round(rect.width), height: Math.round(rect.height) },
    });
  }
  window.__e2eDomRefs = refs;
  return JSON.stringify(out);
})()`;

/** One live CDP connection: request/response over the page's WebSocket. */
export class CdpSession {
  private nextId = 0;
  private readonly pending = new Map<number, (message: { id?: number; result?: unknown; error?: { message?: string } }) => void>();

  private constructor(private readonly socket: WebSocket) {
    socket.addEventListener('message', (event: MessageEvent) => {
      let message: { id?: number; result?: unknown; error?: { message?: string } };
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : '{}');
      } catch {
        return;
      }
      if (typeof message.id !== 'number') return;
      const settle = this.pending.get(message.id);
      if (settle === undefined) return;
      this.pending.delete(message.id);
      settle(message);
    });
  }

  /** Connects to the first page target of a Chromium app's debugging port. */
  static async connect(port: number, page: string | RegExp | undefined, signal: AbortSignal | undefined): Promise<CdpSession> {
    const targets = await listTargets(port, signal);
    const pages = targets.filter((target) => target.type === 'page' && typeof target.webSocketDebuggerUrl === 'string');
    const match =
      page === undefined
        ? pages[0]
        : pages.find((target) => (typeof page === 'string' ? target.title.includes(page) || target.url.includes(page) : page.test(target.title) || page.test(target.url)));
    if (match === undefined) throw new Error(`no page target on 127.0.0.1:${String(port)}${page === undefined ? '' : ` matching ${String(page)}`}`);
    const socket = new WebSocket(match.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP connect timed out')), CONNECT_TIMEOUT_MS);
      socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP socket error'));
      });
    });
    return new CdpSession(socket);
  }

  /** One protocol call; rejects with the driver-side error message. */
  async call(method: string, params: Readonly<Record<string, unknown>> = {}, signal?: AbortSignal): Promise<unknown> {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, CONNECT_TIMEOUT_MS);
      const onAbort = (): void => {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new Error(`${method} cancelled`));
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', onAbort);
        if (message.error !== undefined) reject(new Error(message.error.message ?? `${method} failed`));
        else resolve(message.result);
      });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  /** The page's visible controls, in document order. */
  async snapshot(): Promise<DomNode[]> {
    const result = (await this.call('Runtime.evaluate', { expression: SNAPSHOT_EXPRESSION, returnByValue: true })) as {
      result?: { value?: string };
    };
    const raw = result.result?.value;
    if (typeof raw !== 'string') return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as DomNode[]) : [];
  }

  /** Focuses the node at `index`; false once the page re-rendered it away. */
  async focus(index: number): Promise<boolean> {
    const result = (await this.call('Runtime.evaluate', {
      expression: `(() => { const el = (window.__e2eDomRefs || [])[${String(index)}]; if (!el || !el.isConnected) return 'STALE'; el.focus(); if (typeof el.select === 'function') el.select(); return 'OK'; })()`,
      returnByValue: true,
    })) as { result?: { value?: string } };
    return result.result?.value === 'OK';
  }

  /** Sets the value of an input or textarea through the native setter, so React sees the change. */
  async setValue(index: number, value: string): Promise<boolean> {
    const result = (await this.call('Runtime.evaluate', {
      expression: `(() => {
        const el = (window.__e2eDomRefs || [])[${String(index)}];
        if (!el || !el.isConnected) return 'STALE';
        const proto = el.tagName.toLowerCase() === 'textarea' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (!setter) return 'UNSUPPORTED';
        el.focus();
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return 'OK';
      })()`,
      returnByValue: true,
    })) as { result?: { value?: string } };
    return result.result?.value === 'OK';
  }

  /** Types into whatever holds focus, as the page's own input event. */
  async insertText(text: string): Promise<void> {
    await this.call('Input.insertText', { text });
  }

  /** Clicks a window point with real mouse events (page coordinates). */
  async clickAt(x: number, y: number): Promise<void> {
    const base = { x, y, button: 'left', clickCount: 1 };
    await this.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
    await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', ...base });
    await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', ...base });
  }

  /** Sends one key: `Enter`, `Backspace`, `a` with `modifiers` (Alt=1, Control=2, Meta=4, Shift=8). */
  async pressKey(key: string, modifiers = 0): Promise<void> {
    const code = key.length === 1 ? `Key${key.toUpperCase()}` : key;
    await this.call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === 'Backspace' ? 8 : undefined, modifiers });
    await this.call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: key === 'Enter' ? 13 : key === 'Backspace' ? 8 : undefined, modifiers });
  }

  close(): void {
    try {
      this.socket.close();
    } catch {
      // already closed
    }
  }
}

/** The page targets an app's debugging port currently lists. */
async function listTargets(port: number, signal: AbortSignal | undefined): Promise<CdpTarget[]> {
  const response = await fetch(`http://127.0.0.1:${String(port)}/json/list`, { signal: signal ?? null });
  if (!response.ok) throw new Error(`/json/list answered ${String(response.status)}`);
  const body: unknown = await response.json();
  return Array.isArray(body) ? (body as CdpTarget[]) : [];
}
