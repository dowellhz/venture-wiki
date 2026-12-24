"use strict";

const path = require("node:path");
const { createNodeFileStorage } = require("../shared/node-file-storage.js");
const {
  normalizeLegalCollectionVisibility,
  canReadLegalCollection,
  canManageLegalCollection,
  canReadLegalSession
} = require("./legal-collection-access.js");

function createFileLegalSessionStore({ readState, writeState, now, id }) {
  async function createSession(collectionId, input = {}) {
    const state = await readState();
    const at = now();
    const session = {
      id: id("legal_session"), collectionId, title: input.title || "法律问答",
      owner: input.owner || "", createdAt: at, updatedAt: at
    };
    state.sessions.push(session);
    touchCollection(state, collectionId, at);
    await writeState(state);
    return { ...session };
  }

  async function createMessage(sessionId, input = {}) {
    const state = await readState();
    const at = now();
    const message = {
      id: id("legal_msg"), sessionId, role: input.role || "assistant",
      content: input.content || "", answer: input.answer || "",
      citations: Array.isArray(input.citations) ? input.citations : [],
      retrievalTrace: input.retrievalTrace || null, createdAt: at
    };
    state.messages.push(message);
    const session = state.sessions.find((item) => item.id === sessionId);
    if (session) {
      session.updatedAt = at;
      touchCollection(state, session.collectionId, at);
    }
    await writeState(state);
    return { ...message };
  }

  async function getSession(sessionId, { actor = "" } = {}) {
    const state = await readState();
    const session = state.sessions.find((item) => item.id === sessionId) || null;
    if (!session) return null;
    const collection = state.collections.find((item) => item.id === session.collectionId) || null;
    if (!collection || !canReadLegalCollection(collection, actor) || !canReadLegalSession(session, actor)) return null;
    return {
      ...session,
      messages: state.messages.filter((message) => message.sessionId === sessionId)
        .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
        .map((message) => ({ ...message }))
    };
  }

  async function listSessions(collectionId, { actor = "" } = {}) {
    const state = await readState();
    const collection = state.collections.find((item) => item.id === collectionId) || null;
    if (!collection || !canReadLegalCollection(collection, actor)) return null;
    return state.sessions.filter((session) => session.collectionId === collectionId && canReadLegalSession(session, actor))
      .map((session) => ({
        ...session,
        messageCount: state.messages.filter((message) => message.sessionId === session.id).length,
        lastMessageAt: session.updatedAt || session.createdAt
      }))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function getMessage(messageId, { actor = "" } = {}) {
    const state = await readState();
    const message = state.messages.find((item) => item.id === messageId) || null;
    if (!message) return null;
    const session = state.sessions.find((item) => item.id === message.sessionId) || null;
    const collection = state.collections.find((item) => item.id === session?.collectionId) || null;
    if (!session || !collection || !canReadLegalCollection(collection, actor) || !canReadLegalSession(session, actor)) return null;
    return { ...message };
  }

  return { createSession, createMessage, getSession, listSessions, getMessage };
}

function createFileLegalDocumentStore({
  rootDir = process.cwd(),
  storage = createNodeFileStorage(),
  now = () => new Date().toISOString(),
  id = defaultId
} = {}) {
  const baseDir = path.join(rootDir, "data", "legal-documents");
  const statePath = path.join(baseDir, "state.json");
  const fileDir = path.join(baseDir, "files");

  async function readState() {
    const state = await storage.readJson(statePath, null);
    return normalizeState(state);
  }

  async function writeState(state) {
    await storage.ensureDir(baseDir);
    await storage.writeJson(statePath, normalizeState(state));
  }
  const sessionStore = createFileLegalSessionStore({ readState, writeState, now, id });

  async function listCollections({ actor = "" } = {}) {
    const state = await readState();
    return state.collections
      .filter((item) => canReadLegalCollection(item, actor))
      .map((item) => ({ ...item, fileCount: state.files.filter((file) => file.collectionId === item.id).length }))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function createCollection(input = {}) {
    const state = await readState();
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
    state.collections.push(collection);
    await writeState(state);
    return { ...collection, fileCount: 0 };
  }

  async function getCollection(collectionId, { actor = "" } = {}) {
    const state = await readState();
    const collection = state.collections.find((item) => item.id === collectionId) || null;
    if (!collection || !canReadLegalCollection(collection, actor)) return null;
    return { ...collection, fileCount: state.files.filter((file) => file.collectionId === collection.id).length };
  }

  async function getManageableCollection(collectionId, { actor = "" } = {}) {
    const state = await readState();
    const collection = state.collections.find((item) => item.id === collectionId) || null;
    if (!collection || !canManageLegalCollection(collection, actor)) return null;
    return { ...collection, fileCount: state.files.filter((file) => file.collectionId === collection.id).length };
  }

  async function updateCollection(collectionId, patch = {}) {
    const state = await readState();
    const collection = state.collections.find((item) => item.id === collectionId) || null;
    if (!collection) return null;
    if (Object.hasOwn(patch, "visibility")) {
      collection.visibility = normalizeLegalCollectionVisibility(patch.visibility);
    }
    collection.updatedAt = now();
    await writeState(state);
    return { ...collection, fileCount: state.files.filter((file) => file.collectionId === collection.id).length };
  }

  async function listFiles(collectionId, { actor = "" } = {}) {
    const collection = await getCollection(collectionId, { actor });
    if (!collection) return null;
    const state = await readState();
    return state.files
      .filter((file) => file.collectionId === collectionId)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((file) => ({ ...file, extractedText: undefined }));
  }

  async function createFile(collectionId, input = {}) {
    const state = await readState();
    const at = now();
    const file = {
      id: id("legal_file"),
      collectionId,
      name: input.name,
      filename: input.filename || input.name,
      contentType: input.contentType || "application/octet-stream",
      jurisdiction: input.jurisdiction || "cn",
      size: Number(input.size || 0),
      status: input.status || "uploaded",
      indexingStatus: input.indexingStatus || "pending",
      locatorMode: input.locatorMode || "pending",
      originalPath: input.originalPath || "",
      extractedPath: input.extractedPath || "",
      indexRevision: input.indexRevision || "",
      extractedText: input.extractedText || "",
      error: input.error || "",
      createdAt: at,
      updatedAt: at
    };
    state.files.push(file);
    touchCollection(state, collectionId, at);
    await writeState(state);
    return { ...file, extractedText: undefined };
  }

  async function updateFile(fileId, patch = {}) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId);
    if (!file) return null;
    Object.assign(file, patch, { updatedAt: now() });
    touchCollection(state, file.collectionId, file.updatedAt);
    await writeState(state);
    return { ...file, extractedText: undefined };
  }

  async function getFile(fileId, { actor = "" } = {}) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId) || null;
    if (!file) return null;
    const collection = state.collections.find((item) => item.id === file.collectionId) || null;
    if (!collection || !canReadLegalCollection(collection, actor)) return null;
    return { ...file, extractedText: undefined };
  }

  async function deleteFile(fileId) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId) || null;
    if (!file) return null;
    state.files = state.files.filter((item) => item.id !== fileId);
    state.chunks = state.chunks.filter((chunk) => chunk.fileId !== fileId);
    touchCollection(state, file.collectionId, now());
    await writeState(state);
    await storage.removePath?.(path.join(fileDir, fileId));
    return { ...file, extractedText: undefined };
  }

  async function saveOriginalFile(fileId, { filename = "uploaded-file", dataBase64 = "" } = {}) {
    const buffer = Buffer.from(String(dataBase64 || ""), "base64");
    const dir = path.join(fileDir, fileId);
    const originalPath = path.join(dir, sanitizeFilename(filename));
    await storage.ensureDir(dir);
    await storage.writeBuffer(originalPath, buffer);
    return { originalPath, size: buffer.length };
  }

  async function saveExtractedText(fileId, text = "") {
    const extractedPath = path.join(fileDir, fileId, "extracted.md");
    await storage.ensureDir(path.dirname(extractedPath));
    await storage.writeText(extractedPath, text);
    return extractedPath;
  }

  async function replaceChunks(fileId, chunks = [], { indexRevision = "" } = {}) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId);
    if (!file) return [];
    state.chunks = state.chunks.filter((chunk) => chunk.fileId !== fileId);
    chunks.forEach((chunk, index) => {
      state.chunks.push({
        id: chunk.id || id("legal_chunk"),
        collectionId: file.collectionId,
        fileId,
        jurisdiction: file.jurisdiction || "cn",
        chunkIndex: index,
        text: chunk.text || "",
        quote: chunk.quote || "",
        sectionPath: normalizeSectionPath(chunk.sectionPath),
        sectionTitle: chunk.sectionTitle || "",
        sectionNumber: chunk.sectionNumber || "",
        heading: chunk.heading || "",
        pageNumber: Number(chunk.pageNumber || 0),
        locator: chunk.locator || {},
        embedding: Array.isArray(chunk.embedding) ? chunk.embedding : [],
        embeddingDim: Number(chunk.embeddingDim || 0),
        createdAt: now()
      });
    });
    if (indexRevision) {
      Object.assign(file, { indexRevision: String(indexRevision), updatedAt: now() });
    }
    await writeState(state);
    return listChunks({ collectionId: file.collectionId });
  }

  async function listChunks({ collectionId = "", fileId = "" } = {}) {
    const state = await readState();
    return state.chunks
      .filter((chunk) => !collectionId || chunk.collectionId === collectionId)
      .filter((chunk) => !fileId || chunk.fileId === fileId)
      .sort((a, b) => (a.fileId || "").localeCompare(b.fileId || "") || (a.chunkIndex || 0) - (b.chunkIndex || 0))
      .map((chunk) => ({ ...chunk }));
  }

  async function getChunk(chunkId) {
    const state = await readState();
    const chunk = state.chunks.find((item) => item.id === chunkId) || null;
    return chunk ? { ...chunk } : null;
  }

  async function readFileContent(fileId) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId) || null;
    if (!file) return null;
    const text = file.extractedPath ? await storage.readText(file.extractedPath, file.extractedText || "") : (file.extractedText || "");
    return { file: { ...file, extractedText: undefined }, text };
  }

  async function readOriginalFile(fileId) {
    const state = await readState();
    const file = state.files.find((item) => item.id === fileId) || null;
    if (!file?.originalPath) return null;
    const buffer = await storage.readBuffer(file.originalPath, null);
    return buffer ? { file: { ...file, extractedText: undefined }, buffer, contentType: file.contentType } : null;
  }

  return {
    listCollections,
    createCollection,
    getCollection,
    getManageableCollection,
    updateCollection,
    listFiles,
    createFile,
    updateFile,
    getFile,
    deleteFile,
    saveOriginalFile,
    saveExtractedText,
    replaceChunks,
    listChunks,
    getChunk,
    readFileContent,
    readOriginalFile,
    ...sessionStore
  };
}

