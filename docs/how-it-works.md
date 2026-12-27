# How tidy works

tidy runs on GitHub Actions in your copy of this repository, plus a small Cloudflare Worker that
receives GitHub webhooks and holds the keys. The agent is [OpenCode](https://opencode.ai).

```text
GitHub event ──▶ Worker ──repository_dispatch──▶ tidy workflows in your tidy repository
(issue, PR,       checks the signature,           gate     reads the thread, decides trust, snapshots the code
 @tidy comment,   holds the App key and           issue    triage, then a fix or reply, in one job
 review reply)    model keys, applies the         plan     picks arguments for review extras
                  run limits                      review   OpenCode in a container
                                                  thread   answers a reply to an inline comment
                      │                           checks   your repo's tests, no credentials at all
                      └── per-job credentials ─── publish  the only job with write access
```

## Credentials

Each job asks the Worker for exactly what it needs by presenting its GitHub Actions OIDC token. The
Worker checks which workflow file the job runs and hands out:

| Workflow | Gets |
| --- | --- |
| `gate.yml` | a read-only token for the target repository |
| `agent.yml` | the model keys, and no GitHub token |
| `plan.yml` | the model keys marked for everything or for planning, for [interactive extras](extras.md#interactive-extras) |
| `publish.yml` | a token that can push a new branch and comment, for one repository, a few times per run |
| `checks.yml` | nothing |

Credentials are encrypted to a key that exists only inside the requesting job (X25519 and AES-GCM), and
the OIDC token is bound to that key, so a leaked OIDC token is useless.

## Issues

1. The Worker checks the [run limits](configuration.md#limits), reacts with 👀 and starts a run. Once the
   gate decides to look at the issue, tidy posts a status note with a link to the run.
2. The gate reads the thread and decides whether everyone in it can already push to the repository.
3. Triage classifies the issue by kind and size, and a [route](configuration.md#routes) picks the
   action: fix, reply, a security notice, or nothing. The fix or reply runs in the same job, as a
   separate OpenCode session.
4. For a fix, OpenCode edits a copy of the code. It gets a shell only when the whole thread comes from
   people with write access.
5. `publish.yml` checks the patch again, pushes a new `tidy/issue-…` branch, opens the pull request and
   edits the status note into "I opened #N with a fix". The 👀 becomes 🚀, or 😕 when something failed,
   and the note then says what went wrong, with a link to the run. If tidy only replies, or leaves the
   issue alone, it deletes the note. It leaves alone spam, and issues that nothing in the repository can
   solve, such as a problem with one user's account. After `@tidy fix` it explains the latter instead.

When the model provider refuses tidy's key, for example because the plan's usage is used up, or no longer
offers the configured model, tidy says so on the issue or pull request, mentions the tidy admin, and
changes nothing.

The commit credits the issue author with a `Reported-by:` trailer for bugs, or `Suggested-by:` for
anything else, and the pull request thanks them. tidy does not use `Co-authored-by:`, because the issue
author did not write the code.

## Pull requests

Pull requests are reviewed when they open, reopen or leave draft. Pull requests opened by other bots, such
as Renovate or a release bot, are skipped, also when a person pushes to them; the `tidy:review` label or
`@tidy review` asks for a review anyway. While a review runs, a status note links
to the run; afterwards it names the reviewed commit and the verdict. Each pull request has one such note,
which later reviews edit instead of adding new ones. Reviews start with a verdict, list
findings, report the [checks](configuration.md#reviews), and put inline comments on the changed lines.
For small, certain fixes an inline comment carries a GitHub suggestion that the author can commit with
one click. [Review extras](extras.md) can add files such as before and after GIFs.

New commits get a follow-up review of just those commits, which says what they fixed and what is still
open. If they merge the base branch in, tidy leaves out what the merge brought and reviews only the
author's part, resolved conflicts included; a push with nothing but such a merge gets no review. A push
during a review cancels it, so a burst of commits gets one review. Closing or merging the pull request
cancels it too. A pull request from someone without write access gets at most `review.max_auto_reviews`
automatic reviews, and at most `limits.outsider_pushes_per_pr_per_day` follow-ups a day; after that a
maintainer can comment `@tidy review`. Maintainers' pull requests have no such caps.

Every review reads the inline review threads too: tidy's earlier comments, the replies to them, and
whether each thread is resolved. If a maintainer declined a finding with a reason, or resolved its
thread, tidy does not raise it again unless new code changes the situation. As a backstop, tidy never
posts a new inline comment on the same file near such a thread, or with the same suggestion; the
finding can still appear as one line in the review.

## Replies in review threads

When someone replies to one of tidy's inline comments, tidy answers in the same thread. It reads the
thread, the code at the pull request's latest commit and the diff. Then it either concedes, and resolves
the thread, or explains once, briefly, why the comment still holds. A reply such as thanks gets no
answer. tidy does not push, run checks or post a new review for a reply.

[`review.thread_replies`](configuration.md#reviews) decides whose replies count: `maintainers` (the
default), `everyone`, or `off`. Replies from people without write access count towards their
`limits.outsider_events_per_day`. tidy answers at most twice per thread, never in a resolved thread,
and never in threads someone else started.

## Commands

Comment on an issue or pull request. Only people with write access can run commands.

| Comment | Effect |
| --- | --- |
| `@tidy fix` | Attempt a fix for an issue, even one triaged as a question |
| `@tidy review` | Review the pull request again |
| `@tidy publish` | Open the pull request for a patch tidy posted for approval (within 7 days) |

tidy skips pull requests from other bots, such as Renovate or Dependabot. Add the `tidy:review` label to
one to have it reviewed; adding labels needs triage access, so this counts like a maintainer's command.
Renovate can add the label itself, for example to major updates:

```json
{ "matchUpdateTypes": ["major"], "automerge": false, "addLabels": ["tidy:review"] }
```

## Fixes from outside issues

Pull requests from tidy are branches in your repository, so your CI runs on them like on your own
branches, including any secrets it uses. That is fine for ordinary CI, but a fix written from an
outsider's issue could be steered into code that leaks those secrets.

So when an issue thread includes text from people without write access, tidy posts the patch as a comment,
and a maintainer opens the pull request by commenting `@tidy publish`. The comment pins the patch by its
hash, so only what you read gets published. The pull request gets a `tidy: untrusted` label and a warning.
A patch over 50,000 characters does not fit in the comment, so `@tidy publish` does not work for it; the
comment links to the run, where you can download it.

With [`outside_fixes: auto`](configuration.md#fixes-from-outside-issues) tidy reads your workflows first and
opens the pull request right away when none of them would give the change secrets or a write token.
