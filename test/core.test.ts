import { beforeEach, describe, expect, it } from "vitest";
import { freshHome } from "./helpers.js";
import { getPath, resolve, interpolate, formatNumber } from "../src/bind.js";
import { resolveWidget, toText } from "../src/render.js";
import { runSource } from "../src/sources.js";
import { putWidget, getWidget, patchWidget, deleteWidget, listWidgets, loadConfig, saveConfig } from "../src/store.js";
import { refreshWidget, refreshDue } from "../src/refresher.js";

beforeEach(() => {
  freshHome();
});

describe("bindings", () => {
  const scope = { data: { n: 4, items: [{ t: "a" }, { t: "b" }], name: "Ada" } };
  it("reads dot paths, including array length and indexes", () => {
    expect(getPath(scope, "data.items.length")).toBe(2);
    expect(getPath(scope, "data.items.1.t")).toBe("b");
    expect(getPath(scope, "data.missing.deep")).toBeUndefined();
  });
  it("returns raw values for a whole binding and strings for templates", () => {
    expect(resolve("{{data.items}}", scope)).toEqual(scope.data.items);
    expect(resolve("{{ data.n }}", scope)).toBe(4);
    expect(interpolate("Hi {{data.name}}, {{data.n}} left, {{data.nope}}", scope)).toBe("Hi Ada, 4 left, –");
  });
  it("never evaluates code", () => {
    expect(interpolate("{{constructor.constructor}}", scope)).toBe("–");
    expect(interpolate("{{data.n + 1}}", scope)).toBe("{{data.n + 1}}");
  });
  it("formats large numbers compactly", () => {
    expect(formatNumber(84900)).toBe("84.9k");
    expect(formatNumber(1_250_000)).toBe("1.3M");
    expect(formatNumber(3.5)).toBe("3.5");
  });
});

describe("spec + store", () => {
  it("rejects bad ids and too many blocks", () => {
    expect(() => putWidget({ id: "Bad Id", title: "x", blocks: [{ type: "text", text: "a" }] })).toThrow();
    expect(() =>
      putWidget({ id: "ok", title: "x", blocks: Array.from({ length: 13 }, () => ({ type: "text", text: "a" })) }),
    ).toThrow();
  });

  it("fills defaults and stores static data immediately", () => {
    const w = putWidget({
      id: "s",
      title: "Static",
      source: { type: "static", data: { v: 7 } },
      blocks: [{ type: "metric", label: "V", value: "{{data.v}}" }],
    });
    expect(w.spec.size).toBe("medium");
    expect(w.spec.theme.background).toBe("#0d1117");
    expect(w.state.data).toEqual({ v: 7 });
    expect(resolveWidget(w).blocks[0]).toMatchObject({ type: "metric", value: "7" });
  });

  it("patches, lists and deletes", () => {
    putWidget({ id: "a", title: "A", blocks: [{ type: "text", text: "x" }] });
    patchWidget("a", { title: "A2", size: "small" });
    expect(getWidget("a")!.spec).toMatchObject({ title: "A2", size: "small" });
    expect(listWidgets().map((w) => w.spec.id)).toEqual(["a"]);
    expect(deleteWidget("a")).toBe(true);
    expect(deleteWidget("a")).toBe(false);
  });
});

describe("render", () => {
  it("resolves every block type", () => {
    const w = putWidget({
      id: "all",
      title: "All",
      size: "large",
      source: { type: "static", data: { done: 3, total: 4, prs: [{ title: "Fix", n: 1 }, { title: "Feat", n: 2 }], hist: [1, 3, 2, 5], d: -2 } },
      blocks: [
        { type: "text", text: "{{data.prs.length}} open", style: "title" },
        { type: "metric", label: "Δ", value: "{{data.done}}", delta: "{{data.d}}" },
        { type: "progress", label: "Sprint", value: "{{data.done}}", max: "{{data.total}}" },
        { type: "list", items: "{{data.prs}}", itemText: "{{index}}. {{item.title}}", itemDetail: "#{{item.n}}" },
        { type: "sparkline", values: "{{data.hist}}" },
      ],
    });
    const r = resolveWidget(w);
    expect(r.blocks).toEqual([
      { type: "text", text: "2 open", style: "title" },
      { type: "metric", label: "Δ", value: "3", delta: "-2", trend: "down", good: false },
      { type: "progress", label: "Sprint", value: 3, max: 4, ratio: 0.75 },
      { type: "list", items: [{ text: "1. Fix", detail: "#1" }, { text: "2. Feat", detail: "#2" }] },
      { type: "sparkline", values: [1, 3, 2, 5] },
    ]);
    const text = toText(r);
    expect(text).toContain("Sprint [███████████████░░░░░] 75%");
    expect(text).toContain("• 2. Feat — #2");
    expect(text).toContain("▁▅▃█");
  });

  it("treats a non-array list binding as empty instead of crashing", () => {
    const w = putWidget({ id: "e", title: "E", blocks: [{ type: "list", items: "{{data.nothing}}" }] });
    expect(resolveWidget(w).blocks[0]).toEqual({ type: "list", items: [] });
  });
});

describe("sources", () => {
  it("refuses command sources until allowed", async () => {
    await expect(runSource({ type: "command", run: "echo 1" }, { allowCommands: false })).rejects.toThrow(/allow-commands/);
  });

  it("parses JSON from commands and wraps plain text", async () => {
    expect(await runSource({ type: "command", run: `echo '{"a":1}'` }, { allowCommands: true })).toEqual({ a: 1 });
    expect(await runSource({ type: "command", run: "echo hello" }, { allowCommands: true })).toEqual({ text: "hello" });
  });

  it("reports command failures briefly", async () => {
    await expect(runSource({ type: "command", run: "exit 3" }, { allowCommands: true })).rejects.toThrow(/command failed/);
  });
});

describe("refresher", () => {
  it("refreshes due command widgets and keeps last good data on failure", async () => {
    const cfg = loadConfig();
    saveConfig({ ...cfg, allowCommands: true });
    putWidget({
      id: "cmd",
      title: "Cmd",
      source: { type: "command", run: `echo '{"n":5}'` },
      blocks: [{ type: "metric", label: "n", value: "{{data.n}}" }],
    });
    expect(await refreshDue()).toEqual(["cmd"]);
    expect(getWidget("cmd")!.state).toMatchObject({ data: { n: 5 }, error: null });
    // Not due again until refreshMinutes have passed.
    expect(await refreshDue()).toEqual([]);

    patchWidget("cmd", { source: { type: "command", run: "exit 1" } });
    putWidget({ ...getWidget("cmd")!.spec }); // same source → state kept
    await refreshWidget("cmd");
    const st = getWidget("cmd")!.state;
    expect(st.error).toMatch(/command failed/);
  });
});

describe("metric colouring", () => {
  it("marks a drop as good when lower is better", () => {
    const w = putWidget({
      id: "lat",
      title: "Lat",
      source: { type: "static", data: { d: -24 } },
      blocks: [{ type: "metric", label: "p95", value: 182, delta: "{{data.d}}", higherIsBetter: false }],
    });
    expect(resolveWidget(w).blocks[0]).toMatchObject({ trend: "down", good: true, delta: "-24" });
  });
});
