// Utilidades do harness. Só módulos nativos do Node: roda num clone limpo, sem `npm install`.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = realpathSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..'));

export function fail(message) {
  console.error(`\n[catraca] ${message}\n`);
  process.exit(1);
}

function parsePort(text) {
  const port = Number(text);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) fail(`CATRACA_PORT inválida: "${text}"`);
  return port;
}

/**
 * Identidade desta cópia do repositório. O nome do projeto Compose deriva do caminho absoluto,
 * então cada clone/worktree tem containers, rede e volume próprios; `down` numa cópia nunca
 * derruba outra. A porta do produto vem de CATRACA_PORT (padrão 3000).
 */
export function instance() {
  const hash = createHash('sha256').update(ROOT).digest('hex').slice(0, 6);
  const slug = path.basename(ROOT).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'repo';
  const project = slug.startsWith('catraca') ? `${slug}-${hash}` : `catraca-${slug}-${hash}`;
  const port = parsePort(process.env.CATRACA_PORT ?? '3000');
  return { root: ROOT, project, port, webUrl: `http://localhost:${port}` };
}

/** `docker compose -p <projeto> ...` na raiz do repositório (respeita COMPOSE_FILE, se definido). */
export function compose(args, { capture = false } = {}) {
  const { project, port } = instance();
  const result = spawnSync('docker', ['compose', '-p', project, ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    env: { ...process.env, CATRACA_PORT: String(port) },
  });
  if (result.error) fail(`não foi possível executar o Docker: ${result.error.message}`);
  return result;
}

export function assertDocker() {
  const version = spawnSync('docker', ['compose', 'version'], { encoding: 'utf8' });
  if (version.error || version.status !== 0) {
    fail('é preciso ter o Docker com o Compose v2 (comando `docker compose`). Instale ou inicie o Docker e tente de novo.');
  }
  const info = spawnSync('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8' });
  if (info.status !== 0) fail('o daemon do Docker não está respondendo. Inicie o Docker e tente de novo.');
}

/** true se for possível ouvir na porta (ninguém a ocupa). */
export function isPortFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host: '0.0.0.0', exclusive: true }, () => server.close(() => resolve(true)));
  });
}

/** true se algo aceitar conexão TCP em localhost:port. */
export function portAnswers(port, timeoutMs = 1_000) {
  const tryHost = (host) =>
    new Promise((resolve) => {
      const socket = net.connect({ port, host });
      const done = (answered) => {
        socket.destroy();
        resolve(answered);
      };
      socket.setTimeout(timeoutMs, () => done(false));
      socket.once('connect', () => done(true));
      socket.once('error', () => done(false));
    });
  return Promise.all([tryHost('127.0.0.1'), tryHost('::1')]).then((results) => results.some(Boolean));
}

export async function waitForHttp(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
      last = `HTTP ${response.status}`;
    } catch (error) {
      last = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  fail(`${url} não respondeu 200 em ${timeoutMs / 1000}s (último resultado: ${last}).`);
}
