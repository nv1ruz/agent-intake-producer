import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: ['src/index.ts', 'src/server/main.ts', 'src/cli/token.ts', 'src/cli/keygen.ts'],
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  dts: false,
});
