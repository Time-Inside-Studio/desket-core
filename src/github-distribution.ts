import type { RuntimeSignal } from './platform-adapter';

export const proxyPrefixes = Object.freeze([
  'https://ghproxy.net/',
  'https://gh-proxy.com/',
  'https://gh-proxy.org/',
  'https://ghfile.geekertao.top/',
]);

export interface Routing {
  prefixes?: readonly string[];
  proxyFirst?: boolean;
}

// Only public file endpoints are eligible. Credentials and signed redirect URLs stay with the host.
export function sources(url: string, { prefixes = proxyPrefixes, proxyFirst = false }: Routing = {}): string[] {
  const raw = /^https:\/\/raw\.githubusercontent\.com\/[\w.-]+\/[\w.-]+\/[^/]+\/.+$/;
  const release = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/(?:latest\/download|download\/[^/]+)\/[^/]+$/;
  if (typeof url !== 'string' || (!raw.test(url) && !release.test(url)) ||
      /[?#\\\s]|%(?:2e|2f|5c|3f|23|0d|0a)|\/\.{1,2}(?:\/|$)/i.test(url) ||
      Array.from(url).some(char => char.charCodeAt(0) < 32)) {
    throw Error('github-invalid-file-url');
  }
  const proxies = new Set<string>();
  for (const prefix of prefixes) {
    if (!/^https:\/\/(?:[a-z0-9-]+\.)+[a-z]{2,}(?:\/[a-z0-9_-]+)*\/?$/i.test(prefix)) {
      throw Error('github-invalid-proxy-prefix');
    }
    proxies.add(prefix.replace(/\/$/, '') + '/' + url);
  }
  return proxyFirst ? [...proxies, url] : [url, ...proxies];
}

export interface DownloadOptions extends Routing {
  signal?: RuntimeSignal;
  attemptMs?: number;
  totalMs?: number;
}

// The host owns sockets, timers and verification. A failed verification retries the next source.
export async function download<T>(url: string, attempt: (source: string, timeoutMs: number) => Promise<T>,
  options: DownloadOptions = {}, now: () => number = Date.now): Promise<T> {
  const { signal, attemptMs = 3000, totalMs = 15000 } = options;
  if (![attemptMs, totalMs].every(ms => Number.isSafeInteger(ms) && ms > 0 && ms <= 2147483647)) {
    throw Error('github-invalid-timeout');
  }
  const deadline = now() + totalMs;
  for (const source of sources(url, options)) {
    if (signal?.aborted) throw Error('github-cancelled');
    const start = now();
    if (start >= deadline) break;
    const attemptDeadline = Math.min(deadline, start + attemptMs);
    try {
      const result = await attempt(source, attemptDeadline - start);
      if (!signal?.aborted && now() <= attemptDeadline) return result;
    } catch {
      // Transport errors may contain private redirect parameters.
    }
    if (signal?.aborted) throw Error('github-cancelled');
  }
  throw Error('github-download-failed');
}
