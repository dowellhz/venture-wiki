import fileStorage from "../shared/node-file-storage.js";

const { createNodeFileStorage } = fileStorage;

export async function bootstrapLocalSmokeFixtures({ dataDir, now = () => new Date().toISOString() } = {}, deps = {}) {
  if (!String(dataDir || "").trim()) throw new Error("isolated smoke data directory is required");
  const storage = deps.storage || createNodeFileStorage();
  const digestDir = storage.join(dataDir, "weekly-financing", "smoke-weekly-financing");
  await storage.ensureDir(digestDir);
  await storage.writeJson(storage.join(digestDir, "digest.json"), createWeeklyFinancingFixture(now()));
}

export function createWeeklyFinancingFixture(generatedAt = new Date().toISOString()) {
  return {
    id: "weekly_financing_smoke-weekly-financing",
    title: "Smoke Weekly Financing Digest",
    from: "2026-07-06",
    to: "2026-07-12",
    generatedAt,
    cnEvents: [{
      id: "smoke-weekly-financing-event",
      companyName: "Smoke Financing Company",
      region: "CN",
      sourceUrl: "https://example.com/smoke-weekly-financing"
    }],
    overseasEvents: [],
    email: { status: "draft" },
    research: { status: "draft" }
  };
}
