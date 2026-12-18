#!/usr/bin/env bash
# Runs under the production deploy lock, before the first change of this folder.
# Only the old PDFs go into this private directory next to the verified DB dump.
set -euo pipefail
umask 077
sha=$1
run=$2
attempt=$3
[[ "$sha" =~ ^[a-f0-9]{40}$ && "$run" =~ ^[1-9][0-9]*$ && "$attempt" =~ ^[1-9][0-9]*$ ]]
parent=/var/backups/stmichael/loyalty-predeploy
test "$(readlink -f -- "$parent")" = "$parent"
test "$(stat -Lc '%a:%u' "$parent")" = "700:$(id -u)"
db="loyalty-predeploy-$sha-run$run-attempt$attempt.dump"
cd "$parent"
test -s "$db" && test -f "$db" && test ! -L "$db" || exit 1
test -f "$db.sha256" && test ! -L "$db.sha256" || exit 1
test "$(cat "$db.sha256")" = "$(sha256sum "$db" | cut -d' ' -f1)"
dir=$(mktemp -d "$parent/zorge9-pdf-$sha-run$run-attempt$attempt.XXXXXX")
cd "$dir"
old='/app/uploads/yandex/Презентации/Зорге 9/Коммерция'
save_pdf() {
    local file="$1" bytes="$2" digest="$3"
    docker exec st-michael-api sh -ec '
        test -f "$1" && test ! -L "$1" && test "$(wc -c < "$1")" -eq "$2" || exit 1
        cat "$1"
    ' sh "$old/$file" "$bytes" > "$file"
    test "$(stat -c %s -- "$file")" = "$bytes"
    printf '%s  %s\n' "$digest" "$file" >> SHA256SUMS
}
save_pdf 'Фитнес. Зорге 9.pdf' 18853557 07a6b82581e606584ee6e3af3db93c70ffd20c92d701e998e27d5287babf6fdf
save_pdf 'Продажа отдельно стоящего здания (ОП).pdf' 14475610 ada0d1c8f77c2a06109fe456acc124612e67cb55a1ab714f47bac09aeb0d1e09
save_pdf 'Продажа отдельно стоящего здания (ВП).pdf' 16356438 28e7099118c42a940eba3dc525c48db7ba9e8f56c637b33b12843370c5332421
sha256sum --check --status SHA256SUMS
printf 'release=%s\ndatabase_dump=%s\noriginal_dir=%s\n' "$sha" "$db" "$old" > MANIFEST
printf 'zorge9_old_pdfs_verified=3\nzorge9_backup_folder=%s\n' "${dir##*/}"
