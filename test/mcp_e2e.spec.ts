import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { type AgentIntakeReceipt, validateAgentIntakeReceipt } from '@nv1ruz/agent-intake-receipt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createIntakeModule } from '../src/app/intake/composition-root.js';
import { loadProjectsConfig } from '../src/app/intake/infrastructure/config/index.js';
import { createProducerServer } from '../src/app/intake/infrastructure/driving-adapters/mcp/index.js';
import {
  openStore,
  type Store,
} from '../src/app/intake/infrastructure/repositories/sqlite/index.js';
import { airVerify, makeSigner } from './helpers/air.js';

const { signer, publicKey } = makeSigner();

let store: Store;
let server: Server;
let baseUrl: URL;
let tokens: { ingest: string; worker: string; human: string; reader: string };
let repoSha: string;

function makeRepo(): { repo: string; sha: string } {
  const repo = mkdtempSync(join(tmpdir(), 'producer-e2e-repo-'));
  execFileSync('git', ['init', '-q', '-b', 'main', repo]);
  execFileSync('git', ['-C', repo, 'config', 'user.email', 'test@example.com']);
  execFileSync('git', ['-C', repo, 'config', 'user.name', 'Test']);
  mkdirSync(join(repo, 'src', 'reports'), { recursive: true });
  writeFileSync(join(repo, 'src', 'reports', 'pdf.ts'), 'export const render = () => {};\n');
  execFileSync('git', ['-C', repo, 'add', '.']);
  execFileSync('git', ['-C', repo, 'commit', '-q', '-m', 'init']);
  const sha = execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  return { repo, sha };
}

