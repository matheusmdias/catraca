import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import pg from 'pg';

const execFileAsync = promisify(execFile);

/** Mesma imagem do compose.yaml, para os testes rodarem contra o Postgres que o produto usa. */
export const POSTGRES_IMAGE = 'postgres:17-alpine';
const LABEL = 'catraca.test';

async function docker(args: string[]): Promise<string> {
  const { stdout } = await execFileAsync('docker', args, { maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * Remove containers e redes de execuções anteriores cujo processo dono já morreu (ex.: Ctrl-C).
 * Nunca toca nos de execuções vivas, então worktrees rodando testes ao mesmo tempo não se atrapalham.
 */
async function removeOrphans(): Promise<void> {
  const containers = await docker(['ps', '-a', '--filter', `label=${LABEL}=1`, '--format', `{{.ID}} {{.Label "${LABEL}.pid"}}`]);
  for (const line of containers.split('\n').filter(Boolean)) {
    const [id, pid] = line.split(' ');
    if (id && !isProcessAlive(Number(pid))) await docker(['rm', '-f', id]).catch(() => undefined);
  }
  const networks = await docker(['network', 'ls', '--filter', `label=${LABEL}=1`, '--format', `{{.Name}} {{.Label "${LABEL}.pid"}}`]);
  for (const line of networks.split('\n').filter(Boolean)) {
    const [name, pid] = line.split(' ');
    if (name && !isProcessAlive(Number(pid))) await docker(['network', 'rm', name]).catch(() => undefined);
  }
}

async function waitUntilReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 2_000 });
    try {
      await client.connect();
      await client.query('SELECT 1');
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 250));
    } finally {
      await client.end().catch(() => undefined);
    }
  }
  throw new Error(`Postgres de teste não ficou pronto em ${timeoutMs} ms`, { cause: lastError });
}

export interface EphemeralPostgres {
  /** URL do banco `postgres` (administrativo), em 127.0.0.1 e porta aleatória. */
  readonly adminUrl: string;
  stop(): Promise<void>;
}

/**
 * Sobe um Postgres descartável só para esta execução de testes:
 * - rede Docker própria (catraca-test-<pid>-<rand>), nada de rede compartilhada;
 * - porta do host aleatória em 127.0.0.1 (`-p 127.0.0.1::5432`), nada de porta fixa;
 * - rótulo com o PID do dono, para limpeza de órfãos.
 */
export async function startEphemeralPostgres(): Promise<EphemeralPostgres> {
  await removeOrphans();
  const owner = String(process.pid);
  const network = `catraca-test-${owner}-${randomBytes(3).toString('hex')}`;
  await docker(['network', 'create', '--label', `${LABEL}=1`, '--label', `${LABEL}.pid=${owner}`, network]);
  let containerId = '';
  const stop = async () => {
    if (containerId) await docker(['rm', '-f', containerId]).catch(() => undefined);
    await docker(['network', 'rm', network]).catch(() => undefined);
  };
  try {
    containerId = await docker([
      'run', '-d', '--rm',
      '--name', network,
      '--network', network,
      '-p', '127.0.0.1::5432',
      '--label', `${LABEL}=1`,
      '--label', `${LABEL}.pid=${owner}`,
      '-e', 'POSTGRES_USER=catraca',
      '-e', 'POSTGRES_PASSWORD=catraca',
      '-e', 'POSTGRES_DB=postgres',
      POSTGRES_IMAGE,
      'postgres', '-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off', '-c', 'max_connections=300',
    ]);
    const mapping = await docker(['port', containerId, '5432/tcp']);
    const port = /:(\d+)\s*$/m.exec(mapping)?.[1];
    if (!port) throw new Error(`Porta publicada não encontrada: ${mapping}`);
    const adminUrl = `postgres://catraca:catraca@127.0.0.1:${port}/postgres`;
    await waitUntilReady(adminUrl, 90_000);
    return { adminUrl, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
