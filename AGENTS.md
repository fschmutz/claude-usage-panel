# AGENTS.md

The house contract for every AI assistant working in this repository: Cursor,
Claude Code, Copilot, Codex, and whatever replaces them next.

This file is the contract. [`CLAUDE.md`](CLAUDE.md) is this repository's
working guide on top of it: commands, CI, the release path, and the
architecture (one pure contract, ported to JavaScript and Swift). Read both.
When they disagree on a house rule, this file wins; fix `CLAUDE.md`.

Humans: the same rules apply to you, in longer form, in
[`CONTRIBUTING.md`](CONTRIBUTING.md).

## 1. Start from the remote tip, never from what is on disk

Several people and several assistants share these repositories, and a cloned
working copy is stale the moment it is made.

```bash
git fetch origin main
git log --oneline origin/main -5
```

Read `origin/main`, branch from `origin/main`, and diff against `origin/main`.
If a file you were told about is missing from the checkout, the checkout is
behind: fetch before you conclude the file does not exist.

Before you write anything, check whether someone else already has uncommitted
work in the tree. `git status` costs nothing and prevents the worst class of
collision.

## 2. Direct to `main` for the owner, pull requests for everyone else

- **The owner pushes directly to `main`.** That is the norm in house
  repositories, and the ruleset example allows it: the repository admin role is
  a bypass actor. An assistant working for the owner commits atomically on
  `main` and hands the owner the push; it does not push on its own initiative.
- **Everyone else uses a branch and a pull request**: contributors other than
  the owner, and anyone at all when a ruleset without that bypass protects
  `main`. Branch off `main` and name the branch for the change: `feat/<slug>`,
  `fix/<slug>`, `docs/<slug>`, `chore/<slug>`. One pull request per concern; a
  diff nobody can hold in their head gets approved on trust, and trust is not
  review.
- Never force-push `main`, and never force-push a branch that someone else may
  have pulled.
- Do not merge your own pull request, do not enable auto-merge, and do not
  dismiss a review. A human decides when something lands.

## 3. Respect CODEOWNERS

`.github/CODEOWNERS` says who reviews what. Changing a file under `/.github/`,
`SECURITY.md`, `LICENSE`, or `.pre-commit-config.yaml`
changes the rules everyone else works under, so those paths are reviewed
separately and deliberately.

Never edit `CODEOWNERS` to route a review around its owner, and never weaken a
ruleset, a required check, or a secret-scanning gate to make a pull request
mergeable. If a gate blocks the change, the gate has found something.

## 4. No secrets, ever

- No credentials, tokens, private keys, AWS access keys, connection strings, or
  customer identifiers in the tree, in a workflow file, in an issue, or in a
  commit message.
- `gitleaks` is a hard gate. A finding is the bug: fix the change, never relax
  the config to land it.
- The clients read the user's own OAuth token read-only and never write it;
  tests use fixtures, never a real token. Workflows read secrets through
  `secrets.*` only.
- If a secret does reach a commit, stop and report it: see
  [`SECURITY.md`](SECURITY.md). Deleting it in a later commit does not remove it
  from history.

Example and placeholder values must be unmistakably fake. `EXAMPLE-NOT-A-REAL-SECRET`
is a placeholder; a plausible-looking key is a liability even when it is invalid.

## 5. Point at doctrine, do not clone it

House doctrine, platform runbooks, and the production CI estate live in the
repositories that own them. Link to them.

- This repository is public. Do not copy customer trees, customer
  configuration, or internal project or customer names into it: the
  `private-names` gate fails on them in files, commit messages and authors.
- Do not vendor another repository's documentation here so it can drift. A link
  that is occasionally stale beats a copy that is silently wrong.
- The attribution guard files are the one copy, kept byte for byte from the
  shared template repository: fix a rule there and copy it again, never fork it
  here (`CLAUDE.md`, CI).

## 6. Write in English

Every file, comment, commit message, pull request description, issue, and wiki
page in this repository is written in English, regardless of the language of the
conversation that produced it. The owner reads and reviews these repositories
in English, and a mixed-language tree is unreviewable.

Write plainly. Explain _why_ where the diff cannot. Skip the marketing voice.
No em-dash (U+2014) in any text file: the `no-em-dash` gate fails on it.

## 7. Commits

- Conventional commits: `feat(scope):`, `fix(scope):`, `docs(scope):`,
  `chore(scope):`, `ci(scope):`.
- Atomic, split by concern. One commit per concern.
- **No `Co-Authored-By` trailers and no assistant attribution.** Not in the
  commit message, not in the pull request body, not in a file header. The author
  of record is the human who owns the change.
- Never amend or force-push a commit that is already on `main`.
- Never bump a version or tag a release in a work commit. Work lands with a
  `CHANGELOG.md` `[Unreleased]` entry; `scripts/release.sh` is the only release
  path, and only on a `ci-gate`-green commit (`PUBLISHING.md`).

This one is enforced, not requested. The `attribution guard` job reads every
commit in the pull request, plus its title and body, and fails on an author or
committer address that is not in `.github/attribution-allow.txt`, on an author
or committer **name** that reads as a tool even when the address is fine, on a
`Co-authored-by:` trailer naming anybody else, and on an assistant footer: a
"Generated with …" line, an agent run link, the body markers a tool wraps a
description in. Commit as the human who owns the change, with that human's
name as well as their address, write the title and the description yourself,
and do not touch the allow-list to get a green check: adding the identity you
are running as, or deleting the file, is the one thing the rule exists to stop.

## 8. Before you open the pull request

```bash
pre-commit run --all-files
```

Then fill in the pull request template honestly. The checklist is the review,
not decoration: if you did not verify something, say so under _Notes for the
reviewer_ rather than ticking the box.

## 9. Scope discipline

Do what was asked. Do not reformat files you were not asked to touch, do not
rename things in passing, do not add a dependency to save three lines, and do
not add a workflow that a job in `ci.yml` could have done.

If the task turns out to need something outside its scope, say so and stop:
an unexpected change is worse than an unfinished one.

## 10. Screenshots are generated

The screenshots are rendered from fixtures, never captured by hand:
`docs/screenshot.svg` and `docs/og.svg` come from
`node scripts/screenshots/render.mjs`, and CI runs it with `--check`, failing
on drift.

- **When anything visible changes, re-render in the same commit.** The check
  catches drift from the fixtures; only you can catch a fixture that no longer
  shows the change.
- **Never put real data in a fixture.** No customer names, real people,
  account ids, hostnames, tokens, or usage pulled from a real login.

## Repository map

| Path                                     | What it is                                                         |
| ---------------------------------------- | ------------------------------------------------------------------ |
| `claude-usage-panel@fschmutz.github.io/` | The GNOME Shell extension; `lib/pure/` is the shared JS logic      |
| `macos/`                                 | The macOS app and `ClaudeUsageCore`, the Swift port of `lib/pure/` |
| `claude-code/`                           | Node clients: status line, `claudectl`, hooks                      |
| `mcp/`                                   | The MCP server                                                     |
| `tests/`                                 | JS tests and `tests/fixtures/`, the cross-port contract            |
| `wiki/`                                  | The documentation surface. Edit here, never in the GitHub wiki UI. |
| `.github/workflows/`                     | Active workflows. `ci-gate` is the one required check.             |
| `scripts/`                               | Install, release, and gate helpers invoked by workflows and humans |
| `docs/`                                  | The GitHub Pages site and generated screenshots                    |
