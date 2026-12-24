"use strict";

const { Result } = require("../shared/result.js");

function createPublicPageHostLimiter({
  maxConcurrentPerHost = 2,
  minStartIntervalMs = 250,
  acquireTimeoutMs = 15000,
  maxQueuedPerHost = 100,
  now = Date.now,
  setTimer = setTimeout,
  clearTimer = clearTimeout
} = {}) {
  const concurrency = clampPositiveInt(maxConcurrentPerHost, 2, 1, 20);
  const intervalMs = clampNonNegativeInt(minStartIntervalMs, 250, 60000);
  const defaultTimeoutMs = clampPositiveInt(acquireTimeoutMs, 15000, 50, 120000);
  const queueLimit = clampPositiveInt(maxQueuedPerHost, 100, 1, 1000);
  const hosts = new Map();

  async function acquire(value, options = {}) {
    const target = parsePublicHost(value);
    if (!target.ok) return target;
    const signal = options.signal || null;
    if (signal?.aborted) return abortedResult(target.hostname);

    const state = getHostState(target.hostname);
    const queuedAt = now();
    if (canStartImmediately(state, queuedAt)) {
      return grant(state, {
        hostname: target.hostname,
        queued: false,
        queuedAt
      });
    }
    if (state.queue.length >= queueLimit) {
      return Result.fail("公开网页同域名等待队列已满", {
        code: "PUBLIC_FETCH_HOST_QUEUE_FULL",
        hostname: target.hostname,
        hostThrottled: true,
        queued: false,
        activeCount: state.active,
        queueDepth: state.queue.length
      });
    }

    return new Promise((resolve) => {
      const ticket = {
        hostname: target.hostname,
        state,
        signal,
        resolve,
        queuedAt,
        activeAtEnqueue: state.active,
        queueDepthAtEnqueue: state.queue.length + 1,
        settled: false,
        timeout: null,
        onAbort: null
      };
      const timeoutMs = clampPositiveInt(options.timeoutMs, defaultTimeoutMs, 50, 120000);
      ticket.timeout = setTimer(() => {
        settleQueuedTicket(ticket, Result.fail("等待公开网页同域名抓取名额超时", {
          code: "PUBLIC_FETCH_HOST_LIMIT_TIMEOUT",
          hostname: ticket.hostname,
          hostThrottled: true,
          queued: true,
          waitedMs: elapsedSince(ticket.queuedAt),
          activeCount: ticket.state.active,
          queueDepth: ticket.state.queue.length
        }));
      }, timeoutMs);
      ticket.onAbort = () => {
        settleQueuedTicket(ticket, abortedResult(ticket.hostname, {
          queued: true,
          waitedMs: elapsedSince(ticket.queuedAt)
        }));
      };
      signal?.addEventListener?.("abort", ticket.onAbort, { once: true });
      state.queue.push(ticket);
      drain(state);
    });
  }

  function getHostState(hostname) {
    let state = hosts.get(hostname);
    if (!state) {
      state = {
        hostname,
        active: 0,
        lastStartedAt: Number.NEGATIVE_INFINITY,
        queue: [],
        timer: null
      };
      hosts.set(hostname, state);
    }
    return state;
  }

  function canStartImmediately(state, currentTime) {
    return state.active < concurrency
      && state.queue.length === 0
      && remainingStartDelay(state, currentTime) <= 0;
  }

  function grant(state, ticket) {
    if (ticket.settled) return null;
    ticket.settled = true;
    clearTicketWaiters(ticket);
    state.active += 1;
    state.lastStartedAt = now();
    let released = false;
    return Result.ok({
      hostname: ticket.hostname,
      queued: ticket.queued === true,
      waitedMs: elapsedSince(ticket.queuedAt),
      activeCount: state.active,
      queueDepth: state.queue.length,
      activeAtEnqueue: ticket.activeAtEnqueue || 0,
      queueDepthAtEnqueue: ticket.queueDepthAtEnqueue || 0,
      release: () => {
        if (released) return;
        released = true;
        state.active = Math.max(0, state.active - 1);
        drain(state);
      }
    });
  }

  function drain(state) {
    clearHostTimer(state);
    if (!state.queue.length) {
      cleanupIdleState(state);
      return;
    }
    if (state.active >= concurrency) return;

    const delayMs = remainingStartDelay(state, now());
    if (delayMs > 0) {
      state.timer = setTimer(() => {
        state.timer = null;
        drain(state);
      }, delayMs);
      return;
    }

    const ticket = nextWaitingTicket(state);
    if (!ticket) {
      cleanupIdleState(state);
      return;
    }
    ticket.queued = true;
    const acquisition = grant(state, ticket);
    ticket.resolve(acquisition);
    drain(state);
  }

  function nextWaitingTicket(state) {
    while (state.queue.length) {
      const ticket = state.queue.shift();
      if (!ticket.settled) return ticket;
    }
    return null;
  }

  function settleQueuedTicket(ticket, result) {
    if (ticket.settled) return;
    ticket.settled = true;
    clearTicketWaiters(ticket);
    const index = ticket.state.queue.indexOf(ticket);
    if (index >= 0) ticket.state.queue.splice(index, 1);
    ticket.resolve(result);
    drain(ticket.state);
  }

  function clearTicketWaiters(ticket) {
    if (ticket.timeout) {
      clearTimer(ticket.timeout);
      ticket.timeout = null;
    }
    ticket.signal?.removeEventListener?.("abort", ticket.onAbort);
  }

  function cleanupIdleState(state) {
    if (state.active > 0 || state.queue.length > 0) return;
    const delayMs = remainingStartDelay(state, now());
    if (delayMs > 0) {
      state.timer = setTimer(() => {
        state.timer = null;
        cleanupIdleState(state);
      }, delayMs);
      return;
    }
    hosts.delete(state.hostname);
  }

  function clearHostTimer(state) {
    if (!state.timer) return;
    clearTimer(state.timer);
    state.timer = null;
  }

  function remainingStartDelay(state, currentTime) {
    return Math.max(0, intervalMs - (currentTime - state.lastStartedAt));
  }

  function elapsedSince(startedAt) {
    return Math.max(0, now() - startedAt);
  }

  return {
    acquire,
    getStatus: (value) => {
      const target = parsePublicHost(value);
      if (!target.ok) return target;
      const state = hosts.get(target.hostname);
      return Result.ok({
        hostname: target.hostname,
        activeCount: state?.active || 0,
        queueDepth: state?.queue.length || 0
      });
    }
  };
}

function parsePublicHost(value) {
  try {
    const parsed = new URL(String(value || "").trim());
    if (!["http:", "https:"].includes(parsed.protocol) || !parsed.hostname) {
      throw new Error("unsupported public URL");
    }
    return Result.ok({ hostname: parsed.hostname.toLowerCase() });
  } catch {
    return Result.fail("公开网页 URL 无法用于同域名限流", {
      code: "PUBLIC_FETCH_HOST_INVALID",
      hostThrottled: false
    });
  }
}

function abortedResult(hostname, payload = {}) {
  return Result.fail("等待公开网页抓取名额时任务已取消", {
    code: "PUBLIC_FETCH_HOST_LIMIT_ABORTED",
    hostname,
    hostThrottled: true,
    aborted: true,
    ...payload
  });
}

function clampPositiveInt(value, fallback, min, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed)
    ? Math.max(min, Math.min(max, parsed))
    : fallback;
}

function clampNonNegativeInt(value, fallback, max) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed)
    ? Math.max(0, Math.min(max, parsed))
    : fallback;
}

module.exports = {
  createPublicPageHostLimiter,
  parsePublicHost
};
