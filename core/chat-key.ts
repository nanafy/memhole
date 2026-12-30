const HELPER_FILE = /\/subagents\/(?:.*\/)?agent-[^/]*\.jsonl$/;
export const isHelperFile = (path: string) => HELPER_FILE.test(path);
export const mainFile = (path: string) => path.replace(HELPER_FILE, ".jsonl");
export const chatKey = (path: string, session: string | null | undefined): string =>
  JSON.stringify([session ? path.slice(path.lastIndexOf("/") + 1).replace(/\.zst$/, "") : path, session]);
