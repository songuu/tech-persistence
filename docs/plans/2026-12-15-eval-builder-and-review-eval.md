---
title: "Claude /eval-builder 兼容与三运行时 Review Eval 演进方案（L1 + L2）"
type: sprint
status: in-progress
created: "2026-12-15"
updated: "2026-12-15"
tags: [plan, draft, review, eval-builder, review-md, multi-runtime, self-learning]
---

# Claude /eval-builder 兼容与三运行时 Review Eval 演进方案（L1 + L2）

> **Status:** `in-progress`（Phase 1 L1 已完成；Phase 2 L2 待 Gate 0 Spike）
> **Created:** 2026-12-15
> **Updated:** 2026-12-15

---

## 项目身份界定（ADR-011）

- **项目身份**：`tech-persistence` 是 **三运行时（Claude Code / Codex / Gemini & Antigravity）parity、纯文件/Obsidian 兼容、确定性治理优先、轻量零外部锁死** 的自进化工程工具链，而不是 Claude 订阅专属服务或 GitHub 托管审查平台的外壳。
- **四项不可妥协原则与本方案对齐**：
  1. **多运行时 Parity**：不把 Claude 订阅 + 开启 Telemetry 才能运行的 `/eval-builder` 或 GitHub Enterprise/Team 专属的 Claude Approvals 变成核心依赖；Phase 1 让三端共享纯 Markdown `REVIEW.md` 审查口径，Phase 2 用既有 `runtime-adapters`（`claude-print` / `codex-exec` / `gemini-print`）实现三端通用评测。
  2. **确定性优先**：Phase 1 先下沉 `REVIEW.md` 格式/平台硬限制的纯函数静态校验；Phase 2 沿用 strict JSON schema、只读 git worktree 隔离、append-only JSONL 落盘与双层脱敏，且保持 `measure-before-enforce`（ADR-022），不自动修改或晋级规则。
  3. **轻量优先**：零常驻 daemon、零新增第三方 npm 依赖；Phase 1 仅改精简协议文档 + 可选纯函数校验器；Phase 2 在通过真实仓库 Spike 前不接入 `self-learning` 权威写链。
  4. **Obsidian 兼容**：`REVIEW.md`、`docs/plans/` 与 Phase 2 评测摘要全部为可读纯文本/Markdown/JSONL。
- **决策分层**：
  - **L1（Phase 1，近期落地）**：零侵入共存 + 三端只读消费 `REVIEW.md` + 可选模板与硬限制校验器（`agent 选择（待用户确认）`）。
  - **L2（Phase 2，Spike 先行）**：抽取 `/eval-builder` 核心方法论（历史 bug commit 回归集、Recall + Noise 双指标、N=3 多数票、1/3 Holdout、改前基线方差校准），建设三运行时无关的 `review-eval` 引擎（`agent 选择（待用户确认）`）。
  - **L3（明确拒绝）**：不封装交互式 `/eval-builder` CLI、不把 Claude Approvals 分类器接入 `completion-gate` / `acceptance-evaluator`、不允许 `/compound` 自动改写 `REVIEW.md`（`项目约束`：ADR-029/031/041）。
  - **L4（独立分流，不混入本计划）**：评测 `plugins/tech-persistence` 自身 skills/hooks 行为对应的是 `claude plugin eval`（非 `/eval-builder`），如后续需要，另立独立计划评估。

---

## 需求分析

### 要做

- **Phase 1（L1：`REVIEW.md` 三运行时兼容与确定性静态校验）**
  1. **确立规则单源分工**：明确 `CLAUDE.md` / `AGENTS.md` / `GEMINI.md` + `.{claude,codex,gemini}/rules/` 承载开发上下文与架构规范，根目录 `REVIEW.md`（及受支持子目录 `REVIEW.md`）**仅承载审查口径**（严重度校准、忽略路径、必查清单），避免双份复制与脑裂。
  2. **三运行时 `/review` 只读消费 `REVIEW.md`**：
     - 在 `codex-native/skills/review/SKILL.md` 增加精简指令（2–3 行，守住 4096-byte 预算）：若仓库根或变更目录存在 `REVIEW.md`，审查时只读参考其严重度与必查/忽略口径（经 `scripts/gemini-plugin-projection.js` 自动覆盖 Codex + Antigravity + Gemini CLI）。
     - 在 `user-level/commands/review.md` 增加对等说明，并明确 `/tech-persistence:review` 与 Claude Code 内置 `/code-review`（别名 `/review`）的职责边界，随后执行 `propagate-command-changes.js review`、重建插件投影并刷新 `scripts/fixtures/claude-surface-baseline.json`。
  3. **提供可选模板与纯函数校验器**：
     - 新增 `project-level/REVIEW.md.template`（精简审查口径样板，不自动覆盖用户仓库）。
     - 新增纯函数库 `scripts/lib/review-md-lint.js` 与按需 CLI `scripts/review-md-check.js`，确定性校验 Anthropic `code-review-customize` 硬限制（总字节 ≤ 150,000、`@include` ≤ 8 个、skill include ≤ 30,000 bytes、非外链 Markdown 链接 ≤ 64 个、`@` 路径合法性、禁用 `@.claude/rules/` 误用提示、防 symlink/路径逃逸、提醒避免 `:NN` 易漂移行号）。
