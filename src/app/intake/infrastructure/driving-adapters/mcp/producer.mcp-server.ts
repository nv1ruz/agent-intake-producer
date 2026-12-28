import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { visibleTools } from '../../../application/index.js';
import type { IntakeModule } from '../../../composition-root.js';
import { buildToolset } from './tool-registry.js';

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

/**
 * Servidor MCP sobre Streamable HTTP, stateless: cada request POST /mcp con
 * bearer token válido crea un `McpServer` con SOLO las tools del rol de la
 * identidad autenticada. Sin token → 401; otro path → 404; otro método → 405.
 */
export function createProducerServer(module: IntakeModule): Server {
  const toolset = buildToolset(module.useCases, module.logger);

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
    const identity = token ? module.tokenManager.authenticate(token) : null;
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
      module.logger.event('error', 'mcp.request_failed', {
        message: error instanceof Error ? error.message : String(error),
        actor: identity.id,
      });
      if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
      else res.end();
    }
  });
}
