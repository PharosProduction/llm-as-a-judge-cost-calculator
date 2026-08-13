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
  judgeCallsPerEvaluatedTrace: 1,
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

test('judge calls per evaluated trace scale model cost and survive state exports', () => {
  const doubled = run({ judgeCallsPerEvaluatedTrace: 2 });
  assert.equal(doubled.judgeCalls, 20_000);
  assert.equal(doubled.judgeCost, 90);

  const input = { ...baseline, judgeCallsPerEvaluatedTrace: 3 };
  assert.deepEqual(parseState(serializeState(input)), input);
  assert.equal(JSON.parse(exportJson(input)).input.judgeCallsPerEvaluatedTrace, 3);
  assert.match(exportCsv(input), /input,judgeCallsPerEvaluatedTrace,3/);

  const legacyParams = new URLSearchParams(serializeState(baseline));
  legacyParams.delete('judgeCallsPerEvaluatedTrace');
  assert.equal(parseState(legacyParams.toString()).judgeCallsPerEvaluatedTrace, 1);
});

test('LangSmith uses base-trace allowances, per-trace overage, and Plus seats', () => {
  const dev = run({ appTraces: 10_000 });
  assert.equal(dev.platform.baseFee, 0);
  assert.equal(dev.platform.overage, 25);
  assert.equal(dev.platform.retentionCost, 25);
  assert.equal(dev.state, 'exact');

  const plus = run({ appTraces: 20_000, vendorPlan: 'langsmith-plus', seats: 3 });
  assert.equal(plus.platform.baseFee, 117);
  assert.equal(plus.platform.overage, 50);
  const devSeats = run({ vendorPlan: 'langsmith-dev', seats: 2 });
  assert.equal(devSeats.state, 'not_computable');
  assert.equal(devSeats.missing.code, 'PLAN_LIMIT_EXCEEDED');
});

test('retention is priced or constrained for every supported platform', () => {
  const langsmithBase = run({ retentionMonths: 14 / 30 });
  assert.equal(langsmithBase.platform.retentionCost, 0);
  const langsmithTooLong = run({ retentionMonths: 401 / 30 });
  assert.equal(langsmithTooLong.state, 'not_computable');
  assert.equal(langsmithTooLong.missing.code, 'RETENTION_LIMIT_EXCEEDED');

  assert.equal(run({ vendorPlan: 'langfuse-hobby', retentionMonths: 1.1 }).state, 'not_computable');
  assert.equal(run({ vendorPlan: 'langfuse-core', retentionMonths: 3.1 }).state, 'not_computable');
  assert.equal(run({ vendorPlan: 'langfuse-pro', retentionMonths: 36 }).state, 'exact');

  assert.equal(run({ vendorPlan: 'braintrust-starter', retentionMonths: 14 / 30 }).state, 'exact');
  assert.equal(run({ vendorPlan: 'braintrust-starter', retentionMonths: 1 }).state, 'not_computable');

  assert.equal(run({ vendorPlan: 'arize-free', retentionMonths: 0.5 }).state, 'exact');
  assert.equal(run({ vendorPlan: 'arize-free', retentionMonths: 0.6 }).state, 'not_computable');
  assert.equal(run({ vendorPlan: 'arize-pro', retentionMonths: 1 }).state, 'exact');
  assert.equal(run({ vendorPlan: 'arize-pro', retentionMonths: 1.1 }).state, 'not_computable');

  const knownLangfuse = run({ vendorPlan: 'langfuse-core', appTraces: 1_000_000, evaluationPercent: 10, retentionMonths: 3.1 });
  assert.equal(knownLangfuse.state, 'not_computable');
  assert.equal(knownLangfuse.platform.overage, 219);
  const knownArize = run({ vendorPlan: 'arize-pro', appTraces: 30_000, retentionMonths: 1.1 });
  assert.equal(knownArize.state, 'not_computable');
  assert.equal(knownArize.platform.overage, 8);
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
  assert.equal(unsupported.missing.code, 'RETENTION_LIMIT_EXCEEDED');
  const tooLong = run({ vendorPlan: 'braintrust-pro', retentionMonths: 6.1 });
  assert.equal(tooLong.state, 'not_computable');
  assert.equal(tooLong.missing.code, 'RETENTION_LIMIT_EXCEEDED');

  const starterData = run({ vendorPlan: 'braintrust-starter', evaluationPercent: 0, appTraces: 2_000, bytesPerIngestedTrace: 1_000_000 });
  assert.equal(starterData.platform.storageOverage, 4);
  const proData = run({ vendorPlan: 'braintrust-pro', evaluationPercent: 0, appTraces: 10_000, bytesPerIngestedTrace: 1_000_000 });
  assert.equal(proData.platform.storageOverage, 15);
});

