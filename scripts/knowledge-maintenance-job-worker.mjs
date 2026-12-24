process.argv.push("--runtime-unit=knowledge-maintenance-worker");
await import("./ingest-worker.mjs");
