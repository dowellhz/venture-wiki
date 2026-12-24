/**
 * @typedef {object} RetryContext
 * @property {number} attempt
 * @property {number} nextAttempt
 * @property {number} maxAttempts
 * @property {number} delayMs
 * @property {unknown} error
 */

/**
 * @typedef {object} RetryOptions
 * @property {number=} maxAttempts
 * @property {number=} baseDelayMs
 * @property {number=} maxDelayMs
 * @property {"fixed"|"linear"|"exponential"=} backoff
 * @property {((error: unknown, context: RetryContext) => boolean | Promise<boolean>)=} shouldRetry
 * @property {((context: RetryContext) => void | Promise<void>)=} onRetry
 * @property {((ms: number, signal?: AbortSignal | null) => Promise<void>)=} sleep
 * @property {AbortSignal | null=} signal
 */

/**
 * @template {(...args: any[]) => any} F
 * @param {F} fn
 * @param {RetryOptions} [options]
 * @returns {(...args: Parameters<F>) => Promise<Awaited<ReturnType<F>>>}
 */
function withRetry(fn, options = {}) {
  const {
    maxAttempts = 3,
    baseDelayMs = 1000,
    maxDelayMs = 0,
    backoff = "exponential",
    shouldRetry = () => true,
    onRetry = () => {},
    sleep: sleepFn = sleep,
    signal = null
  } = options;
  const attempts = Math.max(1, Math.floor(Number(maxAttempts) || 1));

  /**
   * @this {any}
   * @param {...Parameters<F>} args
   */
  async function retryableFn(...args) {
    /** @type {unknown} */
    let lastError = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      throwIfAborted(signal);
      try {
        return await fn.apply(this, args);
      } catch (error) {
        lastError = error;
        const context = {
          attempt,
          nextAttempt: attempt + 1,
          maxAttempts: attempts,
          delayMs: calculateRetryDelay({ attempt, baseDelayMs, maxDelayMs, backoff }),
          error
        };
        if (attempt >= attempts || !(await shouldRetry(error, context))) throw error;
        await onRetry(context);
        if (context.delayMs > 0) await sleepFn(context.delayMs, signal);
      }
    }
    throw lastError || new Error("Retry failed");
  }
  return retryableFn;
}

/**
 * @param {{attempt?: number, baseDelayMs?: number, maxDelayMs?: number, backoff?: "fixed"|"linear"|"exponential"}} [options]
 */
function calculateRetryDelay({ attempt = 1, baseDelayMs = 1000, maxDelayMs = 0, backoff = "exponential" } = {}) {
  const base = Math.max(0, Number(baseDelayMs) || 0);
  const currentAttempt = Math.max(1, Math.floor(Number(attempt) || 1));
  let delay = base;
  if (backoff === "linear") delay = base * currentAttempt;
  else if (backoff === "exponential") delay = base * (2 ** (currentAttempt - 1));
  else if (backoff !== "fixed") delay = base;
  const max = Math.max(0, Number(maxDelayMs) || 0);
  return max > 0 ? Math.min(delay, max) : delay;
}

/**
 * @param {number} ms
 * @param {AbortSignal | null} [signal]
 * @returns {Promise<void>}
 */
function sleep(ms, signal = null) {
  const delay = Math.max(0, Number(ms) || 0);
  if (delay <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    const timeout = setTimeout(done, delay);
    const abort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(createAbortError());
    };
    function done() {
      if (settled) return;
      settled = true;
      signal?.removeEventListener?.("abort", abort);
      resolve();
    }
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener?.("abort", abort, { once: true });
  });
}

/** @param {AbortSignal | null} [signal] */
function throwIfAborted(signal = null) {
  if (!signal?.aborted) return;
  if (typeof signal.throwIfAborted === "function") signal.throwIfAborted();
  throw createAbortError();
}

/** @returns {Error} */
function createAbortError() {
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

module.exports = {
  withRetry,
  calculateRetryDelay,
  sleep,
  createAbortError,
  throwIfAborted
};
