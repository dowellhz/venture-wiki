"use strict";

const { singleLine } = require("./paper-utils.js");

function isPaperTitleNoise(value = "") {
  const line = singleLine(value);
  return /provided proper attribution|hereby grants permission|permission to reproduce|reproduce the tables and figures|solely for use in|scholarly works|all rights reserved|copyright|licensed under/i.test(line)
    || /^(?:published|accepted) as (?:a |an )?(?:conference|workshop) paper at\b/i.test(line)
    || isInstitutionalReportMasthead(line);
}

function isInstitutionalReportMasthead(line = "") {
  const parts = String(line || "").split("|").map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2 || !/(?:technical|research) report$/i.test(parts.at(-1))) return false;
  return parts.slice(0, -1).some((part) => /\b(?:lab|laboratory|institute|university|group)\b/i.test(part));
}

module.exports = { isInstitutionalReportMasthead, isPaperTitleNoise };
