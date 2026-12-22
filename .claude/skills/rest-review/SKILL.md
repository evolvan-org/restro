---
name: rest-review
description: Review a Restro GitHub pull request (evolvan-org/restro). Sizes its blast radius, reports only critical and important issues, and posts them as inline review comments with a "Request changes" status (on the user's own PR it reports them in the conversation instead). On re-review it walks every earlier comment to check it was fixed, then approves and, after the user confirms, merges into development with a merge commit (never squash). Use whenever the user asks to review a PR, re-review, check whether a PR is safe or ready to merge, or merge a PR, e.g. "review #101", "rest-review 98", "is PR 97 good to merge?".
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
- **Re-review**: an earlier `CHANGES_REQUESTED` (or blocking `COMMENTED`) review from the current user exists or, on the user's own PR, earlier findings are in this conversation or pasted by the user. If the user asks for a re-review of their own PR and there are no earlier findings to work from, say so and do a first review. Go to §4.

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
- **Large**: review every changed file (web included) and also the consumers outside the diff: everything reading a changed schema or contract, migration safety on existing data (nullability, defaults, backfill, lock-heavy operations), permission-seed effects on existing restaurants, and deploy impact. If CI hasn't run lint, typecheck and tests, run them on the PR's code in a temporary worktree (`git worktree add <scratchpad>/pr-<n> pr-<n>`, then `yarn install --immutable` there), not in the current checkout, and remove the worktree afterwards.

## 3. Find blocking issues only

Report a finding only if it's one of these:

**Critical**: security holes (auth or permission bypass, injection, secrets in code); cross-tenant data access (a query missing `restaurantId` scoping); data loss or corruption; a migration that fails or damages existing data; crashes on the main path; a breaking contract change with no consumer update.

**Important**: wrong behaviour on the ticket's main path or an acceptance criterion not met; unvalidated external input (no Zod at the boundary); swallowed errors; hard-coded role names or `ROLE_PERMISSIONS` used for authorization; an add-on module's controller without `FeatureGuard` and `@RequireFeature`, or missing from `feature-coverage.spec.ts`; a violation of the CLAUDE.md layering or dependency rules that will cause real problems; a missing hand-written migration for a constraint Prisma can't express; failing CI.

Leave out everything else. Don't say "no blocking issues" until you've read every file the radius requires; if any went unread, name them. Before keeping a finding, verify it against the actual code at the PR head. If you can't describe a concrete input or state that produces the wrong result, drop it.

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
- **The user's own PR** (author equals `gh api user --jq .login`): don't post a review or comments on GitHub. Report every finding here in the conversation with severity, file:line, the concrete scenario and the fix.

**With no findings**, approve: post event `APPROVE` with a body giving the blast radius and "No blocking issues." (on the user's own PR, just say so in the conversation). Then go to §5.

Report back to the user: the radius, each finding (severity, file:line, one line), and the review URL.

## 4. Re-review: walk the earlier comments

On the user's own PR, take the earlier findings from the conversation, check each one against the current code, and report fixed / not fixed / disputed here. Post no replies or reviews on GitHub. Go to §5 only when every finding is fixed or accepted. The steps below are for other people's PRs, except that the review of new commits applies to both.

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

- every blocking finding is fixed or accepted, and every review thread on the PR is resolved, whoever opened it (GitHub requires it)
- the PR has at least one approval (`gh pr view <n> --json reviewDecision,mergeStateStatus`). Authors can't approve their own PR, so the user's own PRs need a teammate
- the branch is up to date with `development`; if `mergeStateStatus` is `BEHIND`, point the user to `/rest-resolve <n>` and stop
- `gh pr checks <n>` is all green (no pending or failing required checks)
- `mergeable` is `MERGEABLE`; if it's `CONFLICTING`, point the user to `/rest-resolve <n>` and stop
- the PR isn't a draft, and the base is `development`

If any fail, say which and stop. The user's admin role can bypass GitHub's rules with `--admin`: never use it on your own initiative. If the missing approval is the only thing failing, you may ask "PR #<n> has no approval. Merge it anyway with your admin bypass?", and use `--admin` only after a yes to that question. If all hold, ask the user: "PR #<n> is safe to merge into development. Merge it with a merge commit?" Only after they say yes:

```bash
gh pr merge <n> --merge
```

Always use `--merge`. Never `--squash` or `--rebase` (CLAUDE.md). Report the merge commit SHA when done.
