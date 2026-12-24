"use strict";

/**
 * @typedef {Object} ProfileExecutionContext
 * @property {AbortSignal} [signal]
 * @property {string} [taskId]
 * @property {string} [actor]
 * @property {boolean} [retainGeneratedOnAbort]
 * @property {{restore: () => unknown, save: (artifact: unknown) => Promise<unknown>}} [profileProgress]
 * @property {(event: Record<string, unknown>) => void} [reportProgress]
 */

/**
 * @param {{sources?: unknown[], versions?: unknown[], context: ProfileExecutionContext}} request
 * @returns {{sources: unknown[], versions: unknown[], context: ProfileExecutionContext}}
 */
function createProfileExecutionRequest(request) {
  if (!request?.context || typeof request.context !== "object" || Array.isArray(request.context)) {
    throw new TypeError("Profile generation requires context; execution metadata cannot be passed as meta");
  }
  const { signal } = request.context;
  if (signal && typeof signal.throwIfAborted !== "function") throw new TypeError("Profile context.signal must be an AbortSignal");
  signal?.throwIfAborted();
  return { sources: request.sources || [], versions: request.versions || [], context: request.context };
}

module.exports = { createProfileExecutionRequest };
