import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'server/main': 'src/app/intake/infrastructure/driving-adapters/mcp/producer.main.ts',
    'cli/token': 'src/app/intake/infrastructure/driving-adapters/cli/token.cli.ts',
    'cli/keygen': 'src/app/intake/infrastructure/driving-adapters/cli/keygen.cli.ts',
  },
  format: ['esm'],
  platform: 'node',
  target: 'node24',
  clean: true,
  dts: false,
});
