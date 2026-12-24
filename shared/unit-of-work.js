"use strict";

const ROLLBACK_RESULT = Symbol("unit-of-work.rollback");

/** @typedef {{ query: (sql: string, params?: unknown[]) => Promise<any> }} TransactionClient */

/**
 * @template T
 * @typedef {{ value: T, [ROLLBACK_RESULT]: true }} RollbackResult
 */

/**
 * @template T
 * @param {TransactionClient} client
 * @param {(client: TransactionClient, controls: { rollback: typeof rollback }) => Promise<T | RollbackResult<T>>} fn
 * @returns {Promise<T>}
 */
async function withTransaction(client, fn) {
  if (!client || typeof client.query !== "function") {
    throw new Error("withTransaction requires a client with query(sql, params)");
  }
  await client.query("BEGIN");
  try {
    const result = await fn(client, { rollback });
    if (isRollbackResult(result)) {
      await client.query("ROLLBACK");
      return result.value;
    }
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/** @template T @param {T} value @returns {RollbackResult<T>} */
function rollback(value) {
  return { [ROLLBACK_RESULT]: true, value };
}

/** @param {unknown} value @returns {value is RollbackResult<unknown>} */
function isRollbackResult(value) {
  return Boolean(value && typeof value === "object" && ROLLBACK_RESULT in value && value[ROLLBACK_RESULT] === true);
}

/**
 * @template T
 * @param {{connect: () => Promise<TransactionClient & {release: () => void}>}} pool
 * @param {(client: TransactionClient, controls: {rollback: typeof rollback}) => Promise<T | RollbackResult<T>>} fn
 * @returns {Promise<T>}
 */
async function withPooledTransaction(pool, fn) {
  if (typeof pool?.connect !== "function") throw new TypeError("Transaction pool must provide connect()");
  const client = await pool.connect();
  try {
    return await withTransaction(client, fn);
  } finally {
    client.release();
  }
}

module.exports = {
  withPooledTransaction,
  rollback,
  withTransaction
};
