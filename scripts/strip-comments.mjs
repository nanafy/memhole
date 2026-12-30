import ts from "typescript6";

const KEEP = /^\/\/\/\s*<reference|@ts-(?:ignore|expect-error|nocheck|check)\b|[@#]__(?:PURE|NO_SIDE_EFFECTS)__|@vite-ignore|webpackIgnore/;
const TYPE_TAG = /@(?:param|returns?|type|typedef|template|callback|property|prop|satisfies|import|overload|enum|this|extends|augments|implements)\b/;

export function kindOf(path) {
  const ext = path.slice(path.lastIndexOf(".")).toLowerCase();
  return { ".ts": ts.ScriptKind.TS, ".mts": ts.ScriptKind.TS, ".cts": ts.ScriptKind.TS, ".tsx": ts.ScriptKind.TSX,
    ".js": ts.ScriptKind.JS, ".mjs": ts.ScriptKind.JS, ".cjs": ts.ScriptKind.JS, ".jsx": ts.ScriptKind.JSX }[ext] ?? null;
}

function typeTagsOnly(comment) {
  const body = comment.slice(3, -2).replace(/\n\s*\*/g, "\n");
  const tags = [];
  for (const m of body.matchAll(/(?:^|\s)(@\w+)/g)) {
    if (!TYPE_TAG.test(m[1])) continue;
    let i = m.index + m[0].length, type = "";
    while (/\s/.test(body[i] ?? "")) i++;
    if (body[i] === "{") {
      let depth = 0, j = i;
      for (; j < body.length; j++) { if (body[j] === "{") depth++; else if (body[j] === "}" && --depth === 0) break; }
      type = body.slice(i, j + 1).replace(/\s+/g, " ");
      i = j + 1;
    }
    const wantsName = /^@(?:param|property|prop|typedef|template|callback)$/.test(m[1]);
    const name = wantsName ? body.slice(i).match(/^\s*(\[[^\]]*\]|[\w$.]+)/)?.[1] : undefined;
    tags.push([m[1], type, name].filter(Boolean).join(" "));
  }
  if (!tags.length) return null;
  return tags.length === 1 ? `/** ${tags[0]} */` : `/**\n${tags.map((t) => ` * ${t}`).join("\n")}\n */`;
}

const printer = ts.createPrinter({ removeComments: true });
const program = (text, kind) => printer.printFile(ts.createSourceFile("x", text, ts.ScriptTarget.Latest, false, kind));

export const sameProgram = (a, b, kind) => program(a, kind) === program(b, kind);

function commentRanges(text, kind) {
  const file = ts.createSourceFile("x", text, ts.ScriptTarget.Latest, true, kind);
  const seen = new Map();
  const add = (list) => { for (const r of list ?? []) if (!seen.has(r.pos)) seen.set(r.pos, r); };
  const visit = (node) => {
    add(ts.getTrailingCommentRanges(text, node.pos));
    add(ts.getLeadingCommentRanges(text, node.pos));
    for (const child of node.getChildren(file)) visit(child);
  };
  visit(file);
  add(ts.getTrailingCommentRanges(text, file.endOfFileToken.pos));
  add(ts.getLeadingCommentRanges(text, file.endOfFileToken.pos));
  return [...seen.values()].sort((a, b) => a.pos - b.pos);
}

export function stripComments(text, kind) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const src = text.replace(/\r\n/g, "\n");
  let out = "", at = 0;
  for (const { pos, end } of commentRanges(src, kind)) {
    if (pos < at) continue;
    const body = src.slice(pos, end);
    if (KEEP.test(body)) continue;
    const jsdoc = kind !== ts.ScriptKind.TS && kind !== ts.ScriptKind.TSX && body.startsWith("/**") ? typeTagsOnly(body) : null;
    const lineStart = src.lastIndexOf("\n", pos - 1) + 1;
    const nl = src.indexOf("\n", end);
    const lineEnd = nl === -1 ? src.length : nl;
    const before = src.slice(lineStart, pos), after = src.slice(end, lineEnd);
    if (jsdoc) { out += src.slice(at, pos) + jsdoc; at = end; continue; }
    if (/^\s*$/.test(before) && /^\s*$/.test(after) && lineStart >= at) {
      out += src.slice(at, lineStart);
      at = nl === -1 ? src.length : nl + 1;
      if ((out === "" || out.endsWith("\n\n")) && src[at] === "\n") at++;
    } else if (/^\s*$/.test(after)) {
      out += src.slice(at, pos).replace(/[ \t]+$/, "");
      at = end;
    } else {
      out += src.slice(at, pos);
      const tail = out.slice(-1), head = after[0] ?? "";
      const word = (c) => /[\w$]/.test(c), op = (c) => /[-+*/%<>=!&|^~?.]/.test(c);
      if ((word(tail) && word(head)) || (op(tail) && op(head))) out += " ";
      at = end;
    }
  }
  out += src.slice(at);
  return eol === "\n" ? out : out.replace(/\n/g, eol);
}
