# Configuration

tidy reads two files:

- [`tidy.yml`](../tidy.yml) in your tidy repository holds the defaults for the whole instance.
- `.github/tidy.yml` in a repository overrides some of them for that repository. tidy reads it from the
  default branch only, so a pull request cannot change how it is reviewed.

Keys live only in the Worker. Change models here; change keys in `/admin`.

## What a repository can change

| Setting | In `tidy.yml` | In `.github/tidy.yml` |
| --- | --- | --- |
| `enabled` | yes | yes, `false` turns tidy off for the repository |
| `models.allowed` | yes | no |
| `triage.model`, `routes`, `review.model` | yes | yes, within `models.allowed` |
| `review.checks`, `review.image`, `review.extras` | `checks` and `image` | yes |
| `review.on_push`, `review.thread_replies` | yes | yes |
| `review.max_auto_reviews`, `limits.outsider_attempts_per_day` | yes | only lower |
| other `limits` | yes | no |
| `protected_paths` | yes | only add |
| `outside_fixes` | yes | yes |
| `safe_workflows` | no | yes |
| `security_notice` | yes | yes |
| `agent`, `require_ruleset` | yes | no |

## Models

```yaml
models:
  allowed: [opencode-go/*]       # wildcards allowed; repositories cannot pick anything else
triage:
  model: opencode-go/deepseek-v4.1-flash
```

Model names use OpenCode's `provider/model` form, with an optional `#variant`. Save the provider's key
in `/admin`: pick the provider, or pick **Other** and enter the variable OpenCode reads for it.
For DeepSeek on OpenCode Go, enable **Global** in **Settings → Privacy → Regions**.

## Routes

A cheap model with no tools reads each new issue and answers only with a kind and a size. The first
matching route decides what happens:

```yaml
routes:
  - when: { kind: [spam] }
    action: ignore
  - when: { kind: [security] }
    action: security-notice        # posts security_notice, asking for a private report
  - when: { kind: [question] }
    action: reply
    model: opencode-go/deepseek-v4.1-flash
  - when: { kind: [bug], size: [large] }
    action: fix
    model: opencode-go/deepseek-v4-pro
  - when: { kind: [bug, feature, docs] }
    action: fix
    model: opencode-go/deepseek-v4.1-flash
```

Kinds: `bug`, `feature`, `docs`, `question`, `spam`, `security`. Sizes: `small`, `medium`, `large`.
Actions: `fix`, `reply`, `ignore`, `security-notice`. An issue that matches no route is left alone.

## Reviews

```yaml
review:
  model: opencode-go/deepseek-v4.1-flash#low  # the part after # is the reasoning effort
  checks: ["bun install --frozen-lockfile", ["bun run typecheck", "bun test"]]
  image: node:22-bookworm         # container image for checks
  on_push: true                   # follow-up reviews of new commits
  max_auto_reviews: 5             # outsiders' pull requests: after 5 reviews only `@tidy review` starts one
  thread_replies: maintainers     # who gets an answer when replying to tidy's inline comments
```

Maintainers' pull requests have no cap on automatic reviews.

`thread_replies` is `maintainers`, `everyone` or `off`. With `everyone`, replies from people without
write access count towards their `outsider_events_per_day`. See
[Replies in review threads](how-it-works.md#replies-in-review-threads).

`checks` run on the pull request's code in a container without secrets, and the reviewer reads their
output. Pick commands that work offline and without credentials. The container has no `.git`, so a check
that compares against git history will fail there. For `extras`, see [Review extras](extras.md).

Commands run in order, in one copy of the code. Commands in an inner list, up to 8, run at the same time,
which makes reviews faster. Group only commands that do not write the same files.

## Fixes from outside issues

```yaml
outside_fixes: approve             # or auto
safe_workflows: [renovate-dist.yml]
```

When an issue thread includes text from people without write access, tidy posts the patch on the issue and
waits for `@tidy publish` instead of pushing (see [How it works](how-it-works.md#fixes-from-outside-issues)).

With `outside_fixes: auto` it waits only when a workflow uses secrets or a token with write access and runs
on pull requests or on tidy's `tidy/…` branches. A push workflow limited to other branches, such as
`branches: [main]`, does not count. A workflow without `permissions` counts as read-only, so use `auto` only
when the repository's default `GITHUB_TOKEN` is read-only. In `safe_workflows`, list workflows that use
secrets only on branches tidy never pushes, such as one limited to `renovate/` branches.

## Accounts and private repositories

```yaml
allowed_owners: []                 # for example [you, your-org] if the App is public
private_repos: false
```

`allowed_owners` lists the accounts and organizations whose repositories tidy works in. Leave it empty to
allow only the App's owner, which is all a private App needs. The Worker checks it before anything else,
and when someone else installs a public App, it suspends that installation so GitHub stops sending its
events.

Runs log the code they read in your tidy repository's Actions. While that repository is public, tidy
skips private repositories. Set `private_repos: true` only after you make your tidy repository private.
Both settings live only in `tidy.yml` and, like the limits, apply within 5 minutes.

## Limits

```yaml
limits:
  # Safety caps for everyone, maintainers included.
  runs_per_day: 300                  # workflow runs per UTC day across the instance
  runs_per_repo_per_day: 100         # workflow runs per UTC day in one repository
  # People without write access only.
  outsider_events_per_day: 10        # issues, pull requests, pushes and thread replies per person
  outsider_pushes_per_pr_per_day: 6  # follow-up reviews per pull request
  outsider_attempts_per_day: 2       # issues and pull requests tidy handles per person
```

The Worker checks the first four before it starts a run, so a refused event costs nothing but the
webhook. It reads them from `tidy.yml` on your tidy repository's default branch and picks up changes
within 5 minutes, without a redeploy. A value that is not a whole number keeps its default.

Maintainers are the repository's owner, tidy itself, and anyone the GitHub API reports with write,
maintain or admin access. Organization members with read or triage access only are not maintainers.
Maintainers' events only count towards `runs_per_day` and `runs_per_repo_per_day`. Commands such as
`@tidy fix` from anyone else are ignored before they use up a run.

## Protection

```yaml
protected_paths:                  # patches touching these are rejected
  - .github/
  - opencode.json
require_ruleset: false            # true: refuse to push where the default branch needs no approval
```

A trailing slash in `protected_paths` means a directory at the repository root; a bare name matches
that file anywhere.

## Agent

```yaml
agent:
  opencode: 2.2.7                 # exact OpenCode version installed in the agent container
  image: node:22-bookworm         # for fixes with a shell
  light_image: node:22-bookworm-slim  # for steps that only read files, such as reviews
  timeout_minutes: 30
```
