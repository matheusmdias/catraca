// npm run check:docs: confere a rastreabilidade PRD → contratos → estado → relatórios.
// Falha (código 1) se qualquer regra do processo SDD do projeto for quebrada.
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT as REPO_ROOT } from './lib/instance.mjs';
import { parseContract, parsePrd, readText, RULE_IDS } from './lib/prd.mjs';

// CATRACA_CHECK_ROOT permite rodar a checagem sobre outra cópia (usado nos testes do próprio checador).
const ROOT = process.env.CATRACA_CHECK_ROOT ?? REPO_ROOT;

const results = [];
function check(name, problems) {
  results.push({ name, problems });
}

const prd = parsePrd(readText(ROOT, 'docs/PRD.md'));
check('estrutura do PRD', prd.problems);

// 1. Features: ≥ 5, com ID, wave, pastas, provê e consome.
{
  const problems = [];
  if (prd.features.size < 5) problems.push(`PRD tem ${prd.features.size} features; o mínimo é 5`);
  for (const feature of prd.features.values()) {
    if (!feature.wave) problems.push(`${feature.id}: falta "Wave"`);
    if (!feature.folder) problems.push(`${feature.id}: falta "Pasta"`);
    if (!feature.code) problems.push(`${feature.id}: falta "Código"`);
    if (!feature.hasProvides) problems.push(`${feature.id}: falta "Provê"`);
    if (feature.consumes === null) problems.push(`${feature.id}: falta "Consome" (use — se não consome nada)`);
    for (const provider of feature.consumes ?? []) {
      if (!prd.features.has(provider)) problems.push(`${feature.id} consome ${provider}, que não existe`);
      if (provider === feature.id) problems.push(`${feature.id} consome a si mesma`);
    }
  }
  check(`features (${prd.features.size}) com ID, wave, provê e consome`, problems);
}

// 2. Grafo = declarações de "Consome".
const edgeKey = (from, to) => `${from}→${to}`;
const graphEdges = new Set(prd.edges.map(([from, to]) => edgeKey(from, to)));
{
  const problems = [];
  const declared = new Set();
  for (const feature of prd.features.values()) {
    for (const provider of feature.consumes ?? []) declared.add(edgeKey(provider, feature.id));
  }
  for (const edge of declared) if (!graphEdges.has(edge)) problems.push(`"Consome" declara ${edge}, ausente no grafo`);
  for (const edge of graphEdges) if (!declared.has(edge)) problems.push(`grafo tem ${edge}, que nenhum "Consome" declara`);
  for (const [from, to] of prd.edges) {
    if (!prd.features.has(from) || !prd.features.has(to)) problems.push(`aresta ${edgeKey(from, to)} cita feature inexistente`);
  }
  check(`grafo de dependências (${graphEdges.size} arestas) bate com "Consome"`, problems);
}

// 3. Waves: cada feature em uma wave, provedor antes do consumidor, alguma wave com ≥ 2.
{
  const problems = [];
  const waveOf = new Map();
  for (const [wave, ids] of prd.waves) {
    for (const id of ids) {
      if (waveOf.has(id)) problems.push(`${id} aparece em ${waveOf.get(id)} e ${wave}`);
      waveOf.set(id, wave);
    }
  }
  const waveNumber = (wave) => Number(String(wave).replace(/\D/g, ''));
  for (const feature of prd.features.values()) {
    if (!waveOf.has(feature.id)) problems.push(`${feature.id} não está em nenhuma wave da tabela`);
    else if (waveOf.get(feature.id) !== feature.wave) {
      problems.push(`${feature.id}: wave ${feature.wave} na seção da feature, ${waveOf.get(feature.id)} na tabela`);
    }
  }
  for (const [from, to] of prd.edges) {
    if (waveOf.has(from) && waveOf.has(to) && waveNumber(waveOf.get(from)) >= waveNumber(waveOf.get(to))) {
      problems.push(`${edgeKey(from, to)}: o provedor (${waveOf.get(from)}) precisa vir antes do consumidor (${waveOf.get(to)})`);
    }
  }
  const parallel = [...prd.waves].filter(([, ids]) => ids.length >= 2);
  if (parallel.length === 0) problems.push('nenhuma wave tem duas ou mais features');
  check(`waves (${prd.waves.size}; paralelas: ${parallel.map(([wave, ids]) => `${wave}=${ids.join('+')}`).join(', ') || 'nenhuma'})`, problems);
}

