"use strict";

function escapeTableCell(value) {
  return String(value ?? "").replace(/[\\|]/g, char => "\\" + char);
}

module.exports = { escapeTableCell };
