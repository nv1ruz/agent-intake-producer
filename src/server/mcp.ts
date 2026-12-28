import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { ReceiptSigner } from '../air/signer.js';
import { authenticate } from '../auth.js';
import { logEvent } from '../log.js';
import type { Store } from '../store/db.js';
import { visibleTools } from '../tools/catalog.js';
import { buildToolset } from '../tools/registry.js';

export interface ProducerServerOptions {
  store: Store;
  signer: ReceiptSigner;
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  const [scheme, ...rest] = header.trim().split(/\s+/);
  if (scheme?.toLowerCase() !== 'bearer') return null;
  const token = rest.join('');
  return token.length > 0 ? token : null;
}

export function createProducerServer(options: ProducerServerOptions): Server {
  const { store, signer } = options;
  const toolset = buildToolset(store, signer);

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (url.pathname !== '/mcp') {
      sendJson(res, 404, { error: 'not_found' });
      return;
    }
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: 'method_not_allowed' }, { allow: 'POST' });
      return;
    }

    const token = bearerToken(req);
    const identity = token ? authenticate(store, token) : null;
    if (!identity) {
      sendJson(res, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' });
      return;
    }

    const mcp = new McpServer({ name: 'agent-intake-producer', version: '0.1.0' });
    for (const toolName of visibleTools(identity.role)) {
      const spec = toolset[toolName];
      mcp.registerTool(
        toolName,
        { description: spec.description, inputSchema: spec.inputShape },
        async (args: unknown) => {
          const result = await spec.invoke(identity, args);
          return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
        },
      );
    }

    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });

    try {
      await mcp.connect(transport);
      await transport.handleRequest(req, res);
    } catch (error) {
      logEvent('error', 'mcp.request_failed', {
        message: error instanceof Error ? error.message : String(error),
        actor: identity.id,
      });
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.end();
    }
  });
}
