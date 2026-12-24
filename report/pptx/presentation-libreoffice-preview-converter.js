"use strict";

const path = require("node:path");
const { promisify } = require("node:util");
const { execFile: defaultExecFile } = require("node:child_process");

function createLibreOfficePresentationPreviewConverter({
  fs,
  execFile = promisify(defaultExecFile),
  sofficeCommand = "soffice",
  pdftoppmCommand = "pdftoppm"
} = {}) {
  if (!fs?.readdir) throw new TypeError("presentation preview converter filesystem required");

  async function verify() {
    await execFile(sofficeCommand, ["--version"]);
    await execFile(pdftoppmCommand, ["-v"]);
    return true;
  }

  async function convertToPng({ pptxPath, outputDir, fixtureName }) {
    await execFile(sofficeCommand, [
      "--headless",
      "--convert-to", "pdf",
      "--outdir", outputDir,
      pptxPath
    ]);
    const pdfPath = path.join(outputDir, `${path.basename(pptxPath, path.extname(pptxPath))}.pdf`);
    const prefix = path.join(outputDir, `${fixtureName}-page`);
    await execFile(pdftoppmCommand, ["-png", "-r", "120", pdfPath, prefix]);
    const files = await fs.readdir(outputDir);
    return files.filter((file) => file.startsWith(`${fixtureName}-page-`) && file.endsWith(".png"))
      .sort(naturalPageOrder)
      .map((file) => path.join(outputDir, file));
  }

  return { convertToPng, verify };
}

function naturalPageOrder(left, right) {
  return pageNumber(left) - pageNumber(right) || left.localeCompare(right);
}

function pageNumber(value) {
  return Number(String(value).match(/-(\d+)\.png$/)?.[1] || 0);
}

module.exports = {
  createLibreOfficePresentationPreviewConverter,
  naturalPageOrder
};
