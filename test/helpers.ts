import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Point the store at a fresh temp dir for each test file. */
export function freshHome(): string {
  const dir = mkdtempSync(join(tmpdir(), "aw-test-"));
  process.env.AGENT_WIDGETS_HOME = dir;
  return dir;
}
