// npm run down: derruba tudo o que `npm run up` iniciou nesta cópia do repositório.
// Os dados ficam no volume (subir de novo reaproveita); `npm run down -- --volumes` apaga também os dados.
import { spawnSync } from 'node:child_process';
import { assertDocker, compose, fail, instance, portAnswers } from './lib/instance.mjs';

const { project, port } = instance();
assertDocker();

const wipe = process.argv.includes('--volumes') || process.argv.includes('-v');
const result = compose(['down', '--remove-orphans', ...(wipe ? ['--volumes'] : [])]);
if (result.status !== 0) process.exit(result.status ?? 1);

const leftovers = spawnSync('docker', ['ps', '-a', '-q', '--filter', `label=com.docker.compose.project=${project}`], {
  encoding: 'utf8',
});
if (leftovers.stdout.trim() !== '') fail(`ainda há containers do projeto ${project}: ${leftovers.stdout.trim()}`);

if (await portAnswers(port)) {
  console.warn(`[down] atenção: algo ainda responde na porta ${port}, mas não é um container deste projeto.`);
} else {
  console.log(`[down] projeto "${project}" parado: nenhum container dele existe e nada responde na porta ${port}.`);
}
if (wipe) console.log('[down] volume de dados removido.');
