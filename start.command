#!/bin/bash
cd "$(dirname "$0")"
echo "正在启动 Favman Web 本地桥接服务..."
if command -v node >/dev/null 2>&1; then
  node bridge/favman-bridge.js "$@"
else
  python3 bridge/favman-bridge.py "$@"
fi
