---
name: rest-pr
description: Raise a Restro pull request into development. Never runs a local copy of the GitHub CI; GitHub CI covers that on the PR. Pushes, opens the PR titled "REST-1234 Title" with a full description and Jira link, adds labels, assigns the user, and links a GitHub issue when asked. Use whenever the user says "raise a PR", "open a PR", "create the pull request", "push and PR this", "ship this", or invokes /rest-pr.
---

# rest-pr — push and open the PR

Repo `evolvan-org/restro`, base branch **`development`**. Jira cloudId `0096224b-5e80-46ff-b44c-b3f0196c0afa`.

Every PR into development runs `.github/workflows/ci.yml` on GitHub. Don't reproduce it locally.

## 1. Preflight

- **Branch**: must be a `REST-<n>-slug` branch, not `development` or `main`. Take the key from the branch name (or the arguments). If there's no key, ask.
- **Clean tree**: `git status --short` must be empty. If not, run the `rest-commit` workflow first (or ask the user what to do with the leftovers).
- **Commits**: `git log --format='%h %s' origin/development..HEAD` must list at least one commit. Every subject must match `^REST-[0-9]+: `, and none may contain a Claude co-author or "Generated with" line. If any do, stop and point it out before going further.
- **Existing PR**: `gh pr list --head <branch> --state open`. If one exists, don't create another. Offer to update its description or labels instead.
- **Up to date**: `git fetch origin && git merge-base --is-ancestor origin/development HEAD`. If development has moved on, tell the user: GitHub requires the branch to be up to date before it can merge. `/rest-resolve` brings it up to date and handles any conflicts. Don't merge or rebase without asking.

## 2. No local CI

Don't reproduce the CI pipeline here (CLAUDE.md); it runs on the PR. `yarn lint && yarn typecheck && yarn test` should already have passed when the work was finished, so don't repeat them. If you can't tell that they were run on these commits, say so and ask whether to run them before pushing.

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

- CI runs on GitHub after the PR is opened
- <manual checks done, and new or updated tests>

## Jira Ticket

https://restaurant-dev.atlassian.net/browse/REST-<n>
```

If the user asked to link a GitHub issue, add `Closes #<issue>` on its own line under the Jira link (use `Refs #<issue>` if they don't want it closed on merge).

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

The push triggers a Husky hook that runs Prettier and ESLint on the pushed files. If it fails, run `yarn prettier --write` or the workspace's `lint:fix` on the reported files, commit the fix with `rest-commit`, and push again. Never use `--no-verify`, and never force-push here. If the remote rejects the push, stop and explain why.

## 5. Report

Give the PR URL, title, labels, assignee, and the linked issue if any. The next step is `/rest-review <PR#>`.
