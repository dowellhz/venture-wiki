"use strict";

function createPaperStorePort(store = null, { fallback = null } = {}) {
  const target = store || fallback;
  if (!target?.upsertPaper) return fallback || {};
  return {
    upsertPaper: (...args) => target.upsertPaper(...args),
    readPaperById: (...args) => target.readPaperById?.(...args),
    upsertPaperSource: (...args) => target.upsertPaperSource(...args),
    listPaperSources: (...args) => target.listPaperSources?.(...args),
    findReusablePaperSourceByUrl: (...args) => (
      typeof target.findReusablePaperSourceByUrl === "function"
        ? target.findReusablePaperSourceByUrl(...args)
        : Promise.resolve(null)
    )
  };
}

module.exports = {
  createPaperStorePort
};