test('Arize Free withholds unknown overages while Pro prices published span and GB overages', () => {
  assert.equal(run({ vendorPlan: 'arize-free', appTraces: 10_000, retentionMonths: 0.5 }).state, 'exact');
  const spans = run({ vendorPlan: 'arize-free', appTraces: 20_000, retentionMonths: 0.5 });
  assert.equal(spans.state, 'not_computable');
  assert.equal(spans.missing.code, 'UNPUBLISHED_OVERAGE_RATE');
  const proSpans = run({ vendorPlan: 'arize-pro', appTraces: 30_000 });
  assert.equal(proSpans.platform.overage, 8);
  assert.equal(proSpans.state, 'exact');
  const proData = run({ vendorPlan: 'arize-pro', evaluationPercent: 0, observationsPerTrace: 0, appTraces: 10_000, bytesPerIngestedTrace: 2_000_000 });
  assert.equal(proData.platform.storageOverage, 30);
  assert.equal(proData.state, 'exact');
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

test('public pages expose citation-ready native semantics and two semantic Pharos links', async () => {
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
  assert.match(index, /<link rel="icon" href="favicon\.svg" type="image\/svg\+xml">/);
  assert.match(index, /application\/ld\+json/);
  assert.match(index, /aria-live="polite"/);
  assert.match(index, /<dfn>LLM-as-a-judge<\/dfn>/);
  assert.match(index, /<nav[^>]+aria-label="On this page"/);
  assert.match(index, /<dl[^>]+class="[^"]*fact-pack/);
  assert.match(index, /<section[^>]+class="[^"]*result-panel/);
  assert.match(index, /<output[^>]+id="estimated-total"/);
  assert.match(index, /<section[^>]+id="cost-formula"/);
  assert.match(index, /<section[^>]+id="vendor-meters"/);
  assert.match(index, /<section[^>]+id="worked-scenarios"/);
  assert.match(index, /<section[^>]+id="limitations"/);
  assert.match(index, /<section[^>]+id="glossary"/);
  assert.match(index, /<table[^>]+id="vendor-comparison"[\s\S]*?<caption>/);
  assert.match(index, /<table[^>]+id="scenario-table"[\s\S]*?<caption>/);
  assert.match(index, /<time datetime="2026-08-13">/);
  assert.match(methodology, /<main[^>]*>[\s\S]*?<article/);
  assert.match(methodology, /<table[^>]+id="claim-ledger"[\s\S]*?<caption>/);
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

test('structured data is a connected, honest entity graph', async () => {
  const root = new URL('../docs/', import.meta.url);
  const [index, methodology] = await Promise.all([
    readFile(new URL('index.html', root), 'utf8'),
    readFile(new URL('methodology.html', root), 'utf8'),
  ]);
  const documents = [...`${index}\n${methodology}`.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map((match) => JSON.parse(match[1]));
  const entities = documents.flatMap((document) => document['@graph'] ?? [document]);
  const types = new Set(entities.flatMap((entity) => Array.isArray(entity['@type']) ? entity['@type'] : [entity['@type']]));
  for (const type of ['Organization', 'WebPage', 'WebApplication', 'Dataset', 'SoftwareSourceCode', 'TechArticle']) {
    assert.ok(types.has(type), `missing ${type} structured-data entity`);
  }
  assert.ok(entities.some((entity) => entity['@type'] === 'WebApplication' && entity.author && entity.publisher && entity.softwareVersion && entity.codeRepository));
  assert.ok(entities.every((entity) => entity.reviewer === undefined), 'must not manufacture an independent reviewer');
});

test('visible trust notes disclose ownership, verification boundary, corrections, and AI assistance', async () => {
  const combined = await Promise.all([
    readFile(new URL('../docs/index.html', import.meta.url), 'utf8'),
    readFile(new URL('../docs/methodology.html', import.meta.url), 'utf8'),
  ]).then((pages) => pages.join('\n'));
  assert.match(combined, /Maintained by Dmytro Nasyrov/i);
  assert.match(combined, /AI-assisted/i);
  assert.match(combined, /independent external review is not claimed/i);
  assert.match(combined, /reachability[^.]*does not verify[^.]*pricing/i);
  assert.match(combined, /correction and update policy/i);
});

test('dated registries and static release files are present', async () => {
  const repo = new URL('../', import.meta.url);
  const vendors = JSON.parse(await readFile(new URL('data/vendors.json', repo), 'utf8'));
  const models = JSON.parse(await readFile(new URL('data/models.json', repo), 'utf8'));
  const sources = JSON.parse(await readFile(new URL('data/sources.json', repo), 'utf8'));
  const claims = JSON.parse(await readFile(new URL('data/claims.json', repo), 'utf8'));
  assert.equal(vendors.verifiedAt, '2026-08-13');
  assert.equal(models.models[0].inputUsdPerMillionTokens, 2);
  assert.equal(models.models[0].outputUsdPerMillionTokens, 10);
  assert.equal(vendors.vendors.find((vendor) => vendor.vendor === 'Braintrust').plans[0].included.retentionDays, 14);
  assert.ok(models.models.every((model) => model.sourceIds?.length));
  assert.ok(vendors.vendors.every((vendor) => vendor.sourceIds?.length));
  assert.ok(sources.sources.every((source) => source.retrievedAt && source.semanticallyVerifiedAt));
  const sourceIds = new Set(sources.sources.map((source) => source.id));
  assert.ok(claims.claims.length >= 12);
  assert.ok(claims.claims.every((claim) => claim.id && claim.statement && claim.sourceIds.every((id) => sourceIds.has(id))));
  for (const name of ['models.json', 'vendors.json', 'sources.json', 'claims.json', 'pricing.schema.json']) {
    const [rootCopy, docsCopy] = await Promise.all([
      readFile(new URL(`data/${name}`, repo), 'utf8'),
      readFile(new URL(`docs/data/${name}`, repo), 'utf8'),
    ]);
    assert.deepEqual(JSON.parse(docsCopy), JSON.parse(rootCopy), `${name} publishable mirror drifted`);
  }
  for (const path of [
    'docs/.nojekyll', 'docs/404.html', 'docs/favicon.svg', 'docs/og-image.svg', 'docs/og-image.png', 'docs/methodology.html',
    'docs/robots.txt', 'docs/sitemap.xml', 'data/pricing.schema.json', 'data/claims.json', 'README.md',
    'LICENSE', 'DATA-LICENSE.md', 'CHANGELOG.md', 'package.json',
    '.github/workflows/test.yml',
  ]) {
    await assert.doesNotReject(readFile(new URL(path, repo)));
  }
});
