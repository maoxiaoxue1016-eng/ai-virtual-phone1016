# 小手机内置 Ubuntu（proot）启动脚本
# Android 侧会先把 HOME / BIN / PROOT_LOADER 等环境变量设好，再 source 本文件。

export BIN="${BIN:-$HOME/usr/bin}"
export UBUNTU_PATH="${UBUNTU_PATH:-$HOME/usr/var/lib/proot-distro/installed-rootfs/ubuntu}"
export TMPDIR="${TMPDIR:-$HOME/tmp}"
export PROOT_TMP_DIR="$TMPDIR"
export PROOT_LOADER="$BIN/loader"
mkdir -p "$TMPDIR" 2>/dev/null || true

# 不同机器允许的 bind 不一样，按从全到简试一遍，成功的模式记在 $TMPDIR/linux.mode。
_run_proot() {
  _mode="$1"
  shift
  case "$_mode" in
    1) _binds="-b /dev -b /proc -b /sys -b /dev/pts -b /storage/emulated/0 -b /storage/emulated/0:/sdcard -b $HOME:$HOME" ;;
    2) _binds="-b /dev -b /proc -b /sys -b /storage/emulated/0:/sdcard -b $HOME:$HOME" ;;
    3) _binds="-b /dev -b $HOME:$HOME" ;;
    4) _binds="-b /dev -b $HOME:$HOME" ;;
    5) _binds="--link2symlink -b /dev -b /proc -b /sys -b $HOME:$HOME" ;;
    6) _binds="--link2symlink -b /dev -b $HOME:$HOME" ;;
  esac
  # shellcheck disable=SC2086
  "$BIN/proot" -0 -r "$UBUNTU_PATH" $_binds -w /root \
    /usr/bin/env -i \
      HOME=/root \
      TERM=xterm-256color \
      LANG=C.UTF-8 \
      LC_ALL=C.UTF-8 \
      PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
      TMPDIR=/tmp \
      "$@"
}

linux_ready() {
  _m=$(cat "$TMPDIR/linux.mode" 2>/dev/null)
  if [ -n "$_m" ]; then
    return 0
  fi
  for _m in 1 2 3 4 5 6; do
    if _run_proot "$_m" /bin/sh -c 'echo LINUX_OK' 2>/dev/null | grep -q LINUX_OK; then
      echo "$_m" > "$TMPDIR/linux.mode"
      return 0
    fi
  done
  return 1
}

run_linux() {
  if ! linux_ready; then
    echo "Linux 启动失败：proot 进不去 Ubuntu。把这条消息发给 Codex。" >&2
    return 127
  fi
  _mode=$(cat "$TMPDIR/linux.mode")
  _run_proot "$_mode" "$@"
}

run_linux_file() {
  _script="$1"
  shift
  run_linux /bin/bash --noprofile --norc "$_script" "$@"
}
