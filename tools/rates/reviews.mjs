// MC-RATES-02 Rev2 (§1): promotion conditions completed from the banks' OFFICIAL promotion rules (PDF documents), bound to the
// exact document that was reviewed.
//
// The product pages state the headline rate but leave material conditions open (who may join, new money, an account needed). The
// banks' promotion rules ("regulamin promocji") state them. They were read by a person on 2026-12-03 and transcribed below; the
// collector never parses a PDF and never infers a condition. In every run it downloads each document again and uses the reviewed
// facts ONLY when:
//   - the document is applicable today (from its effective date to the end of the promotion's joining period), and
//   - its SHA-256 is exactly the reviewed one (any change to the document means: needs a new review), and
//   - the values the product page states in this run are the ones the review was made for (`expect`), and
//   - no reviewed fact contradicts a value the page states (facts only fill what the page leaves open).
// Otherwise the record stays as the page alone supports it (partial, not comparable) and the run reports why.
// What a document does NOT settle stays null: e.g. the rate after the promotion when the rules only refer to a price list.
// Evidence (URLs, SHA-256, effective dates, the passages behind each fact): MC-RATES-02 Rev2 acceptance package.
import { createHash } from "node:crypto";
import { LIMITS } from "./fetch.mjs";

const doc = (title, url, sha256, effectiveFrom, appliesUntil) => ({ title, url, sha256, effectiveFrom, appliesUntil });

