#!/usr/bin/env bash
# scene-forge 在「常开 Linux ARM 服务器」上的一键部署脚本（Oracle A1 / Ubuntu 22.04 aarch64）。
#
# 用法（在实例上，作为有 sudo 权限的用户执行）：
#   bash deploy/deploy-arm.sh
#
# 支持 aarch64/arm64 与 x86_64（自动按 uname -m 选择 Blender 包，两者都带 SHA256 校验）。
#
# 它做这些事（全部幂等，可重复跑）：
#   1. 安装 Node 20.19+（Vite 7 要求）+ 基础工具与 Blender 无头运行库
#   2. 下载原生 Blender：ARM 用社区构建 lfdevs/blender-linux-arm64 v5.1.0（glibc 2.28），
#      x86_64 用 Blender 官方 blender-5.1.0-linux-x64.tar.xz
#   3. clone 私有/公开仓库到 ~/scene-forge，npm ci + npm run build
#   4. 写 .env（端口、Blender 路径、护栏；访问口令留空=公开）
#   5. 生成 systemd 服务，开机自启 + 崩溃自动重启
#   6. 装 nginx 反代 80 → 127.0.0.1:8787（便于 Cloudflare 橙云 A 记录回源，TLS 由 CF 边缘终止）
#   7. 起服务并打印 /api/health 结果
#
# 不做：不改 DNS、不碰其它站点、不上传任何密钥。DNS 切换在验收通过后单独做。

set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/shuzhanboke/scene-forge.git}"
APP_DIR="${APP_DIR:-$HOME/scene-forge}"
BLENDER_VER="${BLENDER_VER:-5.1.0}"
BLENDER_TAG="${BLENDER_TAG:-v5.1.0}"
# ARM 社区构建（glibc 2.28，适配 Ubuntu 22.04）
BLENDER_ASSET_ARM="blender-5.1.0-git20260325.ae6d847d66fa-aarch64.tar.gz"
BLENDER_SHA_ARM="a4927219950566af13572e72f31b5bcb8baf87190ee86a26e2572ce7fd059793"
# x86_64 官方构建，SHA 来自 https://download.blender.org/release/Blender5.1/blender-5.1.0.sha256
BLENDER_ASSET_X64="blender-5.1.0-linux-x64.tar.xz"
BLENDER_SHA_X64="7f2475990613c8d4c7ac5697803fcf40d09541c1fd8c23936f4b07a169a920c7"
PORT="${PORT:-8787}"
SERVICE="scene-forge"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
need_sudo() {
  if [ "$(id -u)" -eq 0 ]; then "$@"; else sudo "$@"; fi
}

say "0. 系统检查"
. /etc/os-release
ARCH="$(uname -m)"
echo "OS: $PRETTY_NAME / $ARCH"
case "$ARCH" in
  aarch64|arm64)
    BLENDER_URL="https://github.com/lfdevs/blender-linux-arm64/releases/download/${BLENDER_TAG}/${BLENDER_ASSET_ARM}"
    BLENDER_ASSET="$BLENDER_ASSET_ARM"
    BLENDER_SHA="$BLENDER_SHA_ARM"
    ;;
  x86_64|amd64)
    BLENDER_URL="https://download.blender.org/release/Blender5.1/${BLENDER_ASSET_X64}"
    BLENDER_ASSET="$BLENDER_ASSET_X64"
    BLENDER_SHA="$BLENDER_SHA_X64"
    ;;
  *)
    echo "不支持的架构 $ARCH（仅支持 aarch64/arm64 与 x86_64）"; exit 1
    ;;
esac

say "1. 安装基础工具（含 Blender 无头运行所需的 X/GL 运行库）"
need_sudo apt-get update -y
need_sudo apt-get install -y curl wget xz-utils tar ca-certificates git build-essential \
  libgl1 libxrender1 libxi6 libxext6 libsm6 libice6 libfontconfig1 libfreetype6

say "2. 安装 Node 20.19+（Vite 7 要求；版本过低则从 NodeSource 重装）"
NODE_MAJOR="$(node -v 2>/dev/null | sed 's/v\([0-9]*\).*/\1/' || true)"
NODE_MINOR="$(node -v 2>/dev/null | sed 's/v[0-9]*\.\([0-9]*\).*/\1/' || true)"
if [ -z "$NODE_MAJOR" ] || [ "$NODE_MAJOR" -lt 20 ] || \
   { [ "$NODE_MAJOR" -eq 20 ] && [ "${NODE_MINOR:-0}" -lt 19 ]; }; then
  curl -fsSL https://deb.nodesource.com/setup_20.x | need_sudo -E bash -
  need_sudo apt-get install -y nodejs
fi
echo "Node: $(node -v) / npm: $(npm -v)"

