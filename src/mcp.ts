import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { networkInterfaces } from "node:os";
import { refreshWidget } from "./refresher.js";
import { resolveWidget, toText } from "./render.js";
import { WidgetSpec, type StoredWidget } from "./spec.js";
import { deleteWidget, getWidget, listWidgets, loadConfig, patchWidget, putWidget } from "./store.js";

const FORMAT_GUIDE = `
A widget is a title, a data source and up to 12 blocks. Strings can contain bindings like {{data.count}}
that are filled from the source's JSON on every refresh. No code runs on the phone.

Sources:
- {"type":"static","data":{...}}                          fixed data
- {"type":"http","url":"https://…","pick":"items"}         JSON from a URL (pick = dot path)
- {"type":"command","run":"gh pr list --json title,url"}   shell command printing JSON (needs \`agent-widgets allow-commands\`)

Blocks:
- {"type":"text","text":"Hello {{data.name}}","style":"title|body|caption"}
- {"type":"metric","label":"Open PRs","value":"{{data.length}}","delta":"{{data.change}}","higherIsBetter":true}
- {"type":"progress","label":"Sprint","value":"{{data.done}}","max":"{{data.total}}"}
- {"type":"list","items":"{{data}}","itemText":"{{item.title}}","itemDetail":"#{{item.number}}","max":5}
- {"type":"sparkline","values":"{{data.history}}"}

Sizes: small (2-3 blocks), medium (3-4 blocks), large (up to ~8). Keep text short; phones truncate.
Arrays expose .length, e.g. {{data.length}}. Inside a list use {{item.…}} and {{index}}.
`.trim();

/**
 * Every field optional and WITHOUT defaults: zod fills defaults even inside .partial(),
 * which would silently reset e.g. the data source on a title-only update.
 */
const UPDATE_SHAPE = {
  ...Object.fromEntries(
    Object.entries(WidgetSpec.shape)
      .filter(([k]) => k !== "id")
      .map(([k, v]) => [k, (v instanceof z.ZodDefault ? v.unwrap() : v).optional()]),
  ),
  id: WidgetSpec.shape.id,
} as { id: typeof WidgetSpec.shape.id } & Record<string, z.ZodOptional<z.ZodType>>;

function textResult(text: string) {
  return { content: [{ type: "text" as const, text }] };
}

function describe(w: StoredWidget): string {
  return `${toText(resolveWidget(w))}\n\nResolved JSON sent to the phone:\n${JSON.stringify(resolveWidget(w), null, 2)}`;
}

function lanUrls(port: number): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(networkInterfaces())) {
    for (const a of addrs ?? []) if (a.family === "IPv4" && !a.internal) out.push(`http://${a.address}:${port}`);
  }
  return out;
}

export function buildMcpServer(): McpServer {
  const server = new McpServer(
    { name: "agent-widgets", version: "0.1.0" },
    {
      instructions:
        "Puts live widgets on the user's phone home screen. Create a widget, read the preview the tool returns, " +
        "and fix bindings that show '–' before telling the user it is done. Call phone_setup if the user has not " +
        "installed the phone side yet.\n\n" +
        FORMAT_GUIDE,
    },
  );

  server.registerTool(
    "create_widget",
    {
      title: "Create or replace a home screen widget",
      description: `Create (or replace, same id) a live widget for the user's phone. Fetches the data once and returns a text preview so you can check the bindings.\n\n${FORMAT_GUIDE}`,
      inputSchema: WidgetSpec.shape,
    },
    async (args) => {
      const stored = putWidget(args);
      const fresh = (await refreshWidget(stored.spec.id)) ?? stored;
      return textResult(`Saved widget "${fresh.spec.id}".\n\n${describe(fresh)}`);
    },
  );

  server.registerTool(
    "update_widget",
    {
      title: "Change part of a widget",
      description: "Change some fields of an existing widget (title, blocks, source, size, theme, refreshMinutes, url). Returns the new preview.",
      inputSchema: UPDATE_SHAPE,
    },
    async ({ id, ...patch }) => {
      const clean = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
      patchWidget(id, clean);
      const fresh = await refreshWidget(id);
      return textResult(`Updated "${id}".\n\n${describe(fresh!)}`);
    },
  );

  server.registerTool(
    "preview_widget",
    {
      title: "Refresh and preview a widget",
      description: "Run the widget's data source now and return what the phone will show.",
      inputSchema: { id: z.string() },
      annotations: { readOnlyHint: false },
    },
    async ({ id }) => {
      const fresh = await refreshWidget(id);
      if (!fresh) return textResult(`No widget "${id}". Existing: ${listWidgets().map((w) => w.spec.id).join(", ") || "none"}`);
      return textResult(describe(fresh));
    },
  );

  server.registerTool(
    "list_widgets",
    {
      title: "List widgets",
      description: "List every widget with its current preview.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      const all = listWidgets();
      if (!all.length) return textResult("No widgets yet.");
      return textResult(all.map((w) => toText(resolveWidget(w))).join("\n\n"));
    },
  );

  server.registerTool(
    "delete_widget",
    {
      title: "Delete a widget",
      description: "Remove a widget. The home screen will show 'not found' until the user removes it there too.",
      inputSchema: { id: z.string() },
      annotations: { destructiveHint: true },
    },
    async ({ id }) => textResult(deleteWidget(id) ? `Deleted "${id}".` : `No widget "${id}".`),
  );

  server.registerTool(
    "phone_setup",
    {
      title: "How to show widgets on the phone",
      description: "Step-by-step instructions for adding a widget to the user's iPhone or Android home screen.",
      inputSchema: { id: z.string().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ id }) => {
      const cfg = loadConfig();
      const bases = cfg.publicUrl ? [cfg.publicUrl] : lanUrls(cfg.port);
      const base = bases[0] ?? `http://<this-computer>:${cfg.port}`;
      const which = id ?? getWidget(listWidgets()[0]?.spec.id ?? "")?.spec.id ?? "<widget-id>";
      return textResult(
        [
          "Make sure `agent-widgets serve` is running on this computer (it refreshes data and serves the phone).",
          `The phone must reach ${base} (same Wi-Fi, or Tailscale / a tunnel; set it with \`agent-widgets set-url <url>\`).`,
          "",
          "iPhone / iPad (no App Store build needed):",
          "1. Install the free app Scriptable.",
          `2. On the phone, open ${base}/host.js?t=${cfg.token} , copy the script, and paste it into a new Scriptable script named "AgentWidget".`,
          "3. Long-press the home screen → + → Scriptable → pick a size → Edit Widget.",
          `4. Script: AgentWidget. Parameter: ${which}`,
          "",
          `Browser preview: ${base}/?t=${cfg.token}`,
          "Android: native app is on the v0.2 roadmap; the browser preview works meanwhile.",
          "",
          "Treat the token like a password; anyone with it can read these widgets.",
        ].join("\n"),
      );
    },
  );

  return server;
}

export async function runMcp(): Promise<void> {
  const server = buildMcpServer();
  await server.connect(new StdioServerTransport());
}
