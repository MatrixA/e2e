import { writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type EngineAppInfo, type EngineHandle, type LocatorExpression, type OperationContext } from 'e2e/engine';
import { buildEngine } from '../../src/engine.ts';
import { resolveOptions, type CuaOptions } from '../../src/options.ts';
import { CuaSurface, launchTarget, pngSize } from '../../src/surface.ts';
import { FakeDriver, fakePng, notepad } from '../helpers/fake-driver.ts';
import type { DomNode } from '../../src/cdp.ts';

const operation = (): OperationContext => ({ signal: new AbortController().signal, timeoutMs: 5_000, runId: 'r', attemptId: 'a', origin: 'test' });
const cleanup = () => ({ signal: new AbortController().signal, timeoutMs: 5_000 });

async function open(
  options: CuaOptions = {},
  app: EngineAppInfo = { bundleId: 'notepad.exe' },
  platform: NodeJS.Platform = 'win32',
  prepare?: (driver: FakeDriver) => void,
  connectCdp?: (port: number, page: string | RegExp | undefined, signal: AbortSignal | undefined) => Promise<never>,
  encodeVideo?: (sink: { readonly directory: string; count: number }, fps: number, output: string, ffmpeg: string, note: (message: string) => void, signal: AbortSignal | undefined) => Promise<boolean>,
) {
  const driver = new FakeDriver();
  driver.windows.push(notepad());
  prepare?.(driver);
  const surface = new CuaSurface(resolveOptions({ launchTimeoutMs: 1_000, ...options }), () => driver, platform, connectCdp, encodeVideo as never);
  const engine = buildEngine(surface);
  await engine.init!({
    runId: 'r',
    targetName: 'notepad',
    projectRoot: '/project',
    app,
    env: {},
    headed: false,
    workerSlot: 0,
    signal: new AbortController().signal,
    log: () => undefined,
  });
  await engine.startAttempt!({
    attemptId: 'a',
    artifactsDir: '/tmp/cua-test-artifacts',
    resolveSecret: async () => '',
    signal: new AbortController().signal,
    appLog: () => undefined,
    navigation: () => undefined,
    environment: () => undefined,
  });
  await engine.session!.restart!(operation());
  return { driver, engine };
}

const role = (value: string, name?: string): LocatorExpression => ({
  kind: 'query',
  query: { kind: 'role', value: { kind: 'string', value, exact: true }, ...(name === undefined ? {} : { name: { kind: 'string', value: name, exact: true } }) },
});

async function one(engine: EngineHandle, expression: LocatorExpression) {
  const matches = await engine.locate!(expression, operation());
  expect(matches).toHaveLength(1);
  return matches[0]!;
}

