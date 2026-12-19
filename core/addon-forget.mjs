export const FORGET_TOOL = "memhole_forget";
export const FORGET_DESCRIPTION = "Forget this chat or selected parts from memhole. For a topic, list matching indexed parts with about (words or phrases, [] for all) or minutes (recent parts). Pass the chosen ids in parts for both preview and confirmation. Without a selection the entire chat goes. Call it when the user asks to forget, " +
  "delete or not remember this chat. First call it with preview true: that changes nothing and says how much would go. " +
  "Tell the user that and that it cannot be undone, and call it again without preview only after they say yes. " +
  "Only a whole chat forget stops future indexing; the agent keeps its own copy.";
export const PREVIEW_DESCRIPTION = "True to only say what would be forgotten, changing nothing.";
export const SEALED = "This chat is forgotten and sealed. Start a new chat (/new) to keep working.";

export const forgotten = (text) => /^This chat is forgotten\./.test(text);

export function forgetChat(spawn, agent, chat, preview, signal, params) {
  return new Promise((resolve) => {
    if (typeof chat !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(chat)) return resolve(`Nothing was forgotten: ${agent} named no chat for this call.`);
    const { about, minutes, parts } = params ?? {};
    const selected = [about, minutes, parts].some((v) => v !== undefined);
    const args = ["forget", agent, chat, ...(selected ? ["--selection"] : []), ...(preview || (selected && !parts) ? [] : ["--yes"])];
    const opts = { stdio: [selected ? "pipe" : "ignore", "pipe", "pipe"], windowsHide: true, ...(signal ? { signal } : {}) };
    let child, out = "", err = "";
    try { child = process.platform === "win32" ? spawn("memhole " + args.join(" "), { ...opts, shell: true }) : spawn("memhole", args, opts); }
    catch (e) { return resolve(`Nothing was forgotten: memhole did not start (${e?.message ?? e}).`); }
    if (selected) {
      child.stdin.on("error", () => {});
      child.stdin.end(JSON.stringify({ about, minutes, parts }));
    }
    child.stdout.on("data", (d) => { out += d; });
    child.stderr.on("data", (d) => { err += d; });
    child.on("error", (e) => resolve(signal?.aborted ? "The call was stopped before memhole answered; call it with preview true to see what is left of this chat."
      : `Nothing was forgotten: memhole did not start (${e?.message ?? e}); it must be on the agent's PATH.`));
    child.on("close", (code) => resolve(out.trim() || err.trim() || `Nothing was forgotten: memhole stopped with code ${code}.`));
  });
}
