// Polite, bounded retrieval for the rates collector (MC-RATES-01): one request per page per run, at most one retry after a
// network error, a timeout or a 5xx answer; never a retry after "access denied" or "too many requests". A 200 answer is not
// trusted blindly: an empty body, a block page or an error page is reported as a failure of that source.
export const LIMITS = {
  timeoutMs: +(process.env.MC_RATES_TIMEOUT_MS || 20000),
  attempts: 2,
  backoffMs: +(process.env.MC_RATES_BACKOFF_MS || 3000),
  // MC-RATES-02: bounded collection as the source list grows: at most `concurrency` sources at once, one request at a time per
  // host with a pause between them, and a deadline for the whole run after which no further source is started.
  concurrency: +(process.env.MC_RATES_CONCURRENCY || 4),
  hostGapMs: +(process.env.MC_RATES_HOST_GAP_MS || 1500),
  runDeadlineMs: +(process.env.MC_RATES_DEADLINE_MS || 8 * 60_000),
};

/** Runs `work(item)` for every item with bounded concurrency and per-host serialisation. An item whose turn comes after the
 *  run deadline is not started: `work` is not called and the result is `late(item)`. Results keep the order of `items`. */
export async function pool(items, hostOf, work, late, limits = LIMITS) {
  const start = Date.now(), results = new Array(items.length), hostBusy = new Map();
  let next = 0;
  const onHost = (host, fn) => {
    const prev = hostBusy.get(host) || Promise.resolve();
    const run = prev.then(fn);
    hostBusy.set(host, run.then(() => wait(limits.hostGapMs), () => wait(limits.hostGapMs)));
    return run;
  };
  const lane = async () => {
    while (next < items.length) {
      const i = next++, item = items[i];
      results[i] = await onHost(hostOf(item), async () => Date.now() - start > limits.runDeadlineMs ? late(item) : work(item));
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limits.concurrency, items.length)) }, lane));
  return results;
}
const UA = { "User-Agent": "MoneyCompass-rates/2.0 (+https://siewen.github.io/MoneyCompass/; one request per page per run)", "Accept": "text/html,application/json,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "pl,en;q=0.5" };
const BLOCKED = /captcha|cf-chl-|challenge-platform|Attention Required|Access denied|Odmowa dostępu|Request unsuccessful|are you a robot/i;
const ERROR_PAGE = /<title>[^<]{0,80}\b(404|500|502|503|Błąd|Error|Nie znaleziono|Page not found|Strona nie istnieje)\b/i;
const wait = ms => new Promise(r => setTimeout(r, ms));

/** @returns {Promise<{ok:boolean, kind:"ok"|"http"|"timeout"|"network"|"access-denied"|"error-page"|"empty", status:number|null, text:string, url:string, error:string|null, attempts:number}>} */
export async function retrieve(url, { expect = "html", minBytes = 200 } = {}) {
  let last = null;
  for (let a = 1; a <= LIMITS.attempts; a++) {
    let r;
    try {
      const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(LIMITS.timeoutMs), redirect: "follow" });
      // MC-RATES-02 Rev2: an official PDF (promotion rules) is read as bytes, so that its SHA-256 can be compared with the reviewed copy
      const bytes = expect === "pdf" ? Buffer.from(await res.arrayBuffer()) : null, text = bytes ? "" : await res.text();
      if (res.status === 401 || res.status === 403 || res.status === 429) r = { ok: false, kind: "access-denied", status: res.status, error: "HTTP " + res.status, retry: false };
      else if (res.status >= 500) r = { ok: false, kind: "http", status: res.status, error: "HTTP " + res.status, retry: true };
      else if (!res.ok) r = { ok: false, kind: "http", status: res.status, error: "HTTP " + res.status, retry: false };
      else if ((bytes ? bytes.length : text.trim().length) < minBytes) r = { ok: false, kind: "empty", status: res.status, error: "empty or truncated answer (" + (bytes ? bytes.length : text.length) + " bytes)", retry: true };
      else if (bytes && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") r = { ok: false, kind: "error-page", status: res.status, error: "the answer is not a PDF document", retry: false };
      else if (expect === "html" && BLOCKED.test(text.slice(0, 20000))) r = { ok: false, kind: "access-denied", status: res.status, error: "block or challenge page", retry: false };
      else if (expect === "html" && ERROR_PAGE.test(text.slice(0, 5000))) r = { ok: false, kind: "error-page", status: res.status, error: "error page returned with HTTP " + res.status, retry: false };
      else r = { ok: true, kind: "ok", status: res.status, text, ...(bytes ? { bytes } : {}), url: res.url || url, error: null, retry: false };
      if (!r.ok) r.text = "";
    } catch (e) {
      const timeout = e?.name === "TimeoutError" || e?.name === "AbortError" || /timed? ?out|aborted/i.test(e?.message || "");
      r = { ok: false, kind: timeout ? "timeout" : "network", status: null, text: "", error: e?.message || String(e), retry: true };
    }
    last = { ...r, url: r.url || url, attempts: a };
    delete last.retry;
    if (r.ok || !r.retry || a === LIMITS.attempts) return last;
    await wait(LIMITS.backoffMs);
  }
  return last;
}
