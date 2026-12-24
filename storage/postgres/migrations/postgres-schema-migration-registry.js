"use strict";

const crypto = require("node:crypto");
const path = require("node:path");
const { readFile } = require("node:fs/promises");

const { MIGRATION_SOURCES } = require("./postgres-schema-migration-sources.js");

async function loadPostgresSchemaMigrations({
  rootDir = path.resolve(__dirname, "..", "..", "..")
} = {}) {
  const migrations = [];
  for (const source of MIGRATION_SOURCES) {
    const filePath = path.join(rootDir, source.relativePath);
    const sql = await readFile(filePath, "utf8");
    const checksum = sha256(sql);
    if (checksum !== source.checksum) {
      throw new Error(
        `Frozen Postgres migration source changed: ${source.id}. Add a new migration instead of editing ${source.relativePath}`
      );
    }
    migrations.push({ ...source, sql });
  }
  return migrations;
}

function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

module.exports = {
  MIGRATION_SOURCES,
  loadPostgresSchemaMigrations,
  sha256
};
