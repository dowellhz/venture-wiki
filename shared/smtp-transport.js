"use strict";

const net = require("node:net");
const tls = require("node:tls");

async function connectSmtp({
  host,
  port,
  secure,
  timeoutMs,
  servername,
  netConnect = net.connect,
  tlsConnect = tls.connect
} = {}) {
  if (!host) throw new Error("SMTP host required");
  const socket = secure
    ? tlsConnect({ host, port, servername, timeout: timeoutMs })
    : netConnect({ host, port, timeout: timeoutMs });
  return createSmtpConnection(socket, { timeoutMs, tlsConnect });
}

function createSmtpConnection(socket, options = {}) {
  const timeoutMs = typeof options === "number" ? options : options.timeoutMs || 20000;
  const tlsConnect = typeof options === "object" && options.tlsConnect ? options.tlsConnect : tls.connect;
  let currentSocket = socket;
  let buffer = "";
  const waiters = [];
  bindSocket(currentSocket);

  function bindSocket(nextSocket) {
    nextSocket.setTimeout(timeoutMs);
    nextSocket.on("data", (chunk) => {
      buffer += chunk.toString("utf8");
      flushWaiters();
    });
    nextSocket.on("error", (error) => {
      while (waiters.length) waiters.shift().reject(error);
    });
    nextSocket.on("timeout", () => {
      const error = new Error("SMTP connection timeout");
      nextSocket.destroy(error);
      while (waiters.length) waiters.shift().reject(error);
    });
  }

  function flushWaiters() {
    while (waiters.length) {
      const response = takeCompleteResponse();
      if (!response) return;
      waiters.shift().resolve(response);
    }
  }

  function takeCompleteResponse() {
    const lines = buffer.split(/\r?\n/);
    if (lines.length < 2) return null;
    let consumed = 0;
    const responseLines = [];
    for (const line of lines) {
      if (!line) break;
      consumed += line.length + (buffer.includes("\r\n") ? 2 : 1);
      responseLines.push(line);
      if (/^\d{3} /.test(line)) {
        buffer = buffer.slice(consumed);
        const code = Number(line.slice(0, 3));
        return { code, text: responseLines.join("\n") };
      }
    }
    return null;
  }

  async function readResponse(expectedCodes = [220, 250]) {
    const response = takeCompleteResponse() || await new Promise((resolve, reject) => {
      waiters.push({ resolve, reject });
    });
    const expected = Array.isArray(expectedCodes) ? expectedCodes : [expectedCodes];
    if (!expected.includes(response.code)) {
      throw new Error(`SMTP unexpected response ${response.code}: ${response.text}`);
    }
    return response;
  }

  async function writeRaw(value) {
    await new Promise((resolve, reject) => {
      currentSocket.write(`${normalizeCrlf(value)}\r\n`, "utf8", (error) => error ? reject(error) : resolve());
    });
  }

  async function command(value, expectedCodes = [250]) {
    await writeRaw(value);
    return readResponse(expectedCodes);
  }

  async function upgradeTls(tlsOptions = {}) {
    currentSocket.removeAllListeners("data");
    currentSocket.removeAllListeners("error");
    currentSocket.removeAllListeners("timeout");
    currentSocket = tlsConnect({ socket: currentSocket, ...tlsOptions });
    buffer = "";
    bindSocket(currentSocket);
    await new Promise((resolve, reject) => {
      currentSocket.once("secureConnect", resolve);
      currentSocket.once("error", reject);
    });
  }

  return {
    readResponse,
    writeRaw,
    command,
    upgradeTls,
    end: () => currentSocket.end()
  };
}

function normalizeCrlf(value = "") {
  return String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
}

module.exports = {
  connectSmtp,
  createSmtpConnection
};
