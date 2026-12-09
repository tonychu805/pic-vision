#!/usr/bin/env bash
# GPU health log for the operator box (RTX 2000 Ada): samples nvidia-smi every
# INTERVAL seconds and appends one CSV row per sample to a daily file, so a
# pod_infer / runner job's heat, power and utilization can be looked at after
# the fact. nvidia-smi alone only shows "now".
#
#   scripts/gpu_monitor.sh log [INTERVAL]     foreground sampler (default 5s)
#   scripts/gpu_monitor.sh summary [DAY]      stats for a day (YYYY-MM-DD, default today)
#   scripts/gpu_monitor.sh start|stop|status  run the sampler as a user systemd unit
#
# Logs: cache/gpu_monitor/gpu_YYYY-MM-DD.csv (gitignored with the rest of cache/).
# power_cap / thermal_slowdown are nvidia-smi clock-event flags: power_cap
# active is normal on this 70 W card under load; thermal_slowdown active is not.
set -u
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)" || exit 1

LOG_DIR=cache/gpu_monitor
UNIT=picvision-gpu-monitor
HEADER="timestamp,util_pct,mem_util_pct,vram_used_mib,vram_total_mib,temp_c,power_w,power_limit_w,sm_clock_mhz,pstate,power_cap,thermal_slowdown,gpu_procs"
FIELDS="timestamp,utilization.gpu,utilization.memory,memory.used,memory.total,temperature.gpu,power.draw,power.limit,clocks.sm,pstate,clocks_event_reasons.sw_power_cap,clocks_event_reasons.hw_thermal_slowdown,clocks_event_reasons.sw_thermal_slowdown"

sample() {
  local row procs
  row=$(nvidia-smi --query-gpu="$FIELDS" --format=csv,noheader,nounits) || return 1
  # Collapse the two thermal flags into one column; keep the rest as-is.
  row=$(awk -F', ' -v OFS=, '{
    th = ($12 == "Active" || $13 == "Active") ? "Active" : "Not Active"
    print $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,th }' <<<"$row")
  procs=$(nvidia-smi --query-compute-apps=pid,process_name,used_memory --format=csv,noheader,nounits \
    | awk -F', ' '{ n = split($2, p, "/"); printf "%s%s:%s(%sMiB)", sep, $1, p[n], $3; sep = ";" }')
  echo "$row,\"$procs\""
}

cmd_log() {
  local interval=${1:-5} file
  mkdir -p "$LOG_DIR"
  echo "gpu_monitor: sampling every ${interval}s into $LOG_DIR/" >&2
  while true; do
    file="$LOG_DIR/gpu_$(date +%F).csv"
    [ -s "$file" ] || echo "$HEADER" >"$file"
    sample >>"$file" || echo "gpu_monitor: nvidia-smi failed at $(date -Is)" >&2
    sleep "$interval"
  done
}

cmd_summary() {
  local file="$LOG_DIR/gpu_${1:-$(date +%F)}.csv"
  [ -s "$file" ] || { echo "no log at $file" >&2; exit 1; }
  awk -F, 'NR > 1 {
      n++; u += $2; if ($2 > umax) umax = $2
      if ($6 > tmax) { tmax = $6; tmax_at = $1 }
      p += $7; if ($7 > pmax) pmax = $7
      if ($2 >= 50) busy++
      if ($11 == "Active") cap++
      if ($12 == "Active") { therm++; therm_at = $1 }
      if (n == 1) first = $1; last = $1
    }
    END {
      if (!n) { print "no samples"; exit }
      printf "window        %s -> %s (%d samples)\n", first, last, n
      printf "utilization   avg %.0f%%, max %d%%, >=50%% in %.0f%% of samples\n", u/n, umax, 100*busy/n
      printf "temperature   max %d C at %s (driver target 88 C)\n", tmax, tmax_at
      printf "power         avg %.1f W, max %.1f W\n", p/n, pmax
      printf "power-capped  %.0f%% of samples (normal under load)\n", 100*cap/n
      printf "thermal slow  %d samples%s\n", therm, therm ? " -- last at " therm_at " -- CHECK COOLING" : " (good)"
    }' "$file"
}

case "${1:-}" in
  log) shift; cmd_log "$@" ;;
  summary) shift; cmd_summary "$@" ;;
  start)
    systemd-run --user --unit="$UNIT" --working-directory="$PWD" \
      bash "$PWD/scripts/gpu_monitor.sh" log "${2:-5}" && echo "started $UNIT (logs in $LOG_DIR/)" ;;
  stop) systemctl --user stop "$UNIT" ;;
  status) systemctl --user status "$UNIT" --no-pager; ls -l "$LOG_DIR" 2>/dev/null | tail -3 ;;
  *) sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'; exit 2 ;;
esac