export const REVIEWS = {
  "vw-plus-konto": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin promocji Konto Promocyjne 4,5% bez limitu (Volkswagen Bank)", "https://www.vwfs.pl/content/dam/bluelabel/valid/www-vwfs-pl/docs/regulamin-konto-promocyjne-4-5-bez-limitu.pdf",
      "f9a249c31e4d1d3c3619b815248d0a0eb199771437ffc23bf34da8717852cbee", "2026-11-02", "2026-12-18")],
    records: [{
      product: "Plus Konto Oszczędnościowe",
      expect: { Rate: 4.5, RateKind: "promotional", PromoMonths: 3, ValidTo: "2026-12-18", MaxAmountUnlimited: true },
      facts: { NewCustomers: true, NewFunds: false, AccountRequired: false, ValidFrom: "2026-11-02" },
      conditions: [
        "Regulamin: promocja dla osób fizycznych, które na dzień 02.11.2026 nie posiadają w banku konta; Konto Promocyjne zakłada się przez Konto Online od 02.11.2026 do 18.12.2026, wyrażając dwie zgody marketingowe; jedno Konto Promocyjne na osobę.",
        "Regulamin: 4,5% obejmuje wszystkie środki na koncie, przez 3 miesiące kalendarzowe liczone od pierwszego dnia miesiąca po otwarciu (oraz od dnia otwarcia do końca tego miesiąca); po wycofaniu zgody marketingowej i po okresie promocyjnym oprocentowanie według Tabeli Oprocentowania banku.",
      ],
      notes: ["the promotion runs for 3 calendar months counted from the 1st of the month after opening, plus the rest of the opening month (the rules' example: opened 15.11.2026, promotional until 28.02.2027)",
        "the rate after the promotion: the rules refer to the bank's rate table, which does not name the promotional account; not filled in"],
    }],
  },
  "ing-oko-bonus": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin oferty Otwarte Konto Oszczędnościowe Bonus (ING Bank Śląski), obowiązuje od 13.11.2026", "https://www.ing.pl/_fileserver/item/1104887",
      "bf74364b80b14a09f3f746e4dd026c36a81a9ebdc12c5170940f120d24075d02", "2026-11-13", "2026-12-15")],
    records: [{
      product: "Otwarte Konto Oszczędnościowe Bonus",
      expect: { Rate: 4.5, RateKind: "conditional", StandardRate: 0.5, PromoMonths: 3, MaxAmount: 300000 },
      facts: { NewCustomers: false, NewFunds: true, AccountRequired: true, ValidFrom: "2026-11-13", ValidTo: "2026-12-15" },
      conditions: [
        "Regulamin: oferta dla posiadaczy Otwartego Konta Oszczędnościowego, OKO Direct, OKO Premium lub Dream Saver w PLN, z umową o Moje ING; OKO Bonus zakłada się w Moje ING od 13.11.2026 do 15.12.2026; umowa na 3 miesiące, po niej OKO Bonus jest automatycznie zamykane.",
        "Regulamin: nowe środki to nadwyżka łącznego salda produktów depozytowych w banku ponad saldo początkowe, do 300 000 zł; oprocentowanie bonusowe wymaga utrzymania OKO Bonus przez 3 miesiące i salda końcowego wyższego od początkowego.",
        "Regulamin: oprocentowanie premiowe dodatkowo wymaga konta osobistego, aplikacji Moje ING z co najmniej 3 logowaniami i co najmniej 15 transakcji bezgotówkowych kartą do konta osobistego lub BLIKIEM (osoby małoletnie są z tych warunków zwolnione).",
      ],
      notes: ["only for customers who already hold an ING savings account (Otwarte Konto Oszczędnościowe or Dream Saver)"],
    }],
  },
  "alior-konto-max": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin promocji Konto Max Oszczędnościowe, 7. edycja (Alior Bank), obowiązuje od 25.11.2026", "https://www.aliorbank.pl/dam/jcr:d5acadcb-5c7f-4aae-9491-9e1fa135f2b3/regulamin-promocji-konto-max-oszczednosciowe-7-edycja.pdf",
      "c4b0c3197bf54fa0ad3ab84c40d39913b841be4f71d3b2ec118054b2bd49fb1d", "2026-11-25", "2027-01-11")],
    records: [{
      product: "Konto Max Oszczędnościowe",
      expect: { Rate: 4.8, RateKind: "conditional", StandardRate: 0.38, PromoMonths: 3, MaxAmount: 300000, ValidTo: "2027-01-11" },
      facts: { NewCustomers: false, NewFunds: true, AccountRequired: true },
      conditions: [
        "Regulamin: promocja dla konsumentów od 18 lat, posiadaczy Konta Max Oszczędnościowego, którzy od 25.11.2026 do 11.01.2027 wpłacą nowe środki i nie brali udziału w poprzednich edycjach promocji.",
        "Regulamin: 2% dla nowych środków; 4,8% (premiowe), gdy w każdym miesiącu wykonasz transakcje kartą lub BLIKIEM na co najmniej 500 zł z jednego konta osobistego; przez 3 miesiące od zaksięgowania pierwszych nowych środków; nowe środki to nadwyżka ponad łączne saldo z 20.11.2026, maksymalnie 300 000 zł.",
      ],
      notes: [],
    }],
  },
  "pekao-konto-oszczednosciowe": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin promocji Nowe środki na koncie oszczędnościowym – edycja 8 (Bank Pekao)", "https://www.pekao.com.pl/dam/jcr:91b22238-b68f-46ae-82fd-2b335dda3f1d/Regulamin_promocji_nowe_srodki_na_koncie_oszczednosciowym_8.d51e51f6744b0fbc61463048c0d20d94.pdf",
      "e3a0a0e7c0cb8c703d34e375d0f2d7ff309a33980ffa1ffc66f42d0d2aa9ea2b", "2026-11-24", "2026-12-17")],
    records: [{
      product: "Konto Oszczędnościowe",
      expect: { Rate: 6, RateKind: "conditional", StandardRate: 0.5, PromoMonths: 3, MaxAmount: 200000, ValidTo: "2026-12-17" },
      facts: { NewCustomers: true, NewFunds: true, AccountRequired: true, ValidFrom: "2026-11-24" },
      conditions: [
        "Regulamin: promocja dla konsumentów od 18 lat, którzy mają lub otworzą konto osobiste i konto oszczędnościowe (jako jedyny posiadacz) i przystąpią od 24.11.2026 do 17.12.2026; od 01.01.2025 do 23.11.2026 nie mieli w banku rachunku albo suma średnich miesięcznych sald wynosiła od 0 do 200 zł, i nie mieli jednostek Pekao TFI; nie dla Bankowości Prywatnej ani uczestników edycji 5–7.",
        "Regulamin: 6% (bonusowe plus) wymaga co najmniej 5 transakcji kartą debetową lub BLIKIEM w każdym cyklu rozliczeniowym, bez nich 3% (bonusowe); dla nowych środków do 200 000 zł (Konto Oszczędnościowe), maksymalnie przez 92 dni od przystąpienia; nowe środki to niższa z nadwyżek ponad salda z 17.11.2026 na koncie oszczędnościowym i na wszystkich rachunkach.",
      ],
      notes: ["only for new customers or customers without a material balance at the bank since 01.01.2025 (the rules' exact test is in the conditions)",
        "promotional interest for at most 92 days from joining"],
    }],
  },
  "pko-konto-oszczednosciowe-plus": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin promocji Konto na 4% (PKO Bank Polski)", "https://www.pkobp.pl/api/public/d3f22fe1-a59e-497c-ab43-b524d05988c5.pdf",
      "179daa60a384e8a4d5fc36409e3f484174b731137b7aa2eef4cb6d7a9555e4cd", "2026-09-25", "2027-01-07")],
    records: [{
      product: "Konto Oszczędnościowe Plus",
      expect: { Rate: 4, RateKind: "promotional", StandardRate: 0.1, PromoDays: 90, MaxAmount: 250000, ValidTo: "2027-01-07" },
      facts: { NewCustomers: false, NewFunds: true },
      conditions: [
        "Regulamin: promocja dla osób fizycznych, pełnoletnich konsumentów, posiadających Rachunek Oszczędnościowy Plus otwarty od 27.06.2025; przystąpienie przez pierwszą wpłatę nowych środków od 25.09.2026 do 07.01.2027; nie dla konta w trakcie wcześniejszej promocji ani po zmianie relacji właścicielskiej.",
        "Regulamin: 4,00% dla nowych środków do 250 000 zł przez 90 dni od przystąpienia; nowe środki to niższy z przyrostów salda konta oszczędnościowego i sumy sald depozytowych względem 24.09.2026; nadwyżka ponad 250 000 zł i środki po okresie promocyjnym: oprocentowanie standardowe (Tabela nr 1).",
      ],
      notes: ["the promotion rules require only the savings account; whether opening it needs another account at the bank is not stated in the rules (account requirement left open)"],
    }],
  },
  "millennium-konto-profit": {
    reviewedAt: "2026-12-03",
    documents: [doc("Regulamin promocji Nowe środki na Koncie Oszczędnościowym Profit, edycja 79 (Bank Millennium), obowiązuje od 25.11.2026", "https://www.bankmillennium.pl/delegate/managedfiles/591/latest",
      "056c0e316d8f260adb38409d72511cf8ff4d9664482fedd70b44c5286057a8f5", "2026-11-25", "2026-12-17")],
    records: [{
      product: "Konto Oszczędnościowe Profit",
      expect: { Rate: 6, RateKind: "conditional", PromoDays: 90, MaxAmount: 200000, ValidTo: "2026-12-17" },
      facts: { NewCustomers: false, NewFunds: true, AccountRequired: true },
      conditions: [
        "Regulamin: promocja dla posiadaczy rachunku osobistego i Konta Oszczędnościowego Profit w Banku Millennium; przystąpienie przez wpłatę nowych środków od 25.11.2026 do 17.12.2026; nie dla konta w trakcie innej edycji tej promocji.",
        "Regulamin: 6,0% (1,5% promocyjne + 4,5% premiowe) dla kont otwartych od 21.11.2026, 4,5% dla kont otwartych do 20.11.2026; premiowe wymaga co najmniej 5 płatności kartą debetową lub BLIKIEM w każdym miesiącu z rachunku osobistego tych samych właścicieli, bez nich 1,5%; okres promocyjny 90 dni od pierwszej wpłaty nowych środków.",
        "Regulamin: nowe środki do 200 000 zł (do 500 000 zł przy rachunku Millennium 360° Prestige i Bankowości Prywatnej) ponad salda z 20.11.2026 na koncie i łącznie w banku; powyżej limitu i po okresie promocyjnym oprocentowanie standardowe według Cennika Usług.",
      ],
      notes: ["the standard rate is set in the bank's price list (Cennik Usług), not in the rules; not filled in"],
    }],
  },
};

