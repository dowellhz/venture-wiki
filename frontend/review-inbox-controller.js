(function initWikiReviewInboxController(global) {
  function create({
    query = () => null,
    apiClient = null,
    isCurrentUserAdmin = () => false,
    view = global.WikiReviewInboxView?.create?.()
  } = {}) {
    let state = { status: "idle", payload: null, error: "" };
    let feedState = { status: "idle", payload: null, error: "" };
    let pending = null;
    const resolvedItemKeys = new Set();

    function render() {
      const container = query("#reviewInboxPanel");
      if (!container) return;
      const visible = Boolean(apiClient && isCurrentUserAdmin());
      container.hidden = !visible;
      if (visible) container.innerHTML = view.render(state);
      const feed = query("#watchFeedPanel");
      if (feed) {
        feed.hidden = !apiClient;
        if (apiClient && typeof view.renderWatchFeed === "function") feed.innerHTML = view.renderWatchFeed(feedState);
      }
    }

    async function hydrate({ force = false } = {}) {
      if (!apiClient) return null;
      if (pending) return pending;
      if (!force && feedState.status === "ready" && (!isCurrentUserAdmin() || state.status === "ready")) return state.payload;
      if (isCurrentUserAdmin()) state = { ...state, status: "loading", error: "" };
      feedState = { ...feedState, status: "loading", error: "" };
      render();
      const reviewRequest = isCurrentUserAdmin()
        ? apiClient.requestJson("/api/review-inbox?limit=200")
        : Promise.resolve(null);
      pending = Promise.all([
        reviewRequest,
        apiClient.requestJson("/api/entity-watches/feed?limit=50")
      ])
        .then(([reviewPayload, feedPayload]) => {
          if (reviewPayload && !reviewPayload.ok) throw new Error(reviewPayload.error || "待办加载失败");
          if (!feedPayload?.ok) throw new Error(feedPayload?.error || "关注动态加载失败");
          if (reviewPayload) state = { status: "ready", payload: reconcileResolvedItems(reviewPayload), error: "" };
          feedState = { status: "ready", payload: feedPayload, error: "" };
          render();
          return reviewPayload ? state.payload : null;
        })
        .catch((error) => {
          state = { ...state, status: "error", error: error?.message || String(error) };
          feedState = { ...feedState, status: "error", error: error?.message || String(error) };
          render();
          return null;
        })
        .finally(() => {
          pending = null;
        });
      return pending;
    }

    function invalidate() {
      state = { status: "idle", payload: null, error: "" };
      feedState = { status: "idle", payload: null, error: "" };
    }

    function removeResolvedItem({ kind = "", refId = "" } = {}) {
      const key = reviewItemKey({ kind, target: { refId } });
      if (!key) return false;
      resolvedItemKeys.add(key);
      if (state.payload) {
        state = {
          ...state,
          payload: filterReviewPayload(state.payload, resolvedItemKeys)
        };
      }
      render();
      return true;
    }

    function reconcileResolvedItems(payload = {}) {
      const items = Array.isArray(payload.items) ? payload.items : [];
      const incomingKeys = new Set(items.map(reviewItemKey).filter(Boolean));
      const filtered = filterReviewPayload(payload, resolvedItemKeys);
      for (const key of resolvedItemKeys) {
        if (!incomingKeys.has(key)) resolvedItemKeys.delete(key);
      }
      return filtered;
    }

    async function subscribe({ refId = "", refType = "wiki_entry", label = "" } = {}) {
      const result = await apiClient.postJson("/api/entity-watches/subscribe", { refId, refType, label });
      if (!result?.ok) throw new Error(result?.error || "关注失败");
      invalidate();
      await hydrate({ force: true });
      return result;
    }

    async function markSeen() {
      const result = await apiClient.postJson("/api/entity-watches/seen", {});
      if (!result?.ok) throw new Error(result?.error || "标记已读失败");
      invalidate();
      return hydrate({ force: true });
    }

    return { hydrate, invalidate, markSeen, removeResolvedItem, render, subscribe };
  }

  function filterReviewPayload(payload = {}, resolvedItemKeys = new Set()) {
    const items = (Array.isArray(payload.items) ? payload.items : [])
      .filter((item) => !resolvedItemKeys.has(reviewItemKey(item)));
    const byKind = {};
    const bySeverity = {};
    for (const item of items) {
      byKind[item.kind] = (byKind[item.kind] || 0) + 1;
      bySeverity[item.severity] = (bySeverity[item.severity] || 0) + 1;
    }
    return {
      ...payload,
      items,
      summary: {
        ...(payload.summary || {}),
        total: items.length,
        byKind,
        bySeverity
      }
    };
  }

  function reviewItemKey(item = {}) {
    const kind = String(item.kind || "").trim();
    const refId = String(item.target?.refId || "").trim();
    return kind && refId ? `${kind}:${refId}` : "";
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiReviewInboxController = api;
})(typeof window !== "undefined" ? window : globalThis);
