import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      // src/cli.ts is a three-line process entry point exercised by the
      // packaging test (which runs the built binary), not by in-process tests.
      exclude: ['src/cli.ts'],
      reporter: ['text', 'text-summary', 'lcov'],
      thresholds: { lines: 90, statements: 90, functions: 90, branches: 85 },
    },
  },
});