const sha256 = b => createHash("sha256").update(b).digest("hex");
const wait = ms => new Promise(r => setTimeout(r, ms));

/** Downloads every document of a review (as bytes, one request each, with the per-host pause) and checks applicability and the
 *  SHA-256. Never throws. @returns {Promise<{ok:boolean, problem:string|null}>} */
export async function checkDocuments(review, retrieve, today) {
  for (const d of review.documents) {
    if (today < d.effectiveFrom || today > d.appliesUntil) return { ok: false, problem: `${d.title}: not applicable on ${today} (${d.effectiveFrom} – ${d.appliesUntil})` };
    await wait(LIMITS.hostGapMs);
    let r;
    try { r = await retrieve(d.url, { expect: "pdf", minBytes: 1000 }); } catch (e) { return { ok: false, problem: `${d.title}: ${e?.message || e}` }; }
    if (!r.ok) return { ok: false, problem: `${d.title}: ${r.kind}: ${r.error}` };
    const h = sha256(r.bytes);
    if (h !== d.sha256) return { ok: false, problem: `${d.title}: document changed since the review of ${review.reviewedAt} (SHA-256 ${h.slice(0, 16)}…); needs a new review` };
  }
  return { ok: true, problem: null };
}

const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Applies a checked review to one source's parsed records. Pure. @returns {{offers: object[], problems: string[]}} */
export function applyReview(offers, review, check) {
  const problems = [], titles = review.documents.map(d => d.title).join("; ");
  const out = offers.map(o => {
    const entry = review.records.find(r => r.product === o.Product);
    if (!entry) return o;
    const keep = why => { problems.push(o.Product + ": " + why); return { ...o, Notes: [...o.Notes, "the official promotion rules were not applied in this run (" + why + "); the record shows only what the product page states"] }; };
    if (!check.ok) return keep(check.problem);
    const differ = Object.keys(entry.expect).filter(k => !same(o[k], entry.expect[k]));
    if (differ.length) return keep("the product page now differs from the reviewed rules on: " + differ.join(", ") + "; needs a new review");
    const clash = Object.keys(entry.facts).filter(k => o[k] != null && !same(o[k], entry.facts[k]));
    if (clash.length) return keep("the product page contradicts the reviewed rules on: " + clash.join(", ") + "; needs a new review");
    const filled = Object.fromEntries(Object.entries(entry.facts).filter(([k]) => o[k] == null));
    return { ...o, ...filled, Conditions: [...new Set([...o.Conditions, ...entry.conditions])], ConditionsStatus: "verified",
      Notes: [...o.Notes, ...entry.notes, `conditions completed from the official promotion rules (${titles}), reviewed ${review.reviewedAt}; document SHA-256 confirmed in this run`] };
  });
  return { offers: out, problems };
}
