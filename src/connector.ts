import { connectorRoot, profileDir } from './profile';
import { request } from './connector-client';
import { homedir } from 'node:os';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { projectFields, type Tool } from './model';
import { parseCommand } from './commands';
import { version } from '../package.json';

const dataDir = profileDir(
  connectorRoot(process.platform, process.env, homedir()),
  process.env.CLOCKSTITCH_DATA_DIR,
);
async function invoke(input: Tool, signal: AbortSignal) {
  try {
    const result = await request(dataDir, input, signal);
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
  console.log(JSON.stringify(await request(dataDir, input)));
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
