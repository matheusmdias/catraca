import pg from 'pg';

// count(*) e sum(integer) voltam como int8; no domínio do Catraca cabem com folga em number.
pg.types.setTypeParser(pg.types.builtins.INT8, (value) => Number.parseInt(value, 10));

export type Db = pg.Pool;
export type DbClient = pg.PoolClient;
/** Qualquer coisa que execute SQL: o pool ou um client dentro de transação. */
export type Queryable = pg.Pool | pg.PoolClient;

export function createPool(connectionString: string, max = 10): pg.Pool {
  const pool = new pg.Pool({ connectionString, max });
  pool.on('error', (error) => {
    console.error('[db] erro em conexão ociosa do pool', error);
  });
  return pool;
}

/** Espera o banco aceitar conexões (útil na subida do container). */
export async function waitForDatabase(pool: pg.Pool, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < deadline) {
    try {
      await pool.query('SELECT 1');
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw new Error(`Banco indisponível após ${timeoutMs} ms`, { cause: lastError });
}
