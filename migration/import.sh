#!/bin/bash
set -eu
cd "$(dirname "$0")/.."
[[ -f transfer.haiwo ]] || { echo '请先把 transfer.haiwo 拖入左侧项目根目录'; exit 1; }
read -rs -p '请输入迁移码（粘贴时不显示），按回车：' code
echo
printf '%s' "$code" | node migration/receive.mjs
