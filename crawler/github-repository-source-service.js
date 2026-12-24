"use strict";

const { createHash } = require("node:crypto");
const { Result } = require("../shared/result.js");
const { withRetry } = require("../shared/retry.js");
const { Cache } = require("../shared/cache.js");

function createGithubRepositorySourceService({
  fetchImpl = globalThis.fetch,
  authorizationToken = "",
  now = () => new Date().toISOString(),
  cache = null,
  cacheTtlMs = 10 * 60 * 1000,
  maxAttempts = 3,
  retryDelayMs = 500
} = {}) {
  const repositoryCache = cache || new Cache({
    name: "github-repository-sources",
    ttlMs: cacheTtlMs,
    maxSize: 200
  });

  function supports(url) {
    return Boolean(parseGithubRepositoryUrl(url));
  }

  async function fetchRepository(url, context = {}) {
    const repository = parseGithubRepositoryUrl(url);
    if (!repository) return Result.fail("不是可识别的 GitHub 仓库 URL", { pages: [], attempts: [] });
    const cacheKey = repository.key.toLowerCase();
    const cached = repositoryCache.get(cacheKey);
    if (cached) return Result.ok({ ...cached, cached: true });
    try {
      const fetchedAt = now();
      const apiBase = `https://api.github.com/repos/${encodeURIComponent(repository.owner)}/${encodeURIComponent(repository.repo)}`;
      const metadata = await requestJson(apiBase, context.signal);
      const branch = String(metadata.default_branch || "main");
      const endpointResults = await Promise.all([
        requestOptional(`${apiBase}/readme`, context.signal, {
          accept: "application/vnd.github.raw+json",
          responseType: "text",
          allowNotFound: true
        }),
        requestOptional(`${apiBase}/git/trees/${encodeURIComponent(branch)}?recursive=1`, context.signal),
        requestOptional(`${apiBase}/commits?per_page=20`, context.signal),
        requestOptional(`${apiBase}/releases?per_page=20`, context.signal),
        requestOptional(`${apiBase}/issues?state=all&per_page=30`, context.signal),
        requestOptional(`${apiBase}/contributors?per_page=30`, context.signal)
      ]);
      const [readme, tree, commits, releases, issues, contributors] = endpointResults;
      const pages = buildRepositoryPages({
        repository,
        metadata,
        branch,
        readme,
        tree,
        commits,
        releases,
        issues,
        contributors,
        fetchedAt
      });
      const attempts = buildAttempts(repository, endpointResults, fetchedAt);
      const payload = {
        repository: repository.key,
        canonicalUrl: repository.canonicalUrl,
        pages,
        attempts,
        fetchedAt
      };
      repositoryCache.set(cacheKey, payload);
      return Result.ok(payload);
    } catch (error) {
      if (context.signal?.aborted) throw error;
      return Result.fail(error, {
        repository: repository.key,
        canonicalUrl: repository.canonicalUrl,
        pages: [],
        attempts: [{
          url: repository.canonicalUrl,
          status: "failed",
          fetchStatus: "failed",
          error: error.message || String(error),
          fetchedAt: now()
        }]
      });
    }
  }

  async function requestOptional(url, signal, options = {}) {
    try {
      const value = options.responseType === "text"
        ? await requestText(url, signal, options)
        : await requestJson(url, signal, options);
      return { ok: true, url, status: 200, value };
    } catch (error) {
      if (signal?.aborted) throw error;
      if (options.allowNotFound && Number(error.status || 0) === 404) {
        return {
          ok: true,
          notFound: true,
          url,
          status: 404,
          value: options.responseType === "text" ? "" : null
        };
      }
      return {
        ok: false,
        url,
        status: Number(error.status || 0),
        error: error.message || String(error),
        value: options.responseType === "text" ? "" : null
      };
    }
  }

  const requestJson = (url, signal, options = {}) => request(url, signal, {
    ...options,
    responseType: "json"
  });
  const requestText = (url, signal, options = {}) => request(url, signal, {
    ...options,
    responseType: "text"
  });

  async function request(url, signal, { accept = "application/vnd.github+json", responseType = "json" } = {}) {
    const execute = withRetry(async () => {
      const response = await fetchImpl(url, {
        signal,
        headers: {
          Accept: accept,
          "User-Agent": "EnterpriseWiki/1.0",
          ...(authorizationToken ? { Authorization: `Bearer ${authorizationToken}` } : {})
        }
      });
      if (!response.ok) throw new GithubRequestError(response.status, url);
      return responseType === "text" ? response.text() : response.json();
    }, {
      maxAttempts,
      baseDelayMs: retryDelayMs,
      maxDelayMs: 3000,
      backoff: "linear",
      signal,
      shouldRetry: (error) => error instanceof GithubRequestError && (
        error.status === 429 || error.status >= 500
      )
    });
    return execute();
  }

  return { fetchRepository, supports };
}

