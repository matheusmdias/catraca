export type UserRole = 'organizer' | 'participant';

/** Usuário da requisição atual; `res.locals.currentUser` é preenchido pela F1 (null = visitante). */
export interface CurrentUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: UserRole;
}
