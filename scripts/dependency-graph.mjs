import madge from "madge";

const DEPENDENCY_GRAPH_OPTIONS = Object.freeze({
  fileExtensions: ["js", "mjs", "cjs"],
  excludeRegExp: [
    "^node_modules/",
    "^vendor/",
    "^data/",
    "^output/",
    "^tmp/",
    "^\\.git/",
    "^\\.agents/",
    "^\\.codex/",
    "^\\.venv",
    "^package-lock\\.json$"
  ],
  includeNpm: false,
  detectiveOptions: {
    es6: { mixedImports: true }
  }
});

async function buildDependencyGraph(root) {
  return madge(root, { baseDir: root, ...DEPENDENCY_GRAPH_OPTIONS });
}

export { buildDependencyGraph, DEPENDENCY_GRAPH_OPTIONS };
