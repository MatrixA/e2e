/**
 * Video for a native window: the runner asks the engine to record an attempt,
 * the engine grabs window frames through Cua Driver and encodes them with
 * ffmpeg into the attempt's `video/` directory. ffmpeg is the only external
 * dependency and is optional: without it an attempt simply records no video.
 */

import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

/** Where the frames of one recording live while the attempt runs. */
export interface FrameSink {
  readonly directory: string;
  /** Frames written so far. */
  count: number;
}

/** A fresh, empty directory for one recording's frames. */
export function createFrameSink(attemptId: string): FrameSink {
  const directory = mkdtempSync(path.join(tmpdir(), `cua-video-${attemptId.slice(0, 8)}-`));
  return { directory, count: 0 };
}

/** Empties a sink after the recording is finalized (or abandoned). */
export function disposeFrameSink(sink: FrameSink): void {
  try {
    rmSync(sink.directory, { recursive: true, force: true });
  } catch {
    // best effort: a temp directory left behind is not a test failure
  }
}

/** The ffmpeg to use: the option, else `CUA_FFMPEG_PATH`, else `ffmpeg` on PATH. */
export function resolveFfmpeg(explicit: string | undefined): string {
  const fromEnv = process.env.CUA_FFMPEG_PATH?.trim();
  return explicit !== undefined && explicit.trim() !== '' ? explicit.trim() : fromEnv !== undefined && fromEnv !== '' ? fromEnv : 'ffmpeg';
}

/**
 * Encodes the frames of a sink into `output` (an mp4 at `fps`) and returns true
 * when the file is non-empty. Never throws: a missing or failing ffmpeg is
 * reported as "no video", which the runner records instead of failing a test.
 */
export async function encodeFrames(
  sink: FrameSink,
  fps: number,
  output: string,
  ffmpegPath: string,
  onNote: (message: string) => void,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  if (sink.count === 0) return false;
  const args = [
    '-hide_banner',
    '-loglevel',
    'error',
    '-y',
    '-framerate',
    String(fps),
    '-i',
    path.join(sink.directory, 'frame-%06d.png'),
    '-vf',
    'scale=trunc(iw/2)*2:trunc(ih/2)*2',
    '-c:v',
    'libx264',
    '-preset',
    'veryfast',
    '-crf',
    '26',
    '-pix_fmt',
    'yuv420p',
    '-movflags',
    '+faststart',
    output,
  ];
  try {
    const outcome = await run(ffmpegPath, args, signal);
    if (outcome.code !== 0) {
      onNote(`video: ${ffmpegPath} exited ${String(outcome.code)}: ${outcome.stderr.trim().slice(-300)}`);
      return false;
    }
    const size = sizeOf(output);
    if (size === undefined || size <= 0) {
      onNote(`video: ${ffmpegPath} wrote no bytes to ${output}`);
      return false;
    }
    return true;
  } catch (cause) {
    onNote(`video: ${ffmpegPath} unavailable (${cause instanceof Error ? cause.message : String(cause)}); set CUA_FFMPEG_PATH or cua({ video: { ffmpegPath } })`);
    return false;
  }
}

/** The file's size, or undefined when it is missing. */
function sizeOf(file: string): number | undefined {
  try {
    return statSync(file).size;
  } catch {
    return undefined;
  }
}

/** Runs ffmpeg to completion: its exit code and the tail of its stderr; throws when it cannot start. */
function run(command: string, args: readonly string[], signal: AbortSignal | undefined): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 4096) stderr += chunk.toString('utf8');
    });
    const onAbort = (): void => {
      child.kill();
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('error', (error: Error) => {
      signal?.removeEventListener('abort', onAbort);
      reject(error);
    });
    child.on('close', (code) => {
      signal?.removeEventListener('abort', onAbort);
      resolve({ code: code ?? -1, stderr });
    });
  });
}
