import { expect, test } from 'bun:test';
import { githubDistribution as github } from '../src/index';

const asset = 'https://github.com/example/app/releases/latest/download/registry.json';
const prefix = 'https://mirror.example/gh/';

test('public downloads default to direct first, with deduplicated configurable fallbacks', () => {
  expect(github.sources(asset)).toEqual([asset, ...github.proxyPrefixes.map(item => item + asset)]);
  expect(github.sources(asset, { prefixes: [] })).toEqual([asset]);
  expect(github.sources(asset, { proxyFirst: true, prefixes: [prefix.slice(0, -1), prefix] })).toEqual([prefix + asset, asset]);
  expect(github.sources(asset.replace('latest/download', 'download/v1.0'))[0]).toContain('download/v1.0');
  expect(github.sources('https://raw.githubusercontent.com/example/project/main/path/list.json').length).toBeGreaterThan(1);
  for (const url of [asset + '?token=example', asset + '#test', asset.replace('github.com', 'github.com.example'),
    asset.replace('github.com', 'user@github.com'), asset.replace('/app/', '/../'), asset.replace('https:', 'http:')]) {
    expect(() => github.sources(url)).toThrow('github-invalid-file-url');
  }
  expect(() => github.sources(asset, { prefixes: ['https://evil.example/?key='] })).toThrow('github-invalid-proxy-prefix');
});

test('attempts share one deadline and cancellation stops retries', async () => {
  let now = 0;
  const timeouts: number[] = [];
  await expect(github.download(asset, async (_, timeout) => {
    timeouts.push(timeout);
    now += timeout;
    throw Error('timeout');
  }, { attemptMs: 3, totalMs: 5 }, () => now)).rejects.toThrow('github-download-failed');
  expect(timeouts).toEqual([3, 2]);
  const result = await github.download(asset, async source => {
    if (source === asset) now += 4;
    return source;
  }, { prefixes: [prefix], attemptMs: 3, totalMs: 5 }, () => now);
  expect(result).toBe(prefix + asset);
  const controller = new AbortController();
  let attempts = 0;
  await expect(github.download(asset, async () => {
    attempts++;
    controller.abort();
  }, { signal: controller.signal })).rejects.toThrow('github-cancelled');
  expect(attempts).toBe(1);
});