async function connect(token: string): Promise<{ client: Client; close: () => Promise<void> }> {
  const client = new Client({ name: `test-client-${randomUUID()}`, version: '0.1.0' });
  const transport = new StreamableHTTPClientTransport(new URL('/mcp', baseUrl), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return { client, close: () => client.close() };
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  return JSON.parse(content[0]?.text ?? '{}') as Record<string, unknown>;
}

async function toolNames(client: Client): Promise<string[]> {
  const listed = await client.listTools();
  return listed.tools.map((tool) => tool.name).sort();
}

beforeAll(async () => {
  const { repo, sha } = makeRepo();
  repoSha = sha;
  store = openStore(join(mkdtempSync(join(tmpdir(), 'producer-e2e-')), 'store.sqlite'));
  const module = createIntakeModule({ store, signer });
  loadProjectsConfig(module.repositories.project, {
    projects: [{ id: 'nv1-ai', repo, branch: 'main' }],
  });

  tokens = {
    ingest: module.tokenManager.issueToken({ id: 'discord-bot', type: 'agent', role: 'ingest' }),
    worker: module.tokenManager.issueToken({
      id: 'worker-local',
      type: 'agent',
      role: 'worker',
    }),
    human: module.tokenManager.issueToken({ id: 'nv1ruz', type: 'human', role: 'human' }),
    reader: module.tokenManager.issueToken({ id: 'ops-reader', type: 'agent', role: 'reader' }),
  };

  server = createProducerServer(createIntakeModule({ store, signer }));
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address() as AddressInfo;
  baseUrl = new URL(`http://127.0.0.1:${address.port}`);
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  store.close();
});

describe('MCP producer server', () => {
  it('rejects unauthenticated requests and filters tools by role', async () => {
    const unauthorized = await fetch(new URL('/mcp', baseUrl), { method: 'POST' });
    expect(unauthorized.status).toBe(401);

    const ingest = await connect(tokens.ingest);
    const worker = await connect(tokens.worker);
    const human = await connect(tokens.human);
    const reader = await connect(tokens.reader);
    try {
      expect(await toolNames(ingest.client)).toEqual(['feed_ingest']);
      expect(await toolNames(worker.client)).toEqual(['unit_submit', 'unit_take']);
      expect(await toolNames(human.client)).toEqual([
        'candidate_decide',
        'candidate_list',
        'receipt_get',
        'status',
      ]);
      expect(await toolNames(reader.client)).toEqual(['candidate_list', 'receipt_get', 'status']);

      const denied = await reader.client.callTool({ name: 'candidate_decide', arguments: {} });
      expect(denied.isError).toBe(true);
      expect(JSON.stringify(denied.content)).toMatch(/candidate_decide not found/i);
    } finally {
      await ingest.close();
      await worker.close();
      await human.close();
      await reader.close();
    }
  });

  it('exposes complete input schemas to the clients', async () => {
    const ingest = await connect(tokens.ingest);
    const worker = await connect(tokens.worker);
    const human = await connect(tokens.human);
    try {
      const ingestTools = await ingest.client.listTools();
      const feedTool = ingestTools.tools.find((tool) => tool.name === 'feed_ingest');
      const feedSchema = JSON.stringify(feedTool?.inputSchema ?? {});
      for (const field of [
        'source',
        'scope',
        'records',
        'occurred_at',
        'text',
        'author',
        'links',
      ]) {
        expect(feedSchema, `feed_ingest schema must describe ${field}`).toContain(`"${field}"`);
      }
      expect(feedTool?.inputSchema.required).toEqual(expect.arrayContaining(['source', 'records']));
      const feedProperties = feedTool?.inputSchema.properties as Record<
        string,
        { description?: string; items?: { properties?: Record<string, { description?: string }> } }
      >;
      expect(feedProperties.records?.description).toContain('Records observed');
      expect(feedProperties.records?.items?.properties?.text?.description).toBeTruthy();
      expect(feedProperties.records?.items?.properties?.occurred_at?.description).toBeTruthy();
      expect(
        (feedProperties.source as { properties?: Record<string, { description?: string }> })
          .properties?.system?.description,
      ).toBeTruthy();

      const workerTools = await worker.client.listTools();
      const submitTool = workerTools.tools.find((tool) => tool.name === 'unit_submit');
      const submitSchema = JSON.stringify(submitTool?.inputSchema ?? {});
      for (const field of [
        'lease_token',
        'result',
        'claims',
        'statement',
        'evidence',
        'record_uid',
        'excerpt',
        'verdict',
        'findings',
        'disposition',
        'summary',
      ]) {
        expect(submitSchema, `unit_submit schema must describe ${field}`).toContain(`"${field}"`);
      }
      expect(submitSchema).toContain('Literal substring of the cited record text.');
      expect(submitSchema).toContain('The claim in one sentence');
      expect(submitSchema).toContain('Lease token returned by unit_take.');
      expect(submitSchema).toContain('Marks the unit as having no actionable claim.');

      const humanTools = await human.client.listTools();
      const listTool = humanTools.tools.find((tool) => tool.name === 'candidate_list');
      const listSchema = JSON.stringify(listTool?.inputSchema ?? {});
      expect(listSchema).toContain('"limit"');
      expect(listSchema).toContain('"maximum"');
      expect(listSchema).toContain('"project"');
      expect(listSchema).toContain('Maximum number of candidates to return');
      const decideTool = humanTools.tools.find((tool) => tool.name === 'candidate_decide');
      const decideSchema = JSON.stringify(decideTool?.inputSchema ?? {});
      expect(decideSchema).toContain('"receipt_id"');
      expect(decideSchema).toContain('"decision"');
      expect(decideSchema).toContain('"notes"');
      const statusTool = humanTools.tools.find((tool) => tool.name === 'status');
      expect(statusTool?.inputSchema.type).toBe('object');
    } finally {
      await ingest.close();
      await worker.close();
      await human.close();
    }
  });

  it('runs the full loop: ingest, take, submit, list, accept, get, verify', async () => {
    const ingest = await connect(tokens.ingest);
    const worker = await connect(tokens.worker);
    const human = await connect(tokens.human);
    const reader = await connect(tokens.reader);
    try {
      const ingested = await callTool(ingest.client, 'feed_ingest', {
        source: { system: 'discord', type: 'channel', id: 'soporte' },
        scope: { project: { system: 'git', type: 'repository', id: 'nv1-ai' } },
        records: [
          {
            id: 'm1',
            source: { system: 'discord', type: 'message', id: 'src-m1' },
            container: { system: 'discord', type: 'channel', id: 'soporte' },
            author: { type: 'human', id: 'discord:4711' },
            occurred_at: '2026-03-09T14:31:00Z',
            text: 'cuando exporto el reporte semanal a PDF me sale sin fechas',
          },
          {
            id: 'm2',
            source: { system: 'discord', type: 'message', id: 'src-m2' },
            container: { system: 'discord', type: 'channel', id: 'soporte' },
            author: { type: 'human', id: 'discord:4712' },
            occurred_at: '2026-03-09T15:02:00Z',
            text: 'me pasa lo mismo con el de marzo',
            links: { reply_to: 'm1' },
          },
        ],
      });
      expect(ingested).toMatchObject({ ok: true, accepted: 2, duplicated: 0 });

      const taken = await callTool(worker.client, 'unit_take', {});
      expect(taken).toMatchObject({ ok: true });
      const unit = taken.unit as { id: string; records: Array<{ uid: string }> } | null;
      expect(unit).not.toBeNull();
      if (!unit) return;

      const submitted = await callTool(worker.client, 'unit_submit', {
        lease_token: taken.lease_token,
        result: {
          claims: [
            {
              statement: 'The weekly PDF report ships without dates.',
              class: 'bug',
              evidence: [
                { record_uid: unit.records[0]?.uid, excerpt: 'sin fechas' },
                { record_uid: unit.records[1]?.uid, excerpt: 'me pasa lo mismo' },
              ],
              verdict: 'located',
              findings: [
                {
                  ref: { system: 'git', type: 'file', id: 'src/reports/pdf.ts', version: repoSha },
                  note: 'The renderer drops the date header.',
                },
              ],
            },
          ],
        },
      });
      expect(submitted).toMatchObject({ ok: true });
      const receipts = submitted.receipts as Array<{ receipt_id: string; claim_level: string }>;
      expect(receipts[0]?.claim_level).toBe('grounded');
      const receiptId = receipts[0]?.receipt_id;
      if (!receiptId) return;

      const listed = await callTool(reader.client, 'candidate_list', { project: 'nv1-ai' });
      expect(listed.ok).toBe(true);
      const candidates = listed.candidates as Array<{ receipt_id: string; claim_level: string }>;
      expect(candidates.map((item) => item.receipt_id)).toContain(receiptId);

      const decided = await callTool(human.client, 'candidate_decide', {
        receipt_id: receiptId,
        decision: 'accepted',
        notes: 'Confirmed by the morning review.',
      });
      expect(decided).toMatchObject({ ok: true });

      const fetched = await callTool(reader.client, 'receipt_get', { receipt_id: receiptId });
      const receipt = fetched.receipt as AgentIntakeReceipt;
      expect(validateAgentIntakeReceipt(receipt).ok).toBe(true);
      const verified = airVerify(receipt, publicKey);
      expect(verified.status, verified.output).toBe(0);

      const decisionReceipt = (decided.receipt as AgentIntakeReceipt | undefined) ?? null;
      expect(decisionReceipt?.outcome.claim_level).toBe('accepted');
      if (decisionReceipt) {
        const decisionVerified = airVerify(decisionReceipt, publicKey);
        expect(decisionVerified.status, decisionVerified.output).toBe(0);
      }

      const status = await callTool(reader.client, 'status', {});
      expect(status).toMatchObject({
        ok: true,
        units_pending: 0,
        units_leased: 0,
        units_done: 1,
      });

      const stored = store.db
        .prepare('select receipt_id, receipt_json from receipts')
        .all() as Array<{ receipt_id: string; receipt_json: string }>;
      expect(stored.length).toBeGreaterThanOrEqual(2);
      for (const row of stored) {
        const verifiedReceipt = airVerify(
          JSON.parse(row.receipt_json) as AgentIntakeReceipt,
          publicKey,
        );
        expect(verifiedReceipt.status, `${row.receipt_id}: ${verifiedReceipt.output}`).toBe(0);
      }
    } finally {
      await ingest.close();
      await worker.close();
      await human.close();
      await reader.close();
    }
  });
});
