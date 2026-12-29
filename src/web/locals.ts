import type { CurrentUser } from './current-user.js';
import type { Flash } from './flash.js';

// Tipagem de res.locals compartilhada por todas as features.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Locals {
      currentUser: CurrentUser | null;
      flash: Flash | null;
    }
  }
}

export {};
