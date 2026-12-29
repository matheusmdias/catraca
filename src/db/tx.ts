import type { Db, DbClient } from './pool.js';

/**
 * Executa `work` numa transação (READ COMMITTED). Faz COMMIT se `work` resolver e ROLLBACK se lançar.
 * Regra do projeto: toda escrita que mexe em vagas ou status de ingresso passa por aqui.
 */
export async function withTransaction<T>(db: Db, work: (client: DbClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  let broken = false;
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      broken = true;
    }
    throw error;
  } finally {
    client.release(broken);
  }
}