- **Phase 2（L2：三运行时无关 `review-eval` 引擎 — Gate 0 Spike 后启动）**
  1. **Gate 0（必过 Spike）**：在一个拥有 **≥ 20 个历史 bug-fix/revert commit（或 PR）** 的真实业务仓库中，手工或最小原型跑通「改前双跑基线 → 调优 `REVIEW.md` → 重跑对比 Recall / Healthy-Diff Noise」，验证信噪比收益后再展开完整实现（ADR-022 / ADR-025）。
  2. **构建 git-commit 溯源数据集格式**：在 `{baseDir}/review-evals/<project-slug>/cases.jsonl` 存储真实历史 `bug` 与 `healthy` 变更（支持直接 commit range 与 PR merge commit，不依赖 GitHub API），支持固定 `dev` / `holdout`（≥20 bug case 自动锁定 1/3 holdout）划分，落盘前统一过 `scripts/lib/redaction.js` 脱敏。
  3. **多运行时只读评测执行器**：新建 `scripts/lib/review-eval.js` + `scripts/review-eval.js` + `schemas/review-eval/`，复用 `scripts/agent-orchestrator/runtime-adapters.js` 的 `claude-print` / `codex-exec` / `gemini-print` 在临时只读 `git worktree` / diff 上下文下执行审查，默认 `N = 3` 次采样多数票（`> N/2`）计算 **Recall** 与 **Noise**（总评论数 + 重要误报数），并记录两次同配置基线跑分方差。
  4. **受治理自学习桥接（只读证据面）**：导出标准化评测报告摘要与 `EvidenceRef`，供用户或 `/compound` 在提议 `REVIEW.md` / 审查规则改动时引用；不改变 `skill-eval-cases.js`（`behavior_event` 约束）与 `skill-eval-results.js`（`skill:`/`command:` 白名单）现有权威边界。

### 不做

- 不封装、不自动触发、也不在 `preflight.js` / `agent-orchestrator.js` 中硬依赖 Claude Code 交互式 `/eval-builder` 命令。
- 不接入 Claude Approvals（`.claude/approvals.yml` / `.claude/classifiers/`）到 `completion-gate` 或 `acceptance-evaluator`。
- 不在默认 `node scripts/project-standards.js` 执行中自动生成或修改仓库根目录 `REVIEW.md`，避免污染未使用该约定的仓库（ADR-013 §B）。
- 不将 `review-md-check.js` 默认挂入 `scripts/pre-commit-check.js` 强阻断门（先 on-demand dogfood，遵循 ADR-022 / ADR-027）。
- 不在本计划内实施 `claude plugin eval` 插件测试套件（L4 独立评估）。

### 成功标准

<!-- acceptance-contract:start -->
- [x] **L1-1 三端只读兼容**：`codex-native/skills/review/SKILL.md`（≤ 4096 bytes）、`user-level/commands/review.md`、`plugins/tech-persistence/skills/review/SKILL.md`、`plugins/tech-persistence/codex-skills/review/SKILL.md` 与 Gemini/Antigravity 投影包均包含一致的 `REVIEW.md` 只读参考口径及 `/code-review` 边界说明；`claude-surface-baseline.json` 与全套校验脚本（`validate-codex-plugin.js`、`validate-gemini-install.js`、`test-model-canary.js`）通过。
- [x] **L1-2 确定性校验器闭环**：`scripts/lib/review-md-lint.js` 与 `scripts/review-md-check.js` 离线单测覆盖全部硬限制（150KB 总量、8 个 `@include`、30KB skill 上限、64 链接上限、非法 `@.claude/rules/...` 误用、symlink/路径逃逸、缺失 `REVIEW.md` 友好退出），且本仓与无 `REVIEW.md` 仓库零误报。
- [x] **L1-3 既有防线零退化**：`node scripts/project-standards.js --check --runtime all`、`npm test`（`node scripts/run-tests.js`，`162 pass / 0 fail / 1 skip / 163 total`，skip 为默认跳过的 live broker 测试）与 `npm run site:test`（17/17 pass）全部通过。
- [ ] **L2-0 Spike 门槛达成（Phase 2 准入条件）**：在含 ≥ 20 个历史 bug-fix commit/PR 的目标业务仓产出基线方差、Recall 与 Healthy-Diff Noise 实测报告；若未达到正收益阈值，Phase 2 冻结并记录 ADR（参照 ADR-025）。
- [ ] **L2-1 三运行时 `review-eval` 离线与契约闭环（Gate 0 通过后）**：`scripts/review-eval.js` 支持 `init-cases` / `validate-cases` / `run` / `compare` 子命令，基于 stub provider 完整验证 `claude-print` / `codex-exec` / `gemini-print` 只读 diff 评测、N=3 多数票 Recall/Noise 计算、1/3 holdout 切分、基线方差比较、双层脱敏与 fail-closed 错误处理。
<!-- acceptance-contract:end -->

