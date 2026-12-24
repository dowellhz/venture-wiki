"use strict";

class BasePostgresStore {
  constructor({
    query,
    tableName,
    idColumn = "id",
    dataColumn = "data",
    contentHashColumn = "",
    updatedAtColumn = "",
    stableHash = JSON.stringify
  } = {}) {
    if (typeof query !== "function") throw new Error("query is required");
    this.query = query;
    this.tableName = sqlIdentifier(tableName, "tableName");
    this.idColumn = sqlIdentifier(idColumn, "idColumn");
    this.dataColumn = sqlIdentifier(dataColumn, "dataColumn");
    this.contentHashColumn = contentHashColumn ? sqlIdentifier(contentHashColumn, "contentHashColumn") : "";
    this.updatedAtColumn = updatedAtColumn ? sqlIdentifier(updatedAtColumn, "updatedAtColumn") : "";
    this.stableHash = stableHash;
  }

  async readJsonById(id, fallback = null) {
    const record = await this.readJsonRecordById(id);
    return record?.data ?? fallback;
  }

  async readJsonRecordById(id, extraColumns = []) {
    const key = String(id || "").trim();
    if (!key) return null;
    const columns = Array.from(new Set((extraColumns || []).map((column) => sqlIdentifier(column, "column"))));
    const result = await this.query(
      `SELECT ${this.dataColumn} AS data${columns.map((column) => `, ${column} AS ${column}`).join("")} FROM ${this.tableName} WHERE ${this.idColumn} = $1 LIMIT 1`,
      [key]
    );
    return result?.rows?.[0] || null;
  }

  async readJsonByIds(ids = []) {
    const keys = normalizeIds(ids);
    if (!keys.length) return [];
    const result = await this.query(
      `SELECT ${this.idColumn} AS id, ${this.dataColumn} AS data FROM ${this.tableName} WHERE ${this.idColumn} = ANY($1::text[])`,
      [keys]
    );
    const byId = new Map((result?.rows || []).map((row) => [String(row.id || ""), row.data]).filter(([id]) => id));
    return keys.map((id) => byId.get(id)).filter(Boolean);
  }

  async readAllJson({ whereSql = "", params = [], orderBySql = "" } = {}) {
    const where = String(whereSql || "").trim();
    const orderBy = String(orderBySql || "").trim();
    const result = await this.query(
      `SELECT ${this.dataColumn} AS data FROM ${this.tableName}${where ? ` WHERE ${where}` : ""}${orderBy ? ` ORDER BY ${orderBy}` : ""}`,
      params
    );
    return (result?.rows || []).map((row) => row.data).filter(Boolean);
  }

  async existsById(id) {
    const key = String(id || "").trim();
    if (!key) return false;
    const result = await this.query(
      `SELECT 1 FROM ${this.tableName} WHERE ${this.idColumn} = $1 LIMIT 1`,
      [key]
    );
    return Boolean(result?.rows?.length);
  }

  async writeJsonById(id, value) {
    const key = String(id || "").trim();
    if (!key) throw new Error("id is required");
    const columns = [this.idColumn, this.dataColumn];
    const values = ["$1", "$2::jsonb"];
    const updates = [`${this.dataColumn} = EXCLUDED.${this.dataColumn}`];
    const params = [key, JSON.stringify(value)];
    if (this.contentHashColumn) {
      columns.push(this.contentHashColumn);
      values.push(`$${params.push(this.stableHash(value))}`);
      updates.push(`${this.contentHashColumn} = EXCLUDED.${this.contentHashColumn}`);
    }
    if (this.updatedAtColumn) {
      columns.push(this.updatedAtColumn);
      values.push("now()");
      updates.push(`${this.updatedAtColumn} = now()`);
    }
    await this.query(`INSERT INTO ${this.tableName} (${columns.join(", ")}) VALUES (${values.join(", ")})
      ON CONFLICT (${this.idColumn}) DO UPDATE SET ${updates.join(", ")}`, params);
    return { ok: true, id: key };
  }

  async deleteJsonById(id) {
    const key = String(id || "").trim();
    if (!key) return false;
    const result = await this.query(
      `DELETE FROM ${this.tableName} WHERE ${this.idColumn} = $1`,
      [key]
    );
    return Number(result?.rowCount || 0) > 0;
  }
}

function normalizeIds(ids) {
  return Array.from(new Set((ids || []).map((id) => String(id || "").trim()).filter(Boolean)));
}

function sqlIdentifier(value, name) {
  const text = String(value || "").trim();
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(text)) throw new Error(`${name} must be a safe SQL identifier`);
  return text;
}

module.exports = { BasePostgresStore };
