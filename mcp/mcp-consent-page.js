"use strict";

function renderMcpConsentPage({ pending, request, csrf, user }) {
  const escape = value => String(value || "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>连接企业知识库</title><body><main><h1>连接企业知识库</h1>
<p>应用：${escape(pending.clientName)}</p><p>回调地址：${escape(pending.redirectUri)}</p>
<p>允许此应用代表你搜索和读取已发布的公司、海外公司、人物、行业与报告内容，并在回答中引用网站链接。</p>
<p>授权不包含草稿、上传原始材料、网站修改或个人记忆写入。授权最长有效 30 天。</p>
<form method="post" action="/mcp/consent">
<input type="hidden" name="request" value="${escape(request)}"><input type="hidden" name="csrf" value="${escape(csrf)}">
${user ? `<p>当前账号：${escape(user.username)}</p>` : '<p><label>网站账号 <input name="username" autocomplete="username" required maxlength="100"></label></p><p><label>网站密码 <input type="password" name="password" autocomplete="current-password" required maxlength="500"></label></p>'}
<button name="decision" value="allow" type="submit">授权只读访问</button>
<button name="decision" value="deny" type="submit" formnovalidate>取消</button>
</form><p>你的网站密码只提交给本网站。可在连接器中断开连接；网站端提供撤销授权入口。</p>
</main></body></html>`;
}

function renderMcpConnectionsPage(csrf) {
  return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>知识库连接授权</title><body><h1>知识库连接授权</h1><p>此操作立即撤销当前网站账号授权给外部 MCP 客户端的全部连接。需要时可从 ChatGPT 或 Claude 重新连接。</p>
<form method="post" action="/mcp/connections"><input type="hidden" name="csrf" value="${csrf}"><button type="submit">撤销我的全部连接授权</button></form><p><a href="/">返回网站</a></p></body></html>`;
}

module.exports = { renderMcpConsentPage, renderMcpConnectionsPage };
