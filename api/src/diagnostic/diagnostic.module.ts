import { isolationHttpAllowed } from '../execution-control/execution-policy';
import {
  Injectable,
  Logger,
  Module,
  OnApplicationBootstrap,
  OnModuleDestroy,
  CanActivate,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { createServer, Server, Socket } from 'node:net';
import { mkdtemp, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseModule } from '../database/database.module';
import { PostgresDatabaseService } from '../database/postgres-database.service';
import { diagnosticMode, diagnosticHttpAllowed } from './diagnostic-policy';
import { diagnosticWorkers } from './diagnostic-workers';
import { diagnosticSemantic } from './diagnostic-semantic';

@Injectable()
export class DiagnosticHttpGuard implements CanActivate {
  canActivate(context: ExecutionContext) {
    if (
      !isolationHttpAllowed(
        context.switchToHttp().getRequest().method,
        context.switchToHttp().getRequest().path,
      )
    )
      throw new ForbiddenException('ISOLATED_PLANNING_ROUTE_DENIED');
    if (!diagnosticMode()) return true;
    const req = context
      .switchToHttp()
      .getRequest<{ method: string; path: string }>();
    if (!diagnosticHttpAllowed(req.method, req.path))
      throw new ForbiddenException({
        code: 'API_DIAGNOSTIC_MODE',
        message: 'Rota bloqueada no diagnóstico.',
      });
    return true;
  }
}

@Injectable()
export class DiagnosticControl
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private server?: Server;
  private directory?: string;
  private active?: { abort: AbortController; work: Promise<unknown> };
  private closing = false;
  private readonly sockets = new Set<Socket>();
  constructor(private readonly db: PostgresDatabaseService) {}
  async execute(command: string) {
    if (!diagnosticMode() || this.closing) throw Error('DIAGNOSTIC_ONLY');
    if (command === 'metrics') return this.db.metrics();
    if (command === 'cancel') {
      this.active?.abort.abort();
      return { cancelling: !!this.active };
    }
    if (this.active) throw Error('DIAGNOSTIC_BUSY');
    const abort = new AbortController();
    let work: Promise<unknown>;
    if (command === 'workers4' || command === 'workers5')
      work = diagnosticWorkers(
        this.db,
        command === 'workers4' ? 4 : 5,
        abort.signal,
      );
    else if (command === 'semantic350' || command === 'semantic757')
      work = diagnosticSemantic(
        command === 'semantic350' ? 350 : 757,
        abort.signal,
      );
    else throw Error('DIAGNOSTIC_COMMAND_INVALID');
    this.active = { abort, work };
    try {
      return await work;
    } finally {
      this.active = undefined;
    }
  }
  async onApplicationBootstrap() {
    if (!diagnosticMode()) return;
    try {
      this.directory = await mkdtemp(join(tmpdir(), 'trends-diagnostic-'));
      await chmod(this.directory, 0o700);
      const path = join(this.directory, 'control.sock');
      this.server = createServer((socket) => {
        this.sockets.add(socket);
        socket.on('close', () => this.sockets.delete(socket));
        socket.on('error', () => {});
        socket.setTimeout(60_000, () => socket.destroy());
        let input = '',
          handled = false;
        socket.on('data', (chunk) => {
          if (handled) return;
          input += chunk.toString();
          if (input.length > 128) {
            socket.destroy();
            return;
          }
          if (!input.includes('\n')) return;
          handled = true;
          void this.execute(input.split('\n')[0].trim()).then(
            (result) => socket.end(JSON.stringify({ ok: true, result }) + '\n'),
            () =>
              socket.end(
                JSON.stringify({ ok: false, code: 'DIAGNOSTIC_FAILED' }) + '\n',
              ),
          );
        });
      });
      await new Promise<void>((resolve, reject) => {
        this.server!.once('error', reject);
        this.server!.listen(path, resolve);
      });
      await chmod(path, 0o600);
      Logger.warn(
        `API_DIAGNOSTIC_MODE: controle local privado em ${path}; nenhum teste iniciado.`,
        'Diagnostic',
      );
    } catch (error) {
      await this.onModuleDestroy();
      throw error;
    }
  }
  async onModuleDestroy() {
    this.closing = true;
    this.active?.abort.abort();
    await this.active?.work.catch(() => {});
    for (const socket of this.sockets) socket.destroy();
    if (this.server?.listening)
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
    if (this.directory)
      await rm(this.directory, { recursive: true, force: true });
  }
}
@Module({
  imports: [DatabaseModule],
  providers: [
    DiagnosticControl,
    { provide: APP_GUARD, useClass: DiagnosticHttpGuard },
  ],
})
export class DiagnosticModule {}
