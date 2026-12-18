import { readProfile } from './helper-profiles';
import { connectorRoot, profileDir } from './profile';
import { request } from './connector-client';
import { homedir } from 'node:os';
import type { Tool } from './model';
import { parseCommand } from './commands';
import { version } from '../package.json';

const dataDir = profileDir(
  connectorRoot(process.platform, process.env, homedir()),
  process.env.CLOCKSTITCH_DATA_DIR,
);
const args = process.argv.slice(2);
let connection: string | undefined;
async function invoke(input: Tool, signal: AbortSignal) {
  try {
    const result = await request(dataDir, input, signal, connection);
    return { content: [{ type: 'text' as const, text: JSON.stringify(result) }] };
  } catch (e) {
    return { isError: true, content: [{ type: 'text' as const, text: (e as Error).message }] };
  }
}
async function mcp() {
  // One-shot desktop commands don't need the MCP server or transport.
  const { projectFields, timeFields } = await import('./validation');
  const { z } = await import('zod');
  const { McpServer } = await import('@modelcontextprotocol/sdk/server/mcp.js');
  const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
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
      description: 'Create one stopped project. Start its timer separately if requested.',
      inputSchema: { name: projectFields.name },
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    ({ name }, ctx) => invoke({ op: 'create', name }, ctx.signal),
  );
  const id = z.number().int().positive();
  server.registerTool(
    'add_time',
    {
      description:
        'Add completed time for a project on a local date (YYYY-MM-DD). Give each distinct request a unique requestId and reuse it on retries. Returns the chosen interval and entryId. Overlaps need approval.',
      inputSchema: { projectId: id, ...timeFields },
      annotations: { readOnlyHint: false, openWorldHint: false },
    },
    ({ projectId, ...fields }, ctx) => invoke({ op: 'add', id: projectId, ...fields }, ctx.signal),
  );
  server.registerTool(
    'edit_time',
    {
      description:
        'Ask to change the duration of a completed entry, keeping its start and note. Use the entryId returned by add_time.',
      inputSchema: { entryId: id, minutes: timeFields.minutes },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    ({ entryId, minutes }, ctx) => invoke({ op: 'edit', entryId, minutes }, ctx.signal),
  );
  server.registerTool(
    'delete_time',
    {
      description:
        'Ask to delete a completed entry, including its note. Use the entryId returned by add_time.',
      inputSchema: { entryId: id },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    ({ entryId }, ctx) => invoke({ op: 'delete', entryId }, ctx.signal),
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
        description: `Request to ${op} one project timer. The user decides how to handle concurrent timers.`,
        inputSchema: { projectId: z.number().int().positive() },
        annotations: { readOnlyHint: false, idempotentHint: true, openWorldHint: false },
      },
      ({ projectId }, ctx) => invoke({ op, id: projectId }, ctx.signal),
    );
  }
  await server.connect(new StdioServerTransport());
}
async function main() {
  // An obsolete configuration must never fall through to unnamed app access.
  if (
    process.env.CLOCKSTITCH_CONNECTION !== undefined ||
    args[0] === '--connection' ||
    args[0]?.startsWith('--connection=')
  )
    throw Error(
      'Remove the old connection code and copy fresh setup instructions from Clockstitch Settings → Integrations.',
    );
  if (args[0] === '--profile') connection = readProfile(dataDir, args.splice(0, 2)[1] ?? '');
  else if (process.env.CLOCKSTITCH_PROFILE !== undefined)
    connection = readProfile(dataDir, process.env.CLOCKSTITCH_PROFILE);
  if (!connection)
    throw Error(
      'Connect an assistant in Clockstitch Settings → Integrations and copy fresh setup instructions.',
    );
  const input = await parseCommand(args);
  if (input === 'mcp') return mcp();
  console.log(
    JSON.stringify(await request(dataDir, input, undefined, connection)).replace(
      /[^\x20-\x7e]/g,
      (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'),
    ),
  );
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
