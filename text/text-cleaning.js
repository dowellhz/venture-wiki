(function initTextCleaning(root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  if (root) root.WikiTextCleaning = api;
})(typeof globalThis !== "undefined" ? globalThis : undefined, function createTextCleaning() {
  const tailMarkers = [
    /【纠错】/i,
    /【责任编辑[:：]?/i,
    /\[责任编辑[:：]/i,
    /\[编辑[:：]/i,
    /责任编辑[:：]/i,
    /推荐阅读\s*(?:-->|：|:)?/i,
    /相关阅读/i,
    /相关文章/i,
    /网友评论/i,
    /用户评论/i,
    /评论排行/i,
    /阅读下一篇[:：]/i,
    /上一篇[:：]/i,
    /下一篇[:：]/i,
    /Ta的热门作品/i,
    /查看更多/i,
    /展开更多/i,
    /每周热榜/i,
    /年度热榜/i,
    /评论\s*0\s*文明上网/i,
    /平台声明[:：]?[^。！？!?；;\n]{0,200}?搜狐仅提供信息存储空间服务/i,
    /该文观点仅代表作者本人/i,
    /搜狐号系信息发布平台/i,
    /关于腾讯\s*\|/i,
    /热门应用推荐/i,
    /精选视频/i,
    /热点榜榜单规则/i,
    /作者其他文章/i,
    /About\s+PCGROUP/i,
    /未经授权禁止转载/i,
    /违法和不良信息举报/i,
    /数据来源[:：]\s*天眼查/i,
    /职位\s+经验\s+城市\s+薪资/i,
    /加载更多\s+热门城市/i,
    /热门城市\s+展开/i,
    /相关推荐\s+相关公司/i,
    /热门企业/i
  ];

  function cleanPublicPageText(text) {
    return stripArticleBoilerplate(String(text || "")
      .replace(externalCitationPattern(), " ")
      .replace(/&emsp;|&ensp;|&nbsp;/g, " ")
      .replace(/\[[^\]]{0,80}\]\(\s*javascript:[^)]+\)/gi, " ")
      .replace(/\[[^\]]{0,80}\]\(\s*\)/g, " ")
      .replace(/\]\(\s*javascript:[^)]+\)/gi, " ")
      .replace(/!\s*\[([^\]]{0,80})\]\([^)]+\)/g, " $1 ")
      .replace(/\[\s*([^\]]{0,120})\s*\]\([^)]+\)/g, " $1 ")
      .replace(/\[\s*\]\([^)]+\)/g, " ")
      .replace(/\b(?:url|src|href)=https?%3A%2F%2F\S+/gi, " ")
      .replace(/https?%3A%2F%2F\S+/gi, " ")
      .replace(/(?:%[0-9A-F]{2}){6,}/gi, " ")
      .replace(/(?:\[(?:新浪首页|新闻|体育|财经|娱乐|科技|博客|图片|专栏|更多|汽车|教育|时尚|女性|星座|健康|房产|历史|视频|收藏|育儿|读书|佛学|游戏|旅游|邮箱|导航|移动客户端|新浪微博|新浪新闻|新浪财经)\]\([^)]*\)\s*){3,}/g, " ")
      .replace(/[A-Za-z0-9\u4e00-\u9fa5（）()·_-]{1,60}[:：]\s*(?=资料优先级规则[:：])/g, " ")
      .replace(/资料优先级规则[:：]\s*用户上传文件是主来源[；;]\s*互联网公开资料只用于补充上传材料缺失的信息。\s*若二者存在冲突，优先采用上传文件，并把互联网差异作为待人工核验线索。?/g, " ")
      .replace(/资料优先级规则[:：]\s*当前没有上传文件正文，互联网公开资料是主来源[；;]\s*未抓取到正文的搜索摘要只能作为待人工核验线索。?/g, " ")
      .replace(/资料优先级规则[:：][^。！？!?；;\n]{0,260}[。！？!?；;]?/g, " ")
      .replace(/来源优先级[:：][^。！？!?；;\n]{0,260}[。！？!?；;]?/g, " ")
      .replace(/[A-Za-z0-9\u4e00-\u9fa5（）()·_-]{1,60}[:：]\s*(?=(?:tanpnow|tapnow)\s*会议纪要)/gi, " ")
      .replace(/(?:tanpnow|tapnow)\s*会议纪要\s*/gi, " ")
      .replace(/音频围绕[^。！？!?；;\n]{0,180}?展开讨论[，,]?\s*/g, " ")
      .replace(/涉及产品功能、市场定位、竞争态势、团队组织等多方面内容[，,]?\s*/g, " ")
      .replace(/为公司的未来发展提供了方向和决策依据[，,]?\s*内容如下[:：]?\s*/g, " ")
      .replace(/[\w.+-]+@[\w.-]+\.\w+/gi, " ")
      .replace(/https?:\/\/[^\s，。；、)）]+/gi, " ")
      .replace(/\+?\s*\d[\d\s-]{7,}\d/g, " ")
      .replace(/广东省深圳市南山区西丽街道西丽社区留仙大道7013航天创新大厦31层/g, " ")
      .replace(/Copyright\s*©?\s*\d{4}[\s\S]{0,80}?版权所有/gi, " ")
      .replace(/粤ICP备\d+号?/gi, " ")
      .replace(/系统升级中\s+投资者关系邮箱\s+业务联络邮箱\s+感谢您的理解与支持/g, " ")
      .replace(/隐私政策|法律条款|服务条款|招聘咨询|媒体联系|政府事务|销售咨询|廉洁举报|合规举报|悬浮鼠标|扫码即达我们的社交平台/g, " ")
      .replace(/首页\s+业务\s+智算组网\s+智算调优\s+智算运维\s+关于\s+/g, " ")
      .replace(/首页\s+宏观\s+公司\s+金融\s+证券\s+南财快评\s+湾区\s+智库\s+视频\s+专题\s+财富号\s+南财号\s+数字报\s+爆料通/g, " ")
      .replace(/新浪首页\s+新闻\s+体育\s+财经\s+娱乐\s+科技\s+博客\s+图片\s+专栏\s+更多(?:\s+汽车\s+教育\s+时尚\s+女性\s+星座\s+健康\s+房产\s+历史\s+视频\s+收藏\s+育儿\s+读书\s+佛学\s+游戏\s+旅游\s+邮箱\s+导航\s+移动客户端\s+新浪微博\s+新浪新闻\s+新浪财经)?/g, " ")
      .replace(/(?:\*\s*)?新浪首页\s+(?:\*\s*)?新闻\s+(?:\*\s*)?体育\s+(?:\*\s*)?财经\s+(?:\*\s*)?娱乐\s+(?:\*\s*)?科技/g, " ")
      .replace(/财经\s+焦点\s+股票\s+新股\s+期指\s+港股\s+美股\s+基金\s+债券\s+外汇\s+银行\s+保险\s+信托\s+期货\s+黄金\s+理财/g, " ")
      .replace(/打开微信[，,][^。！？!?；;\n]{0,120}?分享至朋友圈/g, " ")
      .replace(/平台声明[:：]?[^。！？!?；;\n]{0,220}?搜狐仅提供信息存储空间服务/g, " ")
      .replace(/该文观点仅代表作者本人[，,；;、\s]*搜狐号系信息发布平台[，,；;、\s]*搜狐仅提供信息存储空间服务/g, " ")
      .replace(/下载界面APP\s+订阅更多品牌栏目/g, " ")
      .replace(/新华网\s*>\s*>\s*正文/gi, " ")
      .replace(/首页\s+快讯\s+新闻\s+要闻\s+金融\s+评论\s+产经\s+创投[\s\S]{0,500}?正文\s+/g, " ")
      .replace(/来源[:：]\s*[^。！？\n]{0,120}?字号\s+超大\s+大\s+标准\s+小\s+点赞\s+分享/gi, " ")
      .replace(/字号\s+超大\s+大\s+标准\s+小/gi, " ")
      .replace(/您当前的位置[:：]\s*[^。！？\n]{0,120}?正文\s*/g, " ")
      .replace(/网页\s+新闻\s+贴吧\s+知道\s+网盘\s+图片\s+视频\s+地图\s+文库\s+资讯\s+采购\s+百科\s+百度首页\s+登录\s+注册\s+进入词条\s+全站搜索\s+国际版\s+帮助\s+首页\s+秒懂百科\s+特色百科\s+知识专题\s+加入百科\s+百科团队\s+权威合作\s+个人中心\s+订阅\s+\d+\s+有用\+\d+\s+\d+\s+/g, " ")
      .replace(/[\u4e00-\u9fa5A-Za-z0-9（）()·\s-]{1,50}_百度百科/g, " ")
      .replace(/播报\s+讨论\s+上传视频/g, " ")
      .replace(/目录\s+(?:\d+\s+[\u4e00-\u9fa5A-Za-z0-9（）()·▪\s-]{1,40}\s*){3,30}(?=(?:品牌简介|公司简介|主要产品|发展历程|技术与服务|市场成就|典型客户|经营范围)\s*(?:播报\s+编辑)?)/g, " ")
      .replace(/(?:品牌简介|公司简介|主要产品|经营范围|发展历程|品牌文化|技术与服务|对外合作|市场成就|典型客户)\s+播报\s+编辑/g, " ")
      .replace(/\s+播报\s+编辑\s+/g, " ")
      .replace(/目录\s+\d+\s+公司简介\s+\d+\s+发展历程\s+\d+\s+公司治理\s+\d+\s+公司事件/g, " ")
      .replace(/典型客户\s+(?:[▪•·]\s*)?银行\s+(?:[▪•·]\s*)?保险\s+(?:[▪•·]\s*)?证券\s+(?:[▪•·]\s*)?能源\s+(?:[▪•·]\s*)?教育\s+(?:[▪•·]\s*)?医疗\s+(?:[▪•·]\s*)?交通\s+(?:[▪•·]\s*)?广电\s+(?:[▪•·]\s*)?运营商/g, " ")
      .replace(/中文名\s+[^。！？!?；;\n]{0,80}?外文名\s+[^。！？!?；;\n]{0,80}?所属行业\s+[^。！？!?；;\n]{0,80}?创立时间\s+[^。！？!?；;\n]{0,80}?创始人\s+[^。！？!?；;\n]{0,80}?所属公司\s+[^。！？!?；;\n]{0,120}?员工数\s+\d+\s*人/g, " ")
      .replace(/新手上路\s+成长任务\s+编辑入门\s+编辑规则[\s\S]{0,120}?京ICP证\d+号?/g, " ")
      .replace(/字体[:：]\s*小\s*中\s*大\s*分享到[:：]?/g, " ")
      .replace(/人工智能朗读[:：]?\s*分享到[:：]?/g, " ")
      .replace(/Your browser does not support the video tag\.[\s\S]{0,220}?Fullscreen/gi, " ")
      .replace(/Thumbplayer\s+离线日志上报\s+清理日志\s+上报日志/gi, " ")
      .replace(/问AI\s*[·:：]\s*[^。！？!?；;\n]{0,80}/g, " ")
      .replace(/\/enpproperty-->/gi, " ")
      .replace(/自变量机器人官网\s*全球首个世界统一模型WALL-B/gi, "")
      .replace(/首页\s+开源\s+开源\s+具亮计划\s+产品\s+量子1号[\s\S]{0,120}?/g, " ")
      .replace(/首页\s+产品\s+量子1号\s+量子2号\s+五指灵巧手\s+关于我们\s+新闻资讯\s+加入我们\s+社会招聘\s+校园招聘\s+采购咨询\s+EN\s+CN\s*/g, " ")
      .replace(/了解详情|行业新闻|科技动态|联系我们|邮箱[:：]?\s*\S+@\S+/g, " ")
      .replace(/数据来源[:：]\s*天眼查\s*登录查看工商信息\s*登录\/注册/gi, " ")
      .replace(/职位\s+经验\s+城市\s+薪资\s+不限\s+1年以内[\s\S]{0,2600}?(?=(?:加载更多|热门城市|相关推荐|热门企业|\[[SR]\d+\]|$))/g, " ")
      .replace(/加载更多\s+热门城市[\s\S]{0,1800}?(?=(?:相关推荐|热门企业|\[[SR]\d+\]|$))/g, " ")
      .replace(/热门城市\s+展开[\s\S]{0,1800}?(?=(?:相关推荐|热门企业|\[[SR]\d+\]|$))/g, " ")
      .replace(/相关推荐\s+相关公司[\s\S]{0,2600}?(?=(?:热门企业|\[[SR]\d+\]|$))/g, " ")
      .replace(/热门企业[\s\S]{0,2600}?(?=(?:\[[SR]\d+\]|$))/g, " ")
      .split("-->").map((part, index, parts) => {
        if (index === parts.length - 1) return part;
        if (index > 0 && /已登录\s*$/.test(parts[index - 1]) && part.trim() === "未登录") return "";
        if (index + 2 < parts.length && parts[index + 1].trim() === "未登录") return part.replace(/已登录\s*$/, "");
        return part.replace(/公司地址\s*$/, "");
      }).join(" ")
      .replace(/(?:code|token|state|session|auth|access_token|refresh_token)=[A-Za-z0-9._~+/=-]{12,}/gi, " "))
      .split(/\n+/)
      .map((line) => line.trim())
      .filter(Boolean)
      .filter((line) => !isWebsiteBoilerplateLine(line))
      .join("\n")
      .replace(/^(.{8,80})\s+\1(\s|$)/, "$1$2")
      .replace(/^(.{8,80})\s+\1(\s|$)/, "$1$2")
      .split(/\n+/)
      .map(dedupeAdjacentSentences)
      .join("\n")
      .replace(/\s{2,}/g, " ")
      .replace(/\s+([，。；：、！？,.!?;:])/g, "$1")
      .replace(/[ \t]+\n/g, "\n")
      .trim();
  }

  function cleanDisplayText(text) {
    return cleanPublicPageText(stripExternalCitationNumbers(text))
      .replace(/自变量机器人官网\s+全球首个世界统一模型WALL-B\s+/g, "")
      .replace(/自变量机器人官网\s*/g, "")
      .replace(/首页\s+开源\s+开源\s+具亮计划\s+产品\s+量子1号\s+量子2号\s+五指灵巧手\s+关于我们\s+新闻资讯\s+加入我们\s+社会招聘\s+校园招聘\s+采购咨询\s+EN\s+CN\s*/g, "")
      .replace(/首页\s+产品\s+量子1号\s+量子2号\s+五指灵巧手\s+关于我们\s+新闻资讯\s+加入我们\s+社会招聘\s+校园招聘\s+采购咨询\s+EN\s+CN\s*/g, "")
      .replace(/了解详情\s+/g, "")
      .replace(/行业新闻\s+/g, "")
      .replace(/科技动态\s+/g, "")
      .replace(/\s{2,}/g, " ")
      .trim();
  }

  function stripArticleBoilerplate(text) {
    let value = String(text || "");
    for (const marker of tailMarkers) {
      value = removeMarkedBoilerplate(value, marker);
    }
    return value.trim();
  }

  function removeMarkedBoilerplate(text, marker) {
    let value = String(text || "");
    for (;;) {
      const match = value.match(marker);
      if (!match || match.index == null) return value;
      const start = match.index;
      const rest = value.slice(start + match[0].length);
      const nextSource = rest.match(/\[[SR]\d+]/);
      if (nextSource?.index != null) {
        value = `${value.slice(0, start).trim()} ${rest.slice(nextSource.index).trim()}`.trim();
        continue;
      }
      return value.slice(0, start).trim();
    }
  }

  function isWebsiteBoilerplateLine(line) {
    const text = String(line || "").trim();
    return !text ||
      /^(?:首页|开源|产品|新闻|行业新闻|科技动态|了解详情|联系我们|隐私政策|用户协议|ICP备案)(?:$|[\s|｜>/])/i.test(text) ||
      /^(?:Copyright|©)/i.test(text) ||
      /首页\s+快讯\s+新闻\s+要闻\s+金融\s+评论\s+产经\s+创投/.test(text) ||
      /字号\s+超大\s+大\s+标准\s+小\s+点赞\s+分享/.test(text) ||
      /网页\s+新闻\s+贴吧\s+知道\s+网盘\s+图片\s+视频\s+地图\s+文库\s+资讯\s+采购\s+百科\s+百度首页\s+登录\s+注册/.test(text) ||
      /秒懂百科|特色百科|知识专题|加入百科|百科团队|权威合作|个人中心|进入词条|全站搜索|上传视频|播报\s+讨论/.test(text) ||
      /招聘咨询|媒体联系|政府事务|销售咨询|廉洁举报|合规举报|隐私政策|法律条款|服务条款|ICP备|Copyright|版权所有|扫码|社交平台/i.test(text) ||
      /纠错|责任编辑|推荐阅读|相关阅读|相关文章|网友评论|用户评论|评论排行|阅读下一篇|上一篇|下一篇|热门作品|每周热榜|年度热榜/i.test(text) ||
      /平台声明|该文观点仅代表作者本人|搜狐号系信息发布平台|搜狐仅提供信息存储空间服务/i.test(text) ||
      /数据来源[:：]\s*天眼查|登录查看工商信息|登录\/注册/.test(text) ||
      /职位\s+经验\s+城市\s+薪资/.test(text) ||
      /加载更多|热门城市|招聘网|相关推荐|相关公司|热门企业|热门招聘官|更多职位/.test(text) ||
      /\d{1,3}-\d{1,3}k(?:·\d+薪)?\s+[\u4e00-\u9fa5]+-[\u4e00-\u9fa5]+/i.test(text) ||
      /^(不限|1年以内|1-3年|3-5年|5-10年|10年以上|10万以下|10-15万|16-20万|21-30万|31-50万|51-100万|100万以上)$/.test(text) ||
      /[\w.+-]+@[\w.-]+\.\w+/.test(text) ||
      /\+?\s*\d[\d\s-]{7,}\d/.test(text) ||
      /自变量机器人官网\s*全球首个世界统一模型WALL-B/i.test(text) ||
      /^(上一页|下一页|返回|菜单|登录|注册|订阅|分享|扫码|关注公众号)$/.test(text) ||
      /^[-\s|/·]+$/.test(text);
  }

  function stripExternalCitationNumbers(text) {
    return String(text || "")
      .replace(externalCitationPattern(), " ")
      .replace(/\s+([，。；：、！？,.!?;:])/g, "$1")
      .replace(/\s{2,}/g, " ");
  }

  function externalCitationPattern() {
    return /\[(?![SRC]\d+\])\s*\d+(?:\s*[-–—,，]\s*\d+)*\s*\]/g;
  }

  function dedupeAdjacentSentences(line) {
    const parts = String(line || "").match(/[^。！？!?；;]+[。！？!?；;]?/g) || [];
    if (!parts.length) return line;
    const result = [];
    for (const part of parts) {
      const key = part.replace(/\s+/g, "");
      const prevKey = result[result.length - 1]?.replace(/\s+/g, "");
      if (key && key === prevKey) continue;
      result.push(part);
    }
    return result.join(" ").trim();
  }

  return {
    cleanPublicPageText,
    cleanDisplayText,
    stripExternalCitationNumbers,
    stripArticleBoilerplate,
    isWebsiteBoilerplateLine
  };
});
