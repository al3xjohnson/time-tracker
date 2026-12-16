import type { Tool } from './model';
export function bridgeAddress(platform: NodeJS.Platform, suffix: string) {
  return platform === 'win32' ? '\\\\.\\pipe\\Clockstitch-' + suffix : '/tmp/clockstitch-' + suffix + '.sock';
}
export function validAddress(address: unknown): address is string {
  return (
    typeof address === 'string' &&
    /^(\/tmp\/clockstitch-[a-f0-9]{36}\.sock|\\\\\.\\pipe\\Clockstitch-[a-f0-9]{36})$/.test(address)
  );
}
export async function parseCommand(args: string[]): Promise<Tool | 'mcp'> {
  const [op, arg, ...extra] = args;
  if (op === 'mcp' && args.length === 1) return 'mcp';
  // One-shot commands like status and start do not use the schema library.
  if (op === 'create' || op === 'add' || op === 'edit' || op === 'delete') {
    const { projectFields, toolSchema } = await import('./validation');
    if (op === 'create' && arg) {
      const name = projectFields.name.parse(arg);
      if (extra.length) throw Error('Unexpected arguments.');
      return { op, name };
    }
    const positive = (value: string) => (/^[1-9]\d*$/.test(value) ? Number(value) : NaN);
    if (op === 'add' && args.length === 5)
      return toolSchema.parse({
        op,
        id: positive(arg),
        date: args[2],
        minutes: positive(args[3]),
        requestId: args[4],
      });
    if (op === 'edit' && args.length === 3)
      return toolSchema.parse({ op, entryId: positive(arg), minutes: positive(args[2]) });
    if (op === 'delete' && args.length === 2) return toolSchema.parse({ op, entryId: positive(arg) });
  }
  let input: Tool;
  if (
    arg === undefined &&
    (op === 'ping' ||
      op === 'check' ||
      op === 'projects' ||
      op === 'status' ||
      op === 'import' ||
      op === 'export')
  )
    input = { op };
  else if (op === 'report' && ['today', 'week'].includes(arg))
    input = { op, period: arg as 'today' | 'week' };
  else if ((op === 'start' || op === 'stop') && /^[1-9]\d*$/.test(arg) && Number.isSafeInteger(Number(arg)))
    input = { op, id: Number(arg) };
  else
    throw Error(
      'Usage: clockstitch --profile PROFILE check | ping | projects | status | report today | report week | create "Name" | start ID | stop ID | add ID YYYY-MM-DD MINUTES REQUEST_ID | edit ENTRY_ID MINUTES | delete ENTRY_ID | import | export | mcp',
    );
  if (extra.length) throw Error('Unexpected arguments.');
  return input;
}