> `acceptance_protocol=v1` 只定义可绑定协议，本身不选择 Harness。只有用户为当前 Sprint
> 显式选择 Harness Acceptance 并成功 `bind-acceptance` 后，`plan → work` 前才要求此区块
> 与 frozen `AcceptanceContract` 一致，`review → compound` 前才要求读回同一合同的
> authority-owned `passed` Receipt。未绑定时由当前宿主按本计划验收；区块内文案一旦绑定
> 即不可静默改写。

### 风险和假设

#### 关键假设验证（ADR-012）

| 假设 | 验证方式 | 实际结果 | 可信度 |
|------|---------|---------|--------|
| 本仓当前不存在 `REVIEW.md`、`.claude/code-review/`、`.claude/approvals.yml` 或相关引用 | `git grep -F` 扫全仓 + `Test-Path` 检查根及 `.claude/` | 实测 `REVIEW.md` / `eval-builder` / `approvals.yml` / `plugin eval` 均为 **0 命中**，对应目录/文件均不存在 | 高（已实证） |
| 修改 `codex-native/skills/review/SKILL.md` 可同时覆盖 Codex 与 Gemini/Antigravity | Read `scripts/gemini-plugin-projection.js` L203-222 | 已验证：`buildGeminiSkillTree()` 优先查 `gemini-native/skills/<name>`（`review` 不存在），其次直接从 `codex-native/skills/review/SKILL.md` 经 `adaptCodexOverlayToGemini()` 投影并补全 frontmatter | 高（已实证） |
| 修改 `user-level/commands/review.md` 会影响 Claude 冻结面基线校验 | Read `scripts/fixtures/claude-surface-baseline.json` L1-17 + grep `claude-surface-baseline` | 已验证：`user-level/commands/**` 与 `plugins/tech-persistence/skills/**` 在冻结面模式清单内，由 `scripts/model-canary.js` 与 `scripts/test-model-canary.js`（L1045/L1070）校验；改动后必须显式传播、重建并更新基线 | 高（已实证） |
| `codex-native/skills/review/SKILL.md` 留有足够字节余量容纳 `REVIEW.md` 规则 | Read `codex-native/skills/review/SKILL.md` L1-36（共 36 行） | 当前体量紧凑，新增 2–3 行只读规则不会突破 4096-byte 预算（实施时需跑 `test-codex-native-skill-projection.js` 与 `skill-size-budget.js` 实测确认） | 高（已实证） |
| `project-standards.js --check --runtime all` 对三端 manifest 做严格 parity 校验 | Read `scripts/project-standards.js` L1650-1684 | 已验证：校验三端 `schemaVersion/owner/mode/profiles/scopes/evidence/attributes/assets` 一致；因此 `REVIEW.md` 保持 opt-in 模板与独立按需校验，不改写默认 manifest，零破坏现有仓库 | 高（已实证） |
| `knowledge-drift.js` 不会误拦根目录 `REVIEW.md` 或 `.claude/code-review/eval/` | Read `scripts/lib/knowledge-drift.js` L22-59 + `scripts/pre-commit-check.js` L708-729 | 已验证：`checkKnowledgeDrift` 仅扫描 `.claude/rules/*.md` 与 `docs/solutions/*.md`，不会误拦根 `REVIEW.md`；但建议在 `review-md-lint` 中单独给 `:NN` 易漂移行号出 warn | 高（已实证） |
| 本仓自身不具备 `/eval-builder` 所需的 ≥20 个历史 PR 样本 | `git log --merges` + `git log --grep='#[0-9]'` | 实测仅 7 个 merge commit、5 条含 `#<num>` 提交；Phase 2 Spike 必须选含 ≥20 历史 bug-fix 的目标业务仓，而非本仓 | 高（已实证） |
| 现有 `skill-eval-cases.js` / `skill-eval-results.js` 权威链不可直接混入 `REVIEW.md` 评测 | Read `scripts/lib/skill-eval-cases.js` L31-42 + `scripts/lib/skill-eval-results.js` L178-186 | 已验证：`skill-eval-cases` 硬限 `provenance=behavior_event`（journal 原生 `user.prompt`）；`skill-eval-results` 白名单仅允许 `skill:<name>` 与 `command:<name>`。Phase 2 必须使用独立 `review-evals/` 数据三角，避免污染既有权威链 | 高（已实证） |
| 新机制会拒绝哪些现有产物？（ADR-013 §B 强制枚举） | 检查本仓及常规项目目录 | **0 个现有产物会被拒绝**：无 `REVIEW.md` 的项目 `review-md-check.js` 默认返回 `status=absent`（exit 0，仅在 `--require` 时非零）；未修改任何默认 pre-commit 或 `project-standards` 门禁 | 高（已实证） |

#### 待用户确认的未决决策（进入 `/work` 前收口）

