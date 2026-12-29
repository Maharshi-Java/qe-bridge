import { expect, test } from 'vitest';
import { migrateKarate, MockAIProvider } from '../packages/conversion-core/src/index.js';

const source = `
Feature: Advanced API validation for Grok AI assistance

  Background:
    * url 'https://jsonplaceholder.typicode.com'

  @ai-test
  Scenario: Validate nested user profile
    Given path 'users', 1
    When method get
    Then status 200
    And match response.id == 1
    And match response.address.city == '#string'
    And match response.company.name == '#string'
    And match response.address.geo.lat == '#string'

  @ai-test
  Scenario: Validate nested object containment
    Given path 'users', 1
    When method get
    Then status 200
    And match response contains deep
    """
    {
      "address": {
        "geo": {
          "lat": "-37.3159"
        }
      }
    }
    """

  @ai-test
  Scenario: Validate array contents
    Given path 'users'
    When method get
    Then status 200
    And match response == '#[]'
    And match response[*].email contains '#(^[email protected])'

  @ai-test
  Scenario: Validate post data with complex conditions
    Given path 'posts', 1
    When method get
    Then status 200
    And match response contains
    """
    {
      "userId": 1,
      "id": 1
    }
    """
    And match response.title != ''
    And match response.body != null`;

test('multiline response matches stay local and only scalar inequalities go to the provider', async () => {
  const provider = new MockAIProvider(r => ({ mappings: [{
    itemId: r.itemId, stepId: r.stepId, assertionIds: [r.assertionId],
    fragment: r.syntax.includes('title') ? "expect(body.title).not.toEqual('');" : 'expect(body.body).not.toBeNull();',
    assertionMappings: [{ assertionId: r.assertionId, statements: [1] }], warnings: [], limitations: [],
  }] }));
  const result = await migrateKarate(source, {
    enabled: true, provider, filename: 'items.feature', dataClassification: 'approved-sanitized',
  });
  if (!result.ok) throw new Error('Invalid feature');
  expect(result.originalReport.parity.matched).toBe(11);
  expect(result.deterministic.code).toContain('toMatchObject({"address":{"geo":{"lat":"-37.3159"}}})');
  expect(result.deterministic.code).toContain('expectContains(body44, {"userId":1,"id":1})');
  expect(result.conversion.assertions.find(a => a.line === 22)?.expected).toContain('-37.3159');
  expect(provider.requests.map(r => r.syntax)).toEqual(['match response.title != ""', 'match response.body != null']);
  expect(JSON.stringify(provider.requests)).not.toMatch(/email|address|37\.3159|jsonplaceholder/);
  expect(result.report.ai.attempted).toBe(true);
  expect(result.report.ai.accepted).toHaveLength(2);
  expect(result.report.parity).toMatchObject({ total: 14, matched: 13, unsupported: 1 });
  expect(result.report.typescript.typeValid).toBe(true);
  expect(result.report.unresolvedItems).toMatchObject([{ sourceLine: 39, aiEligible: false }]);
  expect(result.report.unresolvedItems[0].eligibilityReason).toContain('Wildcard');
  expect(result.conversion.complete).toBe(false);
}, 30000);

test('unsupported doc strings cannot be ignored or forwarded to AI', async () => {
  const provider = new MockAIProvider(() => ({ mappings: [] }));
  const result = await migrateKarate(`Feature: Unsupported doc strings
Scenario: Invalid
  * url 'https://demo.invalid'
  * method get
  * match response contains deep
    """
    { list: [1, 2] }
    """
  * match response.id == 1
    """
    { extra: true }
    """`, { enabled: true, provider, dataClassification: 'synthetic' });
  if (!result.ok) throw new Error('Invalid feature');
  expect(result.report.parity.unsupported).toBe(2);
  expect(provider.requests).toHaveLength(0);
}, 15000);
