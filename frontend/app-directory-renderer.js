(function initWikiAppDirectoryRenderer(global) {
  function create(deps = {}) {
    const {
      escapeHtml = (value) => String(value || "")
    } = deps;

    function navIcon(type) {
      const icons = {
        公司: "building",
        行业: "chart",
        速递: "file",
        人物: "user",
        政策法规: "shield",
        内部项目: "building"
      };
      return `<span class="nav-icon">${utilityIcon(icons[type] || "file")}</span>`;
    }

    function categoryIcon(label) {
      const iconMap = {
        "AI与智能化": "sparkles",
        "机器人": "bot",
        "半导体与硬件": "chip",
        "量子科技": "atom",
        "企业服务": "briefcase",
        "先进制造": "factory",
        "新能源与双碳": "leaf",
        "汽车与出行": "car",
        "医疗健康": "medical",
        "消费与零售": "cart",
        "金融科技": "trending",
        "文娱与内容": "play",
        "教育与人才": "graduation",
        "Web3与加密": "bitcoin",
        "农业与食品科技": "wheat",
        "航空航天与低空经济": "plane",
        "房地产与城市科技": "city",
        "物流与供应链": "truck",
        "其他": "grid"
      };
      return utilityIcon(iconMap[label] || "grid");
    }

    function utilityIcon(name) {
      const paths = {
        folder: '<path d="M3 6.5h6l1.7 2H21v9.5a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 8.5h18"/>',
        chart: '<path d="M4 19V5"/><path d="M4 19h16"/><path d="M8 16V9"/><path d="M12 16V6"/><path d="M16 16v-4"/>',
        user: '<path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="8" r="4"/>',
        shield: '<path d="M12 22s8-3.5 8-10V5l-8-3-8 3v7c0 6.5 8 10 8 10Z"/><path d="m9 12 2 2 4-5"/>',
        building: '<path d="M4 21V7l8-4 8 4v14"/><path d="M9 21v-6h6v6"/><path d="M8 9h.01M12 9h.01M16 9h.01M8 13h.01M16 13h.01"/>',
        file: '<path d="M6 2h9l5 5v15H6Z"/><path d="M14 2v6h6"/><path d="M9 13h6M9 17h6"/>',
        inbox: '<path d="M4 4h16v16H4Z"/><path d="M4 13h4l2 3h4l2-3h4"/>',
        review: '<path d="M5 4h14v16H5Z"/><path d="m8 12 2 2 5-5"/><path d="M8 17h8"/>',
        qa: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.8 2.8 0 0 1 5 1.7c0 2-2.5 2.2-2.5 4"/><path d="M12 18h.01"/>',
        source: '<path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1"/>',
        settings: '<path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.8 1.8 0 0 0 .4 2l.1.1-2 3.4-.2-.1a1.8 1.8 0 0 0-2 .4 1.8 1.8 0 0 0-.6 1.2H9a1.8 1.8 0 0 0-.6-1.2 1.8 1.8 0 0 0-2-.4l-.2.1-2-3.4.1-.1a1.8 1.8 0 0 0 .4-2 1.8 1.8 0 0 0-1.4-1.1V10a1.8 1.8 0 0 0 1.4-1.1 1.8 1.8 0 0 0-.4-2l-.1-.1 2-3.4.2.1a1.8 1.8 0 0 0 2-.4A1.8 1.8 0 0 0 9 2h6a1.8 1.8 0 0 0 .6 1.2 1.8 1.8 0 0 0 2 .4l.2-.1 2 3.4-.1.1a1.8 1.8 0 0 0-.4 2 1.8 1.8 0 0 0 1.4 1.1v3.8a1.8 1.8 0 0 0-1.3 1.1Z"/>',
        export: '<path d="M12 3v11"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6h14v-6"/>',
        plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
        list: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="M3 6h.01"/><path d="M3 12h.01"/><path d="M3 18h.01"/>',
        sparkles: '<path d="M12 3 9.5 9.5 3 12l6.5 2.5L12 21l2.5-6.5L21 12l-6.5-2.5Z"/><path d="M5 3v4M3 5h4M19 17v4M17 19h4"/>',
        bot: '<rect x="5" y="8" width="14" height="10" rx="2"/><path d="M12 8V4"/><path d="M8 12h.01M16 12h.01"/><path d="M9 18v3M15 18v3"/>',
        chip: '<rect x="7" y="7" width="10" height="10" rx="1"/><path d="M4 9h3M4 15h3M17 9h3M17 15h3M9 4v3M15 4v3M9 17v3M15 17v3"/>',
        atom: '<circle cx="12" cy="12" r="1.5"/><ellipse cx="12" cy="12" rx="9" ry="3.5"/><ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="3.5" transform="rotate(120 12 12)"/>',
        briefcase: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5h8v2"/><path d="M3 12h18"/>',
        factory: '<path d="M3 21V10l5 3v-3l5 3V7h8v14Z"/><path d="M7 17h.01M11 17h.01M15 17h.01"/>',
        leaf: '<path d="M20 4c-8 0-14 5-14 13 0 2 1 3 3 3 8 0 11-8 11-16Z"/><path d="M6 20c3-5 7-8 12-10"/>',
        car: '<path d="M5 16h14l-1.5-5h-11Z"/><path d="M7 16v2M17 16v2"/><path d="M4 13h16"/><circle cx="7" cy="18" r="1.5"/><circle cx="17" cy="18" r="1.5"/>',
        medical: '<path d="M8 3h8v6h5v8h-5v4H8v-4H3V9h5Z"/>',
        cart: '<path d="M4 5h2l2 10h10l2-7H7"/><circle cx="10" cy="19" r="1"/><circle cx="17" cy="19" r="1"/>',
        trending: '<path d="M3 17h18"/><path d="m5 14 5-5 4 4 5-8"/><path d="M18 5h1v5"/>',
        play: '<circle cx="12" cy="12" r="9"/><path d="m10 8 6 4-6 4Z"/>',
        graduation: '<path d="m3 8 9-5 9 5-9 5Z"/><path d="M7 11v5c3 2 7 2 10 0v-5"/>',
        bitcoin: '<path d="M9 3v18M14 3v18"/><path d="M8 6h5a3 3 0 0 1 0 6H8h6a3 3 0 0 1 0 6H8"/>',
        wheat: '<path d="M12 22V4"/><path d="M12 8c-4 0-6-2-6-5 4 0 6 2 6 5ZM12 14c-4 0-6-2-6-5 4 0 6 2 6 5ZM12 20c-4 0-6-2-6-5 4 0 6 2 6 5ZM12 8c4 0 6-2 6-5-4 0-6 2-6 5ZM12 14c4 0 6-2 6-5-4 0-6 2-6 5Z"/>',
        plane: '<path d="M2 16 22 4l-6 16-5-7Z"/><path d="m11 13-4 7 9-5"/>',
        city: '<path d="M4 21V9h5v12M9 21V5h6v16M15 21V11h5v10"/><path d="M6 12h1M6 15h1M11 8h1M11 12h1M17 14h1M17 17h1"/>',
        truck: '<path d="M3 7h11v10H3Z"/><path d="M14 11h4l3 3v3h-7Z"/><circle cx="7" cy="19" r="2"/><circle cx="17" cy="19" r="2"/>',
        grid: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><rect x="14" y="14" width="6" height="6" rx="1"/>'
      };
      return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[name] || paths.grid}</svg>`;
    }

    function renderBreadcrumb(items) {
      return `
    <nav class="wiki-breadcrumb" aria-label="面包屑">
      ${items.map((item, index) => {
        const isLast = index === items.length - 1;
        if (item.action === "home" && !isLast) {
          return `<button type="button" data-wiki-home>知识目录</button><span>/</span>`;
        }
        if (item.restoreUsRoute && !isLast) {
          return `<button type="button" data-us-breadcrumb>${escapeHtml(item.label)}</button><span>/</span>`;
        }
        if (item.type && !isLast) {
          if (item.restoreCompanyRoute && item.type === "公司") {
            return `<button type="button" data-company-breadcrumb>${escapeHtml(item.label)}</button><span>/</span>`;
          }
          if (item.restorePersonRoute && item.type === "人物") {
            return `<button type="button" data-person-breadcrumb>${escapeHtml(item.label)}</button><span>/</span>`;
          }
          return `<button type="button" data-wiki-type="${escapeHtml(item.type)}">${escapeHtml(item.label)}</button><span>/</span>`;
        }
        if (item.companyLevel1 && !isLast) {
          return `<button type="button" data-company-level1="${escapeHtml(item.companyLevel1)}">${escapeHtml(item.label)}</button><span>/</span>`;
        }
        if (item.personLevel1 && !isLast) {
          return `<button type="button" data-person-level1="${escapeHtml(item.personLevel1)}">${escapeHtml(item.label)}</button><span>/</span>`;
        }
        return `<strong>${escapeHtml(item.label)}</strong>`;
      }).join("")}
    </nav>
  `;
    }

    return { navIcon, categoryIcon, utilityIcon, renderBreadcrumb };
  }

  const api = { create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  global.WikiAppDirectoryRenderer = api;
})(typeof window !== "undefined" ? window : globalThis);
