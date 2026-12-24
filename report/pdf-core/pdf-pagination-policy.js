"use strict";

function pageBottom(doc) {
  return doc.page.height - doc.page.margins.bottom;
}

function pageTop(doc) {
  return doc.page.margins.top;
}

function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}

function availablePageHeight(doc) {
  return pageBottom(doc) - pageTop(doc);
}

function shouldStartNewPage({
  cursorY,
  top,
  bottom,
  requiredHeight
}) {
  if (requiredHeight >= bottom - top) return false;
  if (cursorY <= top + 2) return false;
  return cursorY + requiredHeight > bottom;
}

function ensureSpace(doc, height = 24, { resetCursor = true } = {}) {
  if (!shouldStartNewPage({
    cursorY: doc.y,
    top: pageTop(doc),
    bottom: pageBottom(doc),
    requiredHeight: Math.max(0, Number(height) || 0)
  })) return false;
  doc.addPage();
  if (resetCursor) doc.x = doc.page.margins.left;
  return true;
}

function minimumBlockHeight(block = null) {
  if (!block) return 0;
  if (block.type === "table") return 82;
  if (block.type === "code") return 58;
  if (block.type === "quote") return 38;
  if (["list", "reference", "keyValue"].includes(block.type)) return 34;
  if (block.type === "heading") return block.level <= 2 ? 48 : 38;
  if (block.type === "paragraph") return 38;
  return 0;
}

function headingHeight(level = 1) {
  if (level <= 1) return 64;
  if (level === 2) return 50;
  return 36;
}

function ensureBlockWithFollower(doc, block = {}, nextBlock = null, followingBlock = null) {
  if (block.type === "heading") {
    const consecutiveListHeight = nextBlock?.type === "list" && followingBlock?.type === "list"
      ? minimumBlockHeight(followingBlock)
      : 0;
    return ensureSpace(doc, headingHeight(block.level) + minimumBlockHeight(nextBlock) + consecutiveListHeight);
  }
  if (
    block.type === "paragraph"
    && /[：:]$/.test(String(block.text || "").trim())
    && ["list", "table", "paragraph", "keyValue"].includes(nextBlock?.type)
  ) {
    return ensureSpace(doc, 28 + minimumBlockHeight(nextBlock));
  }
  return false;
}

function nextContentBlock(blocks = [], index = -1) {
  for (let cursor = index + 1; cursor < blocks.length; cursor += 1) {
    if (!["blank", "rule"].includes(blocks[cursor]?.type)) return blocks[cursor];
  }
  return null;
}

module.exports = {
  pageBottom,
  pageTop,
  contentWidth,
  availablePageHeight,
  shouldStartNewPage,
  ensureSpace,
  minimumBlockHeight,
  ensureBlockWithFollower,
  nextContentBlock
};
