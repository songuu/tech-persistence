# 架构决策记录 (ADR)

> 记录关键架构决策。由 /learn 自动追加，也可手动编辑。
> 当同类决策的本能置信度达到 0.9 时，会从本能"毕业"写入此处。

## 格式
<!--
### ADR-NNN: [标题] (YYYY-MM-DD)
- **状态**：已采纳 / 已废弃
- **上下文**：为什么需要做这个决策
- **决策**：选择了什么
- **原因**：为什么
- **备选**：未采纳的方案
- **影响**：约束或后果
- **来源本能**：[如果从本能毕业，记录原始 instinct ID]
-->

## 决策列表

### ADR-045: Gemini CLI 与 Google Antigravity 双形态统一适配及三运行时注册表收敛 (2026-12-08)
- **状态**：已采纳
- **上下文**：仓库此前围绕 Claude Code 与 Codex 构建了大量二元三目分支（`runtime-paths.js`、`project-standards.js`、`behavior-events.js`、`goal-lease.js`）以及 3 套分裂的正则投影器，导致 `.codex/commands/agent-loop.md` 出现伪造 provenance，`.claude/rules/architecture.md` 与 `.codex/rules/architecture.md` 发生 ADR 编号冲突。同时 Google Gemini 生态在桌面/开发机上同时存在 Gemini CLI（`gemini-extension.json`、`hooks/hooks.json`、`commands/*.toml`、`gemini -p`）与 Google Antigravity（`plugin.json`、`mcp_config.json`、根 `hooks.json` camelCase `injectSteps`、`.agents/`）两种宿主形态。
- **决策**：(1) 将运行时路径、规范路由、自学习权限枚举与 Goal Lease 统一收敛到 `claude | codex | gemini` 声明式注册表，并用词边界安全的 `scripts/lib/runtime-text-projection.js` 替代分裂正则；(2) 以 `gemini-native/` + `scripts/gemini-plugin-projection.js` 按需事务构建 Antigravity 插件包与 Gemini CLI 扩展包（含整树 SHA-256 receipt 与 `__pycache__` 免疫），不在 Git 重复跟踪第三套 `lib/*.js` 副本；(3) 用单入口 `scripts/gemini-hook-adapter.js` 兼容 Antigravity camelCase 与 Gemini CLI snake_case 双生命周期协议；(4) 在 `agent-orchestrator` 与 `transcript-source-adapters` 内原生注册 `gemini-print`、`gemini-exec` 与 `gemini-jsonl-v1`。
- **原因**：在收敛二元硬编码与副本膨胀的前提下同时覆盖 Antigravity 与 Gemini CLI，才能满足 ADR-011 四项不可妥协原则（多运行时 parity、确定性优先、轻量优先、Obsidian 兼容），避免第 3 运行时将维护成本推向失控。
- **备选**：仅通过 OpenAI-compatible 只读外部 HTTP 垫片接入 Gemini（无法作为 writer、无本地 Hook/MCP/Skill 体验）；在 Git 中再提交一套静态 `gemini-plugin/lib/*` 副本（加剧 335+ 重复文件债务）；只适配单一 Gemini 形态（割裂 CLI 与 IDE/App 用户）。
- **影响**：三端默认知识库分别为 `~/.claude/homunculus`、`~/.codex/homunculus`、`~/.gemini/homunculus` 并纳入 `resolveCompatReadDirs()` 互读；`project-standards.js` 支持 `--runtime all`；本 ADR 台账合并后作为三端共享权威来源。

### ADR-044: Codex plugin SessionStart 不在 resume 重注入 startup context (2026-07-01)
- **状态**：已采纳
- **上下文**：Codex plugin runtime 的 `SessionStart` matcher 同时覆盖 `startup|resume|clear|compact` 时，`inject-context.js` 与 `caveman-activate.js` 会在 resume 场景重复注入 learned-context/caveman context，增加 token 成本和认知噪音。
- **决策**：plugin runtime 的 session-start bootstrap matcher 收敛为 `startup|clear|compact`；`resume` 不再触发 startup context 注入。配置继续从 `scripts/lib/hook-registry.js` 生成，plugin 投影不得手工改回。
- **原因**：startup/clear/compact 仍保留新会话和上下文重建能力；resume 依赖既有上下文即可，重复注入收益低、成本高。
- **备选**：保留 `resume` 并在 hook 内做 session-level dedupe marker；完全移除 Codex SessionStart hooks。前者需要稳定 session id 语义，后者会损失 clear/compact 后的必要注入。
- **影响**：后续新增 SessionStart hook 时必须明确是否允许 resume；默认不把 bootstrap 类 hook 绑到 resume。skill carving 先用 `scripts/skill-size-budget.js` 计量 heavy command-derived skills，再决定是否拆 `references/`。
- **历史编号说明**：原 `.codex/rules/architecture.md` 分叉时曾占用 `ADR-016`，合并双端 ADR 台账时重编为 `ADR-044` 以消除与 2026-05-28 `ADR-016` 的编号冲突。

### ADR-043: 先补 pipeline 硬门禁，再接 native workflow backend (2026-06-01)
- **状态**：已采纳
- **上下文**：Claude Code Dynamic workflows 适合大规模 subagent 编排，但 tech-persistence 的 `/sprint` 是方法论协议，`agent-loop --pipeline` 才是可替换/扩展的执行后端。若在 pipeline 仍缺少真实文件边界和状态门禁时直接接 native workflow，并行能力会放大现有漂移。
- **决策**：先沿用 `docs/plans/2026-05-12-pipeline-hardening-roadmap.md` 加固 pipeline：落地 `ownedFiles` changed-files gate，并把 run/slice 状态推进统一收口到 `pipeline-state.js` 的 transition helper。native workflow 只能作为未来 backend seam 的一支，不能替代 `/sprint`、`/work`、`/review` 的顶层方法论。
- **原因**：changed-files gate 能证明 slice 没越界写文件；统一 transition helper 能保证 provider/pipeline 层不会绕过状态机。两者都是接多 agent/多 worker 前的共同前置。
- **备选**：直接实现 Claude workflow adapter；继续只靠 prompt 约束 `ownedFiles` 和状态流转。前者会引入 Claude-only parity 问题，后者无法阻止 false success。
- **影响**：后续接 workflow backend 前，必须保留 durable `.agent-runs` artifacts、fallback runtime、provider provenance、budget/permission profile；多 worker 前还需要补 review/validation transaction boundary、shared-contract exception 和 isolated worktree 策略。
- **历史编号说明**：原 `.codex/rules/architecture.md` 分叉时曾占用 `ADR-015`，合并双端 ADR 台账时重编为 `ADR-043` 以消除与 2026-05-15 `ADR-015` 的编号冲突。

### ADR-042: Sprint 运行证据必须从可验证 provenance 只读汇总 (2026-09-03)

- **状态**：已采纳
- **上下文**：普通 `/sprint` 输出、provider 自报或“本机存在 transcript”都不能回答该 Sprint 是否真实使用 Harness、Transcript 是否完整持久化并与 Sprint 绑定；把这些信号折成单一“已接入”会重现 false completion。
- **决策**：提供只读 `/sprint evidence` 汇总，以 active/指定 plan 为关联锚点，分别验证 Acceptance binding、provider envelope/Receipt、Harness transcript ack、宿主原始 Transcript 和 PostgreSQL reader exact readback；输出 `harnessUsed`、`transcriptCaptured`、`transcriptSynced`、`sprintTranscriptBound` 四个独立 verdict。没有 active Sprint 的宿主记录只能是 `unbound-*`。命令不 bootstrap、不推进 pointer、不消费 outbox、不写 ack/数据库；PostgreSQL 连接必须为只读身份并实测 `transaction_read_only=true`。
- **原因**：执行、捕获、持久化、关联是不同事实，只有保留分层 provenance 才能让用户定位“没用 Harness”“只排队”“已同步但未绑定”等不同缺口，并与现有 Acceptance/Transcript authority 边界一致。
- **备选**：在 `/sprint` 结束文本中自报；只检查文件/数据库是否存在；只输出一个 `integrated=true`。这些方案分别信任执行者、无法证明归属，或掩盖部分完成。
- **影响**：evidence helper 缺失、artifact 非普通文件、binding 漂移、ack 不完整、PG 不可达或 readback 不一致都失败闭合，不得声明完整接入；输出不得包含 secret-bearing URL。

### ADR-041: Sprint 按宿主能力执行，品牌 provider 只作为显式可选后端 (2026-09-03)

- **状态**：已采纳
- **上下文**：`/sprint` 默认语义已经是 `--runtime current`，但命令文档仍把并行实现、复审和计划中的 `both` 描述为 Claude/Codex 固定分工，导致执行者可能在当前宿主完全可用时，因为未选中的 Claude OAuth 过期或 Codex 未安装而停在 Plan。用户环境还可能只有一个 provider，或由其他 Harness/Agent 框架托管。
- **决策**：Sprint 核心只依赖当前可执行宿主，并按阶段 capability 决定 spawn、inline、串行或显式 backend 委托；provider 品牌不是 capability。`/agent-loop` 保持独立、显式选择的可选后端，需求文本出现 Harness/Transcript/provider 名称不构成选择信号。非当前 provider 不可用不阻塞 Sprint；detached runner 没有任何候选时只阻塞具体阶段并报告缺失 capability。副作用前可换到满足策略的候选，partial/committed effects 后继续执行既有 same-provider resume/reconciliation 规则，禁止切换 writer。
- **原因**：把方法论编排与 provider transport 解耦，才能同时覆盖仅 Codex、仅 Claude Code、其他宿主和双 provider 环境，又不削弱 ADR-037 的 writer/effect 安全边界。
- **备选**：把 Claude 登录作为 Sprint 全局前置；要求所有用户安装两套 CLI；根据需求里出现的 “Harness” 自动进入 `/agent-loop`。这些方案把部署偶然性提升为产品架构约束，并会产生与截图一致的错误阻塞。
- **影响**：`--runtime current` 始终在当前宿主闭环；`both` 暂作兼容入口并回退 current，直到 agent-loop 有 goal-budget 承接 seam。跨 provider 独立复审不可用时必须标记 assurance 降级，但不能把流程伪装成多 provider，也不能把非当前 provider 的认证失败当成恢复条件。

### ADR-040: 公网任务使用独立身份与执行边界，不继承演示 runner 的权限 (2026-09-02)

- **状态**：TP 独立账户/可撤销短期会话方案已获专项批准；A1/A2 候选已实现并通过受控 Linux/PG 验证，公网任务未部署。
- **决策**：既有站点只有共享 Cookie，不用作独立主体；TP 采用独立账户和随机会话，由独立网关绑定主体与批准的 project。durable task request 不能携带任意 CLI、路径、env 或 provider 配置。authority 二次验证并调用既有 Harness，保持唯一 writer/Acceptance/Transcript 所有权。多用户执行必须证明逐任务文件与网络隔离，共享 provider UID 和顺序执行本身不足以保证隔离。
- **模型边界**：若获准使用 sibling Agent 的远端模型，凭据由固定目标的独立 provider broker 持有，authority transport 继续只访问 loopback；不因 `hasKey=true` 就使用凭据、产生费用或扩大外部 writer 权限。
- **审批进展**：登录源码审阅、模型复用/费用和 TP 独立账户均已获得授权，不重复申请同一范围；默认关闭公开注册，不改造其他项目登录。默认 PATH 没有已验证的 Claude/Codex writer，完整模型资格仍未通过；不得以身份底座通过、登录页 200、模型 Schema 探针或静态 Cookie gate 证明完整任务功能。详见 [[2026-09-02-authenticated-harness-tasks]]。
- **A1 边界**：`harness_web` 新 schema，运行角色不可改账户，管理角色不可查 session；PG 只存 token hash，每次认证复核账户版本/停用/过期/撤销。密码 scrypt 两并发、全部认证请求最多 16 个业务名额；断开 socket 不提前释放 DB 操作。限流/会话事务固定 READ COMMITTED，不能依赖默认隔离级别；关闭失败必须脱敏且非零退出。真实临时 PG 证据和既有 Transcript/Receipt 数据严格分开。
- **A2 边界**：`harness_tasks` 使用 NOLOGIN function owner 和仅可执行五个批准函数的 web task 角色；函数从 session hash 重建主体，不信任调用方 owner 参数。创建/入队采用 READ COMMITTED + 全局短事务锁，项目/成员授权行 FOR SHARE 保持至提交，缺失行/NULL 明确拒绝，幂等重放也复核当前授权。仅持久化 draft/queued，无 claim/dispatch/accepted/Receipt/Transcript 写权限。会话检查不扩大为 auth 表 UPDATE 权限，不回溯取消在途事务；A3 dispatch 仍需重验。A6 另核验最小权限离线管理、生产有效 ACL、参数日志和容量，详见 [[2026-09-02-task-authorization-row-locks]]。

### ADR-039: 外部 Harness 只读接线与模型上线资格分离 (2026-09-02)

- **状态**：候选实现已验证；真实模型资格未通过，当前 Harness 发布链接未切换。
- **决策**：沿用既有 Task/Route/Result/Goal/Acceptance 所有权，仅扩展显式 spec/review Provider adapter；外部 runtime 永不进入 writer。配置在 workspace 外绑定 canary、promotion、endpoint、model 和 resume hash。模型服务是独立 provider 身份的 loopback HTTP 服务，固定 transport 是 authority 代码且不继承凭据。
- **上下文**：模型仅获得 bounded-context，不声称拥有 repo-read 工具。Linux 文件上下文使用实际 fd 路径与 inode 校验；review 读取当前完整材料，缺失、超限、binary/overflow/omission fail closed。非 Linux 不静默降级文件读取边界。
- **持久化**：authority 请求先落盘，再 dispatch；hash-only 语义事件由独立 worker 提交，reader 校验事件全部字段及 cursor/hash，成功后原子 ack。坏任务隔离并公平重试；terminal capture-incomplete 或半帧保留为需协调状态，不猜造响应、不重跑已执行任务。
- **验收边界**：小 canary PASS、Transcript ack、主 CLI fixture PASS 分别证明各自层级。2026-09-02 两次真实135M主 spec 分别 terminal 拒绝/超时，不能据此宣称完整模型或公网交互功能可用。详情见 [[2026-09-02-harness-transcript-production-wiring]]。

