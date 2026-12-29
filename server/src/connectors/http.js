// 平台 API 共用的 HTTP 封装：超时、429 冷却守卫、错误信息归一化
export class ApiError extends Error {
  constructor(platform, status, detail, url) {
    super(detail || `${platform} API 错误 HTTP ${status}`);
    this.platform = platform;
    this.status = status;
    this.detail = detail;
    this.url = url;
  }
}

// 每个端点（method+path）的限流冷却截止时间与上次请求时间
// Each worker has its own module instance. Cancelling one platform here never
// interrupts another shop's requests, even when they share a marketplace.
const sessions = new Map();
export function setRequestsEnabled(platform,enabled) {
  const old=sessions.get(platform);
  old?.abort();
  const session=new AbortController();
  if(!enabled)session.abort();
  sessions.set(platform,session);
}
const cooldownUntil = new Map();
const lastRequestAt = new Map();
const MIN_REQUEST_GAP_MS = 3000; // 同端点最小请求间隔

function endpointKey(url, method) {
  try {
    const u = new URL(url);
    return `${u.host}${method.toUpperCase()}${u.pathname}`;
  } catch {
    return `${method}${url}`;
  }
}

function extractDetail(platform, status, body, url) {
  let detail = '';
  if (body && typeof body === 'object') {
    detail = body.detail || body.message || body.statusText || body.title || '';
    if (Array.isArray(body.detail)) detail = JSON.stringify(body.detail);
  } else if (typeof body === 'string') {
    detail = body.slice(0, 300);
  }
  // 把常见错误翻译成用户能看懂的提示
  if (platform === 'wb' && /does not satisfy additional requirements/i.test(String(detail))) {
    detail = `令牌缺少该服务的权限（本接口需要勾选 Аналитика/分析 权限）：${detail}。请在 WB 卖家后台重新生成令牌并勾选全部权限`;
  }
  if (platform === 'wb' && status === 403 && /scope/i.test(String(detail))) {
    detail = `令牌缺少该接口的权限范围（scope）：${detail}。请在 WB 卖家后台重新创建勾选全部权限的 API 令牌，更新 server/.env 中的 WB_TOKEN`;
  }
  if (platform === 'ozon' && status === 400 && /Client-Id.*positive integer/i.test(String(detail))) {
    detail = 'Ozon Client-Id 必须是纯数字，请到卖家后台 Настройки → API-ключи 查看数字型 Id клиента';
  }
  if (platform === 'wb' && status === 404) {
    detail = `WB 接口路径不存在（已废弃或迁移到新域名）：${detail}`;
  }
  if (status === 401) {
    detail = `鉴权失败（令牌/密钥无效或已过期）：${detail || 'Unauthorized'}（platform=${platform}）`;
  }
  return detail || `HTTP ${status}`;
}

export async function requestJson(url, { method = 'GET', headers = {}, body, timeoutMs = 45000, platform = '', minRequestGapMs = MIN_REQUEST_GAP_MS, jsonParser = JSON.parse, withResponse = false } = {}) {
  if (process.env.ERP_OFFLINE === '1') throw new Error('离线测试模式');
  const key = endpointKey(url, method);
  const session=sessions.get(platform)?.signal;
  const check=()=>{if(session?.aborted)throw new Error('店铺已暂停或凭证已更新')};
  check();

  // 冷却守卫：限流惩罚期内不发请求，避免延长惩罚
  const cd = cooldownUntil.get(key) || 0;
  if (Date.now() < cd) {
    const left = Math.ceil((cd - Date.now()) / 1000);
    throw new ApiError(platform, 429, `限流冷却中（剩余约 ${left} 秒），本次自动跳过，不消耗请求次数`, url);
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= 2; attempt++) {
    // Every attempt, including network/5xx/429 retries, must honor the endpoint limit.
    const gap = Date.now() - (lastRequestAt.get(key) || 0);
    if (gap < minRequestGapMs) await new Promise(r => setTimeout(r, minRequestGapMs - gap));
    check();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    lastRequestAt.set(key, Date.now());
    try {
      const res = await fetch(url, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: session ? AbortSignal.any([session,ctrl.signal]) : ctrl.signal,
      });
      const text = await res.text();
      check();
      let data = null;
      try { data = text ? jsonParser(text) : null; } catch { data = text; }

      if (res.status === 429) {
        const retrySec = Number(res.headers.get('x-ratelimit-retry') ?? res.headers.get('retry-after') ?? 10) || 10;
        if (retrySec > 60) {
          // 长惩罚：记录冷却并立即放弃，等下个调度周期
          cooldownUntil.set(key, Date.now() + retrySec * 1000);
          throw new ApiError(platform, 429, `平台限流，冷却约 ${Math.ceil(retrySec / 60)} 分钟后自动恢复`, url);
        }
        lastErr = new ApiError(platform, 429, '触发平台限流（429），稍后自动重试', url);
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, Math.min(retrySec * 1000, 20000) + 1000));
          continue;
        }
        throw lastErr;
      }
      if (res.status >= 500) {
        lastErr = new ApiError(platform, res.status, extractDetail(platform, res.status, data, url), url);
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, 5000 * (attempt + 1) * (attempt + 1)));
          continue;
        }
        throw lastErr;
      }
      if (!res.ok) throw new ApiError(platform, res.status, extractDetail(platform, res.status, data, url), url);
      return withResponse ? { status: res.status, data } : data;
    } catch (e) {
      check();
      if (e instanceof ApiError) throw e;
      lastErr = new ApiError(platform, 0, `${platform} 网络请求失败: ${e.message}（可能被 DNS 污染或网络不通）`, url);
      if (attempt < 2) {
        await new Promise(r => setTimeout(r, 3000 * (attempt + 1)));
        continue;
      }
      throw lastErr;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastErr;
}
