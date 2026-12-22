# agent-widgets

**Ask your agent for a widget. It shows up on your iPhone and keeps itself updated.** Any agent, any model, on your own machine, with no account.

Ask Claude Code, Codex, OpenCode, Hermes or any MCP client:

> "Put the PRs waiting on my review on my phone."

It designs the widget, checks a preview, and saves it. Your phone picks it up, and it refreshes without using your model.

![An agent creates a checkout health widget; the error count then rises and turns red](docs/demo.gif)

<sub>A real run of the MCP server against a made-up API. The phone is a drawing around the browser preview, and the wait between refreshes is cut. Rebuild it with `node scripts/demo.mjs`.</sub>

## Why

Claude's app got home screen widgets on 14 December 2026, in beta for paid plans. agent-widgets brings the idea to **every agent** you already use, without a hosted service in the middle:

- **Any agent, any model.** It's an MCP server, so Claude Code, Codex, OpenCode, Hermes or a local model can all drive it.
- **No account and no hosted service.** Your machine fetches the data with your own credentials and serves it straight to your phone.
- **Refreshing costs no tokens.** Your machine re-runs the data source every 5 minutes to 24 hours, as you set it. No model is involved.
- **Whole layouts, not just a number.** Metrics, lists, progress bars and sparklines, arranged by your agent.
- **No app to install from a store on iOS.** It renders through [Scriptable](https://scriptable.app), a free iOS app, with one host script.
- **Safe by design.** The phone gets resolved JSON and draws it. No code from the server ever runs on your phone.

## Quick start

```bash
# Node 20 or newer
npm install -g https://github.com/MaqaKh/agent-widgets/releases/download/v0.1.0/agent-widgets-0.1.0.tgz
agent-widgets demo      # four example widgets
agent-widgets serve     # keep this running
```

`serve` prints a browser preview link and the iOS host-script link.

### Connect your agent

Claude Code:

```bash
claude mcp add agent-widgets -- agent-widgets mcp
```

Any other MCP client (Codex, OpenCode, Hermes, Cursor…): add a stdio server with the command `agent-widgets mcp`.

### Put it on your iPhone

1. Install **Scriptable** (free) from the App Store.
2. On the phone, open the `host.js` link that `serve` printed, copy the script, and save it in Scriptable as **AgentWidget**.
3. Long-press the home screen → **+** → Scriptable → choose a size → **Edit Widget**.
4. Script: **AgentWidget**. Parameter: your widget id (for example `pr-queue`).

Your phone needs to reach the machine running `serve`: the same Wi-Fi, [Tailscale](https://tailscale.com), or a tunnel. If the address differs from what `serve` detects, run `agent-widgets set-url http://your-address:7781`, restart `serve`, and copy the script to your phone again.

If the phone says it can't reach the server on the same Wi-Fi, your router may be keeping devices apart (common on guest and some home networks). Tailscale gets around that.

Or just ask your agent: *"how do I put it on my phone?"* It calls `phone_setup` and walks you through it.

## What your agent gets

| Tool | What it does |
|---|---|
| `create_widget` | Create or replace a widget, fetch its data once, return a text preview so the agent can fix bindings |
| `update_widget` | Change some fields (title, blocks, source, size, theme, refresh) |
| `preview_widget` | Re-run the data source and show what the phone will draw |
| `list_widgets` | Every widget, as text |
| `delete_widget` | Remove one |
| `phone_setup` | Step-by-step phone instructions with the right links |

## The widget format

A widget is a title, one data source and up to 12 blocks. Strings can contain bindings like `{{data.count}}`, filled from the source's JSON on every refresh.

```json
{
  "id": "pr-queue",
  "title": "Review queue",
  "size": "medium",
  "refreshMinutes": 15,
  "url": "https://github.com/pulls/review-requested",
  "source": { "type": "command", "run": "gh search prs --review-requested=@me --state=open --json title,repository,number" },
  "blocks": [
    { "type": "metric", "label": "PRs waiting on you", "value": "{{data.length}}" },
    { "type": "list", "items": "{{data}}", "itemText": "{{item.title}}", "itemDetail": "#{{item.number}}", "max": 3 }
  ]
}
```

**Sources:** `static` (fixed data), `http` (JSON from a URL, with optional `pick` path), `command` (a shell command that prints JSON).

**Blocks:** `text` (title, body, caption), `metric` (big number with a coloured delta; set `higherIsBetter: false` for latency or cost), `progress`, `list`, `sparkline`.

**Sizes:** `small`, `medium`, `large`. **Themes:** background, text, accent and muted colours.

## Security

- **Command sources are off by default.** They run shell commands as you, so you turn them on yourself with `agent-widgets allow-commands`.
- **Every request needs a token.** It's generated on first run and stored in `~/.agent-widgets/config.json` (mode 600). Treat it like a password: anyone with it can read your widgets.
- **The server is read-only.** Over HTTP it only serves GET requests. Widgets are created through the MCP server on your own machine.
- **No code runs on the phone.** Bindings are dot paths, not expressions. The phone only draws resolved JSON.
- If you expose the server beyond your LAN, use Tailscale or a tunnel with HTTPS rather than opening a port.

## CLI

```
agent-widgets serve              Run the refresher + phone server
agent-widgets mcp                MCP server over stdio
agent-widgets list               Show every widget as text
agent-widgets demo               Add example widgets
agent-widgets allow-commands     Let widgets run shell commands
agent-widgets deny-commands      Turn that off again
agent-widgets set-url <url>      Address the phone should use
agent-widgets token              Print the phone token
```

Set `AGENT_WIDGETS_HOME` to keep data somewhere other than `~/.agent-widgets`, and `AGENT_WIDGETS_PORT` to change the port (default 7781).

## Limits (v0.1)

- **iOS decides when widgets refresh.** It honours the requested time loosely, so expect a few minutes of drift.
- **No native Android app yet.** The browser preview works on Android meanwhile.
- **Command and HTTP sources run on the machine running `serve`.** If that machine sleeps, widgets show their last data with the time it was updated.

## Similar projects

- **Claude's home screen widgets:** built into the Claude app. Pick those if Claude is the only agent you use.
- **[WidgetDash](https://github.com/purian/widgetdash-mcp):** an MCP server for its own iPhone app. It also does Lock Screen and Live Activities, which this doesn't. It needs API keys and sends values through its hosted API.

## Roadmap

- **Next: Android,** with a native widget host (Jetpack Glance), Lock Screen and StandBy sizes, refresh on change via webhook, tap actions that call back to your agent
- **v0.3:** a shared gallery of widget recipes (`gh`, Linear, Stripe, Grafana, Home Assistant…), plus one-command install for popular agents

## Development

```bash
git clone https://github.com/MaqaKh/agent-widgets && cd agent-widgets
npm install     # also builds
npm test        # unit, HTTP, MCP (in memory and over stdio), and the iOS script against a mocked Scriptable runtime
```

## License

MIT
