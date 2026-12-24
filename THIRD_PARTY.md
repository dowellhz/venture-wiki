# 第三方软件与资源

[MIT](LICENSE) 适用于项目原创代码。复制或分发第三方组件时，请一并保留相应许可和署名。

| 组件 | 用途 | 随附资料 |
| --- | --- | --- |
| README 界面截图 | 展示早期版本的目录界面 | 截图中的品牌标识归各自权利人所有，仅用于展示界面 |
| LangChain Open Deep Research | 深度研究服务，含项目适配 | [MIT](vendor/open_deep_research/LICENSE) · [依赖锁](vendor/open_deep_research/uv.lock) |
| PptxGenJS | 演示文稿导出，使用本地补丁 | [MIT](vendor/pptxgenjs/LICENSE) · [修改说明](vendor/pptxgenjs/PATCHES.md) |
| Adobe 思源黑体、思源宋体 | 中文排版 | [来源](assets/fonts/README.md) · [黑体 OFL](assets/fonts/LICENSE-SourceHanSans.txt) · [宋体 OFL](assets/fonts/LICENSE-SourceHanSerif.txt) |
| 浏览器端依赖 | 编辑器、Markdown 渲染、关系图与页面包 | [版本、版权与许可原文](vendor/THIRD_PARTY_NOTICES.txt) |

执行 `npm ci` 和 `npm run build:frontend` 可按锁文件重建浏览器端资源和许可清单。清单根据 esbuild 实际打包的输入生成。单独分发浏览器包时请保留清单。其余按需安装的软件包见 [npm 锁文件](package-lock.json) 和相应组件的依赖声明。

通过 `npm run export:public` 导出的源码包保留项目提供的蓝色 W 站点图标。五张演示文稿插图由[绘图脚本](scripts/public-artwork.mjs) 从几何图形生成，按项目 MIT 许可分发。脚本使用开发依赖 `@napi-rs/canvas`，不读取、混入或转授权私有站点的原始插图。外部模型、搜索服务、用户上传材料与采集内容的使用权由各自来源决定。