function normalizeState(state = {}) {
  const files = Array.isArray(state?.files) ? state.files.map((file) => ({ ...file, jurisdiction: normalizeStoredJurisdiction(file) })) : [];
  const jurisdictionByFileId = new Map(files.map((file) => [file.id, file.jurisdiction || "cn"]));
  return {
    collections: Array.isArray(state?.collections) ? state.collections.map((collection) => ({
      ...collection,
      visibility: normalizeLegalCollectionVisibility(collection.visibility)
    })) : [],
    files,
    chunks: Array.isArray(state?.chunks) ? state.chunks.map((chunk) => ({
      ...chunk,
      jurisdiction: jurisdictionByFileId.get(chunk.fileId) || chunk.jurisdiction || "cn",
      sectionPath: normalizeSectionPath(chunk.sectionPath),
      sectionTitle: chunk.sectionTitle || "",
      sectionNumber: chunk.sectionNumber || "",
      heading: chunk.heading || "",
      pageNumber: Number(chunk.pageNumber || 0),
      embedding: Array.isArray(chunk.embedding) ? chunk.embedding.map((value) => Number(value) || 0) : [],
      embeddingDim: Number(chunk.embeddingDim || (Array.isArray(chunk.embedding) ? chunk.embedding.length : 0))
    })) : [],
    sessions: Array.isArray(state?.sessions) ? state.sessions : [],
    messages: Array.isArray(state?.messages) ? state.messages : []
  };
}

function normalizeStoredJurisdiction(file = {}) {
  const value = String(file.jurisdiction || "").toLowerCase();
  if (value === "us") return "us";
  if (isStrongUsLegalFile(file)) return "us";
  return "cn";
}

function isStrongUsLegalFile(file = {}) {
  const text = [file.name, file.filename, file.extractedPath, file.originalPath].map((item) => String(item || "").toLowerCase()).join(" ");
  return /(?:31\s*cfr|cfr\s*part|united states|u\.s\.|treasury|ecfr|department of the treasury)/.test(text);
}

function touchCollection(state, collectionId, at) {
  const collection = state.collections.find((item) => item.id === collectionId);
  if (collection) collection.updatedAt = at;
}

function sanitizeFilename(value) {
  const name = path.basename(String(value || "uploaded-file")).replace(/[\/\\:*?"<>|]/g, "_");
  return name || "uploaded-file";
}

function normalizeSectionPath(value = []) {
  return Array.isArray(value)
    ? value.map((item) => ({
      level: item?.level || "",
      number: item?.number || "",
      title: item?.title || "",
      raw: item?.raw || ""
    }))
    : [];
}

function defaultId(prefix = "legal") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

module.exports = {
  createFileLegalDocumentStore
};
