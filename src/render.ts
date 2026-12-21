import { display, interpolate, resolve, toNumber } from "./bind.js";
import type { Block, StoredWidget } from "./spec.js";

/** What the phone receives: every binding resolved, nothing left to evaluate on the device. */
export type ResolvedBlock =
  | { type: "text"; text: string; style: "title" | "body" | "caption" }
  | { type: "metric"; label: string; value: string; delta: string | null; trend: "up" | "down" | "flat" | null; good: boolean | null }
  | { type: "progress"; label: string | null; value: number; max: number; ratio: number }
  | { type: "list"; items: { text: string; detail: string | null }[] }
  | { type: "sparkline"; values: number[] };

export interface ResolvedWidget {
  id: string;
  title: string;
  size: "small" | "medium" | "large";
  theme: { background: string; text: string; accent: string; muted: string };
  url: string | null;
  refreshMinutes: number;
  updatedAt: string | null;
  error: string | null;
  blocks: ResolvedBlock[];
}

export function resolveWidget(w: StoredWidget): ResolvedWidget {
  const scope = { data: w.state.data ?? {}, title: w.spec.title, updatedAt: w.state.updatedAt };
  return {
    id: w.spec.id,
    title: w.spec.title,
    size: w.spec.size,
    theme: w.spec.theme,
    url: w.spec.url ?? null,
    refreshMinutes: w.spec.refreshMinutes,
    updatedAt: w.state.updatedAt,
    error: w.state.error,
    blocks: w.spec.blocks.map((b) => resolveBlock(b, scope)),
  };
}

function resolveBlock(b: Block, scope: Record<string, unknown>): ResolvedBlock {
  switch (b.type) {
    case "text":
      return { type: "text", text: interpolate(b.text, scope), style: b.style };
    case "metric": {
      const delta = b.delta === undefined ? null : resolve(b.delta, scope);
      const dn = typeof delta === "number" ? delta : Number(delta);
      const trend = delta === null || !Number.isFinite(dn) ? null : dn > 0 ? "up" : dn < 0 ? "down" : "flat";
      const deltaText = delta === null ? null : (typeof delta === "number" && delta > 0 ? "+" : "") + display(delta);
      const good = trend === null || trend === "flat" ? null : (trend === "up") === b.higherIsBetter;
      return { type: "metric", label: b.label, value: display(resolve(b.value, scope)), delta: deltaText, trend, good };
    }
    case "progress": {
      const value = toNumber(resolve(b.value, scope));
      const max = toNumber(resolve(b.max, scope)) || 100;
      const ratio = Math.max(0, Math.min(1, value / max));
      return { type: "progress", label: b.label ? interpolate(b.label, scope) : null, value, max, ratio };
    }
    case "list": {
      const raw = Array.isArray(b.items) ? b.items : resolve(b.items, scope);
      const arr = Array.isArray(raw) ? raw : [];
      const items = arr.slice(0, b.max).map((item, index) => {
        const s = { ...scope, item, index: index + 1 };
        return { text: interpolate(b.itemText, s), detail: b.itemDetail ? interpolate(b.itemDetail, s) : null };
      });
      return { type: "list", items };
    }
    case "sparkline": {
      const raw = Array.isArray(b.values) ? b.values : resolve(b.values, scope);
      const values = Array.isArray(raw) ? raw.map(toNumber).slice(-60) : [];
      return { type: "sparkline", values };
    }
  }
}

const SPARK = "▁▂▃▄▅▆▇█";

/** Plain-text preview, so an agent can check its widget without a phone. */
export function toText(r: ResolvedWidget): string {
  const lines: string[] = [`┌ ${r.title} (${r.size})`];
  for (const b of r.blocks) {
    switch (b.type) {
      case "text":
        lines.push(`│ ${b.style === "title" ? b.text.toUpperCase() : b.text}`);
        break;
      case "metric":
        lines.push(`│ ${b.label}: ${b.value}${b.delta ? ` (${b.delta})` : ""}`);
        break;
      case "progress": {
        const filled = Math.round(b.ratio * 20);
        lines.push(`│ ${b.label ?? ""} [${"█".repeat(filled)}${"░".repeat(20 - filled)}] ${Math.round(b.ratio * 100)}%`);
        break;
      }
      case "list":
        if (b.items.length === 0) lines.push("│ (empty list)");
        for (const it of b.items) lines.push(`│ • ${it.text}${it.detail ? ` — ${it.detail}` : ""}`);
        break;
      case "sparkline": {
        const min = Math.min(...b.values);
        const max = Math.max(...b.values);
        const span = max - min || 1;
        lines.push(`│ ${b.values.map((v) => SPARK[Math.round(((v - min) / span) * 7)]).join("")}`);
        break;
      }
    }
  }
  const status = r.error ? `error: ${r.error}` : r.updatedAt ? `updated ${r.updatedAt}` : "waiting for first refresh";
  lines.push(`└ ${status}`);
  return lines.join("\n");
}
