import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Where the current HTTP request came from, so every audit row can say it without each caller passing it along.
 * `supportStaffId` is set only while a staff member is changing a family's settings with the owner's permission: audit rows
 * written in that time name the staff member, not the parent, so nothing support does can look like the parent's own action.
 */
export const requestContext = new AsyncLocalStorage<{ ip: string | null; client: string | null; supportStaffId?: string }>();
