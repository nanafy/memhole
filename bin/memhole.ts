export {};

process.stdout.on("error", (e: NodeJS.ErrnoException) => { if (e.code === "EPIPE") process.exit(0); throw e; });

const { USAGE, VERSION, earlyCommand } = await import("../core/usage.ts");
const early = earlyCommand(process.argv.slice(2));
if (early) {
  process.stdout.write((early === "help" ? USAGE : VERSION) + "\n");
  process.exit(0);
}

try {
  const { main } = await import("../core/cli.ts");
  const code = await main({
    sync: async (cli) => cli.verb === "serve" || cli.verb === "add-user"
      ? (await import("../server/cli.ts")).runServerCommand(cli)
      : (await import("../integrations/sync/commands.ts")).runSyncCommand(cli),
    backup: async (cli) => (await import("../integrations/backup/commands.ts")).runBackupCommand(cli),
    restore: async (cli) => (await import("../integrations/backup/restore.ts")).runRestoreCommand(cli),
  });
  if (code !== null) process.exit(code);
} catch (e) {
  if (process.argv[2] === "config") {
    try {
      const { runConfig } = await import("../core/config-cmd.ts");
      const words = process.argv.slice(3).filter((a) => a !== "--json");
      process.stdout.write(runConfig(words, process.argv.includes("--json")) + "\n");
      process.exit(0);
    } catch (e2) {
      process.stderr.write(`memhole: ${(e2 as Error).message}\n`);
      process.exit(1);
    }
  }
  process.stderr.write(`memhole: ${(e as Error).message}\n`);
  process.exit(1);
}
