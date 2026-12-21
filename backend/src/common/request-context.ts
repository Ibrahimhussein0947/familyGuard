import { AsyncLocalStorage } from 'node:async_hooks';

/** Where the current HTTP request came from, so every audit row can say it without each caller passing it along. */
export const requestContext = new AsyncLocalStorage<{ ip: string | null; client: string | null }>();