1. **执行范围**：是先只执行 **Phase 1（L1）**，还是 Phase 1 完成后紧接着指定一个业务仓库执行 **Phase 2 Gate 0 Spike**？
2. **Claude 冻结面改动授权（ADR-028）**：L1 若要让 Claude 侧 `/review` 同步显式声明读取 `REVIEW.md` 与区分 `/code-review`，需要更新 `user-level/commands/review.md` 并刷新 `scripts/fixtures/claude-surface-baseline.json`；是否同意此次对 Claude 冻结面做有界更新，还是暂时只改 Codex/Gemini 侧 `codex-native/skills/review/SKILL.md`？
3. **L4（`claude plugin eval`）定位**：是否需要另起一份独立评估，研究用 `claude plugin eval` 给 `plugins/tech-persistence` 补一层 Claude 侧行为回归测试？

---

## 技术方案

### 方案概述

采用 **「两阶段解耦、先共享口径后建评测、Spike 先行」** 策略：

- **Phase 1（L1 — 立即可落地）**：把 Anthropic 生态的 `REVIEW.md` 视为开放的纯文本审查口径约定（而非 Claude 私有协议）。在不引入 `/eval-builder` 运行时依赖的前提下，让三端 `/review`（Claude / Codex / Gemini）统一只读消费根目录 `REVIEW.md`，同时提供 `project-level/REVIEW.md.template` 与零依赖纯函数校验器 `scripts/lib/review-md-lint.js` + `scripts/review-md-check.js`，在本地提前捕获 `REVIEW.md` 触发 Claude Code Review 静默跳过的硬限制错误（超字节、超 include 数、超 64 链接、非法 `@` 路径、symlink 逃逸）。
- **Phase 2（L2 — Gate 0 实测通过后启动）**：在独立目录 `{baseDir}/review-evals/<project-slug>/` 与 `schemas/review-eval/` 下建立与 `skill-evals/` 同构的数据三角（`cases.jsonl` / `runs/<run-id>/results.jsonl` / `summary.json`），复用 `scripts/agent-orchestrator/runtime-adapters.js` 的 `claude-print` / `codex-exec` / `gemini-print` 对历史 `bug` + `healthy` commit diff 做隔离只读评估，落地 **Recall + Healthy-Diff Noise 双指标、N=3 多数票、1/3 Holdout 与改前基线方差校准**。评测结果保持 `measure-before-enforce`，仅产出可审计证据，不自动修改规则或绕过 `self-learning` 人工批准门禁。

### 契约接口

| 契约名 | Before | After | 影响副本 / 消费者 |
|--------|--------|-------|------------------|
| `review` 协议的 `REVIEW.md` 读取约定 | 三端 `/review` 仅读 `CLAUDE.md`/`AGENTS.md`/`GEMINI.md`、`.{runtime}/rules/` 与 plan Review Focus，不提 `REVIEW.md` | 仓库根（及变更子目录）存在 `REVIEW.md` 时只读合并其严重度校准、跳过路径与必查规则；Claude 端同时明示 `/tech-persistence:review` 与内置 `/code-review`（别名 `/review`）分工 | `user-level/commands/review.md`, `plugins/tech-persistence/skills/review/SKILL.md`, `codex-native/skills/review/SKILL.md`, `plugins/tech-persistence/codex-skills/review/SKILL.md`, `scripts/gemini-plugin-projection.js`（动态构建）, `scripts/fixtures/claude-surface-baseline.json` |
| `review-md-lint` 纯函数返回契约（L1 新增） | 无 | `{ status: 'ok'\|'warn'\|'fail'\|'absent', file, totalBytes, includeCount, linkCount, includes: [...], errors: [{code, path, message}], warnings: [{code, path, message}] }` | `scripts/lib/review-md-lint.js`, `scripts/review-md-check.js`, `scripts/test-review-md-lint.js`（以及后续若纳入 plugin utility 时的 `build-codex-plugin.js` / `gemini-plugin-projection.js`） |
| `review-eval` 数据与输出 Schema（L2 新增，Gate 0 后） | 无 | 新增 `schemas/review-eval/{case,finding-output,run-summary}.schema.json`；`cases.jsonl` 绑定 `repo_origin_hash`、`commit_sha`/`base_sha`、`kind(bug\|healthy)`、`split(dev\|holdout)`、`expected_findings[]` | `scripts/lib/review-eval.js`, `scripts/review-eval.js`, `scripts/test-review-eval.js` |

### 详细设计要点

#### 1. Phase 1：`REVIEW.md` 校验规则矩阵（`scripts/lib/review-md-lint.js`）

纯函数层与文件采集层分离（沿用 `scripts/lib/knowledge-drift.js` 模式），规则直接映射官方文档硬约束与本仓安全约束：

