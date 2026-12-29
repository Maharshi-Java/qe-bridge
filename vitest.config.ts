import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@qe-bridge/conversion-core': fileURLToPath(new URL('./packages/conversion-core/src/index.ts', import.meta.url)),
    },
  },
  test: { environment: 'node', include: ['**/*.test.{ts,tsx}'], exclude: ['**/node_modules/**', '**/dist/**'] },
});
