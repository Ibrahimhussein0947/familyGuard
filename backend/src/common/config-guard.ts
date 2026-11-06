/**
 * Refuses to start a production process with settings that exist only for tests or development.
 * Returns the list of problems (empty = fine) so it can be unit tested; main.ts throws if the list is not empty.
 */
export function productionConfigProblems(env: NodeJS.ProcessEnv): string[] {
  if (env.NODE_ENV !== 'production') return [];
  const problems: string[] = [];
  if (env.FG_DISABLE_THROTTLE === '1') problems.push('FG_DISABLE_THROTTLE=1 turns off rate limiting; it is for tests only');
  if (env.FG_DISABLE_JOBS === '1') problems.push('FG_DISABLE_JOBS=1 turns off command expiry, retention and weekly summaries; it is for tests only');
  if (!env.DATABASE_URL) problems.push('DATABASE_URL is required');
  else if (/familyguard_dev/.test(env.DATABASE_URL)) problems.push('DATABASE_URL still uses the development password');
  if (!env.JWT_SECRET || env.JWT_SECRET.length < 32) problems.push('JWT_SECRET (at least 32 characters) is required');
  if (!env.COMMAND_SIGNING_PRIVATE_KEY) problems.push('COMMAND_SIGNING_PRIVATE_KEY is required');
  if (env.TRUST_PROXY !== '1') problems.push('TRUST_PROXY=1 is required behind the load balancer, otherwise every client shares one rate-limit bucket');
  if ((env.CORS_ORIGINS ?? '').includes('*')) problems.push('CORS_ORIGINS must list explicit origins, not *');
  return problems;
}
