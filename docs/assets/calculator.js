const GB = 1_000_000_000;

const numericFields = [
  'appTraces',
  'samplingPercent',
  'evaluationPercent',
  'observationsPerTrace',
  'scoresPerEvaluatedTrace',
  'bytesPerIngestedTrace',
  'retentionMonths',
  'judgeInputTokens',
  'judgeOutputTokens',
  'judgeCallsPerEvaluatedTrace',
  'modelInputPrice',
  'modelOutputPrice',
  'seats',
];

const plans = new Set([
  'langsmith-dev',
  'langsmith-plus',
  'langfuse-hobby',
  'langfuse-core',
  'langfuse-pro',
  'braintrust-starter',
  'braintrust-pro',
  'arize-free',
  'arize-pro',
  'confident-free',
  'confident-starter',
  'confident-team',
]);

const money = (value) => Math.round((value + Number.EPSILON) * 1e6) / 1e6;

function invalid(detail) {
  const error = new TypeError(detail);
  error.code = 'INVALID_INPUT';
  throw error;
}

function validate(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid('Input must be an object.');
  for (const field of numericFields) {
    if (typeof input[field] !== 'number' || !Number.isFinite(input[field])) {
      invalid(`${field} must be a finite number.`);
    }
  }
  for (const field of numericFields) {
    if (input[field] < 0) invalid(`${field} cannot be negative.`);
  }
  if (input.samplingPercent > 100 || input.evaluationPercent > 100) {
    invalid('Percentages must be between 0 and 100.');
  }
  if (input.retentionMonths <= 0) invalid('retentionMonths must be greater than zero.');
  if (!Number.isInteger(input.seats) || input.seats < 1) invalid('seats must be a positive integer.');
  if (!plans.has(input.vendorPlan)) invalid('vendorPlan is not supported.');
}

function graduatedLangfuseOverage(units) {
  const bands = [
    [100_000, 1_000_000, 8],
    [1_000_000, 10_000_000, 7],
    [10_000_000, 50_000_000, 6.5],
    [50_000_000, Infinity, 6],
  ];
  return money(bands.reduce((sum, [from, to, rate]) => {
    const quantity = Math.max(0, Math.min(units, to) - from);
    return sum + (quantity / 100_000) * rate;
  }, 0));
}

