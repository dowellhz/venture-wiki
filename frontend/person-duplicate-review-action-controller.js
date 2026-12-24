(function initWikiPersonDuplicateReviewActionController(global) {
  function create(deps = {}) {
    const {
      apiBase = "",
      apiClient = null,
      getReviews = () => [],
      setState = () => {},
      setBackendAvailable = () => {},
      renderBackendStatus = () => {},
      selectExistingOrFirstVisibleItem = () => {},
      render = () => {},
      alertUser = (message) => global.alert?.(message),
      onResolved = () => {}
    } = deps;

    async function approve(reviewId) {
      await resolve(reviewId, {
        route: "/api/person-duplicate-reviews/merge",
        failureMessage: "人物合并失败",
        connectionMessage: "连接后端失败，无法合并人物"
      });
    }

    async function reject(reviewId) {
      await resolve(reviewId, {
        route: "/api/person-duplicate-reviews/keep-separate",
        failureMessage: "审核结果保存失败",
        connectionMessage: "连接后端失败，无法保存审核结果"
      });
    }

    async function resolve(reviewId, options = {}) {
      if (!getReviews().some((item) => item.id === reviewId)) return;
      if (!apiBase || !apiClient) {
        alertUser("人物去重审核需要连接后端。");
        return;
      }
      try {
        const payload = await apiClient.postJson(options.route, { reviewId });
        if (!payload.ok) {
          if (payload.state) setState(payload.state);
          selectExistingOrFirstVisibleItem(reviewId);
          render();
          alertUser(payload.error || options.failureMessage);
          return;
        }
        setState(payload.state);
        setBackendAvailable(true);
        onResolved(reviewId);
        selectExistingOrFirstVisibleItem(reviewId);
        render();
      } catch (error) {
        setBackendAvailable(false);
        renderBackendStatus();
        alertUser(`${options.connectionMessage}：${error.message}`);
      }
    }

    return { approve, reject };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiPersonDuplicateReviewActionController = api;
})(typeof window !== "undefined" ? window : globalThis);
