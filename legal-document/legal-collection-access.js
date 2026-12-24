"use strict";

const LEGAL_COLLECTION_VISIBILITY = Object.freeze({
  PRIVATE: "private",
  SHARED: "shared"
});

function normalizeLegalCollectionVisibility(value = "") {
  return String(value || "").trim().toLowerCase() === LEGAL_COLLECTION_VISIBILITY.SHARED
    ? LEGAL_COLLECTION_VISIBILITY.SHARED
    : LEGAL_COLLECTION_VISIBILITY.PRIVATE;
}

function isPrivilegedLegalActor(actor = "") {
  const name = String(actor || "").trim();
  return name === "admin" || name === "system-worker";
}

function canReadLegalCollection(collection = {}, actor = "") {
  const owner = String(collection.owner || "").trim();
  return !owner
    || owner === String(actor || "").trim()
    || isPrivilegedLegalActor(actor)
    || normalizeLegalCollectionVisibility(collection.visibility) === LEGAL_COLLECTION_VISIBILITY.SHARED;
}

function canManageLegalCollection(collection = {}, actor = "") {
  const owner = String(collection.owner || "").trim();
  return isPrivilegedLegalActor(actor) || Boolean(owner && owner === String(actor || "").trim());
}

function canReadLegalSession(session = {}, actor = "") {
  const owner = String(session.owner || "").trim();
  return !owner || owner === String(actor || "").trim() || isPrivilegedLegalActor(actor);
}

module.exports = {
  LEGAL_COLLECTION_VISIBILITY,
  normalizeLegalCollectionVisibility,
  canReadLegalCollection,
  canManageLegalCollection,
  canReadLegalSession
};
