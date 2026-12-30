/** @param {string} line */
export const wasLost = (line) => /[\u2028\u2029]/.test(line);

/** @param {AsyncIterable<Buffer>} stream */
export async function* linesOf(stream) {
  /** @type {Buffer[]} */
  let parts = [];
  for await (const chunk of stream) {
    let from = 0;
    for (let at = chunk.indexOf(10); at >= 0; at = chunk.indexOf(10, from)) {
      yield Buffer.concat([...parts, chunk.subarray(from, at)]).toString("utf8");
      parts = [];
      from = at + 1;
    }
    if (from < chunk.length) parts.push(chunk.subarray(from));
  }
  if (parts.length) yield Buffer.concat(parts).toString("utf8");
}

export function chatFolders() {
  /** @type {string[]} */
  let dirs = [];
  return (cwd) => {
    if (typeof cwd === "string" && cwd && cwd !== dirs.at(-1)) dirs = dirs.length && dirs[0] !== cwd ? [dirs[0], cwd] : [cwd];
    return dirs;
  };
}

/** @param {string[]} dirs */
export const recordedFolders = (dirs) => dirs.length ? dirs : undefined;
