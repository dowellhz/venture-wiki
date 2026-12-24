function normalizeCompactMarkdownTables(text) {
  return String(text || "")
    .split("\n")
    .map((line) => repairCompactMarkdownTableLine(line))
    .join("\n");
}

function repairCompactMarkdownTableLine(line) {
  const value = String(line || "").trim().replace(/｜/g, "|");
  if ((value.match(/\|/g) || []).length < 6) return value;
  const tableStart = value.indexOf("|");
  const tableEnd = value.lastIndexOf("|");
  if (tableStart < 0 || tableEnd <= tableStart) return value;

  const before = value.slice(0, tableStart).trim();
  const after = value.slice(tableEnd + 1).trim();
  const cells = value.slice(tableStart, tableEnd + 1)
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean);
  const columnCount = inferCompactTableColumnCount(cells);
  if (!columnCount || cells.length < columnCount * 2) return value;

  let cursor = columnCount;
  if (cells.slice(cursor, cursor + columnCount).every(isMarkdownSeparatorCell)) cursor += columnCount;
  const bodyCells = cells.slice(cursor);
  const rowCount = Math.floor(bodyCells.length / columnCount);
  if (rowCount < 1) return value;

  const rows = [
    markdownTableRow(cells.slice(0, columnCount)),
    markdownTableRow(Array.from({ length: columnCount }, () => "---"))
  ];
  for (let row = 0; row < rowCount; row += 1) {
    rows.push(markdownTableRow(bodyCells.slice(row * columnCount, row * columnCount + columnCount)));
  }

  const overflow = bodyCells.slice(rowCount * columnCount).join(" | ").trim();
  return [
    before,
    rows.join("\n"),
    [overflow, after].filter(Boolean).join(" ")
  ].filter(Boolean).join("\n\n");
}

function inferCompactTableColumnCount(cells) {
  const separatorIndex = cells.findIndex(isMarkdownSeparatorCell);
  if (separatorIndex > 1 && cells.slice(separatorIndex, separatorIndex * 2).every(isMarkdownSeparatorCell)) return separatorIndex;
  return 0;
}

function isMarkdownSeparatorCell(cell) {
  return /^:?-{3,}:?$/.test(String(cell || "").trim());
}

function markdownTableRow(cells) {
  return `| ${cells.map((cell) => String(cell || "").replace(/\|/g, "/").trim() || "-").join(" | ")} |`;
}

module.exports = { normalizeCompactMarkdownTables };
