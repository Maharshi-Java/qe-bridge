import { realpathSync } from 'node:fs';
import { expect, test } from 'vitest';

test('npm links the shared conversion core to the local workspace', () => {
  expect(realpathSync('node_modules/@qe-bridge/conversion-core'))
    .toBe(realpathSync('packages/conversion-core'));
});
