// CSV bank-statement parsing (csv.js). Component level: the browser import wizard is Pro-gated, and these tests do not circumvent the licence.
// Fixtures are synthetic statements (tests/fixtures/csv). Duplicate handling lives in the import UI (pages-pro.js) and is covered only where the
// licence allows (see tests/browser and tests/known-failures.json "blocked" entries).
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as Csv from "../../docs/app/js/csv.js";
const fx = n => readFile(new URL("../fixtures/csv/" + n, import.meta.url), "utf8");
const run = text => { const f = Csv.parse(text); return { file: f, tx: Csv.transactions(f, f.columns) }; };
const iso = d => core.isoDate(d).slice(0, 10);
beforeEach(async () => { resetStorage(); await core.startStorage(); });   // MC-DATA-01: start-up is asynchronous (was core.loadCurrent())

test("TC-CSV-001 a valid statement yields every transaction with exact dates and amounts", async () => {
  const { tx } = run(await fx("statement-normal.csv"));
  assert.deepEqual(tx.map(t => [iso(t.date), t.amount]), [["2026-11-02", -4.5], ["2026-11-02", -4.5], ["2026-11-03", 7800], ["2026-11-05", -123.45], ["2026-11-06", 1.2]]);
  assert.equal(Math.round(tx.reduce((s, t) => s + t.amount, 0) * 100) / 100, 7668.75);
});

test("TC-CSV-002 amount formats: decimal comma, dot, thousands separators, signs; invalid amounts are rejected", () => {
  const T = { "-4,50": -4.5, "1 234,56": 1234.56, "1.234,56": 1234.56, "1,234.56": 1234.56, "+5,00": 5, "0,00": 0, "12.5": 12.5, "-1,2,3": null, "1e999": null, "abc": null, "": null, "1.2.3": null };
  for (const [s, e] of Object.entries(T)) assert.equal(Csv.parseAmount(s), e, `parseAmount('${s}')`);
});

test("TC-CSV-003 date formats accepted and impossible dates rejected", () => {
  const T = { "2026-11-02": "2026-11-02", "02.11.2026": "2026-11-02", "2026-11-02 14:30:00": "2026-11-02", "29.02.2028": "2028-02-29", "2026-13-45": null, "31.02.2026": null, "29.02.2027": null, "not-a-date": null, "": null };
  for (const [s, e] of Object.entries(T)) { const d = Csv.parseDate(s); assert.equal(d ? iso(d) : null, e, `parseDate('${s}')`); }
});

test("TC-CSV-004 quoted fields keep embedded delimiters and doubled quotes", () => {
  const { tx } = run('Data;Opis;Kwota\n2026-11-02;"SYNTH; SHOP, ""BIG"" sale";-10,00\n2026-11-03;Plain;-1,00\n');
  assert.equal(tx.length, 2); assert.ok(tx[0].description.includes("SYNTH; SHOP"), tx[0].description); assert.ok(tx[0].description.includes('"BIG"'));
});

test("TC-CSV-005 CRLF, LF and CR line endings give identical results", async () => {
  const text = await fx("statement-normal.csv"), a = run(text.replace(/\r\n/g, "\n")).tx, b = run(text.replace(/\n/g, "\r\n")).tx, c = run(text.replace(/\n/g, "\r")).tx;
  const sig = l => JSON.stringify(l.map(t => [iso(t.date), t.amount, t.description]));
  assert.equal(sig(a), sig(b)); assert.equal(sig(a), sig(c)); assert.equal(a.length, 5);
});

test("TC-CSV-006 comma-delimited English export with dot decimals", () => {
  const { tx } = run("Date,Description,Amount\n2026-11-02,Coffee,-4.50\n2026-11-03,Salary,3000.00\n");
  assert.deepEqual(tx.map(t => t.amount), [-4.5, 3000]);
});

