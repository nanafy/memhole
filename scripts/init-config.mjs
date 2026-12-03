import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { configHome, configPath } from "../core/user-config.mjs";

const repoRoots = {
  "Example--my-app": "/path/to/my-app",
  "Example--my-lib": "/path/to/my-lib",
};

const aliasPairs = [
];

const llamaServerBin = process.env.LLAMA_SERVER_BIN || "";

const ticketPrefixes = [];

const home = configHome();
const dest = configPath(home);

if (existsSync(dest) && !process.argv.includes("--force")) {
  console.error(`${dest} exists; --force sets its repoRoots, aliasPairs, llamaServerBin and ticketPrefixes and keeps the rest`);
  process.exit(1);
}
mkdirSync(home, { recursive: true });
const kept = existsSync(dest) ? JSON.parse(readFileSync(dest, "utf8")) : {};
writeFileSync(dest, JSON.stringify({ ...kept, repoRoots, aliasPairs, llamaServerBin, ticketPrefixes }, null, 2) + "\n");
console.log(
  `wrote ${dest} (${Object.keys(repoRoots).length} repo roots, ${aliasPairs.length} alias pairs, ${ticketPrefixes.length} ticket prefixes, llamaServerBin=${llamaServerBin || "(PATH)"})`,
);
