import { Router } from 'express';
import type { AppDeps } from '../../deps.js';
import { setFlash } from '../../web/flash.js';
import { sendPage } from '../../web/layout.js';
import { destinationAfterLogin, logIn, logOut, safeLocalPath, signUp, welcomeMessage } from './service.js';
import { clearSessionCookie, readSessionToken, setSessionCookie } from './session-cookie.js';
import { logInPage, signUpPage } from './views.js';

/** Campo de texto de um formulário ou da query; ausente, repetido (vira array) ou de outro tipo vale ''. */
function textField(source: unknown, name: string): string {
  if (typeof source !== 'object' || source === null) return '';
  const value = (source as Record<string, unknown>)[name];
  return typeof value === 'string' ? value : '';
}

/** /cadastro, /entrar e POST /sair (spec da F1, §4). */
export function accountsRouter(deps: AppDeps): Router {
  const router = Router();

  router.get('/cadastro', (_req, res) => {
    sendPage(res, { title: 'Criar conta', body: signUpPage({ name: '', email: '' }) });
  });

  router.post('/cadastro', async (req, res) => {
    // Qualquer campo `role` enviado é ignorado: o serviço só cria participante.
    const form = {
      name: textField(req.body, 'name'),
      email: textField(req.body, 'email'),
      password: textField(req.body, 'password'),
    };
    const result = await signUp(deps, form);
    if (!result.ok) {
      sendPage(res, {
        status: 422,
        title: 'Criar conta',
        body: signUpPage({ name: form.name, email: form.email }, result.errors),
      });
      return;
    }
    setSessionCookie(res, result.sessionToken);
    setFlash(res, { kind: 'success', text: welcomeMessage(result.user.name) });
    res.redirect(303, '/');
  });

  router.get('/entrar', (req, res) => {
    const next = safeLocalPath(textField(req.query, 'next'));
    sendPage(res, { title: 'Entrar', body: logInPage({ email: '', next }) });
  });

  router.post('/entrar', async (req, res) => {
    const email = textField(req.body, 'email');
    const next = safeLocalPath(textField(req.body, 'next'));
    const result = await logIn(deps, { email, password: textField(req.body, 'password') });
    if (!result.ok) {
      sendPage(res, { status: 422, title: 'Entrar', body: logInPage({ email, next }, [result.error]) });
      return;
    }
    setSessionCookie(res, result.sessionToken);
    res.redirect(303, destinationAfterLogin(result.user, next));
  });

  router.post('/sair', async (req, res) => {
    const token = readSessionToken(req);
    if (token) await logOut(deps, token);
    clearSessionCookie(res);
    res.redirect(303, '/');
  });

  return router;
}
