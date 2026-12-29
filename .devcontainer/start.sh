#!/bin/bash
set -eu
umask 077
state="${HAIWO_STATE:-/workspaces/.haiwo-erp}"
mkdir -p "$state"
nohup flock -n "$state/run.lock" bash .devcontainer/run.sh "$state" >>"$state/service.log" 2>&1 </dev/null &
