---
Status: Reference
Updated: 2026-07-19
---

# CEO 人物入库显示修复计划

## 背景

用 `Analemma / 孙天祥` 走了一次线上真实重入库链路：

- `ingest-materials` 任务完成并自动审批。
- 公司写回原条目 `entry_mqv30wal_2mfye`，没有新建重复公司。
- CEO 人物写回原条目 `person_mqv30wgo_t6q5a`，没有新建重复人物。
- 人物补全队列任务已完成。

但页面上人物详情看起来“没变化”，说明问题不只是是否入库，还包括人物字段同步、详情渲染和数据清洗。

## 已确认问题

1. CEO 长履历没有同步到人物详情
   - 公司条目已有 `sections.CEO` 和 `companyIntroData.basicInfo.CEO`。
   - `person-ceo-ingest-service` 只把“现任公司 CEO”写入人物 `summary/current_role`，没有把公司 CEO 栏里的履历文本写入人物 `companyIntro/sections.人物简介`。

2. 人物行业分类存在脏类目
   - 线上 `孙天祥` 的 `personProfile.industryCategories` 出现 `一级类目`、`二级类目` 这种字段名。
   - 根因是行业文本解析对模型输出的标签不够严格。

3. 重入库结果 `updatedExisting` 标记不准
   - 真实结果写回原公司 `entry_mqv30wal_2mfye`。
   - 但任务结果里 `updatedExisting: false`，容易误导前端和排查。

4. 详情页可能显示旧缓存
   - 目录核心 state 是 compact entry，人物详情需要 hydrate 后才有完整 `personProfile/personFacts/sections`。
   - 已打开过的详情页可能缓存旧 payload，任务完成后不一定主动刷新。

## 开发顺序

1. 修复 CEO 长履历同步
   - 从公司 `sections.CEO`、`companyIntroData.foundingTeam.content`、`sections.创始团队`、`companyIntroData.basicInfo.CEO` 中提取包含姓名的履历文本。
   - 新建人物和更新已有 CEO 人物时，把更完整文本写入 `companyIntro` 和 `sections.人物简介`。

2. 修复行业分类清洗
   - 过滤 `一级类目`、`二级类目`、`所属行业` 等字段标签。
   - 过滤 `未明确领域` 之外的无效拼接。
   - 对既有人物合并分类时做同样清洗。

3. 修复 `updatedExisting`
   - 入库返回结果根据最终 `entryId` 是否为已有条目判断。
   - 自动审批返回中保留 `updatedExisting`，供 job result 和前端使用。

4. 修复详情刷新
   - 对 compact entry 继续强制 hydrate。
   - 若缓存详情旧于当前 entry `updatedAt`，重新请求详情。

5. 验证和上线
   - 增加单元测试覆盖孙天祥长履历、行业清洗、重入库标记。
   - 跑相关测试和全量测试。
   - 提交、推送、部署。
   - 对线上 `person_mqv30wgo_t6q5a` 重新执行一次 CEO 同步，确认页面数据可显示。
