# Migrations

这个目录放可重复执行的数据修复脚本。迁移脚本必须满足：

- 默认读取当前主状态源；配置了 `DATABASE_URL` 时优先使用 Postgres，否则使用 `data/state.json`。
- 写入前先走 `state-store` 的归一化逻辑，避免各脚本各自维护一套字段规则。
- 支持 `DRY_RUN=1`，只输出影响范围，不写入数据。
- 脚本需要可以重复执行，不依赖一次性本地临时文件。

运行示例：

```bash
npm run migrate:normalize-state
DRY_RUN=1 npm run migrate:normalize-state
```
