const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");

const { sendSmtpMail } = require("../shared/smtp-mailer.js");
const { connectSmtp, createSmtpConnection } = require("../shared/smtp-transport.js");
function createRecordingSmtpClient({ failOnCommand } = {}) {
  return {
    commands: [],
    expectedCodesByCommand: new Map(),
    rawWrites: [],
    upgradeTlsCalls: [],
    ended: false,
    async readResponse() {
      return { code: 250, text: "250 OK" };
    },
    async command(value, expectedCodes = [250]) {
      this.commands.push(value);
      this.expectedCodesByCommand.set(value, expectedCodes);
      if (failOnCommand?.test(value)) throw new Error(`rejected command: ${value}`);
      return { code: 250, text: "250 OK" };
    },
    async writeRaw(value) {
      this.rawWrites.push(value);
    },
    async upgradeTls(options) {
      this.upgradeTlsCalls.push(options);
    },
    end() {
      this.ended = true;
    }
  };
}

function createMockSocket() {
  const socket = new EventEmitter();
  socket.writes = [];
  socket.timeoutMs = 0;
  socket.ended = false;
  socket.destroyed = null;
  socket.setTimeout = (timeoutMs) => {
    socket.timeoutMs = timeoutMs;
  };
  socket.write = (value, encoding, callback) => {
    socket.writes.push({ value, encoding });
    if (callback) callback();
    return true;
  };
  socket.destroy = (error) => {
    socket.destroyed = error || true;
  };
  socket.end = () => {
    socket.ended = true;
  };
  return socket;
}

test("sendSmtpMail sends smtp commands and dot-stuffs message body", async () => {
  const client = createRecordingSmtpClient();

  const result = await sendSmtpMail({
    host: "smtp.example.com",
    port: 587,
    from: "Wiki <wiki@example.com>",
    to: ["a@example.com", "Name <b@example.com>"],
    message: "hello\r\n.line",
    connectionFactory: async () => client
  });

  assert.equal(result.ok, true);
  assert.equal(client.ended, true);
  assert.deepEqual(client.commands, [
    "EHLO enterprise-wiki.local",
    "MAIL FROM:<wiki@example.com>",
    "RCPT TO:<a@example.com>",
    "RCPT TO:<b@example.com>",
    "DATA",
    "QUIT"
  ]);
  assert.match(client.rawWrites[0], /hello\r\n\.\.line\r\n\./);
});

test("sendSmtpMail upgrades TLS when startTls is enabled on an insecure connection", async () => {
  const client = createRecordingSmtpClient();

  await sendSmtpMail({
    host: "smtp.example.com",
    secure: false,
    startTls: true,
    servername: "smtp.example.com",
    from: "wiki@example.com",
    to: ["a@example.com"],
    message: "hello",
    connectionFactory: async () => client
  });

  assert.equal(client.upgradeTlsCalls.length, 1);
  assert.deepEqual(client.upgradeTlsCalls[0], { servername: "smtp.example.com" });
  assert.deepEqual(client.commands.slice(0, 3), [
    "EHLO enterprise-wiki.local",
    "STARTTLS",
    "EHLO enterprise-wiki.local"
  ]);
  assert.deepEqual(client.expectedCodesByCommand.get("STARTTLS"), [220]);
});

test("sendSmtpMail does not upgrade TLS when already using a secure connection", async () => {
  const client = createRecordingSmtpClient();

  await sendSmtpMail({
    host: "smtp.example.com",
    secure: true,
    startTls: true,
    from: "wiki@example.com",
    to: ["a@example.com"],
    message: "hello",
    connectionFactory: async () => client
  });

  assert.equal(client.upgradeTlsCalls.length, 0);
  assert.equal(client.commands[0], "EHLO enterprise-wiki.local");
  assert.equal(client.commands.includes("STARTTLS"), false);
});

test("sendSmtpMail propagates command failure and closes the connection", async () => {
  const client = createRecordingSmtpClient({
    failOnCommand: /^RCPT TO:/
  });

  await assert.rejects(
    sendSmtpMail({
      host: "smtp.example.com",
      from: "wiki@example.com",
      to: ["bad@example.com"],
      message: "hello",
      connectionFactory: async () => client
    }),
    /rejected command/
  );
  assert.equal(client.ended, true);
});

test("sendSmtpMail rejects invalid recipient format and closes the connection", async () => {
  const client = createRecordingSmtpClient();

  await assert.rejects(
    sendSmtpMail({
      host: "smtp.example.com",
      from: "wiki@example.com",
      to: ["not an address"],
      message: "hello",
      connectionFactory: async () => client
    }),
    /Invalid email address/
  );
  assert.equal(client.ended, true);
});

test("connectSmtp reads responses from a mocked socket", async () => {
  const socket = createMockSocket();
  let capturedOptions;
  const client = await connectSmtp({
    host: "smtp.example.com",
    port: 2525,
    secure: false,
    timeoutMs: 1234,
    netConnect: (options) => {
      capturedOptions = options;
      return socket;
    }
  });

  const pending = client.readResponse([220]);
  socket.emit("data", Buffer.from("220 smtp.example.com ready\r\n"));
  const response = await pending;

  assert.equal(response.code, 220);
  assert.deepEqual(capturedOptions, { host: "smtp.example.com", port: 2525, timeout: 1234 });
  assert.equal(socket.timeoutMs, 1234);
  client.end();
  assert.equal(socket.ended, true);
});

test("createSmtpConnection rejects pending reads on socket timeout", async () => {
  const socket = createMockSocket();
  const client = createSmtpConnection(socket, 10);

  const pending = assert.rejects(client.readResponse(), /SMTP connection timeout/);
  socket.emit("timeout");
  await pending;

  assert.match(socket.destroyed.message, /SMTP connection timeout/);
});
