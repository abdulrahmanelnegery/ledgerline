// End-to-end check and screenshots for ledgerline.
//
// Expects the API on http://127.0.0.1:8080 with an empty database (the e2e
// workflow starts it with docker compose). Drives every endpoint, asserts each
// outcome, posts concurrently to show the locks hold, then draws
// docs/screenshots/*.png from the responses it got. Exits non-zero on the
// first failed check.
//
//   node tools/screenshots/run.mjs
import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const API = 'http://127.0.0.1:8080';
const out = resolve('docs/screenshots');
mkdirSync(out, { recursive: true });

let failures = 0;
let checks = 0;
const check = (ok, what) => {
  checks++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
  if (!ok) failures++;
};

const steps = [];
const request = async (method, path, body, headers = {}) => {
  const res = await fetch(API + path, {
    method,
    headers: { ...(body ? { 'Content-Type': 'application/json' } : {}), ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, body: await res.json() };
};
const call = async (group, title, method, path, body, headers = {}) => {
  const r = await request(method, path, body, headers);
  steps.push({ group, title, method, path, body, headers, status: r.status, response: r.body });
  return r;
};
const line = (accountId, amount, currency = 'USD') => ({ accountId, amount, currency });
const dec = (v) => Number(v);

// 1. Accounts.
const acct = {};
for (const [name, type, currency] of [
  ['Cash', 'ASSET', 'USD'], ['Bank', 'ASSET', 'USD'], ['Sales', 'REVENUE', 'USD'],
  ['Card fees', 'EXPENSE', 'USD'], ['Cash EUR', 'ASSET', 'EUR'],
]) {
  const r = await call('accounts', `Create ${name}`, 'POST', '/accounts', { name, currency, type });
  check(r.status === 201 && r.body.currency === currency, `POST /accounts (${name}) answers 201`);
  acct[name] = r.body.id;
}

// 2. Posting, with an idempotency key and its replay.
const sale = { description: 'cash sale', lines: [line(acct.Cash, '100.00'), line(acct.Sales, '-100.00')] };
const first = await call('posting', 'Post a cash sale', 'POST', '/journal-entries', sale, { 'Idempotency-Key': 'sale-0001' });
check(first.status === 201 && first.body.lines.length === 2, 'a balanced entry answers 201 with 2 lines');
const replay = await call('posting', 'Send the same request again (a client retry)', 'POST', '/journal-entries', sale, { 'Idempotency-Key': 'sale-0001' });
check(replay.status === 201 && replay.body.id === first.body.id, 'the retry returns the same entry id, nothing posted twice');
const card = await call('posting', 'A card sale with a fee: three lines', 'POST', '/journal-entries', {
  description: 'card sale, 3% fee',
  lines: [line(acct.Bank, '97.00'), line(acct['Card fees'], '3.00'), line(acct.Sales, '-100.00')],
});
check(card.status === 201 && card.body.lines.length === 3, 'a balanced three-line entry answers 201');
const fetched = await call('posting', 'Read the entry back', 'GET', `/journal-entries/${card.body.id}`);
check(fetched.status === 200 && fetched.body.lines.length === 3, 'GET /journal-entries/{id} returns the three lines');

// 3. What is refused, and how.
const errCode = (r) => r.body?.error?.code;
const unbalanced = await call('rejected', 'Lines that do not sum to zero', 'POST', '/journal-entries', {
  description: 'typo', lines: [line(acct.Cash, '100.00'), line(acct.Sales, '-90.00')],
});
check(unbalanced.status === 422 && errCode(unbalanced) === 'entry_not_balanced', 'an unbalanced entry answers 422 entry_not_balanced');
const mixed = await call('rejected', 'A EUR line against a USD entry', 'POST', '/journal-entries', {
  description: 'mixed', lines: [line(acct.Cash, '10.00'), line(acct['Cash EUR'], '-10.00', 'EUR')],
});
check(mixed.status === 422 && errCode(mixed) === 'entry_not_balanced', 'mixed currencies answer 422');
const tiny = await call('rejected', 'Balances only before rounding to 4 places', 'POST', '/journal-entries', {
  description: 'rounding', lines: [line(acct.Cash, '0.00005'), line(acct.Bank, '0.00005'), line(acct.Sales, '-0.0001')],
});
check(tiny.status === 422 && errCode(tiny) === 'invalid_amount', 'an amount with 5 decimal places answers 422 invalid_amount');
const reused = await call('rejected', 'Reuse sale-0001 for a different amount', 'POST', '/journal-entries', {
  description: 'cash sale', lines: [line(acct.Cash, '900.00'), line(acct.Sales, '-900.00')],
}, { 'Idempotency-Key': 'sale-0001' });
check(reused.status === 409 && errCode(reused) === 'idempotency_key_reused', 'a reused key with a different body answers 409');
const oneLine = await call('rejected', 'Only one line', 'POST', '/journal-entries', { description: 'x', lines: [line(acct.Cash, '0.00')] });
check(oneLine.status === 400 && errCode(oneLine) === 'invalid_request', 'a single-line entry answers 400');
const missing = await call('rejected', 'An account that does not exist', 'POST', '/journal-entries', {
  description: 'x', lines: [line(acct.Cash, '1.00'), line(999999, '-1.00')],
});
check(missing.status === 404 && errCode(missing) === 'not_found', 'an unknown account answers 404');

// 4. Concurrency: 40 posts at once on the same two accounts, and 10 at once with one key.
const before = dec((await request('GET', `/accounts/${acct.Cash}/balance`)).body.balance);
const burst = await Promise.all(Array.from({ length: 40 }, (_, i) => request('POST', '/journal-entries', {
  description: `burst ${i + 1}`, lines: [line(acct.Cash, '1.25'), line(acct.Sales, '-1.25')],
})));
check(burst.every((r) => r.status === 201), '40 concurrent posts all answer 201');
const after = dec((await request('GET', `/accounts/${acct.Cash}/balance`)).body.balance);
check(Math.abs(after - before - 50) < 1e-9, `Cash moved by exactly 40 x 1.25 = 50.00 (${before} -> ${after})`);
const sameKey = await Promise.all(Array.from({ length: 10 }, () => request('POST', '/journal-entries', {
  description: 'bank transfer', lines: [line(acct.Bank, '20.00'), line(acct.Cash, '-20.00')],
}, { 'Idempotency-Key': 'transfer-0001' })));
const ids = new Set(sameKey.map((r) => r.body.id));
check(sameKey.every((r) => r.status === 201) && ids.size === 1, '10 concurrent posts with one key create exactly 1 entry');

// 5. Ledger and balances.
const ledger = await call('ledger', 'Cash ledger with running balance', 'GET', `/accounts/${acct.Cash}/ledger`);
const rows = ledger.body.lines;
check(ledger.status === 200 && rows.length === 1 + 40 + 1, 'Cash ledger has 42 lines (sale, 40 burst posts, transfer)');
check(dec(rows.at(-1).runningBalance) === dec((await request('GET', `/accounts/${acct.Cash}/balance`)).body.balance),
  'the last running balance equals GET /balance');
const balances = {};
for (const name of ['Cash', 'Bank', 'Sales', 'Card fees']) {
  const r = await call('ledger', `${name} balance`, 'GET', `/accounts/${acct[name]}/balance`);
  balances[name] = dec(r.body.balance);
}
const total = Object.values(balances).reduce((a, b) => a + b, 0);
check(Math.abs(total) < 1e-9, `the USD balances sum to zero (${JSON.stringify(balances)})`);
const notFound = await request('GET', '/accounts/999999/balance');
check(notFound.status === 404, 'an unknown account balance answers 404');

// ---- Screenshots -------------------------------------------------------------
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const pretty = (v) => esc(JSON.stringify(v ?? null, null, 2));
const trimLedger = (s) => (s.title.startsWith('Cash ledger')
  ? { ...s.response, lines: [...s.response.lines.slice(0, 3), `… ${s.response.lines.length - 5} more lines …`, ...s.response.lines.slice(-2)] }
  : s.response);
const css = `body{margin:0;padding:28px;background:#0d1117;color:#e6edf3;font:14px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace;width:1100px}
  h1{font:600 20px system-ui,sans-serif;margin:0 0 18px}
  .step{border:1px solid #30363d;border-radius:8px;margin-bottom:16px;overflow:hidden}
  .head{display:flex;gap:12px;align-items:center;padding:10px 14px;background:#161b22;border-bottom:1px solid #30363d;font-family:system-ui,sans-serif}
  .m{font:700 12px ui-monospace,monospace;padding:2px 8px;border-radius:4px;background:#1f6feb}
  .m.GET{background:#238636}.s{margin-left:auto;font-weight:700}.ok{color:#3fb950}.bad{color:#f85149}
  .cols{display:grid;grid-template-columns:1fr 1fr}.cols pre{margin:0;padding:12px 14px;white-space:pre-wrap;word-break:break-all;max-height:460px;overflow:hidden}
  .cols pre+pre{border-left:1px solid #30363d}.label{color:#8b949e;font-size:12px}`;
const cards = (title, items) => `<!doctype html><meta charset="utf-8"><style>${css}</style><h1>${esc(title)}</h1>${items.map((s) => `<div class="step">
  <div class="head"><span class="m ${s.method}">${s.method}</span><code>${esc(s.path)}</code><span>${esc(s.title)}</span>
  <span class="s ${s.status < 400 ? 'ok' : 'bad'}">${s.status}</span></div>
  <div class="cols"><pre><span class="label">request</span>${Object.keys(s.headers).length ? `\n${esc(Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join('\n'))}` : ''}\n${s.body ? pretty(s.body) : '—'}</pre>
  <pre><span class="label">response</span>\n${pretty(trimLedger(s))}</pre></div></div>`).join('')}`;

// Measured trial balance: every USD account's balance from GET /balance in this run.
const trialBalance = () => {
  const entries = Object.entries(balances);
  const max = Math.max(...entries.map(([, v]) => Math.abs(v)));
  const W = 1040, mid = 560, half = 380, rowH = 56, top = 30;
  const w = (v) => (Math.abs(v) / max) * half;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${top + entries.length * rowH + 60}" font-family="system-ui,sans-serif">
    <line x1="${mid}" x2="${mid}" y1="${top - 10}" y2="${top + entries.length * rowH}" stroke="#8b949e"/>
    <text x="${mid - 10}" y="${top - 14}" fill="#8b949e" font-size="12" text-anchor="end">credit (negative)</text>
    <text x="${mid + 10}" y="${top - 14}" fill="#8b949e" font-size="12">debit (positive)</text>
    ${entries.map(([name, v], i) => {
      const y = top + i * rowH;
      const x = v >= 0 ? mid : mid - w(v);
      const tx = v >= 0 ? mid + w(v) + 8 : mid - w(v) - 8;
      return `<text x="12" y="${y + 27}" fill="#e6edf3" font-size="14">${esc(name)}</text>
        <rect x="${x}" y="${y + 10}" width="${Math.max(w(v), 1)}" height="26" rx="3" fill="${v >= 0 ? '#1f6feb' : '#a371f7'}"/>
        <text x="${tx}" y="${y + 28}" fill="#e6edf3" font-size="13" text-anchor="${v >= 0 ? 'start' : 'end'}">${v.toFixed(2)}</text>`;
    }).join('')}
    <text x="12" y="${top + entries.length * rowH + 34}" fill="#3fb950" font-size="15" font-weight="600">Sum of all balances: ${total.toFixed(2)}</text>
  </svg>`;
  return `<!doctype html><meta charset="utf-8"><style>${css}</style><h1>Trial balance after this run (USD accounts, from GET /accounts/{id}/balance)</h1>
    <p style="font-family:system-ui;color:#8b949e;margin:-8px 0 16px">Includes the 40 concurrent posts and the 10 concurrent retries with one key. Every entry sums to zero, so the balances do too.</p>${svg}`;
};

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1160, height: 800 }, deviceScaleFactor: 1 });
for (const [key, title] of [
  ['accounts', 'Create accounts'],
  ['posting', 'Post entries; a retry with the same Idempotency-Key returns the same entry'],
  ['rejected', 'What the ledger refuses, and the error it gives'],
  ['ledger', 'Account history with running balance, and balances'],
]) {
  await tab.setContent(cards(title, steps.filter((s) => s.group === key)));
  await tab.screenshot({ path: `${out}/${key}.png`, fullPage: true });
}
await tab.setViewportSize({ width: 1160, height: 400 });
await tab.setContent(trialBalance());
await tab.screenshot({ path: `${out}/trial-balance.png`, fullPage: true });
await browser.close();

console.log(JSON.stringify({ balances, total }));
console.log(failures === 0 ? `all ${checks} checks passed` : `${failures} of ${checks} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
