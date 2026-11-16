# ECC delivery protocol — Hashcod Codespace

**Scope:** interactive, owner-requested development in `w129/hashcod-codespace`. This is a development workflow, **not** an ECC runtime integration or a change to the public product UI.

**Upstream:** [Everything Claude Code (ECC)](https://github.com/affaan-m/ECC) (MIT). Consult the applicable upstream files and current version, not an unreviewed mirror. Respect `AGENTS.md`, `CLAUDE.md`, Concord, security restrictions, and the hosted ↔ desktop parity policy. Automated backend routines remain subject to the stricter constraints in `AGENTS.md` section 13.

## 1. Present the proposal before touching implementation files

Use the following concise owner-facing format:

> **Task:** What will change, where, and why.
>
> **Current state:** What the existing platform does today; evidence from affected paths.
>
> **Planned approach:** Architecture, files/entry points, ordered steps, and backward compatibility.
>
> **Design preview (UI tasks):** Screenshot, image, mockup or annotated layout that shows the actual intended hierarchy, colors, interactive states, and mobile layout. Use established Hashcod design tokens and reusable components; do not substitute a generic template for the product's design.
>
> **ECC expertise:** Exact relevant upstream agent names and skills, plus why each applies.
>
> **Acceptance tests:** Expected user-visible outcome and executable checks.
>
> **Release plan:** Feature branch → review/PR → permitted merge into `main` → read back `main` → independently check Railway and live behavior when possible.

If the owner requests approval **before coding**, wait for approval after showing the preview. Otherwise present the plan/preview before coding and incorporate any feedback. For purely backend, documentation, or security tasks with no UI, include an architecture or sequence sketch and explicitly mark visual UI preview **N/A**.

### Sample design board (format, not a product feature)

```text
╭─ HASHCOD / FEATURE PREVIEW ──────────────────────────────╮
│ Outcome            │ What the user can do                │
│ Target surface     │ Launcher / Toolbook / Account / API │
│ Layout             │ Desktop and mobile arrangement      │
│ Interactions       │ Default · Hover · Loading · Error    │
│ Visual system      │ Existing .htk-shell or page tokens   │
│ Acceptance         │ Behavior + screenshots + tests     │
╰───────────────────────────────────────────────────────────╯
```

## 2. Select ECC expertise by change type

| Change type | ECC agents to consult | ECC skills to consult |
| --- | --- | --- |
| Architecture or multi-file feature | `planner`, `code-architect` | `plan-orchestrate`, `change-impact`, `architecture-decision-records` |
| UI/React/TypeScript | `react-reviewer`, `typescript-reviewer`, `a11y-architect` | `frontend-design-direction`, `design-system`, `frontend-a11y` |
| PHP APIs, authentication, storage | `php-reviewer`, `security-reviewer` | `backend-patterns`, `security-review`, `tdd-workflow` |
| Tests, regressions, performance | `tdd-guide`, `e2e-runner`, `performance-optimizer` | `verification-loop`, `e2e-testing`, `benchmark-methodology` |
| Pull requests and deployment | `code-reviewer`, `pr-test-analyzer` | `git-workflow`, `github-ops`, `deployment-patterns` |

Only use relevant agents and skills. **Reading a skill is not the same as executing a separate agent or installing an upstream plugin.** Describe accurately which consultation, tool invocation, or automated checks actually occurred. Do not copy third-party executables, hooks, or dependencies without security review and license compliance.

## 3. Develop with checks

1. Inspect the actual runtime request path and existing components. Check for concurrent changes/overlap; use Concord coordination tools when available.
2. Work on a feature branch, preserving unaffected behavior and both hosted and desktop distributions.
3. Prefer regression-first tests (RED → GREEN → REFACTOR) when applicable; otherwise state the test plan.
4. Run relevant syntax/lint/build/unit/integration/E2E/security checks that are available, and document failures or unrun checks separately.
5. Compare implementation with the preflight design, review the diff and secrets exposure, and fix high-risk findings before merging.
6. Open a PR against `main`; document the preview, ECC material consulted, changed files, test evidence, desktop parity and fallback/rollback.

## 4. Release gate: distinguish verified from assumed

Record **actual values**, not placeholders described as success:

| Gate | Evidence required |
| --- | --- |
| Branch | Feature branch and last commit SHA |
| Review | PR number, changed-file review, approvals or checks required by repo policy |
| Tests | Named commands/checks, result, environment, and failed/unrun items |
| Main | PR `merged=true`, merge SHA, and refreshed `refs/heads/main` SHA; verify the change is present on `main` |
| Railway | Build/deploy record and deployed revision; if unobservable, say **NOT VERIFIED** |
| Target | Smoke test result on the deployed revision, or **NOT VERIFIED** |
| Desktop parity | Confirmed, justified N/A, or pending tests (never silently imply confirmed) |

**Completion labels:** `COMPLETE` only when the requested implementation, repository merge, and all **applicable verifiable** release checks succeed. Use `PARTIAL` or `BLOCKED` for failures, lack of permission, missing environment access, pending approval, or a deployment that was not actually observed. A merged PR is **not** synonymous with a deployed platform.

For release checks, do not force-push `main`; do not bypass required reviews or CI. Do not merge failing work. For documentation-only changes, application build or UI screenshot tests can be marked N/A, but verify the diff and GitHub merge. If Railway is inaccessible, state the limit clearly and give the exact remaining check.

## 5. Final delivery template

```text
Task: ...
Plan/design shown: ... [link or short reference]
ECC used: consulted [agents/skills] / executed [tools, if any]
Changes: ...
Verification: PASS / FAIL / NOT RUN (with evidence)
PR: #...  Head: ...
Main: merge SHA ...; HEAD ...; included: YES/NO
Railway: VERIFIED / FAILED / NOT VERIFIED
Target smoke test: VERIFIED / FAILED / NOT VERIFIED / N/A
Desktop parity: VERIFIED / PENDING / N/A
Result: COMPLETE / PARTIAL / BLOCKED
```

The owner must be able to distinguish what was **implemented**, **merged**, **deployed**, and **tested**.
