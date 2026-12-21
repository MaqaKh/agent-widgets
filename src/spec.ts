import { z } from "zod";

/** A value that is either literal or a "{{ binding }}" string resolved against fetched data. */
const Bindable = z.union([z.string(), z.number()]);

const HexColor = z
  .string()
  .regex(/^#[0-9a-fA-F]{6}$/, "use a 6-digit hex colour like #1f6feb");

export const TextBlock = z.object({
  type: z.literal("text"),
  text: z.string().max(500),
  style: z.enum(["title", "body", "caption"]).default("body"),
});

export const MetricBlock = z.object({
  type: z.literal("metric"),
  label: z.string().max(80),
  value: Bindable,
  delta: Bindable.optional(),
  /** Colour a falling number green instead of red (latency, errors, cost). */
  higherIsBetter: z.boolean().default(true),
});

export const ProgressBlock = z.object({
  type: z.literal("progress"),
  label: z.string().max(80).optional(),
  value: Bindable,
  max: Bindable.default(100),
});

export const ListBlock = z.object({
  type: z.literal("list"),
  /** An array, or a single binding that resolves to an array, e.g. "{{data.items}}". */
  items: z.union([z.string(), z.array(z.unknown())]),
  /** Template per item, e.g. "{{item.title}}". */
  itemText: z.string().max(200).default("{{item}}"),
  itemDetail: z.string().max(200).optional(),
  max: z.number().int().min(1).max(12).default(5),
});

export const SparklineBlock = z.object({
  type: z.literal("sparkline"),
  /** An array of numbers, or a binding that resolves to one. */
  values: z.union([z.string(), z.array(z.number())]),
});

export const Block = z.discriminatedUnion("type", [
  TextBlock,
  MetricBlock,
  ProgressBlock,
  ListBlock,
  SparklineBlock,
]);

export const Source = z.discriminatedUnion("type", [
  z.object({ type: z.literal("static"), data: z.unknown().default({}) }),
  z.object({
    type: z.literal("http"),
    url: z.string().url(),
    headers: z.record(z.string(), z.string()).optional(),
    /** Dot path inside the JSON response to use as data, e.g. "items". */
    pick: z.string().optional(),
  }),
  z.object({
    type: z.literal("command"),
    /** Shell command that prints JSON to stdout. Runs on the machine running `agent-widgets serve`. */
    run: z.string().min(1).max(2000),
    cwd: z.string().optional(),
  }),
]);

export const Theme = z.object({
  background: HexColor.default("#0d1117"),
  text: HexColor.default("#e6edf3"),
  accent: HexColor.default("#2f81f7"),
  muted: HexColor.default("#8b949e"),
});

export const WidgetSpec = z.object({
  id: z
    .string()
    .regex(/^[a-z0-9][a-z0-9-]{0,47}$/, "id: lowercase letters, digits and dashes, max 48 chars"),
  title: z.string().min(1).max(60),
  size: z.enum(["small", "medium", "large"]).default("medium"),
  theme: Theme.default(Theme.parse({})),
  source: Source.default({ type: "static", data: {} }),
  refreshMinutes: z.number().int().min(5).max(1440).default(30),
  /** Opened when the widget is tapped. */
  url: z.string().url().optional(),
  blocks: z.array(Block).min(1).max(12),
});

export type WidgetSpec = z.infer<typeof WidgetSpec>;
export type WidgetInput = z.input<typeof WidgetSpec>;
export type Block = z.infer<typeof Block>;
export type Source = z.infer<typeof Source>;

/** Runtime state kept next to each spec. */
export interface WidgetState {
  data: unknown;
  updatedAt: string | null;
  error: string | null;
  nextRefreshAt: string | null;
}

export interface StoredWidget {
  spec: WidgetSpec;
  state: WidgetState;
}

export function parseWidget(input: unknown): WidgetSpec {
  return WidgetSpec.parse(input);
}