### ADR-038: Promotion receipt 必须链式绑定真实 canary receipt (2026-09-01)

- **状态**：已采纳
- **决策**：外部 runtime promotion 的 canonical core 必须包含合法的 `canaryReceiptHash`，并由最终 `receiptHash` 覆盖。repo-read canary 必须让模型精确回显有界输入内容的 SHA-256，不能只证明 harness 自己可读文件。receipt 使用不可覆盖文件保存，旧 receipt 在 canary 变化后自然失效。
- **原因**：未绑定 canary receipt 时，不同 canary 可生成同一个 promotion hash；仅由 harness 本地读文件则无法证明 provider 看到了被测试内容。
- **影响**：缺失或格式错误的 canary hash 一律保持 shadow；Schema 与测试必须使用带 `sha256:` 前缀的真实格式并覆盖缺失绑定负例。详见 [[2026-09-01-external-runtime-live-promotion]]。

### ADR-037: 外部 Runtime 先 shadow，read-only 与 writer 分级晋级 (2026-09-01)

- **状态**：已采纳
- **决策**：外部 Runtime 只能由 checked-in descriptor 注册，先生成零 workspace diff、零 external effect 的 shadow decision。read-only 晋级必须同时具备 observed capability、固定 canary 全通过、环境 allowlist、零 identity/hash mismatch 和显式 promotion receipt；writer 晋级另需真实 transcript/outbox/PostgreSQL 独立读回，并始终保持唯一 writer。出现 partial 或 committed effects 后禁止切换 Provider。
- **原因**：`/health` 成功、SDK 兼容或配置存在均不能证明服务 ready、证据可关联或写入安全。把不同权限级别拆门可以在继续实现 adapter 的同时阻止证据不足的 live mutation。
- **影响**：sibling `agent-api` `/ready`=503 的 fail-closed 状态保持不绕过；采用 sibling Agent 已有的 OpenAI-compatible/Ollama 调用 seam，以固定 llama.cpp 与真实模型完成 P3-2 至 P3-5。外部 runtime 仅晋级 read-only，writer 仍未晋级；不得从 read-only receipt 推导写权限。

### ADR-036: OS authority 部署使用 capability launcher + 反向访问证明 (2026-09-01)

- **状态**：已采纳（部署资产完成；目标 Linux 宿主尚未 attested）
- **决策**：固定创建 `tp-authority` 与 `tp-provider` 两个 nologin system account，primary UID/GID 分离且均不得有 supplementary groups。root-owned `provider-identity-launcher` 只给 authority group 执行，mode 固定 0750，capability 必须且只能是 `cap_setuid,cap_setgid=ep`；launcher 编译时固化 authority/provider identity，只接受 canonical setpriv-compatible argv、绝对 provider command，降权后清空 groups/capabilities 并设置 `no_new_privs`。launcher canonical 父链与 authority/provider 敏感路径拒绝 link、group/other write 与任何 named/default extended ACL。authority home/control/env 固定 authority-owned 0700/0700/0600，provider home 固定 provider-owned 0700；shared workdir 固定 `authority:provider 0770`，使 authority 可编排而 provider 可修改项目。harness/plugin/broker/env 必须从 authority-owned、workdir 外路径加载，不能执行 provider 可写 repo 中的 authority code。安装只在 root + 精确确认令牌下执行，不覆盖既有 env 内容；随后必须以 authority 身份真实降权，并主动证明 provider UID/GID/groups、secret 不可读、control 不可读写、launcher 不可执行、authority/root identity 与相对 command 被拒绝，以及 workspace 可写。
- **备选**：sudoers command allowlist；setuid-root wrapper；只检查 mode；root 直接运行 harness；把 audit JSON 放在 provider workspace 自证。它们分别扩大解析/提权面、忽略 ACL 旁路、让 authority 过权或允许伪造证明。
- **影响**：安装会创建宿主账号、目录、file capability 与 ACL 状态，因此默认只输出 plan，apply 保留固定 destructive gate。Windows CI 只验证纯 evaluator、模拟 collector 和 shell 合同；P1-4 只有在目标 Linux 上保存通过的独立 JSON audit 后才可关闭此项。

### ADR-035: Provider dispatch 使用可验证的独立 Linux 身份边界 (2026-09-01)

- **状态**：已采纳（运行时机制已实现；宿主账号/ACL 部署尚未证明）
- **决策**：provider 启动可配置独立正整数 UID/GID 与 provider-owned 0700-style home，并由绝对路径、root-owned、非链接、group/other 不可写且整条 canonical 父目录链同样受保护的 `setpriv` 以 `--reuid/--regid/--clear-groups` shell-free 执行。provider UID 必须不同于 harness authority UID；环境切换 HOME/XDG，剥离 authority 用户目录、SSH/GPG/sudo 与私密 PostgreSQL URL。launcher 在执行后复核权限与 SHA-256，变化即以 `provider-os-isolation-integrity` fail closed。生产部署用 `--require-provider-os-isolation` 禁止缺失配置降级。
- **备选**：只检查外部路径；同一 UID 下隐藏环境变量；依赖 shell/sudo；只在启动前检查 launcher。它们分别不能抵抗同用户读取、扩大命令解释面，或留下可替换路径与执行期漂移窗口。
- **影响**：Windows 显式拒绝 UID/GID 模式；仓库不自动创建系统账号、赋 capability 或修改 ACL。运行时机制通过不等于部署证明，只有宿主完成独立账号、最小 capability/ACL 与 read-only audit 后才能关闭 P1-4 的 OS 隔离缺口。

### ADR-034: Gate B-1 cohort 排除使用 authority-owned 不可变 tombstone (2026-09-01)
- **状态**：已采纳（机制已落地；未对真实 run 执行排除）
- **上下文**：expected-sample marker 让中断 run 不会因缺 Receipt 而静默消失，但永久把明确放弃或评估前被替代的 run 记为错误，也会让 cohort 生命周期无法收敛。若 provider 或普通运维脚本可在看到结果后排除样本，则 Gate B-1 分母可被操纵。
- **决策**：tombstone 只能由 provider workspace 外的固定 lifecycle broker 授权，精确绑定 stable run locator、Contract hash、expected-sample marker hash、受限 reason、operator event 与 control-envelope digest，并以 content hash 写入 external control store 的不可变 singleton。只允许 `operator-abandoned` 与 `superseded-before-evaluation`，且仅在不存在任何 Receipt authority 时创建；Receipt 创建路径反向拒绝已有 tombstone。离线 report 重算全部 binding/hash，只排除无 Receipt 的有效 tombstone；tombstone+Receipt、篡改、缺 marker/Contract 或并发竞态全部 fail closed。PostgreSQL 内部 record-kind/schema 预留 `cohort-tombstone`，公开 append broker 继续拒绝该 kind，避免 provider 获得 lifecycle authority。
- **原因**：排除样本是改变统计分母的治理动作，不是 provider 的运行状态更新。外部 broker + immutable marker binding 能把“为什么不再期待 Receipt”与原始 cohort 身份锁定，同时保留审计记录。
- **备选**：删除 expected marker；按目录不存在自动排除；允许任意 reason；Receipt 产生后仍可 tombstone；让公开 PostgreSQL broker接受 tombstone。它们分别允许静默丢样、目录操纵、不可审计排除、事后挑样和权限扩大。
- **影响**：`acceptance:cohort:tombstone` 只是受控运维入口，实际执行会改变 Gate B-1 分母，仍需对目标 run 与原因做显式治理确认。本轮没有 tombstone 任何现有真实 run。并发产生 Receipt 会留下冲突证据并阻断样本，而不是自动选边；OS account/ACL 未落地前仍不声称 hostile same-user 隔离。

### ADR-033: 晚到用户确认使用 append-only Receipt successor chain (2026-09-01)
- **状态**：已采纳（shadow lifecycle）
- **上下文**：用户只能在看到具体 subject 后合理确认，但首份 shadow Receipt 已可能以 unknown 持久化；覆盖它会破坏 immutable evidence，继续拒绝则让 user-confirmation 无法形成真实闭环。
- **决策**：同一 `contractHash + subjectHash` 的 Receipt authority 使用从 1 开始的 `evaluationSequence` 和 nullable `predecessorReceiptHash` 形成唯一线性链。genesis 永久保留；successor 只允许 `user-confirmation` criterion 从 unknown 单向收敛到 passed/failed，且只能新增一个 verified user-confirmation ref，claimed refs、evaluator、其他 criterion 和任何已有 terminal status 不得变化。相同 Receipt replay 不增加序号；离线报告验证全部 Receipt、连续序号、predecessor、单调 diff 后只计 head。非 canonical duplicate 保留既有诊断兼容；canonical fork/gap/conflict fail closed。
- **原因**：append-only chain 同时保留历史真相与晚到 authority，不需要覆盖或删除，也与 PostgreSQL append-only ledger 的 record-key-by-receipt-hash 模式一致。
- **备选**：首份确认前不写 Receipt（丢失 Gate B-1 unknown 样本）；覆盖 unknown Receipt（破坏不可变性）；让 provider 指定 latest（可重放/降级）；允许任意 criterion 重新评估（把 successor 变成绕过 stale-evidence 的通道）。
- **影响**：report 扫描成本仍为 authority record 数量的 O(N)，并发写入可能产生 fork 且会保守阻断样本；未来 cohort tombstone/supersession 必须复用 authority-owned 链语义，不能引入第二套“最新版”选择规则。

### ADR-032: 用户验收确认必须由原生 canonical control 与外部 reader 共同证明 (2026-09-01)
- **状态**：已采纳（Codex adapter；Claude parity 仍按 P1-6b 单列）
- **上下文**：普通自然语言“通过/确认”、provider assessment 或 agent 自造 JSON 都不能代表用户授权；仅记录原生 prompt 也不足以证明它绑定当前 Contract、subject 与 criterion。
- **决策**：扩展既有 `TP_SELF_LEARNING_CONTROL_V1`，新增 exact-shape `confirm-acceptance` action，字段固定为 `contract_hash + subject_hash + criterion_id + oracle_hash + accepted|rejected decision`，且 JSON 字节必须等于 canonical serialization。Codex `UserPromptSubmit` hook 只把它记录为显式 user event，不在 hook 内判断当前合同。Acceptance evaluator 使用固定仓库外 `--acceptance-user-confirmation-broker` 读取 native event authority，要求 exact response、stable run locator、完整四元 hash、固定 `codex_cli:UserPromptSubmit` authority、event ref 与 control-envelope digest；结果进入 external system-owned seal，Receipt 与离线 report 重新计算 binding/verdict/digest。broker 失败、普通语言、错误 authority/locator/binding、seal 注入或篡改一律保持 `unknown`。
- **原因**：原生 hook 证明“用户确实提交了哪段显式控制”，外部 reader 证明“该控制对应当前验收对象”；两者缺一都会把意图捕获与运行时绑定混为同一自报边界。
- **备选**：从自然语言推断确认；复用 self-learning candidate 的 `approve` action；让 hook 直接写 Acceptance Receipt；信任 provider 传入 event ref。它们分别造成意图误判、领域身份混淆、hook 越权裁决和引用伪造。
- **影响**：Codex adapter 在评估时已有匹配 native event 的前提下能产生 verified passed/failed；未配置 broker 或没有对应 event 时保持 unknown。晚到确认按 ADR-033 追加 immutable successor，不覆盖 unknown genesis。Claude 侧没有同等原生 control reachability，必须在 P1-6b 选择对等入口、显式降级为 independent-review，或按 ADR-011 记录豁免，不能静默宣称 parity。OS 服务账户/ACL 未落地前仍不声称 hostile same-user 隔离。

### ADR-031: Criterion readback/review 使用固定外部 broker 与 system-owned seal (2026-09-01)
- **状态**：已采纳（shadow authority adapter；尚未解决同 OS 用户隔离）
- **上下文**：provider assessment 与普通 `review.json` 都是 provider/reviewer 可写输入；只有 hash 自洽、summary `approved` 或不同字符串 identity 不能证明真实 readback/独立 review。broker 若继承宿主 token、缺少目标 run 绑定或可从 provider workspace 替换，同样不能成为 authority。
- **决策**：`readback` 与 `independent-review` 分别使用显式配置的固定 broker。broker 必须是 provider workspace 外的非链接普通文件，子进程只继承 Windows 启动所需的最小系统环境白名单，不继承 PATH、HOME、API token 或数据库 URL。每个冻结 criterion 的请求包含 stable run locator 与 `contractHash + subjectHash + criterionId + oracleHash`，响应必须 exact-shape 并原样回显 locator/binding；readback 要求 reader/writer identity 不同，independent review 要求 reviewer/writer identity 不同且逐 criterion 返回 `passed|failed|unknown`。broker 执行前后 inode/size/mtime/digest 不变才把完整覆盖写入 external append-only seal，Receipt 和离线 Gate B-1 report 都重新计算 seal/evidence digest；调用方不能注入 seal。
- **原因**：authority 需要同时绑定“哪个 run、哪个合同、哪个结果、哪个 criterion、哪个 Oracle、哪个身份做了什么观测”。外部 broker 把实际查询/复审与被验收 provider 分离，system-owned seal 把观测结果从普通 JSON claim 升级为可重放验证的证据。
- **备选**：直接信任 `acceptance-assessments.json`；扩展现有 review schema 后把同一 provider 的 `approved` 当独立 review；允许任意 SQL/command；让 broker 继承宿主环境。它们分别造成 self-attestation、身份假独立、注入面扩大和凭据泄漏。
- **影响**：未配置 broker、执行失败、binding/locator 漂移、同身份、未知决定或 broker 变化一律保持 `unknown`，不影响 legacy terminal state。broker 的真实 reader/reviewer 凭据必须来自独立服务边界；同 OS 用户仍可能在执行前替换未受 ACL 保护的 broker，因此服务账户/ACL 完成前 P1-4 仍不得宣称 authority 隔离完成。详见 [[2026-09-01-shadow-acceptance-evidence-boundary]]。

