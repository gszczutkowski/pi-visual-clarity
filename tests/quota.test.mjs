import test from 'node:test';
import assert from 'node:assert/strict';
import { duration, parseQuota, fetchQuota, QuotaMonitor } from '../src/footer/quota.mjs';
import { footerVariant } from '../src/footer/render-footer.mjs';
const now = Date.parse('2026-06-10T00:00:00Z');
const reset = now + (24 + 18) * 3600000;
const jwt = payload => `header.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
const context = (provider, extra = {}) => ({ model: { provider, id: 'model', ...extra }, modelRegistry: {
  isUsingOAuth: () => true, getApiKeyAndHeaders: async () => ({ ok: true, apiKey: 'secret' }),
} });
const response = raw => ({ ok: true, json: async () => raw });
const signal = () => new AbortController().signal;
const weekly = { used_percent: 34, reset_at: reset / 1000, limit_window_seconds: 604800 };
const codex = { rate_limit: { primary_window: { ...weekly, used_percent: 10, limit_window_seconds: 18000 }, secondary_window: weekly } };
const flush = () => new Promise(resolve => setImmediate(resolve));

test('Codex weekly usage, duration and remaining-allowance footer', () => {
  const fact = parseQuota('openai-codex', codex);
  assert.deepEqual(fact, { label: 'Codex', percent: 34, resetAt: reset, window: '7d0h' });
  const lines = footerVariant({ model: 'gpt-6.1-sol', thinking: 'medium', input: 228500, output: 3200, contextPercent: 6.9,
    quota: { ...fact, resetIn: duration((reset - now) / 1000) } }, 'full');
  assert.equal(lines[1], ' gpt-6.1-sol •  medium • 󰕒 228.5k • 󰇚 3.2k • 󰈸 6.9% • Codex 7d0h [▰▰▰▰▰▱▱▱] 66% • 󰑐 1d18h');
  assert.equal(duration(18000), '5h0m'); assert.equal(duration(59), '1m');
});
test('Claude weekly first, short fallback, unknown reset is omitted', () => {
  assert.deepEqual(parseQuota('anthropic', { seven_day: { utilization: 34.15, resets_at: new Date(reset).toISOString() } }),
    { label: 'Claude', percent: 34.2, resetAt: reset, window: '7d0h' });
  assert.deepEqual(parseQuota('anthropic', { seven_day: null, five_hour: { utilization: 0, resets_at: 'bad' } }),
    { label: 'Claude', percent: 0, window: '5h0m' });
});
test('Kiro uses precise monthly credits, not tokens, bonus or invented 30-day window', () => {
  assert.deepEqual(parseQuota('kiro', { nextDateReset: reset / 1000, usageBreakdownList: [
    { resourceType: 'OTHER', currentUsage: 9, usageLimit: 10 },
    { resourceType: 'CREDIT', currentUsage: 99, currentUsageWithPrecision: 34, usageLimitWithPrecision: 100 },
  ] }), { label: 'Kiro', percent: 34, resetAt: reset, window: 'monthly' });
  assert.equal(parseQuota('kiro', { usageBreakdown: { resourceType: 'CREDIT', currentUsage: 0, usageLimit: 0 } }), undefined);
});
test('malformed/missing percentages are unknown; legitimate credit overages remain visible', () => {
  for (const bad of [null, undefined, '34', -1, Infinity, NaN]) {
    assert.equal(parseQuota('anthropic', { seven_day: { utilization: bad } }), undefined);
  }
  for (const provider of ['anthropic', 'kiro', 'openai-codex', 'other']) assert.equal(parseQuota(provider, null), undefined);
  assert.equal(parseQuota('kiro', { usageBreakdown: { resourceType: 'CREDIT', currentUsage: 12, usageLimit: 10 } }).percent, 120);
});
test('Codex sends auth only to fixed service; redirects disabled and account selected from token', async () => {
  const ctx = context('openai-codex', { baseUrl: 'https://untrusted.invalid' });
  ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: jwt({ 'https://api.openai.com/auth': { chatgpt_account_id: 'account-fixture' } }), headers: { 'x-private': 'never-forward' } });
  const result = await fetchQuota(ctx, signal(), async (url, opts) => {
    assert.equal(url, 'https://chatgpt.com/backend-api/wham/usage');
    assert.equal(opts.redirect, 'error'); assert.equal(opts.cache, 'no-store');
    assert.equal(opts.headers['ChatGPT-Account-Id'], 'account-fixture');
    assert.equal(opts.headers['x-private'], undefined); assert.match(opts.headers.Authorization, /^Bearer /);
    return response(codex);
  });
  assert.equal(result.percent, 34);
});
test('Claude uses OAuth beta endpoint; API keys and unsupported providers never fetched', async () => {
  const ctx = context('anthropic'); let calls = 0;
  const fetcher = async (url, opts) => { calls++; assert.equal(url, 'https://api.anthropic.com/api/oauth/usage');
    assert.equal(opts.headers['anthropic-beta'], 'oauth-2025-04-20'); return response({ seven_day: { utilization: 20 } }); };
  assert.equal((await fetchQuota(ctx, signal(), fetcher)).percent, 20);
  ctx.modelRegistry.isUsingOAuth = () => false;
  assert.equal(await fetchQuota(ctx, signal(), fetcher), undefined);
  assert.equal(await fetchQuota(context('other'), signal(), fetcher), undefined); assert.equal(calls, 1);
});
test('Kiro regional profile discovery and usage request, external IdP header', async () => {
  const ctx = context('kiro', { baseUrl: 'https://runtime.eu-central-1.kiro.dev/' });
  ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: jwt({ aud: 'api://kiro' }) });
  const urls = [];
  const result = await fetchQuota(ctx, signal(), async (url, opts) => {
    urls.push(url); assert.equal(opts.headers.tokentype, 'EXTERNAL_IDP');
    if (urls.length === 1) { assert.equal(opts.method, 'POST'); return response({ profiles: [{ arn: 'profile-fixture' }] }); }
    const parsed = new URL(url); assert.equal(parsed.searchParams.get('profileArn'), 'profile-fixture');
    assert.equal(parsed.searchParams.get('resourceType'), 'CREDIT'); assert.equal(parsed.searchParams.get('origin'), 'KIRO_CLI');
    return response({ usageBreakdown: { resourceType: 'CREDIT', currentUsage: 20, usageLimit: 100 } });
  });
  assert.equal(urls[0], 'https://management.eu-central-1.kiro.dev/List-Available-Profiles');
  assert.equal(result.percent, 20);
});
test('Kiro model profile avoids discovery and API keys get token type; hostile regions never fetched', async () => {
  const ctx = context('kiro', { kiroRegion: 'us-east-1', kiroProfileArn: 'profile-fixture' });
  ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: 'ksk_fixture' });
  let calls = 0;
  const fetcher = async (_url, opts) => { calls++; assert.equal(opts.headers.tokentype, 'API_KEY'); return response({}); };
  await fetchQuota(ctx, signal(), fetcher); assert.equal(calls, 1);
  ctx.model.kiroRegion = 'us-east-1.evil.invalid/'; await fetchQuota(ctx, signal(), fetcher); assert.equal(calls, 1);
});
test('Kiro API-key profile discovery uses GetProfile rather than OAuth profile listing', async () => {
  const ctx = context('kiro', { kiroRegion: 'us-east-1' });
  ctx.modelRegistry.getApiKeyAndHeaders = async () => ({ ok: true, apiKey: 'ksk_fixture' });
  let calls = 0;
  await fetchQuota(ctx, signal(), async (url, opts) => {
    calls++;
    if (calls === 1) {
      assert.equal(url, 'https://management.us-east-1.kiro.dev/');
      assert.equal(opts.headers['X-Amz-Target'], 'AmazonCodeWhispererService.GetProfile');
      return response({ profile: { arn: 'fixture' } });
    }
    assert.equal(opts.headers['X-Amz-Target'], undefined);
    assert.equal(new URL(url).searchParams.get('profileArn'), 'fixture');
    return response({});
  });
  assert.equal(calls, 2);
});
test('429 respects a longer Retry-After without leaking provider response bodies', async () => {
  const time = Date.now(); let calls = 0;
  const monitor = new QuotaMonitor(() => {}, { now: () => time, fetcher: async () => {
    calls++; return { ok: false, status: 429, headers: new Headers({ 'retry-after': '3600' }) };
  } });
  monitor.update(context('anthropic')); await flush();
  assert.ok(monitor.next >= time + 3600000);
  await monitor.refresh(); assert.equal(calls, 1); monitor.dispose();
});
test('ten-second timeout aborts fetch; a late completion cannot publish data', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let resolve, requestSignal;
  const monitor = new QuotaMonitor(() => {}, { now: () => now, fetcher: (_url, opts) => {
    requestSignal = opts.signal; return new Promise(r => { resolve = r; });
  } });
  const ctx = context('openai-codex'); monitor.update(ctx); await flush();
  t.mock.timers.tick(10000); assert.equal(requestSignal.aborted, true);
  resolve(response(codex)); await flush();
  assert.equal(monitor.facts(ctx.model).status, 'unavailable'); monitor.dispose();
});
test('HTTP errors never include response body and aborted auth never sends a request', async () => {
  await assert.rejects(fetchQuota(context('anthropic'), signal(), async () => ({ ok: false, status: 401, json() { throw Error('private'); } })), /^Error: Quota request failed$/);
  const controller = new AbortController(); controller.abort();
  assert.equal(await fetchQuota(context('anthropic'), controller.signal, () => { throw Error('must not fetch'); }), undefined);
});
test('monitor throttles, counts down, hides expired facts, refreshes and disposes', async () => {
  let time = now, calls = 0, renders = 0;
  const monitor = new QuotaMonitor(() => renders++, { now: () => time, fetcher: async () => { calls++; return response(codex); } });
  const ctx = context('openai-codex'); monitor.update(ctx); await flush();
  assert.equal(monitor.facts(ctx.model).resetIn, '1d18h'); assert.equal(renders, 1);
  for (let i = 0; i < 10; i++) { monitor.update(ctx); monitor.facts(ctx.model); }
  assert.equal(calls, 1);
  time += 300000; assert.equal(monitor.facts(ctx.model).status, 'unavailable');
  monitor.update(ctx); await flush(); assert.equal(calls, 2);
  time = reset; assert.equal(monitor.facts(ctx.model).status, 'unavailable');
  monitor.dispose(); assert.equal(monitor.facts(ctx.model), undefined);
  monitor.update(ctx); await monitor.refresh(); assert.equal(calls, 2);
});
test('late results cannot leak between providers/models or survive disposal', async () => {
  let resolve, firstSignal;
  const monitor = new QuotaMonitor(() => {}, { now: () => now, fetcher: (_url, opts) => {
    firstSignal ??= opts.signal;
    if (_url.includes('chatgpt')) return new Promise(r => { resolve = r; });
    return Promise.resolve(response({ seven_day: { utilization: 11 } }));
  } });
  const a = context('openai-codex'), b = context('anthropic'); monitor.update(a); await flush();
  monitor.update(b); await flush(); assert.equal(firstSignal.aborted, true);
  resolve(response(codex)); await flush(); assert.equal(monitor.facts(a.model), undefined);
  assert.equal(monitor.facts(b.model).percent, 11);
  monitor.dispose(); assert.equal(monitor.facts(b.model), undefined);
});
test('failed refresh clears previous value; unavailable footer is not 0%', async () => {
  let time = now, fail = false;
  const monitor = new QuotaMonitor(() => {}, { now: () => time, fetcher: async () => { if (fail) throw Error('secret'); return response(codex); } });
  const ctx = context('openai-codex'); monitor.update(ctx); await flush();
  fail = true; time += 300000; monitor.update(ctx); await flush();
  assert.deepEqual(monitor.facts(ctx.model), { label: 'Codex', status: 'unavailable' });
  const line = footerVariant({ quota: monitor.facts(ctx.model) }, 'full')[1];
  assert.equal(line, 'Codex unavailable'); monitor.dispose();
});
