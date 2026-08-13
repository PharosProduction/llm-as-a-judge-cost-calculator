import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import {
  calculate,
  exportCsv,
  exportJson,
  parseState,
  serializeState,
} from '../docs/assets/calculator.js';

const baseline = {
  appTraces: 10_000,
  samplingPercent: 100,
  evaluationPercent: 100,
  observationsPerTrace: 2,
  scoresPerEvaluatedTrace: 1,
  bytesPerIngestedTrace: 10_000,
  retentionMonths: 1,
  judgeInputTokens: 1_500,
  judgeOutputTokens: 150,
  modelInputPrice: 2,
  modelOutputPrice: 10,
  vendorPlan: 'langsmith-dev',
  seats: 1,
};

const run = (changes = {}) => calculate({ ...baseline, ...changes });

test('judge reference cases are $45, $450, and $4,500', () => {
  assert.equal(run().judgeCost, 45);
  assert.equal(run({ appTraces: 100_000 }).judgeCost, 450);
  assert.equal(run({ appTraces: 1_000_000 }).judgeCost, 4_500);
});

test('sampling and evaluation produce separate ingested and evaluated counts', () => {
  const result = run({ appTraces: 100_000, samplingPercent: 25, evaluationPercent: 20 });
  assert.equal(result.ingestedTraces, 25_000);
  assert.equal(result.evaluatedTraces, 5_000);
  assert.equal(result.judgeCost, 22.5);
});

test('LangSmith uses base-trace allowances, per-trace overage, and Plus seats', () => {
  const dev = run({ appTraces: 10_000 });
  assert.equal(dev.platform.baseFee, 0);
  assert.equal(dev.platform.overage, 25);
  assert.equal(dev.state, 'exact');

  const plus = run({ appTraces: 20_000, vendorPlan: 'langsmith-plus', seats: 3 });
  assert.equal(plus.platform.baseFee, 117);
  assert.equal(plus.platform.overage, 50);
  const devSeats = run({ vendorPlan: 'langsmith-dev', seats: 2 });
  assert.equal(devSeats.state, 'not_computable');
  assert.equal(devSeats.missing.code, 'PLAN_LIMIT_EXCEEDED');
});

test('Langfuse meters traces + observations + scores and prorates graduated tiers', () => {
  const result = run({
    appTraces: 1_000_000,
    evaluationPercent: 10,
    observationsPerTrace: 2,
    scoresPerEvaluatedTrace: 1,
    vendorPlan: 'langfuse-core',
  });
  assert.equal(result.platform.meteredQuantity, 3_100_000);
  assert.equal(result.platform.baseFee, 29);
  assert.equal(result.platform.overage, 219);
  assert.match(result.platform.assumption, /prorat/i);
  const unitsOnly = { evaluationPercent: 0, observationsPerTrace: 0, scoresPerEvaluatedTrace: 0, vendorPlan: 'langfuse-core' };
  assert.equal(run({ ...unitsOnly, appTraces: 1_000_000 }).platform.overage, 72);
  assert.equal(run({ ...unitsOnly, appTraces: 10_000_000 }).platform.overage, 702);
  assert.equal(run({ ...unitsOnly, appTraces: 50_000_000 }).platform.overage, 3_302);
  assert.equal(run({ ...unitsOnly, appTraces: 60_000_000 }).platform.overage, 3_902);
  assert.equal(run({ ...unitsOnly, vendorPlan: 'langfuse-pro' }).platform.baseFee, 199);
});

test('Langfuse Hobby is not computable above its allowance', () => {
  const result = run({ vendorPlan: 'langfuse-hobby', appTraces: 20_000 });
  assert.equal(result.platform.meteredQuantity, 80_000);
  assert.equal(result.state, 'not_computable');
  assert.equal(result.missing.code, 'UNPUBLISHED_OVERAGE_RATE');
});

