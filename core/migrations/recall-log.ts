import { rmSync } from "node:fs";
import { join } from "node:path";

export const dropRecallLog = (dir: string): void => rmSync(join(dir, "recall.jsonl"), { force: true });