test("TC-CSV-007 character encoding: UTF-8 (with BOM) and Windows-1250 are both decoded to the same Polish text", () => {
  const utf8 = Buffer.concat([Buffer.from([0xEF, 0xBB, 0xBF]), Buffer.from("Płatność kartą", "utf8")]);
  assert.equal(Csv.decode(utf8), "Płatność kartą");
  const cp1250 = Buffer.from([0x50, 0xB3, 0x61, 0x74, 0x6E, 0x6F, 0x9C, 0xE6, 0x20, 0x6B, 0x61, 0x72, 0x74, 0xB9]);        // "Płatność kartą" in windows-1250
  assert.equal(Csv.decode(cp1250), "Płatność kartą");
});

test("TC-CSV-008 missing mandatory columns, empty and whitespace-only files produce no transactions and do not throw", () => {
  for (const text of ["", "\n\n", "   ", "just some words\nand more words\n", "Opis;Tytuł\nabc;def\n"]) assert.doesNotThrow(() => assert.equal(run(text).tx.length, 0), JSON.stringify(text));
});

test("TC-CSV-009 rows with invalid dates or amounts are skipped; the malformed fixture yields nothing", async () => {
  assert.equal(run(await fx("statement-malformed.csv")).tx.length, 0);
  const { tx } = run("Data;Kwota\n2026-11-02;-5,00\n2026-13-45;-6,00\n2026-11-04;abc\n31.02.2026;-7,00\n2026-11-05;-8,00\n");
  assert.deepEqual(tx.map(t => t.amount), [-5, -8]);
});

test("TC-CSV-010 unexpected extra and re-ordered columns are tolerated", () => {
  const { tx } = run("Foo;Kwota;Bar;Data operacji;Opis operacji\nx;-9,99;y;2026-11-02;SYNTH SHOP\n");
  assert.equal(tx.length, 1); assert.equal(tx[0].amount, -9.99); assert.equal(iso(tx[0].date), "2026-11-02");
});

test("TC-CSV-011 HTML-like text in a description is kept as inert text by the parser (escaping is verified in the browser tests)", () => {
  const { tx } = run('Data;Opis;Kwota\n2026-11-07;<img src=x onerror=window.__xss=1>SYNTH;-10,00\n');
  assert.equal(tx.length, 1); assert.ok(tx[0].description.includes("<img"), tx[0].description);
});

test("TC-CSV-012 DATA-017 a statement containing an unbalanced quote does not silently lose rows", async () => {
  const text = await fx("statement-xss.csv");                         // 3 data rows; row 2 has an unbalanced quote
  let n; try { n = run(text).tx.length; } catch { n = "rejected"; }
  assert.ok(n === 3 || n === "rejected", "DATA-017: " + n + " of 3 rows were imported without a warning");
});

test("TC-CSV-013 two identical rows in a file are both parsed (a repeated purchase is legitimate; duplicate handling is an import-UI decision)", async () => {
  const { tx } = run(await fx("statement-normal.csv"));
  assert.equal(tx.filter(t => t.amount === -4.5 && iso(t.date) === "2026-11-02").length, 2);
});

test("TC-CSV-014 categorisation of known merchants and the fallback category", () => {
  const cat = description => Csv.category({ bankCategory: "", description, allText: description });
  assert.equal(cat("BIEDRONKA SYNTH"), "Food & groceries"); assert.equal(cat("NETFLIX.COM"), "Subscriptions"); assert.equal(cat("Opłata za kartę"), "Bank fees");
  assert.equal(cat("CZYNSZ listopad"), "Housing / rent"); assert.equal(cat("XYZZY unknown shop"), "Other"); assert.equal(cat(""), "Other");
});

test("TC-CSV-015 a foreign-currency row is converted with the profile's rate and keeps its original amount", () => {
  core.State.data.Settings.EurToPln = 4.4;
  const { tx } = run("Data;Kwota;Waluta;Opis\n2026-11-02;-10,00;EUR;SYNTH ABROAD\n");
  assert.equal(tx.length, 1); assert.equal(tx[0].original, -10); assert.equal(tx[0].currency, "EUR"); assert.equal(tx[0].amount, -44);
});
