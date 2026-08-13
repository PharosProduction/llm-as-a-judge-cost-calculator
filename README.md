# LLM-as-a-Judge Cost Calculator

A dependency-free browser calculator for combining judge-model inference with public LLM observability pricing. Version 1.1.0 models five vendors and twelve plans from first-party pricing semantically verified on 2026-08-13.

The workload keeps application traffic, sampled telemetry, evaluated traces, judge calls, stored scores, observations, bytes, and retention separate. This supports trace, score, span, GB, GB-month, plan, seat, and extended-retention meters without pretending that every vendor bills the same entity.

The site is designed for GitHub Pages from `master:/docs`. Serve the `docs` directory through a local HTTP server so browser module imports use the same origin model as production:

```sh
python3 -m http.server 4173 --directory docs
```

## Development

Use Node 20 or newer:

```sh
npm test
npm run check:sources
```

The source check only tests whether the bounded URL list in `data/sources.json` is reachable. It does not detect semantic pricing changes and never edits data or creates commits.

## Data model

Pricing inputs live in `data/`, with exact publishable mirrors in `docs/data/`:

- `models.json`: named model-token preset and source IDs;
- `vendors.json`: plans, allowances, retention windows, and overages;
- `sources.json`: first-party URLs and semantic-verification scope;
- `claims.json`: atomic claim-to-source evidence ledger;
- `pricing.schema.json`: shared registry contract.

An unpublished overage or exceeded fixed retention window produces `not_computable`. Confident AI Free above retained capacity produces `lower_bound` because excess spans are dropped. An `exact` result means the arithmetic is complete under declared assumptions; it is not a guaranteed invoice.

## Editorial and evidence boundary

The rendered [methodology](https://pharosproduction.github.io/llm-as-a-judge-cost-calculator/methodology.html) documents formulas, entity mappings, worked cases, claim provenance, AI assistance, and the correction policy. The scheduled source check tests URL reachability only. It never advances verification dates or edits pricing data.

Code is MIT licensed. Normalized pricing data is offered under CC BY 4.0; see `DATA-LICENSE.md`.
