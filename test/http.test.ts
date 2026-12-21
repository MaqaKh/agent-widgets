import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { freshHome } from "./helpers.js";
import { createHttpServer } from "../src/http.js";
import { loadConfig, putWidget } from "../src/store.js";

let server: Server;
let base: string;
let token: string;

beforeAll(async () => {
  freshHome();
  const cfg = loadConfig();
  token = cfg.token;
  putWidget({
    id: "streak",
    title: "Streak",
    size: "small",
    source: { type: "static", data: { d: 12 } },
    blocks: [{ type: "metric", label: "days", value: "{{data.d}}" }],
  });
  server = createHttpServer(cfg);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => {
  server.close();
});

describe("phone server", () => {
  it("needs the token", async () => {
    expect((await fetch(`${base}/w/streak.json`)).status).toBe(401);
    expect((await fetch(`${base}/w/streak.json?t=wrong`)).status).toBe(401);
    expect((await fetch(`${base}/health`)).status).toBe(200);
  });

  it("serves resolved JSON with the token (query or bearer)", async () => {
    const r1 = await fetch(`${base}/w/streak.json?t=${token}`);
    expect(r1.status).toBe(200);
    const body = await r1.json();
    expect(body).toMatchObject({ id: "streak", size: "small", blocks: [{ type: "metric", value: "12" }] });
    const r2 = await fetch(`${base}/w/streak.json`, { headers: { authorization: `Bearer ${token}` } });
    expect(r2.status).toBe(200);
  });

  it("404s unknown widgets and rejects non-GET", async () => {
    expect((await fetch(`${base}/w/nope.json?t=${token}`)).status).toBe(404);
    expect((await fetch(`${base}/w/streak.json?t=${token}`, { method: "POST" })).status).toBe(405);
  });

  it("serves an HTML preview that escapes text", async () => {
    putWidget({ id: "xss", title: "X", blocks: [{ type: "text", text: "<script>alert(1)</script>" }] });
    const html = await (await fetch(`${base}/w/xss?t=${token}`)).text();
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&#60;script&#62;");
  });

  it("bakes base URL and token into the iOS host script", async () => {
    const js = await (await fetch(`${base}/host.js?t=${token}`)).text();
    expect(js).toContain(`const BASE_URL = "${base}"`);
    expect(js).toContain(`const TOKEN = "${token}"`);
    expect(js).not.toContain("__BASE_URL__");
  });
});
