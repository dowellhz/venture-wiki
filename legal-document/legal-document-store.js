"use strict";

const { canReadLegalSession } = require("./legal-collection-access.js");
const { createInMemoryLegalCollectionStore } = require("./in-memory-legal-collection-store.js");

function createInMemoryLegalDocumentStore({ now = () => new Date().toISOString(), id = defaultId } = {}) {
  const collections = new Map();
  const files = new Map();
  const chunksById = new Map();
  const sessions = new Map();
  const messages = new Map();
  const countCollectionFiles = createCollectionFileCounter(files);
  const touchCollection = createCollectionToucher(collections, now);
  const getChunk = createChunkReader(chunksById);
  const readFileContent = createFileContentReader(files);
  const readOriginalFile = createOriginalFileReader(files);
  const collectionStore = createInMemoryLegalCollectionStore({ collections, countFiles: countCollectionFiles, now, id });
  const { getCollection } = collectionStore;

  async function listFiles(collectionId, { actor = "" } = {}) {
    const collection = await getCollection(collectionId, { actor });
    if (!collection) return null;
    return Array.from(files.values())
      .filter((file) => file.collectionId === collectionId)
      .sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")))
      .map((file) => ({ ...file }));
  }

  async function createFile(collectionId, input = {}) {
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
      originalBuffer: input.originalBuffer || null,
      extractedPath: input.extractedPath || "",
      indexRevision: input.indexRevision || "",
      extractedText: input.extractedText || "",
      error: input.error || "",
      createdAt: at,
      updatedAt: at
    };
    files.set(file.id, file);
    touchCollection(collectionId, at);
    return { ...file };
  }

  async function updateFile(fileId, patch = {}) {
    const file = files.get(fileId);
    if (!file) return null;
    Object.assign(file, patch, { updatedAt: now() });
    touchCollection(file.collectionId, file.updatedAt);
    return { ...file };
  }

  async function getFile(fileId, { actor = "" } = {}) {
    const file = files.get(fileId) || null;
    if (!file) return null;
    const collection = await getCollection(file.collectionId, { actor });
    if (!collection) return null;
    return { ...file };
  }

  async function deleteFile(fileId) {
    const file = files.get(fileId) || null;
    if (!file) return null;
    files.delete(fileId);
    for (const key of Array.from(chunksById.keys())) {
      if (chunksById.get(key)?.fileId === fileId) chunksById.delete(key);
    }
    touchCollection(file.collectionId);
    return { ...file };
  }

  async function replaceChunks(fileId, chunks = [], { indexRevision = "" } = {}) {
    const file = files.get(fileId);
    if (!file) return [];
    for (const key of Array.from(chunksById.keys())) {
      if (chunksById.get(key)?.fileId === fileId) chunksById.delete(key);
    }
    chunks.forEach((chunk, index) => {
      const idValue = chunk.id || id("legal_chunk");
      chunksById.set(idValue, {
        id: idValue,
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
    if (indexRevision) files.set(fileId, { ...file, indexRevision, updatedAt: now() });
    return listChunks({ collectionId: file.collectionId });
  }

  async function listChunks({ collectionId = "", fileId = "" } = {}) {
    return Array.from(chunksById.values())
      .filter((chunk) => !collectionId || chunk.collectionId === collectionId)
      .filter((chunk) => !fileId || chunk.fileId === fileId)
      .sort((a, b) => (a.fileId || "").localeCompare(b.fileId || "") || (a.chunkIndex || 0) - (b.chunkIndex || 0))
      .map((chunk) => ({ ...chunk }));
  }

  async function createSession(collectionId, input = {}) {
    const at = now();
    const session = {
      id: id("legal_session"),
      collectionId,
      title: input.title || "法律问答",
      owner: input.owner || "",
      createdAt: at,
      updatedAt: at
    };
    sessions.set(session.id, session);
    touchCollection(collectionId, at);
    return { ...session };
  }

  async function createMessage(sessionId, input = {}) {
    const at = now();
    const message = {
      id: id("legal_msg"),
      sessionId,
      role: input.role || "assistant",
      content: input.content || "",
      answer: input.answer || "",
      citations: Array.isArray(input.citations) ? input.citations : [],
      retrievalTrace: input.retrievalTrace || null,
      createdAt: at
    };
    messages.set(message.id, message);
    const session = sessions.get(sessionId);
    if (session) {
      session.updatedAt = at;
      touchCollection(session.collectionId, at);
    }
    return { ...message };
  }

  async function getSession(sessionId, { actor = "" } = {}) {
    const session = sessions.get(sessionId) || null;
    if (!session) return null;
    if (!canReadLegalSession(session, actor)) return null;
    const collection = await getCollection(session.collectionId, { actor });
    if (!collection) return null;
    const sessionMessages = Array.from(messages.values())
      .filter((message) => message.sessionId === sessionId)
      .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
      .map((message) => ({ ...message }));
    return { ...session, messages: sessionMessages };
  }

  async function clearSessionMessages(sessionId) {
    const session = sessions.get(sessionId) || null;
    if (!session) return null;
    for (const [messageId, message] of Array.from(messages.entries())) {
      if (message.sessionId === sessionId) messages.delete(messageId);
    }
    session.updatedAt = now();
    touchCollection(session.collectionId, session.updatedAt);
    return getSession(sessionId);
  }

  async function listSessions(collectionId, { actor = "" } = {}) {
    const collection = await getCollection(collectionId, { actor });
    if (!collection) return null;
    return Array.from(sessions.values())
      .filter((session) => session.collectionId === collectionId)
      .filter((session) => canReadLegalSession(session, actor))
      .map((session) => ({
        ...session,
        messageCount: Array.from(messages.values()).filter((message) => message.sessionId === session.id).length,
        lastMessageAt: session.updatedAt || session.createdAt
      }))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  }

  async function getMessage(messageId, { actor = "" } = {}) {
    const message = messages.get(messageId) || null;
    if (!message) return null;
    const session = sessions.get(message.sessionId) || null;
    if (!session) return null;
    if (!canReadLegalSession(session, actor)) return null;
    const collection = await getCollection(session.collectionId, { actor });
    if (!collection) return null;
    return { ...message };
  }

  return {
    ...collectionStore,
    listFiles,
    createFile,
    updateFile,
    getFile,
    deleteFile,
    replaceChunks,
    listChunks,
    getChunk,
    readFileContent,
    readOriginalFile,
    createSession,
    createMessage,
    listSessions,
    getMessage,
    getSession,
    clearSessionMessages
  };
}

function createCollectionFileCounter(files) {
  return (collectionId) => Array.from(files.values()).filter((file) => file.collectionId === collectionId).length;
}

function createCollectionToucher(collections, now) {
  return (collectionId, at = now()) => {
    const collection = collections.get(collectionId);
    if (collection) collection.updatedAt = at;
  };
}

function createChunkReader(chunksById) {
  return async (chunkId) => {
    const chunk = chunksById.get(chunkId) || null;
    return chunk ? { ...chunk } : null;
  };
}

function createFileContentReader(files) {
  return async (fileId) => {
    const file = files.get(fileId) || null;
    if (!file) return null;
    return { file: { ...file }, text: file.extractedText || "" };
  };
}

function createOriginalFileReader(files) {
  return async (fileId) => {
    const file = files.get(fileId) || null;
    if (!file?.originalBuffer) return null;
    return {
      file: { ...file },
      buffer: Buffer.isBuffer(file.originalBuffer) ? file.originalBuffer : Buffer.from(file.originalBuffer),
      contentType: file.contentType || "application/octet-stream"
    };
  };
}

function defaultId(prefix = "legal") {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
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

module.exports = {
  createInMemoryLegalDocumentStore
};
