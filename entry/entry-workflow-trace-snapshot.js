function buildTraceDraftSnapshot(entry = {}, type = "", draftData = {}) {
  return {
    id: entry.id || "",
    title: entry.title || "",
    type,
    summary: draftData.summary || "",
    companyIntro: draftData.companyIntro || "",
    companyIntroData: draftData.companyIntroData || {},
    sections: draftData.selectedSections || {}
  };
}

module.exports = {
  buildTraceDraftSnapshot
};
