# [功能标题]

> **Status:** `draft` | `planning` | `in-progress` | `reviewing` | `completed`
> **Created:** YYYY-MM-DD
> **Updated:** YYYY-MM-DD

---

## 需求分析

<!-- /think 阶段填写。未执行 /think 时由 /plan 简要填写。 -->

### 要做
- ...

### 不做
- ...

### 成功标准
<!-- acceptance-contract:start -->
- [ ] ...
<!-- acceptance-contract:end -->

> `acceptance_protocol=v1` 只定义可绑定协议，本身不选择 Harness。只有用户为当前 Sprint
> 显式选择 Harness Acceptance 并成功 `bind-acceptance` 后，`plan → work` 前才要求此区块
> 与 frozen `AcceptanceContract` 一致，`review → compound` 前才要求读回同一合同的
> authority-owned `passed` Receipt。未绑定时由当前宿主按本计划验收；区块内文案一旦绑定
> 即不可静默改写。

### 风险和假设
- ...

### 新需求 / 外部方案评估（条件性）

<!-- 评估外部方案、引入依赖或做难以回滚的改动时填写；常规开发可省略。
阈值必须在看到结果之前写下；引用的 P/G ID 必须在任务开始前已存在于 PRINCIPLES.md / GOALS.md（如有）。 -->

- 可证伪主张：做 <X> 会让 <指标 / G-ID> 改善 <幅度>，且不破坏 <guardrail>，符合 <P-ID>。
- 最便宜的证伪检查：查资料 → 测现状 → spike → 离线 eval → shadow → 全量构建（选能区分结果的最低一级）。
- 预登记阈值：Adopt 若 ...；Adapt 若 ...；Reject 若 ...
- **Verdict:** adopt | adapt | reject | ask（只选一个；ask 只用于无法测量的人类判断）
- 证据：可复现的命令 / 数据 / 提交；违反原则或目标需修改时提议修订，经用户批准后再改文件。

---

## 技术方案

<!-- /plan 阶段填写 -->

### 方案概述
<!-- 1-2 段描述整体技术方案 -->
<!-- 关键取舍在理由旁按需短注来源：用户明确要求 / 项目约束 / agent 选择。
不把推断、默认或沉默写成用户同意；用户保留且影响结果的未决项在任务拆解前澄清。 -->

### 契约接口（条件性 — 触发条件见下）

> **触发条件**（任一即必填）：
> - 变更 `scripts/lib/hook-registry.js` 等 multi-runtime hook projection 契约
> - 变更 `scripts/agent-orchestrator/schemas/*.json` 等 spec-implementation-review 契约
> - 变更 `scripts/propagate-*.js` 或类似 SoT-projection transform 函数
> - 变更任何 git tracked 派生文件的 transform 规则
>
> 未触发时本段可省略。

| 契约名 | Before | After | 影响副本 / 消费者 |
|--------|--------|-------|------------------|
| (例) hook-registry projection | `{claude: [SessionStart, Stop], codex: [..]}` | `{claude: [SessionStart, UserPromptSubmit, Stop], codex: [..]}` | `install.ps1`, `install.sh`, `build-codex-plugin.js`, `validate-claude-install.js` |

### 任务拆解

> 标记 `[P]` 表示可并行：(a) 不与其他 [P] task 改相同文件 (b) 无未完成依赖 (c) 风险 ≤ L2。
> `/work` 阶段可优先连续处理同一批 [P] task；每个 task 仍单独完成风险评估、测试和勾选。其他 task 顺序处理。
> 真正多进程并发请用 `agent-loop --pipeline`，不要把 `[P]` 升级成轻量 orchestrator。

- [ ] **Task 1 [P]**: [描述] — 文件: `path/a.md` — 风险: L?
- [ ] **Task 2 [P]**: [描述] — 文件: `path/b.md` — 风险: L?
- [ ] **Task 3**: [描述] — 依赖 Task 1+2 — 风险: L?

> 常规实现任务只记录文件、接口/关键值、测试断言与验证命令；跨任务用 `Consumes` / `Produces`
> 引用接口。低风险小任务可省略接口细表，配置/文档任务按其可观察结果描述，不预写完整实现。

### Review Focus（条件性）

<!-- L2+ 或输入/错误边界改动时填写：最多五项需求隐含而原任务测试未覆盖的失败条件，
分配给实际 owning task 并补测试策略；无候选则注明已检查。L0/L1 可省略。
已有 criterion 只引用 ID，不复制 statement 或静默改合同。planned 不是通过证据。 -->

| 输入 / 失败条件 | 已确认范围内的用户预期 | owning task / 测试 | 证据状态 / 残余风险 |
|-----------------|-------------------------|-------------------|---------------------|

### 测试策略
- 单元测试: ...
- 集成测试: ...
- 手动验证: ...

### 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|------|------|------|------|

### 涉及文件
<!-- 列出会新建/修改的文件清单 -->

---

## 实现进度

<!-- /work 阶段更新。每完成一个 Task 勾选上方任务拆解中的 checkbox，并在此追加变更日志。 -->

### 变更日志

| 日期 | Task | 变更说明 |
|------|------|---------|

---

## 审查结果

<!-- /review 阶段填写 -->

### P0 — 必须修复
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|

### P1 — 建议修复
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|

### P2 — 可选优化
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|

### 总评
<!-- 1-2 句总结 -->

### 未判断项（Declined to judge）
<!-- 仅列考虑过但因范围/证据不足未判断的行为；主代理逐项处置，无则写 none。
已确认缺陷仍进 P0/P1/P2；未运行测试在验证限制单独报告。 -->
| 行为 | 未判断理由 | 主代理处置 / 证据需求 |
|------|------------|-----------------------|

### 验证限制
<!-- 未运行的验证、unknown 证据和影响；不以 planned/checkbox 替代实际结果。 -->

---

## 复利记录

<!-- /compound 阶段填写 -->

### 提取的经验
- ...

### 创建/更新的本能
- ...

### 解决方案文档
- ...