### ADR-030: Acceptance PostgreSQL authority 使用 append-only writer 与独立 reader (2026-09-01)
- **状态**：已采纳（authority ledger 基础设施；尚未替代 P1-4 filesystem control store）
- **上下文**：Acceptance Receipt、validation/artifact/review/readback seal 需要比 provider-writable workspace 更强的持久化边界；单连接写后自报、共享数据库凭据或只验证连通性不能证明 durable readback。
- **决策**：复用 transcript/Agent 项目的 PostgreSQL 分权模式，设置 `acceptance_writer` 与 `acceptance_reader` 两个独立 LOGIN role。writer 仅可 INSERT append-only ledger 并读取冲突键/hash，reader 设置 `default_transaction_read_only=on` 并读取完整记录；应用在 writer 事务提交后必须通过 reader 对 canonical payload/hash 做精确回读。表级 trigger 拒绝 UPDATE/DELETE，双方均无 schema create、ownership、superuser、bypass RLS、truncate 权限。provider 子进程环境剥离 acceptance/transcript 数据库 URL。
- **原因**：hash 只能证明内容自洽；独立数据库身份、最小权限、不可变键冲突和提交后读回共同证明记录由 harness authority 路径持久化，且 writer 不能回读完整 payload 来伪装独立验证。
- **备选**：继续只用同 OS 用户的外部目录；writer 写后用同一连接 SELECT；合同携带任意 SQL。前两者缺少独立 authority，后者扩大注入和数据访问面。
- **影响**：`acceptance:postgres:canary` 是启用前门禁；任一 privilege attestation、冲突或 readback mismatch 都 fail closed。Shadow Receipt 可经显式外部 broker 镜像到 ledger，且 broker/env 必须位于 provider workspace 外；plugin runtime 不内置 npm 依赖，需指向部署方管理且具备锁定 `pg` 依赖的 broker。当前私密 env/secret 仍由同一 OS 用户持有，因此这只是数据库权限隔离基础，不宣称已解决 P1-4 的 OS 级 authority 隔离；criterion readback/review broker 见 ADR-031，服务账户边界与 cohort/tombstone 仍待完成。

### ADR-029: Shadow Acceptance 的 claim 与 verified evidence 分权 (2026-09-01)
- **状态**：已采纳
- **上下文**：P1 批 1 需要用真实 run 的 Receipt 分布决定是否进入 enforce；provider-writable assessment 可以描述证据，但不能证明自身的 command、artifact、reader 或 reviewer claim 为真。
- **决策**：assessment 只承载 locator/claim；只有 runtime-owned resolver 从权威 ledger、受限根目录 artifact、独立 reader 或 native reviewer authority 读回并复算的证据可标为 verified。Receipt 原语强制 exact coverage、subject/ref/contract/Oracle 绑定与 `passed => matching verified evidence`。shadow 写盘始终 best-effort，不得影响 classic、slice 或 integration 的权威状态迁移。没有真实 Contract/assessment producer 与 resolver 时，Gate B-1 保持 blocked。
- **原因**：普通 SHA-256 证明内容自洽，不证明 provenance；错误的 shadow 分布会让后续 D1 与 enforcement 建立在伪证据上。
- **备选**：信任 provider 的布尔字段；先收集分布再补 resolver；直接把 Receipt 接入 Completion Gate。三者都会把被验收者的自报升级为权威事实。
- **影响**：P1-4 必须增加真实 classic/pipeline E2E、伪造 claim、symlink/不可写路径和 shadow-error 状态等价回归；command validation 只有在 external control store 完成 pre-provider seal、worktree snapshot 复验与单 subject binding 后才可 verified。artifact adapter 必须在 freeze 封存基线、reviewer 前将 changed-files effect scope hash 绑定 accepted subject，post-review 仅从 workdir 内有界读回并拒绝 link/逃逸/读时变化，再把 baseline/current/scope 绑定 contract+subject；其他 Oracle 仍须各自建立 authority adapter。路径隔离不等价于 OS ACL，source/plugin runtime 必须行为一致。详见 [[2026-09-01-shadow-acceptance-evidence-boundary]]。

### ADR-028: GPT-5.6 使用 Codex 原生投影，Claude 运行面保持冻结 (2026-07-23)
- **状态**：已采纳
- **上下文**：旧 `/sprint`、`/work`、`/review` 直接把为 Claude 编写的长协议、预热规则与多阶段指令投影给 Codex；同时 direct skills、plugin skills、旧 command 自动迁移 skill 与 stale plugin cache 可能形成多个可见 owner。GPT-5.6 会认真执行这些重复且高约束的协议，导致首个有效动作前反复读 skill/规则、累计输入膨胀和工具调用串行化。Claude 仍依赖原目录、命令与 hook 语义，不能用一次全局改写修复 Codex。
- **决策**：Claude 的 `user-level/commands`、`user-level/skills`、plugin `commands/skills/hooks` 与 legacy hook registry 保持冻结；Codex 改用独立的 `codex-native` phase-local skills、Codex-only hook registry 和有界 active-sprint pointer。`AGENTS.md` 不再静态嵌入 solution index，Codex-only Compound 按需读取 canonical index，并明确 `--all` 只维护 canonical index 与 Claude 的有界 projection。Codex 的 user/project `AGENTS.md` 改用最小原生模板；只有字节归一化哈希命中已知历史模板时才备份迁移，未知自定义文件必须以非成功的 preserved-custom 结果原地保留，项目模板只在显式 `-Project`/`--project` 时处理。Codex 安装只保留一个 canonical plugin owner，旧 direct/shared skill 文件原地保留并通过 `skills.config` 的完整 `SKILL.md` 路径禁用；project fallback 接管时必须事务性移除其自身路径的旧 managed exclusion，且不得跟随 symlink/junction 逃逸项目根。安装包不携带 legacy `commands/`，避免 Codex 自动生成 migrated-command-skills；用户明确执行安装时才通过官方 plugin CLI 刷新 canonical cache，并用 fresh prompt inventory 验证真实可见面。日常 runtime doctor 只自动修复可做哈希/CAS 验证的 `config.toml`，plugin owner 的 add/remove 一律输出完整原始指纹和候选命令后交由人工执行。
- **原因**：运行时投影能在不改变 Claude 行为的前提下减少 GPT-5.6 的协议歧义、重复 owner 和前置上下文；原地禁用与备份/指纹校验比移动或删除用户文件更可恢复。active pointer 与阶段内渐进加载把上下文成本绑定到当前工作，而不是完整 sprint 生命周期。
- **备选**：直接缩短 Claude 共用命令；删除用户级重复 skills；仅降低 GPT-5.6 reasoning effort；新增一层 provider router。前两项会破坏 Claude 或用户资产，第三项不能解决重复 owner/协议冲突，第四项增加不必要的调度状态与故障面。
- **影响**：Codex 与 Claude 的生成物必须分别校验；Claude 冻结面用确定性文件指纹守门。Codex plugin build 是离线 source projection，active runtime 只能读取 installer cache；build 必须在所有目标首次写入前完成 lexical、`lstat`、`realpath` 与 symlink/junction 检查，使用不会抢占存活 PID 的跨进程锁、全量 staging、私有 claim + create-if-absent、依赖先于入口发布和事务级回滚，不能先清空可见目录。首个 live mutation 前必须 fsync 持久 recovery manifest；每个 temp copy、parent create、claim、publish 前后都要有可判定的状态，hard crash 或不完整 manifest 的下一次 build 必须通过 `--recover` 恢复已证明状态或 fail-closed。回滚失败必须保留唯一备份与证据，不能覆盖并发外部写入，也不得宣称跨文件 live-reader 原子性。Codex 热路径只保留有界 SessionStart pointer 读取和 write-only PreToolUse guard；同步 `UserPromptSubmit` 全库召回、观察型 PostToolUse 与 legacy Stop evaluator 不进入 Codex 投影，学习改由显式 Compound phase 完成。active pointer、plan 与 resume/goal/Figma 引用都必须按需加载并限制文件大小/真实路径。安装事务必须保存 target、marketplace、cache 的真实字节快照并在每个阶段验证所有权；回滚使用 descriptor-first 的持久 plan，stage/claim/publish 后即使进程退出也只能从已绑定的字节和路径续跑，stale `preparing`、缺失初始 manifest 与非终态中断通过显式 `reconcile` 处理。lock release 只能 claim 自己的 token/原始字节，出现 replacement lock 时保留双方证据而不能删除 replacement。marketplace 与 JSON assets 使用 manifest-bound raw hash、私有 claim 和 no-clobber publish。因官方 CLI 没有 owner/source/version CAS，CLI 改变 owner/cache 前仍可真实回滚，确认越过非 CAS 提交边界后则持久化 `recovery-required`、保留 installer-owned 状态并允许幂等重跑，绝不虚假声称已恢复，也绝不自动执行逆向 add/remove；未知或并发漂移、锁释放失败继续保留证据并以非成功 disposition fail-closed。doctor 的 config 修复必须先有 verifier、独占备份、no-replace publish 和最终读回，owner 变更永不自动执行。默认不启用 caveman；模型或 reasoning effort 调整必须先通过至少 6 组同 task spec、同 Codex/service/sandbox/repo/tool/plugin/hook identity 的 canary 配对，同时满足任务成功、质量、错误、工具调用、TTFA、总时延与 token 预算；缺字段、重复 pairing identity 或非同配对样本时不得宣称性能提升。
- **复审门禁**：Claude 冻结面使用版本化基线文件绑定 fingerprint schema、精确路径集合、文件数、总字节、SHA-256 与空 warnings；Codex SessionStart 只验证并解析 pointer 本身，不打开 plan，只有当前用户显式请求 sprint/resume/continue 才允许按需读计划。PreToolUse matcher 与实现必须覆盖同一组精确写工具别名，不用 substring 猜测。canary 的候选必须至少改变 model 或 reasoning effort 一项，零变化对照无效。
- **文档投影**：即使不在 Sprint 热路径，含 provider runtime 语义的 memory、continuous-learning 与 caveman skills 也必须有 Codex-native 覆盖，并由包验证器拒绝 Claude legacy 的 SessionStart 自动注入/激活声明；README 必须明确六个薄 `/command` 兼容入口与 `$skill` 原生入口的边界。

### ADR-027: Secret redaction 扩覆盖，不默认升 pre-commit gate (2026-07-01)
- **状态**：已采纳
- **上下文**：Hook observations、Memory v5、skill trace/eval case 都会持久化用户输入或工具输出摘要。仅 `<private>` 标签脱敏不足以覆盖常见 provider token；但把 secret scan 直接接入 pre-commit 会把误报变成提交阻断。
- **决策**：`scripts/lib/redaction.js` 作为 durable redaction 共享入口，覆盖 GitLab PAT、HuggingFace、npm、DigitalOcean、Bearer、OpenAI/AWS、GCP service-account JSON 字段、generic secret assignment 和长 base64 blob；`scripts/lib/memory-v5.js` 复用该入口。`scripts/secret-scan-on-demand.js` 同步扩展 pattern pack，但继续保持 on-demand，不默认接 `pre-commit-check.js` 强门禁。
- **原因**：持久化链路需要纵深防御；on-demand scanner 可以 dogfood 低误报率。pre-commit enforcement 只有在真实命中或充分低 FP 证据后再评估，符合 measure-before-enforce。
- **备选**：只扩 scanner 不扩 durable redaction；或直接把 scanner 接入 pre-commit。前者保护不了 observations/memory 输出，后者容易因测试 fixture/文档示例误报阻断开发。
- **影响**：新增持久化输出时优先复用 `redactSensitiveText`/`stripPrivateTags`；新增 secret pattern 时必须同时补 scanner 输出脱敏测试和 durable redaction 测试。plugin 投影由 build 生成，不手改。

