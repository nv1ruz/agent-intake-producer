import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { loadSignerFromEnv } from '../air/signer.js';
import { logEvent } from '../log.js';
import { loadProjectsFile } from '../projects/config.js';
import { openStore } from '../store/db.js';
import { createProducerServer } from './mcp.js';

const storePath = process.env.PRODUCER_STORE ?? 'store/producer.sqlite';
mkdirSync(dirname(storePath), { recursive: true });
const store = openStore(storePath);
const signer = loadSignerFromEnv();

const projectsFile = process.env.PRODUCER_PROJECTS_FILE;
if (projectsFile) {
  const projects = loadProjectsFile(store, projectsFile);
  logEvent('info', 'projects.loaded', { count: projects.length, file: projectsFile });
}

const port = Number(process.env.PORT ?? 8787);
const host = process.env.HOST ?? '127.0.0.1';
const server = createProducerServer({ store, signer });

server.listen(port, host, () => {
  logEvent('info', 'server.listening', { host, port });
});

function shutdown(): void {
  server.close(() => {
    store.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
