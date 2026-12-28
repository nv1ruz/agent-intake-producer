import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'server/main': 'src/main.ts',
    'cli/token': 'src/app/intake/infrastructure/driving-adapters/cli/token.cli.ts',
    'cli/keygen': 'src/app/intake/infrastructure/driving-adapters/cli/keygen.cli.ts',
    'cli/export-schemas':
      'src/app/intake/infrastructure/driving-adapters/cli/export-schemas.cli.ts',
    'cli/export-dbml': 'src/app/intake/infrastructure/driving-adapters/cli/export-dbml.cli.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  dts: false,
});
