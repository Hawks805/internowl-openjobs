import { defineConfig } from 'tsup';

export default defineConfig([
  {
    entry: { index: 'src/index.ts' },
    format: ['esm', 'cjs'],
    dts: true,
    target: 'node18',
    sourcemap: false,
    splitting: false,
  },
  {
    // The binary only needs one format; CommonJS starts fastest.
    entry: { cli: 'src/cli.ts' },
    format: ['cjs'],
    target: 'node18',
    sourcemap: false,
    splitting: false,
  },
]);