test('Braintrust prices score and GB overages without subtracting model credits', () => {
  const starter = run({ appTraces: 20_000, vendorPlan: 'braintrust-starter' });
  assert.equal(starter.platform.baseFee, 0);
  assert.equal(starter.platform.overage, 25);
  assert.equal(starter.platform.storageOverage, 0);
  assert.match(starter.platform.assumption, /credits.*not subtracted/i);

  const pro = run({ appTraces: 100_000, vendorPlan: 'braintrust-pro' });
  assert.equal(pro.platform.baseFee, 249);
  assert.equal(pro.platform.overage, 75);

  const retained = run({ appTraces: 100_000, vendorPlan: 'braintrust-pro', retentionMonths: 3 });
  assert.equal(retained.platform.retentionCost, 1);
  assert.equal(retained.platformCost, 325);
  const unsupported = run({ vendorPlan: 'braintrust-starter', retentionMonths: 2 });
  assert.equal(unsupported.state, 'not_computable');
  assert.equal(unsupported.missing.code, 'UNPUBLISHED_RETENTION_RATE');
  const tooLong = run({ vendorPlan: 'braintrust-pro', retentionMonths: 6.1 });
  assert.equal(tooLong.state, 'not_computable');
  assert.equal(tooLong.missing.code, 'RETENTION_LIMIT_EXCEEDED');

  const starterData = run({ vendorPlan: 'braintrust-starter', evaluationPercent: 0, appTraces: 2_000, bytesPerIngestedTrace: 1_000_000 });
  assert.equal(starterData.platform.storageOverage, 4);
  const proData = run({ vendorPlan: 'braintrust-pro', evaluationPercent: 0, appTraces: 10_000, bytesPerIngestedTrace: 1_000_000 });
  assert.equal(proData.platform.storageOverage, 15);
});

test('Arize becomes not computable when either published allowance is exceeded', () => {
  assert.equal(run({ vendorPlan: 'arize-free', appTraces: 10_000 }).state, 'exact');
  const spans = run({ vendorPlan: 'arize-free', appTraces: 20_000 });
  assert.equal(spans.state, 'not_computable');
  assert.equal(spans.missing.code, 'UNPUBLISHED_OVERAGE_RATE');
  const data = run({ vendorPlan: 'arize-pro', appTraces: 10_000, bytesPerIngestedTrace: 2_000_000 });
  assert.equal(data.state, 'not_computable');
  assert.match(data.missing.detail, /GB/i);
});

test('Confident paid plans meter GB-month and Free is a lower bound when data is dropped', () => {
  const starter = run({
    vendorPlan: 'confident-starter',
    appTraces: 100_000,
    bytesPerIngestedTrace: 10_000,
    retentionMonths: 10,
  });
  assert.equal(starter.platform.baseFee, 200);
  assert.equal(starter.platform.overage, 5);
  const team = run({
    vendorPlan: 'confident-team',
    appTraces: 1_000_000,
    bytesPerIngestedTrace: 10_000,
    retentionMonths: 10,
  });
  assert.equal(team.platform.baseFee, 2_000);
  assert.equal(team.platform.overage, 25);
  const free = run({
    vendorPlan: 'confident-free',
    appTraces: 200_000,
    bytesPerIngestedTrace: 10_000,
  });
  assert.equal(free.state, 'lower_bound');
  assert.match(free.platform.assumption, /drops excess/i);
});

test('all numeric inputs and vendor plans are validated at the pure boundary', () => {
  for (const changes of [
    { appTraces: -1 },
    { samplingPercent: 101 },
    { evaluationPercent: Number.NaN },
    { observationsPerTrace: '2' },
    { retentionMonths: 0 },
    { seats: 0 },
    { vendorPlan: 'made-up-plan' },
  ]) {
    assert.throws(() => run(changes), (error) => error.code === 'INVALID_INPUT');
  }
});