function parseGithubRepositoryUrl(value = "") {
  try {
    const url = new URL(String(value || "").trim());
    const hostname = url.hostname.toLowerCase();
    let parts = url.pathname.split("/").filter(Boolean);
    if (hostname === "raw.githubusercontent.com") parts = parts.slice(0, 2);
    else if (hostname !== "github.com" && hostname !== "www.github.com") return null;
    if (parts.length < 2) return null;
    const owner = cleanRepositorySegment(parts[0]);
    const repo = cleanRepositorySegment(parts[1]).replace(/\.git$/i, "");
    if (!owner || !repo) return null;
    return {
      owner,
      repo,
      key: `${owner}/${repo}`,
      canonicalUrl: `https://github.com/${owner}/${repo}`
    };
  } catch {
    return null;
  }
}

function cleanRepositorySegment(value = "") {
  const raw = String(value || "").trim();
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  return decoded.replace(/[，。；：、,;:]+.*$/u, "").trim();
}

function buildRepositoryPages(input = {}) {
  const { repository, metadata, branch, readme, tree, commits, releases, issues, contributors, fetchedAt } = input;
  const repoUrl = repository.canonicalUrl;
  const issueRows = Array.isArray(issues.value) ? issues.value.filter((item) => !item.pull_request) : [];
  const pages = [
    createVerifiedPage({
      url: repoUrl,
      title: `${repository.key} repository metadata`,
      rawText: formatRepositoryMetadata(metadata, {
        branch,
        readmeStatus: endpointFactStatus(readme),
        fileCount: endpointCount(tree, tree.value?.tree, (item) => item.type === "blob"),
        releaseCount: endpointCount(releases, releases.value),
        issueCount: endpointCount(issues, issueRows),
        contributorCount: endpointCount(contributors, contributors.value)
      }),
      sourceKind: "github_repository",
      fetchedAt
    }),
    readme.ok && !readme.notFound && createVerifiedPage({
      url: `${repoUrl}/blob/${encodeURIComponent(branch)}/README.md`,
      title: `${repository.key} README.md`,
      rawText: String(readme.value || ""),
      sourceKind: "github_readme",
      fetchedAt
    }),
    tree.ok && createVerifiedPage({
      url: `${repoUrl}/tree/${encodeURIComponent(branch)}`,
      title: `${repository.key} repository tree`,
      rawText: formatTree(tree.value),
      sourceKind: "github_tree",
      fetchedAt
    }),
    commits.ok && createVerifiedPage({
      url: `${repoUrl}/commits/${encodeURIComponent(branch)}`,
      title: `${repository.key} recent commits`,
      rawText: formatCommits(commits.value),
      sourceKind: "github_commits",
      fetchedAt
    }),
    releases.ok && createVerifiedPage({
      url: `${repoUrl}/releases`,
      title: `${repository.key} releases`,
      rawText: formatReleases(releases.value),
      sourceKind: "github_releases",
      fetchedAt
    }),
    issues.ok && createVerifiedPage({
      url: `${repoUrl}/issues`,
      title: `${repository.key} issues`,
      rawText: formatIssues(issueRows),
      sourceKind: "github_issues",
      fetchedAt
    }),
    contributors.ok && createVerifiedPage({
      url: `${repoUrl}/graphs/contributors`,
      title: `${repository.key} contributors`,
      rawText: formatContributors(contributors.value),
      sourceKind: "github_contributors",
      fetchedAt
    })
  ].filter(Boolean);
  return pages.filter((page) => isVerifiedFetchedPage(page));
}

function createVerifiedPage({ url, title, rawText, sourceKind, fetchedAt }) {
  const content = String(rawText || "").trim();
  return {
    url,
    title,
    rawText: content,
    rawMarkdown: content,
    searchSummary: content.slice(0, 500),
    fetchStatus: "fetched",
    httpStatus: 200,
    fetchedAt,
    contentHash: createHash("sha256").update(`${url}\n${content}`).digest("hex"),
    sourceKind,
    extractionEngine: "github-rest-api"
  };
}

