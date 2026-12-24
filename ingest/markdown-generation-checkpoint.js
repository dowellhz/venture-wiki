"use strict";
const STAGES = ["parsed", "polished", "summarized"];
function compatibleStage(checkpoint, revisions) {
  if (!checkpoint) return -1;
  let index = STAGES.indexOf(checkpoint.stage || "summarized");
  if (!revisions.polish || checkpoint.revisions?.polish !== revisions.polish) index = Math.min(index, 0);
  if (!revisions.summary || checkpoint.revisions?.summary !== revisions.summary) index = Math.min(index, 1);
  return index;
}
function resolveMarkdownGenerationCheckpoint({ saved, partial, revisions }) {
  const complete = saved && compatibleStage(saved, revisions) === 2 ? saved : null;
  const candidates = [saved, partial].filter(Boolean).map(checkpoint => ({ checkpoint, index: compatibleStage(checkpoint, revisions) }));
  candidates.sort((a, b) => b.index - a.index);
  const best = candidates[0];
  return { complete, partial: best ? { ...best.checkpoint, stage: STAGES[best.index] } : null };
}
module.exports = { resolveMarkdownGenerationCheckpoint };