say "3. 下载并校验原生 Blender v${BLENDER_VER}（$ARCH）"
if [ ! -x "$HOME/blender/blender" ]; then
  mkdir -p "$HOME/blender"
  cd "$HOME/blender"
  echo "下载 $BLENDER_URL"
  wget -q --show-progress -O "$BLENDER_ASSET" "$BLENDER_URL"
  echo "$BLENDER_SHA  $BLENDER_ASSET" | sha256sum -c -
  tar -xf "$BLENDER_ASSET"
  # 解压后可能是一层带版本号的目录，也可能是顶层就叫 blender/blender。
  # 找到其中的 blender 可执行文件，确保 ~/blender/blender 指向它（且不覆盖真实文件）。
  BIN=$(find . -maxdepth 4 -type f -name blender -perm -u+x | head -1)
  if [ -z "$BIN" ]; then echo "未找到 blender 可执行文件"; exit 1; fi
  ABS_BIN="$(pwd)/${BIN#./}"
  if [ -x "$HOME/blender/blender" ] && [ ! -L "$HOME/blender/blender" ]; then
    # tarball 顶层就是 blender/blender（真实文件），直接用，别建自引用软链
    echo "blender 已就位：$HOME/blender/blender"
  elif [ "$ABS_BIN" != "$HOME/blender/blender" ]; then
    ln -sfn "$ABS_BIN" "$HOME/blender/blender"
  fi
fi
echo "Blender: $HOME/blender/blender"
"$HOME/blender/blender" --version | head -2

say "4. 部署应用代码"
if [ ! -d "$APP_DIR/.git" ]; then
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
else
  (cd "$APP_DIR" && git pull --ff-only || true)
fi
cd "$APP_DIR"
npm ci --no-audit --no-fund
npm run build

say "5. 写 .env"
cat > .env <<EOF
PORT=${PORT}
BLENDER_PATH=$HOME/blender/blender
SCENE_MAX_CONCURRENT=2
SCENE_COOLDOWN=30
SCENE_DAILY_QUOTA=80
# SCENE_ACCESS_PASSWORD=      # 需要口令时取消注释并设置
# SCENE_ACCESS_USER=scene
EOF
echo "已写 $APP_DIR/.env"

say "6. 安装 systemd 服务（开机自启 + 崩溃重启）"
SERVICE_FILE="/etc/systemd/system/${SERVICE}.service"
need_sudo tee "$SERVICE_FILE" >/dev/null <<EOF
[Unit]
Description=Scene Forge (Blender scene generator)
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=$USER
WorkingDirectory=$APP_DIR
EnvironmentFile=$APP_DIR/.env
ExecStart=$(command -v node) $APP_DIR/scripts/start.js
Restart=always
RestartSec=3
StandardOutput=append:$APP_DIR/logs/app.log
StandardError=append:$APP_DIR/logs/app.log

[Install]
WantedBy=multi-user.target
EOF
mkdir -p "$APP_DIR/logs"
need_sudo systemctl daemon-reload
need_sudo systemctl enable "$SERVICE"
need_sudo systemctl restart "$SERVICE"
sleep 3

say "7. 安装 nginx 反代 80 → 127.0.0.1:${PORT}（供 Cloudflare 橙云 A 记录回源）"
if ! command -v nginx >/dev/null 2>&1; then
  need_sudo apt-get install -y nginx
fi
NGINX_CONF="/etc/nginx/sites-available/${SERVICE}"
need_sudo tee "$NGINX_CONF" >/dev/null <<EOF
server {
    listen 80 default_server;
    listen [::]:80 default_server;
    server_name _;
    client_max_body_size 200M;  # 应用侧 80MB×2 文件，留余量
    location / {
        proxy_pass http://127.0.0.1:${PORT};
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 300s;  # 生成最长 180s，留余量
        proxy_send_timeout 300s;
    }
}
EOF
need_sudo ln -sf "$NGINX_CONF" /etc/nginx/sites-enabled/scene-forge
# 移除 nginx 默认站点，避免 default_server 冲突
need_sudo rm -f /etc/nginx/sites-enabled/default
need_sudo nginx -t
need_sudo systemctl enable nginx
need_sudo systemctl restart nginx

say "8. 本机健康检查（直连 ${PORT} 与经 nginx 的 80 都测）"
curl -fsS "http://127.0.0.1:${PORT}/api/health" | python3 -m json.tool || {
  echo "健康检查失败（直连），查看日志："; tail -50 "$APP_DIR/logs/app.log"; exit 1;
}
echo "--- 经 nginx(:80) ---"
curl -fsS "http://127.0.0.1/api/health" | python3 -m json.tool || {
  echo "健康检查失败（nginx 反代），检查 nginx 配置："; need_sudo tail -50 /var/log/nginx/error.log; exit 1;
}
echo
echo "✅ 部署完成。服务在 0.0.0.0:${PORT} 运行，nginx 把 80 反代到本服务，systemd/nginx 自启均已开。"
echo "下一步：验收通过后，把 scene.shuzhan.one 改成 A 记录 → 本机公网 IP（橙云代理，TLS 由 Cloudflare 边缘终止；安全组需放行 80/443）。"
