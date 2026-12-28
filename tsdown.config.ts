import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'server/main': 'src/main.ts',
    'cli/token': 'src/app/intake/infrastructure/driving-adapters/cli/token.entry.ts',
    'cli/keygen': 'src/app/intake/infrastructure/driving-adapters/cli/keygen.entry.ts',
    'cli/export-schemas':
      'src/app/intake/infrastructure/driving-adapters/cli/export-schemas.entry.ts',
    'cli/export-dbml': 'src/app/intake/infrastructure/driving-adapters/cli/export-dbml.entry.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  dts: false,
});
