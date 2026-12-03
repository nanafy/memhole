import { readFileSync } from "node:fs";
import { codeSummary } from "./chunk-code.mts";
console.log(codeSummary(process.argv[2], readFileSync(process.argv[3], "utf8")));
