const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const repoRoot = path.join(__dirname, "..");

test("server entrypoint stays thin", () => {
  const source = read("server.mjs");
  const lines = source.trim().split(/\r?\n/);

  assert.ok(lines.length <= 100, `server.mjs has ${lines.length} lines`);
  assert.doesNotMatch(source, /createServer/);
  assert.doesNotMatch(source, /serveStatic/);
  assert.match(source, /bootstrap\.mjs/);
  assert.match(source, /startHttpServer/);
});

test("server responsibilities are split into focused modules", () => {
  const bootstrap = read("server/bootstrap.mjs");
  const runtime = read("server/server-bootstrap-runtime.js");
  const applicationServices = read("server/server-application-services.js");
  const connectorApiServices = read("server/server-connector-api-services.js");
  const router = read("server/router.js");
  const staticFiles = read("server/static-files.js");
  const startup = read("server/startup.js");

  assert.match(bootstrap, /createServerBootstrapRuntime/);
  assert.match(runtime, /createServiceContainer/);
  assert.match(connectorApiServices, /\.register\("apiRouter"/);
  assert.doesNotMatch(bootstrap, /createServer\(/);
  assert.doesNotMatch(bootstrap, /serveStatic/);
  assert.match(applicationServices, /\.register\("ingestService"/);
  assert.match(applicationServices, /companyProfileRemediationConfig:\s*effectiveCompanyProfileRemediationConfig/);
  assert.match(applicationServices, /companyProfileV2Config,\s*\n/);
  assert.match(router, /function createRequestRouter/);
  assert.match(staticFiles, /function createStaticFileHandler/);
  assert.match(staticFiles, /serveStatic/);
  assert.match(startup, /function startHttpServer/);
  assert.match(startup, /createServer/);
});

test("server wires US radar crawler independently from generic Chromium Search", () => {
  const runtimeConfig = read("server/server-runtime-config.js");
  const crawlerServices = read("server/server-direct-bing-crawler-services.js");
  const usCrawlerConfig = functionBody(runtimeConfig, "getRuntimeUsCompanyRadarCrawlerConfig");

  assert.match(usCrawlerConfig, /scope:\s*"us_company_radar"/);
  assert.match(usCrawlerConfig, /scope:\s*"us_company_radar"/);
  assert.match(usCrawlerConfig, /startupSiteEnabled:\s*"0"/);
  assert.match(crawlerServices, /configuredSearchProvider:\s*usCompanySearchProvider/);
});

test("server routes US radar materials to the dedicated crawler", () => {
  const runtimeConfig = read("server/server-runtime-config.js");
  const applicationServices = read("server/server-application-services.js");
  const utils = read("server/server-utils.js");
  const resolver = functionBody(utils, "isUsCompanyRadarPayload");

  assert.match(runtimeConfig, /resolveCrawlerServiceForMaterial/);
  assert.match(applicationServices, /createIngestService\(\{[\s\S]*resolveCrawlerServiceForMaterial/);
  assert.match(resolver, /sourceType[\s\S]*US公司雷达/);
  assert.match(resolver, /channel[\s\S]*US雷达/);
  assert.match(resolver, /uploader[\s\S]*US雷达后台/);
  assert.match(resolver, /jobOrigin[\s\S]*us_company_radar/);
  assert.match(resolver, /materials[\s\S]*isUsCompanyRadarPayload/);
});

test("server wires English company ingest to an isolated BingDirect crawler", () => {
  const runtimeConfig = read("server/server-runtime-config.js");
  const crawlerServices = read("server/server-direct-bing-crawler-services.js");
  const bootstrap = read("server/server-bootstrap-runtime.js");

  assert.match(runtimeConfig, /COMPANY_SEARCH_ROUTES\.ENGLISH/);
  assert.match(runtimeConfig, /englishCompanyCrawlerService/);
  assert.match(crawlerServices, /\.register\("englishCompanySearchProvider"/);
  assert.match(crawlerServices, /\.register\("englishCompanyCrawlerService"/);
  assert.match(crawlerServices, /configuredScopes:\s*\["company_ingest_english"\]/);
  assert.match(crawlerServices, /configuredSearchProvider:\s*englishCompanySearchProvider/);
  assert.match(bootstrap, /englishCompanyCrawlerService:\s*null/);
});

test("PostgreSQL Feishu composition uses targeted connector projections", () => {
  const connectorApiServices = read("server/server-connector-api-services.js");

  assert.match(connectorApiServices, /readState:\s*stateAccess\.isPostgresStorageEnabled\(\) \? null : stateAccess\.readState/);
  assert.match(connectorApiServices, /createFeishuConnectorProjectionReader\(\{[\s\S]*readProjection:\s*stateAccess\.readClientState/);
  assert.match(connectorApiServices, /readEntryBundle:\s*stateAccess\.readEntryPdfBundle/);
});

function read(relativePath) {
  return fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
}

function functionBody(source, name) {
  const match = source.match(new RegExp(`function ${name}\\([^)]*\\) \\{([\\s\\S]*?)\\n\\}`));
  assert.ok(match, `${name} should exist`);
  return match[1];
}
