// Minimal check for send(): run with `node test.mjs`. No deps.
// Loads index.html's <script> into a vm with a stub DOM and a scripted fetch.
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import assert from 'node:assert/strict';

const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
const tick = () => new Promise(r => setTimeout(r, 20));

function load(webhookResponses) {
  const el = () => ({ textContent: '', innerHTML: '', disabled: false, className: '',
    classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } },
    append() {}, appendChild() {}, addEventListener() {} });
  const ids = { buttons: el(), status: el() };
  const btns = [el(), el()];
  const calls = [];
  const ctx = {
    document: { getElementById: id => ids[id], createElement: el, querySelectorAll: () => btns },
    // ponytail: timers fire immediately so the timeout and cooldown paths run fast
    setTimeout: fn => setTimeout(fn, 0), clearTimeout, AbortController,
    fetch: (url, opts = {}) => {
      if (!opts.method) return Promise.resolve({ ok: true, json: async () => [] }); // gist load
      calls.push(url);
      const r = webhookResponses.shift();
      if (r === 'hang') return new Promise((_, rej) => opts.signal.addEventListener('abort', () => rej(new Error('aborted'))));
      if (r === 'neterr') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve({ ok: r < 400, status: r });
    },
  };
  vm.createContext(ctx);
  vm.runInContext(script, ctx);
  return { ctx, status: ids.status, btns, calls };
}

const button = { title: 't', message: 'm', reply: 'Thanks' };

// HTTP 500 twice: must not claim success; one retry; buttons come back after cooldown
{
  const t = load([500, 500]);
  await t.ctx.send(button);
  await tick();
  assert.notEqual(t.status.textContent, 'Thanks', '5xx must not show the success reply');
  assert.ok(!t.status.classList.set.has('sent'));
  assert.equal(t.calls.length, 2, 'one retry');
  assert.ok(t.btns.every(b => !b.disabled), 'buttons re-enabled after cooldown');
}
// network error then 200: retry succeeds
{
  const t = load(['neterr', 200]);
  await t.ctx.send(button);
  assert.equal(t.status.textContent, 'Thanks');
  assert.equal(t.calls.length, 2);
}
// hang then 200: timeout aborts the first attempt, retry succeeds
{
  const t = load(['hang', 200]);
  await t.ctx.send(button);
  assert.equal(t.status.textContent, 'Thanks');
}
// plain 200: one call, success, buttons stay disabled
{
  const t = load([200]);
  await t.ctx.send(button);
  assert.equal(t.status.textContent, 'Thanks');
  assert.equal(t.calls.length, 1);
  assert.ok(t.btns.every(b => b.disabled));
}
console.log('qr_notify: 4 checks passed');
