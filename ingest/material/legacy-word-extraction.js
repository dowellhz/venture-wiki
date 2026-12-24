"use strict";
const path = require("node:path");
const { readFile } = require("node:fs/promises");
const { executeChildProcess } = require("../../shared/child-process-executor.js");
const { throwIfAborted } = require("../../storage/jobs/job-abort.js");

async function extractLegacyWordFile({ filename, inputPath, stagedPath, tempDir, ext, textutilPath,
  signal, buildSuccess, executeFile = executeChildProcess, readText = readFile }) {
  throwIfAborted(signal);
  const outputPath = path.join(tempDir, `${path.basename(filename, ext)}.txt`);
  await executeFile(textutilPath, ["-convert", "txt", "-output", outputPath, inputPath], {
    timeout: 20000, signal, killSignal: "SIGKILL"
  });
  throwIfAborted(signal);
  const text = await readText(outputPath, { encoding: "utf8", signal });
  throwIfAborted(signal);
  return buildSuccess(filename, text, "textutil-fallback", [], stagedPath);
}
module.exports = { extractLegacyWordFile };
