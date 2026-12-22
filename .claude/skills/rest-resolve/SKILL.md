---
name: rest-resolve
description: Carefully resolve git merge conflicts in the Restro repo, keeping the changes from both sides. When the two sides make incompatible decisions it asks the user rather than choosing. Handles a PR branch behind development, an in-progress merge, or conflicts GitHub reports on a PR, including yarn.lock, Prisma schema and migrations. Use whenever the user mentions merge conflicts, "PR has conflicts", "can't merge", "resolve conflicts", "update branch with development", or invokes /rest-resolve, even mid-merge.
---

# rest-resolve — resolve conflicts without losing anything

The goal: **both sides' intent survives**. A conflict usually means two people changed the same place for different reasons, and normally both changes are wanted. When the two changes genuinely contradict each other (different values, different behaviour, one deletes what the other edits), that's a product or engineering decision, and it belongs to the user. Never decide it yourself, never pick a side because it looks newer, and never resolve a whole file with `--ours` or `--theirs` unless the user said to.

## 1. Find out what's being merged

- **A merge or rebase already in progress** (`git status` shows "Unmerged paths"): work on it as it is.
- **A PR number given**: `gh pr view <n> --json headRefName,baseRefName,mergeable`, then check out the head branch. Stop and ask if the working tree is dirty.
- **A branch given, or the current branch**: the target is normally `development`.

To start the merge:

```bash
git fetch origin
git merge origin/<base>      # normally origin/development
```

Use merge, not rebase. It keeps the PR's history and avoids a force-push.

List the conflicts with `git diff --name-only --diff-filter=U`.

## 2. Understand both sides before editing

For each conflicted file:

- the three versions: `git show :1:<path>` (common base), `:2:` (ours, the branch), `:3:` (theirs, development)
- why each side changed it: `git log --oneline <merge-base>..HEAD -- <path>` and `git log --oneline <merge-base>..MERGE_HEAD -- <path>`, then read the commits (and their REST tickets) when the intent isn't obvious

## 3. Classify each conflict hunk

| Kind                       | Example                                                                                                                                                              | Action                                                                                               |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| **Independent additions**  | both sides add imports, enum values, routes, permission keys, i18n keys, test cases                                                                                  | keep both; order them sensibly (alphabetical or by existing convention); remove exact duplicates     |
| **Compatible edits**       | one side renames a variable, the other adds a line using the old name                                                                                                | combine, and update the new code to use the rename                                                   |
| **One subsumes the other** | development refactored a function that the branch also patched                                                                                                       | apply the branch's patch onto the refactored version, and confirm the patch's behaviour is preserved |
| **Contradiction**          | different values for the same constant, different logic for the same rule, one side deletes or moves code the other edited, different migrations for the same column | **ask the user**                                                                                     |

When you're unsure which kind a hunk is, treat it as a contradiction and ask.

### Asking

Use `AskUserQuestion`, one question per contradiction (batch up to 4). Each question stands on its own: file and location, what the branch does (and why, from its commit or ticket), what development does (and why), and options such as "Keep branch version", "Keep development version", "Combine: <specific proposal>". Don't mark a recommendation unless one side is clearly a mistake. If you do, say why.

## 4. Special files

- **`yarn.lock`**: don't hand-merge it. Resolve `package.json` files first (keeping both sides' dependencies; a version clash is a contradiction to ask about), then `git checkout --theirs yarn.lock && yarn install` to regenerate it, and stage the result.
- **`packages/db/prisma/schema.prisma`**: merge both sides' models and fields. A field changed differently on each side is a contradiction. Then run `yarn workspace @rms/db generate`.
- **Prisma migrations**: migration folders don't conflict by name, but check them. If both sides added migrations, keep all of them, in timestamp order. If a branch migration's timestamp is older than one already on development, or both alter the same table or column, tell the user. It may need re-creating, and since development may already be deployed, don't rewrite migrations that are already on development.
- **Generated or built files**: regenerate them instead of merging.

## 5. Verify

```bash
git diff --check                           # whitespace and leftover markers
git grep -n -e '^<<<<<<< ' -e '^>>>>>>> ' -e '^=======$'   # must print nothing
yarn build --filter='./packages/*'
yarn lint && yarn typecheck && yarn test
```

If something fails because of the combination (both sides compile alone but not together), fix the integration and explain how. If the fix needs a decision, ask.

## 6. Commit and report

Commit with the default merge message (`git commit --no-edit`) or `REST-<n>: Merged development into REST-<n>-…`, with no Claude attribution (CLAUDE.md).

Report each conflicted file with how it was resolved (both kept / combined / user decision), the decisions the user made, and the check results. Then ask before pushing: "Push the merge to origin/<branch>?" Never force-push.
