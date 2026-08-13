import { calculate, exportCsv, exportJson, parseState, serializeState } from './calculator.js';

const form = document.querySelector('#cost-form');
const results = document.querySelector('#results');
const badge = document.querySelector('#state-badge');
const status = document.querySelector('#action-status');
const numericNames = [
  'appTraces', 'samplingPercent', 'evaluationPercent', 'observationsPerTrace',
  'scoresPerEvaluatedTrace', 'bytesPerIngestedTrace', 'retentionMonths',
  'judgeInputTokens', 'judgeOutputTokens', 'judgeCallsPerEvaluatedTrace',
  'modelInputPrice', 'modelOutputPrice', 'seats',
];
let current;

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const quantity = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const numericData = (value, formatted = quantity.format(value)) => `<data value="${escape(value)}">${formatted}</data>`;

function readInput() {
  const data = Object.fromEntries(new FormData(form));
  for (const name of numericNames) data[name] = Number(data[name]);
  return data;
}

function writeInput(input) {
  for (const [key, value] of Object.entries(input)) {
    if (form.elements.namedItem(key)) form.elements.namedItem(key).value = value;
  }
}

function render() {
  try {
    const input = readInput();
    const result = calculate(input);
    current = { input, result };
    badge.textContent = result.state
      .replaceAll('_', ' ')
      .replace(/\b\w/g, (character) => character.toUpperCase());
    badge.className = `state-badge ${result.state}`;
    const total = result.totalCost === null
      ? '<output id="estimated-total" class="total-value unknown">Not computable</output>'
      : `<output id="estimated-total" class="total-value">${numericData(result.totalCost, usd.format(result.totalCost))}</output>`;
    const perThousand = result.costPerThousandAppTraces === null ? 'Withheld when total is unknown' : `${usd.format(result.costPerThousandAppTraces)} per 1K app traces`;
    const missing = result.missing ? `<p class="warning"><strong>${escape(result.missing.code)}</strong><br>${escape(result.missing.detail)}</p>` : '';
    results.innerHTML = `
      <span class="total-label">Estimated monthly total</span>${total}<p class="per-thousand">${perThousand}</p>
      <dl class="breakdown">
        <div><dt>Ingested traces</dt><dd>${numericData(result.ingestedTraces)}</dd></div>
        <div><dt>Evaluated traces</dt><dd>${numericData(result.evaluatedTraces)}</dd></div>
        <div><dt>Judge calls</dt><dd>${numericData(result.judgeCalls)}</dd></div>
        <div><dt>Judge model</dt><dd>${numericData(result.judgeCost, usd.format(result.judgeCost))}</dd></div>
        <div><dt>Plan fee</dt><dd>${numericData(result.platform.baseFee, usd.format(result.platform.baseFee))}</dd></div>
        <div><dt>Usage overage</dt><dd>${numericData(result.platform.overage, usd.format(result.platform.overage))}</dd></div>
        <div><dt>Data overage</dt><dd>${numericData(result.platform.storageOverage, usd.format(result.platform.storageOverage))}</dd></div>
        <div><dt>Extended retention</dt><dd>${numericData(result.platform.retentionCost, usd.format(result.platform.retentionCost))}</dd></div>
        <div><dt>Platform subtotal</dt><dd>${numericData(result.platformCost, usd.format(result.platformCost))}</dd></div>
      </dl>
      <div class="meter-note"><strong>${escape(result.platform.meterFamily)}</strong>${escape(result.platform.includedAllowance)} included<br>Metered: ${quantity.format(result.platform.meteredQuantity)}${result.platform.secondaryMeteredQuantity === undefined ? '' : ` · ${quantity.format(result.platform.secondaryMeteredQuantity)} GB`}</div>
      ${missing}<ul class="assumptions">${result.assumptions.map((item) => `<li>${escape(item)}</li>`).join('')}</ul>`;
    const query = serializeState(input);
    history.replaceState(null, '', `${location.pathname}?${query}`);
  } catch (error) {
    current = null;
    badge.textContent = 'Invalid input';
    badge.className = 'state-badge not_computable';
    results.innerHTML = `<p class="warning"><strong>${escape(error.code ?? 'ERROR')}</strong><br>${escape(error.message)}</p>`;
  }
}

function download(name, type, content) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type }));
  link.download = name;
  link.click();
  URL.revokeObjectURL(link.href);
  status.textContent = `${name} downloaded.`;
}

form.addEventListener('input', render);
for (const button of document.querySelectorAll('[data-preset]')) {
  button.addEventListener('click', () => { form.elements.appTraces.value = button.dataset.preset; render(); });
}
document.querySelector('#confident-preset').addEventListener('click', () => { form.elements.bytesPerIngestedTrace.value = 10_000; render(); });
document.querySelector('#copy-link').addEventListener('click', async () => {
  if (!current) return;
  const url = `${location.origin}${location.pathname}?${serializeState(current.input)}`;
  try { await navigator.clipboard.writeText(url); status.textContent = 'Share link copied.'; }
  catch { status.textContent = 'Clipboard unavailable; copy the URL from the address bar.'; }
});
document.querySelector('#export-json').addEventListener('click', () => current && download('judge-cost-estimate.json', 'application/json', exportJson(current.input, current.result)));
document.querySelector('#export-csv').addEventListener('click', () => current && download('judge-cost-estimate.csv', 'text/csv', exportCsv(current.input, current.result)));

if (location.search.length > 1) {
  try { writeInput(parseState(location.search)); } catch { status.textContent = 'Invalid URL state ignored; defaults restored.'; }
}
render();
