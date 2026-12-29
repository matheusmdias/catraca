import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const REPO = path.resolve(import.meta.dirname, '../..');
const copies: string[] = [];

/** Copia docs/ e src/ para uma pasta temporária, aplica a mutação e roda o checador sobre ela. */
function runOnMutatedCopy(script: string, mutate: (root: string) => void) {
  const root = mkdtempSync(path.join(tmpdir(), 'catraca-check-'));
  copies.push(root);
  cpSync(path.join(REPO, 'docs'), path.join(root, 'docs'), { recursive: true });
  cpSync(path.join(REPO, 'src'), path.join(root, 'src'), { recursive: true });
  mutate(root);
  const result = spawnSync(process.execPath, [path.join(REPO, 'scripts', script)], {
    env: { ...process.env, CATRACA_CHECK_ROOT: root },
    encoding: 'utf8',
  });
  return { status: result.status, output: result.stdout + result.stderr };
}

function edit(root: string, relative: string, change: (text: string) => string) {
  const file = path.join(root, relative);
  const before = readFileSync(file, 'utf8');
  const after = change(before);
  if (after === before) throw new Error(`mutação não alterou ${relative}`);
  writeFileSync(file, after);
}

afterEach(() => {
  for (const root of copies.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('esqueleto: checadores de rastreabilidade e fronteiras', () => {
  it('a cópia sem mutação passa nos dois checadores', () => {
    expect(runOnMutatedCopy('check-docs.mjs', () => undefined).status).toBe(0);
    expect(runOnMutatedCopy('check-boundaries.mjs', () => undefined).status).toBe(0);
  });

  it('aresta do grafo sem critério cross-feature reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      edit(root, 'docs/PRD.md', (text) => text.replace(/^\| CF-06 \|.*\n/m, '').replace(/^\| CF-07 \|.*\n/m, '')),
    );
    expect(status).toBe(1);
    expect(output).toContain('aresta F3→F4 sem critério cross-feature');
  });

  it('critério cross-feature fora de todos os contratos reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      edit(root, 'docs/features/F6-cancelamento/contrato.md', (text) => text.replace(/^\| CF-15 \|.*\n/m, '')),
    );
    expect(status).toBe(1);
    expect(output).toContain('CF-15 não aparece no mapeamento de nenhum contrato');
  });

  it('regra que nenhum critério cita reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      edit(root, 'docs/PRD.md', (text) => text.replaceAll('R10', 'R99')),
    );
    expect(status).toBe(1);
    expect(output).toContain('R10 não é citada em nenhum critério');
  });

  it('critério da feature fora do mapeamento do contrato reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      edit(root, 'docs/features/F5-check-in/contrato.md', (text) => text.replace(/^\| F5-CA08 \|.*\n/m, '')),
    );
    expect(status).toBe(1);
    expect(output).toContain('F5: critério F5-CA08 não está no mapeamento do contrato');
  });

  it('dependência dentro da mesma wave reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      edit(root, 'docs/PRD.md', (text) =>
        text.replace('- **Consome:** F2, F3\n  - **F2:** página de gestão (seção plugável), `requireOwnedEvent` e dados', '- **Consome:** F2, F3, F5\n  - **F2:** página de gestão (seção plugável), `requireOwnedEvent` e dados').replace('  F3 --> F7\n', '  F3 --> F7\n  F5 --> F7\n'),
      ),
    );
    expect(status).toBe(1);
    expect(output).toContain('F5→F7: o provedor (W4) precisa vir antes do consumidor (W4)');
  });

  it('estado que não aponta para o relatório mais novo reprova', () => {
    const { status, output } = runOnMutatedCopy('check-docs.mjs', (root) =>
      writeFileSync(path.join(root, 'docs/features/F1-contas-e-acesso/reports/2027-01-05T1430-1a2b3c4-aprovado.md'), '# relatório'),
    );
    expect(status).toBe(1);
    expect(output).toContain('F1: relatorioMaisRecente deveria ser docs/features/F1-contas-e-acesso/reports/2027-01-05T1430-1a2b3c4-aprovado.md');
  });

  it('feature importando outra sem dependência declarada reprova', () => {
    const { status, output } = runOnMutatedCopy('check-boundaries.mjs', (root) =>
      edit(root, 'src/features/dashboard/section.ts', (text) => `import { createCheckinSection } from '../checkin/index.js';\nvoid createCheckinSection;\n${text}`),
    );
    expect(status).toBe(1);
    expect(output).toContain('F7 importa F5, mas o PRD não declara que F7 consome F5');
  });

  it('import de arquivo interno de outra feature reprova', () => {
    const { status, output } = runOnMutatedCopy('check-boundaries.mjs', (root) =>
      edit(root, 'src/features/events/routes.ts', (text) => `import { requireOrganizer } from '../accounts/guards.js';\nvoid requireOrganizer;\n${text}`),
    );
    expect(status).toBe(1);
    expect(output).toContain('use só src/features/accounts/index.ts da F1');
  });

  it('código compartilhado importando feature reprova', () => {
    const { status, output } = runOnMutatedCopy('check-boundaries.mjs', (root) =>
      edit(root, 'src/web/layout.ts', (text) => `import { showcaseRouter } from '../features/showcase/index.js';\nvoid showcaseRouter;\n${text}`),
    );
    expect(status).toBe(1);
    expect(output).toContain('(código compartilhado) importa a feature F3');
  });
});
