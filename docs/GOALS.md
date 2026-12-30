---
title: "Tech Persistence 项目目标"
type: goals
status: active
created: "2026-12-30"
updated: "2026-12-30"
tags: [goals, metrics, governance]
aliases: ["GOALS", "项目目标", "project goals"]
---

# Tech Persistence 项目目标

> 跨 Sprint 的成功度量。单个 Sprint 的成功标准仍写在计划的 `acceptance-contract` / `AC-*` 中，可用 `serves: G<n>` 指向这里。
> **顺序即优先级**；ID 永不复用。每个目标必须有 Metric / Baseline / Target / Guardrail / Method；Baseline 未实测时写「未测」并给出方法，不填想象值。
> 项目级目标的修改须经用户批准；已达成的目标移入「Met」，保留日期和最终读数。

## Project Goals

### G1 — 跨会话知识被真正用上

**Metric:** 会话中注入知识的被用率，以及模型主动调用 `tp_memory_*` 读取工具的次数（`recall-usage.jsonl` 的 `active_retrieval_count`）。
**Baseline:** 未测（需先在真实项目会话中积累 recall-usage 记录）
**Target:** 实测 baseline 后再设定；在此之前只测量，不强制（[[ADR-022]]）
**Guardrail:** SessionStart 注入体积不因提高被用率而增长（`/review-learnings --recall` 的 cost summary）
**Method:** `/review-learnings --recall`（数据源 `recall-usage.jsonl`，见 [[2026-06-01-mcp-retrieval-measure]]）

### G2 — 三运行时行为一致且可回归

**Metric:** 离线测试套件的失败文件数。
**Baseline:** 1 个失败 / 163 个文件（161 pass、1 skip，2026-12-30）；失败项 `test-agent-orchestrator-self-learning-hook.js` 为既有的事件顺序间歇性失败，干净 HEAD 上同样复现
**Target:** 0 个失败（standard，持续保持）
**Guardrail:** 平台跳过（skipped）的测试数不为了变绿而增加
**Method:** `node scripts/run-tests.js`

### G3 — 入口上下文保持轻量

**Metric:** skill / command 文件中处于 `heavy` 压力档（≥ 11.7 KiB）的数量。
**Baseline:** 15 个 heavy、25 个 warn，共 128 个文件（2026-12-30）
**Target:** heavy 不超过 15（standard：新增能力不得推高 heavy 数）
**Guardrail:** G2 的测试失败数保持为 0；不靠删除必要的安全 / 治理约束来瘦身
**Method:** `node scripts/skill-size-budget.js`

### G4 — 治理写入始终经过人工门

**Metric:** 没有用户授权记录的 candidate approve / promote 次数。
**Baseline:** 未测（需对现有 governance history 做一次审计）
**Target:** 0（standard）
**Guardrail:** 合法候选从 proposed 到人工决策的流转不被阻塞
**Method:** `tp_learning_inspect` 查看 candidate 的 `approval` 与 `governance_history`

## Subsystem Goals

<!-- 子系统目标必须写 Serves: G<n>。实测出 G1 / G4 的 baseline 后再补充。 -->

## Met

<!-- 暂无 -->

## Changelog

- 2026-12-30：初稿 G1–G4。G2 baseline 由 `node scripts/run-tests.js` 实测，G3 baseline 由 `node scripts/skill-size-budget.js` 实测。状态 `draft`，待用户签署。
- 2026-12-30：用户签署，状态改为 `active`。
