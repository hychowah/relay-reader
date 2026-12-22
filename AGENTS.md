# Relay reader: agent instructions

The [README](README.md) says what it is and how to run and check it. Read
[docs/architecture.md](docs/architecture.md) before adding code, and put new code where it says.

- No over-engineering: one user, a few devices, one server. Build what was asked, the simple way.
- One fast behaviour test for each behaviour. Run `npm run check`, `npm test` and `npm run test:browser`.
- Work in your own worktree and branch. Merging and pushing need the user's word.
- Registering the app, changing its ports or address, starting a service and installing system tools
  each need the user's word.
- Keep machine paths, addresses, personal details and books out of tracked files. Test books go in `tmp/`.
- Documents stay short and current: a change fixes what it makes stale.
- The pre-commit hook runs `python3 tools/check_structure.py --staged`. Fix a failure by removing the forbidden
  import, never by allowing it. A size note is a reason to look at a file, not to split it.
- The main session, named orchestrator, follows the orchestrate skill. Change sessions follow the deliver-change
  skill and send it their committed branch for review and merge.
