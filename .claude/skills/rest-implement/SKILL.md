---
name: rest-implement
description: Implement a Restro Jira ticket (REST-123 / restaurant-dev.atlassian.net link), a finalized implementation plan from the conversation, or an identified task, straight from the plan and without exploring the codebase. If the plan isn't enough to write the code, it stops and asks permission to explore. Creates the REST branch from development, commits atomically, and runs lint, typecheck and tests. Use whenever the user says "implement", "build", "start on", "code this", "go ahead" for a ticket, plan or task, or invokes /rest-implement.
---

# rest-implement — write the code from the plan

Running this skill is the user's explicit go to write code. Your job is to execute a plan that has already been written, normally by `rest-plan` into the ticket's **Implementation plan** section, **without exploring the codebase**. Planning already paid for exploration, so repeating it wastes the user's time and can drift from what they approved.

Jira: cloudId `0096224b-5e80-46ff-b44c-b3f0196c0afa`, project `REST`.

## What "no exploration" means

- **Allowed**: opening the exact files the plan names in order to edit them (you must read a file before editing it), and running the build, lint and test commands.
- **Not allowed without asking**: grep/glob searches, Explore or other subagents, or reading files the plan doesn't name just to find out how something works.

If you hit a gap you can't fill from the plan and the named files, stop and ask. Don't guess, and don't quietly go looking.

## 1. Get the work item

In order of precedence:

1. **A REST key or Jira URL in the arguments**: fetch it with `getJiraIssue` (`view: "full"`) and `listJiraIssueComments`. The plan is the `## Implementation plan` section of the description. Later comments may amend it, and the newest wins.
2. **A plan or task finalized earlier in this conversation**: use that. If it isn't tied to a ticket number, ask which REST key to use for the branch and commits.
3. **Nothing given**: ask for the Jira ticket URL or key, and stop until you have it.

## 2. Check that the plan is sufficient (before touching anything)

Read the whole plan and list, for each step, what you'd need to write it. The plan is **insufficient** if any step:

- refers to code by description only ("the order service", "the existing guard") with no path or name
- needs a signature, schema shape, permission key, route or migration name that isn't given and isn't in a named file
- has no plan at all (the ticket is only a story, bug or task description)

If it's insufficient, don't start coding. Ask with `AskUserQuestion`, naming the specific gaps:

- "Explore the codebase for the missing context" (recommended when the gaps are small and local)
- "Run rest-plan first" (when there's no real plan)
- "I'll answer the gaps myself"

Only explore after they pick that option, and limit it to the gaps you listed.

## 3. Set up the branch

```bash
git checkout development && git pull --ff-only
git checkout -b REST-<n>-<short-kebab-slug>
```

Branch names never use the `feature/` prefix. If a branch for this ticket already exists, switch to it and continue there. Don't create a second one. If the working tree is dirty, stop and ask.

If the Jira ticket is in "To Do", move it to "In Progress" with `transitionJiraIssue` (`targetStatus: {"name": "In Progress"}`). If that fails, mention it and carry on.

## 4. Implement step by step

For each plan step, in order:

1. Make the change exactly as planned. If the plan turns out to be wrong once you're in the file (a function was renamed, or a type doesn't fit), make the smallest faithful adjustment and note it for the final report. If the deviation changes behaviour, scope or the data model, stop and ask.
2. After schema edits, run `yarn workspace @rms/db generate`, then `yarn workspace @rms/db migrate:dev --name <name from plan>`. Never edit the database by hand.
3. After editing `packages/*`, rebuild them (`yarn build --filter='./packages/*'`) before running Jest in the apps. Tests resolve the built packages.
4. Run the tests for the area you changed, once (`yarn workspace <name> test -- <path>`). Save the full suite for §5.
5. Format the files you changed (`yarn prettier --write <files>`); CI and the pre-push hook both check formatting.
6. Commit when the step is done, following the `rest-commit` skill's rules:
   ```
   REST-<n>: <past-tense summary>

   - <change>
   - <change>
   ```
   Make each commit one logical change, with no Claude attribution (CLAUDE.md).

## 5. Verify

```bash
yarn lint && yarn typecheck && yarn test
```

Run this once. Fix what you broke and re-run only what failed. If something fails for a reason unrelated to this change, say so and show the output; don't mask it. Then do the plan's manual verification steps if you can (the `run` skill can start the app).

## 6. Report and stop

Report:

- the branch name and commits (`git log --oneline development..HEAD`)
- any deviations from the plan and why
- results of lint, typecheck and tests (pass, or the failures verbatim), naming any relevant integration suites that were skipped because `RESERVATION_TEST_DATABASE_URL` isn't set
- anything left undone

Then ask whether to raise the PR. Don't push or open it until they say yes. When they do, follow the `rest-pr` skill.
