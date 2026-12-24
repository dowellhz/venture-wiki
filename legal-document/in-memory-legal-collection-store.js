"use strict";

const {
  normalizeLegalCollectionVisibility,
  canReadLegalCollection,
  canManageLegalCollection
} = require("./legal-collection-access.js");

function createInMemoryLegalCollectionStore({ collections, countFiles, now, id }) {
  async function listCollections({ actor = "" } = {}) {
    return Array.from(collections.values())
      .filter((item) => canReadLegalCollection(item, actor))
      .map((item) => ({ ...item, fileCount: countFiles(item.id) }))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function createCollection(input = {}) {
    const at = now();
    const collection = {
      id: id("legal_collection"),
      name: input.name,
      description: input.description || "",
      owner: input.owner || "",
      visibility: normalizeLegalCollectionVisibility(input.visibility),
      createdAt: at,
      updatedAt: at
    };
    collections.set(collection.id, collection);
    return { ...collection, fileCount: 0 };
  }

  async function getCollection(collectionId, { actor = "" } = {}) {
    const collection = collections.get(collectionId) || null;
    if (!collection || !canReadLegalCollection(collection, actor)) return null;
    return { ...collection, fileCount: countFiles(collection.id) };
  }

  async function getManageableCollection(collectionId, { actor = "" } = {}) {
    const collection = collections.get(collectionId) || null;
    if (!collection || !canManageLegalCollection(collection, actor)) return null;
    return { ...collection, fileCount: countFiles(collection.id) };
  }

  async function updateCollection(collectionId, patch = {}) {
    const collection = collections.get(collectionId) || null;
    if (!collection) return null;
    if (Object.hasOwn(patch, "visibility")) {
      collection.visibility = normalizeLegalCollectionVisibility(patch.visibility);
    }
    collection.updatedAt = now();
    return { ...collection, fileCount: countFiles(collection.id) };
  }

  return { listCollections, createCollection, getCollection, getManageableCollection, updateCollection };
}

module.exports = { createInMemoryLegalCollectionStore };
