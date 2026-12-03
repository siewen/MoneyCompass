// Polite, bounded retrieval for the rates collector (MC-RATES-01): one request per page per run, at most one retry after a
// network error, a timeout or a 5xx answer; never a retry after "access denied" or "too many requests". A 200 answer is not
// trusted blindly: an empty body, a block page or an error page is reported as a failure of that source.
export const LIMITS = {
  timeoutMs: +(process.env.MC_RATES_TIMEOUT_MS || 20000),
  attempts: 2,
  backoffMs: +(process.env.MC_RATES_BACKOFF_MS || 3000),
};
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
      const text = await res.text();
      if (res.status === 401 || res.status === 403 || res.status === 429) r = { ok: false, kind: "access-denied", status: res.status, error: "HTTP " + res.status, retry: false };
      else if (res.status >= 500) r = { ok: false, kind: "http", status: res.status, error: "HTTP " + res.status, retry: true };
      else if (!res.ok) r = { ok: false, kind: "http", status: res.status, error: "HTTP " + res.status, retry: false };
      else if (text.trim().length < minBytes) r = { ok: false, kind: "empty", status: res.status, error: "empty or truncated answer (" + text.length + " bytes)", retry: true };
      else if (expect === "html" && BLOCKED.test(text.slice(0, 20000))) r = { ok: false, kind: "access-denied", status: res.status, error: "block or challenge page", retry: false };
      else if (expect === "html" && ERROR_PAGE.test(text.slice(0, 5000))) r = { ok: false, kind: "error-page", status: res.status, error: "error page returned with HTTP " + res.status, retry: false };
      else r = { ok: true, kind: "ok", status: res.status, text, url: res.url || url, error: null, retry: false };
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
