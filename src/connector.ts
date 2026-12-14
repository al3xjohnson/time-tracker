import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { projectFields, type Tool } from './model';
import { version } from '../package.json';

const dataDir =
  process.env.TANDEM_DATA_DIR ||
  join(
    process.platform === 'win32' ? process.env.APPDATA! : join(homedir(), 'Library', 'Application Support'),
    'Tandem Time Tracker',
  );
function request(input: Tool, signal?: AbortSignal): Promise<unknown> {
  const unavailable = 'Open Tandem and turn on local access in Grok Bot & MCP.';
  return new Promise((resolve, reject) => {
    let descriptor;
    try {
      descriptor = JSON.parse(readFileSync(join(dataDir, 'local-access.json'), 'utf8'));
    } catch {
      return reject(Error(unavailable));
    }
    const { address, token } = descriptor;
    if (
      typeof address !== 'string' ||
      !/^(\/tmp\/tandem-[a-f0-9]{36}\.sock|\\\\\.\\pipe\\Tandem-[a-f0-9]{36})$/.test(address)
    )
      return reject(Error(unavailable));
    const socket = createConnection(address);
    const abort = () => socket.destroy();
    socket.on('error', () => reject(Error(unavailable)));
    socket.once('close', () => {
      signal?.removeEventListener('abort', abort);
      reject(Error('Tandem closed the connection.'));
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
        const reply = JSON.parse(buffer);
        if (reply.error) reject(Error(reply.error));
        else resolve(reply.result);
      } catch {
        reject(Error('Invalid response from Tandem.'));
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
  const server = new McpServer({ name: 'tandem', version });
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
      description: 'Local day or Monday-based week so far. Returns elapsed and summed project milliseconds.',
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
        description: `Request user approval in Tandem to ${op} one project timer. The user decides how to handle concurrent timers.`,
        inputSchema: { projectId: z.number().int().positive() },
        annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
      },
      ({ projectId }, ctx) => invoke({ op, id: projectId }, ctx.signal),
    );
  }
  await server.connect(new StdioServerTransport());
}
async function main() {
  const [op, arg, ...extra] = process.argv.slice(2);
  if (op === 'mcp' && !arg) return mcp();
  let input: Tool;
  if (arg === undefined && (op === 'projects' || op === 'status' || op === 'import' || op === 'export'))
    input = { op };
  else if (op === 'create' && arg) input = { op, name: projectFields.name.parse(arg) };
  else if (op === 'report' && ['today', 'week'].includes(arg))
    input = { op, period: arg as 'today' | 'week' };
  else if ((op === 'start' || op === 'stop') && /^[1-9]\d*$/.test(arg) && Number.isSafeInteger(Number(arg)))
    input = { op, id: Number(arg) };
  else
    throw Error(
      'Usage: tandem projects | status | report today | report week | create "Name" | start ID | stop ID | import | export | mcp',
    );
  if (extra.length) throw Error('Unexpected arguments.');
  console.log(JSON.stringify(await request(input)));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
