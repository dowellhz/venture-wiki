"use strict";

const { Result } = require("../shared/result.js");

const REQUIRED_OOXML_MEMBERS = Object.freeze([
  "[Content_Types].xml",
  "_rels/.rels",
  "ppt/presentation.xml"
]);

function inspectPptxBuffer(buffer, options = {}) {
  if (!Buffer.isBuffer(buffer)) return Result.fail("PPTX renderer did not return a Buffer");
  if (buffer.length < Number(options.minimumBytes || 10_000)) {
    return Result.fail(`PPTX file is unexpectedly small: ${buffer.length} bytes`);
  }
  if (buffer.subarray(0, 2).toString("latin1") !== "PK") {
    return Result.fail("PPTX file does not have a ZIP/OOXML header");
  }
  const source = buffer.toString("latin1");
  const missingMembers = REQUIRED_OOXML_MEMBERS.filter((member) => !source.includes(member));
  if (missingMembers.length) {
    return Result.fail(`PPTX file is missing OOXML members: ${missingMembers.join(", ")}`);
  }
  const slideMembers = Array.from(
    source.matchAll(/ppt\/slides\/slide(\d+)\.xml/g),
    (match) => Number(match[1])
  );
  const slideCount = new Set(slideMembers).size;
  if (slideCount < 2) return Result.fail(`PPTX must contain at least 2 slides, found ${slideCount}`);
  const expectedSlideCount = Number(options.expectedSlideCount || 0);
  if (expectedSlideCount && slideCount !== expectedSlideCount) {
    return Result.fail(`PPTX slide count mismatch: expected ${expectedSlideCount}, found ${slideCount}`);
  }
  return Result.ok({ bytes: buffer.length, slideCount });
}

module.exports = {
  REQUIRED_OOXML_MEMBERS,
  inspectPptxBuffer
};
