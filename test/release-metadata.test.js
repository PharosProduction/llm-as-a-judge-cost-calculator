import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

const expected = {
  affiliation: 'Pharos Production',
  creator: 'Nasyrov, Dmytro',
  liveUrl: 'https://pharosproduction.github.io/llm-as-a-judge-cost-calculator/',
  orcid: '0009-0004-0535-1093',
  sourceUrl: 'https://pharosproduction.com/insights/engineering/llm-observability-cost/',
  title: 'LLM-as-a-Judge Cost Calculator: Five-Platform Cost Model',
  version: '1.1.0',
};

test('release metadata is complete, consistent, and mixed-license safe', async () => {
  const root = new URL('../', import.meta.url);
  const [citation, zenodo, vendors, packageMetadata, changelog] = await Promise.all([
    readFile(new URL('CITATION.cff', root), 'utf8'),
    readFile(new URL('.zenodo.json', root), 'utf8').then(JSON.parse),
    readFile(new URL('data/vendors.json', root), 'utf8').then(JSON.parse),
    readFile(new URL('package.json', root), 'utf8').then(JSON.parse),
    readFile(new URL('CHANGELOG.md', root), 'utf8'),
  ]);

  assert.equal(packageMetadata.version, expected.version);
  assert.equal(vendors.verifiedAt, '2026-08-13');
  assert.equal(vendors.vendors.length, 5);
  assert.equal(
    vendors.vendors.reduce((total, vendor) => total + vendor.plans.length, 0),
    12,
  );
  assert.match(changelog, /^## 1\.1\.0 — 2026-08-16$/m);

  assert.equal(zenodo.title, expected.title);
  assert.equal(zenodo.version, expected.version);
  assert.equal(zenodo.upload_type, 'software');
  assert.equal(zenodo.access_right, 'open');
  assert.equal(zenodo.language, 'eng');
  assert.equal(zenodo.license, 'other-open');
  assert.deepEqual(zenodo.creators, [{
    name: expected.creator,
    orcid: expected.orcid,
    affiliation: expected.affiliation,
  }]);

  assert.match(zenodo.description, /five observability platforms/i);
  assert.match(zenodo.description, /twelve public plans/i);
  assert.match(zenodo.description, /2026-08-13/);
  assert.match(zenodo.description, /not_computable/);
  assert.match(zenodo.description, /lower bound/i);
  assert.match(zenodo.notes, /MIT/);
  assert.match(zenodo.notes, /CC BY 4\.0/);
  assert.match(zenodo.notes, /LICENSE/);
  assert.match(zenodo.notes, /DATA-LICENSE\.md/);
  assert.deepEqual(zenodo.related_identifiers, [
    {
      identifier: expected.liveUrl,
      relation: 'isSupplementedBy',
      resource_type: 'software',
    },
    {
      identifier: expected.sourceUrl,
      relation: 'isSupplementTo',
      resource_type: 'publication-article',
    },
  ]);

  assert.match(citation, /^cff-version: 1\.2\.0$/m);
  assert.match(citation, new RegExp(`^title: "${expected.title}"$`, 'm'));
  assert.match(citation, new RegExp(`^version: "${expected.version}"$`, 'm'));
  assert.match(citation, /^type: software$/m);
  assert.doesNotMatch(citation, /^license:/m);
  assert.match(citation, /MIT-licensed source code/);
  assert.match(citation, /CC BY 4\.0 pricing registries/);
  assert.match(citation, /^  - given-names: Dmytro$/m);
  assert.match(citation, /^    family-names: Nasyrov$/m);
  assert.match(citation, /^    affiliation: Pharos Production$/m);
  assert.match(citation, /^    orcid: "https:\/\/orcid\.org\/0009-0004-0535-1093"$/m);
  assert.match(citation, new RegExp(`^url: "${expected.liveUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"$`, 'm'));
  assert.doesNotMatch(citation, /@/);
});