test('URL state round-trips and exports contain the explicit result state', () => {
  const input = { ...baseline, vendorPlan: 'braintrust-pro', appTraces: 123_456 };
  assert.deepEqual(parseState(serializeState(input)), input);
  const result = calculate(input);
  assert.equal(JSON.parse(exportJson(input, result)).state, 'exact');
  assert.match(exportCsv(input, result), /^section,key,value\n/);
  assert.match(exportCsv(input, result), /result,state,exact/);
});

test('public pages expose crawlable metadata, matching structured data, and two semantic Pharos links', async () => {
  const root = new URL('../docs/', import.meta.url);
  const [index, methodology, robots, sitemap] = await Promise.all([
    readFile(new URL('index.html', root), 'utf8'),
    readFile(new URL('methodology.html', root), 'utf8'),
    readFile(new URL('robots.txt', root), 'utf8'),
    readFile(new URL('sitemap.xml', root), 'utf8'),
  ]);
  const canonical = 'https://pharosproduction.github.io/llm-as-a-judge-cost-calculator/';
  assert.match(index, new RegExp(`<link rel="canonical" href="${canonical}"`));
  assert.match(index, /<meta property="og:image" content="https:\/\/pharosproduction\.github\.io\/llm-as-a-judge-cost-calculator\/og-image\.png">/);
  assert.match(index, /<meta property="og:image:width" content="1200">/);
  assert.match(index, /<meta property="og:image:height" content="630">/);
  assert.match(index, /<meta name="twitter:image" content="https:\/\/pharosproduction\.github\.io\/llm-as-a-judge-cost-calculator\/og-image\.png">/);
  assert.match(index, /application\/ld\+json/);
  assert.match(index, /aria-live="polite"/);
  assert.match(index, /10K/);
  assert.match(index, /100K/);
  assert.match(index, /1M/);
  assert.match(robots, /Allow: \/\s/);
  assert.match(robots, /Sitemap: https:\/\/pharosproduction\.github\.io\/llm-as-a-judge-cost-calculator\/sitemap\.xml/);
  assert.match(sitemap, new RegExp(`<loc>${canonical}</loc>`));
  const combined = `${index}\n${methodology}`;
  const pharosLinks = combined.match(/<a href="https:\/\/pharosproduction\.com(?:\/[^\"]*)?"[^>]*>[^<]+<\/a>/g) ?? [];
  assert.equal(pharosLinks.length, 2);
  assert.ok(pharosLinks.includes('<a href="https://pharosproduction.com">custom software and AI product engineering</a>'));
  assert.ok(pharosLinks.includes('<a href="https://pharosproduction.com/insights/engineering/llm-observability-cost/">Pharos Production engineering analysis of LLM observability cost</a>'));
  assert.ok(pharosLinks.every((link) => !/rel="[^"]*(?:nofollow|sponsored|ugc)/i.test(link)));
});

test('dated registries and static release files are present', async () => {
  const repo = new URL('../', import.meta.url);
  const vendors = JSON.parse(await readFile(new URL('data/vendors.json', repo), 'utf8'));
  const models = JSON.parse(await readFile(new URL('data/models.json', repo), 'utf8'));
  const sources = JSON.parse(await readFile(new URL('data/sources.json', repo), 'utf8'));
  assert.equal(vendors.verifiedAt, '2026-08-13');
  assert.equal(models.models[0].inputUsdPerMillionTokens, 2);
  assert.equal(models.models[0].outputUsdPerMillionTokens, 10);
  assert.ok(sources.sources.every((source) => source.retrievedAt && source.lastVerifiedAt));
  for (const path of [
    'docs/.nojekyll', 'docs/404.html', 'docs/og-image.svg', 'docs/og-image.png', 'docs/methodology.html',
    'docs/robots.txt', 'docs/sitemap.xml', 'data/pricing.schema.json', 'README.md',
    'LICENSE', 'DATA-LICENSE.md', 'CHANGELOG.md', 'package.json',
    '.github/workflows/test.yml',
  ]) {
    await assert.doesNotReject(readFile(new URL(path, repo)));
  }
});
