import { projectFields, type Tool } from './model';
export function bridgeAddress(platform: NodeJS.Platform, suffix: string) {
  return platform === 'win32' ? '\\\\.\\pipe\\Clockstitch-' + suffix : '/tmp/clockstitch-' + suffix + '.sock';
}
export function validAddress(address: unknown): address is string {
  return (
    typeof address === 'string' &&
    /^(\/tmp\/clockstitch-[a-f0-9]{36}\.sock|\\\\\.\\pipe\\Clockstitch-[a-f0-9]{36})$/.test(address)
  );
}
export function parseCommand(args: string[]): Tool | 'mcp' {
  const [op, arg, ...extra] = args;
  if (op === 'mcp' && args.length === 1) return 'mcp';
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
      'Usage: clockstitch projects | status | report today | report week | create "Name" | start ID | stop ID | import | export | mcp',
    );
  if (extra.length) throw Error('Unexpected arguments.');
  return input;
}
