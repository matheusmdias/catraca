// Leitura estruturada do docs/PRD.md (usada por check-docs e check-boundaries). Só módulos nativos.
import { readFileSync } from 'node:fs';
import path from 'node:path';

export const RULE_IDS = Array.from({ length: 13 }, (_, index) => `R${String(index + 1).padStart(2, '0')}`);

export function readText(root, relative) {
  return readFileSync(path.join(root, relative), 'utf8').replace(/\r\n/g, '\n');
}

/** Divide o markdown em seções de nível 2 (`## Título`). */
function topSections(text) {
  const sections = [];
  const lines = text.split('\n');
  let current = null;
  for (const line of lines) {
    const heading = /^## (.+)$/.exec(line);
    if (heading) {
      current = { title: heading[1].trim(), lines: [] };
      sections.push(current);
    } else if (current) {
      current.lines.push(line);
    }
  }
  return sections.map((section) => ({ title: section.title, body: section.lines.join('\n') }));
}

function findSection(sections, pattern) {
  return sections.find((section) => pattern.test(section.title));
}

function splitCells(line) {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
}

function rulesIn(text) {
  return new Set(text.match(/R\d{2}/g) ?? []);
}

/**
 * Devolve { features, edges, waves, criteria, cross, harness, hasOutOfScope, problems }.
 * `problems` lista erros de estrutura encontrados durante a leitura.
 */
export function parsePrd(text) {
  const problems = [];
  const sections = topSections(text);

  const featuresSection = findSection(sections, /^\d+\.\s+Features\b/);
  const graphSection = findSection(sections, /Grafo de depend/i);
  const wavesSection = findSection(sections, /^\d+\.\s+Waves\b/);
  const criteriaSection = findSection(sections, /Critérios de aceite por feature/i);
  const crossSection = findSection(sections, /Critérios cross-feature/i);
  const harnessSection = findSection(sections, /Critérios de ambiente/i);
  const outOfScopeSection = findSection(sections, /Fora de escopo/i);
  for (const [name, section] of Object.entries({
    Features: featuresSection,
    Grafo: graphSection,
    Waves: wavesSection,
    'Critérios por feature': criteriaSection,
    'Critérios cross-feature': crossSection,
    'Fora de escopo': outOfScopeSection,
  })) {
    if (!section) problems.push(`PRD sem a seção "${name}"`);
  }

  // Features: "### F1 — Nome" seguido de linhas "- **Campo:** valor".
  const features = new Map();
  if (featuresSection) {
    const blocks = featuresSection.body.split(/^### /m).slice(1);
    for (const block of blocks) {
      const heading = /^(F\d+)\s+—\s+(.+)$/m.exec(block);
      if (!heading) continue;
      const [, id, name] = heading;
      const field = (label) => {
        const match = new RegExp(`^- \\*\\*${label}:\\*\\*\\s*(.*)$`, 'm').exec(block);
        return match ? match[1].trim() : null;
      };
      const unquote = (value) => (value ?? '').replace(/`/g, '').trim();
      const consumesLine = field('Consome');
      const feature = {
        id,
        name: name.trim(),
        wave: field('Wave'),
        folder: unquote(field('Pasta')),
        code: unquote(field('Código')),
        rules: rulesIn(field('Regras') ?? ''),
        consumes: consumesLine === null ? null : [...new Set(consumesLine.match(/F\d+/g) ?? [])],
        hasProvides: /^- \*\*Provê:\*\*/m.test(block),
      };
      if (features.has(id)) problems.push(`feature ${id} declarada duas vezes`);
      features.set(id, feature);
    }
  }

  // Grafo: arestas "F1 --> F2" dentro do bloco mermaid.
  const edges = [];
  if (graphSection) {
    const mermaid = /```mermaid\n([\s\S]*?)```/.exec(graphSection.body);
    if (!mermaid) problems.push('seção do grafo sem bloco ```mermaid');
    for (const line of (mermaid?.[1] ?? '').split('\n')) {
      const edge = /^\s*(F\d+)(?:\[[^\]]*\])?\s*-->\s*(F\d+)(?:\[[^\]]*\])?\s*$/.exec(line);
      if (edge) edges.push([edge[1], edge[2]]);
    }
  }

  // Waves: linhas de tabela "| W4 | F4, F5, F7 | ... |".
  const waves = new Map();
  if (wavesSection) {
    for (const line of wavesSection.body.split('\n')) {
      const cells = /^\|\s*W\d+\s*\|/.test(line) ? splitCells(line) : null;
      if (cells) waves.set(cells[0], cells[1].match(/F\d+/g) ?? []);
    }
  }

  // Critérios por feature: "| F1-CA01 | texto | R13 |".
  const criteria = [];
  if (criteriaSection) {
    for (const line of criteriaSection.body.split('\n')) {
      if (!/^\|\s*F\d+-CA\d+\s*\|/.test(line)) continue;
      const cells = splitCells(line);
      if (cells.length !== 3) problems.push(`critério com ${cells.length} colunas (esperado 3): ${cells[0]}`);
      criteria.push({ id: cells[0], feature: cells[0].split('-')[0], text: cells[1] ?? '', rules: rulesIn(cells[2] ?? '') });
    }
  }

  // Cross-feature: "| CF-01 | F1 → F2 | texto | R13 | F2 |".
  const cross = [];
  if (crossSection) {
    for (const line of crossSection.body.split('\n')) {
      if (!/^\|\s*CF-\d+\s*\|/.test(line)) continue;
      const cells = splitCells(line);
      const edge = /^(F\d+)\s*(?:→|->)\s*(F\d+)$/.exec(cells[1] ?? '');
      if (cells.length !== 5 || !edge) {
        problems.push(`critério cross-feature mal formado: ${cells[0]}`);
        continue;
      }
      cross.push({ id: cells[0], from: edge[1], to: edge[2], text: cells[2], rules: rulesIn(cells[3]), contract: cells[4] });
    }
  }

  const harness = [];
  if (harnessSection) {
    for (const line of harnessSection.body.split('\n')) {
      if (/^\|\s*H-\d+\s*\|/.test(line)) harness.push(splitCells(line)[0]);
    }
  }

  const hasOutOfScope = Boolean(outOfScopeSection && /^- \S/m.test(outOfScopeSection.body));
  return { features, edges, waves, criteria, cross, harness, hasOutOfScope, problems };
}

/** Itens (### F3-C01 — ...) e mapeamento (| F3-CA01 | F3-C01, F3-C02 |) de um contrato. */
export function parseContract(text) {
  const items = new Set();
  for (const match of text.matchAll(/^### (F\d+-C\d+)\b/gm)) items.add(match[1]);
  const mapping = new Map();
  const mappingSection = text.split(/^## /m).find((section) => /^\d+\.\s+Mapeamento/.test(section));
  for (const line of (mappingSection ?? '').split('\n')) {
    const row = /^\|\s*((?:F\d+-CA|CF-)\d+)\s*\|\s*([^|]*)\|/.exec(line);
    if (row) mapping.set(row[1], (row[2].match(/F\d+-C\d+/g) ?? []).map((item) => item.trim()));
  }
  return { items, mapping, hasMappingSection: Boolean(mappingSection) };
}