| 检查项 | 级别 | 判定条件 | 依据 |
|--------|------|----------|------|
| 路径安全 / 非链接 | `error` | 根 `REVIEW.md` 或 `@include` 目标为 symlink/junction、逃逸 repoRoot、或包含 NUL/非法 UTF-8 | 本仓 `self-learning-evaluation-artifacts.js` 路径防逃逸惯例 |
| `@include` 语法位置 | `error` | 根 `REVIEW.md` 中独占一行的 `@<target>` 既非根同级文件名，也非 `.claude/skills/<folder>/SKILL.md`（例如误写 `@.claude/rules/architecture.md` 或含空格路径） | `code-review-customize`：除 skill 外不解析子目录 `@` 路径 |
| `@include` 目标存在性 | `error` | 合法 `@` 引用指向的文件不存在 | 避免审查期静默失效 |
| `@include` 数量上限 | `error` | 去重后不同 `@` 文件数 `> 8` | `code-review-customize` 硬限（超限整文件跳过） |
| 单 skill 文件体积 | `error` | 单个 `.claude/skills/<folder>/SKILL.md` `> 30,000 bytes` | `code-review-customize` 硬限 |
| 根文件 + includes 总体积 | `error` | 合并 UTF-8 字节数 `> 150,000 bytes` | `code-review-customize` 硬限 |
| 非外链 Markdown 链接数 | `error` | 根 `REVIEW.md` 与非 skill include 中非 `http/https/mailto/#` 的 Markdown 链接总数 `> 64` | `code-review-customize`：超 64 会跳过整份根 `REVIEW.md` |
| 子目录 `REVIEW.md` 忽略路径 | `warn` | `REVIEW.md` 位于 `test/tests/__tests__/fixtures/examples/generated/vendor/node_modules` 等被 Claude Code Review 忽略的目录名之下 | `code-review-customize` 忽略目录表 |
| 二级嵌套 `@include` | `warn` | 在被 include 的非 skill 文件或子目录 `REVIEW.md` 内再写 `@...` | `code-review-customize` 仅支持根文件一级 include |
| 易漂移行号引用 | `warn` | 含 `path/file.ext:123` 行号引用 | ADR-023（行号随编辑必漂移） |

#### 2. Phase 2：`review-eval` 核心架构蓝图（Gate 0 通过后实施）

```text
{baseDir}/review-evals/<project-slug>/
├── cases.jsonl                  # append-only，真实 git commit 溯源（bug + healthy）
└── runs/
    └── <run-id>/
        ├── manifest.json        # runtime, model, effort, review_md_hash, cases_hash, trials=3
        ├── results.jsonl        # 逐 case × trial 脱敏结构化 finding 与 judge 判定
        └── summary.json         # dev/holdout Recall, Healthy Noise, baseline delta
```

- **构造真实测试集（摆脱 PR-only 限制）**：
  - `init-cases` 通过 `git log` 搜索 `fix:` / `revert` commit 及其父/引入 commit（支持人工确认后写入 `cases.jsonl`），并按变更文件规模配对相似的 `healthy` commit；
  - 当 `bug` case 数达到 `>= 20` 时，按确定性哈希 `sha256(project_slug + case_id) % 3 === 0` 锁定约 1/3 为 `holdout`，避免人工挑选泄漏测试集。
- **隔离执行与多运行时路由**：
  - 每个 case 通过 `git diff <base_sha>..<target_sha>`（或只读临时 worktree，绝不污染当前工作树）提取有界 diff + 待测 `REVIEW.md`；
  - 通过 `runtime-adapters.js` 调用选定的 `claude-print` / `codex-exec` / `gemini-print`，传入 `schemas/review-eval/finding-output.schema.json` 要求返回 `{ findings: [{ file, line, severity: "important"|"pre_existing"|"nit", category, summary, evidence }] }`；
  - 对每个 case 默认跑 `N = 3` 次（支持 `--trials 1|3|5`）并记录完整 token/时延成本预算上限（`--max-runs` 硬限，防止失控消耗）。
- **评分与统计对比**：
  - **Bug Recall**：对每条已知 `expected_finding`，若 `> N/2` 次 trial 给出 `severity === "important"` 且命中同一文件/根因（先用文件+符号确定性粗筛，再用独立 judge 语义核对并落盘理由，遵循 ADR-017），计为 `caught`；
  - **Healthy Noise**：统计 healthy case 的平均总评论数与平均 `important` 误报数；支持人工标注「健康样本里发现的真实隐藏 bug（`real_bug`）」以剔除误计；
  - **基线方差校准**：`compare --baseline-a <run1> --baseline-b <run2> --candidate <run3>` 计算基线抖动区间 `|metric(run1) - metric(run2)|`，仅当候选提升严格大于基线抖动且 `holdout` 无退化、Noise 无恶化时输出 `RECOMMEND_KEEP`，否则输出 `INCONCLUSIVE` 或 `REJECT`。

### 任务拆解

#### Phase 1（L1 — `REVIEW.md` 三端只读兼容与确定性校验）

