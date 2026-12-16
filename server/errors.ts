/**
 * Errors the storage layer and services throw for a request that cannot be
 * served. They carry an HTTP `status`, so `sendError` (http-guards.ts) and the
 * app's error handler answer them with that status and their message; routes
 * need not recognise them by their text.
 */

/** A user, project, diagram or element that does not exist (any more). */
export class NotFoundError extends Error {
  readonly status = 404;
}
