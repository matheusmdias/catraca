// npm run up: sobe banco + web (migrações e seed rodam na subida do web) e espera o /health.
import { assertDocker, compose, fail, instance, isPortFree, waitForHttp } from './lib/instance.mjs';

const { project, port, webUrl } = instance();
assertDocker();

const running = compose(['ps', '--status', 'running', '-q', 'web'], { capture: true });
const alreadyRunning = running.status === 0 && running.stdout.trim() !== '';
if (!alreadyRunning && !(await isPortFree(port))) {
  fail(`a porta ${port} já está em uso. Libere-a ou escolha outra, por exemplo: CATRACA_PORT=3101 npm run up`);
}

console.log(`[up] projeto Compose "${project}", porta ${port}: construindo a imagem e subindo (a primeira vez demora mais)...`);
const result = compose(['up', '-d', '--build', '--wait', '--wait-timeout', '300']);
if (result.status !== 0) {
  console.error('\n[up] a subida falhou. Últimas linhas de log:');
  compose(['logs', '--no-color', '--tail', '80']);
  process.exit(result.status ?? 1);
}
await waitForHttp(`${webUrl}/health`, 60_000);

console.log(`
[up] Catraca no ar (seed carregada).
  Produto ($WEB):            ${webUrl}
  API de parceiros ($API):   ${webUrl}   (rotas em /api/partner/...)
  Chave de parceiro ($KEY):  ${process.env.CATRACA_PARTNER_API_KEY ?? 'catraca-parceiro-local'}
  Organizador A:             organizador.a@example.com / catraca123
  Organizador B:             organizador.b@example.com / catraca123
  Participante da seed:      participante@example.com / catraca123
  Para derrubar:             npm run down
`);
