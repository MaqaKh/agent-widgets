// Rebuilds docs/demo.gif. The MCP calls, previews, data refreshes and widget
// cards are real; the API is a made-up one started here, the prompt is typed by
// this script, and the phone is drawn around the browser preview.
//
//   npm i --no-save playwright && npx playwright install chromium   (ffmpeg needed too)
//   node scripts/demo.mjs
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { chromium } from "playwright";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const home = mkdtempSync(join(tmpdir(), "aw-demo-"));
process.env.AGENT_WIDGETS_HOME = home;

// 1. a made-up service whose errors climb
const states = [
  { errors: 3, delta: -2, pods: "3/3 pods ready", history: [6, 5, 7, 5, 4, 5, 3] },
  { errors: 9, delta: 6, pods: "3/3 pods ready", history: [5, 7, 5, 4, 5, 3, 9] },
  { errors: 41, delta: 32, pods: "2/3 pods ready", history: [7, 5, 4, 5, 3, 9, 41] },
];
let now = 0;
const api = createServer((_, res) => res.end(JSON.stringify(states[now])));
await new Promise((ok) => api.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${api.address().port}/health`;

// 2. what an agent sends
const spec = {
  id: "checkout-health",
  title: "Checkout health",
  size: "medium",
  refreshMinutes: 5,
  source: { type: "http", url },
  blocks: [
    { type: "metric", label: "Checkout errors, last hour", value: "{{data.errors}}", delta: "{{data.delta}}", higherIsBetter: false },
    { type: "sparkline", values: "{{data.history}}" },
    { type: "text", text: "{{data.pods}}", style: "caption" },
  ],
};
const mcp = new Client({ name: "demo", version: "1" });
await mcp.connect(new StdioClientTransport({
  command: process.execPath, args: [join(root, "dist/cli.js"), "mcp"], env: { ...process.env },
}));
const text = (r) => { if (r.isError) throw new Error(JSON.stringify(r)); return r.content.map((c) => c.text).join("\n"); };

// 3. the cards, exactly as the server renders them
const { createHttpServer } = await import(join(root, "dist/http.js"));
const { loadConfig } = await import(join(root, "dist/store.js"));
const cfg = loadConfig();
const server = createHttpServer(cfg);
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const page = async () => (await fetch(`http://127.0.0.1:${server.address().port}/w/${spec.id}?t=${cfg.token}`)).text();

const reply = text(await mcp.callTool({ name: "create_widget", arguments: spec }));
const pages = [await page()];
for (now = 1; now < states.length; now++) {
  text(await mcp.callTool({ name: "preview_widget", arguments: { id: spec.id } })); // re-runs the source
  pages.push(await page());
}
await mcp.close(); server.close(); api.close();
console.log(reply);

const css = /<style>([\s\S]*?)<\/style>/.exec(pages[0])[1].replace(/body\{[^}]*\}/, "");
const cards = pages.map((p) => /<body>([\s\S]*)<\/body>/.exec(p)[1]);
const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
const prompt = "Put checkout errors on my phone. Red if they go up.";
const previewText = reply.split("\n").slice(0, 6).join("\n");