describe('cua engine', () => {
  it('declares a Windows engine with one worker and the desktop fixture', async () => {
    const { engine } = await open();
    expect(engine.platform).toBe('windows');
    expect(engine.workers).toBe(1);
    expect(engine.fixtures).toHaveProperty('desktop');
    expect(engine.actions).not.toContain('hover');
  });

  it('refuses to start on another OS', async () => {
    await expect(open({}, { bundleId: 'notepad.exe' }, 'linux')).rejects.toThrow(/drives Windows desktops/);
  });

  it('launches the app and observes its front window', async () => {
    const { driver, engine } = await open();
    expect(driver.of('launch_app')[0]?.args).toEqual({ name: 'notepad.exe' });
    const snapshot = await engine.observe!(operation(), { pixels: true });
    expect(snapshot.location).toBe('app://Notepad/Untitled%20-%20Notepad');
    expect(snapshot.viewport).toEqual({ width: 800, height: 600 });
    expect(snapshot.pixels).toMatchObject({ width: 800, height: 600, scale: 1, mediaType: 'image/png' });
    expect(driver.of('get_window_state').at(-1)?.args).toMatchObject({ pid: 4242, window_id: 1001, tree_format: 'both', max_image_dimension: 0 });
  });

  it('taps a located node by its element token, in the foreground by default', async () => {
    const { driver, engine } = await open();
    const save = await one(engine, role('button', 'Save'));
    await engine.perform!(save.ref, { kind: 'tap' }, operation());
    expect(driver.of('click').at(-1)?.args).toEqual({ element_token: save.ref.id, delivery_mode: 'foreground' });
    await engine.perform!(save.ref, { kind: 'secondaryTap', modifiers: ['Shift'] }, operation());
    expect(driver.of('click').at(-1)?.args).toEqual({ element_token: save.ref.id, button: 'right', modifier: ['shift'], delivery_mode: 'foreground' });
  });

  it('honours background delivery', async () => {
    const { driver, engine } = await open({ delivery: 'background' });
    const save = await one(engine, role('button', 'Save'));
    await engine.perform!(save.ref, { kind: 'doubleTap' }, operation());
    expect(driver.of('click').at(-1)?.args).toMatchObject({ count: 2, delivery_mode: 'background' });
  });

  it('fills through the value pattern and checks only an unchecked box', async () => {
    const { driver, engine } = await open();
    const editor = await one(engine, { kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'RichEditBox', exact: true } } });
    await engine.perform!(editor.ref, { kind: 'fill', value: 'typed', sensitive: false }, operation());
    expect(driver.of('set_value').at(-1)?.args).toEqual({ element_token: editor.ref.id, value: 'typed', delivery_mode: 'foreground' });

    const wrap = await one(engine, role('checkbox'));
    await engine.perform!(wrap.ref, { kind: 'uncheck' }, operation());
    expect(driver.of('click')).toHaveLength(0);
    await engine.perform!(wrap.ref, { kind: 'check' }, operation());
    expect(driver.of('click')).toHaveLength(1);
  });

  it('finds static text and refuses to act on it', async () => {
    const { engine } = await open();
    const text = await one(engine, { kind: 'query', query: { kind: 'text', value: { kind: 'string', value: 'Wrap long lines', exact: true } } });
    expect(text.role).toBe('text');
    await expect(engine.perform!(text.ref, { kind: 'tap' }, operation())).rejects.toMatchObject({ code: 'NOT_ACTIONABLE' });
  });

  it('answers desktop selectors', async () => {
    const { engine } = await open();
    const save = await one(engine, { kind: 'selector', selector: 'type=Button id=SaveButton' });
    expect(save.name).toBe('Save');
  });

  it('reports a ref from a replaced snapshot as stale', async () => {
    const { engine } = await open();
    const save = await one(engine, role('button', 'Save'));
    await engine.observe!(operation());
    await expect(engine.perform!(save.ref, { kind: 'tap' }, operation())).rejects.toMatchObject({ code: 'NODE_STALE', retryable: true });
  });

  it('follows a dialog the app opens in front, and back', async () => {
    const { driver, engine } = await open();
    driver.windows.push({ windowId: 2002, title: 'Save as', zIndex: 5, markdown: '- [0] Button "Cancel"', elements: [{ element_index: 0, role: 'Button', label: 'Cancel', frame: { x: 1, y: 1, w: 50, h: 20 } }] });
    expect((await engine.observe!(operation())).location).toBe('app://Notepad/Save%20as');
    driver.windows.pop();
    expect((await engine.observe!(operation())).location).toBe('app://Notepad/Untitled%20-%20Notepad');
  });

  it('maps driver refusals onto the contract', async () => {
    const { driver, engine } = await open({ delivery: 'background' });
    const save = await one(engine, role('button', 'Save'));
    driver.refuse.set('click', 'background_unavailable');
    await expect(engine.perform!(save.ref, { kind: 'tap' }, operation())).rejects.toMatchObject({ code: 'NOT_ACTIONABLE', message: expect.stringContaining("delivery: 'foreground'") });
    driver.refuse.set('click', 'stale_element_token');
    await expect(engine.perform!(save.ref, { kind: 'tap' }, operation())).rejects.toMatchObject({ code: 'NODE_STALE', retryable: true });
    driver.refuse.set('click', 'something_new');
    await expect(engine.perform!(save.ref, { kind: 'tap' }, operation())).rejects.toMatchObject({ code: 'ACTION_MAY_HAVE_COMMITTED' });
  });

  it('scrolls the window from its root and types to the focus', async () => {
    const { driver, engine } = await open();
    const snapshot = await engine.observe!(operation());
    await engine.perform!(snapshot.root.ref, { kind: 'swipe', direction: 'down' }, operation());
    expect(driver.of('scroll').at(-1)?.args).toMatchObject({ pid: 4242, window_id: 1001, direction: 'down', x: 400, y: 300 });
    await engine.keyboard!.type('hi', { replace: true }, operation());
    expect(driver.of('hotkey').at(-1)?.args).toMatchObject({ keys: ['ctrl', 'a'] });
    expect(driver.of('type_text').at(-1)?.args).toMatchObject({ text: 'hi', pid: 4242, window_id: 1001 });
    await engine.keyboard!.press('Control+s', operation());
    expect(driver.of('press_key').at(-1)?.args).toMatchObject({ key: 's', modifiers: ['ctrl'] });
  });

  it('quits the app at the end of the attempt, once', async () => {
    const { driver, engine } = await open();
    await engine.endAttempt!(cleanup());
    await engine.endAttempt!(cleanup());
    expect(driver.of('kill_app')).toEqual([{ name: 'kill_app', args: { pid: 4242 } }]);
    await expect(engine.observe!(operation())).rejects.toMatchObject({ code: 'INVALID_STATE' });
    await engine.dispose!(cleanup());
    expect(driver.shutdowns).toBe(1);
  });

  it('fails the launch when no matching window appears', async () => {
    await expect(open({ window: /Nope/, launchTimeoutMs: 300 })).rejects.toThrow(/showed no window matching/);
  });

  it('attaches to a running app instead of launching it, and leaves it running', async () => {
    const { driver, engine } = await open({ attach: true }, { bundleId: 'notepad.exe' }, 'win32', (scripted) => {
      scripted.running = true;
    });
    expect(driver.of('launch_app')).toHaveLength(0);
    expect(driver.of('list_windows').length).toBeGreaterThan(0);
    const snapshot = await engine.observe!(operation(), { pixels: true });
    expect(snapshot.location).toBe('app://Notepad/Untitled%20-%20Notepad');
    expect(snapshot.viewport).toEqual({ width: 800, height: 600 });

    const editor = await one(engine, { kind: 'query', query: { kind: 'testId', value: { kind: 'string', value: 'RichEditBox', exact: true } } });
    await engine.perform!(editor.ref, { kind: 'fill', value: 'typed', sensitive: false }, operation());
    expect(driver.of('set_value').at(-1)?.args).toMatchObject({ element_token: editor.ref.id, value: 'typed' });

    await engine.endAttempt!(cleanup());
    expect(driver.of('kill_app')).toHaveLength(0);
    expect(driver.running).toBe(true);
  });

  it('attaches by pid and by window title', async () => {
    const byPid = await open({ attach: { pid: 4242 }, window: 'Untitled' }, { bundleId: 'notepad.exe' }, 'win32', (scripted) => {
      scripted.running = true;
    });
    expect(byPid.driver.of('list_windows').every((call) => call.args.pid === 4242)).toBe(true);
    expect((await byPid.engine.observe!(operation())).location).toBe('app://Notepad/Untitled%20-%20Notepad');

    const byTitle = await open({ attach: true, window: /Untitled/ }, { bundleId: 'Paint' }, 'win32', (scripted) => {
      scripted.running = true;
    });
    expect((await byTitle.engine.observe!(operation())).location).toBe('app://Notepad/Untitled%20-%20Notepad');
  });

  it('measures rects in the window screenshot, not in desktop coordinates', async () => {
    const { driver, engine } = await open();
    const shifted = notepad();
    shifted.elements = shifted.elements.map((element) => ({
      ...element,
      frame: { x: element.frame!.x + 700, y: element.frame!.y + 400, w: element.frame!.w, h: element.frame!.h },
      ...(element.frame === undefined ? {} : { screenshot_frame: element.frame }),
    }));
    driver.windows.length = 0;
    driver.windows.push(shifted);
    const save = await one(engine, role('button', 'Save'));
    expect(save.rect).toEqual({ x: 700, y: 560, width: 80, height: 30 });
    expect(save.states?.hidden).toBeUndefined();
  });

  it('reads a Chromium page over CDP when UIA reports no controls, and fills it', async () => {
    const page = new FakePage();
    const { driver, engine } = await open({ cdp: { port: 9222 } }, { bundleId: 'notepad.exe' }, 'win32', (scripted) => {
      scripted.windows.length = 0;
      scripted.windows.push({ ...notepad(), elements: [], markdown: '' });
    }, async () => page as never);
    const box = await one(engine, role('textbox'));
    expect(box.name).toBe('现在帮你做什么');
    await engine.perform!(box.ref, { kind: 'fill', value: 'hello', sensitive: false }, operation());
    expect(page.fills).toEqual([[0, 'hello']]);
    const after = await one(engine, role('textbox'));
    expect(after.value).toBe('hello');
    await engine.endAttempt!(cleanup());
    expect(page.closed).toBe(0);
    await engine.dispose!(cleanup());
    expect(page.closed).toBe(1);
  });

  it('taps a page node at its rect centre', async () => {
    const page = new FakePage();
    const { engine } = await open({ cdp: { port: 9222 } }, { bundleId: 'notepad.exe' }, 'win32', (scripted) => {
      scripted.windows.length = 0;
      scripted.windows.push({ ...notepad(), elements: [], markdown: '' });
    }, async () => page as never);
    const button = await one(engine, role('button', 'Send'));
    await engine.perform!(button.ref, { kind: 'tap' }, operation());
    expect(page.clicks).toEqual([[370, 320]]);
  });

  it('records window frames and names the video file the report links', async () => {
    const calls: { fps: number; frames: number; output: string }[] = [];
    const encode = async (sink: { readonly directory: string; count: number }, fps: number, output: string): Promise<boolean> => {
      calls.push({ fps, frames: sink.count, output });
      writeFileSync(output, 'fake-mp4');
      return true;
    };
    const { engine } = await open({ video: { fps: 20 } }, undefined, undefined, undefined, undefined, encode);
    await engine.artifacts!.startVideo!(operation());
    await new Promise((resolve) => setTimeout(resolve, 120));
    const segments = await engine.artifacts!.stopVideo!(operation());
    expect(segments).toHaveLength(1);
    expect(segments[0]).toMatchObject({ path: 'video/recording-1.mp4' });
    expect(Number.isNaN(Date.parse(segments[0]!.startedAt))).toBe(false);
    expect(calls[0]!.fps).toBe(20);
    expect(calls[0]!.frames).toBeGreaterThan(0);
  });

  it('records no video, and never fails the test, when the encoder cannot write one', async () => {
    const { engine } = await open({ video: { fps: 20 } }, undefined, undefined, undefined, undefined, async () => false);
    await engine.artifacts!.startVideo!(operation());
    await new Promise((resolve) => setTimeout(resolve, 60));
    await expect(engine.artifacts!.stopVideo!(operation())).resolves.toEqual([]);
    await expect(engine.artifacts!.stopVideo!(operation())).resolves.toEqual([]);
  });

  it('fails the attach when the app is not running', async () => {
    await expect(open({ attach: true, launchTimeoutMs: 300 })).rejects.toThrow(/to attach to within 300 ms/);
  });
});

