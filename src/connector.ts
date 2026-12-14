import { profileDir } from './profile';
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { projectFields, type Tool } from './model';
import { validAddress, parseCommand } from './commands';
import { version } from '../package.json';

const dataDir = profileDir(
  process.platform === 'win32'
    ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    : join(homedir(), 'Library', 'Application Support'),
  process.platform === 'win32' ? process.env.LOCALAPPDATA || undefined : undefined,
  process.env.CLOCKSTITCH_DATA_DIR || process.env.TANDEM_DATA_DIR,
);
function request(input: Tool, signal?: AbortSignal): Promise<unknown> {
  const unavailable = 'Open Clockstitch and turn on local access in Settings → Integrations.';
  return new Promise((resolve, reject) => {
    let descriptor;
    try {
      descriptor = JSON.parse(readFileSync(join(dataDir, 'local-access.json'), 'utf8'));
    } catch {
      return reject(Error(unavailable));
    }
    const { address, token } = descriptor;
    if (!validAddress(address)) return reject(Error(unavailable));
    const socket = createConnection(address);
    const abort = () => socket.destroy();
    socket.on('error', () => reject(Error(unavailable)));
    socket.once('close', () => {
      signal?.removeEventListener('abort', abort);
      reject(Error('Clockstitch closed the connection.'));
    });
    socket.setTimeout(input.op === 'import' || input.op === 'export' ? 180000 : 49000, abort);
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener('abort', abort, { once: true });
    socket.setEncoding('utf8');
    socket.on('connect', () =>
      socket.write(JSON.stringify({ token, input, source: signal ? 'Local MCP' : 'Desktop helper' }) + '\n'),
    );
    let buffer = '';
    socket.on('data', (chunk) => {
      buffer += chunk;
      if (buffer.length > 4 * 1024 * 1024) return abort();
      if (!buffer.includes('\n')) return;
      try {
        const reply = JSON.parse(buffer.slice(0, buffer.indexOf('\n')));
        if (reply.error) reject(Error(reply.error));
        else resolve(reply.result);
      } catch {
        reject(Error('Invalid response from Clockstitch.'));
      }
      socket.destroy();
    });
  });
}
async function invoke(input: Tool, signal: AbortSignal) {
  try {
    const result = await request(input, signal);
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] };
  }
}
async function mcp() {
  const server = new McpServer({ name: 'clockstitch', version });
  const read = { readOnlyHint: true, openWorldHint: false };
  server.registerTool(
    'list_projects',
    { description: 'Get active project names, IDs and running state.', inputSchema: {}, annotations: read },
    (_, ctx) => invoke({ op: 'projects' }, ctx.signal),
  );
  server.registerTool(
    'running_timers',
    { description: 'List running timers and UTC start instants.', inputSchema: {}, annotations: read },
    (_, ctx) => invoke({ op: 'status' }, ctx.signal),
  );
  server.registerTool(
    'time_report',
    {
      description:
        'Local day or week so far, using the week start set in Clockstitch. Returns elapsed and summed project milliseconds.',
      inputSchema: { period: z.enum(['today', 'week']) },
      annotations: read,
    },
    ({ period }, ctx) => invoke({ op: 'report', period }, ctx.signal),
  );
  server.registerTool(
    'create_project',
    {
      description: 'Ask to create one stopped project. Start its timer separately after approval.',
      inputSchema: { name: projectFields.name },
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    ({ name }, ctx) => invoke({ op: 'create', name }, ctx.signal),
  );
  for (const op of ['import', 'export'] as const) {
    server.registerTool(
      op + '_csv',
      {
        description: `Ask to ${op} projects and time entries. The user selects the file locally. Returns counts only.`,
        inputSchema: {},
        annotations: { readOnlyHint: false, openWorldHint: false },
      },
      (_, ctx) => invoke({ op }, ctx.signal),
    );
  }
  for (const op of ['start', 'stop'] as const) {
    server.registerTool(
      op + '_timer',
      {
        description: `Request user approval in Clockstitch to ${op} one project timer. The user decides how to handle concurrent timers.`,
        inputSchema: { projectId: z.number().int().positive() },
        annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
      },
      ({ projectId }, ctx) => invoke({ op, id: projectId }, ctx.signal),
    );
  }
  await server.connect(new StdioServerTransport());
}
async function main() {
  const input = parseCommand(process.argv.slice(2));
  if (input === 'mcp') return mcp();
  console.log(JSON.stringify(await request(input)));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
