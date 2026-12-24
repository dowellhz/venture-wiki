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
      return json(res, await searchWikiEntries(await readBodyJson(req)));
    }
    return false;
  }

  return { handle };
}

module.exports = { createQueryRoutes };
