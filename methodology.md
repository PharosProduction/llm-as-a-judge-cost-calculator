# Methodology

The complete rendered methodology is published at `docs/methodology.html`. Version 1.1.0 uses this normalized calculation chain:

- ingested traces = application traces × sampling percentage;
- evaluated traces = ingested traces × evaluation percentage;
- judge calls = evaluated traces × judge calls per evaluated trace;
- judge cost = judge calls × input/output token cost;
- stored scores = evaluated traces × scores per evaluated trace;
- decimal GB = ingested traces × bytes per trace ÷ 1,000,000,000;
- GB-months = decimal GB × retention months;
- monthly total = judge cost + known platform components, only when every required conversion is defensible.

Evaluation applies after sampling. A judge call and a stored score remain different entities. Langfuse paid unit bands are prorated. Fixed retention windows constrain every plan even where retention has no variable charge. Unknown overages and exceeded fixed windows return `not_computable`; Confident AI Free above retained capacity returns `lower_bound`.

Pricing was semantically verified on 2026-08-13. See `data/claims.json`, `data/sources.json`, and `CHANGELOG.md`.
