const { noStoreHeaders } = require("../shared/http-utils.js");
const { Result } = require("../shared/result.js");
const { createLogger } = require("../shared/logger.js");

const logger = createLogger({ name: "search" });

function createQueryRoutes({
  json,
  logApi = () => {},
  readBodyJson,
  qaService,
  answerQuestion = null,
  searchWikiEntries
} = {}) {
  async function handle(req, res, url) {
    if (req.method === "POST" && url.pathname === "/api/ask") {
      logApi(req.method, url.pathname);
      const answer = typeof answerQuestion === "function"
        ? answerQuestion
        : (message) => qaService.answerQuestion(message);
      return json(res, await answer(await readBodyJson(req)));
    }
    if (req.method === "POST" && url.pathname === "/api/search") {
      logApi(req.method, url.pathname);
      const message = await readBodyJson(req);
      if (req.headers?.accept === "application/x-ndjson") {
        return streamSearch(res, message, searchWikiEntries);
      }
      return json(res, await searchWikiEntries(message));
    }
    return false;
  }

  return { handle };
}

// One optional text preview followed by the usual complete, ranked search response.
async function streamSearch(res, message, searchWikiEntries) {
  const timing = {};
  let started = false;
  const isCancelled = () => Boolean(res.destroyed || res.writableEnded);
  function send(event) {
    if (isCancelled()) return;
    const line = JSON.stringify(event) + "\n";
    if (!started) {
      res.writeHead(200, {
        ...noStoreHeaders(),
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "X-Accel-Buffering": "no",
        "X-Content-Type-Options": "nosniff"
      });
      started = true;
    }
    res.write(line);
  }

  try {
    const result = await searchWikiEntries(message, {
      isCancelled,
      onTiming: (stage, ms) => { timing[stage] = ms; },
      onTextResults: results => send({ type: "preview", results })
    });
    send({ type: "complete", result, timing });
  } catch (error) {
    if (!started) throw error;
    logger.warn("Search interrupted after text results", { code: error.code || error.name });
    send({ type: "complete", result: Result.fail("搜索未完成") });
  }
  if (!isCancelled()) res.end();
  return true;
}

module.exports = { createQueryRoutes };
