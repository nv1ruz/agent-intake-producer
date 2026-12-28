import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createIntakeModule } from '../../../composition-root.js';
import { loadSignerFromEnv } from '../../external-services/index.js';
import { loadProjectsFile, openStore } from '../../repositories/sqlite/index.js';
import { createProducerServer } from './index.js';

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
const server = createProducerServer({ store, signer });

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
