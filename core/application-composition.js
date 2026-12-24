"use strict";

const {
  createApplicationModuleCatalog
} = require("./application-module-catalog.js");

async function composeApplicationModules({ capabilities = {}, modules = [] } = {}) {
  if (!Array.isArray(modules)) throw new Error("Application modules must be an array");
  const catalog = createApplicationModuleCatalog({ capabilities });
  for (const moduleDefinition of modules) catalog.register(moduleDefinition);
  await catalog.start();
  return catalog;
}

module.exports = { composeApplicationModules };
