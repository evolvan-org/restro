---
name: rest-pr
description: Raise a Restro pull request into development. First runs a local mock of the GitHub CI Verify job (install, lint, format, typecheck, Prisma drift, integration tests, gitleaks) and refuses to open the PR if it fails. Then pushes, opens the PR titled "REST-1234 Title" with a full description and Jira link, adds labels, assigns the user, and links a GitHub issue when asked. Use whenever the user says "raise a PR", "open a PR", "create the pull request", "push and PR this", "ship this", or invokes /rest-pr.
---

# rest-pr — mock CI Verify, then open the PR

Repo `evolvan-org/restro`, base branch **`development`**. Jira cloudId `0096224b-5e80-46ff-b44c-b3f0196c0afa`.

Every PR into development runs `.github/workflows/ci.yml`. A red CI run wastes a review cycle, so reproduce it locally first and only raise the PR when it's green.

## 1. Preflight

- **Branch**: must be a `REST-<n>-slug` branch, not `development` or `main`. Take the key from the branch name (or the arguments). If there's no key, ask.
- **Clean tree**: `git status --short` must be empty. If not, run the `rest-commit` workflow first (or ask the user what to do with the leftovers).
- **Commits**: `git log --format='%h %s' origin/development..HEAD` must list at least one commit. Every subject must match `^REST-[0-9]+: `, and none may contain a Claude co-author or "Generated with" line. If any do, stop and point it out before going further.
- **Existing PR**: `gh pr list --head <branch> --state open`. If one exists, don't create another. Offer to update its description or labels instead.
- **Up to date**: `git fetch origin && git merge-base --is-ancestor origin/development HEAD`. If development has moved on, tell the user. A conflict will show up on the PR, and `/rest-resolve` handles it. Don't merge or rebase without asking.

## 2. Run the mock CI (Verify only)

Docker must be running (`docker info`). Then:

```bash
bash .claude/skills/rest-pr/scripts/mock-ci.sh
```

It mirrors CI's **Verify** job: `yarn install --immutable`, Prisma generate, `yarn lint`, `yarn format:check`, `yarn typecheck`, Prisma migration drift against a throwaway Postgres, the reservation integration tests, and a gitleaks scan of the branch's commits.

Don't run CI's **Docker smoke** job (prod image builds and boot) locally. The images take several GB of disk, so GitHub CI covers it on the PR.

Its only container is a throwaway Postgres on spare port 55432 (override with `MOCK_CI_PG_PORT` if it's taken), removed on exit, so it won't disturb the user's dev or prod stacks. It takes a couple of minutes; run it in the background and wait for it to finish.

**If anything fails**: don't push or open the PR. Show the failing steps with the relevant log lines and the cause. Offer to fix them; fixes are committed with the rest-commit rules, and then the mock CI runs again. If a failure is unrelated to this branch (it also fails on `origin/development`), say so and ask whether to raise the PR anyway.

## 3. Gather the PR content

- Jira ticket: `getJiraIssue` (`view: "evidence"`) for the summary, issue type and acceptance criteria.
- The changes: `git log origin/development..HEAD` and `git diff --stat origin/development...HEAD`.

**Title**: `REST-<n> <title>`, the key, a space, then the title, with no colon (for example `REST-1234 Demo PR`). Use the Jira summary, tidied if needed.

**Body** (the format the team already uses):

```markdown
## Context

<why this change exists: the user or business need, from the ticket>

## Problem

- <what was wrong or missing>

## Solution

<the approach in plain words>

## Implementation

- <key changes, grouped by area, naming files or modules where it helps review>

## Testing

- Mock CI (local): Verify ✅ (Docker smoke runs on GitHub CI)
- <manual checks done, and new or updated tests>

## Jira Ticket

https://restaurant-dev.atlassian.net/browse/REST-<n>
```

If the user asked to link a GitHub issue, add `Closes #<issue>` on its own line under the Jira link (use `Refs #<issue>` if they don't want it closed on merge).

Don't add a Claude attribution line to the PR body. The user has prohibited Claude attribution in their git history, and the same applies to PR text.

**Labels**: pick from the repo's existing labels only:

- Jira Story or new capability → `Feature`
- Bug → `bug`
- Improvement or refactor to existing behaviour → `improvement`
- Docs only → `documentation`
- Add `preview` (or `preview:ai` for AI features) only if the user asks. It starts a public preview stack.
- Leave `QA Accepted` and `QA Rejected` to QA.

**Assignee**: always `@me`.

## 4. Push and create

```bash
git push -u origin HEAD
gh pr create --base development --head "$(git branch --show-current)" \
  --title "REST-<n> <title>" --body-file <scratchpad>/pr-body.md \
  --assignee @me --label "<label>"
```

Never force-push here. If the push is rejected, stop and explain why.

## 5. Report

Give the PR URL, title, labels, assignee, the linked issue if any, and the mock CI summary. The next step is `/rest-review <PR#>`.