// 4. Critérios por feature: IDs únicos, ≥ 1 por feature, regras declaradas = regras citadas.
const criterionIds = new Set();
{
  const problems = [];
  for (const criterion of prd.criteria) {
    if (criterionIds.has(criterion.id)) problems.push(`critério duplicado: ${criterion.id}`);
    criterionIds.add(criterion.id);
    if (!prd.features.has(criterion.feature)) problems.push(`${criterion.id}: feature inexistente`);
    for (const rule of criterion.rules) if (!RULE_IDS.includes(rule)) problems.push(`${criterion.id}: regra desconhecida ${rule}`);
  }
  for (const feature of prd.features.values()) {
    const own = prd.criteria.filter((criterion) => criterion.feature === feature.id);
    if (own.length === 0) problems.push(`${feature.id} não tem critérios de aceite`);
    const cited = new Set(own.flatMap((criterion) => [...criterion.rules]));
    const declared = [...feature.rules].sort().join(', ');
    const actual = [...cited].sort().join(', ');
    if (declared !== actual) problems.push(`${feature.id}: "Regras" declara [${declared}] mas os critérios citam [${actual}]`);
  }
  check(`critérios por feature (${prd.criteria.length})`, problems);
}

// 5. Cross-feature: aresta existente, contrato de uma das pontas, toda aresta coberta.
{
  const problems = [];
  const covered = new Set();
  for (const criterion of prd.cross) {
    if (criterionIds.has(criterion.id)) problems.push(`critério duplicado: ${criterion.id}`);
    criterionIds.add(criterion.id);
    const key = edgeKey(criterion.from, criterion.to);
    if (!graphEdges.has(key)) problems.push(`${criterion.id}: aresta ${key} não está no grafo`);
    if (![criterion.from, criterion.to].includes(criterion.contract)) {
      problems.push(`${criterion.id}: contrato ${criterion.contract} não é ponta da aresta ${key}`);
    }
    for (const rule of criterion.rules) if (!RULE_IDS.includes(rule)) problems.push(`${criterion.id}: regra desconhecida ${rule}`);
    covered.add(key);
  }
  for (const edge of graphEdges) if (!covered.has(edge)) problems.push(`aresta ${edge} sem critério cross-feature`);
  check(`critérios cross-feature (${prd.cross.length}) cobrindo todas as arestas`, problems);
}

// 6. Cada regra R01–R13 citada em pelo menos um critério.
{
  const cited = new Set([...prd.criteria, ...prd.cross].flatMap((criterion) => [...criterion.rules]));
  const missing = RULE_IDS.filter((rule) => !cited.has(rule));
  check('regras R01–R13 citadas em critérios', missing.map((rule) => `${rule} não é citada em nenhum critério`));
}

check('seção de fora de escopo', prd.hasOutOfScope ? [] : ['PRD sem itens em "Fora de escopo"']);

// 7. Pastas das features e contratos: todo critério mapeado a itens que existem.
const mappedCross = new Map();
{
  const problems = [];
  for (const feature of prd.features.values()) {
    const folder = path.join(ROOT, feature.folder);
    for (const file of ['spec.md', 'plano.md', 'contrato.md']) {
      const full = path.join(folder, file);
      if (!existsSync(full) || statSync(full).size < 200) problems.push(`${feature.folder}/${file} ausente ou vazio`);
    }
    if (!existsSync(path.join(folder, 'reports'))) problems.push(`${feature.folder}/reports/ ausente`);
    if (!existsSync(path.join(folder, 'contrato.md'))) continue;

    const contract = parseContract(readFileSync(path.join(folder, 'contrato.md'), 'utf8').replace(/\r\n/g, '\n'));
    if (!contract.hasMappingSection) problems.push(`${feature.id}: contrato sem seção "Mapeamento"`);
    for (const item of contract.items) {
      if (!item.startsWith(`${feature.id}-C`)) problems.push(`${feature.id}: item ${item} com prefixo de outra feature`);
    }
    for (const [criterion, items] of contract.mapping) {
      if (!criterionIds.has(criterion)) problems.push(`${feature.id}: mapeia ${criterion}, que não existe no PRD`);
      if (criterion.startsWith('F') && !criterion.startsWith(`${feature.id}-`)) {
        problems.push(`${feature.id}: mapeia ${criterion}, critério de outra feature`);
      }
      if (items.length === 0) problems.push(`${feature.id}: ${criterion} mapeado sem itens`);
      for (const item of items) if (!contract.items.has(item)) problems.push(`${feature.id}: ${criterion} → ${item}, item inexistente`);
      if (criterion.startsWith('CF-')) mappedCross.set(criterion, [...(mappedCross.get(criterion) ?? []), feature.id]);
    }
    for (const criterion of prd.criteria.filter((entry) => entry.feature === feature.id)) {
      if (!contract.mapping.has(criterion.id)) problems.push(`${feature.id}: critério ${criterion.id} não está no mapeamento do contrato`);
    }
  }
  for (const criterion of prd.cross) {
    const mappedBy = mappedCross.get(criterion.id) ?? [];
    if (mappedBy.length === 0) problems.push(`${criterion.id} não aparece no mapeamento de nenhum contrato`);
    else if (!mappedBy.includes(criterion.contract)) {
      problems.push(`${criterion.id}: o PRD diz que o contrato da ${criterion.contract} o cobre, mas ele está em ${mappedBy.join(', ')}`);
    }
  }
  check('spec, plano e contrato por feature; todo critério mapeado a itens', problems);
}

