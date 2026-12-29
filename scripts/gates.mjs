// npm run gates: instala dependências se preciso e roda todos os gates. Passa só se todos passarem.
import { spawnSync } from 'node:child_process';
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from './lib/instance.mjs';

function run(command, args) {
  const result = spawnSync(command, args, { cwd: ROOT, stdio: 'inherit' });
  return result.status === 0;
}

function ensureDependencies() {
  const hidden = path.join(ROOT, 'node_modules', '.package-lock.json');
  const lock = path.join(ROOT, 'package-lock.json');
  if (existsSync(hidden) && statSync(hidden).mtimeMs >= statSync(lock).mtimeMs) return true;
  console.log('[gates] instalando dependências (npm ci)...');
  return run('npm', ['ci', '--no-audit', '--no-fund']);
}

const steps = [
  { name: 'typecheck', description: 'tsc sem emitir', args: ['run', '-s', 'typecheck'] },
  { name: 'lint', description: 'eslint', args: ['run', '-s', 'lint'] },
  { name: 'check:docs', description: 'PRD, contratos, estado e relatórios', args: ['run', '-s', 'check:docs'] },
  { name: 'check:boundaries', description: 'imports entre features seguem o grafo do PRD', args: ['run', '-s', 'check:boundaries'] },
  { name: 'test', description: 'vitest (unitários + integração com Postgres efêmero)', args: ['run', '-s', 'test'] },
];

if (!ensureDependencies()) {
  console.error('\n[gates] FALHOU: não foi possível instalar as dependências.');
  process.exit(1);
}

const results = [];
for (const step of steps) {
  console.log(`\n[gates] ▶ ${step.name}: ${step.description}`);
  const started = Date.now();
  const ok = run('npm', step.args);
  results.push({ ...step, ok, seconds: ((Date.now() - started) / 1000).toFixed(1) });
}

console.log('\n[gates] resumo');
for (const result of results) {
  console.log(`  ${result.ok ? 'PASSOU' : 'FALHOU'}  ${result.name.padEnd(17)} ${result.seconds}s`);
}
const failed = results.filter((result) => !result.ok);
if (failed.length > 0) {
  console.error(`\n[gates] FALHOU: ${failed.map((result) => result.name).join(', ')}`);
  process.exit(1);
}
console.log('\n[gates] todos os gates passaram.');