- [x] **Task 1 [P]**：新增 `project-level/REVIEW.md.template`（含严重度校准、Nit 上限、忽略路径、必查清单，并内嵌字节/链接/include 约束注释）— 文件: `project-level/REVIEW.md.template` — 风险: L1
- [x] **Task 2 [P]**：实现纯函数校验库 `scripts/lib/review-md-lint.js` 与按需 CLI `scripts/review-md-check.js`，并编写覆盖全部硬限制与安全负样本的单测 `scripts/test-review-md-lint.js` — 文件: `scripts/lib/review-md-lint.js`, `scripts/review-md-check.js`, `scripts/test-review-md-lint.js` — 风险: L2
- [x] **Task 3**：更新三端审查协议并同步投影与基线：
  - 更新 `codex-native/skills/review/SKILL.md`（只读消费根/子目录 `REVIEW.md`，严控 ≤ 4096 bytes，实测 3551 bytes）；
  - 更新 `user-level/commands/review.md`（只读消费 `REVIEW.md` + 明确 `/tech-persistence:review` 与 Claude Code 内置 `/code-review` / `/eval-builder` 的边界）；
  - 运行 `node scripts/propagate-command-changes.js review`、`node plugins/tech-persistence/scripts/build-codex-plugin.js`、刷新 `scripts/fixtures/claude-surface-baseline.json`（及 `scripts/test-model-canary.js` 基线断言），并在 `README.md` 补充 `REVIEW.md` 与 `/eval-builder` 协作说明 — 依赖 Task 1+2 — 文件: `codex-native/skills/review/SKILL.md`, `user-level/commands/review.md`, `plugins/tech-persistence/skills/review/SKILL.md`, `plugins/tech-persistence/codex-skills/review/SKILL.md`, `scripts/fixtures/claude-surface-baseline.json`, `scripts/test-model-canary.js`, `README.md` — 风险: L2
- [x] **Task 4**：执行 L1 定向与核心全链路回归验证（`test-review-md-lint.js`、`review-md-check.js`、`validate-codex-plugin.js`、`validate-claude-install.js --project`、`validate-gemini-install.js --project`、`project-standards.js --check --runtime all`、`test-claude-surface-eol.js`、`test-codex-native-skill-projection.js`、`test-gemini-parity.js`、`test-validate-codex-install.js`、`test-model-canary.js`、`test-project-standards.js`、`test-knowledge-drift.js`、`test-plugin-manifest-checks.js`、`test-skill-size-budget.js`、`test-skill-eval-{cases,results}.js`、`smoke-{pre-commit,cross-platform,memory-parity,relevance}.js`、`agent-orchestrator.js self-test`、`npm run site:test`）— 依赖 Task 3 — 风险: L1

#### Phase 2（L2 — 三运行时 `review-eval` 引擎，需 Gate 0 通过后解锁）

- [ ] **Task 5（Gate 0 Spike）**：在指定业务仓（≥20 个历史 bug-fix commit/PR）完成最小手动/脚本 Spike，记录基线方差、Recall、Healthy-Diff Noise 与 token 成本；若无稳定正收益则按 ADR-025 冻结 Phase 2 并写 ADR — 依赖用户指定样本仓 — 风险: L1
- [ ] **Task 6**：定义 `schemas/review-eval/{case,finding-output,run-summary}.schema.json` 与核心纯函数库 `scripts/lib/review-eval.js`（case 读写/校验/1/3 holdout 切分、脱敏、Recall/Noise 聚合、基线方差对比）— 依赖 Task 5 — 文件: `schemas/review-eval/case.schema.json`, `schemas/review-eval/finding-output.schema.json`, `schemas/review-eval/run-summary.schema.json`, `scripts/lib/review-eval.js` — 风险: L3
- [ ] **Task 7**：实现 CLI `scripts/review-eval.js`（`init-cases` / `validate-cases` / `run` / `compare` / `export-evidence`），接入 `scripts/agent-orchestrator/runtime-adapters.js` 的三端只读调用与成本上限门控，不触碰工作树文件 — 依赖 Task 6 — 文件: `scripts/review-eval.js`, `scripts/test-review-eval.js` — 风险: L3
- [ ] **Task 8**：视使用频率决定是否将 `review-md-check.js` / `review-eval.js` 纳入 plugin `utilityScripts`（`build-codex-plugin.js` + `gemini-plugin-projection.js` + `validate-codex-plugin.js` 闭包校验），并同步更新 `README.md` 与 `docs/solutions/` — 依赖 Task 7 — 风险: L2

### Review Focus

