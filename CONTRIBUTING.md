# 参与开发

按 [README](README.md) 配置 Node.js、PostgreSQL 和 pgvector。开发时使用独立数据库与虚构样例。只需运行单元测试时，执行 `npm ci` 和 `npm test` 即可。

1. 新逻辑放到对应领域目录，保持依赖可注入，并在 `tests/` 增加回归测试。具体约定见 [AGENTS.md](AGENTS.md)。
2. 前端改动后执行 `npm run build:frontend` 并检查产物和第三方声明。提交前查看暂存区，按 Conventional Commits 编写提交信息。
3. 执行 `npm run check:ci` 和 `npm run check:public`。推送时还会运行 `npm run security:audit`，需要可以访问 npm 审计服务。在变更说明中写清动机、验证范围、兼容性和迁移要求。请勿在公开 issue 中粘贴内部材料、生产日志或访问凭据。

## 从私有开发库准备公开源码

- 逐项暂存经过审核的文件。提交钩子对暂存的 Git 文件进行路径与常见敏感格式检查。命中时仅显示路径和类型。检查范围不含历史、忽略项和未跟踪文件。
- `npm run check:public` 额外检查前端声明，并拒绝已跟踪文件中尚未暂存的修改。检查通过后，`npm run export:public` 使用独立的临时索引，保留通过 SHA-256 校验的 W 站点图标，将五张演示文稿插图替换为程序生成图，再校验导出树并写到新建的 `tmp/public-*/enterprise-wiki.tar.gz`。该命令不联网、不会上传文件。
- 从解压后的目录新建仓库。不要复制工作目录、原始 Git 引用、标签、CI 日志或数据库。首次公开前复查文本中的业务信息、二进制资源来源、第三方说明、域名和作者信息。命中格式检查并不能判定密钥是否有效，历史中可能使用过的凭据需由原服务管理方确认已吊销或轮换。
- 在隔离环境验证依赖安装、迁移、管理员首次初始化与登录。公开仓库只应启用能在隔离环境运行的工作流。真实站点夜测需单独的私有环境与凭据。

参见 [第三方声明](THIRD_PARTY.md) 和 [安全政策](SECURITY.md)。


## 公开版验收

1. 仅将最新一次 `npm run export:public` 生成的压缩包解压到空目录。旧包不会自动更新，请勿直接上传私有库的分支或标签。
2. 核对 [第三方声明](THIRD_PARTY.md)，分别验证 Docker 首次登录、重启和源码安装。公开前由项目所有者确认原创代码的许可和发布权限。
3. 公开仓库启用隔离 CI 和私密漏洞报告后，验证报告入口。生产夜测仅在私有仓库设置 `ENABLE_EXTERNAL_NIGHTLY=true` 后运行，且需要单独配置服务凭据。
4. 在独立的 PostgreSQL 测试库设置 `POSTGRES_MIGRATION_TEST_DATABASE_URL` 和 `POSTGRES_COMMAND_TEST_DATABASE_URL`，两个对应的 `*_REQUIRED` 开关均设为 `1`，执行 `npm run test:postgres:all`。命令示例见 [数据库工作流](.github/workflows/postgres-migrations.yml)。
