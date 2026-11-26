/** Options of `cua()`, checked at config load. */

import { ConfigurationError, rejectUnknownKeys } from 'e2e/engine';

/** How the driver delivers input to the app. */
export type Delivery = 'foreground' | 'background';

/**
 * Attach to an app that is already running instead of launching it.
 *
 * `true` finds the app by the `app.bundleId`/`app.appPath` name, `{ pid }`
 * takes a live process, and `{ app }` uses the driver's own app-name filter.
 * `window` still picks which of its windows the attempt drives.
 */
export type AttachOption =
  | boolean
  | {
      /** The process to attach to. Most precise: no name lookup, no ambiguity. */
      readonly pid?: number;
      /** A process or app name the driver's `list_windows` app filter matches. */
      readonly app?: string;
    };

/** The resolved attach options; `pid` and `app` undefined means "by app.bundleId/app.appPath". */
export interface AttachTarget {
  readonly pid: number | undefined;
  readonly app: string | undefined;
}

/**
 * The DevTools endpoint of a Chromium app (Electron, WebView2), for the page
 * content UI Automation cannot see. The app must already run with
 * `--remote-debugging-port=<port>`; the engine never starts it.
 */
export interface CdpOptions {
  /** The app's `--remote-debugging-port`. Default 9222. */
  readonly port?: number;
  /** Which page target to use: a string the title or URL contains, or a pattern. Default the first page. */
  readonly page?: string | RegExp;
}

/** The resolved CDP options. */
export interface CdpTargetOptions {
  readonly port: number;
  readonly page: string | RegExp | undefined;
}

/**
 * How the engine records video for `--video on`. Frames come from Cua Driver;
 * ffmpeg encodes them, so an install without ffmpeg simply records no video.
 */
export interface VideoOptions {
  /** Frames per second to capture. Default 4. */
  readonly fps?: number;
  /** ffmpeg to run: a path, else `CUA_FFMPEG_PATH`, else `ffmpeg` on PATH. */
  readonly ffmpegPath?: string;
}

/** The resolved video options. */
export interface VideoTargetOptions {
  readonly fps: number;
  readonly ffmpegPath: string | undefined;
}

export interface CuaOptions {
  /**
   * Which of the app's windows the attempt drives, by title: a string the
   * title contains, or a pattern. Default: the app's front visible window.
   */
  readonly window?: string | RegExp;
  /**
   * `foreground` (default) briefly brings the window forward for pointer and
   * keyboard input and gives focus back after, which every control accepts.
   * `background` never takes focus, through UI Automation and posted
   * messages; controls that drop posted input (Chromium content, some
   * custom controls) then refuse with `NOT_ACTIONABLE` instead of being
   * brought forward.
   */
  readonly delivery?: Delivery;
  /** Most UI Automation rows one observation reads. Default 1000. */
  readonly maxElements?: number;
  /** How long `app.open()` waits for the app's window. Default 30 seconds. */
  readonly launchTimeoutMs?: number;
  /**
   * Launch through Cua Driver's `start_minimized` instead of the standard-user
   * shell launch helper. Required from an elevated host, where that helper
   * cannot be started.
   */
  readonly startMinimized?: boolean;
  /**
   * Drive an app that is already running: skip `launch_app` entirely, so
   * neither elevation nor a hidden desktop blocks the attempt, and leave the
   * app running when it ends. `true` looks the app up by its
   * `app.bundleId`/`app.appPath` name; pass `{ pid }` or `{ app }` to be
   * explicit.
   */
  readonly attach?: AttachOption;
  /**
   * Read and type into a Chromium page over its DevTools endpoint when UI
   * Automation reports no controls for the window (Lumi, Electron, WebView2).
   * Page nodes then answer `tap`, `fill`, `clear`, `focus`, and `press`.
   */
  readonly cdp?: CdpOptions;
  /** Video capture for `--video on`: frame rate and the ffmpeg to encode with. */
  readonly video?: VideoOptions;
}

/** The options with defaults applied. */
export interface ResolvedOptions {
  readonly window: string | RegExp | undefined;
  readonly delivery: Delivery;
  readonly maxElements: number;
  readonly launchTimeoutMs: number;
  readonly startMinimized: boolean;
  readonly attach: AttachTarget | undefined;
  readonly cdp: CdpTargetOptions | undefined;
  readonly video: VideoTargetOptions;
}

