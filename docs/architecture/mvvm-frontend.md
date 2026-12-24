---
Status: Reference
Updated: 2026-07-19
History: ../archive/mvvm-frontend-original.md
---

# 前端 MVVM 架构

本文定义当前前端必须遵守的 Model、ViewModel、View、Controller 边界。原始迁移计划保存在[归档文档](../archive/mvvm-frontend-original.md)中。

## 分层职责

### Model

- 负责持久化数据访问、API 数据形状规范化和纯领域规则。
- 不读取或修改 DOM。
- 不持有临时页面交互状态。

### ViewModel

- 持有页面状态、路由状态、选择状态、加载状态、Pending 标记和派生展示数据。
- 对外提供明确的状态变更方法。
- 不直接操作 DOM，不发起隐藏的网络请求。

### View

- 负责 HTML 组合、局部渲染、焦点和滚动恢复、事件目标元数据。
- 只读取 ViewModel 提供的数据。
- 用户动作交给 Controller 或 ViewModel，不在模板字符串中实现业务流程。

### Controller

- 负责浏览器与 API 编排、异步流程、事件动作组合，以及 View 和 ViewModel 之间的协调。
- 实际状态变更应尽量委托给 ViewModel。
- 异步响应必须校验当前 route、resource key 或 revision，避免旧响应覆盖新页面。

## 组合边界

- `frontend/app-view-model.js` 是根 ViewModel。
- `frontend/app-runtime-composition.js` 及各 Registry 负责模块装配。
- `frontend/app.js` 只保留兼容入口和组合，不新增派生状态、路由编排、存储逻辑或大段 DOM。
- API 调用集中在 Client、Data Service 或 Controller，不从 View 发起。
- 页面资源状态应使用统一的 loading/ready/empty/error 模型。

## 路由和数据

- 导航意图先更新 route selector，再触发对应页面资源加载。
- 目录摘要、目录分页、搜索结果和详情是独立资源。
- 列表只保留轻量条目；详情按 `entryId` 或 US company id 水合。
- URL 必须可以恢复目录类型、筛选、页码和选中实体。
- 同一资源的重复请求应复用缓存或在 Controller 层合并。

## 渲染规则

- 高频输入不得触发全局重绘。
- 分页、QA、来源和状态更新优先替换局部区域。
- 重区块可以延迟渲染，但必须保留稳定占位和失败重试能力。
- ViewModel 中出现 DOM API，或 View 中出现业务状态机，应在合并前拆回正确层。
- 所有用户可见文本和属性值必须经过统一转义或安全渲染。

## 测试要求

- Model/ViewModel 使用纯单元测试。
- View 使用 jsdom 验证结构、可访问性和空状态。
- Controller 使用注入 mock 验证请求、状态变更和陈旧响应处理。
- 只有真实 DOM、CSS、路由组合才能发现的问题进入 Smoke/E2E。
