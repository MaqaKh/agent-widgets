#!/usr/bin/env node
import { networkInterfaces } from "node:os";
import { createHttpServer } from "./http.js";
import { runMcp } from "./mcp.js";
import { startRefresher, refreshWidget } from "./refresher.js";
import { resolveWidget, toText } from "./render.js";
import { homeDir, listWidgets, loadConfig, putWidget, saveConfig } from "./store.js";

const HELP = `agent-widgets: let any AI agent put live widgets on your phone

Usage:
  agent-widgets serve              Run the refresher + phone server (keep it running)
  agent-widgets mcp                MCP server over stdio (add this to your agent)
  agent-widgets list               Show every widget as text
  agent-widgets demo               Add four example widgets
  agent-widgets allow-commands     Let widgets run shell commands on this machine
  agent-widgets deny-commands      Turn command sources off again
  agent-widgets set-url <url>      Address the phone uses (LAN IP, Tailscale, tunnel)
  agent-widgets token              Print the phone token

Data lives in ${homeDir()}`;

function lan(port: number): string[] {
  const out: string[] = [];
  for (const addrs of Object.values(networkInterfaces()))
    for (const a of addrs ?? []) if (a.family === "IPv4" && !a.internal) out.push(`http://${a.address}:${port}`);
  return out;
}

async function main(argv: string[]): Promise<void> {
  const [cmd, arg] = argv;
  switch (cmd) {
    case "mcp":
      return runMcp();

    case "serve": {
      const cfg = loadConfig();
      const host = process.env.AGENT_WIDGETS_HOST ?? "0.0.0.0";
      createHttpServer(cfg).listen(cfg.port, host, () => {
        const bases = cfg.publicUrl ? [cfg.publicUrl] : [`http://localhost:${cfg.port}`, ...lan(cfg.port)];
        console.log(`agent-widgets serving on ${host}:${cfg.port}`);
        for (const b of bases) console.log(`  preview: ${b}/?t=${cfg.token}`);
        console.log(`  iOS host script: ${bases.at(-1)}/host.js?t=${cfg.token}`);
        console.log(`  command sources: ${cfg.allowCommands ? "ON" : "off (agent-widgets allow-commands)"}`);
      });
      startRefresher(30_000, (m) => console.log(new Date().toISOString(), m));
      return;
    }

    case "list": {
      const all = listWidgets();
      console.log(all.length ? all.map((w) => toText(resolveWidget(w))).join("\n\n") : "No widgets yet.");
      return;
    }

    case "demo": {
      putWidget({
        id: "hello",
        title: "Hello",
        size: "small",
        source: { type: "static", data: { streak: 12, goal: 30 } },
        blocks: [
          { type: "text", text: "Ship streak", style: "title" },
          { type: "metric", label: "days in a row", value: "{{data.streak}}", delta: 1 },
          { type: "progress", label: "to 30", value: "{{data.streak}}", max: "{{data.goal}}" },
        ],
      });
      putWidget({
        id: "pr-queue",
        title: "Review queue",
        size: "medium",
        url: "https://github.com/pulls/review-requested",
        source: {
          type: "static",
          data: {
            change: 2,
            prs: [
              { title: "Fix refund race", repo: "api", n: 412 },
              { title: "Add currency rounding", repo: "ledger", n: 88 },
              { title: "Bump Spring Boot", repo: "gateway", n: 131 },
            ],
          },
        },
        blocks: [
          { type: "metric", label: "PRs waiting on you", value: "{{data.prs.length}}", delta: "{{data.change}}" },
          { type: "list", items: "{{data.prs}}", itemText: "{{item.title}}", itemDetail: "{{item.repo}}#{{item.n}}", max: 3 },
        ],
      });
      putWidget({
        id: "latency",
        title: "API latency",
        size: "small",
        theme: { background: "#1b1f24", accent: "#e3b341", text: "#f0f6fc", muted: "#8b949e" },
        source: { type: "static", data: { p95: 182, delta: -24, history: [260, 240, 251, 230, 214, 206, 182] } },
        blocks: [
          { type: "metric", label: "p95 latency (ms)", value: "{{data.p95}}", delta: "{{data.delta}}", higherIsBetter: false },
          { type: "sparkline", values: "{{data.history}}" },
        ],
      });
      putWidget({
        id: "hn-top",
        title: "Hacker News",
        size: "large",
        refreshMinutes: 15,
        source: { type: "http", url: "https://hn.algolia.com/api/v1/search?tags=front_page&hitsPerPage=12", pick: "hits" },
        url: "https://news.ycombinator.com",
        blocks: [
          { type: "text", text: "HN front page", style: "title" },
          { type: "list", items: "{{data}}", itemText: "{{item.title}}", itemDetail: "▲{{item.points}}", max: 12 },
        ],
      });
      await refreshWidget("hn-top");
      console.log("Added demo widgets: hello, pr-queue, latency (made-up data), hn-top (live)\n");
      console.log(listWidgets().map((w) => toText(resolveWidget(w))).join("\n\n"));
      return;
    }

    case "allow-commands":
    case "deny-commands": {
      const cfg = loadConfig();
      cfg.allowCommands = cmd === "allow-commands";
      saveConfig(cfg);
      console.log(`command sources ${cfg.allowCommands ? "ON: widgets may run shell commands as you" : "off"}`);
      return;
    }

    case "set-url": {
      if (!arg) throw new Error("usage: agent-widgets set-url http://100.64.0.5:7781");
      const cfg = loadConfig();
      cfg.publicUrl = new URL(arg).toString().replace(/\/$/, "");
      saveConfig(cfg);
      console.log(`phone URL set to ${cfg.publicUrl}\nRestart serve, then copy the host script to your phone again.`);
      return;
    }

    case "token":
      console.log(loadConfig().token);
      return;

    default:
      console.log(HELP);
  }
}

main(process.argv.slice(2)).catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
