import { realpathSync, statSync } from "node:fs";

export function inputs(args, usage) {
  const refuse = (why) => { console.error(`refused: ${why}\n${usage}`); process.exit(2); };
  return args.map((arg) => {
    if (!arg || arg !== arg.trim()) refuse(`"${arg}" is empty, or begins or ends with a space`);
    let real;
    try { real = realpathSync.native(arg); } catch (e) { refuse(`${arg}: ${e.code ?? e.message}`); }
    if (real !== real.trim()) refuse(`${arg} leads to a name that ends with a space`);
    if (!statSync(real).isFile()) refuse(`${arg} is no file`);
    return real;
  });
}
