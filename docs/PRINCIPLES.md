---
title: "Tech Persistence 设计原则"
type: principles
status: active
created: "2026-12-30"
updated: "2026-12-30"
tags: [principles, governance, design-authority]
aliases: ["PRINCIPLES", "设计原则", "design principles"]
---

# Tech Persistence 设计原则

> 决策规则，不是价值口号：每条写明「X 与 Y 冲突时选 X，因为 Z」，并给出它会否决的提案。
> **顺序即优先级**：原则互相冲突时取编号靠前者，并在计划中标出冲突。
> ID 永不复用；退役保留标题并标注 `retired`。Agent 只能提议修改，须经用户批准后才能合入。
> 本文件是 41 条 ADR（见 `.{claude,codex,gemini}/rules/architecture.md`）的精简索引，ADR 仍是完整理由的权威来源。

## P1 — 多运行时 parity 优先

**Rule:** 当单一运行时的体验或便利与 Claude Code / Codex / Gemini 三端能力对等冲突时，选择三端都成立的方案。
**Tradeoff:** 单端最优体验 vs 跨运行时一致的记忆与工作流。
**Rejects:** 只写进 `user-level/CLAUDE.md`、Codex/Gemini 读不到的全局方法论规则；只能在 Claude 订阅下运行的核心依赖。
**Source:** [[ADR-011]]、[[ADR-014]]、[[ADR-041]]

## P2 — 可判定的规则下沉为机制，语义判断留给审查

**Rule:** 能被确定性判定的规则（存在性、格式、状态转换）做成工具拒绝；语义一致性交给 `/review`，不做成会误判的 hook。
**Tradeoff:** 文档纪律的低成本 vs 机制强制的可靠性；机制覆盖面 vs 误报。
**Rejects:** 只在文档里写「必须」但没有检查；用正则 pre-commit 硬拦语义层面的 doc↔code 一致性。
**Source:** [[ADR-013]]、[[ADR-013]] §B、[[ADR-017]]

## P3 — 先测量，再强制

**Rule:** 新协议在拥有真实语料的测量证据和 dogfood 边界枚举之前，只能以 warn / shadow 形式上线。
**Tradeoff:** 尽早强制带来的一致性 vs 未经验证的规则造成的误拦与失效。
**Rejects:** 新 checker 首版直接进入 pre-commit block 档；没有 FP 实测就把 shadow 协议升级为 gate。
**Source:** [[ADR-022]]、[[ADR-029]]

## P4 — 复用现有基础设施，再考虑新建

**Rule:** 当新能力可以由现有管道、schema、阶段 skill 承载时，扩展它们而不是新增命令、daemon 或依赖。
**Tradeoff:** 新组件的表达自由 vs 维护面、投影副本和安装复杂度。
**Rejects:** 为一个可由现有 phase 承载的能力新增 slash command；引入 Node 之外的运行时依赖（如 Python 检查器）。
**Source:** [[ADR-011]]（轻量优先）、[[2026-05-29-sprint-goal-mode]]

## P5 — 纯文本知识优先于专有存储

**Rule:** 人类需要阅读与审计的知识以 Markdown / JSONL 落盘并保持 Obsidian 兼容；数据库只承载运行态，不成为知识的唯一来源。
**Tradeoff:** 结构化查询的便利 vs 可读、可迁移、可 diff 的知识资产。
**Rejects:** 只存在于数据库或会话历史中的决策；需要专有工具才能阅读的规则。
**Source:** [[ADR-011]]（Obsidian 兼容）

## P6 — 依据勘察到的证据规划，不凭记忆

**Rule:** 计划与评估的关键假设必须读取真实文件、命令输出或固定版本源码验证；无法验证的标为推断或未知。
**Tradeoff:** 规划速度 vs 计划与代码现实的一致性。
**Rejects:** 凭文件名或历史印象假定落点；把外部方案的格式相似当作运行时兼容。
**Source:** [[ADR-012]]、[[ADR-011]]（identity-question-first）

## P7 — 单一语义 owner，其余只做投影

**Rule:** 每个语义（criterion、规则文本、hook 配置）只有一个权威来源；其他位置由既有生成流程投影，不手工双写。
**Tradeoff:** 就近复制的便利 vs 副本漂移与脑裂。
**Rejects:** 在投影副本上直接修改；为同一成功标准在多个文件维护不同措辞。
**Source:** [[ADR-014]]、`/plan` Design Authority 的 `AC-*` 唯一语义 owner 约定

## P8 — 治理写入与外部副作用必须经过人工门

**Rule:** 学习候选的批准与晋级、共享知识改写、发布与外发，必须有用户的显式授权；`--auto` 不扩大授权。
**Tradeoff:** 自主推进的速度 vs 知识污染与不可逆外部影响。
**Rejects:** `/compound` 自动改写 `REVIEW.md` 或本文件；未经授权的 candidate approve/promote。
**Source:** [[ADR-009]]、[[ADR-029]]、[[ADR-031]]

## Changelog

- 2026-12-30：初稿，从 ADR 体系提炼 P1–P8（来源：[elemental skills 评估](https://x.com/poteto/status/2137630422595231887) 思路落地第 1 步）。状态 `draft`，待用户签署。
- 2026-12-30：用户签署，状态改为 `active`。
