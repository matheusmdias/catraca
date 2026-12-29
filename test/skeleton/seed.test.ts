import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkSeed, runSeed, SEED_USERS } from '../../src/db/seed.js';
import { createTestDatabase, type TestDatabase } from '../helpers/db.js';

const silent = () => undefined;

describe('esqueleto: seed', () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase();
  });
  afterAll(async () => {
    await database.destroy();
  });

  it('cria 2 organizadores e 1 participante e pode rodar de novo sem erro', async () => {
    await runSeed(database.db, silent);
    await runSeed(database.db, silent);
    const { rows } = await database.db.query<{ role: string; total: number }>(
      'SELECT role, count(*) AS total FROM users GROUP BY role ORDER BY role',
    );
    expect(rows).toEqual([
      { role: 'organizer', total: 2 },
      { role: 'participant', total: 1 },
    ]);
  });

  it('as credenciais documentadas no README conferem depois de rodar duas vezes', async () => {
    const results = await checkSeed(database.db);
    expect(results.map((result) => [result.email, result.ok])).toEqual(SEED_USERS.map((user) => [user.email, true]));
  });

  it('restaura a senha e o papel da seed se a conta tiver sido alterada', async () => {
    await database.db.query(`UPDATE users SET password_hash = 'x', role = 'participant' WHERE email = 'organizador.a@example.com'`);
    await runSeed(database.db, silent);
    const results = await checkSeed(database.db);
    expect(results.every((result) => result.ok)).toBe(true);
  });
});