function platformCost(input, ingestedTraces, evaluatedTraces) {
  const retentionDays = input.retentionMonths * 30;
  const dataGb = (ingestedTraces * input.bytesPerIngestedTrace) / GB;
  const scoreCount = evaluatedTraces * input.scoresPerEvaluatedTrace;
  const langfuseUnits = ingestedTraces * (1 + input.observationsPerTrace) + scoreCount;
  const spans = ingestedTraces * input.observationsPerTrace;
  const gbMonths = dataGb * input.retentionMonths;
  const result = {
    vendorPlan: input.vendorPlan,
    baseFee: 0,
    overage: 0,
    storageOverage: 0,
    retentionCost: 0,
    includedAllowance: '',
    meteredQuantity: 0,
    meterFamily: '',
    assumption: '',
  };

  if (input.vendorPlan.startsWith('langsmith-')) {
    const plus = input.vendorPlan === 'langsmith-plus';
    const included = plus ? 10_000 : 5_000;
    result.baseFee = plus ? 39 * input.seats : 0;
    result.overage = money(Math.max(0, ingestedTraces - included) * 0.005);
    result.includedAllowance = `${included.toLocaleString('en-US')} base traces/month`;
    result.meteredQuantity = ingestedTraces;
    result.meterFamily = 'event count: ingested base traces';
    result.assumption = 'Application traces after sampling map one-to-one to LangSmith base traces.';
    if (retentionDays > 400) {
      result.missing = {
        code: 'RETENTION_LIMIT_EXCEEDED',
        detail: 'LangSmith supports trace retention for up to 400 days.',
      };
    } else if (!plus && input.seats > 1) {
      result.missing = {
        code: 'PLAN_LIMIT_EXCEEDED',
        detail: 'LangSmith Developer publishes a one-seat limit; select Plus to model additional seats.',
      };
    }
    if (retentionDays > 14 && retentionDays <= 400) {
      result.retentionCost = money(ingestedTraces * 0.0025);
    }
    return result;
  }

  if (input.vendorPlan.startsWith('langfuse-')) {
    const hobby = input.vendorPlan === 'langfuse-hobby';
    result.baseFee = hobby ? 0 : input.vendorPlan === 'langfuse-core' ? 29 : 199;
    result.includedAllowance = `${hobby ? '50,000' : '100,000'} units/month`;
    result.meteredQuantity = langfuseUnits;
    result.meterFamily = 'event count: traces + observations + scores';
    result.assumption = hobby
      ? 'Each ingested trace, observation, and judge score is one billing unit.'
      : 'Published graduated unit tiers are prorated for partial 100,000-unit blocks.';
    if (!hobby) result.overage = graduatedLangfuseOverage(langfuseUnits);
    const retentionLimit = hobby ? 30 : input.vendorPlan === 'langfuse-core' ? 90 : 1_095;
    if (retentionDays > retentionLimit) {
      result.missing = {
        code: 'RETENTION_LIMIT_EXCEEDED',
        detail: `Langfuse ${hobby ? 'Hobby' : input.vendorPlan === 'langfuse-core' ? 'Core' : 'Pro'} includes fixed access for up to ${retentionLimit} days.`,
      };
    } else if (hobby && langfuseUnits > 50_000) {
      result.missing = {
        code: 'UNPUBLISHED_OVERAGE_RATE',
        detail: 'Langfuse publishes no Hobby overage conversion above 50,000 units.',
      };
    }
    return result;
  }

  if (input.vendorPlan.startsWith('braintrust-')) {
    const pro = input.vendorPlan === 'braintrust-pro';
    const includedScores = pro ? 50_000 : 10_000;
    const includedGb = pro ? 5 : 1;
    result.baseFee = pro ? 249 : 0;
    result.overage = money((Math.max(0, scoreCount - includedScores) / 1_000) * (pro ? 1.5 : 2.5));
    result.storageOverage = money(Math.max(0, dataGb - includedGb) * (pro ? 3 : 4));
    result.includedAllowance = `${includedScores.toLocaleString('en-US')} scores and ${includedGb} GB processed/month`;
    result.meteredQuantity = scoreCount;
    result.secondaryMeteredQuantity = money(dataGb);
    result.meterFamily = 'event count + data volume: scores and GB processed';
    result.assumption = 'Plan model credits are context only and are not subtracted from the independent judge-token estimate. Retention is priced only where a public conversion exists.';
    if (!pro && retentionDays > 14) {
      result.missing = {
        code: 'RETENTION_LIMIT_EXCEEDED',
        detail: 'Braintrust Starter includes fixed access for up to 14 days.',
      };
    } else if (pro && retentionDays > 180) {
      result.missing = {
        code: 'RETENTION_LIMIT_EXCEEDED',
        detail: 'Braintrust Pro publishes extended retention only up to 180 days.',
      };
    } else if (pro) {
      result.retentionCost = money(dataGb * Math.max(0, input.retentionMonths - 1) * 0.5);
    }
    return result;
  }

  if (input.vendorPlan.startsWith('arize-')) {
    const pro = input.vendorPlan === 'arize-pro';
    const includedSpans = pro ? 50_000 : 25_000;
    const includedGb = pro ? 10 : 1;
    result.baseFee = pro ? 50 : 0;
    result.includedAllowance = `${includedSpans.toLocaleString('en-US')} spans and ${includedGb} GB/month`;
    result.meteredQuantity = spans;
    result.secondaryMeteredQuantity = money(dataGb);
    result.meterFamily = 'event count + data volume: spans and GB';
    result.assumption = 'Observations per ingested trace are treated as spans; bytes per trace are treated as ingested data.';
    if (pro) {
      result.overage = money(Math.max(0, spans - includedSpans) * 0.0008);
      result.storageOverage = money(Math.max(0, dataGb - includedGb) * 3);
    }
    const retentionLimit = pro ? 30 : 15;
    if (retentionDays > retentionLimit) {
      result.missing = {
        code: 'RETENTION_LIMIT_EXCEEDED',
        detail: `Arize ${pro ? 'Pro' : 'Free'} includes fixed access for up to ${retentionLimit} days.`,
      };
    } else if (!pro && (spans > includedSpans || dataGb > includedGb)) {
      const exceeded = [spans > includedSpans ? 'span' : '', dataGb > includedGb ? 'GB' : ''].filter(Boolean).join(' and ');
      result.missing = {
        code: 'UNPUBLISHED_OVERAGE_RATE',
        detail: `Arize publishes no public ${exceeded} overage conversion for this plan.`,
      };
    }
    return result;
  }

  const allowance = input.vendorPlan === 'confident-free' ? 1 : input.vendorPlan === 'confident-starter' ? 5 : 75;
  result.baseFee = input.vendorPlan === 'confident-free' ? 0 : input.vendorPlan === 'confident-starter' ? 200 : 2_000;
  result.includedAllowance = `${allowance} GB-month${allowance === 1 ? '' : 's'}/month`;
  result.meteredQuantity = money(gbMonths);
  result.meterFamily = 'volume-time: GB-months';
  result.assumption = input.vendorPlan === 'confident-free'
    ? 'The Free plan drops excess spans, so cost reflects only retained usage and is a lower bound.'
    : 'Bytes per ingested trace × retention months converts the workload to GB-months.';
  if (input.vendorPlan === 'confident-free' && gbMonths > allowance) result.lowerBound = true;
  if (input.vendorPlan !== 'confident-free') result.overage = money(Math.max(0, gbMonths - allowance));
  return result;
}

