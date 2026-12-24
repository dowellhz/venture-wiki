---
Status: Reference
---

# Sidebar Navigation Structure

左侧首屏导航由 `index.html` 提供最早可见的静态结构，之后由前端 bundle 水合局部状态。新增或调整栏目时，必须同时考虑静态 HTML、JS 水合边界、样式和带版本号的静态资源缓存。

## 首屏结构

`index.html` 的导航顺序是权威首屏顺序：

1. `#typeFilters` 只放「公司」。
2. `.nav-us.nav-us-inline` 固定放「US」和「设置/US 雷达」。
3. `#secondaryTypeFilters` 放「人物」「行业」「速递」等公司后续的 wiki type。
4. `.nav-secondary` 放入库、更新、问答、雷达、飞书、用户、配置、状态等主功能。

不要把固定栏目放进 `#typeFilters`，因为它会被 `frontend/app-dashboard-view.js` 的 `renderTypeFilters()` 重绘。

## 水合边界

`frontend/app-dashboard-view.js` 只负责重绘 wiki type 计数和 active 状态：

- `#typeFilters` 由 `renderTypeFilters()` 重绘「公司」。
- `#secondaryTypeFilters` 由 `renderTypeFilters()` 重绘「人物」「行业」「速递」等非公司 type。
- `.nav-us-inline` 不是 JS 生成节点，刷新和水合后必须一直存在。

如果新增固定入口，例如某个不属于普通 wiki type 的独立模块，优先放在独立容器中，不要放进会被 `innerHTML` 覆盖的容器。

## 样式规则

`.nav-us` 的默认样式包含上边框，适用于独立分组；嵌入在公司和人物之间时必须使用 `.nav-us-inline`：

- `.nav-us-inline { border-top: 0; box-shadow: none; }`
- 公司和 US 之间不应出现分隔线。
- 移动端样式也要确认 `.nav-us-inline` 不恢复 `padding-top` 或边框。

## 静态资源版本

`index.html` 通过版本号加载资源：

- `styles.css?v=...`
- `vendor/frontend-shell-bundle.js?v=...`

服务端对带 `v` 的静态资源返回 `Cache-Control: public, max-age=31536000, immutable`。因此只要修改了 `styles.css` 或生成的 `vendor/frontend-shell-bundle.js`，必须同步 bump `index.html` 中对应版本号，否则线上浏览器和 Cloudflare 可能继续使用旧 CSS/JS，导致首屏 HTML 和水合结果不一致。

## 测试位置

相关行为由以下测试覆盖：

- `tests/static-shell.test.js`：检查首屏静态 HTML 顺序和 bundle URL。
- `tests/app-dashboard-view.test.js`：检查水合后 `#typeFilters` 和 `#secondaryTypeFilters` 的分工。
- `tests/us-company-radar-view-helpers.test.js`：检查 US 行位置和 `.nav-us-inline` 样式约束。
- `tests/frontend-shell-bundle.test.js`：检查生成 bundle 与 manifest 对齐。

改动前端源码后需要运行：

```bash
npm run build:shell
node --test tests/static-shell.test.js tests/app-dashboard-view.test.js tests/frontend-shell-bundle.test.js tests/us-company-radar-view-helpers.test.js
npm run check:syntax
npm run lint
```

部署前建议再用线上 HTML 检查资源版本是否已生效：

```bash
curl -sS "${WIKI_PUBLIC_URL%/}/" | rg "styles\\.css|frontend-shell-bundle|secondaryTypeFilters|nav-us-inline"
```
