# LLM-as-a-Judge Cost Calculator

A dependency-free, browser-based calculator for combining judge-model token cost with public observability-plan pricing. It models LangSmith, Langfuse, Braintrust, Arize AX, and Confident AI from pricing verified on 2026-08-13.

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

Pricing inputs live in `data/`, with publishable copies in `docs/data/`. Unknown vendor overages produce `not_computable`; Confident AI Free above its retained allowance produces a `lower_bound`. Pricing data is dated and should be checked against linked vendor sources before decisions.

Code is MIT licensed. Normalized pricing data is offered under CC BY 4.0; see `DATA-LICENSE.md`.
