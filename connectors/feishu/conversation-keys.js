"use strict";

function conversationKey(event) {
  return conversationSharedKey(event);
}

function conversationSharedKey(event) {
  const connection = conversationConnectionKey(event);
  const scope = String(event?.chatId || event?.senderId || "").trim();
  return scope ? `${connection}:chat:${scope}` : "";
}

function conversationPrivateKey(event) {
  const connection = conversationConnectionKey(event);
  const chat = String(event?.chatId || "direct").trim();
  const sender = String(event?.senderOpenId || event?.senderId || event?.senderUserId || "").trim();
  const scope = sender ? `${chat}:user:${sender}` : chat;
  return scope ? `${connection}:private:${scope}` : "";
}

function conversationConnectionKey(event) {
  return String(event?.connectionId || event?.connectionIndex || "default").trim() || "default";
}

module.exports = {
  conversationKey,
  conversationSharedKey,
  conversationPrivateKey,
  conversationConnectionKey
};
