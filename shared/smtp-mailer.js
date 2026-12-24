"use strict";

const { connectSmtp } = require("./smtp-transport.js");

async function sendSmtpMail({
  host,
  port = 587,
  secure = false,
  startTls = false,
  username = "",
  password = "",
  timeoutMs = 20000,
  servername = host,
  from,
  to = [],
  message,
  connectionFactory = connectSmtp
} = {}) {
  const client = await connectionFactory({ host, port, secure, timeoutMs, servername });
  try {
    await client.readResponse();
    await client.command(`EHLO ${smtpLocalName()}`);
    if (!secure && startTls) {
      await client.command("STARTTLS", [220]);
      await client.upgradeTls({ servername });
      await client.command(`EHLO ${smtpLocalName()}`);
    }
    if (username || password) {
      await client.command("AUTH LOGIN", [334]);
      await client.command(Buffer.from(username, "utf8").toString("base64"), [334]);
      await client.command(Buffer.from(password, "utf8").toString("base64"), [235]);
    }
    await client.command(`MAIL FROM:<${extractEmailAddress(from)}>`);
    for (const recipient of normalizeRecipients(to)) {
      await client.command(`RCPT TO:<${extractEmailAddress(recipient)}>`, [250, 251]);
    }
    await client.command("DATA", [354]);
    await client.writeRaw(`${dotStuff(message)}\r\n.`);
    await client.readResponse([250]);
    await client.command("QUIT", [221]);
    return { ok: true };
  } finally {
    client.end();
  }
}

function normalizeRecipients(value) {
  const raw = Array.isArray(value) ? value : String(value || "").split(/[,\n;]/);
  return Array.from(new Set(raw.map((item) => String(item || "").trim()).filter(Boolean)));
}

function extractEmailAddress(value = "") {
  const text = String(value || "").trim();
  const match = text.match(/<([^<>@\s]+@[^<>@\s]+)>/) || text.match(/([^<>\s,;]+@[^<>\s,;]+)/);
  if (!match) throw new Error(`Invalid email address: ${value}`);
  return match[1];
}

function dotStuff(value = "") {
  return normalizeCrlf(value).split("\r\n").map((line) => line.startsWith(".") ? `.${line}` : line).join("\r\n");
}

function normalizeCrlf(value = "") {
  return String(value || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n/g, "\r\n");
}

function smtpLocalName() {
  return "enterprise-wiki.local";
}

module.exports = {
  sendSmtpMail
};
