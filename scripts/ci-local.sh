#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

step() { echo "==> $1"; }

step "ruff check ."
ruff check .

step "pytest -q"
python3 -m pytest -q

step "web install --frozen-lockfile"
(cd web && pnpm install --frozen-lockfile)

step "web typecheck"
(cd web && pnpm typecheck)

step "web test"
(cd web && pnpm test)

step "web build"
(cd web && pnpm build)

step "verify-build-base"
if ! grep -q '/tracker/assets/' web/dist/index.html; then
  echo "web/dist/index.html 未引用 /tracker/assets/ 资源路径：Vite base 配置或构建产物异常" >&2
  exit 1
fi
echo "ok: /tracker/assets/ found in web/dist/index.html"

echo "==> all checks passed"
