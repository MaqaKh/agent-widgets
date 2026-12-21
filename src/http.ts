import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveWidget, type ResolvedWidget } from "./render.js";
import { getWidget, listWidgets, type Config } from "./store.js";

const HOST_TEMPLATE = join(dirname(fileURLToPath(import.meta.url)), "..", "host", "AgentWidget.js");

function tokenOk(req: IncomingMessage, url: URL, cfg: Config): boolean {
  const auth = req.headers.authorization;
  const given = url.searchParams.get("t") ?? (auth?.startsWith("Bearer ") ? auth.slice(7) : "");
  const a = Buffer.from(given);
  const b = Buffer.from(cfg.token);
  return a.length === b.length && timingSafeEqual(a, b);
}

function send(res: ServerResponse, status: number, type: string, body: string): void {
  res.writeHead(status, {
    "content-type": `${type}; charset=utf-8`,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(body);
}

export function baseUrl(req: IncomingMessage, cfg: Config): string {
  if (cfg.publicUrl) return cfg.publicUrl.replace(/\/$/, "");
  return `http://${req.headers.host ?? `localhost:${cfg.port}`}`;
}

/** The one Scriptable script you install on iOS, with this server's address and token baked in. */
export function hostScript(base: string, token: string): string {
  return readFileSync(HOST_TEMPLATE, "utf8")
    .replace("__BASE_URL__", base)
    .replace("__TOKEN__", token);
}

export function createHttpServer(cfg: Config): Server {
  return createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (req.method !== "GET") return send(res, 405, "text/plain", "GET only");
    if (url.pathname === "/health") return send(res, 200, "application/json", '{"ok":true}');
    if (!tokenOk(req, url, cfg)) return send(res, 401, "text/plain", "missing or wrong token");

    if (url.pathname === "/" || url.pathname === "/index.html") {
      return send(res, 200, "text/html", previewPage(listWidgets().map(resolveWidget)));
    }
    if (url.pathname === "/host.js") {
      return send(res, 200, "application/javascript", hostScript(baseUrl(req, cfg), cfg.token));
    }
    if (url.pathname === "/w") {
      return send(res, 200, "application/json", JSON.stringify(listWidgets().map((w) => resolveWidget(w))));
    }
    const m = /^\/w\/([a-z0-9-]+)(\.json)?$/.exec(url.pathname);
    if (m) {
      const w = getWidget(m[1]);
      if (!w) return send(res, 404, "application/json", JSON.stringify({ error: `no widget "${m[1]}"` }));
      const r = resolveWidget(w);
      return m[2] ? send(res, 200, "application/json", JSON.stringify(r)) : send(res, 200, "text/html", previewPage([r]));
    }
    return send(res, 404, "text/plain", "not found");
  });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A browser preview that mirrors what the phone draws. Useful for demos and for checking bindings. */
export function previewPage(widgets: ResolvedWidget[]): string {
  const cards = widgets.length
    ? widgets.map(card).join("\n")
    : `<p class="empty">No widgets yet. Ask your agent: “put my open PRs on my phone”.</p>`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>agent-widgets</title><meta http-equiv="refresh" content="30">
<style>
body{margin:0;padding:32px;background:#f0f2f5;font:14px -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;flex-wrap:wrap;gap:24px;align-items:flex-start}
.w{border-radius:22px;padding:16px;box-sizing:border-box;box-shadow:0 6px 24px rgba(0,0,0,.18);overflow:hidden;display:flex;flex-direction:column;gap:6px}
.small{width:170px;height:170px}.medium{width:364px;height:170px}.large{width:364px;height:382px}
.title{font-weight:700;font-size:16px}.caption{font-size:11px}.body{font-size:13px}
.metric .v{font-size:26px;font-weight:700;line-height:1.1}.metric .l{font-size:11px}.up{color:#3fb950}.down{color:#f85149}
.bar{height:6px;border-radius:3px;overflow:hidden}.bar i{display:block;height:100%}
ul{margin:0;padding:0;list-style:none}li{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;padding:1px 0}
.foot{margin-top:auto;font-size:10px}.err{color:#f85149}.empty{color:#57606a}
svg{display:block}
</style></head><body>${cards}</body></html>`;
}

function card(r: ResolvedWidget): string {
  const t = r.theme;
  const body = r.blocks
    .map((b) => {
      switch (b.type) {
        case "text":
          return `<div class="${b.style}">${esc(b.text)}</div>`;
        case "metric":
          return `<div class="metric"><div class="l" style="color:${t.muted}">${esc(b.label)}</div><div class="v">${esc(b.value)}${
            b.delta ? ` <span class="${b.good === null ? "" : b.good ? "up" : "down"}" style="font-size:13px">${esc(b.delta)}</span>` : ""
          }</div></div>`;
        case "progress":
          return `<div><div class="caption" style="color:${t.muted}">${esc(b.label ?? "")} ${Math.round(b.ratio * 100)}%</div><div class="bar" style="background:${t.muted}33"><i style="width:${(b.ratio * 100).toFixed(1)}%;background:${t.accent}"></i></div></div>`;
        case "list":
          return `<ul>${b.items
            .map((i) => `<li>• ${esc(i.text)}${i.detail ? ` <span style="color:${t.muted}">${esc(i.detail)}</span>` : ""}</li>`)
            .join("")}</ul>`;
        case "sparkline":
          return sparkSvg(b.values, t.accent);
      }
    })
    .join("");
  const foot = r.error
    ? `<div class="foot err">⚠ ${esc(r.error)}</div>`
    : `<div class="foot" style="color:${t.muted}">${r.updatedAt ? "updated " + esc(new Date(r.updatedAt).toLocaleTimeString()) : "waiting…"}</div>`;
  return `<div class="w ${r.size}" style="background:${t.background};color:${t.text}">${body}${foot}</div>`;
}

function sparkSvg(values: number[], color: string): string {
  if (values.length < 2) return "";
  const w = 300, h = 36;
  const min = Math.min(...values), max = Math.max(...values), span = max - min || 1;
  const pts = values.map((v, i) => `${((i / (values.length - 1)) * w).toFixed(1)},${(h - ((v - min) / span) * h).toFixed(1)}`).join(" ");
  return `<svg width="100%" height="${h}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline fill="none" stroke="${color}" stroke-width="2" points="${pts}"/></svg>`;
}
