/**
 * Default authorized admin emails for the Krishna Shiksha Admin Panel.
 *
 * On backend startup these entries are inserted into the MongoDB
 * `krishna_shiksha_admins` collection using `$setOnInsert`, so:
 *  - Adding a new email here and pushing to git grants access automatically.
 *  - You can also add/revoke emails directly in MongoDB (`krishna_shiksha_admins`)
 *    without touching any env vars or redeploying.
 *  - Setting `isActive: false` in MongoDB will NOT be overwritten on restart.
 */
export const DEFAULT_KRISHNA_SHIKSHA_ADMINS: Array<{ email: string; name: string }> = [
  // Example:
  // { email: 'krishnashiksha@iskconghaziabad.com', name: 'Krishna Shiksha Coordinator' },
];
