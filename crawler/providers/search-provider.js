class SearchProvider {
  constructor({ name, label } = {}) {
    if (new.target === SearchProvider) {
      throw new TypeError("SearchProvider is abstract and cannot be instantiated directly");
    }
    this.name = String(name || "").trim();
    this.label = String(label || name || "SearchProvider").trim();
  }

  async search() {
    throw new Error(`${this.label} must implement search(query, context)`);
  }
}

function isSearchProvider(value) {
  return Boolean(value && typeof value.search === "function" && value.name && value.label);
}

module.exports = { SearchProvider, isSearchProvider };
