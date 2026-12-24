---
Status: Reference
Updated: 2026-07-19
---

# EWIP：前端页面资源运行时

## Status

已于 2026-07-19 完成。公司目录、通用类型目录和海外公司目录已统一使用页面资源生命周期。
单元测试覆盖带缓存刷新、过期响应拒绝、通用目录分页和海外目录异步加载。
`scripts/smoke-directory-render-stability.mjs` 覆盖公司列表直达、公司分类、速递和海外公司目录，
页面从就绪状态退回全屏加载时会直接失败。

## Problem

Directory-like pages currently have multiple authorities for async state:

- Route controllers decide whether to render a loading shell.
- View-models own remote page caches.
- Data services decide when to fall back to local data.
- Views also contain empty/loading copy.
- Controllers patch list fragments after a separate render pass.

This has repeatedly caused `ready -> loading -> ready` flicker, direct URL loading stalls, and stale async responses replacing the current route.

## Goal

Introduce one page resource runtime for directory/list pages. Route, cache, remote fetch and fallback all emit events into one resource snapshot. Views render only that snapshot.

The first migration target is the company directory page. The same runtime must then be used by generic wiki type directories and US company directory pages.

## State Model

- `idle`: no route has been requested.
- `loading_without_cache`: first load for a route and there is no usable cached page.
- `refreshing_with_cache`: a request is active while an old page remains visible.
- `ready`: request finished with a page containing entries.
- `empty`: request finished with a valid empty page.
- `error_without_cache`: request failed and there is no page to show.
- `error_with_cache`: request failed while a cached page remains visible.
- `stale_ignored`: an older response returned after the route/request changed.

## Event Model

- `routeChanged`
- `cacheHit`
- `requestStarted`
- `requestSucceeded`
- `requestFailed`
- `requestIgnored`
- `pageInvalidated`

## Rendering Rules

- A page with cached data must never render a full loading shell.
- A stale response must not modify DOM or cache.
- `error_with_cache` renders the cached page plus lightweight error affordance.
- `error_without_cache` renders an error page state.
- Initial rendering and async replacement must consume the same resource snapshot.

## Migration Plan

1. Add `frontend/page-resource-state-machine.js` and `frontend/page-resource-store.js`.
2. Add tests for all state transitions and stale response handling.
3. Refactor `frontend/company-directory-page-controller.js` so company and generic type page routes begin, resolve and reject through the resource store.
4. Remove controller-owned loading fallback paths that can replace ready content.
5. Update generic type directories to use the same snapshots.
6. Adapt US company directory rendering to the same ready/refresh/error contract.
7. Add browser-level smoke coverage for direct URL, click navigation, pagination, detail return, slow requests and failed requests with cache.

## Acceptance Criteria

- Direct company directory URLs do not remain loading after data resolves.
- Cached company category pages refresh without showing a full loading shell.
- Generic type pages and weekly digest pages follow the same first-paint behavior.
- US company directory refresh never clears existing list content.
- Tests fail if any directory page goes from ready content back to full loading during refresh.
