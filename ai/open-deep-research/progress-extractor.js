"use strict";

function extractResearchProgress(state = {}) {
  const values = state.values && typeof state.values === "object" ? state.values : {};
  const nextNodes = stringArray(state.next);
  const taskNames = (Array.isArray(state.tasks) ? state.tasks : [])
    .map((task) => String(task?.name || "").trim())
    .filter(Boolean);
  const finalReport = String(values.final_report || "");
  const rawNotes = Array.isArray(values.raw_notes) ? values.raw_notes : [];
  const phase = resolvePhase({ finalReport, nextNodes, taskNames, values });
  return {
    progress: {
      phase,
      step: finiteNumber(state.metadata?.step),
      nextNodes: nextNodes.slice(0, 6),
      activeTasks: taskNames.slice(0, 6),
      researchNotes: rawNotes.length,
      discoveredSources: countUrls(rawNotes),
      supervisorMessages: Array.isArray(values.supervisor_messages)
        ? values.supervisor_messages.length
        : 0,
      reportChars: finalReport.length
    },
    status: finalReport ? "report_ready" : "researching"
  };
}

function resolvePhase({ finalReport, nextNodes, taskNames, values }) {
  if (finalReport) return "final_report";
  const active = taskNames[0] || nextNodes[0];
  if (active) return active;
  if (Array.isArray(values.raw_notes) && values.raw_notes.length) return "research_notes";
  if (values.research_brief) return "research_plan";
  return "starting";
}

function countUrls(values) {
  const urls = new Set();
  const queue = [...values];
  while (queue.length && urls.size < 200) {
    const value = queue.shift();
    if (typeof value === "string") {
      for (const match of value.matchAll(/https?:\/\/[^\s<>()\]]+/g)) urls.add(match[0]);
      continue;
    }
    if (Array.isArray(value)) queue.push(...value);
    else if (value && typeof value === "object") queue.push(...Object.values(value));
  }
  return urls.size;
}

function finiteNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
}

function stringArray(value) {
  return (Array.isArray(value) ? value : []).map((item) => String(item || "").trim()).filter(Boolean);
}

module.exports = { extractResearchProgress };
