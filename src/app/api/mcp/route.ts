import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { buildMcpServer } from '@/features/mcp/server';
import { authenticateMcpRequest } from '@/lib/mcp-tokens';

export const dynamic = 'force-dynamic';

// Stateless: every request gets a fresh server bound to the token's account,
// so nothing is kept between requests and any instance can answer.
async function handle(request: Request): Promise<Response> {
  const caller = await authenticateMcpRequest(request.headers.get('authorization'));
  if (!caller) {
    return Response.json(
      { error: 'Unauthorized. Create a token under Settings → MCP Server and send it as a Bearer token.' },
      { status: 401, headers: { 'www-authenticate': 'Bearer' } },
    );
  }

  await logRequest(request, caller.username);
  const server = buildMcpServer(caller);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

/**
 * One line per call in the server log: who, which tool, which client. It's
 * how to tell whether Claude Duet calls trackurtime while nobody is chatting.
 */
async function logRequest(request: Request, username: string): Promise<void> {
  if (request.method !== 'POST') return;
  const body = await request
    .clone()
    .json()
    .catch(() => null);
  for (const msg of Array.isArray(body) ? body : [body]) {
    if (!msg || typeof msg.method !== 'string' || msg.method.startsWith('notifications/')) continue;
    const what =
      msg.method === 'tools/call'
        ? `tools/call ${msg.params?.name}`
        : msg.method === 'initialize'
          ? `initialize ${msg.params?.clientInfo?.name ?? '?'}/${msg.params?.clientInfo?.version ?? '?'}`
          : msg.method;
    console.log(`[mcp] ${username} ${what} · ${request.headers.get('user-agent') ?? 'no user-agent'}`);
  }
}

export { handle as GET, handle as POST, handle as DELETE };
