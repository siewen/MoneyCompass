// MC-RELEASE-01 (FR-07): writes Excel (.xlsx) and Word (.docx) files in the browser, without any library and without a network.
// MoneyCompass only WRITES tables, headings, text and pictures, so the small part of the Office Open XML format (ECMA-376) needed for that is written here
// directly. Nothing is read or executed; no third-party code is part of the app. Text is always stored as text (never as a formula).

const enc = new TextEncoder();
// Characters that XML 1.0 does not allow (control characters, lone surrogates) are left out
const clean = v => String(v ?? "").toWellFormed?.().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "") ?? String(v ?? "").replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
export const xml = v => clean(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

// ---------- ZIP (the container of both formats) ----------
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
export function crc32(bytes) { let c = 0xFFFFFFFF; for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
/** Compressed with the browser's own DEFLATE; null when it has none (then the file is stored uncompressed, which is just as valid). */
async function deflate(bytes) {
  if (typeof CompressionStream !== "function") return null;
  try { return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer()); } catch { return null; }
}
/** files: [name, text or Uint8Array][] → the bytes of a ZIP file. */
export async function zip(files, when = new Date()) {
  const time = (when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1), date = ((Math.max(1980, when.getFullYear()) - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate();
  const parts = [], central = []; let at = 0;
  for (const [name, content] of files) {
    const raw = typeof content === "string" ? enc.encode(content) : content, path = enc.encode(name), packed = await deflate(raw), smaller = !!packed && packed.length < raw.length, data = smaller ? packed : raw;
    const head = new DataView(new ArrayBuffer(26));                           // the fields both headers have in common
    head.setUint16(0, 20, true); head.setUint16(2, 0x0800, true); head.setUint16(4, smaller ? 8 : 0, true); head.setUint16(6, time, true); head.setUint16(8, date, true);
    head.setUint32(10, crc32(raw), true); head.setUint32(14, data.length, true); head.setUint32(18, raw.length, true); head.setUint16(22, path.length, true); head.setUint16(24, 0, true);
    const common = new Uint8Array(head.buffer), tail = new DataView(new ArrayBuffer(14)); tail.setUint32(10, at, true);
    parts.push(new Uint8Array([0x50, 0x4B, 3, 4]), common, path, data);
    central.push(new Uint8Array([0x50, 0x4B, 1, 2, 20, 0]), common, new Uint8Array(tail.buffer), path);
    at += 30 + path.length + data.length;
  }
  const size = central.reduce((s, x) => s + x.length, 0), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054B50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, size, true); end.setUint32(16, at, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)], out = new Uint8Array(all.reduce((s, x) => s + x.length, 0)); let p = 0;
  for (const x of all) { out.set(x, p); p += x.length; }
  return out;
}
const rels = list => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type}" Target="${target}"/>`).join("")}</Relationships>`;
const R = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main", W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const core = (title, when) => `${HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xml(title)}</dc:title><dc:creator>MoneyCompass</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${when.toISOString().slice(0, 19)}Z</dcterms:created></cp:coreProperties>`;
const CORE = ["docProps/core.xml", "application/vnd.openxmlformats-package.core-properties+xml"], CORE_REL = "http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties";
const types = (defaults, overrides) => `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaults}${overrides.map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`).join("")}</Types>`;

// ---------- Excel ----------
export const colName = i => { let s = ""; for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + (n - 1) % 26) + s; return s; };
/** Names Excel accepts: at most 31 characters, none of []:*?/\, no apostrophe at the ends, each one once (upper and lower case are the same). */
export function sheetNames(titles) {
  const used = new Set();
  return titles.map((t, i) => {
    const base = clean(t).replace(/[\\/?*[\]:]/g, " ").replace(/\s+/g, " ").replace(/^['\s]+|['\s]+$/g, "") || "Sheet" + (i + 1); let name = [...base].slice(0, 31).join("").slice(0, 31).trim();
    for (let n = 2; used.has(name.toLowerCase()); n++) name = base.slice(0, 31 - String(n).length - 1).trim() + " " + n;
    used.add(name.toLowerCase()); return name;
  });
}
/** sheets: [{ name, rows }] – the first row is the heading. Finite numbers are stored as numbers, everything else as text. */
export async function xlsx(sheets, { title = "MoneyCompass", when = new Date() } = {}) {
  const names = sheetNames(sheets.map(s => s.name));
  const cell = (v, r, c) => {
    const ref = colName(c) + (r + 1), style = r === 0 ? ' s="1"' : "";
    if (typeof v === "number" && Number.isFinite(v)) return `<c r="${ref}"${style || (Number.isInteger(v) ? "" : ' s="2"')}><v>${v}</v></c>`;
    if (v === null || v === undefined || v === "") return style ? `<c r="${ref}"${style}/>` : "";
    return `<c r="${ref}"${style || ' s="3"'} t="inlineStr"><is><t xml:space="preserve">${xml(clean(v).slice(0, 32767))}</t></is></c>`;
  };
  const sheet = rows => {
    const cols = rows.reduce((n, r) => Math.max(n, r.length), 1), width = c => Math.min(60, Math.max(10, ...rows.slice(0, 400).map(r => String(r[c] ?? "").length + 2)));
    return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>` +
      `<cols>${Array.from({ length: cols }, (_, c) => `<col min="${c + 1}" max="${c + 1}" width="${width(c)}" customWidth="1"/>`).join("")}</cols>` +
      `<sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r.map((v, c) => cell(v, i, c)).join("")}</row>`).join("")}</sheetData></worksheet>`;
  };
  const styles = `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font></fonts>` +
    `<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill></fills>` +
    `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
    `<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>` +
    `<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs>` +
    `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const S = "application/vnd.openxmlformats-officedocument.spreadsheetml.", path = i => `xl/worksheets/sheet${i + 1}.xml`;
  return zip([
    ["[Content_Types].xml", types("", [["xl/workbook.xml", S + "sheet.main+xml"], ["xl/styles.xml", S + "styles+xml"], ...names.map((_, i) => [path(i), S + "worksheet+xml"]), CORE])],
    ["_rels/.rels", rels([["rId1", R + "/officeDocument", "xl/workbook.xml"], ["rId2", CORE_REL, CORE[0]]])],
    ["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${R}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", rels([...names.map((_, i) => ["rId" + (i + 1), R + "/worksheet", `worksheets/sheet${i + 1}.xml`]), ["rId" + (names.length + 1), R + "/styles", "styles.xml"]])],
    ["xl/styles.xml", styles],
    ...sheets.map((s, i) => [path(i), sheet(s.rows.length ? s.rows : [[""]])]),
    [CORE[0], core(title, when)],
  ], when);
}

// ---------- Word ----------
const EMU = 9525;                                                              // one pixel (96 per inch) in the unit of Word drawings
/** blocks: { type: "title" | "h2" | "h3", text } · { type: "p", runs: [{ text, bold, color, size }] } · { type: "table", rows } · { type: "image", png: Uint8Array, width, height, alt } */
export async function docx(blocks, { title = "MoneyCompass", when = new Date(), lang = "en-GB" } = {}) {
  const media = [];
  const run = r => `<w:r><w:rPr>${r.bold ? "<w:b/>" : ""}${/^[0-9A-F]{6}$/i.test(r.color || "") ? `<w:color w:val="${r.color.toUpperCase()}"/>` : ""}${r.size ? `<w:sz w:val="${r.size * 2}"/>` : ""}</w:rPr><w:t xml:space="preserve">${xml(r.text)}</w:t></w:r>`;
  const para = (runs, style = "") => `<w:p>${style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : ""}${runs.map(run).join("")}</w:p>`;
  const table = rows => {
    const cols = Math.max(1, ...rows.map(r => r.length)), w = Math.floor(9638 / cols);                                   // the width between the margins of an A4 page, in twentieths of a point
    const tc = (v, head) => `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="0F766E"/>' : ""}</w:tcPr>${para([{ text: v, size: 9, ...(head ? { bold: true, color: "FFFFFF" } : {}) }])}</w:tc>`;
    return `<w:tbl><w:tblPr><w:tblW w:w="${w * cols}" w:type="dxa"/><w:tblBorders>${["top", "left", "bottom", "right", "insideH", "insideV"].map(b => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="BFC8C5"/>`).join("")}</w:tblBorders>` +
      `<w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${`<w:gridCol w:w="${w}"/>`.repeat(cols)}</w:tblGrid>` +
      rows.map((r, i) => `<w:tr><w:trPr><w:cantSplit/>${i === 0 ? "<w:tblHeader/>" : ""}</w:trPr>${Array.from({ length: cols }, (_, c) => tc(r[c] ?? "", i === 0)).join("")}</w:tr>`).join("") + "</w:tbl><w:p/>";
  };
  const image = b => {
    const n = media.push(b.png), cx = Math.round(b.width * EMU), cy = Math.round(b.height * EMU);
    return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Chart ${n}" descr="${xml(b.alt || "")}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">` +
      `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="chart${n}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rImg${n}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
      `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
  };
  const STYLE = { title: "Title", h2: "Heading2", h3: "Heading3" };
  const body = blocks.map(b => b.type === "table" ? table(b.rows) : b.type === "image" ? image(b) : STYLE[b.type] ? para([{ text: b.text }], STYLE[b.type]) : para(b.runs || [{ text: b.text }])).join("");
  const heading = (id, name, size, level) => `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="240" w:after="80"/>${level === null ? "" : `<w:outlineLvl w:val="${level}"/>`}</w:pPr><w:rPr><w:b/><w:color w:val="0F766E"/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  const styles = `${HEAD}<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI" w:eastAsia="Segoe UI"/><w:sz w:val="18"/><w:lang w:val="${xml(lang)}"/></w:rPr></w:rPrDefault><w:pPrDefault/></w:docDefaults>` +
    `<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${heading("Title", "Title", 40, null)}${heading("Heading2", "heading 2", 26, 1)}${heading("Heading3", "heading 3", 21, 2)}</w:styles>`;
  const D = "application/vnd.openxmlformats-officedocument.wordprocessingml.";
  return zip([
    ["[Content_Types].xml", types(media.length ? '<Default Extension="png" ContentType="image/png"/>' : "", [["word/document.xml", D + "document.main+xml"], ["word/styles.xml", D + "styles+xml"], CORE])],
    ["_rels/.rels", rels([["rId1", R + "/officeDocument", "word/document.xml"], ["rId2", CORE_REL, CORE[0]]])],
    ["word/document.xml", `${HEAD}<w:document xmlns:w="${W}" xmlns:r="${R}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/></w:sectPr></w:body></w:document>`],
    ["word/_rels/document.xml.rels", rels([["rId1", R + "/styles", "styles.xml"], ...media.map((_, i) => ["rImg" + (i + 1), R + "/image", `media/chart${i + 1}.png`])])],
    ["word/styles.xml", styles],
    ...media.map((png, i) => [`word/media/chart${i + 1}.png`, png]),
    [CORE[0], core(title, when)],
  ], when);
}
export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
