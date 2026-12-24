// AgentWidget: Scriptable host for agent-widgets (https://github.com/megadjou/agent-widgets)
// Install once. For each home screen widget, set Parameter to the widget id your agent created.
// Everything is drawn from resolved JSON; this script never evaluates code from the server.

const BASE_URL = "__BASE_URL__";
const TOKEN = "__TOKEN__";

const SIZES = { small: 1, medium: 2, large: 3 };

async function load(id) {
  const req = new Request(`${BASE_URL}/w/${encodeURIComponent(id)}.json?t=${encodeURIComponent(TOKEN)}`);
  req.timeoutInterval = 15;
  return await req.loadJSON();
}

function color(hex) {
  return new Color(hex);
}

function addLine(w, text, font, hex, lines) {
  const t = w.addText(String(text));
  t.font = font;
  t.textColor = color(hex);
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.7;
  return t;
}

function bar(ratio, accent, track) {
  const ctx = new DrawContext();
  ctx.size = new Size(300, 10);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  ctx.setFillColor(color(track));
  ctx.fillRect(new Rect(0, 0, 300, 10));
  ctx.setFillColor(color(accent));
  ctx.fillRect(new Rect(0, 0, Math.max(0, Math.min(1, ratio)) * 300, 10));
  return ctx.getImage();
}

function spark(values, accent) {
  const ctx = new DrawContext();
  ctx.size = new Size(300, 40);
  ctx.opaque = false;
  ctx.respectScreenScale = true;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const path = new Path();
  values.forEach((v, i) => {
    const p = new Point((i / (values.length - 1)) * 300, 38 - ((v - min) / span) * 36);
    i === 0 ? path.move(p) : path.addLine(p);
  });
  ctx.addPath(path);
  ctx.setStrokeColor(color(accent));
  ctx.setLineWidth(2.5);
  ctx.strokePath();
  return ctx.getImage();
}

// Points each block takes, and the content height of each size on the smallest iPhones.
const HEIGHT = { small: 117, medium: 117, large: 287 };
const BLOCK = { metric: 52, progress: 28, sparkline: 38 };
const TEXT = { title: 22, body: 36, caption: 16 };
const ROW = { small: 15, medium: 15, large: 19 };

/** How many list rows fit once every other block and the footer have their space. */
function listRows(blocks, family) {
  const lists = blocks.filter((b) => b.type === "list").length || 1;
  const used = blocks.reduce((n, b) => n + (b.type === "text" ? TEXT[b.style] || 36 : BLOCK[b.type] || 4), 15);
  return Math.max(1, Math.floor(((HEIGHT[family] || HEIGHT.medium) - used) / (ROW[family] || ROW.medium) / lists));
}

function render(data, family) {
  const t = data.theme;
  const w = new ListWidget();
  w.backgroundColor = color(t.background);
  w.setPadding(12, 14, 12, 14);
  if (data.url) w.url = data.url;
  w.refreshAfterDate = new Date(Date.now() + Math.max(5, data.refreshMinutes || 30) * 60 * 1000);

  const listMax = listRows(data.blocks, family);
  for (const b of data.blocks) {
    if (b.type === "text") {
      const font = b.style === "title" ? Font.boldSystemFont(15) : b.style === "caption" ? Font.systemFont(10) : Font.systemFont(13);
      addLine(w, b.text, font, b.style === "caption" ? t.muted : t.text, b.style === "body" ? 2 : 1);
    } else if (b.type === "metric") {
      addLine(w, b.label, Font.systemFont(10), t.muted);
      const row = w.addStack();
      row.layoutHorizontally();
      row.bottomAlignContent();
      const v = row.addText(b.value);
      v.font = Font.boldRoundedSystemFont(family === "small" ? 26 : 30);
      v.textColor = color(t.text);
      v.minimumScaleFactor = 0.5;
      if (b.delta) {
        row.addSpacer(4);
        const d = row.addText(b.delta);
        d.font = Font.mediumSystemFont(12);
        d.textColor = color(b.good === true ? "#3fb950" : b.good === false ? "#f85149" : t.muted);
      }
    } else if (b.type === "progress") {
      addLine(w, `${b.label || ""} ${Math.round(b.ratio * 100)}%`.trim(), Font.systemFont(10), t.muted);
      w.addSpacer(2);
      const img = w.addImage(bar(b.ratio, t.accent, t.muted + "55"));
      img.imageSize = new Size(family === "small" ? 140 : 300, 6);
      img.cornerRadius = 3;
    } else if (b.type === "list") {
      for (const item of b.items.slice(0, listMax)) {
        const row = w.addStack();
        row.layoutHorizontally();
        const a = row.addText(`• ${item.text}`);
        a.font = Font.systemFont(family === "large" ? 15 : 12);
        a.textColor = color(t.text);
        a.lineLimit = 1;
        if (item.detail && family !== "small") {
          row.addSpacer();
          const d = row.addText(item.detail);
          d.font = Font.systemFont(family === "large" ? 13 : 11);
          d.textColor = color(t.muted);
        }
      }
    } else if (b.type === "sparkline" && b.values.length > 1) {
      const img = w.addImage(spark(b.values, t.accent));
      img.imageSize = new Size(family === "small" ? 140 : 300, 34);
    }
    w.addSpacer(4);
  }
  w.addSpacer();
  const foot = data.error ? `⚠ ${data.error}` : data.updatedAt ? `updated ${new Date(data.updatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : "waiting…";
  addLine(w, foot, Font.systemFont(9), data.error ? "#f85149" : t.muted);
  return w;
}

function errorWidget(message) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#0d1117");
  addLine(w, "agent-widgets", Font.boldSystemFont(13), "#e6edf3");
  addLine(w, message, Font.systemFont(11), "#f85149", 4);
  return w;
}

/** No Parameter yet: list the widget ids the server has, best fits for this size first. */
async function pickerWidget(family) {
  try {
    const req = new Request(`${BASE_URL}/w?t=${encodeURIComponent(TOKEN)}`);
    req.timeoutInterval = 15;
    const all = await req.loadJSON();
    if (!all.length) return errorWidget("No widgets yet. Ask your agent to create one.");
    const sorted = all.filter((x) => x.size === family).concat(all.filter((x) => x.size !== family));
    const w = new ListWidget();
    w.backgroundColor = new Color("#0d1117");
    w.setPadding(12, 14, 12, 14);
    addLine(w, "Edit Widget → Parameter:", Font.boldSystemFont(13), "#e6edf3");
    w.addSpacer(4);
    const max = family === "small" ? 3 : family === "medium" ? 4 : 10;
    for (const x of sorted.slice(0, max)) {
      addLine(w, `${x.id}${x.size === family ? "" : `  (${x.size})`}`, Font.mediumMonospacedSystemFont(12), x.size === family ? "#2f81f7" : "#8b949e");
    }
    return w;
  } catch (e) {
    return errorWidget(`Can't reach ${BASE_URL}: ${e.message || e}`);
  }
}

async function main() {
  const id = (args.widgetParameter || "").trim();
  const family = config.widgetFamily || "medium";
  let widget;
  if (!id) {
    widget = await pickerWidget(family);
  } else {
    try {
      widget = render(await load(id), family);
    } catch (e) {
      widget = errorWidget(`Can't reach ${BASE_URL}: ${e.message || e}`);
    }
  }
  if (config.runsInWidget) {
    Script.setWidget(widget);
  } else {
    const size = SIZES[family] === 1 ? "presentSmall" : SIZES[family] === 3 ? "presentLarge" : "presentMedium";
    await widget[size]();
  }
  Script.complete();
}

await main();
