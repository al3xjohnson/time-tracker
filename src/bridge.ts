import { createServer, type Server, type Socket } from 'node:net';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { writeFileSync, rmSync, renameSync } from 'node:fs';
import { type Service } from './service';

// One random endpoint per app session. No HTTP port or public listener.
export class LocalBridge {
  private server?: Server;
  private descriptor: string;
  private sockets = new Set<Socket>();
  constructor(
    dir: string,
    private service: Service,
    private onError: (e: Error) => void,
  ) {
    this.descriptor = join(dir, 'local-access.json');
    rmSync(this.descriptor, { force: true });
  }
  sync(enabled: boolean) {
    if (!enabled) {
      this.stop();
      return;
    }
    if (this.server) return;
    const token = randomBytes(32).toString('hex');
    const suffix = randomBytes(18).toString('hex');
    const address =
      process.platform === 'win32' ? '\\\\.\\pipe\\Tandem-' + suffix : '/tmp/tandem-' + suffix + '.sock';
    const server = createServer((socket) => this.accept(socket, token));
    this.server = server;
    const fail = (error: Error) => {
      if (this.server === server) {
        this.stop();
        this.onError(error);
      }
    };
    server.on('error', fail);
    server.listen(address, () => {
      if (this.server !== server) {
        server.close();
        return;
      }
      try {
        const tmp = this.descriptor + '.' + suffix;
        writeFileSync(tmp, JSON.stringify({ token, address }), { flag: 'wx', mode: 0o600 });
        renameSync(tmp, this.descriptor);
      } catch (e) {
        fail(e as Error);
      }
    });
  }
  private accept(socket: Socket, token: string) {
    this.sockets.add(socket);
    const controller = new AbortController();
    socket.on('close', () => {
      this.sockets.delete(socket);
      controller.abort();
    });
    socket.on('error', () => socket.destroy());
    socket.setTimeout(5000, () => socket.destroy());
    socket.setEncoding('utf8');
    let buffer = '';
    const finish = (reply: unknown) => {
      if (!socket.destroyed) socket.end(JSON.stringify(reply) + '\n');
    };
    const receive = async (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 4096) {
        socket.destroy();
        return;
      }
      if (!buffer.includes('\n')) return;
      socket.removeListener('data', receive);
      socket.setTimeout(50000);
      try {
        const msg = JSON.parse(buffer);
        if (msg.token !== token || !['Local MCP', 'Desktop helper'].includes(msg.source))
          throw Error('Unauthorized.');
        // After the 45-second request, the user may still be choosing a file in a native dialog.
        if (msg.input?.op === 'import' || msg.input?.op === 'export') socket.setTimeout(181000);
        const result = await this.service.tool(msg.source, msg.input, controller.signal);
        finish({ result });
      } catch (e) {
        finish({ error: e instanceof Error ? e.message : 'Invalid request' });
      }
    };
    socket.on('data', receive);
  }
  stop() {
    if (!this.server) return;
    rmSync(this.descriptor, { force: true });
    this.server.close();
    this.server = undefined;
    for (const s of this.sockets) s.destroy();
  }
}
