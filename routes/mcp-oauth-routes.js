"use strict";

const express = require("express");
const { rateLimit } = require("express-rate-limit");
const { randomBytes, timingSafeEqual } = require("node:crypto");
const { mcpAuthRouter } = require("@modelcontextprotocol/sdk/server/auth/router.js");
const { renderMcpConsentPage, renderMcpConnectionsPage } = require("../mcp/mcp-consent-page.js");
const { SCOPE } = require("../mcp/mcp-oauth-provider.js");

const AUTH_PATHS = new Set(["/authorize", "/token", "/register", "/revoke", "/mcp/consent", "/mcp/connections",
  "/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource/mcp"]);

function createMcpOAuthRoutes({ provider, authService, publicUrl }) {
  const origin = new URL(publicUrl).origin;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use((_req, res, next) => {
    res.setHeader("Cache-Control", "no-store");
    // Preserve Origin on same-origin form POSTs; cross-origin callbacks receive no referrer.
    res.setHeader("Referrer-Policy", "same-origin");
    next();
  });
  app.use(["/mcp/consent", "/mcp/connections"], rateLimit({ windowMs: 60000, limit: 20, standardHeaders: true, legacyHeaders: false }));
  app.use(["/mcp/consent", "/mcp/connections"], express.urlencoded({ extended: false, limit: "8kb" }));
  app.get(["/mcp/consent", "/mcp/connections"], async (req, res) => {
    const user = await authService.currentUser(req);
    const connections = req.path === "/mcp/connections";
    if (connections && !user) return res.status(401).send('请先登录网站，再打开此页面。');
    const request = String(req.query.request || "");
    const pending = connections ? null : await provider.pending(request);
    if (!connections && !pending) return res.status(400).send("授权请求已过期，请从连接器重新连接。");
    const csrf = randomBytes(32).toString("base64url");
    const secure = origin.startsWith("https:") ? "; Secure" : "";
    res.setHeader("Set-Cookie", `ew_mcp_csrf=${csrf}; HttpOnly; SameSite=Lax; Path=/mcp; Max-Age=600${secure}`);
    // Chromium also applies form-action to the post-consent redirect. Only allow
    // the callback origin from this validated, registered authorization request.
    const callbackSource = pending ? ` ${new URL(pending.redirectUri).origin}` : "";
    res.setHeader("Content-Security-Policy", `default-src 'none'; form-action 'self'${callbackSource}; frame-ancestors 'none'; base-uri 'none'`);
    res.type("html").send(connections ? renderMcpConnectionsPage(csrf) : renderMcpConsentPage({ pending, request, csrf, user }));
  });
  function validateForm(req, res, next) {
    const csrfCookie = String(req.headers.cookie || "").split(";").map(part => part.trim()).find(part => part.startsWith("ew_mcp_csrf="))?.slice(12) || "";
    const csrf = String(req.body.csrf || "");
    if (req.headers.origin !== origin || !/^[A-Za-z0-9_-]{43}$/.test(csrf) || !/^[A-Za-z0-9_-]{43}$/.test(csrfCookie) || !timingSafeEqual(Buffer.from(csrf), Buffer.from(csrfCookie))) {
      return res.status(403).send("授权页面已失效，请重新打开连接器。");
    }
    next();
  }
  app.post("/mcp/connections", validateForm, async (req, res) => {
    const user = await authService.currentUser(req);
    if (!user) return res.status(401).send("请先登录网站。");
    await provider.revokeUser(user);
    return res.type("text").send("已撤销当前账号的全部连接授权。");
  });
  app.post("/mcp/consent", validateForm, async (req, res) => {
    const pending = await provider.pending(String(req.body.request || ""));
    if (!pending) return res.status(400).send("授权请求已过期。");
    if (req.body.decision === "deny") {
      return res.redirect(303, await provider.approve(String(req.body.request), null, false));
    }
    if (req.body.decision !== "allow") return res.status(400).send("请选择授权或取消。");
    let user = await authService.currentUser(req);
    if (!user) {
      const login = await authService.login({ username: req.body.username, password: req.body.password, req });
      if (!login.ok) return res.status(401).send("账号或密码不正确，请返回重试。");
      user = login.user;
      res.setHeader("Set-Cookie", login.cookie);
    }
    const redirect = await provider.approve(String(req.body.request), user, req.body.decision === "allow");
    res.redirect(303, redirect);
  });
  app.use(mcpAuthRouter({ provider, issuerUrl: new URL(origin), resourceServerUrl: new URL("/mcp", origin),
    scopesSupported: [SCOPE, "offline_access"], resourceName: "Enterprise Wiki" }));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    res.status(error?.status || 400).json({ error: "invalid_request", error_description: "Authorization could not be completed. Reconnect and try again." });
  });
  function matches(url) { return AUTH_PATHS.has(url.pathname); }
  function handle(req, res, url) {
    if (!matches(url)) return Promise.resolve(false);
    return new Promise((resolve, reject) => {
      const finish = () => { res.off("close", finish); res.off("finish", finish); resolve(true); };
      res.once("finish", finish);
      res.once("close", finish);
      app(req, res, error => {
        res.off("finish", finish); res.off("close", finish);
        if (error) reject(error); else resolve(false);
      });
    });
  }
  return { matches, handle };
}

module.exports = { createMcpOAuthRoutes, AUTH_PATHS };