### ADR-026: moai-adk eval 的 B1（语义 doc↔code↔plan 审计）落地为 `/review` 条件触发 walkthrough（LLM measure lens），不下沉 pre-commit enforcement (2026-06-15)
- **状态**：已采纳（已实施）
- **上下文**：moai-adk sibling-eval（[[2026-06-15-moai-adk-eval]]）11 候选全 reject，但 completeness critic 对抗核验挖出 1 个**未 score 的真漏 B1**：moai 的 `sync-auditor`/`plan-auditor` 做语义 doc↔code↔plan 一致性审计，**正坐 TP #1 痛点 doc-drift**（[[documented-claim-vs-code-reality-drift]]，本仓库 #1 回归源）。验证：TP 的 `knowledge-drift.js`（[[ADR-023]]）pre-commit 只查行号引用**文件存在性**，**无语义层**（测不出"doc 声称 X 已修、code 实际没改"）；`feedback_drift_fix_requires_full_claim_grep` 这条「Review 阶段全仓 grep claim」此前**只是 memory 纪律、未 wire 进 /review 协议**。本次 eval 自身就产出两个 drift 实例（draft C1 "TP 没 EARS" 实则有 EARS-lite；对抗 agent 反向把 sprint.md 项目模式误判为 TP enforcement）——双向 drift 都需机制兜底。用户指令"直接实施 B1"。
- **决策**：B1 落地为 `user-level/commands/review.md` 的 **「Doc↔Code 一致性 Walkthrough」条件触发段**（与既有 Gap Detection Walkthrough 同构），内容：(1) 触发条件 = diff 含 `*.md` 代码状态断言 / 同改 docs+code / plan-solution status→completed-implemented-reviewed；(2) 动作 = 主 LLM 对每条断言 grep/read 被断言代码做语义一致性 verify，输出 walkthrough 表，不一致 ≥P1；(3) **双向校验**（doc 高估 code + 断言缺失前未 grep）；(4) **measure-not-enforce**：是 surface+flag review lens，**明确不下沉 pre-commit**。经 propagate+build 同步 4 副本（Codex parity，[[ADR-024]]）。
- **原因**：(1) 语义 doc↔code 一致性是 **LLM 判断**，无 exit code、hook 看不到——属 [[ADR-017]]「语义信号不可确定性 hook 化」边界，强行做 pre-commit 门会误判（正如本 eval 对抗 agent 把项目模式误当 TP enforcement，确定性 grep 更会 FP）；(2) measure-before-enforce（[[ADR-022]]）：先以 review lens 在真实 review 中量化 doc-drift 命中率，再议是否把可确定性化的子集下沉（[[ADR-013]]），而非未证价值先上 enforcement；(3) 轻量优先（[[ADR-011]] #3）：纯 markdown review 协议加法，零新 infra（拒了 moai 的 Go evaluator agent 实现，只借机制形状）；(4) 把已有纪律 memory（`feedback_drift_fix_requires_full_claim_grep`）升为协议步骤，符合 mechanism-over-discipline 的**测量层**版本（未到 enforcement 层）。
- **备选**：(a) 下沉 pre-commit 做语义 claim 校验——撞 [[ADR-017]] 边界（语义不可确定性判定）+ 未证价值（measure-before-enforce），否决；(b) 扩 `knowledge-drift.js` 加语义比对——同 (a) 不可确定性化，且 pre-commit 是开发期 git hook 不该跑 LLM，否决；(c) 新增第 7 review 视角（spawn 独立 reviewer）——过重，walkthrough（主 LLM 自查步骤）已够轻且与 Gap Detection 同构，否决；(d) 维持 backlog 不实施——用户显式"直接实施"，且坐 #1 痛点价值明确，否决。
- **影响**：(1) `/review`（及 `/sprint` Phase 4 经 /review）今后对触及 docs/plan-status 的变更自动跑 doc↔code 一致性 walkthrough，doc-drift 多一道 review 兜底；(2) 这是 [[ADR-017]] 边界的又一落点——「能确定性 hook 的（文件存在性）下沉 pre-commit（[[ADR-023]]）；语义的（claim 一致性）留 LLM review lens」分层明确；(3) 若该 lens 在实践中证明高频命中且部分可确定性化，再按 [[ADR-013]] 评估下沉子集（measure-before-enforce 的标准路径）；(4) sibling-eval 的 completeness critic 首次产出**已实施**的 adapt（前 5 次 eval 多为 0 借鉴或 deferred），印证对抗核验 + 查漏 critic 的价值（[[feedback_single_pass_eval_lenient_vs_adversarial]]）。
- **来源**：`docs/solutions/2026-06-15-moai-adk-eval.md` B1 + §7，completeness critic 核验。

### ADR-025: adapt#2 `/instinct-mine` 经 T5 spike 自我否决——去重 gate 工作正常但 0/17 net-new 候选通过对抗核验；根因是 doc-saturated repo，冻结设计、触发条件=thin-doc repo 重 spike (2026-06-05)
- **状态**：已采纳（决策内容 = 冻结特性，不并入）
- **上下文**：ECC-eval（[[2026-06-05-ecc-eval]]）仅有的 2 个 adapt 之一 = lean `/instinct-mine`（一次性从 repo 约定挖 instinct 填充沉睡 domain，针对 P0d「instinct domain 多样性低」）。`docs/plans/2026-06-05-ecc-adapts.md` 把它 gated 为 **spike-first**（[[feedback_unproven_protocol_rollback_before_enforcement]]）：施工前先 T5 手跑一次，验证 T7 去重 gate 能挡住已成文约定、且 T8 注入/evolve 护栏不靠误读 `>=0.5` 阈值。本次执行该 spike（4 phase workflow：枚举 mineable 候选 → 去重 gate 干跑 → 对抗核验每个 net-new survivor → 综合裁决；23 agents）。
- **决策**：**冻结 `/instinct-mine`（adapt#2）设计，不推进 T6-T9，不把任何挖出的候选并入 instinct pipeline**。记录 5 点结论：(1) 去重 gate（T7）实测工作正常；(2) 对抗核验后 0/17 net-new 通过 keep；(3) 根因 = 本 repo 文档基近饱和；(4) 任何未来 revival 的 guard 设计 = **both**（`<0.5` confidence block + `source:"repo-curation"` 字段过滤，二者缺一不可）；(5) 显式 deferral——revival 前必须在 thin-doc product repo 重做 spike。
- **原因**：(1) 40 候选 → 去重 tally `{total 39, redundant 22, net_new 17}`，`gate_works=true`——去重 gate 正确剔除了显然成文的一半，**特性不是因为 gate 坏了而失败**；(2) 17 个 net-new 经对抗核验 keep=0：9 个判 metric-gaming（仅为让 demand-side telemetry 的 domain 多样性好看）、6 个 dormant-prone（挖了没人碰）、2 个 marginal；(3) 根因是 TP 本身是「自进化工程系统」这一**文档即交付物**的 meta-tooling repo——约定密集成文于**三层每会话注入的上下文**（全局 `CLAUDE.md`+`rules/`、项目 `CLAUDE.md`+`.claude/rules/` 含 23 条 ADR + ~25 条 gotchas、~30 个 `feedback_*`/`user_*` memory），enforcement / memory-telemetry / agent-loop-skill domain 近饱和；(4) `inject-context.js` 本身不 surface rules/CLAUDE.md（`inject_surfaces_rules=false`），但 host runtime 已每会话注入它们——把约定挖成 instinct 只是经第二通道再注入一份拷贝，**零行为增量**；(5) measure-before-enforce（[[ADR-022]]）：实测此处零验证收益 → 不发任何东西，符合 lightweight-first。
- **备选**：(a) `proceed-to-T6-T9`——需 >0 真 net-new 填沉睡 domain 且有 injection 之外价值，核验找到 0，否决；(b) `proceed-narrowed`（仅挖 survivor 子集 + 严格 source-gate）——需 >0 survivor 有 real value，核验 keep=0，否决；(c) 直接弃用不记录——违反 anti-rediscovery（未来 cycle 会重提同特性、重跑同一昂贵 spike），故必须 ADR 记录，正是 [[documented-claim-vs-code-reality-drift]] 关切的反面；(d) 丢弃 ECC 的 Python daemon + Haiku + 1826 行 instinct-cli + auto-promote——在 eval 阶段已因违反 lightweight-first + parity 否决，本 ADR 不重议。
- **影响**：(1) **sample bias 警告**——`0-survivor` 是 repo-specific 结论（doc-saturated meta-tooling repo），**不是「机制无价值」的普适裁决**；`/instinct-mine` 在文档稀薄的普通 product repo 上可能有真价值，revival 前必须先在那类 repo 重 spike；(2) 任何 revival 的 guard 必须是 both——`<0.5` confidence block 是必要但**不充分**（`sub_0_5_blocks_injection=true` 但 `source_gate_needed=true`：0.50 边界 + `/evolve` 可能升权），必须叠加 source 字段过滤直到 session-confirmed；(3) spike 暴露一个**真实但 mine 没命中的 doc gap**——`api-conventions.md` / `performance.md` / `testing-patterns.md` 是 header-only 空模板，gap 真实但 `/instinct-mine` 没挖出可填的，故该 gap 另行处理（不靠 mine）；(4) 今后任何「挖掘/聚合类知识通道」提案，先问「本 repo 的目标知识是否已在 session-injected 层成文」——若是则 dedup 后多半零 yield，spike-first 是正确 gate。
- **来源**：`docs/plans/2026-06-05-ecc-adapts.md`（adapt#2 T5 spike 结果），`docs/solutions/2026-06-05-ecc-eval.md`（上游评估）。

### ADR-024: 全局 methodology/preference 规则的 Codex parity 落点是「propagate 的 command/skill」，user-level/CLAUDE.md 只是 Claude 侧摘要（Codex 不读它） (2026-06-01)
- **状态**：已采纳
- **上下文**：缺陷 D（[[2026-06-01-secondary-defects-roadmap]] P4）加「规划深度自适应」元规则，roadmap 初稿假设"放 user-level/CLAUDE.md 或 rules/ 一段即可（零代码）"。[[ADR-012]] 勘察推翻：install.ps1 / install.sh 只把 user-level/CLAUDE.md 装到 `~/.claude/CLAUDE.md`（Claude 全局），**Codex 根本不读它**；user-level/rules/ 同理（只装 `~/.claude/rules/`）。根 AGENTS.md 是项目模板（`[项目名称]` 占位）+ sync-solution-index 写「解决方案索引」块，**非方法论镜像**。换言之 user-level/CLAUDE.md-only 的规则对 Codex 不可见 = 违反 [[ADR-011]] multi-runtime parity。佐证：现有 `测试规则` 的 Codex parity 不是靠 CLAUDE.md，而是靠 `.codex/skills/test-strategy`（skill 携带同等内容）。
- **决策**：全局 methodology/preference 规则若要双运行时 parity，**规则内容必须落在 propagate 到 Codex 的 command/skill**（`propagate-command-changes.js` 列表 + `build-codex-plugin.js`），user-level/CLAUDE.md 只放 Claude 侧摘要/指针。D 落地：完整档位矩阵进 user-level/CLAUDE.md（Claude 方法论摘要，紧邻 `测试规则`）+ 自包含精简版进 user-level/commands/plan.md（→ `.codex/commands/plan.md` + plugin skill = Codex 可读），与 `测试规则`「CLAUDE.md 摘要 + skill/command 详情」模型同构。
- **原因**：(1) Codex 运行时不读 `~/.claude/CLAUDE.md`，这是 install 映射的硬事实，不是约定——靠"记得也放 Codex"会漏（roadmap 初稿就漏了）；(2) 与 `测试规则` 既有 parity 模型同构，降认知成本；(3) markdown 受控重复（摘要 vs 详版分工，非逐字复制）drift 风险低于代码。
- **备选**：(a) 只放 user-level/CLAUDE.md——Codex parity 缺口，违反 [[ADR-011]]，否决；(b) 塞根 AGENTS.md——它是项目模板非方法论镜像，语义错位，否决；(c) 新建 user-level/AGENTS.md 全局 Codex 方法论文件——install 无此映射，需改安装器 + 双份全量方法论维护，重，YAGNI 否决（既有 skill/command 路径已够）。
- **影响**：(1) 今后加任何"全局开发偏好/方法论规则"先问"Codex 读得到吗"——只放 user-level/CLAUDE.md 必留 parity 缺口，内容须落 propagate 命令/skill；(2) 这是 [[ADR-011]] parity 在 **methodology-rule 文本**维度的具体落点（此前 ADR 多讲 hook/lib/script parity，本条补"规则文本"parity）；(3) user-level/CLAUDE.md 定位明确为"Claude 侧方法论摘要"，不是双运行时 single-source。
- **来源**：`docs/plans/2026-06-01-planning-depth-rule.md`，`docs/solutions/2026-06-01-planning-depth-rule.md`。