export function calculate(input) {
  validate(input);
  const ingestedTraces = input.appTraces * (input.samplingPercent / 100);
  const evaluatedTraces = ingestedTraces * (input.evaluationPercent / 100);
  const judgeCalls = evaluatedTraces * input.judgeCallsPerEvaluatedTrace;
  const judgeCost = money(judgeCalls * (
    (input.judgeInputTokens * input.modelInputPrice) +
    (input.judgeOutputTokens * input.modelOutputPrice)
  ) / 1_000_000);
  const platform = platformCost(input, ingestedTraces, evaluatedTraces);
  const state = platform.missing ? 'not_computable' : platform.lowerBound ? 'lower_bound' : 'exact';
  const platformCostTotal = money(platform.baseFee + platform.overage + platform.storageOverage + platform.retentionCost);
  const totalCost = state === 'not_computable' ? null : money(judgeCost + platformCostTotal);
  return {
    state,
    ingestedTraces,
    evaluatedTraces,
    judgeCalls,
    judgeCost,
    platformCost: platformCostTotal,
    totalCost,
    costPerThousandAppTraces: totalCost === null || input.appTraces === 0
      ? null
      : money(totalCost / (input.appTraces / 1_000)),
    platform,
    missing: platform.missing ?? null,
    assumptions: [
      'All figures are monthly USD estimates before tax.',
      'One decimal GB equals 1,000,000,000 bytes.',
      'Evaluation percentage applies after trace sampling.',
      platform.assumption,
    ],
    pricingVerifiedAt: '2026-08-13',
  };
}

export function serializeState(input) {
  validate(input);
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(input)) params.set(key, String(value));
  return params.toString();
}

export function parseState(value) {
  const params = new URLSearchParams(value.startsWith('?') ? value.slice(1) : value);
  const parsed = {};
  for (const field of numericFields) {
    const raw = params.get(field);
    parsed[field] = raw === null && field === 'judgeCallsPerEvaluatedTrace' ? 1 : Number(raw);
  }
  parsed.vendorPlan = params.get('vendorPlan');
  validate(parsed);
  return parsed;
}

export function exportJson(input, result = calculate(input)) {
  return JSON.stringify({ input, ...result }, null, 2);
}

function csvCell(value) {
  const string = typeof value === 'object' ? JSON.stringify(value) : String(value ?? '');
  return /[",\n]/.test(string) ? `"${string.replaceAll('"', '""')}"` : string;
}

export function exportCsv(input, result = calculate(input)) {
  const rows = [['section', 'key', 'value']];
  for (const [key, value] of Object.entries(input)) rows.push(['input', key, value]);
  for (const key of ['state', 'ingestedTraces', 'evaluatedTraces', 'judgeCalls', 'judgeCost', 'platformCost', 'totalCost', 'costPerThousandAppTraces']) {
    rows.push(['result', key, result[key]]);
  }
  return `${rows.map((row) => row.map(csvCell).join(',')).join('\n')}\n`;
}
