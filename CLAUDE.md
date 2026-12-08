# pic-vision — project conventions

Pickleball Rally Cutter: turns a two-hour fixed-camera pickleball session into a highlight reel from one command. This is a **prototype** (see `PRD.md` §1) — one operator, one camera, one court, CLI only.

## Docs map — which file is authoritative for what

| Question | Read this |
|---|---|
| **Start here — plain-language status, what to pick up next** | `PROGRESS.md` (a pointer — the actual entries are `progress/MM.DD progress overview.md`, one file per day, newest last) |
| What and why (requirements) | `PRD.md` |
| How it's built (architecture, repo layout) | `TECH_SPEC.md` |
| Why a past decision was made | `DECISIONS.md` (ADR log, append-only) |
| What a specific run measured | `EXPERIMENTS.md` (append-only) |
| What footage/labels exist, what's been used to train or fine-tune a model | `FOOTAGE_INVENTORY.md` (maintain alongside the data, not after the fact) |
| What's built vs. not, original Phase 0–1 gate status | `CHECKLIST.md` — for anything after Phase 1 (current detection-quality and direction work), Linear's `pic-vision` team / `Rally Detection Accuracy` project is authoritative instead; `CHECKLIST.md` was never extended past the original phase gates |
| Rally-labeling rules | `LABELING.md` |
| Post-prototype direction (exploratory, not committed) | `STRATEGY.md` |
| How to run the tools | `README.md` |

Record every scored run in `EXPERIMENTS.md`, even — especially — bad numbers; the point is to stop re-learning the same thing twice. A durable conclusion from an experiment gets an ADR in `DECISIONS.md` that links back to it, and — if it changes what to do next — an entry in that day's `progress/MM.DD progress overview.md` (create the day's file if it doesn't exist yet; add a new dated file for a new day rather than editing an old one). All three exist because they serve different readers (raw record / durable rationale / plain-language status); when correcting something, update the one that's actually wrong first, then check whether the other two need a matching update rather than assuming they don't.

## Pipeline state

TrackNet (RunPod GPU inference, `src/tracknet.py`) is the active ball detector. The YOLO path is retired to `archive/` and not maintained.

