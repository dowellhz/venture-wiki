"use strict";

function inspectPdfBuffer(buffer) {
  const isBuffer = Buffer.isBuffer(buffer);
  const source = isBuffer ? buffer.toString("latin1") : "";
  const pageCount = (source.match(/\/Type\s*\/Page\b/g) || []).length;
  return {
    ok: isBuffer && buffer.length > 100 && buffer.subarray(0, 4).toString("latin1") === "%PDF" && pageCount > 0,
    bytes: isBuffer ? buffer.length : 0,
    pageCount,
    hasCjkSans: /SourceHanSansSC-(?:Regular|Bold)/.test(source),
    hasCjkSerif: /SourceHanSerifSC-Regular/.test(source)
  };
}

function assertValidPdfBuffer(buffer) {
  const inspection = inspectPdfBuffer(buffer);
  if (!inspection.ok) throw new Error("PDF 生成结果无效或不包含可读取页面");
  return inspection;
}

module.exports = {
  inspectPdfBuffer,
  assertValidPdfBuffer
};
