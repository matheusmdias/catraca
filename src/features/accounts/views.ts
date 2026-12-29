import { html, type SafeHtml } from '../../web/html.js';

// Páginas de cadastro e login (spec da F1, §4 e §6). Funções puras: todo valor é escapado por `html`.
// Sem validação no navegador de propósito: as mensagens de erro vêm sempre do servidor, com os textos exatos.

export interface SignUpFormValues {
  readonly name: string;
  readonly email: string;
}

export interface LogInFormValues {
  readonly email: string;
  /** Caminho local seguro para voltar depois do login, ou null. */
  readonly next: string | null;
}

/** `<ul class="erros">` com um `<li data-form-error>` por mensagem (lido pelo scripts/avaliacao.sh). */
function formErrorList(errors: readonly string[]): SafeHtml | null {
  if (errors.length === 0) return null;
  return html`<ul class="erros">
${errors.map((message) => html`<li data-form-error>${message}</li>\n`)}</ul>`;
}

/** Formulário "Criar conta"; a senha nunca volta preenchida. */
export function signUpPage(values: SignUpFormValues, errors: readonly string[] = []): SafeHtml {
  return html`<h1>Criar conta</h1>
${formErrorList(errors)}
<form method="post" action="/cadastro" class="campos" data-signup-form>
  <label for="name">Nome</label>
  <input id="name" name="name" value="${values.name}" autocomplete="name">
  <label for="email">E-mail</label>
  <input id="email" name="email" value="${values.email}" inputmode="email" autocomplete="email">
  <label for="password">Senha</label>
  <input id="password" name="password" type="password" autocomplete="new-password">
  <p><button type="submit">Criar conta</button></p>
</form>
<p>Já tem conta? <a href="/entrar">Entrar</a></p>`;
}

/** Formulário "Entrar", com o `next` oculto quando houver; a senha nunca volta preenchida. */
export function logInPage(values: LogInFormValues, errors: readonly string[] = []): SafeHtml {
  return html`<h1>Entrar</h1>
${formErrorList(errors)}
<form method="post" action="/entrar" class="campos" data-login-form>
  ${values.next !== null && html`<input type="hidden" name="next" value="${values.next}">`}
  <label for="email">E-mail</label>
  <input id="email" name="email" value="${values.email}" inputmode="email" autocomplete="username">
  <label for="password">Senha</label>
  <input id="password" name="password" type="password" autocomplete="current-password">
  <p><button type="submit">Entrar</button></p>
</form>
<p>Ainda não tem conta? <a href="/cadastro">Criar conta</a></p>`;
}
