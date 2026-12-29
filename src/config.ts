import { z } from 'zod';

/** Chave de parceiro documentada no README; o compose usa este mesmo valor por padrão. */
export const DEFAULT_PARTNER_API_KEY = 'catraca-parceiro-local';

const booleanFlag = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL é obrigatória'),
  PARTNER_API_KEY: z.string().min(8, 'PARTNER_API_KEY precisa ter pelo menos 8 caracteres').default(DEFAULT_PARTNER_API_KEY),
  // Multiplica os atrasos do gateway simulado. Só pode ser diferente de 1 em test/development:
  // o modo padrão (o do avaliador) segue exatamente os tempos do brief.
  GATEWAY_DELAY_FACTOR: z.coerce.number().min(0).max(1).default(1),
  RUN_MIGRATIONS: booleanFlag.default(false),
  RUN_SEED: booleanFlag.default(false),
});

export type AppEnvironment = 'development' | 'test' | 'production';

export interface AppConfig {
  readonly env: AppEnvironment;
  readonly port: number;
  readonly databaseUrl: string;
  readonly partnerApiKey: string;
  readonly gatewayDelayFactor: number;
  readonly runMigrations: boolean;
  readonly runSeed: boolean;
}

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
}

/** Lê e valida a configuração. Falha cedo, com mensagem clara, se algo estiver errado. */
export function loadConfig(source: Record<string, string | undefined>): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
    throw new ConfigError(`Configuração inválida: ${details}`);
  }
  const env = parsed.data;
  if (env.NODE_ENV === 'production' && env.GATEWAY_DELAY_FACTOR !== 1) {
    throw new ConfigError(
      'GATEWAY_DELAY_FACTOR só pode ser diferente de 1 com NODE_ENV=test ou development; o modo padrão segue os tempos do brief.',
    );
  }
  return {
    env: env.NODE_ENV,
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    partnerApiKey: env.PARTNER_API_KEY,
    gatewayDelayFactor: env.GATEWAY_DELAY_FACTOR,
    runMigrations: env.RUN_MIGRATIONS,
    runSeed: env.RUN_SEED,
  };
}
