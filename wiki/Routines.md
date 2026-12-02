# Routines

`claudectl routine` reads the claude.ai cloud scheduled tasks ("routines") of
any saved login (see [[Accounts]]) and changes one routine's prompt, without
opening claude.ai and without switching the current login.

```text
claudectl routine list NAME [--json]          the routines of saved login NAME
claudectl routine get NAME ID [--json]        one routine: schedule, last run, prompt
claudectl routine update NAME ID --prompt-file FILE [--execute]
```

NAME's own stored token is used (refreshed first when stale, under the same
lock as every other refresh; the current login's token is never spent here),
with the organization from its saved account block.

## Changing a prompt

`update` is a dry run unless `--execute` is given. It prints the account, the
routine's name, schedule and next run, a unified diff of the live prompt
against the new one, and `Reversible: yes`.

FILE is either the new prompt as plain text, or a JSON object holding a
`job_config` (an update body, or a backup this command wrote), whose
`ccr.events[0].data.message.content` is taken. Only the prompt is ever sent:
the body is the routine's own `job_config`, read a moment before, with that one
field swapped, so a prompt change cannot drop the repositories, environment or
tools the routine runs with. A file whose `job_config` differs in anything
else is reported, and the difference is not sent.

With `--execute`:

1. It refuses inside a Claude Code session (`CLAUDECODE` set) and whenever
   stdin is not a terminal or `/dev/tty` cannot be opened.
2. You type the routine's name at that terminal. Anything else applies
   nothing. There is no flag, environment variable or pipe that answers it:
   a routine runs Claude under the account that owns it, so the change is
   the account owner's, typed.
3. The routine is read again; if its `job_config` moved since the diff, the
   write is refused.
4. The routine as it stood is saved, 0600, to
   `${XDG_STATE_HOME:-~/.local/state}/claude-usage-panel/routines/<id>-<timestamp>.json`
   (`~/Library/Application Support/claude-usage-panel/routines/` on macOS).
5. The update is sent, the routine read back, and the command exits 0 only
   when the three copies the server keeps (`job_config`, `derived_state`,
   `session_request`) all carry the new prompt; otherwise it prints `NOT LIVE`
   and exits 1. Both outcomes print the undo command: the same `update` with
   the backup as `--prompt-file`.