| 输入 / 失败条件 | 已确认范围内的用户预期 | owning task / 测试 | 证据状态 / 残余风险 |
|-----------------|-------------------------|-------------------|---------------------|
| 根 `REVIEW.md` 含 `@.claude/rules/architecture.md` 或带空格路径 | `review-md-lint` 明确报 `error`，提示仅支持根同级文件或 `.claude/skills/<folder>/SKILL.md` | Task 2 / `test-review-md-lint.js` | 已覆盖（pass） |
| 根 `REVIEW.md` + include 超过 150KB 或非外链 Markdown 链接 > 64 | `review-md-lint` 阻断报错并输出实测字节数/链接数（外链 `https://` 与 `#anchor` 不计入） | Task 2 / `test-review-md-lint.js` | 已覆盖（pass） |
| `@include` 指向 symlink / junction 或 `../outside.md` | fail-closed 拒绝读取并报路径逃逸错误，不泄露仓外内容 | Task 2 / `test-review-md-lint.js`（含 Windows 非提权目录 junction 实测） | 已覆盖（pass） |
| `codex-native/skills/review/SKILL.md` 新增文案导致超预算或破坏 Gemini 投影 | 字节数严格 ≤ 4096，`gemini-plugin-projection.js` 双形态构建与 `test-gemini-parity.js` 全绿 | Task 3 / `test-codex-native-skill-projection.js` + `test-gemini-parity.js` | 已覆盖（3551 bytes，pass） |
| Phase 2 `review-eval` 评测集或 diff 含敏感 token / 密钥，或中途 provider 失败 | 落盘前全部过 `redaction.js`；单 trial 失败标记 `incomplete` 不伪造为“未发现 bug”拉低 Recall | Task 6 & 7 / `test-review-eval.js` | 待 Gate 0 后实现 |

### Dogfood 自检（ADR-013 §B）

- **边界产物枚举**（确保零误拒）：
  1. **无 `REVIEW.md` 的仓库**（包括当前 `tech-persistence` 仓库本身）：`node scripts/review-md-check.js` 返回 `status: "absent"` 且退出码 `0`；`project-standards.js --check --runtime all` 行为 100% 不变。
  2. **合规最小 `REVIEW.md`**（仅纯 Markdown 规则，无 `@include`，含若干 `https://` 外链）：`review-md-check.js` 返回 `status: "ok"` 且退出码 `0`。
  3. **带 Windows CRLF 与中文路径/文案的 `REVIEW.md`**：字节数计算与 LF 归一化一致，不误报格式错误。
  4. **负样本验证（主动破坏测试）**：构造（a）65 个相对路径 Markdown 链接、（b）`@.claude/rules/architecture.md`、（c）9 个 `@include` 文件、（d）30,001 字节 skill include、（e）symlink 目标 → 全部必须返回 `exit !== 0` 且输出精确错误码。

### 测试策略

- **单元测试**：
  - `scripts/test-review-md-lint.js`（L1）：覆盖字节上限、include 上限、skill 30KB 上限、64 内部链接上限（排除 `http/https/mailto/#` 及 skill 内链接）、子目录忽略名 warn、嵌套 include warn、`:NN` 行号 warn、symlink/逃逸 fail-closed、缺失文件 `absent` vs `--require` 非零退出。
  - `scripts/test-review-eval.js`（L2，Gate 0 后）：覆盖 `cases.jsonl` schema/脱敏/重复 ID 拒绝、≥20 bug case 确定性 1/3 holdout 切分、N=3 多数票 Recall 与 Healthy Noise 汇总、基线方差 `RECOMMEND_KEEP` vs `INCONCLUSIVE` vs `REJECT` 判定、三端 stub provider（`claude-print`/`codex-exec`/`gemini-print`）只读调用与失败不伪造 pass。
- **集成测试**：
  - L1 完成后运行：`node scripts/validate-codex-plugin.js`、`node scripts/validate-gemini-install.js --project`、`node scripts/project-standards.js --check --runtime all`、`node scripts/run-tests.js --grep "review-md|model-canary|codex-native-skill|gemini-parity"` 及全量 `npm test`。
- **手动验证**：
  - 在含真实 PR 历史的业务仓库（若具备 Claude 订阅环境）放置由 `REVIEW.md.template` 演化的 `REVIEW.md`，先跑 `node scripts/review-md-check.js` 通过，再分别用 `/eval-builder`（Claude 侧）与 Codex/Gemini `/review` 验证规则可读且无冲突。

### 风险评估

| 风险 | 概率 | 影响 | 缓解 |
|------|------|------|------|
| 用户误将 `CLAUDE.md` 或 `.claude/rules/` 全文复制到 `REVIEW.md` 导致双份漂移与超限 | 中 | 中 | 在 `REVIEW.md.template` 顶部写明职责边界；`review-md-lint` 对超体量与非法 `@.claude/rules/` 给明确错误提示 |
| 刷新 `claude-surface-baseline.json` 意外带入非本任务改动 | 低 | 高 | 修改 `user-level/commands/review.md` 前保持工作树干净，仅对 `review` 执行 `propagate-command-changes.js review`，通过 `git diff` 核对变更文件集合 |
| Phase 2 `review-eval` 重复采样（`N=3 × 40 cases = 120` 次评审）带来较高 token 成本 | 高 | 中 | 强制 `--max-runs` 预算护栏与 dry-run 成本估算；Gate 0 Spike 先在 10–20 个核心历史 bug 上验证性价比后再扩样本 |
| LLM judge 判定「模型是否命中预期 bug」存在主观漂移 | 中 | 中 | 采用「文件路径/符号确定性预筛 + 结构化 judge rubric + 原始 finding 全量落盘可人工抽检」，且禁止用结果自动晋级规则 |

### 涉及文件

