process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-not-for-production-use-0123456789';
process.env.DATABASE_URL ??= 'postgresql://familyguard:familyguard_dev@localhost:5433/familyguard?schema=public';
process.env.FG_DISABLE_JOBS = '1';
// rate limiting is disabled for functional tests; tests/security.spec.ts re-enables it
process.env.FG_DISABLE_THROTTLE ??= '1';
