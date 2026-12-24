"use strict";

function createPdfOcrWorkerHost({ createWorker, send }) {
  let initializing = false;
  let worker;
  let recognizing = false;
  return async message => {
    try {
      if (message?.type === "initialize" && !initializing) {
        initializing = true;
        worker = await createWorker(["chi_sim", "eng"], 1, {
          langPath: message.langPath, cacheMethod: "none",
          logger: event => send({ type: "progress", event }),
          errorHandler: error => send({ type: "error", error: String(error) })
        });
        send({ type: "ready" });
      } else if (message?.type === "recognize" && worker && !recognizing) {
        recognizing = true;
        const result = await worker.recognize(message.image);
        recognizing = false;
        send({ type: "result", id: message.id, text: String(result?.data?.text || "") });
      } else throw new Error("OCR worker 请求顺序无效");
    } catch (error) { send({ type: "error", error: error.message || String(error) }); }
  };
}

if (require.main === module) {
  const { createWorker } = require("tesseract.js");
  const send = message => {
    if (process.connected) process.send(message, error => { if (error) process.exit(1); });
  };
  process.on("disconnect", () => process.exit(0));
  process.on("message", createPdfOcrWorkerHost({ createWorker, send }));
}
module.exports = { createPdfOcrWorkerHost };
