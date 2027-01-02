#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -P -- "$(dirname -- "$0")"
unset PI_ROAM_PORT PI_ROAM_PUBLIC_HOST COMPOSE_FILE COMPOSE_PROJECT_NAME COMPOSE_ENV_FILES
fail() { echo "Error: $*" >&2; exit 1; }
usage() {
  cat <<'HELP'
./deploy.sh build | status
./deploy.sh create NAME PORT [GIT_REPO]
./deploy.sh upgrade NAME | upgrade --all
./deploy.sh config|start|restart|stop|down|status|logs|link|verify|id NAME
./deploy.sh exec NAME COMMAND [ARGS...]
./deploy.sh plugins NAME [--apply]
./deploy.sh mount NAME /host/directory [--ro] [--as FOLDER]
./deploy.sh mounts NAME | unmount NAME FOLDER
./deploy.sh backup NAME [/private/path/archive.gpg]    # stopped instance
HELP
}
compose() {
  local files=(-f docker/compose.yaml)
  [[ ! -L $dir/mounts.yaml ]] || fail 'Refusing linked mounts.yaml'
  [[ ! -f $dir/mounts.yaml ]] || files+=(-f "$dir/mounts.yaml")
  docker compose -p "roam-$name" --env-file "$dir/.env" "${files[@]}" "$@"
}
inside() { compose exec -T pi-roam "$@"; }
layout() {
  for sub in home work my-pi-roam; do
    [[ -d $dir/$sub && ! -L $dir/$sub && -O $dir/$sub ]] || fail "Check folder and owner: $dir/$sub"
  done
  [[ -d $dir/my-pi-roam/plugins ]] || fail 'Missing plugin checkout'
}
create() {
  local port=$1 repo=$2 stage
  [[ $port =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || fail 'Port must be 1..65535'
  [[ $port != 8798 ]] || fail 'Port 8798 is reserved for the internal forwarder'
  if grep -qsx "PI_ROAM_PORT=$port" instances/*/.env; then fail "Port $port already configured"; fi
  [[ ! -e $dir ]] || fail "$dir already exists"
  mkdir -p instances
  stage=$(mktemp -d "instances/.preparing-$name.XXXXXXXX")
  mkdir "$stage"/{home,work}
  sed "s/^PI_ROAM_PORT=.*/PI_ROAM_PORT=$port/" docker/.env.example > "$stage/.env"
  git clone --no-local -- "$repo" "$stage/my-pi-roam"
  [[ -f $stage/my-pi-roam/scripts/install.py && -d $stage/my-pi-roam/plugins ]] || fail 'Not a customization repo'
  mv -Tn "$stage" "$dir"
  [[ ! -d $stage ]] || fail 'Destination already exists'
  provision
}
provision() {
  layout
  # Prepare the checkout with the new image, before Pi starts loading plugins.
  compose run --rm --no-deps -T --entrypoint python3 pi-roam /my-pi-roam/scripts/install.py --prepare
  compose up -d --wait --wait-timeout 150
  inside python3 /my-pi-roam/scripts/install.py --apply
  echo "Ready: $name (./deploy.sh link $name)"
}
offline() {
  [[ ! -e /.dockerenv && ! -e /run/.containerenv ]] || fail 'Run on the Docker host'
  local ids sources src
  ids=$(docker ps -q) || fail 'Cannot check Docker containers'
  [[ -n $ids ]] || return 0
  # shellcheck disable=SC2086
  sources=$(docker inspect --format '{{range .Mounts}}{{println .Source}}{{end}}' $ids) || fail 'Cannot inspect mounts'
  while IFS= read -r src; do
    [[ -z $src ]] && continue
    if [[ $src == / || $src/ == "$dir/"* || $dir/ == "$src/"* ]]; then fail "Still mounted: $src"; fi
  done <<< "$sources"
}
backup() {
  offline
  mkdir -p backups
  out=${1:-$PWD/backups/$name-$(date +%Y%m%d-%H%M%S).tar.gz.gpg}
  [[ $out == /*.gpg && ! -e $out && ! -L $out && $(realpath -m "$out") != "$PWD/instances/"* ]] || fail 'Use a new absolute .gpg path outside instances'
  tmp=$(mktemp "$out.XXXXXXXX"); trap 'rm -f -- "$tmp"' EXIT
  tar -C instances -czf - -- "$name" | gpg --no-symkey-cache --compress-algo none --symmetric --cipher-algo AES256 > "$tmp"
  offline; ln -T -- "$tmp" "$out"; echo "Saved $out"
}
cmd=${1:-help}; shift || :
case $cmd in
  help|-h|--help) usage; exit ;;
  build)
    [[ -s docker/.dockerignore ]] || fail 'Missing docker/.dockerignore'
    exec docker build --build-arg CACHEBUST="$(date +%s)" -t pi-roam-server:local docker ;;
  status|upgrade)
    if [[ $cmd == status && $# == 0 || $cmd == upgrade && ${1:-} == --all ]]; then
      result=0
      for env in instances/*/.env; do
        [[ -f $env ]] || continue
        name=${env%/*}; echo "== ${name##*/}"
        ./deploy.sh "$cmd" "${name##*/}" || result=1
      done
      exit "$result"
    fi ;;
esac
name=${1:-}; shift || :
[[ $name =~ ^[a-z0-9][a-z0-9_-]{0,47}$ ]] || fail 'Specify an instance, e.g. pi-0'
[[ $EUID != 0 ]] || fail 'Run as the instance owner, not root'
dir="$PWD/instances/$name"
[[ ! -L instances && ! -L $dir && ! -L $dir/.env ]] || fail 'Unexpected instance symlink'
[[ $cmd == create || -s $dir/.env ]] || fail "No .env for $name"
export PI_DIR="$dir" PI_USER="$(id -u):$(id -g)"
case $cmd in
  create)
    [[ $# == 1 || $# == 2 ]] || fail 'create NAME PORT [REPO]'
    repo=${2:-$(git remote get-url origin)}
    create "$1" "$repo" ;;
  upgrade)
    layout
    repo="$dir/my-pi-roam"
    [[ -d $repo/.git ]] || fail "Not an independent checkout: $repo"
    git -C "$repo" diff --quiet HEAD -- || fail "$name: commit or stash tracked changes first"
    git -C "$repo" pull --ff-only
    compose stop
    provision ;;
  mount|mounts|unmount) python3 scripts/mounts.py "$cmd" "$name" "$@" ;;
  config) layout; compose config --quiet; echo "Valid: $name" ;;
  start|restart)
    layout
    flags=(); [[ $cmd != restart ]] || flags+=(--force-recreate)
    compose up -d --wait --wait-timeout 150 "${flags[@]}" ;;
  stop|down) compose "$cmd" ;;
  status) compose ps -a ;;
  id) compose ps -q pi-roam ;;
  logs) compose logs --tail=100 -f pi-roam ;;
  exec) inside "$@" ;;
  link) inside pi-roam start | grep -oE 'http://127\.0\.0\.1:[0-9]+/[^[:space:]]+' | sed -n '1p' ;;
  plugins) inside python3 /my-pi-roam/scripts/install.py "$@" ;;
  verify) inside sh < docker/tests/verify-chrome-sandbox.sh; inside sh < docker/tests/verify-mail.sh ;;
  backup) backup "$@" ;;
  *) usage; exit 1 ;;
esac
