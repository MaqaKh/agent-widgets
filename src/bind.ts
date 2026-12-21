/**
 * Tiny, safe template resolution: "{{ data.items.0.title }}".
 * No expressions, no code execution: only dot paths into a plain object.
 */

const WHOLE = /^\s*\{\{\s*([\w.$-]+)\s*\}\}\s*$/;
const ANY = /\{\{\s*([\w.$-]+)\s*\}\}/g;

export function getPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  for (const part of path.split(".")) {
    if (cur === null || cur === undefined) return undefined;
    if (typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** If the string is exactly one binding, return the raw value (array, number…); otherwise interpolate to a string. */
export function resolve(value: unknown, scope: Record<string, unknown>): unknown {
  if (typeof value !== "string") return value;
  const whole = WHOLE.exec(value);
  if (whole) return getPath(scope, whole[1]);
  return interpolate(value, scope);
}

export function interpolate(template: string, scope: Record<string, unknown>): string {
  return template.replace(ANY, (_m, path: string) => display(getPath(scope, path)));
}

export function display(v: unknown): string {
  if (v === null || v === undefined) return "–";
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "yes" : "no";
  return JSON.stringify(v);
}

export function formatNumber(n: number): string {
  if (!Number.isFinite(n)) return String(n);
  const abs = Math.abs(n);
  if (abs >= 1e9) return trim(n / 1e9) + "B";
  if (abs >= 1e6) return trim(n / 1e6) + "M";
  if (abs >= 1e4) return trim(n / 1e3) + "k";
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.?0+$/, "");
}

function trim(n: number): string {
  return n.toFixed(1).replace(/\.0$/, "");
}

export function toNumber(v: unknown): number {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}
