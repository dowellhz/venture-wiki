# Security policy

Report vulnerabilities privately through the repository's GitHub Security tab when private vulnerability reporting is available. Otherwise contact a maintainer privately. Include the affected version, impact, and reproduction steps. Keep passwords, keys, production data, and actual customer records out of public issues and reports.

Keep deployment credentials in your local environment or CI secret store. Use dedicated credentials and a dedicated database for isolated smoke tests. If a credential appears in Git or a CI log, revoke or rotate it and update its consumers.

## 私下报告安全问题

请登录 GitHub，在本仓库的 **Security → Report a vulnerability** 中提交版本、影响范围和最小复现步骤。若没有该按钮，请通过维护者在 GitHub 个人资料中公开的私密联系方式联系。没有私密渠道时，请先在普通 issue 中仅请求联系方式，不要描述漏洞细节。

请使用虚构数据。不要附上真实用户材料、访问令牌、数据库备份或生产环境配置。发现已泄露的凭据时，请先在相应服务中撤销或轮换，并更新所有使用方。
