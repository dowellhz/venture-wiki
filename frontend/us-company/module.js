(function initWikiUsCompanyModule(global) {
  function create(deps = {}) {
    const {
      getState = () => ({}),
      renderUsCompanyDirectory = () => {},
      renderUsCompanyRadar = () => {}
    } = deps;
    const viewModel = global.WikiUsCompanyRadarViewModel.create({ getState });
    const actionController = global.WikiUsCompanyRadarActionController.create({
      ...deps,
      usCompanyRadarViewModel: viewModel,
      renderUsCompanyDirectory,
      renderUsCompanyRadar
    });

    return {
      renderDirectoryView: actionController.renderUsCompanyDirectoryView,
      renderRadarView: actionController.renderUsCompanyRadarView,
      hydrateRadarStatus: actionController.hydrateUsCompanyRadarStatus,
      readRadarConfigForm: actionController.readUsCompanyRadarConfigForm,
      saveRadarConfig: actionController.saveUsCompanyRadarConfig,
      addManualCompany: actionController.addManualUsCompany,
      runRadarAction: actionController.runUsCompanyRadarAction,
      setDirectoryFilter: actionController.setUsCompanyDirectoryFilter,
      setDirectoryLayout: actionController.setUsCompanyDirectoryLayout,
      setDirectoryCategory: actionController.setUsCompanyDirectoryCategory,
      setDirectoryPage: actionController.setUsCompanyDirectoryPage,
      setDirectorySearch: actionController.setUsCompanyDirectorySearch,
      applyDirectoryRoute: actionController.applyUsCompanyDirectoryRoute,
      openCompanyDetail: actionController.openUsCompanyDetail,
      closeCompanyDetail: actionController.closeUsCompanyDetail,
      deleteCompanyDetail: actionController.deleteUsCompanyDetail,
      downloadCompanyPdf: actionController.downloadUsCompanyPdf,
      supplementCompanySources: actionController.supplementUsCompanySources,
      setRadarFilter: actionController.setUsCompanyRadarFilter,
      setRadarSearch: actionController.setUsCompanyRadarSearch,
      viewModel,
      actionController
    };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiUsCompanyModule = api;
  global.WikiFeatureRegistry?.register?.({
    id: "us-company",
    version: "1",
    routes: [
      { path: "/us-company", view: "us-company-directory" },
      { path: "/us-company/*", view: "us-company-detail" },
      { path: "/us-radar", view: "us-company-radar" }
    ],
    navigation: [{ label: "海外企业", href: "/us-company", order: 30 }],
    create
  });
})(typeof window !== "undefined" ? window : globalThis);
