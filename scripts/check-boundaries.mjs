// npm run check:boundaries: o código respeita o "provê/consome" do PRD.
// - uma feature só importa outra pelo index.ts dela e só se o PRD declarar que a consome;
// - src/web, src/shared, src/db e a configuração não importam features;
// - o ponto de composição (src/app.ts, src/main.ts, src/jobs.ts) pode importar tudo.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT as REPO_ROOT } from './lib/instance.mjs';
import { parsePrd, readText } from './lib/prd.mjs';

// CATRACA_CHECK_ROOT permite rodar a checagem sobre outra cópia (usado nos testes do próprio checador).
const ROOT = process.env.CATRACA_CHECK_ROOT ?? REPO_ROOT;

const prd = parsePrd(readText(ROOT, 'docs/PRD.md'));
const problems = [...prd.problems];

const featureByFolder = new Map();
for (const feature of prd.features.values()) {
  const folder = path.join(ROOT, feature.code);
  featureByFolder.set(path.relative(ROOT, folder), feature.id);
  if (!existsSync(path.join(folder, 'index.ts'))) problems.push(`${feature.id}: ${feature.code}/index.ts não existe`);
}
const provides = new Set(prd.edges.map(([from, to]) => `${from}→${to}`));
const COMPOSITION = new Set(['src/app.ts', 'src/main.ts', 'src/jobs.ts']);

function walk(dir) {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? walk(full) : full.endsWith('.ts') ? [full] : [];
  });
}

/** 'composition' | { feature: 'F3', folder } | 'shared' | 'unknown-feature' */
function areaOf(relative) {
  if (COMPOSITION.has(relative)) return 'composition';
  const match = /^src\/features\/([^/]+)\//.exec(relative);
  if (match) {
    const folder = `src/features/${match[1]}`;
    const feature = featureByFolder.get(folder);
    return feature ? { feature, folder } : 'unknown-feature';
  }
  return 'shared';
}

const IMPORT_PATTERN = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)|import\s+['"]([^'"]+)['"]/g;

const files = walk(path.join(ROOT, 'src'));
let imports = 0;
for (const file of files) {
  const relative = path.relative(ROOT, file).split(path.sep).join('/');
  const source = areaOf(relative);
  if (source === 'unknown-feature') {
    problems.push(`${relative}: pasta de feature que o PRD não declara em "Código"`);
    continue;
  }
  const text = readFileSync(file, 'utf8');
  for (const match of text.matchAll(IMPORT_PATTERN)) {
    const specifier = match[1] ?? match[2] ?? match[3];
    if (!specifier || !specifier.startsWith('.')) continue;
    imports += 1;
    const target = path
      .relative(ROOT, path.resolve(path.dirname(file), specifier.replace(/\.js$/, '.ts')))
      .split(path.sep)
      .join('/');
    const targetArea = areaOf(target);
    if (source === 'composition') continue;
    if (targetArea === 'unknown-feature') {
      problems.push(`${relative} importa ${target}, pasta de feature não declarada no PRD`);
    } else if (source === 'shared' && typeof targetArea === 'object') {
      problems.push(`${relative} (código compartilhado) importa a feature ${targetArea.feature} (${target})`);
    } else if (typeof source === 'object' && typeof targetArea === 'object' && source.feature !== targetArea.feature) {
      if (target !== `${targetArea.folder}/index.ts`) {
        problems.push(`${relative} importa ${target}: use só ${targetArea.folder}/index.ts da ${targetArea.feature}`);
      }
      if (!provides.has(`${targetArea.feature}→${source.feature}`)) {
        problems.push(`${relative}: ${source.feature} importa ${targetArea.feature}, mas o PRD não declara que ${source.feature} consome ${targetArea.feature}`);
      }
    } else if (typeof source === 'object' && targetArea === 'composition') {
      problems.push(`${relative} importa o ponto de composição (${target})`);
    }
  }
}

if (problems.length > 0) {
  console.log('FALHA  fronteiras entre features');
  for (const problem of problems) console.log(`         - ${problem}`);
  process.exit(1);
}
console.log(`ok     fronteiras entre features (${files.length} arquivos, ${imports} imports relativos conferidos)`);