function isVerifiedFetchedPage(page = {}, minContentLength = 120) {
  const content = String(page.rawMarkdown || page.rawText || page.text || "").trim();
  const requiredLength = page.extractionEngine === "github-rest-api"
    ? 1
    : minContentLength;
  return page.fetchStatus === "fetched"
    && Number(page.httpStatus || 0) >= 200
    && Number(page.httpStatus || 0) < 300
    && Boolean(page.contentHash)
    && content.length >= requiredLength;
}

function formatRepositoryMetadata(metadata = {}, facts = {}) {
  return [
    `Repository: ${metadata.full_name || metadata.name || ""}`,
    `Description: ${metadata.description || ""}`,
    `Default branch: ${facts.branch || ""}`,
    `Created at: ${metadata.created_at || ""}`,
    `Updated at: ${metadata.updated_at || ""}`,
    `Pushed at: ${metadata.pushed_at || ""}`,
    `License: ${metadata.license?.spdx_id || "none"}`,
    `Stars: ${Number(metadata.stargazers_count || 0)}`,
    `Forks: ${Number(metadata.forks_count || 0)}`,
    `Open issues reported by repository metadata: ${Number(metadata.open_issues_count || 0)}`,
    `README fetch status: ${facts.readmeStatus}`,
    `Repository files fetched from tree: ${facts.fileCount}`,
    `Releases returned: ${facts.releaseCount}`,
    `Issues returned: ${facts.issueCount}`,
    `Contributors returned: ${facts.contributorCount}`
  ].join("\n");
}

function endpointFactStatus(result = {}) {
  if (result.ok && result.notFound) return "missing (confirmed by GitHub API 404)";
  if (result.ok) return "fetched";
  return `unknown (fetch failed${result.status ? ` HTTP ${result.status}` : ""})`;
}

function endpointCount(result = {}, values = [], predicate = null) {
  if (!result.ok) return "unknown";
  const items = Array.isArray(values) ? values : [];
  return predicate ? items.filter(predicate).length : items.length;
}

function formatTree(payload = {}) {
  const rows = Array.isArray(payload.tree) ? payload.tree : [];
  return [
    `Truncated: ${payload.truncated ? "yes" : "no"}`,
    `Files: ${rows.filter((item) => item.type === "blob").length}`,
    ...rows.slice(0, 600).map((item) => `${item.type || ""}\t${item.path || ""}\t${Number(item.size || 0)}`)
  ].join("\n");
}

function formatCommits(items = []) {
  return (Array.isArray(items) ? items : []).slice(0, 20).map((item) => [
    String(item.sha || "").slice(0, 12),
    item.commit?.author?.date || "",
    String(item.commit?.message || "").split("\n")[0]
  ].join("\t")).join("\n");
}

function formatReleases(items = []) {
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) return "No releases returned by GitHub API.";
  return rows.slice(0, 20).map((item) => [
    item.tag_name || "",
    item.published_at || item.created_at || "",
    item.name || "",
    item.html_url || ""
  ].join("\t")).join("\n");
}

function formatIssues(items = []) {
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) return "No issues returned by GitHub API.";
  return rows.slice(0, 30).map((item) => [
    `#${item.number || ""}`,
    item.state || "",
    item.created_at || "",
    item.title || ""
  ].join("\t")).join("\n");
}

function formatContributors(items = []) {
  const rows = Array.isArray(items) ? items : [];
  if (!rows.length) return "No contributors returned by GitHub API.";
  return rows.slice(0, 30).map((item) => `${item.login || item.name || ""}\t${Number(item.contributions || 0)}`).join("\n");
}

function buildAttempts(repository, results = [], fetchedAt = "") {
  return results.map((item) => ({
    url: item.url,
    status: item.ok ? "accepted" : "failed",
    fetchStatus: item.ok ? "fetched" : "failed",
    httpStatus: item.status,
    error: item.error || "",
    fetchedAt,
    lineage: { originalUrl: repository.canonicalUrl }
  }));
}

class GithubRequestError extends Error {
  constructor(status, url) {
    super(`GitHub HTTP ${status}: ${url}`);
    this.name = "GithubRequestError";
    this.status = Number(status || 0);
  }
}

module.exports = {
  createGithubRepositorySourceService,
  isVerifiedFetchedPage,
  parseGithubRepositoryUrl
};
