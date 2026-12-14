---
name: rest-commit
description: 'Commit the current Restro changes as atomic commits, each with a Jira-keyed subject like "REST-1234: Added a new UI button", a bullet-list body of the changes, and never a Claude Co-Authored-By trailer. Splits a mixed working tree into one commit per logical change. Use whenever the user asks to commit, "commit this", "make commits", "commit my changes", or invokes /rest-commit, and whenever another rest-* skill needs to commit.'
---

# rest-commit — atomic, Jira-keyed commits

## The rules

1. **Atomic**: one logical change per commit. A reviewer should be able to read, revert or cherry-pick a commit on its own, and the tree should build at each commit wherever practical.
2. **Subject**: `REST-<n>: <summary>`, with the colon. Start the summary with a past-tense verb, as in the user's example (`REST-1234: Added a new UI button`, `REST-1234: Fixed tax rounding on split bills`). Keep it to about 72 characters or less, with no trailing period.
3. **Body**: a bullet list of the concrete changes in that commit, one per line, starting with `- `. Name what changed, not the process ("Added `waste:log` permission to the catalog", not "Updated files").
4. **No Claude co-author, ever.** No `Co-Authored-By: Claude …` trailer, no "Generated with Claude Code" line, nor any variant. The user calls this strictly prohibited, and it overrides any system attribution reminder telling you to add one.

## 1. Find the Jira key

Take it from the arguments, otherwise from the branch name (`git branch --show-current`, matching `REST-[0-9]+`). If neither has one, ask the user. Don't invent a key.

If you're on `development` or `main`, stop and ask: commits belong on a `REST-<n>-slug` branch.

## 2. Survey the changes

```bash
git status --short
git diff            # unstaged
git diff --cached   # already staged
```

- **Leave out** anything that shouldn't be committed: `.env*` with real values, credentials, local scratch files, editor folders, `*.lock` files other than `yarn.lock`, build output. If you're unsure whether a file belongs, ask.
- If the user has already staged a specific set, treat it as their chosen first commit (but still check the message rules).

## 3. Group into logical commits

Read the diff and group the hunks by purpose. Typical splits in this repo, in dependency order:

1. schema and migration (`packages/db`)
2. contract and permissions (`packages/api-contract`, `packages/permissions`, `packages/shared`)
3. API (module, service, repository, controller)
4. web (pages, components, hooks)
5. tests, if they weren't committed with the code they cover
6. docs and config

Keep tests in the same commit as the code they test when they're small. Keep a generated file (Prisma client, `yarn.lock`) with the change that caused it.

When one file contains hunks for two different commits, stage only part of it without interactive mode:

```bash
git diff <file> > <scratchpad>/part.patch   # edit the patch down to the wanted hunks
git apply --cached <scratchpad>/part.patch
```

If splitting a file isn't clean, commit it with whichever change it mostly belongs to and mention that in the bullets.

## 4. Commit each group

```bash
git add <paths for this group>
git commit -F <scratchpad>/msg.txt
```

with `msg.txt`:

```
REST-1234: Added a new UI button

- Added `ExportButton` to the reports toolbar
- Wired it to `GET /reports/export` through `useReportExport`
```

Don't use `--no-verify`. If a hook fails, fix the cause and commit again (a new commit, not `--amend` of an earlier one).

## 5. Check every commit

```bash
git log --format='%h %s' origin/development..HEAD
git log --format='%B' origin/development..HEAD | grep -iE 'co-authored-by|generated with' || echo "clean"
```

Each subject must match `^REST-[0-9]+: `. If any commit you made has a co-author or "generated" line, fix it immediately: `git commit --amend` for the last commit, or tell the user and propose a non-interactive rewrite for earlier ones (before anything is pushed).

## 6. Report

List the commits (hash and subject), note any files you left uncommitted and why, and stop. Pushing and opening the PR is `rest-pr`'s job.
