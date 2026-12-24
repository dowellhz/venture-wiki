"use strict";

const { Result } = require("../shared/result.js");
const { createPublicUrlPolicy } = require("../shared/public-url-policy.js");

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function createSafePublicHttpClient({
  fetchImpl = (...args) => globalThis.fetch(...args),
  urlPolicy = createPublicUrlPolicy(),
  maxRedirects = 5
} = {}) {
  async function fetchPublic(url, init = {}) {
    let currentUrl = String(url || "").trim();
    const redirectLimit = clampRedirects(maxRedirects);
    for (let redirectCount = 0; redirectCount <= redirectLimit; redirectCount += 1) {
      const validation = await urlPolicy.validate(currentUrl);
      if (!validation.ok) {
        return Result.fail(validation.error, {
          code: validation.code,
          url: validation.url,
          securityBlocked: true,
          redirectCount
        });
      }

      let response;
      try {
        response = await fetchImpl(validation.url, {
          ...init,
          redirect: "manual"
        });
      } catch (error) {
        if (init.signal?.aborted || error?.name === "AbortError") throw error;
        return Result.fail(error?.message || String(error), {
          code: "PUBLIC_FETCH_NETWORK",
          url: validation.url,
          securityBlocked: false,
          redirectCount
        });
      }

      const responseUrl = String(response?.url || "").trim();
      if (responseUrl && responseUrl !== validation.url) {
        const finalValidation = await urlPolicy.validate(responseUrl);
        if (!finalValidation.ok) {
          await cancelResponseBody(response);
          return Result.fail(finalValidation.error, {
            code: finalValidation.code,
            url: finalValidation.url,
            securityBlocked: true,
            redirectCount
          });
        }
        currentUrl = finalValidation.url;
      } else {
        currentUrl = validation.url;
      }

      const status = Number(response?.status || 0);
      const location = response?.headers?.get?.("location");
      if (!REDIRECT_STATUSES.has(status) || !location) {
        return Result.ok({
          response,
          url: currentUrl,
          redirectCount
        });
      }
      if (redirectCount >= redirectLimit) {
        await cancelResponseBody(response);
        return Result.fail("公开 URL 重定向次数过多", {
          code: "PUBLIC_URL_TOO_MANY_REDIRECTS",
          url: currentUrl,
          securityBlocked: true,
          redirectCount
        });
      }
      await cancelResponseBody(response);
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return Result.fail("公开 URL 重定向目标无效", {
          code: "PUBLIC_URL_REDIRECT_INVALID",
          url: currentUrl,
          securityBlocked: true,
          redirectCount
        });
      }
    }
    return Result.fail("公开 URL 重定向次数过多", {
      code: "PUBLIC_URL_TOO_MANY_REDIRECTS",
      url: currentUrl,
      securityBlocked: true
    });
  }

  return {
    fetch: fetchPublic,
    validateUrl: (url, options) => urlPolicy.validate(url, options)
  };
}

async function cancelResponseBody(response) {
  try {
    await response?.body?.cancel?.();
  } catch {}
}

function clampRedirects(value) {
  const parsed = Math.floor(Number(value));
  return Number.isFinite(parsed) ? Math.max(0, Math.min(10, parsed)) : 5;
}

module.exports = {
  createSafePublicHttpClient
};
