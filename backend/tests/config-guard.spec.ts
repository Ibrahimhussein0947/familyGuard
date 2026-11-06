import { productionConfigProblems } from '../src/common/config-guard';

const good = {
  NODE_ENV: 'production', DATABASE_URL: 'postgresql://app:s3cret@db.internal:5432/fg', JWT_SECRET: 'x'.repeat(40),
  COMMAND_SIGNING_PRIVATE_KEY: 'base64key', TRUST_PROXY: '1', CORS_ORIGINS: 'https://app.example.com',
} as NodeJS.ProcessEnv;

describe('production configuration guard', () => {
  it('accepts a complete production configuration', () => {
    expect(productionConfigProblems(good)).toEqual([]);
  });

  it('does not interfere outside production (tests and local development)', () => {
    expect(productionConfigProblems({ NODE_ENV: 'test', FG_DISABLE_THROTTLE: '1' } as NodeJS.ProcessEnv)).toEqual([]);
    expect(productionConfigProblems({} as NodeJS.ProcessEnv)).toEqual([]);
  });

  it('refuses test-only switches in production', () => {
    expect(productionConfigProblems({ ...good, FG_DISABLE_THROTTLE: '1' })[0]).toMatch(/rate limiting/);
    expect(productionConfigProblems({ ...good, FG_DISABLE_JOBS: '1' })[0]).toMatch(/weekly summaries/);
  });

  it('refuses missing or weak secrets and the development database password', () => {
    expect(productionConfigProblems({ ...good, JWT_SECRET: 'short' }).join()).toMatch(/JWT_SECRET/);
    expect(productionConfigProblems({ ...good, COMMAND_SIGNING_PRIVATE_KEY: undefined }).join()).toMatch(/COMMAND_SIGNING/);
    expect(productionConfigProblems({ ...good, DATABASE_URL: undefined }).join()).toMatch(/DATABASE_URL is required/);
    expect(productionConfigProblems({ ...good, DATABASE_URL: 'postgresql://familyguard:familyguard_dev@db/fg' }).join()).toMatch(/development password/);
  });

  it('requires TRUST_PROXY behind the load balancer and explicit CORS origins', () => {
    expect(productionConfigProblems({ ...good, TRUST_PROXY: undefined }).join()).toMatch(/TRUST_PROXY/);
    expect(productionConfigProblems({ ...good, CORS_ORIGINS: '*' }).join()).toMatch(/CORS_ORIGINS/);
  });

  it('reports every problem at once', () => {
    expect(productionConfigProblems({ NODE_ENV: 'production' } as NodeJS.ProcessEnv).length).toBeGreaterThanOrEqual(4);
  });
});
