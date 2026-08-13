# Methodology

The rendered methodology is published at `docs/methodology.html`. The deterministic model uses these core formulas:

- ingested traces = application traces × sampling percentage;
- evaluated traces = ingested traces × evaluation percentage;
- judge cost = evaluated traces × (input-token cost + output-token cost);
- decimal GB = ingested traces × bytes per trace ÷ 1,000,000,000;
- GB-months = GB × retention months.

Evaluation applies after sampling. Langfuse paid unit bands are prorated. Unknown public overage or retention conversions result in `not_computable`, not an inferred price. Confident AI Free above its allowance returns `lower_bound` because excess spans are dropped. Retention changes charges only when a vendor publishes a variable-retention meter.

Pricing was verified 2026-08-13; see `data/sources.json` and `CHANGELOG.md`.