Detection flow: `predictions.csv` → court gate (`src/calib.py`'s `court_wedge`, perspective-aware — prefer this over the older flat `court_x_range`) → `track_ball` (teleport/re-acquisition confirmation) → `crossing_times` → `cluster_crossings`. Shipped default: `gap_sec=3.0`, `min_crossings=6` (tuned on IMG_7743 — see `DECISIONS.md` ADR-048).

## Scoring rallies

Match predictions to labels at **IoU ≥ 0.5** (`TECH_SPEC.md` §11) — that's the spec'd threshold. Looser thresholds (0.3) have shown up informally in past `EXPERIMENTS.md` entries; treat any precision/recall number in there as IoU≥0.3 unless the entry says otherwise, and use 0.5 for anything new.

## What's committed vs. regenerated

See `.gitignore` for the full list. In short: commit `eval/labels/*.jsonl` (hand labels — ground truth) and `calib/*.json` (per-camera calibration — expensive manual re-click if lost). Never commit video (`*.mp4`/`*.MOV`/`*.mkv`), `cache/`, or `clips/` — all regenerable from footage + `scripts/pod_infer.py`.

## Testing

`python3 -m pytest -q` or `make test`. Tests live in `tests/`.

## Reporting repo state

PRs are merged on GitHub, which moves `origin/main` but not the local `main`, so
the local `main` is routinely stale. Before saying whether a branch is merged,
ahead/behind, or unpushed, run `make repo-status` — it fetches first, then
compares against `origin/main`. Never judge merge state from the local `main`
or from an old fetch (on 2026-10-11 that called five merged branches
"unmerged"). A squash-merged branch still reads "NOT merged" there; confirm
those on GitHub.

After a PR you opened merges, run `make sync-main`: it fast-forwards local
`main` and deletes provably-merged local branches, refusing on a dirty tree.
Never commit on `main` itself.

## Delivery and release gates

**Merging to `main` here is a production deploy, and anything production-level goes
through staging first.** On every push to `main`, `.github/workflows/pod-deps.yml`
uploads `src/` + `scripts/` to the `pic-vision-pod-code` R2 bucket and repoints
`latest.json`. The console (`lib/podCode.ts`) hands that code to every new reel pod.

Pipeline staging exists since 2026-10-26. A push to the `staging` branch (by the
operator; never commit to `staging` itself) writes `staging.json` instead. Only the
staging console reads that pointer, and only `pic-vision-orchestrator-staging` uses it,
with staging buckets and the staging DB. See the console repo's `CLAUDE.md`,
"Pipeline staging". The `staging` branch is disposable: `main` plus the one change
under review.

- Before proposing a merge, state what it ships. A change that reaches the pod
  (anything in `cloud_pipeline/pod_deps.py`'s file list) must have run through
  staging first: pushed to `staging`, a reel job run on the staging site, the
  result checked. Only then propose the PR to `main`.
- "Flag off" or "behaviour unchanged" lowers risk; it does not replace staging.
- If staging can't exercise the change, say so and get the operator's explicit
  go-ahead before proposing a merge.

The cloud console has a real staging flow; follow its `CLAUDE.md`.

`main` is the integration branch, not a scratchpad. Put a code, configuration,
database, workflow, or documentation change on a short-lived branch and merge it
through a PR, including when the author and reviewer are the same person. The PR
must state the user-visible or operational effect, the verification actually run,
and any rollout or rollback step. Keep the implementation, tests, migration (if
any), and necessary documentation together so the change is reviewable as one
unit; an ADR records a settled decision, not an investigation in progress.

Before merging, run the relevant automated checks locally and require them in CI.
At minimum, changes to the Python path run `make test`; desktop changes run
`npm test` from `desktop/`; and a release candidate builds its distributable
artifact. A green unit suite is not sufficient for a packaging, IPC, camera, or
cloud-integration change: exercise the relevant end-to-end or installed-artifact
smoke path and record the result. When an incident finds a missing check, add an
automated regression gate before the next release when practical; otherwise log
the explicit temporary manual gate and its owner.

Release candidates are built and tested from a specific commit, then that exact
artifact is promoted. Do not use a public version tag as the first test of a
commit or publish an artifact that has not passed its required checks. Record the
commit SHA, test/acceptance evidence, artifact version, rollout observation, and
rollback procedure in the release notes or that day's progress entry. An urgent
production fix may bypass the normal PR sequence only when the reason, scope,
verification, and follow-up PR/check are recorded immediately afterward.

## Verifying a root-cause or precision/recall claim

Judge rally-vs-dead-time calls from actual video playback, not still frames — a stills-based verdict has already been wrong once on this project (see `EXPERIMENTS.md`, the IMG_7744 false-positive review). A lead from a still frame is not a verdict until someone has watched the clip.

## Security changes: remove the secret, then prove it still works

A security fix that removes data is only half done. On 2026-09-06 the desktop's
camera passwords were stripped from everything the renderer receives (ADR-088,
correctly). The next morning every camera read "Not answering", because the
renderer hands that same stripped object back to the connection check — which
then authenticated with no password. Live view was unaffected: it passes an id
and reads the real record in the main process.

Three things follow, and only the first two are enforced:

- **A gate, `electron/ipc-contract.test.js`**: every IPC handler taking an
  object from the renderer must be classified as receiving either a *stored*
  entity (must call `withStoredSecrets()`) or *freshly-typed input*. A new
  unclassified handler fails the suite. Prefer the immune shape — take an id,
  read the record in main (`liveview:start`).
- **A gate, paired assertions**: a test proving a secret is gone must sit
  beside one proving the feature still works without it. `redaction.test.js`
  asserted removal, passed, and the app was broken. Removal is not correctness.
- **Guidance, not a gate — an anomaly appearing right after your change is
  your change until proven otherwise.** The "Not answering" badges were on
  screen in a screenshot one turn after the commit that caused them, and were
  explained away as pre-existing bad credentials. Note that
  `feedback_verify_mechanisms_rigorously` already said as much and was loaded
  in context at the time; written guidance has a real failure rate, which is
  why the two items above are tests instead.

## Where new files go

- **Root**: tools an operator runs directly as a primary workflow step (`calibrate*.py`, `label*.py`) plus the docs/config listed in `TECH_SPEC.md` §12.
- **`scripts/`**: one-off analysis, diagnostics, and parameter sweeps — not part of the core run-a-session flow.
- **`archive/`**: retired code, kept for reference, not imported by anything active (see `archive/README.md` for why each entry was retired).

`TECH_SPEC.md` §12 is the authoritative repo-layout tree (per the docs map above) — it had drifted badly out of date (still describing the pre-`ADR-046` design) until a 2026-08-21 repo-hygiene pass fixed it. **Update that tree in the same change that adds or moves a top-level file or directory**, not later — that lag is exactly how the drift happened.

## Subagent worktrees

If you spawn a subagent with `isolation: "worktree"`, its work-in-progress lives only in that worktree until you land it. Don't leave a finished worktree orphaned under `.claude/worktrees/`: either land its useful output onto `main` (commit or copy, per the rule above) and remove the worktree (`git worktree remove`, then delete the branch), or discard it outright if the work wasn't kept. An orphaned worktree with uncommitted scratch files was exactly what a 2026-08-21 repo-hygiene review found and had to reconstruct from scratch.
