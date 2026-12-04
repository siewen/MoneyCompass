// MC-RELEASE-01 (FR-07): the Excel and Word files written by docs/app/js/office.js. They are read back here by a small reader of their own
// (ZIP directory, node:zlib, an XML check), never by the code that wrote them. The files are also opened in the real Excel and Word once per release
// (evidence/exports of MC-RELEASE-01).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { inflateRawSync, crc32 as zlibCrc } from "node:zlib";
import { xlsx, docx, zip, sheetNames, colName, crc32 } from "../../docs/app/js/office.js";

/** Independent ZIP reader: central directory first, then every local header; checks sizes and CRC. */
export function unzip(u8) {
  const b = Buffer.from(u8), end = b.lastIndexOf(Buffer.from([0x50, 0x4B, 5, 6])); assert.ok(end >= 0, "end of the central directory"); assert.equal(end + 22, b.length);
  const count = b.readUInt16LE(end + 10), files = {}; let p = b.readUInt32LE(end + 16); assert.equal(p + b.readUInt32LE(end + 12), end);
  for (let i = 0; i < count; i++) {
    assert.equal(b.readUInt32LE(p), 0x02014B50); const method = b.readUInt16LE(p + 10), crc = b.readUInt32LE(p + 16), packed = b.readUInt32LE(p + 20), size = b.readUInt32LE(p + 24), nl = b.readUInt16LE(p + 28), at = b.readUInt32LE(p + 42), name = b.toString("utf8", p + 46, p + 46 + nl);
    assert.equal(b.readUInt32LE(at), 0x04034B50); assert.equal(b.readUInt32LE(at + 14), crc); assert.equal(b.toString("utf8", at + 30, at + 30 + b.readUInt16LE(at + 26)), name);
    const from = at + 30 + b.readUInt16LE(at + 26) + b.readUInt16LE(at + 28), raw = b.subarray(from, from + packed), data = method === 8 ? inflateRawSync(raw) : raw;
    assert.equal(data.length, size, name); assert.equal(zlibCrc(data) >>> 0, crc, name + ": CRC"); assert.ok(!(name in files), "each name once"); files[name] = data; p += 46 + nl + b.readUInt16LE(p + 30) + b.readUInt16LE(p + 32);
  }
  return files;
}
/** Every element closed in the right order, attributes quoted and unique, no forbidden character, only known entities. */
export function wellFormed(s, name = "") {
  const stack = []; assert.ok(!/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s), name + ": forbidden character"); let last = 0;
  for (const m of s.matchAll(/<(\/?)([\w:.-]+|\?xml)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/|\?)?>/g)) {
    const between = s.slice(last, m.index); assert.ok(!/[<>]/.test(between), name + ": stray bracket near " + between.slice(0, 60)); last = m.index + m[0].length;
    const at = [...m[3].matchAll(/([\w:.-]+)=/g)].map(x => x[1]); assert.equal(new Set(at).size, at.length, name + ": attribute twice");
    if (m[2] === "?xml" || m[4] === "/") continue; if (!m[1]) stack.push(m[2]); else assert.equal(stack.pop(), m[2], name);
  }
  assert.deepEqual(stack, [], name); assert.ok(!/&(?!amp;|lt;|gt;|quot;)/.test(s), name + ": entity");
}
const un = s => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const cellsOf = s => Object.fromEntries([...s.matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>(.*?)<\/c>)/g)].map(m => [m[1], m[3] === undefined ? "" : /t="inlineStr"/.test(m[2]) ? un(m[3].replace(/<[^>]+>/g, "")) : Number(m[3].replace(/<[^>]+>/g, ""))]));
const checkParts = files => { for (const [n, d] of Object.entries(files)) if (/\.(xml|rels)$/.test(n)) wellFormed(d.toString("utf8"), n);
  const ct = files["[Content_Types].xml"].toString(); for (const m of ct.matchAll(/PartName="\/([^"]+)"/g)) assert.ok(m[1] in files, "content type for a missing part " + m[1]);
  for (const [n, d] of Object.entries(files)) if (n.endsWith(".rels")) for (const m of d.toString().matchAll(/Target="([^"]+)"/g)) { const base = n.replace(/_rels\/[^/]+$/, ""); assert.ok(base + m[1] in files, `${n} → ${m[1]}`); } };

test("TC-REL-040 FR-07 Excel: several sheets, numbers as numbers, text as text, Polish letters and emoji, values exactly as given", async () => {
  const rows = [["Pozycja", "Wartość"], ["Zażółć gęślą jaźń 🍞 <b>&\"'", 5056.33], ["Saldo", -0.1], ["zero", 0], ["leer", ""], ["nieznane", "unknown"], ["liczba", 1e21 / 1e15]];
  const files = unzip(await xlsx([{ name: "Podsumowanie", rows }, { name: "Miesiące", rows: [["A"], ["x"]] }], { when: new Date(2026, 11, 4, 12) })); checkParts(files);
  const c = cellsOf(files["xl/worksheets/sheet1.xml"].toString("utf8"));
  assert.equal(c.A1, "Pozycja"); assert.equal(c.A2, rows[1][0]); assert.equal(c.B2, 5056.33); assert.equal(c.B3, -0.1); assert.equal(c.B4, 0); assert.ok(!("B5" in c)); assert.equal(c.B6, "unknown"); assert.equal(c.B7, 1e6);
  assert.match(files["xl/workbook.xml"].toString("utf8"), /name="Podsumowanie" sheetId="1".*name="Miesiące" sheetId="2"/);
});

test("TC-REL-041 FR-07 Excel: text that looks like a formula stays text; unusable numbers and control characters never reach the file", async () => {
  const files = unzip(await xlsx([{ name: "x", rows: [["h"], ["=1+1"], ["+48 600"], ["@SUM(A1)"], [NaN], [Infinity], ["a\u0000b\u0007c\uD800d"], ["  spaces  "]] }])), s = files["xl/worksheets/sheet1.xml"].toString("utf8"), c = cellsOf(s);
  assert.ok(!/<f[ >]/.test(s), "no formula"); assert.equal(c.A2, "=1+1"); assert.equal(c.A4, "@SUM(A1)"); assert.equal(typeof c.A5, "string"); assert.equal(typeof c.A6, "string"); assert.match(c.A7, /^abc.?d$/); assert.equal(c.A8, "  spaces  "); checkParts(files);
});

test("TC-REL-042 FR-07 Excel sheet names: at most 31 characters, no forbidden ones, each one once; column letters", () => {
  const long = "Planned payments due in this period (no entry yet)", n = sheetNames([long, long, "a/b:c?[d]*\\", "'x'", "", "SUMMARY", "Summary"]);
  assert.ok(n.every(x => x.length >= 1 && x.length <= 31 && !/[\\/?*[\]:]/.test(x) && !/^'|'$/.test(x))); assert.equal(new Set(n.map(x => x.toLowerCase())).size, n.length);
  assert.deepEqual([0, 25, 26, 51, 52, 701, 702].map(colName), ["A", "Z", "AA", "AZ", "BA", "ZZ", "AAA"]);
});

test("TC-REL-043 FR-07 Word: headings, tables with a repeated head row, pictures with a description; every relation points to a part", async () => {
  const png = Uint8Array.from(atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=="), c => c.charCodeAt(0));
  const files = unzip(await docx([{ type: "title", text: "Raport" }, { type: "p", runs: [{ text: "A & B <x>", bold: true, color: "6B7280", size: 8 }] }, { type: "h2", text: "Suma" }, { type: "table", rows: [["Pozycja", "Kwota"], ["Żywność", "1 200,00 zł"], ["kurz"]] }, { type: "image", png, width: 560, height: 220, alt: "Wykres \"1\"" }]));
  checkParts(files); const s = files["word/document.xml"].toString("utf8"), text = [...s.matchAll(/<w:t [^>]*>(.*?)<\/w:t>/g)].map(m => un(m[1]));
  assert.deepEqual(text, ["Raport", "A & B <x>", "Suma", "Pozycja", "Kwota", "Żywność", "1 200,00 zł", "kurz", ""]); assert.equal(s.match(/<w:tblHeader\/>/g).length, 1); assert.equal(s.match(/<w:tr>/g).length, 3); assert.equal(s.match(/<w:tc>/g).length, 6, "rows are filled up");
  assert.deepEqual(new Uint8Array(files["word/media/chart1.png"]), png); assert.match(s, /descr="Wykres &quot;1&quot;"/); assert.match(s, /cx="5334000" cy="2095500"/);
});

test("TC-REL-044 FR-07 the ZIP container: CRC-32, also stored uncompressed when the browser cannot compress", async () => {
  assert.equal(crc32(new TextEncoder().encode("123456789")), 0xCBF43926, "the check value of the standard"); const CS = globalThis.CompressionStream;
  try { globalThis.CompressionStream = undefined; const f = unzip(await zip([["a/ż.txt", "x".repeat(5000)], ["b.bin", new Uint8Array([0, 255, 1])]])); assert.equal(f["a/ż.txt"].toString(), "x".repeat(5000)); assert.deepEqual([...f["b.bin"]], [0, 255, 1]); } finally { globalThis.CompressionStream = CS; }
});

test("TC-REL-045 FR-07 static: no code of the app is loaded from another site", () => {
  const root = new URL("../../docs/app/", import.meta.url), files = readdirSync(root, { recursive: true }).map(String).filter(f => /\.(js|html|css)$/.test(f)); assert.ok(files.length > 50);
  for (const f of files) { const s = readFileSync(new URL(f.replace(/\\/g, "/"), root), "utf8"); assert.ok(!/cdnjs|jsdelivr|unpkg|esm\.sh|skypack/i.test(s), f + ": CDN"); assert.ok(!/(?:\.src\s*=\s*|import\s*\(\s*|from\s+|<script[^>]+src=|importScripts\(\s*|url\(\s*)["'`]?https?:/i.test(s), f + ": code or resource from another site"); }
});
