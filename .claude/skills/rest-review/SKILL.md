---
name: rest-review
description: Review a Restro GitHub pull request (evolvan-org/restro). Sizes its blast radius, reports only critical and important issues, and posts them as inline review comments with a "Request changes" status. On re-review it walks every earlier comment to check it was fixed, then approves and, after the user confirms, merges into development with a merge commit (never squash). Use whenever the user asks to review a PR, re-review, check whether a PR is safe or ready to merge, or merge a PR, e.g. "review #101", "rest-review 98", "is PR 97 good to merge?".
---

# rest-review — review, block, re-review, merge

Repo: `evolvan-org/restro`. PRs target `development`. Jira cloudId `0096224b-5e80-46ff-b44c-b3f0196c0afa`.

The aim is a review the author can act on quickly: **only issues that must be fixed before merge**. No nits, style notes, "consider" suggestions or praise lists. Each comment you post blocks the merge, so each must be worth blocking for.

## 0. Identify the PR and the mode

The PR number or URL comes in the arguments. If it's missing, ask for it. Then:

```bash
gh pr view <n> --json number,title,author,baseRefName,headRefName,headRefOid,state,mergeable,isDraft,body,url
gh api repos/evolvan-org/restro/pulls/<n>/reviews
gh api repos/evolvan-org/restro/pulls/<n>/comments --paginate
gh api user --jq .login
```

- If the base isn't `development`, flag it to the user before going further.
- **First review**: no earlier review from the current user with blocking comments. Go to §1.
- **Re-review**: an earlier `CHANGES_REQUESTED` (or blocking `COMMENTED`) review from the current user exists. Go to §4.

## 1. Gather context

- The diff: `gh pr diff <n>` and `gh pr view <n> --json files`.
- The code at the PR head, for anything the diff doesn't show: `git fetch origin pull/<n>/head:pr-<n>`, then read files with `git show pr-<n>:<path>`. This leaves your working tree alone.
- The Jira ticket (the REST key in the title or branch): `getJiraIssue`. Its acceptance criteria and Implementation plan tell you what the PR is supposed to do.
- CI: `gh pr checks <n>`.

## 2. Size the blast radius

Classify it and state the classification with a one-line reason at the top of your report:

| Radius     | Typical signals                                                                                                                                                                                                                                                                                                                                  |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Large**  | Prisma schema or migrations; auth, JWT, `PermissionsGuard`, `actorCan`, or the permissions catalog and seeds; `@rms/api-contract` schemas used by both apps; billing, payments, KOT or orders flow; the global exception filter or env validation; CI, Docker or `deploy.yml` (every push to main deploys); anything that touches tenant scoping |
| **Medium** | A new or changed API endpoint or feature module; shared web hooks, layout or providers; changes spread across several domains                                                                                                                                                                                                                    |
| **Small**  | Isolated UI or copy; one component; tests or docs only                                                                                                                                                                                                                                                                                           |

The radius sets how deep you go:

- **Small, no logic risk** (docs, copy, styling, tests only): a light pass is enough. Say it's safe to fast-track if you find nothing blocking.
- **Medium**: review every changed file. Trace callers of changed functions and contracts.
- **Large**: review every changed file and also the consumers outside the diff: everything reading a changed schema or contract, migration safety on existing data (nullability, defaults, backfill, lock-heavy operations), permission-seed effects on existing restaurants, and deploy impact. Run `yarn lint && yarn typecheck && yarn test` on `pr-<n>` if CI hasn't.

## 3. Find blocking issues only

Report a finding only if it's one of these:

**Critical**: security holes (auth or permission bypass, injection, secrets in code); cross-tenant data access (a query missing `restaurantId` scoping); data loss or corruption; a migration that fails or damages existing data; crashes on the main path; a breaking contract change with no consumer update.

**Important**: wrong behaviour on the ticket's main path or an acceptance criterion not met; unvalidated external input (no Zod at the boundary); swallowed errors; hard-coded role names or `ROLE_PERMISSIONS` used for authorization; a violation of the CLAUDE.md layering or dependency rules that will cause real problems; a missing hand-written migration for a constraint Prisma can't express; failing CI.

Leave out everything else. Before keeping a finding, verify it against the actual code at the PR head. If you can't describe a concrete input or state that produces the wrong result, drop it.

### Posting the review

**With findings**, post one review with event `REQUEST_CHANGES` and every finding as an inline comment. Write the payload to the scratchpad and send it with `gh api`:

```json
{
  "commit_id": "<headRefOid>",
  "event": "REQUEST_CHANGES",
  "body": "**Blast radius: <Large|Medium|Small>** — <reason>\n\n<N> blocking issue(s), inline below. Re-request review when fixed.",
  "comments": [
    {
      "path": "apps/api/src/…/orders.service.ts",
      "line": 42,
      "side": "RIGHT",
      "body": "**Critical — cross-tenant read**\n\n<what's wrong and the concrete scenario>\n\n**Fix:** <specific change>"
    }
  ]
}
```

```bash
gh api repos/evolvan-org/restro/pulls/<n>/reviews --method POST --input <scratchpad>/review-<n>.json
```

- `line` must be a line inside a diff hunk on the RIGHT side (for a range, add `start_line`). If the issue is in unchanged code, anchor it to the nearest changed line it relates to and name the real location in the body.
- If GitHub refuses `REQUEST_CHANGES` because you're the PR author (HTTP 422), re-post with `"event": "COMMENT"`, keep the comments inline, start the body with "Blocking — do not merge", and tell the user GitHub doesn't allow authors to request changes on their own PR.

**With no findings**, approve: post event `APPROVE` with a body giving the blast radius and "No blocking issues." (or `COMMENT` if you're the author). Then go to §5.

Report back to the user: the radius, each finding (severity, file:line, one line), and the review URL.

## 4. Re-review: walk the earlier comments

For each blocking comment from your earlier review(s):

1. Look at the commits since that review (`gh api repos/evolvan-org/restro/pulls/<n>/commits`) and the current code at that location.
2. Read the author's replies in the thread.
3. Decide **fixed**, **not fixed**, or **disputed** (the author argues it isn't a problem; judge the argument on its merits and accept it if it's right).
4. Reply in the thread: `gh api repos/evolvan-org/restro/pulls/<n>/comments/<comment_id>/replies --method POST -f body="Fixed in <sha>."` (or say why it's still open).
5. Resolve threads that are fixed or accepted. Get the thread IDs with GraphQL (`pullRequest.reviewThreads { id isResolved comments(first:1){ databaseId } }`), then call `resolveReviewThread`.

Also review the **new commits** with the same blocking-only rules (§3). Fixes can introduce new bugs.

- If anything is still open or new blockers turned up: post a new `REQUEST_CHANGES` review that lists the outstanding items (inline for new ones).
- If everything is satisfied, approve and go to §5.

## 5. Merge gate

All must hold:

- every blocking thread from you is resolved
- `gh pr checks <n>` is all green (no pending or failing required checks)
- `mergeable` is `MERGEABLE`; if it's `CONFLICTING`, point the user to `/rest-resolve <n>` and stop
- the PR isn't a draft, and the base is `development`

If any fail, say which and stop. If all hold, ask the user: "PR #<n> is safe to merge into development. Merge it with a merge commit?" Only after they say yes:

```bash
gh pr merge <n> --merge
```

Always use `--merge`. Never `--squash` or `--rebase`, even though CLAUDE.md mentions squash (the user overrode that; memory `pr-merge-commit-only`). Report the merge commit SHA when done.
