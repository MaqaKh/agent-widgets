import { exec } from "node:child_process";
import { getPath } from "./bind.js";
import type { Source } from "./spec.js";

export interface SourceOptions {
  allowCommands: boolean;
  timeoutMs?: number;
}

/** Fetch the data a widget binds to. Throws with a short, user-readable message on failure. */
export async function runSource(source: Source, opts: SourceOptions): Promise<unknown> {
  const timeoutMs = opts.timeoutMs ?? 20_000;
  switch (source.type) {
    case "static":
      return source.data;

    case "http": {
      const res = await fetch(source.url, {
        headers: { accept: "application/json", ...(source.headers ?? {}) },
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(source.url).host}`);
      const json: unknown = await res.json();
      return source.pick ? getPath(json, source.pick) : json;
    }

    case "command": {
      if (!opts.allowCommands) {
        throw new Error(
          "Command sources are off. Run `agent-widgets allow-commands` on this machine to turn them on.",
        );
      }
      const stdout = await new Promise<string>((resolve, reject) => {
        exec(
          source.run,
          { cwd: source.cwd, timeout: timeoutMs, maxBuffer: 1024 * 1024, env: process.env },
          (err, out, errOut) => {
            if (err) reject(new Error(`command failed: ${(errOut || err.message).trim().slice(0, 300)}`));
            else resolve(out);
          },
        );
      });
      try {
        return JSON.parse(stdout);
      } catch {
        // Plain text output is still useful: expose it as { text }.
        return { text: stdout.trim() };
      }
    }
  }
}