describe('config', () => {
  it('validates the app at config load', () => {
    const engine = buildEngine(new CuaSurface(resolveOptions(undefined), () => new FakeDriver()));
    expect(() => engine.validateApp!({ url: 'https://x' }, { targetName: 't' })).toThrow(/app.url/);
    expect(() => engine.validateApp!({}, { targetName: 't' })).toThrow(/needs app.bundleId/);
    expect(() => engine.validateApp!({ bundleId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }, { targetName: 't' })).not.toThrow();
  });

  it('rejects unknown and malformed options', () => {
    expect(() => resolveOptions({ delivery: 'sideways' as never })).toThrow(/delivery/);
    expect(() => resolveOptions({ colour: 1 } as never)).toThrow(/colour/);
    expect(() => resolveOptions({ maxElements: 0 })).toThrow(/maxElements/);
    expect(() => resolveOptions({ startMinimized: 'yes' as never })).toThrow(/startMinimized/);
    expect(() => resolveOptions({ attach: { pid: 0 } })).toThrow(/attach.pid/);
    expect(() => resolveOptions({ attach: { app: '  ' } })).toThrow(/attach.app/);
    expect(() => resolveOptions({ attach: { pid: 1, wibble: true } as never })).toThrow(/wibble/);
  });

  it('resolves launch and attach options', () => {
    expect(resolveOptions(undefined)).toMatchObject({ startMinimized: false, attach: undefined });
    expect(resolveOptions({ startMinimized: true }).startMinimized).toBe(true);
    expect(resolveOptions({ attach: false }).attach).toBeUndefined();
    expect(resolveOptions({ attach: true }).attach).toEqual({ pid: undefined, app: undefined });
    expect(resolveOptions({ attach: { pid: 12 } }).attach).toEqual({ pid: 12, app: undefined });
    expect(resolveOptions({ attach: { app: 'notepad' } }).attach).toEqual({ pid: undefined, app: 'notepad' });
  });

  it('launches packaged apps by AUMID, executables by path, others by name', () => {
    expect(launchTarget({ bundleId: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' }, '/p')).toEqual({ aumid: 'Microsoft.WindowsCalculator_8wekyb3d8bbwe!App' });
    expect(launchTarget({ bundleId: 'C:\\Tools\\app.exe' }, '/p')).toEqual({ path: 'C:\\Tools\\app.exe' });
    expect(launchTarget({ bundleId: 'Paint' }, '/p')).toEqual({ name: 'Paint' });
    expect(launchTarget({ appPath: 'build/app.exe' }, '/p')).toEqual({ path: '/p/build/app.exe' });
  });

  it('reads a PNG size from its header', () => {
    expect(pngSize(new Uint8Array(Buffer.from(fakePng(320, 200), 'base64')))).toEqual({ width: 320, height: 200 });
    expect(pngSize(new Uint8Array(4))).toBeUndefined();
  });
});

/** A scripted Chromium page: the DOM snapshot the engine reads over CDP. */
class FakePage {
  readonly fills: [number, string][] = [];
  readonly clicks: [number, number][] = [];
  closed = 0;
  nodes: DomNode[] = [
    { index: 0, role: 'textbox', name: '现在帮你做什么', testId: undefined, value: undefined, checked: undefined, disabled: false, rect: { x: 100, y: 300, width: 800, height: 40 } },
    { index: 1, role: 'button', name: 'Send', testId: undefined, value: undefined, checked: undefined, disabled: false, rect: { x: 350, y: 300, width: 40, height: 40 } },
  ];

  async snapshot(): Promise<DomNode[]> {
    return this.nodes;
  }

  async focus(): Promise<boolean> {
    return true;
  }

  async setValue(index: number, value: string): Promise<boolean> {
    this.fills.push([index, value]);
    this.nodes = this.nodes.map((node) => (node.index === index ? { ...node, value } : node));
    return true;
  }

  async clickAt(x: number, y: number): Promise<void> {
    this.clicks.push([x, y]);
  }

  async insertText(): Promise<void> {}

  async pressKey(): Promise<void> {}

  close(): void {
    this.closed += 1;
  }
}