- **Phase 1（L1）**：
  - 新增：`project-level/REVIEW.md.template`, `scripts/lib/review-md-lint.js`, `scripts/review-md-check.js`, `scripts/test-review-md-lint.js`
  - 修改：`codex-native/skills/review/SKILL.md`, `user-level/commands/review.md`, `plugins/tech-persistence/skills/review/SKILL.md`, `plugins/tech-persistence/codex-skills/review/SKILL.md`, `scripts/fixtures/claude-surface-baseline.json`, `README.md`
- **Phase 2（L2，Gate 0 通过后）**：
  - 新增：`schemas/review-eval/case.schema.json`, `schemas/review-eval/finding-output.schema.json`, `schemas/review-eval/run-summary.schema.json`, `scripts/lib/review-eval.js`, `scripts/review-eval.js`, `scripts/test-review-eval.js`
  - 按需修改（Task 8）：`plugins/tech-persistence/scripts/build-codex-plugin.js`, `scripts/gemini-plugin-projection.js`, `scripts/validate-codex-plugin.js`, `README.md`

---

## 实现进度

### 变更日志

| 日期 | Task | 变更说明 |
|------|------|---------|
| 2026-12-15 | Draft | 完成 `/eval-builder` 可行性调研、全仓关键假设核验（ADR-012）并起草 L1 + L2 分阶段方案草案；尚未改动任何运行代码 |
| 2026-12-15 | Task 1–2 | 新增 `project-level/REVIEW.md.template`、`scripts/lib/review-md-lint.js`、`scripts/review-md-check.js` 与 `scripts/test-review-md-lint.js`（9/9 通过，含 Windows 目录 junction 逃逸负样本与模板自检） |
| 2026-12-15 | Task 3 | 更新 `codex-native/skills/review/SKILL.md`（3551 bytes）与 `user-level/commands/review.md`，执行 `propagate-command-changes.js review` 与 `build-codex-plugin.js` 同步三端与共享 `lib/` 投影，刷新 `scripts/fixtures/claude-surface-baseline.json` 与 `scripts/test-model-canary.js` 基线断言，并同步 `README.md` |
| 2026-12-15 | Task 4 | 完成全量验证：`npm test`（`162 pass / 0 fail / 1 skip / 163 total`）、`validate-codex-plugin`、`validate-claude-install --project`、`validate-gemini-install --project`、`project-standards --check --runtime all`、`smoke-{pre-commit,cross-platform,memory-parity,relevance}`、`agent-orchestrator self-test` 与 `site:test` 17/17 全部通过；自审补齐 `review-md-check.js` 对缺失 `--project-root` 的结构化 fail-closed 错误处理与第 10 项回归单测 |

---

## 审查结果

### P0 — 必须修复
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|

### P1 — 建议修复
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|
| 1 | 质量 / 边界 | `scripts/review-md-check.js` | `--project-root` 指向不存在目录时，`lintReviewMdProject` 抛出未捕获 `ENOENT` 堆栈而非结构化失败返回 | 已修复并补充第 10 项单测 |

### P2 — 可选优化
| # | 视角 | 文件:行 | 问题 | 状态 |
|---|------|---------|------|------|
| 1 | 静态解析边界 | `scripts/lib/review-md-lint.js` | `discoverSubdirReviewFiles` 遍历时跳过符号链接条目；reference-style Markdown 链接 `[id]: path` 暂未计入 | 记录为后续优化（不影响现有安全边界与主链路） |

### 总评
Phase 1（L1）改动范围干净、三运行时（Claude / Codex / Gemini）与插件投影及基线完全同步，全量离线回归 162/162 通过，可安全提交。置信度: 可以发布（Phase 1）。

### 未判断项（Declined to judge）
| 行为 | 未判断理由 | 主代理处置 / 证据需求 |
|------|------------|-----------------------|
| `claude plugin eval`（L4）接入细节 | 与 `/eval-builder` 目标不同，已明确分流至独立评估 | 待用户确认是否单独立项 |
| Phase 2（L2）在真实业务仓的 Recall / Noise 收益 | 本仓仅 7 个 merge commit，不满足 ≥20 历史 bug PR/commit 门槛 | 保留为 Gate 0 Spike 前置条件，待用户指定目标业务仓 |

### 验证限制
- `node scripts/validate-codex-install.js --project` 在 `ownerProbe()` 探测本机 `codex` CLI 时超过 2 分钟未返回（本机 CLI/环境阻塞，项目级前段断言全部 `[OK]`）；对应的离线单测 `scripts/test-validate-codex-install.js` 11/11 全部通过。
- `npm test` 默认跳过 1 项需外部模型服务的 live 测试（`test-openai-responses-broker-live.js`），其余 162 项离线测试全部通过。
- Phase 2（L2）仍停留在 Gate 0 Spike 前置状态，需在指定含 ≥20 个历史 bug-fix commit/PR 的目标业务仓完成实测后再解锁。

---

## 复利记录

### 提取的经验
- （待实施与审查后填写）

### 创建/更新的本能
- （待实施与审查后填写）

### 解决方案文档
- （待实施与审查后填写）
