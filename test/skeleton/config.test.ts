import { describe, expect, it } from 'vitest';
import { DEFAULT_PARTNER_API_KEY, loadConfig } from '../../src/config.js';

const base = { DATABASE_URL: 'postgres://u:p@localhost:5432/db' };

describe('esqueleto: configuração', () => {
  it('o padrão segue o brief: gateway com fator 1 e chave de parceiro documentada', () => {
    const config = loadConfig({ ...base, NODE_ENV: 'production' });
    expect(config.gatewayDelayFactor).toBe(1);
    expect(config.partnerApiKey).toBe(DEFAULT_PARTNER_API_KEY);
    expect(config.port).toBe(3000);
    expect(config.runMigrations).toBe(false);
  });

  it('fator de atraso diferente de 1 só é aceito em test/development', () => {
    expect(loadConfig({ ...base, NODE_ENV: 'test', GATEWAY_DELAY_FACTOR: '0.01' }).gatewayDelayFactor).toBe(0.01);
    expect(loadConfig({ ...base, NODE_ENV: 'development', GATEWAY_DELAY_FACTOR: '0' }).gatewayDelayFactor).toBe(0);
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', GATEWAY_DELAY_FACTOR: '0.5' })).toThrow(/GATEWAY_DELAY_FACTOR/);
  });

  it('recusa valores inválidos com mensagem clara', () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL/);
    expect(() => loadConfig({ ...base, GATEWAY_DELAY_FACTOR: '2' })).toThrow(/GATEWAY_DELAY_FACTOR/);
    expect(() => loadConfig({ ...base, RUN_SEED: 'talvez' })).toThrow(/RUN_SEED/);
  });

  it('lê as flags de migração e seed', () => {
    const config = loadConfig({ ...base, RUN_MIGRATIONS: 'true', RUN_SEED: '1' });
    expect(config.runMigrations).toBe(true);
    expect(config.runSeed).toBe(true);
  });
});
