import { defineConfig } from 'tsup';

export default defineConfig({
  entry: {
    index: 'src/index.web.ts',
    native: 'src/index.native.ts',
  },
  format: ['esm', 'cjs'],
  splitting: false,
  dts: true,
  clean: true,
  sourcemap: false,
  external: [
    'react',
    'modern-screenshot',
    'react-native',
    'react-native-gesture-handler',
    'react-native-svg',
    'react-native-view-shot',
  ],
  banner: {
    js: '"use client";',
  },
  outExtension({ format }) {
    return {
      js: format === 'esm' ? '.mjs' : '.cjs',
    };
  },
});
