import { readFile } from 'node:fs/promises';

const TIMEOUT_MS = 12_000;
const MAX_SOURCES = 12;
const registry = JSON.parse(await readFile(new URL('../data/sources.json', import.meta.url), 'utf8'));

if (!Array.isArray(registry.sources) || registry.sources.length > MAX_SOURCES) {
  throw new Error(`Expected at most ${MAX_SOURCES} registry sources.`);
}

async function check(source) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let response = await fetch(source.url, {
      method: 'HEAD',
      redirect: 'follow',
      signal: controller.signal,
      headers: { 'user-agent': 'PharosPricingSourceCheck/1.0 (+https://pharosproduction.github.io/llm-as-a-judge-cost-calculator/)' },
    });
    if (response.status === 405 || response.status === 403) {
      response = await fetch(source.url, {
        method: 'GET',
        redirect: 'follow',
        signal: controller.signal,
        headers: { range: 'bytes=0-1023', 'user-agent': 'PharosPricingSourceCheck/1.0 (+https://pharosproduction.github.io/llm-as-a-judge-cost-calculator/)' },
      });
    }
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return `${source.id}: reachable (${response.status})`;
  } finally {
    clearTimeout(timer);
  }
}

const settled = await Promise.allSettled(registry.sources.map(check));
let failed = false;
for (let index = 0; index < settled.length; index += 1) {
  const result = settled[index];
  if (result.status === 'fulfilled') console.log(result.value);
  else {
    failed = true;
    console.error(`${registry.sources[index].id}: unreachable (${result.reason?.message ?? result.reason})`);
  }
}
console.log('Reachability only: this check does not detect semantic pricing changes and does not modify the registry.');
if (failed) process.exitCode = 1;
