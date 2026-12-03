import { spawnSync } from "node:child_process";
import { readFileSync, rmSync, writeFileSync } from "node:fs";

export function stopEmbedServer(needle) {
  if (process.platform === "win32") {
    const list = spawnSync("tasklist", ["/FI", "IMAGENAME eq llama-server.exe", "/NH"], { encoding: "utf8", windowsHide: true });
    if (list.status === 0 && !/llama-server\.exe/i.test(list.stdout)) return;
    spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'llama-server.exe' -and $_.CommandLine -match '${needle}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
      ],
      { stdio: "ignore", windowsHide: true },
    );
  } else {
    spawnSync("pkill", ["-f", needle], { stdio: "ignore" });
  }
}

export const ownedServerFile = (dbPath) => dbPath + ".embed-server";

export function recordOwnedServer(dbPath, pid) {
  try { writeFileSync(ownedServerFile(dbPath), String(pid)); } catch {  }
}

export function stopOwnedServer(dbPath, needle) {
  const file = ownedServerFile(dbPath);
  let pid;
  try { pid = Number(readFileSync(file, "utf8").trim()); } catch { return; }
  rmSync(file, { force: true });
  if (!Number.isSafeInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Get-CimInstance Win32_Process -Filter 'ProcessId = ${pid}' | Where-Object { $_.Name -eq 'llama-server.exe' -and $_.CommandLine -match '${needle}' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
      ],
      { stdio: "ignore", windowsHide: true },
    );
  } else {
    const args = spawnSync("ps", ["-p", String(pid), "-o", "args="], { encoding: "utf8" });
    if (args.status === 0 && args.stdout.includes("llama-server") && args.stdout.includes(needle)) {
      try { process.kill(pid); } catch {  }
    }
  }
}
