import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createIntakeModule } from './app/intake/composition-root.js';
import { loadProjectsFile } from './app/intake/infrastructure/config/index.js';
import { createProducerServer } from './app/intake/infrastructure/driving-adapters/mcp/index.js';
import { loadSignerFromEnv } from './app/intake/infrastructure/external-services/index.js';
import { openStore } from './app/intake/infrastructure/repositories/sqlite/index.js';

// Bootstrap del proceso: lee el entorno, compone el módulo de intake y hospeda
// el adaptador MCP. Vive fuera del bounded context porque es una preocupación
// del host, no del dominio de intake.
const storePath = process.env.PRODUCER_STORE ?? 'store/producer.sqlite';
mkdirSync(dirname(storePath), { recursive: true });
const store = openStore(storePath);
const signer = loadSignerFromEnv();
const intake = createIntakeModule({ store, signer });

const projectsFile = process.env.PRODUCER_PROJECTS_FILE;
if (projectsFile) {
  const projects = loadProjectsFile(intake.repositories.project, projectsFile);
  intake.logger.event('info', 'projects.loaded', { count: projects.length, file: projectsFile });
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';
const server = createProducerServer(intake);

server.listen(port, host, () => {
  intake.logger.event('info', 'server.listening', { host, port });
});

function shutdown(): void {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
