import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { parseWidget, type StoredWidget, type WidgetSpec, type WidgetState } from "./spec.js";

export interface Config {
  /** Shared secret the phone sends with every request. */
  token: string;
  port: number;
  /** Command sources run shell commands on this machine, so they are off until you turn them on. */
  allowCommands: boolean;
  /** Public base URL the phone uses (LAN IP, Tailscale name or tunnel). Optional. */
  publicUrl?: string;
}

interface WidgetFile {
  version: 1;
  widgets: Record<string, StoredWidget>;
}

export function homeDir(): string {
  return process.env.AGENT_WIDGETS_HOME ?? join(homedir(), ".agent-widgets");
}

function ensureHome(): string {
  const dir = homeDir();
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
}

function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, path);
}

export function loadConfig(): Config {
  const path = join(ensureHome(), "config.json");
  if (!existsSync(path)) {
    const fresh: Config = {
      token: randomBytes(24).toString("base64url"),
      port: Number(process.env.AGENT_WIDGETS_PORT ?? 7781),
      allowCommands: false,
    };
    writeJsonAtomic(path, fresh);
    return fresh;
  }
  const cfg = JSON.parse(readFileSync(path, "utf8")) as Config;
  if (process.env.AGENT_WIDGETS_PORT) cfg.port = Number(process.env.AGENT_WIDGETS_PORT);
  return cfg;
}

export function saveConfig(cfg: Config): void {
  writeJsonAtomic(join(ensureHome(), "config.json"), cfg);
}

function widgetsPath(): string {
  return join(ensureHome(), "widgets.json");
}

function readFile(): WidgetFile {
  const path = widgetsPath();
  if (!existsSync(path)) return { version: 1, widgets: {} };
  return JSON.parse(readFileSync(path, "utf8")) as WidgetFile;
}

/** Read-modify-write against a fresh copy, so the MCP process and the server don't clobber each other. */
function mutate<T>(fn: (file: WidgetFile) => T): T {
  const file = readFile();
  const out = fn(file);
  writeJsonAtomic(widgetsPath(), file);
  return out;
}

const emptyState = (): WidgetState => ({ data: null, updatedAt: null, error: null, nextRefreshAt: null });

export function listWidgets(): StoredWidget[] {
  return Object.values(readFile().widgets).sort((a, b) => a.spec.id.localeCompare(b.spec.id));
}

export function getWidget(id: string): StoredWidget | undefined {
  return readFile().widgets[id];
}

/** Create or replace a widget spec. State is kept if the source did not change. */
export function putWidget(input: unknown): StoredWidget {
  const spec = parseWidget(input);
  return mutate((file) => {
    const prev = file.widgets[spec.id];
    const sameSource = prev && JSON.stringify(prev.spec.source) === JSON.stringify(spec.source);
    const state = sameSource ? { ...prev.state, nextRefreshAt: null } : emptyState();
    if (spec.source.type === "static") {
      state.data = spec.source.data;
      state.updatedAt = new Date().toISOString();
      state.error = null;
    }
    file.widgets[spec.id] = { spec, state };
    return file.widgets[spec.id];
  });
}

export function patchWidget(id: string, patch: Partial<WidgetSpec>): StoredWidget {
  const cur = getWidget(id);
  if (!cur) throw new Error(`No widget with id "${id}"`);
  return putWidget({ ...cur.spec, ...patch, id });
}

export function deleteWidget(id: string): boolean {
  return mutate((file) => {
    if (!file.widgets[id]) return false;
    delete file.widgets[id];
    return true;
  });
}

/** Only touches state, and only if the widget still exists. */
export function saveState(id: string, state: WidgetState): void {
  mutate((file) => {
    if (file.widgets[id]) file.widgets[id].state = state;
  });
}
