---
Status: Reference
Decision: Accepted
Updated: 2026-10-05
---

# ADR-006：先建立领域服务边界，再按证据拆网络服务

## 背景

Enterprise Wiki 已包含 HTTP 服务、多个后台 worker、PostgreSQL Store、持久化 Job、checkpoint 和部分 Application Module。现有边界主要由目录、脚本入口和装配习惯形成，部分状态仍有多个写入口，进程内 EventBus 也不能保证跨进程副作用可靠投递。

直接把现有目录改造成微服务会保留共享数据库和交叉写状态，同时增加网络失败、版本兼容和分布式事务成本。仅保持单进程又无法充分隔离搜索、模型生成、雷达和投递等资源及故障特征。

## 决策

采用[全系统领域服务边界与运行单元演进](../ewip/ewip-system-service-boundary-evolution.md)定义的三层边界：

1. 先确定领域服务、状态机、表和业务写权限的唯一 owner；
2. 通过版本化 Command、Query、Event、Artifact Reference 和窄 Port 连接领域；
3. 使用持久化 Job、checkpoint、transactional outbox/inbox 承担跨进程工作；
4. 在同一仓库、同一 release 内拆成六类运行单元；
5. 只有满足稳定契约、独立扩容、权限或发布需求时，才升级为独立 HTTP/RPC 服务。

第一阶段不引入 Kafka、服务网格、多仓库或多数据库。领域模块不得通过拆进程获得其他领域表的写权限。

## 影响

收益：

- 数据和状态归属可以独立验证；
- API、worker、CLI 可以复用同一模块及契约；
- 后续网络拆分不需要重新定义业务边界；
- 失败恢复、重复消息和迟到结果有统一处理位置。

代价：

- 迁移期间需要维护显式 contract 与兼容 adapter；
- 现有聚合 Store 和跨领域状态 patch 必须逐步收口；
- 共库阶段的写权限主要依靠 Repository 边界和架构测试，之后才能进一步使用 PostgreSQL role 强制隔离。

本 ADR 由 Contract Kernel、所有权台账和架构守卫持续执行；如果未来改为全面微服务或继续单进程，必须通过新的 ADR 替代本决策。
