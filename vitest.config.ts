import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Um Postgres efêmero por execução (test/support/ephemeral-postgres.ts: rede Docker própria e porta
    // aleatória em 127.0.0.1); cada arquivo de teste ganha um banco próprio clonado do template migrado.
    // Nada é compartilhado entre worktrees.
    globalSetup: ['./test/global-setup.ts'],
    include: ['test/**/*.test.ts', 'src/**/*.test.ts'],
    testTimeout: 60_000,
    hookTimeout: 180_000,
    env: { NODE_ENV: 'test' },
  },
});