/** Checks and completes the options; `INVALID_CONFIG` for a wrong one. */
export function resolveOptions(options: CuaOptions | undefined): ResolvedOptions {
  const given: CuaOptions = options ?? {};
  rejectUnknownKeys('cua() options', given, ['window', 'delivery', 'maxElements', 'launchTimeoutMs', 'startMinimized', 'attach', 'cdp', 'video']);
  if (given.window !== undefined && typeof given.window !== 'string' && !(given.window instanceof RegExp)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() window must be a string the title contains or a RegExp');
  }
  if (given.delivery !== undefined && given.delivery !== 'foreground' && given.delivery !== 'background') {
    throw new ConfigurationError('INVALID_CONFIG', "cua() delivery must be 'foreground' or 'background'");
  }
  return {
    window: given.window,
    delivery: given.delivery ?? 'foreground',
    maxElements: positiveInteger('maxElements', given.maxElements, 1000),
    launchTimeoutMs: positiveInteger('launchTimeoutMs', given.launchTimeoutMs, 30_000),
    startMinimized: booleanOption('startMinimized', given.startMinimized),
    attach: attachOption(given.attach),
    cdp: cdpOption(given.cdp),
    video: videoOption(given.video),
  };
}

/** `false` and an omitted value mean "launch"; anything else is a target to attach to. */
function attachOption(value: AttachOption | undefined): AttachTarget | undefined {
  if (value === undefined || value === false) return undefined;
  if (value === true) return { pid: undefined, app: undefined };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() attach must be a boolean or { pid?: number, app?: string }');
  }
  rejectUnknownKeys('cua() attach', value, ['pid', 'app']);
  const { pid, app } = value;
  if (pid !== undefined && (!Number.isInteger(pid) || pid <= 0)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() attach.pid must be a positive integer');
  }
  if (app !== undefined && (typeof app !== 'string' || app.trim() === '')) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() attach.app must be a non-empty string');
  }
  return { pid, app };
}

/** `{ port?: number, page?: string | RegExp }`: the page target of a Chromium app's debugging port. */
function cdpOption(value: CdpOptions | undefined): CdpTargetOptions | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() cdp must be { port?: number, page?: string | RegExp }');
  }
  rejectUnknownKeys('cua() cdp', value, ['port', 'page']);
  const port = value.port ?? 9222;
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new ConfigurationError('INVALID_CONFIG', 'cua() cdp.port must be a TCP port');
  if (value.page !== undefined && typeof value.page !== 'string' && !(value.page instanceof RegExp)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() cdp.page must be a string the title or URL contains, or a RegExp');
  }
  return { port, page: value.page };
}

/** `{ fps?: number, ffmpegPath?: string }`. */
function videoOption(value: VideoOptions | undefined): VideoTargetOptions {
  const given: VideoOptions = value ?? {};
  if (typeof given !== 'object' || given === null || Array.isArray(given)) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() video must be { fps?: number, ffmpegPath?: string }');
  }
  rejectUnknownKeys('cua() video', given, ['fps', 'ffmpegPath']);
  const fps = given.fps ?? 4;
  if (!Number.isFinite(fps) || fps <= 0 || fps > 30) throw new ConfigurationError('INVALID_CONFIG', 'cua() video.fps must be between 0 and 30');
  if (given.ffmpegPath !== undefined && (typeof given.ffmpegPath !== 'string' || given.ffmpegPath.trim() === '')) {
    throw new ConfigurationError('INVALID_CONFIG', 'cua() video.ffmpegPath must be a non-empty path');
  }
  return { fps, ffmpegPath: given.ffmpegPath };
}

function booleanOption(name: string, value: boolean | undefined): boolean {
  if (value === undefined) return false;
  if (typeof value !== 'boolean') throw new ConfigurationError('INVALID_CONFIG', `cua() ${name} must be a boolean`);
  return value;
}

function positiveInteger(name: string, value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value <= 0) throw new ConfigurationError('INVALID_CONFIG', `cua() ${name} must be a positive integer`);
  return value;
}
