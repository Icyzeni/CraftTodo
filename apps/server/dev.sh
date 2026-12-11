#!/usr/bin/env bash
# 开发启动脚本：读取同目录 .env 后启动后端（Git Bash / WSL 下运行）
# 用法：在 server/ 目录执行 bash dev.sh，或从仓库根目录 bash server/dev.sh
cd "$(dirname "$0")" || exit 1

set -a
[ -f .env ] && source .env
set +a

: "${TODOIST_JWT_SECRET:?请先在 server/.env 中设置 TODOIST_JWT_SECRET}"

echo "[dev] db=${TODOIST_DB:-todoist.db} | port=${PORT:-8787} | origin=${TODOIST_ALLOWED_ORIGIN:-http://localhost:3000} | admin=${TODOIST_ADMIN_EMAIL:-（未指定）}"
exec cargo run
