#!/usr/bin/env bash
# Replaces one environment's Ansible tree on the MDS server with deploy/ansible/ from git.
#
# Runs on the server. The tree comes on stdin as a tar.gz whose top directory is "ansible":
#   tar -C deploy -czf - ansible | sync-ansible.sh <develop|staging>
#
# Layout (one tree per environment, so a develop build never changes what staging runs):
#   ~/MDS-service/ansible-<env>             symlink to the live release (the pipeline runs from here)
#   ~/MDS-service/ansible-<env>.releases/   the live release and the one before it
#   ~/MDS-service/ansible                   the old shared, hand-maintained tree: only read, on the
#                                           first run, to seed the server-only files; never changed
#   ~/MDS-service-backups/ansible-<env>-<time>.tgz   the replaced tree, newest 10 per environment
#
# Steps: unpack into a new release, report what differs from the current tree, back up the
# current tree, carry the server-only files over, then switch the symlink (one rename, atomic).
# Files deleted in git are gone from the new release, so they can no longer run.
set -euo pipefail
shopt -s nullglob

ENV_NAME="${1:-}"
case "$ENV_NAME" in
  develop|staging) ;;
  *) echo "usage: sync-ansible.sh <develop|staging>" >&2; exit 2 ;;
esac

BASE="$HOME/MDS-service"
SHARED="$BASE/ansible"
TREE="$BASE/ansible-$ENV_NAME"
RELEASES="$BASE/ansible-$ENV_NAME.releases"
BACKUPS="$HOME/MDS-service-backups"
STAMP="$(date -u +%Y%m%d-%H%M%S)"

# Never taken from git; copied from the current tree into each new release
# (the same list as the tar excludes in the Jenkinsfile).
is_server_only() {   # $1: path relative to the tree, starting with ./
  case "$1" in
    ./environments/*/vault.yml|./inventory/group_vars/all/vault.yml|./inventory/hosts.ini|./.vault_pass) return 0 ;;
    ./artifacts/*|./collections/*) return 0 ;;
  esac
  return 1
}

if [ -d "$TREE" ]; then
  CURRENT="$(cd "$TREE" && pwd -P)"
  echo "Current tree for $ENV_NAME: $TREE -> $CURRENT"
elif [ -d "$SHARED" ]; then
  CURRENT="$SHARED"
  echo "First run for $ENV_NAME: seeding $TREE from $SHARED (left unchanged)"
else
  echo "Neither $TREE nor $SHARED exists: set up the server tree first (RUNBOOK section 3)." >&2
  exit 1
fi

mkdir -p "$RELEASES" "$BACKUPS"
chmod 700 "$BACKUPS"
NEW="$RELEASES/$STAMP"
[ ! -e "$NEW" ] || { echo "$NEW already exists" >&2; exit 1; }
INCOMING="$(mktemp -d "$RELEASES/.incoming.XXXXXX")"
trap 'rm -rf "$INCOMING"' EXIT

tar -xzf - -C "$INCOMING"
[ -f "$INCOMING/ansible/ansible.cfg" ] || { echo "the archive has no ansible/ansible.cfg" >&2; exit 1; }
# Files may be committed from Windows.
find "$INCOMING/ansible" -type f \( -name '*.yml' -o -name '*.j2' -o -name '*.py' -o -name '*.js' \
     -o -name '*.sql' -o -name '*.cfg' -o -name '*.ini' -o -name '*.sh' \) -exec sed -i 's/\r$//' {} +

# 1. Drift report: what this sync changes on the server.
echo "Drift report ($CURRENT -> git):"
changes=0
while IFS= read -r f; do
  if [ ! -e "$CURRENT/$f" ]; then echo "  added    ${f#./}"; changes=$((changes + 1))
  elif ! cmp -s "$INCOMING/ansible/$f" "$CURRENT/$f"; then echo "  changed  ${f#./}"; changes=$((changes + 1))
  fi
done < <(cd "$INCOMING/ansible" && find . -type f | sort)
while IFS= read -r f; do
  is_server_only "$f" && continue
  [ -e "$INCOMING/ansible/$f" ] || { echo "  removed  ${f#./} (not in git; kept only in the backup)"; changes=$((changes + 1)); }
done < <(cd "$CURRENT" && find . \( -path ./artifacts -o -path ./collections \) -prune -o -type f -print | sort)
echo "  $changes file(s) differ"

# 2. Backup of the current tree (server-only files included, artifacts/ and collections/ left out).
B="$BACKUPS/ansible-$ENV_NAME-$STAMP.tgz"
cur="$(basename "$CURRENT")"
tar -czf "$B" -C "$(dirname "$CURRENT")" --exclude="$cur/artifacts" --exclude="$cur/collections" \
    --transform="s|^$cur|ansible|" "$cur"
ls -1t "$BACKUPS"/ansible-"$ENV_NAME"-*.tgz | tail -n +11 | xargs -r rm -f
echo "Backup of the current tree: $B"

# 3. Carry the server-only files over. Directories are hard-linked: no extra space, and the
#    previous release keeps its own copy.
for f in $(cd "$CURRENT" && printf '%s\n' environments/*/vault.yml inventory/group_vars/all/vault.yml \
                                         inventory/hosts.ini .vault_pass); do
  [ -f "$CURRENT/$f" ] || continue
  mkdir -p "$INCOMING/ansible/$(dirname "$f")"
  cp -a "$CURRENT/$f" "$INCOMING/ansible/$f"
  echo "  kept $f"
done
for d in artifacts collections; do
  [ -d "$CURRENT/$d" ] || continue
  cp -al "$CURRENT/$d" "$INCOMING/ansible/$d" 2>/dev/null \
    || { rm -rf "$INCOMING/ansible/$d"; cp -a "$CURRENT/$d" "$INCOMING/ansible/$d"; }
  echo "  kept $d/"
done
[ -f "$INCOMING/ansible/inventory/hosts.ini" ] || echo "WARNING: no inventory/hosts.ini in the current tree"
[ -f "$INCOMING/ansible/environments/$ENV_NAME/vault.yml" ] \
  || echo "WARNING: no environments/$ENV_NAME/vault.yml in the current tree"
mv -T "$INCOMING/ansible" "$NEW"

# 4. Swap: a real directory left at $TREE (made by hand) is moved into the releases first.
if [ -d "$TREE" ] && [ ! -L "$TREE" ]; then
  mv -T "$TREE" "$RELEASES/$STAMP-before"
fi
ln -sfn "$NEW" "$TREE.swap"
mv -T "$TREE.swap" "$TREE"
echo "Swapped: $TREE -> $NEW"

# Keep only the live release and the one it replaced (switch back with
#   ln -sfn <release> ansible-<env>.swap && mv -T ansible-<env>.swap ansible-<env>).
live="$(cd "$TREE" && pwd -P)"
prev="$(cd "$RELEASES" && pwd -P)/$STAMP-before"
case "$CURRENT" in "$(cd "$RELEASES" && pwd -P)"/*) prev="$CURRENT" ;; esac
for old in "$RELEASES"/*/; do
  p="$(cd "$old" && pwd -P)"
  [ "$p" = "$live" ] || [ "$p" = "$prev" ] || rm -rf "$p"
done
[ ! -d "$prev" ] || echo "Previous tree kept at $prev"
