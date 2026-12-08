const labels = Object.assign(Object.create(null), { 'openai-codex': 'Codex', anthropic: 'Claude', kiro: 'Kiro' });
const valid = n => typeof n === 'number' && Number.isFinite(n) && n >= 0;
const timestamp = value => typeof value === 'number' ? value * 1000 : typeof value === 'string' ? Date.parse(value) : NaN;
const identity = model => JSON.stringify([model?.provider, model?.id, model?.baseUrl, model?.kiroRegion, model?.kiroProfileArn]);

export function duration(seconds) {
  const minutes = Math.max(0, Math.ceil(seconds / 60));
  const hours = Math.floor(minutes / 60), days = Math.floor(hours / 24);
  return days ? `${days}d${hours % 24}h` : hours ? `${hours}h${minutes % 60}m` : `${minutes}m`;
}
function windowFact(label, percent, resetAt, seconds) {
  if (!valid(percent)) return;
  return { label, percent: Math.round(percent * 10) / 10,
    ...(Number.isFinite(resetAt) && resetAt > 0 ? { resetAt } : {}),
    ...(valid(seconds) && seconds > 0 ? { window: duration(seconds) } : {}) };
}

// Prefer the account-wide weekly window; a missing weekly limit may fall back to the short window.
export function parseQuota(provider, raw) {
  if (provider === 'openai-codex') {
    const windows = [raw?.rate_limit?.primary_window, raw?.rate_limit?.secondary_window];
    const weekly = windows.find(w => w?.limit_window_seconds === 604800);
    for (const w of [weekly, ...windows]) {
      const fact = windowFact('Codex', w?.used_percent, timestamp(w?.reset_at), w?.limit_window_seconds);
      if (fact) return fact;
    }
  } else if (provider === 'anthropic') {
    for (const [w, seconds] of [[raw?.seven_day, 604800], [raw?.five_hour, 18000]]) {
      const fact = windowFact('Claude', w?.utilization, timestamp(w?.resets_at), seconds);
      if (fact) return fact;
    }
  } else if (provider === 'kiro') {
    const buckets = Array.isArray(raw?.usageBreakdownList) ? raw.usageBreakdownList : [raw?.usageBreakdown];
    const bucket = buckets.find(b => b?.resourceType === 'CREDIT');
    const used = bucket?.currentUsageWithPrecision ?? bucket?.currentUsage;
    const limit = bucket?.usageLimitWithPrecision ?? bucket?.usageLimit;
    if (valid(used) && valid(limit) && limit > 0) {
      // Monthly credits are not tokens or a fixed 30-day window; keep the provider's reset date.
      const fact = windowFact('Kiro', used / limit * 100, timestamp(bucket.nextDateReset ?? raw?.nextDateReset));
      if (fact) return { ...fact, window: 'monthly' };
    }
  }
}
function claims(token) {
  try { return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8')); } catch { return {}; }
}

export async function fetchQuota(ctx, signal, fetcher = fetch) {
  const model = ctx.model, provider = model?.provider;
  if (!labels[provider]) return;
  // Subscription endpoints cannot interpret an Anthropic/OpenAI API-key billing balance.
  if (provider !== 'kiro' && !ctx.modelRegistry.isUsingOAuth(model)) return;
  const auth = await ctx.modelRegistry.getApiKeyAndHeaders(model);
  if (signal.aborted || !auth.ok || !auth.apiKey) return;
  const token = auth.apiKey;
  const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
  const request = async (url, options = {}) => {
    const response = await fetcher(url, { ...options, headers, signal,
      redirect: 'error', cache: 'no-store' });
    if (!response.ok) {
      const error = new Error('Quota request failed');
      if (response.status === 429) {
        const retry = response.headers?.get('retry-after');
        const seconds = retry?.trim() ? Number(retry) : NaN;
        error.retryAt = Number.isFinite(seconds) && seconds >= 0 ? Date.now() + seconds * 1000 : Date.parse(retry);
      }
      throw error;
    }
    return response.json();
  };
  let raw;
  if (provider === 'openai-codex') {
    const account = claims(token)['https://api.openai.com/auth']?.chatgpt_account_id;
    if (typeof account === 'string' && account) headers['ChatGPT-Account-Id'] = account;
    raw = await request('https://chatgpt.com/backend-api/wham/usage');
  } else if (provider === 'anthropic') {
    headers['anthropic-beta'] = 'oauth-2025-04-20';
    raw = await request('https://api.anthropic.com/api/oauth/usage');
  } else {
    const region = model.kiroRegion ?? new URL(model.baseUrl).hostname.match(/^runtime\.([a-z0-9-]+)\.kiro\.dev$/)?.[1];
    if (typeof region !== 'string' || !/^[a-z]{2}(?:-[a-z]+)+-\d$/.test(region)) return;
    if (token.startsWith('ksk_')) headers.tokentype = 'API_KEY';
    else if (claims(token).aud === 'api://kiro') headers.tokentype = 'EXTERNAL_IDP';
    const base = `https://management.${region}.kiro.dev/`;
    let profile = model.kiroProfileArn;
    if (!profile) {
      if (token.startsWith('ksk_')) {
        headers['Content-Type'] = 'application/x-amz-json-1.0';
        headers['X-Amz-Target'] = 'AmazonCodeWhispererService.GetProfile';
        const result = await request(base, { method: 'POST', body: '{}' });
        profile = result?.profile?.arn;
        delete headers['X-Amz-Target'];
      } else {
        headers['Content-Type'] = 'application/json';
        const profiles = await request(`${base}List-Available-Profiles`, { method: 'POST', body: '{}' });
        profile = profiles?.profiles?.find(p => typeof p?.arn === 'string' && p.arn)?.arn;
      }
    }
    if (typeof profile !== 'string' || !profile) return;
    const url = new URL('Get-Usage-Limits', base);
    url.search = new URLSearchParams({ profileArn: profile, origin: 'KIRO_CLI', resourceType: 'CREDIT', isEmailRequired: 'false' }).toString();
    raw = await request(url.toString());
  }
  return parseQuota(provider, raw);
}

// One active model, no disk cache or raw responses/logged credentials. Rendering never performs I/O.
export class QuotaMonitor {
  constructor(changed, { fetcher = fetch, now = Date.now } = {}) {
    this.changed = changed; this.fetcher = fetcher; this.now = now;
  }
  update(ctx) {
    if (this.disposed) return;
    const key = identity(ctx.model);
    if (key !== this.key) {
      this.controller?.abort(); this.controller = undefined;
      clearInterval(this.timer); this.timer = undefined;
      this.key = key; this.value = undefined; this.next = 0;
    }
    this.ctx = ctx;
    if (!labels[ctx.model?.provider]) return;
    if (!this.timer) {
      this.timer = setInterval(() => { void this.refresh(); this.changed(); }, 60000);
      this.timer.unref?.();
    }
    void this.refresh();
  }
  async refresh() {
    if (this.disposed || this.controller || this.now() < this.next) return;
    const controller = new AbortController(); this.controller = controller;
    this.next = this.now() + 300000;
    const timeout = setTimeout(() => controller.abort(), 10000); timeout.unref?.();
    try {
      const fact = await fetchQuota(this.ctx, controller.signal, this.fetcher);
      if (!controller.signal.aborted && this.controller === controller) this.value = fact;
    } catch (error) {
      // Do not leak provider response bodies, account identifiers or credentials into diagnostics.
      if (this.controller === controller) {
        this.value = undefined;
        if (Number.isFinite(error?.retryAt)) this.next = Math.max(this.next, error.retryAt);
      }
    } finally {
      clearTimeout(timeout);
      if (this.controller === controller) {
        this.controller = undefined;
        if (controller.signal.aborted) this.value = undefined;
        if (!this.disposed) this.changed();
      }
    }
  }
  facts(model) {
    if (this.disposed || identity(model) !== this.key || !labels[model?.provider]) return;
    const fact = this.value, now = this.now();
    if (!fact || now >= this.next || fact.resetAt && now >= fact.resetAt) return { label: labels[model.provider], status: 'unavailable' };
    return { ...fact, ...(fact.resetAt ? { resetIn: duration((fact.resetAt - now) / 1000) } : {}) };
  }
  dispose() {
    this.disposed = true; this.controller?.abort(); clearInterval(this.timer); this.value = undefined;
  }
}
