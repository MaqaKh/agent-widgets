import { beforeAll, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { existsSync } from "node:fs";
import { freshHome } from "./helpers.js";
import { buildMcpServer } from "../src/mcp.js";

const text = (r: any) => (r.content as { text: string }[]).map((c) => c.text).join("\n");

describe("MCP tools (in memory)", () => {
  let client: Client;

  beforeAll(async () => {
    freshHome();
    const [a, b] = InMemoryTransport.createLinkedPair();
    await buildMcpServer().connect(a);
    client = new Client({ name: "test", version: "0" });
    await client.connect(b);
  });

  it("lists the six tools", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      ["create_widget", "delete_widget", "list_widgets", "phone_setup", "preview_widget", "update_widget"].sort(),
    );
    const create = tools.find((t) => t.name === "create_widget")!;
    expect(create.inputSchema.required).toEqual(expect.arrayContaining(["id", "title", "blocks"]));
  });

  it("creates a widget and returns a preview the agent can check", async () => {
    const r = await client.callTool({
      name: "create_widget",
      arguments: {
        id: "prs",
        title: "My PRs",
        source: { type: "static", data: [{ title: "Fix login", number: 42 }] },
        blocks: [
          { type: "metric", label: "Open PRs", value: "{{data.length}}" },
          { type: "list", items: "{{data}}", itemText: "{{item.title}}", itemDetail: "#{{item.number}}" },
        ],
      },
    });
    const out = text(r);
    expect(out).toContain('Saved widget "prs"');
    expect(out).toContain("Open PRs: 1");
    expect(out).toContain("• Fix login — #42");
  });

  it("returns a validation error instead of saving a broken widget", async () => {
    const r = await client.callTool({
      name: "create_widget",
      arguments: { id: "BAD ID", title: "x", blocks: [] },
    });
    expect(r.isError).toBe(true);
  });

  it("updates, previews, lists, explains phone setup and deletes", async () => {
    expect(text(await client.callTool({ name: "update_widget", arguments: { id: "prs", title: "Review queue" } }))).toContain(
      "Review queue",
    );
    expect(text(await client.callTool({ name: "preview_widget", arguments: { id: "prs" } }))).toContain("Fix login");
    expect(text(await client.callTool({ name: "list_widgets", arguments: {} }))).toContain("Review queue");
    const setup = text(await client.callTool({ name: "phone_setup", arguments: { id: "prs" } }));
    expect(setup).toContain("Scriptable");
    expect(setup).toContain("Parameter: prs");
    expect(text(await client.callTool({ name: "delete_widget", arguments: { id: "prs" } }))).toContain("Deleted");
  });
});

describe("MCP over stdio (built binary)", () => {
  it.skipIf(!existsSync("dist/cli.js"))("starts and answers tools/list", async () => {
    const home = freshHome();
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["dist/cli.js", "mcp"],
      env: { ...process.env, AGENT_WIDGETS_HOME: home } as Record<string, string>,
    });
    const client = new Client({ name: "stdio-test", version: "0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    expect(tools.length).toBe(6);
    await client.close();
  });
});
