"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  createGithubRepositorySourceService,
  isVerifiedFetchedPage,
  parseGithubRepositoryUrl
} = require("../crawler/github-repository-source-service.js");

test("GitHub repository source service fetches structured repository evidence", async () => {
  const requests = [];
  const service = createGithubRepositorySourceService({
    fetchImpl: async (url, options = {}) => {
      requests.push({ url: String(url), accept: options.headers?.Accept || "" });
      return githubResponse(url, options);
    },
    now: () => "2026-07-25T00:00:00.000Z",
    retryDelayMs: 0
  });

  const result = await service.fetchRepository("https://github.com/tile-ai/tilert");

  assert.equal(result.ok, true);
  assert.equal(result.repository, "tile-ai/tilert");
  assert.equal(result.pages.length, 7);
  assert.equal(result.pages.every((page) => isVerifiedFetchedPage(page)), true);
  assert.match(result.pages.find((page) => page.sourceKind === "github_readme").rawText, /ultra-low-latency/i);
  assert.match(result.pages.find((page) => page.sourceKind === "github_repository").rawText, /README fetch status: fetched/);
  assert.match(result.pages.find((page) => page.sourceKind === "github_repository").rawText, /Releases returned: 1/);
  assert.match(result.pages.find((page) => page.sourceKind === "github_issues").rawText, /Support Kimi/);
  assert.equal(requests.length, 7);
  assert.equal(requests.find((item) => item.url.endsWith("/readme")).accept, "application/vnd.github.raw+json");
});

test("GitHub repository parser accepts repository subpages and raw URLs", () => {
  assert.deepEqual(parseGithubRepositoryUrl("https://github.com/tile-ai/TileRT/issues"), {
    owner: "tile-ai",
    repo: "TileRT",
    key: "tile-ai/TileRT",
    canonicalUrl: "https://github.com/tile-ai/TileRT"
  });
  assert.equal(
    parseGithubRepositoryUrl("https://raw.githubusercontent.com/tile-ai/TileRT/main/README.md").key,
    "tile-ai/TileRT"
  );
  assert.equal(
    parseGithubRepositoryUrl("https://github.com/tile-ai/TileRT，查看仓库是否存在").key,
    "tile-ai/TileRT"
  );
  assert.equal(parseGithubRepositoryUrl("https://example.com/tile-ai/TileRT"), null);
});

test("GitHub repository source service returns Result failure for missing repositories", async () => {
  const service = createGithubRepositorySourceService({
    fetchImpl: async () => response({ message: "Not Found" }, 404),
    retryDelayMs: 0
  });

  const result = await service.fetchRepository("https://github.com/missing/repository");

  assert.equal(result.ok, false);
  assert.match(result.error, /GitHub HTTP 404/);
  assert.equal(result.pages.length, 0);
  assert.equal(result.attempts[0].fetchStatus, "failed");
});

test("GitHub repository source service marks optional endpoint failures as unknown", async () => {
  const service = createGithubRepositorySourceService({
    fetchImpl: async (url) => {
      if (String(url).endsWith("/repos/tile-ai/TileRT")) {
        return response({
          full_name: "tile-ai/TileRT",
          description: "Repository metadata remains available.",
          default_branch: "main",
          license: { spdx_id: "MIT" }
        });
      }
      return response({ message: "Forbidden" }, 403);
    },
    retryDelayMs: 0
  });

  const result = await service.fetchRepository("https://github.com/tile-ai/TileRT");
  const summary = result.pages.find((page) => page.sourceKind === "github_repository").rawText;

  assert.equal(result.ok, true);
  assert.match(summary, /README fetch status: unknown \(fetch failed HTTP 403\)/);
  assert.match(summary, /Releases returned: unknown/);
  assert.doesNotMatch(summary, /README fetch status: missing/);
});

test("GitHub repository source service propagates cancellation", async () => {
  const controller = new AbortController();
  controller.abort();
  const service = createGithubRepositorySourceService({
    fetchImpl: async () => assert.fail("aborted request should not reach fetch")
  });

  await assert.rejects(
    service.fetchRepository("https://github.com/tile-ai/TileRT", { signal: controller.signal }),
    { name: "AbortError" }
  );
});

function githubResponse(url, options = {}) {
  const value = String(url);
  if (value.endsWith("/repos/tile-ai/tilert")) {
    return response({
      full_name: "tile-ai/tilert",
      description: "Tile-Based Runtime for Ultra-Low-Latency LLM Inference",
      default_branch: "main",
      created_at: "2025-11-12T02:21:07Z",
      updated_at: "2026-07-24T15:34:23Z",
      pushed_at: "2026-07-14T14:42:58Z",
      stargazers_count: 1589,
      forks_count: 111,
      open_issues_count: 31,
      license: { spdx_id: "MIT" }
    });
  }
  if (value.endsWith("/readme")) {
    assert.equal(options.headers.Accept, "application/vnd.github.raw+json");
    return textResponse("# TileRT\n\nTile-Based Runtime for ultra-low-latency LLM inference.".repeat(4));
  }
  if (value.includes("/git/trees/main")) {
    return response({
      truncated: false,
      tree: [
        { type: "blob", path: "README.md", size: 20701 },
        { type: "blob", path: "tilert/generate.py", size: 3200 }
      ]
    });
  }
  if (value.includes("/commits?")) {
    return response([{
      sha: "a8368a612345",
      commit: { author: { date: "2026-07-14T14:42:57Z" }, message: "v0.1.5 release" }
    }]);
  }
  if (value.includes("/releases?")) {
    return response([{
      tag_name: "v0.1.4",
      published_at: "2026-06-02T09:39:58Z",
      name: "Faster Decoding",
      html_url: "https://github.com/tile-ai/TileRT/releases/tag/v0.1.4"
    }]);
  }
  if (value.includes("/issues?")) {
    return response([
      { number: 52, state: "open", created_at: "2026-07-20T06:51:52Z", title: "Feature request: Support Kimi" },
      { number: 50, title: "release", pull_request: {} }
    ]);
  }
  if (value.includes("/contributors?")) {
    return response([{ login: "lcy-seso", contributions: 12 }]);
  }
  return response({ message: "Not Found" }, 404);
}

function response(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
    text: async () => JSON.stringify(payload)
  };
}

function textResponse(text, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => JSON.parse(text),
    text: async () => text
  };
}
