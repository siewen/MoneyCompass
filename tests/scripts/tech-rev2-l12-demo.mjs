// MC-TECH-01 Rev2 (R01) demonstration, runnable unchanged against the reviewed baseline (91e4b5a) and the Rev2 code: it uses only functions both have.
// Usage (from a checkout root): node tests/scripts/tech-rev2-l12-demo.mjs  → prints JSON; exit 0. Synthetic data, IndexedDB test double.
import "../helpers/node-env.mjs";
import { setStored, stored } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";
const { Calc, today, addMonths, monthStart, isoDate } = core;
const day = (k, d) => isoDate(new Date(addMonths(monthStart(today()), -k).getFullYear(), addMonths(monthStart(today()), -k).getMonth(), d));
const exp = (id, a, d = 2) => ({ Id: id, Date: day(1, d), Amount: a, Category: "Food", Description: "SYNTH " + id, Essential: true });
const p = { Incomes: [], Expenses: [exp("a", 600), exp("b", 400, 28), exp("x", "12,5x", 20)], Holdings: [], Received: [{ Id: "s", Date: day(1, 1), Amount: 5000, Kind: "salary" }], Settings: { ProfileName: "SYNTH", Language: "en" } };
const out = {};
const d = core.normalise(JSON.parse(JSON.stringify(p)));
const inc = Calc.totalIncome(d), sp = Calc.spending(d), left = inc - sp.essential - sp.nonEssential;
out.leftOverShown = core.pln(left); out.savingsRateShown = core.savingsRateText(left, inc);
out.leftOverWithoutTheUnreadableExpense = 4000;
out.unreadableExpenseInMemory = String(d.Expenses[2].Amount);
await core.startStorage(); const id = core.State.id; setStored(id, JSON.stringify(p)); closeDb(); await core.startStorage();
core.State.data.Expenses.push(exp("n", 1)); await core.save();
const s1 = JSON.parse(stored(id)).Expenses.find(e => e.Id === "x"); out.storedAfterUnrelatedSave = { Amount: s1.Amount, Unreadable: s1.Unreadable };
core.State.data.Expenses.find(e => e.Id === "x").Amount = 0; await core.save();      // the user enters 0 in the form (what a form save does)
closeDb(); await core.startStorage();
const e = core.State.data.Expenses.find(x => x.Id === "x");
out.afterUserEnteredZeroAndReload = { Amount: String(e.Amount), Unreadable: e.Unreadable, stillReported: core.unreadableFields(core.State.data).length > 0 };
out.formShows = core.plain(core.State.data.Expenses.find(x => x.Id === "x").Amount);
console.log(JSON.stringify(out, null, 1));
