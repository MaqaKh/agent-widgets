/**
 * Runs host/AgentWidget.js against a minimal mock of Scriptable's widget API,
 * talking to a real agent-widgets server, and checks what it would draw.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { freshHome } from "./helpers.js";
import { createHttpServer, hostScript } from "../src/http.js";
import { loadConfig, putWidget } from "../src/store.js";

class Color { constructor(public hex: string) {} }
class Size { constructor(public w: number, public h: number) {} }
class Rect { constructor(public x: number, public y: number, public w: number, public h: number) {} }
class Point { constructor(public x: number, public y: number) {} }
class Path { pts: Point[] = []; move(p: Point) { this.pts.push(p); } addLine(p: Point) { this.pts.push(p); } }
class Img { constructor(public kind: string) {} }
class DrawContext {
  kind = "bar"; size?: Size; opaque = true; respectScreenScale = false;
  setFillColor() {} fillRect() {} setStrokeColor() {} setLineWidth() {} strokePath() {}
  addPath() { this.kind = "spark"; }
  getImage() { return new Img(this.kind); }
}
const Font = new Proxy({}, { get: (_t, name) => (size: number) => ({ name, size }) });

type Node = { kind: string; text?: string; children?: Node[]; [k: string]: unknown };
class Stack {
  children: Node[] = [];
  addText(text: string) { const n: Node = { kind: "text", text }; this.children.push(n); return n; }
  addStack() { const s = new Stack(); this.children.push(s as unknown as Node); return s; }
  addImage(img: Img) { const n: Node = { kind: "image", image: img.kind }; this.children.push(n); return n; }
  addSpacer() {}
  layoutHorizontally() {} bottomAlignContent() {} setPadding() {}
}
class ListWidget extends Stack {
  presented?: string; url?: string; refreshAfterDate?: Date; backgroundColor?: Color;
  async presentSmall() { this.presented = "small"; } async presentMedium() { this.presented = "medium"; } async presentLarge() { this.presented = "large"; }
}
class Request {
  timeoutInterval = 60;
  constructor(public url: string) {}
  async loadJSON() { const r = await fetch(this.url); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); }
}

function allText(n: { children?: Node[] }): string[] {
  return (n.children ?? []).flatMap((c) => [...(c.text !== undefined ? [c.text] : []), ...allText(c as never)]);
}
function images(n: { children?: Node[] }): string[] {
  return (n.children ?? []).flatMap((c) => [...(c.kind === "image" ? [c.image as string] : []), ...images(c as never)]);
}

async function runHost(source: string, widgetParameter: string, widgetFamily = "medium") {
  let shown: ListWidget | undefined;
  const Script = { setWidget: (w: ListWidget) => { shown = w; }, complete: () => {} };
  const config = { runsInWidget: true, widgetFamily };
  const args = { widgetParameter };
  const globals = { ListWidget, Color, Size, Rect, Point, Path, DrawContext, Font, Request, Script, config, args };
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  await new AsyncFunction(...Object.keys(globals), source)(...Object.values(globals));
  return shown!;
}

let server: Server;
let source: string;

beforeAll(async () => {
  freshHome();
  const cfg = loadConfig();
  putWidget({
    id: "dash",
    title: "Dash",
    size: "large",
    url: "https://github.com/pulls",
    source: { type: "static", data: { n: 3, d: 1, done: 2, total: 4, prs: [{ t: "Fix login", n: 42 }], h: [1, 4, 2, 6] } },
    blocks: [
      { type: "text", text: "Review queue", style: "title" },
      { type: "metric", label: "Open PRs", value: "{{data.n}}", delta: "{{data.d}}" },
      { type: "progress", label: "Sprint", value: "{{data.done}}", max: "{{data.total}}" },
      { type: "list", items: "{{data.prs}}", itemText: "{{item.t}}", itemDetail: "#{{item.n}}" },
      { type: "sparkline", values: "{{data.h}}" },
    ],
  });
  server = createHttpServer(cfg);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  source = hostScript(`http://127.0.0.1:${(server.address() as AddressInfo).port}`, cfg.token);
});

afterAll(() => server.close());

describe("Scriptable host script", () => {
  it("draws every block type from the server's JSON", async () => {
    const w = await runHost(source, "dash", "large");
    const texts = allText(w);
    expect(texts).toEqual(
      expect.arrayContaining(["Review queue", "Open PRs", "3", "+1", "Sprint 50%", "• Fix login", "#42"]),
    );
    expect(images(w)).toEqual(["bar", "spark"]);
    expect(w.url).toBe("https://github.com/pulls");
    expect(w.backgroundColor?.hex).toBe("#0d1117");
    expect(w.refreshAfterDate!.getTime()).toBeGreaterThan(Date.now() + 29 * 60_000);
  });

  it("lists widget ids when Parameter is empty, best size first", async () => {
    putWidget({ id: "tiny", title: "T", size: "small", blocks: [{ type: "text", text: "x" }] });
    const texts = allText(await runHost(source, "", "small"));
    expect(texts[0]).toBe("Edit Widget → Parameter:");
    expect(texts.slice(1)).toEqual(["tiny", "dash  (large)"]);
  });

  it("explains an unknown id instead of crashing", async () => {
    expect(allText(await runHost(source, "nope")).join(" ")).toMatch(/HTTP 404/);
  });

  it("hides list details in the small size", async () => {
    const texts = allText(await runHost(source, "dash", "small"));
    expect(texts).toContain("• Fix login");
    expect(texts).not.toContain("#42");
  });

  it("fits as many list rows as the size has room for", async () => {
    const data = Array.from({ length: 12 }, (_, i) => ({ t: `row ${i}` }));
    const list = { type: "list" as const, items: "{{data}}", itemText: "{{item.t}}", max: 12 };
    putWidget({ id: "titled", title: "T", source: { type: "static", data }, blocks: [{ type: "text", text: "Top", style: "title" }, list] });
    putWidget({ id: "counted", title: "T", source: { type: "static", data }, blocks: [{ type: "metric", label: "n", value: "{{data.length}}" }, list] });
    const rows = async (id: string, size: string) => allText(await runHost(source, id, size)).filter((t) => t.startsWith("• ")).length;
    expect(await rows("titled", "medium")).toBe(5);
    expect(await rows("counted", "medium")).toBe(3);
    expect(await rows("titled", "large")).toBe(12);
  });
});