// 8. Estado do projeto bate com o PRD e com as pastas de relatórios.
{
  const problems = [];
  let state = null;
  try {
    state = JSON.parse(readText(ROOT, 'docs/estado.json'));
  } catch (error) {
    problems.push(`docs/estado.json inválido: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (state) {
    const allowed = new Set(Object.keys(state.statusPossiveis ?? {}));
    const entries = new Map((state.features ?? []).map((entry) => [entry.id, entry]));
    for (const feature of prd.features.values()) {
      const entry = entries.get(feature.id);
      if (!entry) {
        problems.push(`${feature.id} ausente em docs/estado.json`);
        continue;
      }
      if (!allowed.has(entry.status)) problems.push(`${feature.id}: status "${entry.status}" fora de statusPossiveis`);
      if (entry.pasta !== feature.folder) problems.push(`${feature.id}: pasta "${entry.pasta}" difere do PRD (${feature.folder})`);
      if (entry.wave !== feature.wave) problems.push(`${feature.id}: wave "${entry.wave}" difere do PRD (${feature.wave})`);
      const reportsDir = path.join(ROOT, feature.folder, 'reports');
      const reports = existsSync(reportsDir) ? readdirSync(reportsDir).filter((file) => file.endsWith('.md')).sort() : [];
      const newest = reports.length > 0 ? `${feature.folder}/reports/${reports[reports.length - 1]}` : null;
      const latest = entry.relatorioMaisRecente;
      if (latest !== null && latest !== undefined && !existsSync(path.join(ROOT, latest))) {
        problems.push(`${feature.id}: relatorioMaisRecente "${latest}" não existe`);
      }
      if ((latest ?? null) !== newest) {
        problems.push(`${feature.id}: relatorioMaisRecente deveria ser ${newest ?? 'null'} (relatório mais novo da pasta), está ${latest ?? 'null'}`);
      }
      if (['aprovada', 'concluida'].includes(entry.status) && !(latest ?? '').endsWith('-aprovado.md')) {
        problems.push(`${feature.id}: status ${entry.status} exige relatório mais recente "...-aprovado.md"`);
      }
      if (entry.status === 'reprovada' && !(latest ?? '').endsWith('-reprovado.md')) {
        problems.push(`${feature.id}: status reprovada exige relatório mais recente "...-reprovado.md"`);
      }
      for (const report of reports) {
        if (!/^\d{4}-\d{2}-\d{2}T\d{4}-[0-9a-f]{7,40}-(aprovado|reprovado)\.md$/.test(report)) {
          problems.push(`${feature.id}: nome de relatório fora do padrão AAAA-MM-DDTHHMM-<sha>-<aprovado|reprovado>.md: ${report}`);
        }
      }
    }
    for (const id of entries.keys()) if (!prd.features.has(id)) problems.push(`docs/estado.json tem ${id}, que não está no PRD`);
  }
  check('docs/estado.json bate com o PRD e com os relatórios', problems);
}

// 9. Relatórios imutáveis: cada um aparece em no máximo um commit e não tem alteração pendente.
{
  const problems = [];
  const git = (args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  const hasHistory = git(['rev-parse', '--verify', 'HEAD']).status === 0;
  if (hasHistory) {
    const tracked = git(['ls-files', '--', 'docs/features/*/reports/*.md']).stdout.split('\n').filter(Boolean);
    for (const file of tracked) {
      const commits = git(['log', '--format=%H', '--', file]).stdout.split('\n').filter(Boolean);
      if (commits.length > 1) problems.push(`${file} foi alterado depois de commitado (${commits.length} commits)`);
    }
    const pending = git(['status', '--porcelain', '--', 'docs/features']).stdout.split('\n').filter(Boolean);
    for (const line of pending) {
      const [status, file] = [line.slice(0, 2), line.slice(3)];
      if (/reports\/.+\.md$/.test(file) && /[MDR]/.test(status) && !status.startsWith('?')) {
        problems.push(`${file}: relatório commitado com alteração pendente (${status.trim()})`);
      }
    }
  }
  check(hasHistory ? 'relatórios imutáveis (histórico do git)' : 'relatórios imutáveis (sem histórico git ainda; nada a conferir)', problems);
}

let failed = 0;
for (const result of results) {
  const ok = result.problems.length === 0;
  if (!ok) failed += 1;
  console.log(`${ok ? 'ok   ' : 'FALHA'}  ${result.name}`);
  for (const problem of result.problems) console.log(`         - ${problem}`);
}
const regras = RULE_IDS.length;
console.log(
  `\n[check:docs] ${prd.features.size} features, ${graphEdges.size} arestas, ${prd.criteria.length} critérios de feature, ` +
    `${prd.cross.length} cross-feature, ${regras} regras; ${failed === 0 ? 'tudo coerente.' : `${failed} grupo(s) com falha.`}`,
);
process.exit(failed === 0 ? 0 : 1);
