import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.web.ts',
    native: 'src/index.native.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  sourcemap: false,
  external: ['react', 'modern-screenshot'],
  banner: {
    js: '"use client";',
  },
  outExtension({ format }) {
    return {
      js: format === 'esm' ? '.mjs' : '.cjs',
    };
  },
});
