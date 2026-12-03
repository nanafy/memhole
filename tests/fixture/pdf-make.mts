import { deflateSync } from "node:zlib";

function build(objs: (string | Buffer)[], trailerExtra = ""): Buffer {
  const parts: Buffer[] = [Buffer.from("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n", "latin1")];
  let at = parts[0].length;
  const offs: number[] = [];
  objs.forEach((body, i) => {
    offs.push(at);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(body) ? body : Buffer.from(body, "latin1"), Buffer.from("\nendobj\n")]);
    parts.push(b);
    at += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}`;
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R ${trailerExtra}>>\nstartxref\n${at}\n%%EOF\n`, "latin1"));
  return Buffer.concat(parts);
}

const stream = (content: Buffer, compress = false) => {
  const data = compress ? deflateSync(content) : content;
  return Buffer.concat([Buffer.from(`<< /Length ${data.length}${compress ? " /Filter /FlateDecode" : ""} >>\nstream\n`), data, Buffer.from("\nendstream")]);
};
const esc = (s: string) => s.replace(/[\\()]/g, (c) => "\\" + c);

export function textPdf(pages: string[][], opts: { title?: string; annots?: string[]; trailer?: string } = {}): Buffer {
  const n = pages.length;
  const pageIds = pages.map((_, i) => 4 + i * 2);
  const annotBase = 4 + n * 2;
  const annots = opts.annots ?? [];
  const objs: (string | Buffer)[] = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Kids [${pageIds.map((p) => `${p} 0 R`).join(" ")}] /Count ${n} >>`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  pages.forEach((lines, i) => {
    const a = i === 0 && annots.length ? ` /Annots [${annots.map((_, k) => `${annotBase + k} 0 R`).join(" ")}]` : "";
    objs.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${pageIds[i] + 1} 0 R /Resources << /Font << /F1 3 0 R >> >>${a} >>`);
    const ops = lines.map((l, k) => `BT /F1 11 Tf 72 ${740 - k * 14} Td (${esc(l)}) Tj ET`).join("\n");
    objs.push(stream(Buffer.from(ops, "latin1")));
  });
  objs.push(...annots);
  let trailer = opts.trailer ?? "";
  if (opts.title !== undefined) { objs.push(`<< /Title (${esc(opts.title)}) >>`); trailer += ` /Info ${objs.length} 0 R`; }
  return build(objs, trailer);
}

export function japanesePdf(text: string): Buffer {
  const hex = [...text].map((c) => c.codePointAt(0)!.toString(16).padStart(4, "0")).join("");
  return build([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    stream(Buffer.from(`BT /F1 20 Tf 72 700 Td <${hex}> Tj ET`)),
    "<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [6 0 R] >>",
    "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> >>",
  ]);
}

export function passwordPdf(): Buffer {
  const hex32 = (c: string) => `<${c.repeat(64)}>`;
  return textPdf([["locked words"]], { trailer: `/Encrypt << /Filter /Standard /V 1 /R 2 /O ${hex32("a")} /U ${hex32("b")} /P -4 >> /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]` });
}

export function bombPdf(mb: number): Buffer {
  const content = Buffer.concat([Buffer.alloc(mb * 1048576, 0x20), Buffer.from("BT /F1 12 Tf 72 700 Td (bomb page words) Tj ET")]);
  return build([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    stream(content, true),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
}

export function manyPiecesPdf(n: number): Buffer {
  const ops = ["BT /F1 4 Tf"];
  for (let i = 0; i < n; i++) ops.push(`1 0 0 1 ${10 + (i % 200) * 2.8} ${780 - (Math.floor(i / 200) % 190) * 4} Tm (w) Tj`);
  ops.push("ET");
  return build([
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    stream(Buffer.from(ops.join("\n")), true),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ]);
}
