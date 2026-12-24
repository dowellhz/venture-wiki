"use strict";

const { DRAFT_STATES, ENTRY_STATES } = require("../shared/entry-lifecycle-contract.js");

const ENTRY_TRANSITIONS = Object.freeze({
  [ENTRY_STATES.DRAFT]: [ENTRY_STATES.PUBLISHED, ENTRY_STATES.ARCHIVED],
  [ENTRY_STATES.PUBLISHED]: [ENTRY_STATES.DRAFT, ENTRY_STATES.ARCHIVED],
  [ENTRY_STATES.ARCHIVED]: []
});

const DRAFT_TRANSITIONS = Object.freeze({
  [DRAFT_STATES.DRAFT]: [DRAFT_STATES.PUBLISHED, DRAFT_STATES.REJECTED, DRAFT_STATES.ARCHIVED],
  [DRAFT_STATES.PUBLISHED]: [],
  [DRAFT_STATES.REJECTED]: [DRAFT_STATES.DRAFT, DRAFT_STATES.ARCHIVED],
  [DRAFT_STATES.ARCHIVED]: []
});

class LifecycleStateMachine {
  constructor(subject = {}, options = {}) {
    this.subject = subject;
    this.states = options.states || {};
    this.transitions = options.transitions || {};
    this.statusKey = options.statusKey || "status";
    this.defaultState = options.defaultState;
    this.writeStatus = options.writeStatus !== false;
    this.now = typeof options.now === "function" ? options.now : () => new Date().toISOString();
  }

  currentState() {
    return normalizeLifecycleStatus(this.subject?.[this.statusKey], this.states, this.defaultState);
  }

  canTransitionTo(targetState) {
    return canTransition(this.currentState(), targetState, this.transitions);
  }

  transition(targetState, options = {}) {
    const to = normalizeLifecycleStatus(targetState, this.states);
    if (!to) return failTransition(this.currentState(), targetState, this.transitions, "unknown target state");
    const from = this.currentState();
    if (!canTransition(from, to, this.transitions)) return failTransition(from, to, this.transitions);
    const timestamp = options.timestamp || this.now();
    if (this.writeStatus) this.subject[this.statusKey] = to;
    if (options.touchUpdatedAt !== false) this.subject.updatedAt = timestamp;
    return { ok: true, subject: this.subject, from, to, timestamp };
  }
}

function createEntryStateMachine(entry = {}, options = {}) {
  return new LifecycleStateMachine(entry, {
    ...options,
    states: ENTRY_STATES,
    transitions: ENTRY_TRANSITIONS,
    defaultState: ENTRY_STATES.DRAFT
  });
}

function createDraftStateMachine(draft = {}, options = {}) {
  return new LifecycleStateMachine(draft, {
    ...options,
    states: DRAFT_STATES,
    transitions: DRAFT_TRANSITIONS,
    statusKey: options.statusKey || "lifecycleStatus",
    defaultState: DRAFT_STATES.DRAFT,
    writeStatus: options.writeStatus === true
  });
}

function setInitialEntryStatus(entry = {}, status = ENTRY_STATES.DRAFT) {
  const normalized = normalizeLifecycleStatus(status, ENTRY_STATES);
  if (!normalized) throw new Error(`Unknown entry state: ${status}`);
  entry.status = normalized;
  return entry;
}

function ensureEntryStatus(entry = {}, status = ENTRY_STATES.PUBLISHED) {
  if (entry.status) return entry;
  return setInitialEntryStatus(entry, status);
}

function canTransitionEntryStatus(from, to) {
  return canTransition(normalizeLifecycleStatus(from, ENTRY_STATES, ENTRY_STATES.DRAFT), to, ENTRY_TRANSITIONS);
}

function canTransitionDraftStatus(from, to) {
  return canTransition(normalizeLifecycleStatus(from, DRAFT_STATES, DRAFT_STATES.DRAFT), to, DRAFT_TRANSITIONS);
}

function normalizeLifecycleStatus(status, states, fallback = "") {
  const value = String(status || "").trim();
  if (!value) return fallback;
  return Object.values(states).includes(value) ? value : "";
}

function canTransition(from, to, transitions) {
  const target = String(to || "").trim();
  return Boolean(target && (transitions[from] || []).includes(target));
}

function failTransition(from, to, transitions, reason = "illegal state transition") {
  const allowed = transitions[from] || [];
  return {
    ok: false,
    error: `${reason}: ${from || "(none)"} -> ${to || "(none)"}. allowed: ${allowed.join(", ") || "(none)"}`,
    from,
    to,
    allowed
  };
}

module.exports = {
  ENTRY_STATES,
  DRAFT_STATES,
  ENTRY_TRANSITIONS,
  DRAFT_TRANSITIONS,
  LifecycleStateMachine,
  createEntryStateMachine,
  createDraftStateMachine,
  setInitialEntryStatus,
  ensureEntryStatus,
  canTransitionEntryStatus,
  canTransitionDraftStatus,
  normalizeLifecycleStatus
};
