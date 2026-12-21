import { runSource } from "./sources.js";
import { getWidget, listWidgets, loadConfig, saveState } from "./store.js";
import type { StoredWidget, WidgetState } from "./spec.js";

/** Run one widget's source now and persist the result. Keeps the last good data on failure. */
export async function refreshWidget(id: string): Promise<StoredWidget | undefined> {
  const w = getWidget(id);
  if (!w) return undefined;
  const cfg = loadConfig();
  const now = Date.now();
  const next = new Date(now + w.spec.refreshMinutes * 60_000).toISOString();
  let state: WidgetState;
  try {
    const data = await runSource(w.spec.source, { allowCommands: cfg.allowCommands });
    state = { data, updatedAt: new Date(now).toISOString(), error: null, nextRefreshAt: next };
  } catch (err) {
    state = { ...w.state, error: (err as Error).message, nextRefreshAt: next };
  }
  saveState(id, state);
  return getWidget(id);
}

/** Refresh every widget that is due. Returns the ids that ran. */
export async function refreshDue(now = Date.now()): Promise<string[]> {
  const due = listWidgets().filter(
    (w) => w.spec.source.type !== "static" && (!w.state.nextRefreshAt || Date.parse(w.state.nextRefreshAt) <= now),
  );
  await Promise.all(due.map((w) => refreshWidget(w.spec.id)));
  return due.map((w) => w.spec.id);
}

export function startRefresher(intervalMs = 30_000, log: (msg: string) => void = () => {}): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const ran = await refreshDue();
      if (ran.length) log(`refreshed: ${ran.join(", ")}`);
    } catch (err) {
      log(`refresh loop error: ${(err as Error).message}`);
    } finally {
      running = false;
    }
  };
  void tick();
  const timer = setInterval(tick, intervalMs);
  return () => clearInterval(timer);
}
