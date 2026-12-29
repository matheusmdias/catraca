import type { Response } from 'express';
import type { CurrentUser } from './current-user.js';
import type { Flash } from './flash.js';
import { html, raw, type SafeHtml } from './html.js';

// Visual não é avaliado; o CSS só garante leitura confortável.
const STYLES = `
  :root { font-family: system-ui, sans-serif; color: #1f2328; background: #f6f8fa; }
  body { margin: 0; }
  .topo { display: flex; gap: 1.5rem; align-items: center; padding: .75rem 1.5rem; background: #111827; }
  .topo a, .topo span, .topo button { color: #f9fafb; }
  .marca { font-weight: 700; text-decoration: none; font-size: 1.2rem; }
  nav { display: flex; gap: 1rem; align-items: center; flex-wrap: wrap; }
  nav form { display: inline; margin: 0; }
  nav button { background: none; border: 1px solid #9ca3af; border-radius: 4px; cursor: pointer; padding: .15rem .6rem; }
  main { max-width: 960px; margin: 1.5rem auto; padding: 0 1.5rem; }
  .flash { padding: .6rem .9rem; border-radius: 6px; background: #e0f2fe; }
  .flash-success { background: #dcfce7; } .flash-error { background: #fee2e2; }
  .em-construcao { color: #6b7280; font-style: italic; }
  table { border-collapse: collapse; width: 100%; background: #fff; }
  th, td { border: 1px solid #d0d7de; padding: .4rem .6rem; text-align: left; }
  form.campos label { display: block; margin: .5rem 0 .15rem; }
  input, button { font: inherit; }
  section { background: #fff; border: 1px solid #d0d7de; border-radius: 8px; padding: .5rem 1rem 1rem; margin: 1rem 0; }
  .rodape { text-align: center; color: #6b7280; padding: 2rem 0; font-size: .85rem; }
`;

function navigation(user: CurrentUser | null): SafeHtml {
  return html`<nav aria-label="Navegação principal">
    <a href="/">Vitrine</a>
    ${user?.role === 'participant' && html`<a href="/meus-ingressos">Meus ingressos</a>`}
    ${user?.role === 'organizer' && html`<a href="/organizador/eventos">Área do organizador</a>`}
    ${user
      ? html`<span class="usuario" data-current-user-role="${user.role}">Olá, ${user.name}</span>
        <form method="post" action="/sair"><button type="submit">Sair</button></form>`
      : html`<a href="/entrar">Entrar</a> <a href="/cadastro">Criar conta</a>`}
  </nav>`;
}

export interface RenderPageInput {
  title: string;
  body: SafeHtml;
  currentUser: CurrentUser | null;
  flash: Flash | null;
}

/** Layout base de todas as páginas: navegação conforme o papel, flash global e conteúdo. */
export function renderPage({ title, body, currentUser, flash }: RenderPageInput): string {
  const globalFlash = flash && flash.scope === undefined ? flash : null;
  return html`<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · Catraca</title>
<style>${raw(STYLES)}</style>
</head>
<body>
<header class="topo"><a class="marca" href="/">Catraca</a>${navigation(currentUser)}</header>
<main>
${globalFlash && html`<p class="flash flash-${globalFlash.kind}" role="status" data-flash="${globalFlash.kind}">${globalFlash.text}</p>`}
${body}
</main>
<footer class="rodape">Catraca · ingressos para eventos pequenos</footer>
</body>
</html>
`.value;
}

export interface PageOptions {
  title: string;
  body: SafeHtml;
  status?: number;
}

/** Renderiza a página com o usuário e o flash da requisição. */
export function sendPage(res: Response, { title, body, status = 200 }: PageOptions): void {
  const page = renderPage({
    title,
    body,
    currentUser: res.locals.currentUser ?? null,
    flash: res.locals.flash ?? null,
  });
  res.status(status).type('html').send(page);
}
