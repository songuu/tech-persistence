# Tech Persistence for Gemini & Google Antigravity

- **Workflow Routing**: Activate Tech Persistence skills on demand (`sprint`, `think`, `plan`, `work`, `test`, `review`, `compound`, `prototype`, `checkpoint`, `learn`, `self-learning`, `caveman`) rather than preloading all phases into context.
- **Sprint State Authority**: `docs/plans/.handoff/active-sprint.json` is the single transactional active-sprint pointer. Mutate it only through `codex-active-sprint-state.js`; transient handoff files must stay inside `docs/plans/.handoff/`.
- **On-Demand Memory & Governed Learning**:
  - Query project memory via `tech-persistence-memory` MCP tools (`tp_memory_search`, `tp_memory_recent`, `tp_memory_file_history`, `tp_memory_project_profile`).
  - Only user-confirmed verbatim controls (`TP_SELF_LEARNING_CONTROL_V1:`) authorize `tp_memory_save` or candidate approval. Never bypass self-learning governance by writing raw instincts or rules without explicit Compound / user confirmation.
- **Risk-Adaptive Verification**: Load `test-strategy` for code changes and scale testing from `L0` (copy/comments) to `L4` (auth/data/security). Destructive or externally visible actions always require an explicit user gate, even under `--auto`.