const html = (o) => `<style>${css}
*{box-sizing:border-box}body{margin:0;width:1000px;height:560px;background:#0b0e13;font:14px "Liberation Sans",Arial,sans-serif;overflow:hidden;position:relative}
.term{position:absolute;left:36px;top:36px;width:510px;height:488px;background:#12161d;border:1px solid #262c36;border-radius:14px;padding:22px;color:#e6edf3;font:14px/1.55 "DejaVu Sans Mono",monospace}
.you{color:#7ee787}.dim{color:#8b949e}.call{color:#79c0ff}pre{margin:10px 0 0;padding:12px;background:#0b0e13;border-radius:8px;font:12.5px/1.5 "DejaVu Sans Mono",monospace;color:#c9d1d9;white-space:pre-wrap}
.phone{position:absolute;left:590px;top:36px;width:374px;height:600px;border-radius:46px;border:9px solid #2a2f38;background:linear-gradient(160deg,#28456b,#6b4f7d 60%,#b0705f);padding:52px 0 0}
.clock{position:absolute;top:14px;left:30px;color:#fff;font-weight:700;font-size:15px}
.slot{position:absolute;left:50%;top:52px;transform:translateX(-50%) scale(${0.9 * (o.scale ?? 1)});transform-origin:top center;opacity:${o.scale ?? 1};}
.apps{position:absolute;top:236px;left:22px;right:22px;display:grid;grid-template-columns:repeat(4,1fr);gap:20px 0;justify-items:center}
.apps i{width:56px;height:56px;border-radius:14px;background:#ffffff2e}
.note{position:absolute;left:590px;width:374px;bottom:30px;text-align:center}.note span{background:#0b0e13e6;color:#e6edf3;border-radius:16px;padding:8px 16px;font-size:14px}
</style><div class="term"><div class="dim">any MCP agent</div><br><div><span class="you">you ›</span> ${esc(o.prompt)}${o.cursor ? "▌" : ""}</div>
${o.call ? `<br><div class="call">● create_widget</div><div class="dim">  source: http, every 5 min</div><div class="dim">  blocks: metric, sparkline, text</div>` : ""}
${o.preview ? `<pre>${esc(previewText)}</pre>` : ""}${o.done ? `<br><div>${esc(o.done)}</div>` : ""}</div>
<div class="phone"><div class="clock">${o.time}</div><div class="slot">${o.card ?? ""}</div><div class="apps">${"<i></i>".repeat(12)}</div></div>
${o.note ? `<div class="note"><span>${o.note}</span></div>` : ""}`;

// 4. film it
const frames = [];
for (let i = 0; i <= prompt.length; i += 6) frames.push([{ prompt: prompt.slice(0, i), cursor: true, time: "9:41" }, 90]);
const said = { prompt, call: true, preview: true, done: "Done. It refreshes on its own." };
frames.push([{ prompt, time: "9:41" }, 500], [{ prompt, call: true, time: "9:41" }, 1100], [{ prompt, call: true, preview: true, time: "9:41" }, 1800]);
for (const s of [0.4, 0.7, 0.9]) frames.push([{ ...said, card: cards[0], scale: s, time: "9:42" }, 70]);
frames.push([{ ...said, card: cards[0], time: "9:42" }, 2200]);
frames.push([{ ...said, card: cards[1], time: "9:47", note: "next refresh · no model used" }, 2000]);
frames.push([{ ...said, card: cards[2], time: "9:52", note: "next refresh · no model used" }, 3400]);

const out = join(home, "frames"); mkdirSync(out);
const browser = await chromium.launch(process.env.CHROME ? { executablePath: process.env.CHROME } : {});
const tab = await browser.newPage({ viewport: { width: 1000, height: 560 } });
let list = "";
for (const [i, [o, ms]] of frames.entries()) {
  await tab.setContent(html(o).replace(/<div class="foot"[^>]*>updated [^<]*<\/div>/g, (m) => m.replace(/updated [^<]*/, `updated ${o.time}`)));
  const f = join(out, `${String(i).padStart(3, "0")}.png`);
  await tab.screenshot({ path: f });
  list += `file '${f}'\nduration ${ms / 1000}\n`;
}
await browser.close();
list += `file '${join(out, `${String(frames.length - 1).padStart(3, "0")}.png`)}'\n`;
writeFileSync(join(home, "list.txt"), list);
execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", join(home, "list.txt"),
  "-filter_complex", "[0]split[a][b];[a]palettegen=max_colors=160[p];[b][p]paletteuse=dither=bayer:bayer_scale=4", "-fps_mode", "vfr", join(root, "docs/demo.gif")]);
if (process.env.KEEP) console.log(out); else rmSync(home, { recursive: true });
