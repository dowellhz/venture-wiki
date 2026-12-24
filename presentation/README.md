# Presentation module

`presentation/` 是演示文稿生成的公共边界。业务模块负责准备有证据约束的标准化页面计划和质量策略，公共模块负责 renderer 主备切换、PPTX 基础检查、质量门编排、渲染和一次定点修复。

```js
const {
  createPresentationModule
} = require("../presentation/index.js");

const presentation = createPresentationModule({
  primaryRenderer: optionalRenderer,
  fallbackRenderer: nativeRenderer,
  primaryName: "optional",
  fallbackName: "native",
  qualityGate,
  describeQualityFailure
});

const result = await presentation.generatePresentation({
  requestId: jobId,
  inputRevision,
  designVersion,
  modelRevision,
  promptVersion,
  plan,
  planningMode: "structured-ai",
  repair: async ({ candidate, report, phase }) => repairPlan(candidate, report, phase)
}, {
  reportProgress,
  recordCheckpoint
});
```

调用方不得把数据库读取、Entry 状态变更或领域内容抽取塞进此模块。失败结果会保留当前 `plan`、质量报告和修复记录，便于调用方持久化可见产出并重试。

高成本调用应传入 `requestId`、`inputRevision`、`designVersion`、`modelRevision` 和 `promptVersion`。模块会生成版本化 checkpoint identity；使用持久化 job context 时，兼容 checkpoint 会恢复最新 plan 和已完成的定点修复，不兼容的输入、模型、prompt 或设计版本不会被误用。所有失败都会写入 `failed` checkpoint，并保留失败原因、最佳 plan 和质量报告。调用方显式提供 `checkpointKey` 时，调用方负责把所有需要失效 checkpoint 的版本纳入该 key。

当前真实调用方包括独立 PPT worker 和基线预览服务。API 进程只负责创建、查询和下载任务，不装配模型或 renderer，也不执行冷生成。

`presentation/index.js` 是唯一公共导入入口。`report/pptx/` 中同名基础设施文件仅用于旧调用兼容；新调用方不得依赖这些兼容路径。