### ADR-023: 知识层 drift 检测下沉 pre-commit——block 档收窄到「带行号 + 源码前缀」(dogfood 40→0 FP)；无行号/运行时/符号引用确定性不可判故 skip/warn (2026-06-01)
- **状态**：已采纳
- **上下文**：缺陷 E（[[2026-06-01-secondary-defects-roadmap]] P1）要把"文档引用 vs 代码现实漂移"（本仓库 #1 回归源 [[documented-claim-vs-code-reality-drift]]）从 rules/solutions/ADR 的 append-only 零校验，下沉为 pre-commit enforcement（[[ADR-013]] mechanism-over-discipline 延续）。设计初稿假设"校验文档里路径引用所指文件是否存在"。[[ADR-013]] §B dogfood 探针在 **plan 阶段**推翻 naive 方案：扫现有 42 个 rules/solutions/ADR，naive「带目录路径存在性」would-block **40/42**——三类合法引用被误判：(a) 正则 `js` 在 `json` 前匹配截断（`settings.json`→`settings.js`）；(b) 文档引用**假设/未来文件**（`sprint-goal.js` 是 [[ADR-021]] deferred、`providers/claude.js` 是"如果有人加"假设例）；(c) **运行时路径**（`.claude/persona.md` 是安装位置，repo 内在 `user-level/`）。
- **决策**：(1) block 档收窄到**「带行号(`:NN`) + 源码前缀(scripts/docs/plugins/user-level) + 文件不存在」**——作者标行号 + 源码目录 = 明确指向 repo 内具体代码位置（强 drift 信号），dogfood 探针 v2 证明此集现有 **0 FP**，故**无需 grandfather**（区别于 [[ADR-012]] plan lint 的 filename-date grandfather）；(2) 行号**值绝不校验**（必随编辑漂移，校验=持续 FP）——只校验文件存在；(3) 裸文件名带行号 → glob basename（≥1 匹配=ok，0=warn **不阻塞**，不要求唯一：`pipeline.js` 有 plugin 副本属正常）；(4) `...` 简写 / `*` / 运行时前缀(.claude//.codex/) / **无行号路径引用** → skip（确定性不可判，宁可 FN 不可 FP）；(5) inline-code 符号存在性校验 **deferred**（grep FP 高，匹配注释/通用词）；(6) 纯函数 lib（`knowledge-drift.js`）+ checker IO 分离（`git ls-files` 建 known 索引传入），**不进 plugin**（pre-commit 是开发期 git hook，不在 `copyUtilityScripts`，无 [[ADR-020]] parity 负担）。
- **原因**：(1) enforcement 的 FP 必须靠**真实语料 dogfood** 压制而非智能猜测（[[ADR-013]] §B：naive 方案 FP 率 95%，收窄后 0%——第三次成功应用该协议）；(2) 文档天然合法引用未来/假设/运行时文件，"路径存在性"**不是确定性可判信号**——只有"带行号 + 源码前缀"才是作者对 repo 现状的确定性断言；(3) **FN-over-FP 原则**（[[ADR-013]] §B）：漏检（裸名多副本、无行号引用）比误拒合法 commit 安全，因误拒催生 `--no-verify` 习惯导致 enforcement 死亡（[[feedback_enforcement_dead_on_arrival_82pct]]）；(4) lib/checker IO 分离便于纯函数单测 + 固化 dogfood gate 防回归。
- **备选**：(a) 全路径存在性校验——dogfood 40 FP，否决；(b) 校验行号值——漂移持续 FP，否决；(c) 符号 grep 校验——FP 高，deferred；(d) filename-date grandfather——rules 无 date 前缀无法 grandfather，且收窄后 0 FP 本就无需，否决；(e) 进 plugin parity——pre-commit 非 runtime，无需。
- **影响**：(1) pre-commit-check 新增第 7 个 checker（继 [[ADR-013]] 的 checkPropagateSync 等 6 个），引入 pre-commit **首个非阻塞 warn 档**（block 计入 exit 1、warn 总打印但 exit 0）；(2) 今后给 knowledge 层加 enforcement 先问"这个信号确定性可判吗"——路径存在性只在"带行号 + 源码前缀"子集可判，这是 [[ADR-016]]/[[ADR-017]]/[[ADR-021]]「确定性边界」系列的知识层落点；(3) dogfood gate 固化于 `test-knowledge-drift.js`（断言现有 block=0 防误拒回归）；(4) 缺陷 E（roadmap P1）done，B/C/D 仍 planned。
- **来源**：`docs/plans/2026-06-01-knowledge-drift-checker.md`，[[2026-06-01-secondary-defects-roadmap]]。

### ADR-022: agentic coding 趋势下最大缺陷是"纪律+记忆寄生于模型自觉"；分 A1（启发式 demand-side telemetry 可测）/ A2（语义遵守 hook 不可测，接受）两层，measure-before-enforce (2026-06-01)
- **状态**：已采纳
- **上下文**：`docs/plans/2026-06-01-architecture-defect-analysis.md` 分析"当前架构针对 vibe/agentic coding 最大缺陷"。结论缺陷 A：think→plan→work→review→compound 全是 model-driven markdown 协议（[[ADR-021]] 已证 `/sprint` 无宿主进程），知识层产出（instinct/rules/memory）靠 SessionStart 被动注入 12KB（`inject-context.js:28` `CONTEXT_BUDGET_CHARS`），"沉淀→被读→被遵守→改变行为"每环无进程级强制。实测铁证：现有 recall telemetry 的 `hit_rate = indexed_entries / total_entries`（`test-memory-recall-telemetry.js:77`）是**供给侧覆盖率**（塞了多少进索引），完全无需求侧信号（注入的知识有没有被用）。agentic 三趋势（更长自主循环 / 更频繁 /compact / 更多并行 subagent）精确侵蚀这条链路。次级缺陷 B（被动注入 vs 主动检索）/ C（同源验证盲区）/ D（80/20 规划遇执行趋近免费）/ E（知识抗腐化弱）见 plan。
- **决策**：(1) 缺陷 A 分两层处置——**A1 可测外围**（供给有统计、需求无统计）用启发式 demand-side telemetry 缓解：SessionStart 写 `injected manifest`（注入的 instinct domain 集合）→ Stop 读 manifest + 本会话 observations 经**宽松** `inferSessionDomains` 推断触及 domain → 交集算 `usage_rate` + `dormant_domains`（注入了但没碰到 = 退化核心信号）；**A2 不可消除内核**（模型是否"语义遵守"注入纪律）是语义判断、无 exit code、hook 看不到（[[ADR-017]] 边界）→ 显式接受为 model-driven + 4 不可妥协（[[ADR-011]]）固有代价，写入 ADR 停止假装能修。(2) **纯 measure，零 enforcement**（守 [[ADR-013]]/[[ADR-021]]/[[feedback_unproven_protocol_rollback_before_enforcement]]：先量化价值再决定下沉）。(3) 信号**强制接入消费点**防 dead-on-arrival（[[feedback_enforcement_dead_on_arrival_82pct]]）：cost summary 高频（SessionStart 附 prior-session 行）+ `/review-learnings --recall` 低频全量。(4) demand-side 与供给侧 `memory-recall.jsonl` **分离**（独立 `telemetry/recall-usage.jsonl`，Stop 写，避免污染供给侧聚合）。
- **原因**：(1) 语义遵守确定性化是 [[ADR-016]]/[[ADR-017]] 边界的延伸——能 hook 自动派生的是"工具调用 + 启发式 domain"，"模型有没有真按本能行动"必须语义判断、强行 hook 化产生噪声；(2) measure-before-enforce 是 [[ADR-013]] mechanism-over-discipline 的**前提**（无数据的 enforcement 是盲下沉）；(3) `inferSessionDomains` 宽松（宁可多算碰到、少误报沉睡）保证 dormant 假阳性方向安全；(4) 复用现有 telemetry 写入 + 脱敏（`redaction.js` `stripPrivateTags`）设施（[[reuse-existing-infra-before-building-new]]）。
- **备选**：(a) 给 sprint 加进程级强制让模型必遵守——无宿主进程做不到（[[ADR-021]] 已定论）且撞轻量；(b) 精确匹配每条 instinct 是否被语义遵守——[[ADR-017]] 边界不可达；(c) 直接基于 dormant 自动裁剪本能——未证价值就上 enforcement，撞 [[feedback_enforcement_dead_on_arrival_82pct]]，列为 deferred（证价值后再做）；(d) demand-side 混入 `memory-recall.jsonl`——污染供给侧聚合，否决。
- **影响**：(1) demand-side telemetry 是 A1 缓解，A2 是已接受的架构张力——今后讨论"知识有没有被用"先看 `recall-usage.jsonl`，讨论"模型有没有遵守"承认不可确定性测；(2) 基于 dormant 信号的裁剪 enforcement 是 **deferred**（证价值后下沉，守 measure-before-enforce）；(3) `recall-usage.js` 是 hook lib（被 inject/evaluate require → 进 `hooks/lib` + plugin 副本，经 `copyHookLibs` glob 自动复制，[[ADR-020]] 机制，validate 闭包护栏已覆盖）；(4) **实测 finding**：本仓库 15 个注入 instinct 去重后 domain 仅 `workflow`/`code-style`（`detectPatterns` 主产 workflow/debugging domain）——instinct domain 多样性低限制 demand-side 区分度，是 A1 真实上限，但仍优于零信号。
- **来源**：`docs/plans/2026-06-01-architecture-defect-analysis.md`。

### ADR-021: model-driven markdown 协议的"确定性强制"上限由"是否存在宿主进程/可挂事件"决定；`/sprint --goal` 自主循环用 pure-prompt MVP，max-iter 硬天花板下沉为确定性 helper 条件推迟 (2026-05-29)
- **状态**：已采纳
- **上下文**：`docs/plans/2026-05-29-sprint-goal-mode.md` 给 `/sprint` 加 `--goal` 自主目标驱动循环（设目标 → think→plan→work→review→compound 重入直到达成或终止），用户 4 维控制（终止条件/自动化/范围约束/运行时），且 `确定性优先` 是不可妥协原则。Plan 阶段对抗设计 panel（pure-prompt vs deterministic-helper vs hybrid）暴露 load-bearing 事实：**`/sprint` 没有宿主进程**——phase 重入是「模型读 markdown 自选继续」，对比 `pipeline.js:472` 真实 Node `for` 循环（`maxIterations=32` 由进程强制计数）。无 hookable per-iteration 事件。推论：一个「模型必须自愿调用」的 max-iter CLI 计数器**并不比 prose 更被强制**，只是把信任从「数对」挪到「记得调用」（adversary 自标 helper 有 HIGH 级 voluntary-call gap）。同时 `确定性优先` 与 [[feedback_unproven_protocol_rollback_before_enforcement]]（2026-05-22 预热协议 rollback 活案例）在此真冲突——后者要求未证协议先证价值再下沉 enforcement。
- **决策**：(1) `--goal` 用 **pure-prompt 协议 MVP** 实现（零代码，与 `--auto`/`--caveman`「协议 + auto-mode.md 引用、无 backing code」同构）；确定性靠"frontmatter 持久 `goal_iteration` + 每轮强制重读磁盘（不信 /compact 后对话记忆）+ 强制打印 check 行（跳过在 transcript 可见）+ 低默认 max-iter=3 + auto-mode 迭代级强制 gate"多层，**明文声明这是协议层可达上限、非进程级硬计数**；(2) 终止优先级确定性压倒语义：`--until` exit0 / `iteration>=max-iter` 硬停，LLM 达成自评仅 advisory（可提前停、不可越天花板）；(3) `--goal` 单用**不开自主**，自主须显式 `--goal --auto`（守 [[feedback_no_auto_default]]），helper 即便将来落地也 inert until --auto；(4) max-iter 下沉为 `scripts/sprint-goal.js` 确定性 helper（lib+CLI，蓝图冻结于 plan 附录 A）**条件推迟**——仅当 `--goal --auto` 被证明高频且有价值再做；(5) `--runtime both` 跨运行时委托 agent-loop，本版本仅文档化（agent-loop 无 goal-budget 可承接，需另设计 seam）。
- **原因**：(1) 确定性的可达性受架构决定——有宿主进程/hookable 事件才能真强制（[[ADR-016]] skill-publish guard 守的是产生 git commit 的动作，有确定性触发点；本特性的循环边界是模型自选重入，无此触发点），对无触发点的环节堆 CLI 是"guarding the unguardable"；(2) `--goal` 是未证特性，helper 的边际确定性真实但小（voluntary-call gap），代价是 [[ADR-020]] 全链 + 3 档负样本 + parity 表面——[[feedback_unproven_protocol_rollback_before_enforcement]] + [[ADR-013]] 谨慎要求先证价值；(3) pure-prompt 干净可撤（git revert 几个 md），与既有 flag 机制同构，认知成本低。
- **备选**：(a) hybrid（仅 --auto 路径加最小 helper）——adversary 推荐，但 voluntary-call gap 使其也非真强制，且给未证特性引入 ADR-020 全链，否决（条件推迟保留为 follow-up）；(b) full helper 永远走 CLI——adversary 标默认人工 gate 路径 over-engineering（人工已是天花板），否决；(c) 纯 LLM 终止判定无 max-iter 兜底——失控风险，违反确定性优先，否决。
- **影响**：(1) 今后给 **model-driven 子系统**（markdown 命令/skill 协议）设计"确定性 enforcement"前，先问「有没有宿主进程 / hookable 事件可挂」——无则确定性上限是"协议 + 持久化 + 可见打印"，别堆模型必须自愿调用的 CLI 假装强制；这是 [[ADR-016]]/[[ADR-017]]「语义 vs 确定性边界」的**第三轴**（前两轴：能否 hook 自动派生、是否语义判断；本轴：是否有强制触发点）；(2) `--goal` 的 helper 落地是"证明价值后下沉 mechanism"的 backlog（plan frontmatter `deferred`，deadline 2026-08-29），附录 A 蓝图已冻结避免重新勘察；(3) 未来 sprint 与 `--goal` 循环交互时，max-iter 是协议天花板不是进程保证，审查需确认 frontmatter 重读 + 打印 check 行未被省略；(4) `--runtime both` 是 deferred，agent-loop 未改。
- **来源**：`docs/plans/2026-05-29-sprint-goal-mode.md`（Plan 阶段对抗设计 panel + 选型决策），`docs/solutions/2026-05-29-sprint-goal-mode.md`。

### ADR-020: plugin 副本的 lib 解析按"消费方所在目录"分别填充，utility 脚本的 `scripts/lib` 与 hook 的 `hooks/lib` 是独立解析路径 (2026-05-29)
- **状态**：已采纳
- **上下文**：[[2026-05-28-two-layer-architecture-enhancement]] 实现完整性审计发现 A3/B1/B2/B3 的 `parity ✓` 不准确。Codex plugin 的 4 个 utility 脚本（A3 改动的既有 `agent-orchestrator.js` + B1/B2/B3 新增的 `skill-traces.js` / `skill-eval-cases.js` / `skill-eval-results.js`）在 plugin 副本里运行时全部 `Cannot find module './lib/...'`。根因：Node 的 `require('./lib/x')` 相对**脚本文件自身**解析——hook 脚本在 `plugins/.../hooks/`，解析到 `hooks/lib`（由 `copyHooks` 调 `copyHookLibs(hooks)` 填）；utility 脚本在 `plugins/.../scripts/`，解析到 `scripts/lib`，但 `copyUtilityScripts` 此前只复制顶层脚本 + `copyAgentOrchestratorSubmodules`（`scripts/agent-orchestrator/` 子目录），**从不填 `scripts/lib`**。A3 给 agent-orchestrator 引入**首个** `./lib` 依赖（此前整条闭包零 `./lib`、全部已复制）是 P0 回归点。ADR-016/017/018/019 都把传播机制写成「lib 经 `copyHookLibs` glob 自动复制」——**本条勘误该假设**：copyHookLibs 的目标参数是消费方目录，只被 hooks/mcp 调用过，对 scripts 下的消费方无效。
- **决策**：(1) plugin lib 按"哪个目录下的脚本 `require('./lib')`"分别填充——`copyUtilityScripts` 末尾追加 `copyHookLibs(path.join(pluginRoot,'scripts'))`，让 `scripts/lib` 与 `hooks/lib`、`mcp/lib` 平级各持一份（复用同一 `copyHookLibs`，glob 全量 raw 复制）；(2) `validate-codex-plugin.js` 对 utility 脚本（agent-orchestrator + 3 个 skill CLI）加 `validateLocalRequireClosure` 护栏，与既有 hook 闭包校验同源（[[ADR-013]] mechanism-over-discipline：把"记得填 scripts/lib"下沉为 validator 拒绝），含删 lib 跑 validate 必 fail 的 break-impl 负样本（[[feedback_negative_sample_3_archs]]）。
- **原因**：(1) `require('./lib')` 的解析锚点是文件位置而非进程 cwd，所以每个放 utility 脚本的目录都必须各持一份 lib，不能指望 hooks/lib 覆盖；(2) sha256 sync（pre-commit）只比对源↔副本字节、查不出"副本是忠实拷贝但缺传递依赖"，测试只跑 root `scripts/`（有 lib）从不跑 plugin 副本——两道现有防线对这类缺失结构性失效，必须靠 require 闭包校验补；(3) 复用 `copyHookLibs` 而非新建复制逻辑（[[reuse-existing-infra-before-building-new]]）。
- **备选**：(a) 把 utility 脚本的 `require('./lib/x')` 改写成指向 `../hooks/lib`——跨目录耦合且脆，否决；(b) 继续靠 ADR 文字提醒「记得同步 build」——正是 [[ADR-013]] 批判的纪律层，已实证失效（4 个 ADR 都写错假设仍漏）；(c) 把 lib 收敛成单一 plugin 顶层目录 + 全脚本改 require 路径——改动面大、破坏 root↔plugin 路径 parity，否决。
- **影响**：(1) 今后任何被 `copyUtilityScripts` 复制的 `scripts/` 脚本新增 `require('./lib/*')`，由 validator 闭包护栏自动守护，无需人工记忆；(2) ADR-016/017/018/019「lib 经 copyHookLibs glob 自动复制」表述据本条勘误——机制是"按消费方目录分别 `copyHookLibs(<dir>)`"，hooks/mcp/scripts 三处独立；(3) plugin `scripts/lib/` 成为 git-tracked 派生产物（12 文件），由 build 生成；(4) 该 gotcha 进 [[debugging-gotchas]] HIGH 段。
- **来源**：`docs/plans/2026-05-28-two-layer-architecture-enhancement.md` 2026-05-29 审计修正条目；[[documented-claim-vs-code-reality-drift]]。

### ADR-019: skill eval case 的护城河靠 provenance 确定性写入 gate，traces/cases/results 在 skill-evals 下同构 (2026-05-28)
- **状态**：已采纳
- **上下文**：[[2026-05-28-two-layer-architecture-enhancement]] §B2 要从真实使用 trace 半自动转 skill eval case，护城河目标是 eval case 来自真实 trace 而非 skill 自产（避免"自己出题给自己考"）。设计文档假设数据源是「signal jsonl 里 corrections」、复用 `skill-evals/{name}/`。[[ADR-012]] 勘察推翻两个数据源假设：(1) signal record（`scripts/lib/skill-signals.js`）只有 `{skill, calls, source, session_id, project}`，无 corrections/真实输入——B1 已把含 `input_excerpt/correction_diff` 的 trace 移到独立 `skill-traces/{name}.jsonl`（[[ADR-017]]），B2 真实数据源是 skill-traces 不是 signal jsonl；(2) eval **case** 此前无结构化格式（只是 skill-eval.md 描述的 LLM 非结构化用例），与 [[ADR-016]] 当时「eval 结果无格式得先补」是同类前置缺口。
- **决策**：(1) 新建 `skill-evals/{name}/cases/cases.jsonl`，与 [[ADR-016]] 的 `results/results.jsonl` 平级同构（append-only / `SKILL_NAME_RE` 防路径逃逸 / 损坏行 skip + stderr marker / 双层脱敏）——traces/cases/results 构成 skill-evals 下完整数据三角；(2) 护城河靠 `addCase` 的**写入即拒绝** gate：`provenance` 必须 `trace` + `source_trace` 必须是对象（快照不可复现的真实上下文）+ `input` 非空，CLI 缺 `--from-trace` 直接 `exit 2`；(3) 所有字符串字段含嵌套 `source_trace.*` 写入前递归 `redactDeep`→`stripPrivateTags`（纵深防御，即使来源 skill-traces 已脱敏）；(4) record + list 合并为单 CLI `scripts/skill-eval-cases.js`（YAGNI）。
- **原因**：(1) 护城河隔离性（来源是否 trace）是确定性可判定的，按 [[ADR-013]] mechanism-over-discipline 应下沉为工具拒绝，而非靠"模型记得别自产"；(2) 与 results.jsonl 同构降认知成本 + 复用同套防御（[[reuse-existing-infra-before-building-new]]）；(3) trace 含真实输入，双层脱敏是隐私不可妥协项（与 [[ADR-017]] recordTrace 同纵深防御）。
- **备选**：(a) 复用 signal jsonl——无 corrections 字段，否决；(b) 靠 skill-eval.md 协议约束别自产 case——正是 [[ADR-013]] 批判的纪律层；(c) eval case 通过率自动算进 results.jsonl——涉及语义判断确定性化边界（[[ADR-017]]），超本 sprint 范围，另立。
- **影响**：(1) eval case 执行 + 评分仍是 LLM 语义判断（[[ADR-017]] 边界不变，本 sprint 只结构化 case 产物，不自动跑）；(2) 未来 skill-evals 下新增数据流沿用同构 append-only jsonl + 同套防御；(3) `skill-eval-cases.js` 进 `copyUtilityScripts` 列表（双 runtime parity），lib 经 `copyHookLibs` glob 自动复制；(4) `cases/` 子目录由 lib `mkdirSync recursive` 懒创建，install.* 无需改。
- **来源**：`docs/plans/2026-05-28-trace-to-eval.md`，`docs/solutions/2026-05-28-trace-to-eval.md`。

### ADR-018: agent-loop classic 模式的 spec 澄清用 append-only `clarifications.md` 异步通道，ruling→spec 修正复用 needs-followup 回路（不复用 pipeline contract-revision） (2026-05-28)
- **状态**：已采纳
- **上下文**：[[2026-05-28-two-layer-architecture-enhancement]] §A3 要给 frozen spec 加 implementer→spec-writer 澄清通道，假设「复用现有 contract-revision（问题 13 accept-revision）」。[[ADR-012]] 勘察推翻：contract-revision/accept-revision/reject-revision 只在 pipeline 模式（`scripts/agent-orchestrator/pipeline.js` 的 contract-conflict 状态机）；classic 线性流（freeze→implement→review→resume）没有该机制，其「修正 spec」等价回路是 review→`needs-followup`→resume re-implement（`runResume`）。同时 handoff schema strict（`additionalProperties:false`）、orchestrator artifact 全是覆盖式 `writeText`/`writeJson` 无 append 助手。
- **决策**：(1) frozen spec 旁加 append-only `clarifications.md`（新 lib `scripts/lib/clarifications.js`，`fs.appendFileSync`，section 化 markdown + frontmatter，自动派生 `clr-NNN` id）；(2) implementer 经 handoff `clarifications[]` 提问（**不阻塞**，记假设继续实现），orchestrator append 进文件；(3) review provider 兼任 spec-writer，经 `clarificationRulings[]` 逐条裁决（decision ∈ confirm-assumption | revise-spec），append 为 ruling section；(4) **ruling=revise-spec 复用 classic 既有 needs-followup 回路**（review 同步进 findings/followUpTasks），不调用 pipeline accept-revision；(5) 所有字段写入前 `stripPrivateTags`（纵深防御）；(6) handoff/review schema 加可选字段（向后兼容，非 required），同步改对应 normalize 函数。
- **原因**：(1) append-only + 异步裁决符合 TP「批处理而非实时」+「非 runtime」定位，零双向 runtime 通道（轻量原则）；(2) classic/pipeline 是两套状态机，强搬 contract-revision 会引入跨模式耦合；(3) 复用 needs-followup 回路使「ruling 改 spec」零新状态流；(4) clarifications.md 是纯 markdown runDir artifact，schemas/ 与 scripts/lib/ 由 build glob 自动同步，双 runtime parity 天然满足。
- **备选**：(a) 把 pipeline contract-revision 搬到 classic——跨模式耦合，否决；(b) 双向 runtime 实时通道——违反轻量+非 runtime，否决；(c) 覆盖式重写 clarifications——丢历史违反审计性，否决。
- **影响**：(1) classic 模式新增 `clarifications.md` artifact 与 handoff/review schema 两个可选字段（向后兼容）；(2) 未来 classic 模式「frozen 后追加」场景统一用 append-only lib + append-only 单测（断言二次写后 `body.startsWith(priorBody)` + 字节只增）；(3) pipeline 模式不受影响（改动全在 classic 路径）；(4) 新 lib 进 `scripts/lib/` 由 `copyHookLibs` glob 自动进 plugin 副本；(5) clarification 由 LLM provider 在 handoff/review JSON 产出（语义判断，同 [[ADR-017]] 性质，无法 hook 自动派生），靠 prompt 强约束 + schema 缓解。
- **来源**：`docs/plans/2026-05-28-clarification-channel.md`，`docs/solutions/2026-05-28-clarification-channel.md`。

### ADR-017: skill 进化链的语义信号（失败/纠正）用"LLM 半自动判断 + CLI 结构化 record"捕获，不靠 hook 自动检测 (2026-05-28)
- **状态**：已采纳
- **上下文**：[[2026-05-28-two-layer-architecture-enhancement]] §B1（GEPA 内核）要 improve 基于真实失败 trace 反思。设计文档假设"扩展现有 signal jsonl 的 steps_skipped/corrections/duration 字段"。勘察推翻：`aggregateSkillSignals` record 只有 `{skill, calls, source}`——diagnose/improve.md 描述的完成率/热力图/纠正模式全是 doc drift（[[documented-claim-vs-code-reality-drift]]）。更根本：skill 一次执行"成功/失败/被纠正"是**语义判断**，无 exit code，PostToolUse hook 看不到——无法像 observe 那样确定性自动派生。
- **决策**：(1) skill 的失败/纠正 trace 用"LLM 半自动判断 + 人工 gate + CLI 结构化 record"捕获，不引入 hook 自动失败检测；(2) 数据源复用现成 observations.jsonl（已双层脱敏，含 input/output/error_signal），由 `/skill diagnose` 时 LLM 提取异常条目 → 人工确认 → `node scripts/skill-traces.js record`；(3) trace 存独立 `{baseDir}/skill-traces/{name}.jsonl`，**不混入 skill-signals 的 calls jsonl**（避免污染 `summarizeSkillSignals` 聚合）；(4) recordTrace 内部对所有字符串字段再过 `stripPrivateTags`（纵深防御，即使 observations 已脱敏）。
- **原因**：(1) 语义信号（成败/纠正）确定性化的边界——能 hook 自动派生的是"工具调用 + error_signal"（已在 observe 做），"这次 skill 用得好不好"必须 LLM 判断，强行 hook 化会产生噪声标注；(2) 复用 observations 避免新建捕获点（[[reuse-existing-infra-before-building-new]]）；(3) 独立目录保持 calls 聚合纯净 + 与 [[ADR-016]] skill-evals/ 同构（parity）；(4) trace 含真实输入，双层脱敏是隐私不可妥协项。
- **备选**：(a) hook 自动检测 skill 失败——语义判断不可确定性化，否决；(b) trace 混入 signal jsonl——污染 calls 聚合，且语义混杂；(c) 不脱敏（信 observations 已脱敏）——违反纵深防御，否决。
- **影响**：(1) 这是 [[ADR-016]] 同期确立的 skill 链 deterministic 化的**互补面**——ADR-016 管"能确定性判定的环节下沉 enforcement"，ADR-017 管"语义判定环节保持 LLM + 人工 gate，只把产物结构化"；(2) B2（trace→eval）以本 sprint 的 skill-traces 为数据源解除阻塞；(3) 未来给 LLM-only 子系统加数据捕获时，先问"这个信号是确定性可派生还是语义判断"——后者走"LLM 判断 + CLI record"，不堆 hook。
- **来源**：`docs/plans/2026-05-28-skill-trace-aware-reflection.md`，`docs/solutions/2026-05-28-skill-trace-aware-reflection.md`。

### ADR-016: skill 进化链引入首个 deterministic gate（publish 基线护栏），enforcement 入口按"动作是否产生 git commit"选址 (2026-05-28)
- **状态**：已采纳
- **上下文**：[[2026-05-28-two-layer-architecture-enhancement]] §B3（[[ADR-013]] 活案例）提议把 skill-publish 的"eval 通过率 ≥ 当前版本"从文档协议下沉为确定性 enforcement。设计文档假设"复用 `scripts/pre-commit-check.js` 模式"。实施勘察推翻两个核心假设：(1) `/skill` 明示整条进化链"无 deterministic backing code"，eval 结果只是 LLM 产出的 markdown 表格，**无结构化格式**，护栏无可读基线；(2) `pre-commit-check.js` 由 `git diff --cached` 驱动，但 publish 改的是 runtime 目录 `~/.claude/homunculus/skill-evals/{name}/`，**不产生 git commit**，永远不在 staged files——pre-commit 入口对 publish 动作结构性失效。
- **决策**：(1) 先补齐结构化 eval-result 格式 `scripts/lib/skill-eval-results.js`（`recordResult`/`readLatestTwo`/`checkRegression`，append-only `results.jsonl`），这是 enforcement 的数据前置；(2) enforcement 入口选址原则——**按"被守护的动作是否产生 git commit"决定挂 pre-commit 还是挂动作流程内的独立 guard**。publish 不产生 commit → 独立 guard CLI（`scripts/skill-eval-results.js guard <name>`，退化 `exit 2`），由 `/skill publish` 步骤 0 强制调用；(3) record + guard 合并为单 CLI（YAGNI，避免两个顶层脚本 + 两个 copyUtilityScripts 项）；(4) 沿用 [[ADR-013]] enforcement 模式：3 层 fail-open（用户可不调 / try-catch exit 0 + `[skill-guard] fail-open:` marker / node 缺失靠调用方）、派生具体修复命令、无基线放行（向后兼容当前全空的 skill-evals）。
- **原因**：(1) pre-commit 是 git-staged 驱动的 enforcement，只能守护"会进 commit 的改动"；runtime-only 副作用（写 `~/.claude/...`）必须在产生副作用的动作流程内拦截，否则 enforcement 形同虚设；(2) 给 LLM-only 子系统加首个 deterministic gate 合理——[[ADR-013]] mechanism-over-discipline 核心是"高频违反 / 影响一致性的规则下沉为工具拒绝"，退化发布正属此类；(3) 无基线放行保证 enforcement 零误拒启动（[[ADR-013]]§B 边界产物：当前 skill-evals 全空，护栏必须放行而非阻塞）。
- **备选**：(a) 挂 pre-commit-check——已证结构性失效（publish 不 commit）；(b) 继续靠 skill-publish.md 协议——正是 [[ADR-013]] 批判的"停留文档层"；(c) 引入 DB 存 eval 历史——违反轻量原则，append-only jsonl 足够。
- **影响**：(1) skill 进化链从"纯 LLM 协议"变为"LLM 协议 + 1 个 deterministic publish gate"，后续 skill 链增强（B1/B2）需注意该 gate 存在；(2) 未来任何"下沉 enforcement"提案必须先问"被守护的动作是否产生 git commit"——产生则 pre-commit，否则动作流程内 guard；(3) guard CLI 进 `copyUtilityScripts` 列表（双 runtime parity），lib 经 `copyHookLibs` glob 自动复制；(4) eval result 结构化格式确立后，B2（trace→eval）有了落地基础。
- **来源**：`docs/plans/2026-05-28-skill-publish-baseline-guard.md`，`docs/solutions/2026-05-28-skill-publish-baseline-guard.md`。

### ADR-015: Memory v5 引入 Persona 顶层独立维度（5 字段固定结构）+ 显式区分双 memory 系统 (2026-05-15)
- **状态**：已采纳
- **上下文**：TDAI sibling eval（[[2026-05-15-tencentdb-agent-memory-analysis]]）§4 借鉴点 1 提议 TP Memory v5 缺少"用户长期画像"维度——`feedback_*` / `user_*` 散落多个文件，SessionStart 每次靠模型从散链聚合，跨会话稳定性差；同时实施中发现 TP **同时有两套 memory 系统**（Claude Code auto memory at `~/.claude/projects/C--<cwdpath>/memory/` vs Tech-persistence v5 at `~/.claude/homunculus/projects/<gitHash>/memory/`），写入侧 vs 读取侧默认分离——所有现有 `feedback_*`/`user_*` 在 Codex 端**完全不可见**（违反 [[ADR-011]] multi-runtime parity 但此前未发现）。
- **决策**：(1) Memory v5 引入 `persona.md` 单文件，5 固定字段（Role / Preferences / Non-negotiables / Communication style / Known context），位于 v5 memory dir 顶层；(2) `inject-context.js` 加 `loadPersonaBody()` first-hit 函数 + section 0c（位于 Memory v5 index 之前，900 chars 预算），让 persona 不被 index entry 排挤；(3) **persona.md 只写 v5 dir，不写 auto-memory dir**——双运行时 parity（Codex 通过 `~/.codex/homunculus/` compat dir 读到）+ 避免 Claude Code core 与 tech-persistence hook 双重注入；(4) **未来涉及"memory/" 的设计文档必须明示是 `auto-memory` 还是 `v5`**，否则歧义会再次导致写错路径。
- **原因**：(1) Persona 是跨会话稳定的低频信号，不应与变频的 instinct/topic entry 共享预算；(2) 5 字段固定结构使新 user-type 观察沉淀有明确归属（不再每次问"这条应该建新文件还是塞 user_workflow_preferences"）；(3) v5 dir 是双运行时唯一可达路径（[[ADR-008]] compatReadDirs 涵盖 `~/.claude/homunculus/` + `~/.codex/homunculus/`），auto-memory dir 是 Claude Code 私有；(4) 双 memory 系统并存是历史事实（不会短期合并），文档明示比"代码 grep 才知道"友好。
- **备选**：(a) 自动从 `feedback_*`/`user_*` 聚合 persona——脆弱且时序耦合；(b) 把 persona 放 auto-memory dir——破坏 Codex parity；(c) symlink `~/.claude/persona.md` 到项目 persona.md——跨项目场景未出现，YAGNI；(d) 重构两套 memory 为单一系统——超出本 sprint 范围，且 Claude Code core auto-memory 不受 tech-persistence 控制。
- **影响**：(1) 新增 `memory/persona.md` 文件约定，其他消费方（`/sprint` / `/compound` / `/work`）可读但本次不强制改动；(2) `inject-context.js` section 编号 0c→Persona、0d→Memory v5（原 0c），所有未来 section 注入需注意编号；(3) Codex 端通过 plugin 副本 hook 同步获得 persona 可见性；(4) `feedback_*`/`user_*` 在 auto-memory dir 仍可继续写（不强制迁移），但**新的高频通用 user-type 观察应优先沉到 persona.md 5 字段**或在 v5 dir 新建对应文件；(5) Codex 端"找不到用户偏好"如成为具体痛点，再考虑让 `inject-context.js` 也读 auto-memory dir（P1 backlog，本次未实施）。
- **来源**：`docs/solutions/2026-05-15-persona-top-level-dimension.md`，`docs/plans/2026-05-15-tencentdb-agent-memory-analysis.md` §9 P2 提前执行。

### ADR-014: Hook 架构统一语义源头，按运行时生成配置 (2026-05-14)
- **状态**：已采纳
- **上下文**：Tech Persistence 同时支持 Claude Code classic、Claude Code plugin 与 Codex plugin。直接共享同一份 hook 配置会把事件名、matcher、路径占位符、async/timeout 语义混在一起，容易造成某一运行时看似通过、另一运行时实际未注册或双触发。
- **决策**：维护 `scripts/lib/hook-registry.js` 作为逻辑 hook registry，统一 `memory-session-context`、`observe-tool-*`、`evaluate-session`、`prompt-memory-recall` 等业务语义；各运行时只消费自己的 projection。Claude classic 继续只启用其兼容的 4 hook，plugin runtime 额外启用 `UserPromptSubmit` 和 `caveman-activate`。
- **原因**：统一语义能避免安装器、plugin build、validator 各自硬编码漂移；分运行时 projection 能保留 Claude Code 与 Codex 的事件、路径和输出语义差异。
- **备选**：直接把 `hooks/hooks.json` 复制给所有运行时；继续在每个 installer/validator 内硬编码 hook 表。前者不兼容 classic 配置，后者已经出现 drift。
- **影响**：新增或调整 hook 必须先改 registry，再让 installer/build/validator 从 registry 派生；不得把 runtime-specific matcher 或路径写成全局规则。

### ADR-013: 关键规则必须从文档协议下沉为工具拒绝（mechanism over discipline） (2026-05-12)
- **状态**：已采纳
- **上下文**：`docs/plans/2026-05-11-sprint-speed-layer1.md` Compound 阶段实证两次失败：(1) 我自己漏跑 `build-codex-plugin`，validate 才暴露；(2) Plan 阶段两次基于错误假设（`CONTEXT_BUDGET_CHARS=25KB`、`pipeline.js` 是 /sprint 代码），work 阶段才发现，催生 ADR-012。两次失败的共同根因：**关键规则只活在 .md 里**——propagate 纪律在 `debugging-gotchas.md`，plan 勘察规则在 ADR-012，靠模型每次读 context 时记得遵守。上下文压缩 / 压力下 / 重要时刻会被悄悄省略。文档协议级 enforcement 有 3 个失效模式：(a) **遗忘**——上下文压缩后规则不在 active context；(b) **省略**——压力下模型主动跳过 self-check；(c) **漂移**——多次修订后文档与实际期望偏移，但没有客观信号验证。
- **决策**：高频违反、影响其他副本一致性、或涉及 dogfood 边界的规则，必须从"靠模型记得"的文档协议下沉为"工具层拒绝"。第一批落地：`scripts/pre-commit-check.js` 接管 propagate sync 检查（多副本 sha256 比对，LF-normalize）和 plan 假设验证段 lint（filename-date 做 grandfather，独立于 frontmatter 的鲁棒标识）。后续新增 enforcement 必须沿用同套模式：(a) 复用现有 transform 函数做 sha256 比对而非重写；(b) 3 层 fail-open 防御（用户 `--no-verify` / hook try-catch / sh wrapper node 缺失）；(c) 派生具体修复命令包含**真实参数**而非占位符；(d) 跨平台 LF-normalize 必须先于 hash 比对（[[cross-platform-sha-needs-lf-normalize]]）。
- **原因**：(1) 文档协议 3 个失效模式都是结构性的，写更多文档解决不了；(2) hook 拒绝是确定性信号，每次 commit 都跑，不依赖模型 context 状态；(3) fail-open 保证用户永远有逃生通道，不会被自己写的工具锁死；(4) "派生具体 fix 命令"把错误信息变成可 copy-paste 的修复路径，错误成本接近零。
- **备选**：(a) 继续靠文档协议 + reviewer agent 提醒——已实证失效 2 次；(b) 改用 server-side CI 拒绝——延迟反馈，本地 commit 仍可携带 broken state；(c) 在 LLM 主循环加 self-check prompt——增加 token + 不可靠。
- **影响**：所有"高频违反 / 跨副本一致性 / dogfood 边界"类规则必须问"能不能 pre-commit 拒掉"。第一批落地的 checker：`checkPropagateSync` / `checkOrchestratorSync` / `checkPlanScope`（ADR-012）/ `checkPlanCompletion`（C7）。新增 checker 必须配 smoke scenarios（`scripts/smoke-pre-commit.js`），覆盖 pass/fail/grandfather/fail-open 4 类至少各 1 个。
- **来源**：`docs/solutions/2026-05-12-pre-commit-defense.md`、Phase 4 review 暴露 7 P0 中 6+ 个无-FM 旧 plan dogfood blocker。

### ADR-013 §B: Enforcement 提案必须 inline dogfood 边界产物枚举 (2026-05-12)
- **状态**：已采纳
- **上下文**：ADR-013 主决策落地时 Phase 4 reviewer 发现 hook 装上**立刻**会拒绝 6+ 个本仓库**已有的**无 frontmatter 旧 plan。原 dogfood 步骤只验证：(a) 我刚写的新 plan 通过 + (b) 破坏一次再恢复——**没枚举本仓库已有的同类产物是否都满足新规则**。如合并，hook 上线第一天就阻塞合法旧产物，用户必须 `--no-verify` 绕过——enforcement 最差启动状态。修复方式是 grandfather signal 改用 filename date（path-regex 强制，独立于 frontmatter），一次性解决无-FM / CRLF / 不可解析 created 三个失效。
- **决策**：任何新 enforcement 机制（pre-commit / lint / CI / hook with reject）合并前必须满足"dogfood 边界覆盖"：(a) 枚举本仓库与新规则同类的**已有产物**至少 3 个边界样本（最老 / 最新 / 格式异常 / 跨平台 line-ending / 中文文件名 / 已 grandfather）；(b) 离线模拟 enforcement 跑这些样本不被误拒；(c) 如有误拒，要么 grandfather 要么主动改造旧产物——而不是上线让用户 `--no-verify`；(d) plan 阶段「关键假设验证」段必须含一条"会拒绝哪些现有产物"枚举。**额外要求**：当前态全部合规时必须主动制造负样本验证（改一个文件 1 字符 → 跑必须 fail；恢复 → 跑必须 pass），少了这步 = enforcement 上线但实际从未被验证过（fail-open 风险）。
- **原因**：(1) 智能猜测的 enforcement 规则在真实语料上 FP 率惊人（C7 实施时 12 个现有 plan 立刻爆 2 个 FP = 17%）；(2) 上线后被 `--no-verify` 绕过 = enforcement 死亡，因为用户养成"反正先 --no-verify"习惯后不可逆；(3) "当前态合规"是 trivial pass 状态，单测不能证明 hook 真在拒（fail-open 静默失效在 `[hook] failed:` marker 不存在时无法检测）；(4) 边界产物枚举是低成本步骤（10 分钟跑一次），节省的是上线后用户绕过 hook 几周的隐性成本。
- **备选**：(a) 不枚举边界产物，上线后修复 FP——已实证 ADR-013 主决策第一次就踩；(b) 把所有现存产物 grandfather——会让规则永远无法约束历史；(c) 强制用户改造所有旧产物——用户成本太高，会拒绝合并 enforcement。
- **影响**：plan 阶段「关键假设验证」段必须含"会拒绝哪些现有产物"枚举；plan 阶段必须有「Dogfood 自检」H2 或 H3 段（含边界产物列表 + 负样本验证步骤）；smoke 必须覆盖 pass / fail / skip-grandfather / fail-open 4 类。本条款已在 C7 (`docs/plans/2026-05-13-plan-completion-verify.md`) 第二次成功应用：dogfood 12 个现有 status:completed plan → 立刻爆 2 个 FP（命令形式 inline-code 误匹配 / 仓库外路径），均通过 regex 迭代修复而非降低 enforcement 强度。
- **来源**：`docs/solutions/2026-05-12-pre-commit-defense.md` Prevention §1；`docs/plans/2026-05-13-plan-completion-verify.md` Phase 5 复利（第二次应用验证）；本能 [[mechanism-over-discipline]]。

### ADR-012: Plan 阶段必须勘察被改文件，不能纯靠假设 (2026-05-11)
- **状态**：已采纳
- **上下文**：`docs/plans/2026-05-11-sprint-speed-layer1.md` Phase 2 plan 阶段连续两次基于错误假设拍 plan，到 Phase 3 work 阶段才发现：(1) 假设 `CONTEXT_BUDGET_CHARS = 25KB`，实际 `inject-context.js:25` 是 12KB — T3 价值定位需重写为"提升相关性"而非"减小体积"；(2) 假设要改 `scripts/agent-orchestrator/pipeline.js` 实现 Phase 间预热，实际该文件是 agent-loop v7 pipeline mode 的代码，跟 `/sprint` 完全不是同一回事，T4 改动对象错了 → 必须停下来重新设计为修订版 A 方案（改 sprint.md 协议 + 5 phase 钩子）。两次错误都导致 work 阶段停顿、重新与用户对齐、调整 plan。
- **决策**：Plan 阶段必须读取被改文件的关键代码段验证关键假设（"我以为这文件是干嘛的"、"我以为这个常量是多少"、"我以为这个目录在哪"）。具体规则：(a) plan 列出的"涉及文件"清单中每个文件至少有一次 Read（哪怕只读 frontmatter / module.exports / 关键常量）；(b) plan 中所有"假设 X"必须标记可信度 — 不能纯凭模型记忆下决定。Plan 阶段比 work 阶段慢 10-20 分钟换 work 阶段不返工，性价比正。
- **原因**：(1) work 阶段才发现 plan 错 = 需要停下来重新设计，浪费已实施的部分；(2) 用户会感知到"为什么你 plan 说要改 A 现在又改 B" — 信任成本；(3) plan 错的根因是"模型基于过往记忆 / 文件名猜测内容"，而记忆和文件名都会过期 / 误导；(4) 本 sprint 两次 plan-error 都是 30 分钟内能避免的（读 25 行 + 读 1 个 module.exports）。
- **备选**：(a) plan 阶段不勘察，work 阶段发现再返工 — 已踩坑，本 sprint 复发两次；(b) plan 之前先全文 explore — 太重，1 个文件就够；(c) 只在 L3+ task 勘察 — 本 sprint T3/T4 都是 L3 但仍踩坑，证明 L2 也需要勘察。
- **影响**：sprint plan 阶段输出必须包含「关键假设验证」短段（哪些假设、验证了哪些文件、可信度）；planner agent / `/plan` 命令文档应加入此要求；review 阶段对 plan 文档审查"假设是否被验证"作为审查点。
- **来源**：`docs/plans/2026-05-11-sprint-speed-layer1.md` Phase 2→3 转换时的两次 plan 修正。

### ADR-011: 评估外部架构思想时遵循 identity-question-first 原则 (2026-05-11)
- **状态**：已采纳
- **上下文**：评估 `garrytan/gbrain`（同作者 Garry Tan 同生态、公开质量极高的项目）的 12 个架构思想是否融入本项目时，Phase 1-3 直接进入"按 ROI 排序选 top-3"。Phase 4 product-lens reviewer 指出真问题不是"挑哪几个"而是"本项目还是 gstack-aligned 吗，还是已演化为不同物种"。Identity question 没回答时，研究会**"导入表面 / 拒绝脊椎"**（例如 C8 thin/fat 反向哲学是 positioning signal 不是 candidate）。同时 ROI 在身份不明时偏 speed-wins，但 solo-maintainer 的成本曲线与团队反向（speed wins 在 solo 场景累积负利息）。
- **决策**：评估外部架构思想（gbrain / 未来其他 sibling 项目 / 大幅 refactor 提议）必须先回答 identity question："本项目是 X / Y / Z 中的哪一个？" 答案明示后，多数候选变 trivially decidable。具体到本项目：**tech-persistence = developer-toolchain self-evolution sibling**（不是 gstack / gbrain 替代）；4 条不可妥协原则 — 多运行时 parity / 确定性优先 / 轻量优先 / Obsidian 兼容。ROI 评估默认按 "5 年杠杆 / 维护表面增量" 而非 "人天 / 速胜"。
- **原因**：(1) Cherry-picking 思想会 import surface / reject spine，结果不连贯（C8 反向哲学 = positioning signal 不是候选）；(2) ROI top-3 在身份不明时容易偏 speed-wins，但 solo 用户的成本曲线与团队反向；(3) reviewer 反馈系统证明这是 **product-lens 才能抓到的问题**，coherence + feasibility 抓不到 — 多视角并行 review 在研究文档上不可省略。
- **备选**：(a) 不写 ADR，靠下次评估时凭感觉 — 会忘；(b) 把身份陈述放 CLAUDE.md 顶部"关于我"段 — 把身份和个人偏好混淆，未来其他评估 sprint 不会读到。
- **影响**：未来任何"是否融入外部思想 / 大幅 refactor"的 sprint 必须有 Phase 0 / 前置「项目身份界定」段，明示 4 条不可妥协原则与候选评级的对应关系；ROI 评估默认按"5 年杠杆 / 维护表面增量"；评估流程**必须 spawn 至少 1 个 product-lens reviewer**（不能只 coherence + feasibility）。
- **来源**：`docs/plans/2026-05-11-gbrain-gstack-analysis.md` Phase 4 product-lens reviewer 反馈。

### ADR-009: 全局 `--auto` 决策协议放在单一 rule 文件，命令通过引用获得行为 (2026-05-09)
- **状态**：已采纳
- **上下文**：每个工作流命令都有自己的人工 gate（`/sprint` phase 间 'go'、`/agent-loop` freeze、`/work` task 完成确认、`/review` P0 修复确认），各自硬编码"必问"。新增 `--auto` 参数若每个命令各自实现行为定义，会立刻分叉；同时缺少跨命令一致的"什么时候必须问、什么时候可以自动"边界。
- **决策**：建立 `~/.claude/rules/auto-mode.md` 作为单一决策协议中心。三档矩阵（强制人工 / 自动通过 / 灰区智能判断）+ 各命令的具体集成表都在这一份规则里。每个命令文件只在"可选参数"段引用 `详见 ~/.claude/rules/auto-mode.md`，不复制规则正文。orchestrator 增加 `--auto-evaluate`（条件 freeze）与原有 `--auto-freeze`（永远 freeze）形成两档。
- **原因**：单 source of truth 防止规则分叉。命令文件只声明"接受 --auto"，行为定义集中在规则。强制人工边界（destructive、L4、scope creep、安全相关、测试失败）在规则里写清楚一次胜过 21 个命令各自重复。Orchestrator 双层 freeze 区分"全自动"（已存在用法）和"智能审查"（新增），不破坏旧行为。
- **备选**：每个命令各自定义 `--auto` 行为；只在 `/sprint` 实现 `--auto`；用 hook 拦截。前者会立刻分叉，第二个不通用，第三个让 hook 介入业务决策不合适。
- **影响**：新增工作流命令只需在"可选参数"段加一行引用即可获得 `--auto` 支持；规则更新一次所有命令一致。要求 install 脚本同步复制 `auto-mode.md`（已加入 install.sh / install.ps1）。

### ADR-008: Memory v5 启动注入必须合并兼容运行时索引 (2026-05-07)
- **状态**：已采纳
- **上下文**：Claude Code 默认写 `~/.claude/homunculus`，Codex 默认写 `~/.codex/homunculus`。即使推荐共享 `homunculusHome`，未配置共享目录时两个运行时仍可能各自产生 durable Memory v5 topic notes；旧的 SessionStart first-hit fallback 会让一个 `MEMORY.md` 遮蔽另一个。
- **决策**：项目身份识别、Memory v5 topic entry 解析、去重、排序和 index 格式化统一放入 `scripts/lib/memory-v5.js`；`inject-context.js` 对 `resolveCompatReadDirs()` 返回的所有兼容 memory 目录做合并注入，不再第一个命中就停止。
- **原因**：一致性应该由当前 runtime helper 保证，而不是靠用户记住每次都配置共享目录；同一个 helper 还能避免 observe/inject/evaluate 三个 hook 的 project id 漂移。
- **备选**：强制所有用户配置共享 vault；把 Codex memory 复制进 Claude memory；继续 first-hit fallback。前者破坏默认安装可用性，复制会制造写入副作用，first-hit fallback 已证明会造成上下文漂移。
- **影响**：共享 vault 仍是文件级持续同步的推荐方案；默认分离目录下，启动上下文读取保持一致，但各 runtime 的 topic 文件写入位置仍保持独立。新增 memory helper 时必须同步 root hooks、Codex plugin hooks 和 parity smoke。

### ADR-004: Agent Loop v6 Provider 适配层必须内建在 Orchestrator 中 (2026-04-28)
- **状态**：已采纳
- **上下文**：Windows 上 `claude` / `codex` 常解析到 npm shim，且 Claude Code 与 Codex 对 stdin、structured output、JSON wrapper、schema 严格度的行为不同；把这些差异交给用户手动传参会导致 `/agent-loop` 与 `$agent-loop` 行为分叉。
- **决策**：provider launch resolver、stdin prompt transport、structured output codec、contract normalizer、managed artifact diff、validation runner 和 normalized review state transition 都放入 `agent-orchestrator.js`，Claude Code command 与 Codex skill 只负责调用同一个脚本。
- **原因**：入口文档和运行时越薄，跨 Agent 差异越少；状态机只消费 canonical model，才能避免“review passed 但状态为 needs-followup”这类错误。
- **备选**：要求用户传 `--claude-command` / `--codex-command`；在 Claude/Codex 两边各写一份适配逻辑。前者不可移植，后者会让 bug 修复分叉。
- **影响**：orchestrator 新增 `doctor` / `preflight`、重复 `--validation-command`、`changed-files.json`、`review-context.md`、`review.raw.json` 等 artifacts；插件副本和项目副本必须机械同步。

### ADR-003: Agent Loop v6 使用外部编排器串联多 Agent (2026-04-27)
- **状态**：已采纳
- **上下文**：直接在 claude 或 codex 的命令/skill 内部串联彼此，会依赖两个运行时对对方的支持能力；当前这种支持薄弱，容易出现上下文丢失、输出协议不稳定、错误无法统一恢复的问题。
- **决策**：v6 将跨 Agent 流程提升到外部 orchestrator：由 `scripts/agent-orchestrator.js` 维护状态机、运行目录、JSON Schema、freeze 点、diff、validation、handoff 和 review loop。默认 spec/review provider 为 `claude -p`，implementation provider 为 `codex exec`。
- **原因**：外部进程能统一管理 exit code、stdout/stderr、文件产物、重试、恢复和 human freeze；两个 Agent 只承担单一职责，不需要理解彼此的内部命令系统。
- **备选**：只做 `/claude-codex` 这类命令内协议；只共享 homunculus 知识库；把其中一个 Agent 包装成另一个的 MCP 工具。命令内协议可作为人工 fallback，但不是稳定主路径；共享知识库不能提供执行控制；MCP 包装增加部署复杂度且仍要解决状态契约。
- **影响**：运行产物进入 `.agent-runs/<runId>/` 并被 Git 忽略；插件构建必须复制 orchestrator 与 schemas；新增 `/agent-loop` / `$agent-loop` 作为 v6 入口。

### ADR-002: Codex Memory v5 使用轻量索引 + Topic 文件 (2026-04-24)
- **状态**：已采纳
- **上下文**：v4 已有 observations、instincts 和 sessions，但 SessionStart 注入缺少类似 Claude Code auto memory 的轻量启动索引，容易在“全量会话摘要/本能列表”和“无记忆”之间摇摆。
- **决策**：在 `projects/{hash}/memory/` 下新增 `MEMORY.md` 和 `memory/{topic}.md`。`MEMORY.md` 只保存通过置信度门控的高价值索引，目标 `<200 行 / 25KB`；调试、测试、工具链等细节进入 topic 文件。
- **原因**：轻量索引能稳定注入未来最可能复用的信息；topic 文件保留细节但默认不进入上下文；结构与 Claude Code auto memory 的实践一致，便于用户理解和审计。
- **备选**：只继续写 instincts；把完整 sessions 注入；引入数据库/向量检索。前者缺少可读启动索引，第二个上下文成本高，第三个超出当前纯文件/Obsidian 模型。
- **影响**：Hook 必须规范化 Codex payload、脱敏、去重并维护 `MEMORY.md` 预算；安装脚本和 Codex plugin 构建必须复制 `scripts/lib/`。
