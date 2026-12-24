"use strict";

function toLine(values) {
  const text = values.length <= 1
    ? (values[0] === undefined ? "" : String(values[0]))
    : values.map((value) => value === undefined ? "" : String(value)).join(" ");
  return `${text}\n`;
}

function writeStdout(...values) {
  process.stdout.write(toLine(values));
}

function writeStderr(...values) {
  process.stderr.write(toLine(values));
}

function writeJson(value, space = 2) {
  writeStdout(JSON.stringify(value, null, space));
}

module.exports = {
  writeStdout,
  writeStderr,
  writeJson
};
