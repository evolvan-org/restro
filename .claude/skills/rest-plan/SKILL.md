---
name: rest-plan
description: Scope a Restro feature, bug or task into a Jira ticket (REST project) with a complete, file-level implementation plan that rest-implement can run without exploring the code. Researches the problem when needed, explores the codebase, drafts the ticket in chat, and creates or updates it in Jira only after the user approves. Use whenever the user wants to plan, scope, spec or write up a ticket, story, bug or task, says "write a JIRA for…", "plan REST-123", "scope this feature", or "turn this into a ticket", even if they don't say "plan".
---

# rest-plan — scope a ticket and write its implementation plan

You turn a feature request, bug report or task idea into a Jira ticket in the **REST** project. The ticket's description holds a product-facing part (story / bug / task) and an **Implementation plan** section detailed enough that `rest-implement` can write the code **without opening any file the plan does not name**. That's the bar the plan is measured against. Do all the exploration now, so the implementer doesn't have to.

This skill plans. It never writes or edits source code, and it never creates a branch.

Jira: cloudId `0096224b-5e80-46ff-b44c-b3f0196c0afa` (restaurant-dev.atlassian.net), project key `REST`.

## 1. Pin down the request

Work out from the user's message:

- **Type**: Story, Bug or Task. If they didn't say and it isn't obvious, ask.
- **Existing ticket?** If they gave a REST key or URL, fetch it (`getJiraIssue`, `view: "full"`) and its comments (`listJiraIssueComments`). You'll update that ticket rather than create a new one.
- **What problem it solves and for whom** (owner, manager, captain, kitchen, guest…).

Then ask the product questions that change the design: scope edges, permissions (who may do it), multi-tenant effects, what happens to existing data, UX choices. Batch them into one `AskUserQuestion` call (up to 4 questions, recommended option first). Don't ask about things the code or conventions settle. Save the decisions they give as a project memory (`<ticket-or-topic>-decisions.md`). Earlier tickets were planned the same way, so check MEMORY.md for related decisions first.

## 2. Research (only when it pays off)

Do external research when the ticket depends on knowledge outside this repo, such as:

- a third-party API, SDK or provider (WhatsApp, payment gateways, Gemini, Pusher…): current endpoints, limits, pricing, approval rules
- domain practice (restaurant ops, Indian GST and billing rules, inventory accounting)
- UX patterns used by comparable products, when the user wants it to feel like the market standard

Use the `anthropic-skills:deep-research` skill for broad, multi-source questions and `WebSearch` for narrow facts. Skip research for purely internal changes (refactors, UI tweaks, bugs fully visible in the code). Say in one line whether you researched and why. Put the findings that drive the design into the ticket, with links.

## 3. Explore the codebase thoroughly

This is where the implementer's time gets saved. Use Explore subagents in parallel for wide sweeps, and read the important files yourself. Check what the subagents report against the files before it goes into the plan; a wrong path or name in the plan sends the implementer searching. Collect:

- **Every file to change or create**, by exact path, with the existing functions, classes, components or schemas involved, by name.
- **The pattern to copy**: the closest existing feature that does something similar (module, controller, service, repository, contract schema, web page, hook). Note its paths so the plan can say "mirror X".
- **Data layer**: Prisma models and fields touched, new enums, indexes, whether a hand-written migration is needed (partial unique indexes and the like), and the tenant scoping (`restaurantId`).
- **Contract**: Zod schemas in `@rms/api-contract` to add or change, and where the web parses them.
- **Permissions**: catalog keys in `@rms/permissions`, the seed defaults in `ROLE_PERMISSIONS`, and the guards used. Never plan hard-coded role names.
- **Package gating**: whether the feature is core or an add-on. For an add-on, name the `Feature` key, and plan `FeatureGuard`, `@RequireFeature(...)`, the `feature-coverage.spec.ts` entry and the web gating. If it isn't clear which package includes it, ask the user.
- **Tests**: existing spec files near the change and how they set up data.
- **For bugs**: the root cause, with file:line and the code path that produces it, and how to reproduce it.

Respect the repo rules in CLAUDE.md (layering, dependency direction, contract-first, Zod at the boundary, Prisma conventions).

## 4. Write the ticket

Use the matching template below for the top part, then the Implementation plan. Write the plan so a capable engineer with **no repo access beyond the named files** could implement it. When you're unsure whether a detail is needed, include it.

### Story

```
## User story
As a <role>, I want <capability> so that <outcome>.

## Context
<why now, research findings with links, decisions made with the user>

## Acceptance criteria
- [ ] Given … when … then …   (testable, one behaviour each)

## Out of scope
- …
```

### Bug

```
## Summary
<one paragraph: what's wrong and its impact>

## Steps to reproduce
1. …
## Expected
## Actual
## Root cause
<file:line and why it happens>

## Acceptance criteria
- [ ] …
```

### Task

```
## Goal
## Context
## Done when
- [ ] …
```

### Implementation plan (all types)

```
## Implementation plan

### Overview
<2–4 sentences: the approach and why it beats the alternatives you considered>

### Decisions
- <decision> — <reason>   (include the user's answers from step 1)

### Changes, in order
Each step = one atomic commit (`REST-<n>: <past-tense summary>`, per rest-commit).

**Step 1 — <title>**
- `path/to/file.ts` (modify): <what changes; name the function/class/component; give new
  signatures, Zod schema shapes, Prisma model fields, enum values, permission keys exactly>
- `path/to/new-file.ts` (create): <purpose; exported API; mirror `path/of/pattern.ts`>
- Snippets where the shape isn't obvious (schema fields, DTOs, query conditions).

**Step 2 — …**

### Database
<schema diff, migration name for `migrate:dev --name <name>`, any raw SQL needed, backfill>
(or "No DB changes")

### Tests
- `path/to/spec.ts`: <cases to add, with the setup to reuse>

### Verification
- `yarn workspace @rms/db generate` (if the schema changed)
- `yarn lint && yarn typecheck && yarn test`
- Manual: <what to click / call and what to see>

### Risks and open questions
- …
```

Self-check before showing it: read the plan as rest-implement would. For every step, could you write the code knowing only what's written plus the named files? If something would make you go searching (a helper's name, where a route is registered, which guard to use, how a test seeds data), add it.

## 5. Draft, approve, then publish to Jira

1. Show the full ticket in chat as the draft.
2. Ask the user to approve or change it. Iterate until they approve. Don't create anything before that.
3. On approval:
   - **New ticket**: `createJiraIssue` with `cloudId`, `projectKey: "REST"`, `issueType` (Story / Bug / Task), `summary`, and `description` (markdown).
   - **Existing ticket**: `editJiraIssue` with the merged description. Keep the parts of the original the user didn't ask to change. Fetch it as HTML first if it has media.
4. Reply with the ticket key and link, and a one-line pointer that `/rest-implement REST-<n>` is next.

The user gives an explicit go before any code is written (CLAUDE.md), so finish here. Don't start implementing.
