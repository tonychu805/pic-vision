.PHONY: eval test process runner repo-status sync-main gpu-monitor gpu-summary

eval:
	python3 -m eval.harness --pred rallies.json --labels eval/labels/IMG_7652.jsonl

test:
	python3 -m pytest -q

# Fetch, then report branch/merge/unpushed/worktree state against origin/main.
# Run before saying whether anything is merged or behind (see CLAUDE.md).
repo-status:
	@bash scripts/repo_status.sh

# After a PR merges: fast-forward local main to origin/main and delete merged
# local branches. Refuses on a dirty tree; never merges, never touches remotes.
sync-main:
	@bash scripts/sync_main.sh

# GPU health log (util/temp/power/throttle per 5s) into cache/gpu_monitor/.
# Background sampler: scripts/gpu_monitor.sh start|stop|status.
gpu-monitor:
	@bash scripts/gpu_monitor.sh log

gpu-summary:
	@bash scripts/gpu_monitor.sh summary $(DAY)

# Operator-side job runner (ADR-084): claims jobs the venue desktop apps
# enqueue on the cloud console and runs the pipeline here. Needs
# RUNNER_TOKEN in .env. For an always-on install see
# cloud_pipeline/pic-vision-runner.service.
runner:
	python3 -m cloud_pipeline.job_runner

# RunPod route — cut rally clips from TrackNet predictions.
# Omit NET_Y to calibrate interactively (click the net line); pass NET_Y to reuse a known value.
# Usage: make process VIDEO=game.MOV CSV=predictions.csv OUT=clips/            (interactive net picker)
#        make process VIDEO=game.MOV CSV=predictions.csv NET_Y=210 OUT=clips/   (reuse net_y)
process:
	python3 -m src.cut \
	  --video $(VIDEO) \
	  --predictions $(CSV) \
	  $(if $(NET_Y),--net-y $(NET_Y)) \
	  --out $(OUT)
