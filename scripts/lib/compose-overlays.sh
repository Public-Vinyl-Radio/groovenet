#!/usr/bin/env bash
# Shared compose-file layering for deploy-prod.sh and the worktree tooling (#1680,
# docs/design/download-providers.md §6.2). Sourced, never run.
#
#   COMPOSE_OVERLAYS=/a/one.yml,/b/two.yml   extra compose files, layered after the repo's own
#   DOWNLOAD_PROVIDERS_DISABLED=apple-music  scale the in-repo provider service to zero
#
# Both are comma-separated. A missing overlay or an unknown provider id is an error,
# never skipped: a skipped overlay would let `--remove-orphans` delete its services.

COMPOSE_OVERLAYS_KNOWN_PROVIDERS="apple-music ytdlp watch-folder"

# overlay_list_items <csv>: one trimmed, non-empty item per line.
overlay_list_items() {
  local item
  local IFS=,
  for item in $1; do
    item="${item#"${item%%[![:space:]]*}"}"
    item="${item%"${item##*[![:space:]]}"}"
    [[ -n "$item" ]] && printf '%s\n' "$item"
  done
  return 0
}

# compose_overlay_args <outvar> <repo-dir> <overlays-csv> <disabled-providers-csv>
# Fills the named array with `-f <file>` pairs: disable files first, then the
# overlays in the order listed. Prints the problem to stderr and returns 1 when
# an overlay is missing or a provider id is unknown. Relative overlay paths are
# resolved against <repo-dir>.
compose_overlay_args() {
  local -n _out=$1
  local root="$2" overlays="$3" disabled="$4" item file
  _out=()
  while IFS= read -r item; do
    case " ${COMPOSE_OVERLAYS_KNOWN_PROVIDERS} " in
      *" ${item} "*) ;;
      *)
        echo "ERROR: DOWNLOAD_PROVIDERS_DISABLED names unknown provider '${item}' (known: ${COMPOSE_OVERLAYS_KNOWN_PROVIDERS})" >&2
        return 1
        ;;
    esac
    _out+=(-f "${root}/compose/provider-disabled/${item}.yml")
  done < <(overlay_list_items "$disabled")
  while IFS= read -r item; do
    file="$item"
    [[ "$file" == /* ]] || file="${root}/${file}"
    if [[ ! -f "$file" ]]; then
      echo "ERROR: COMPOSE_OVERLAYS lists ${item}, which is not a file${file:+ (looked at ${file})}." >&2
      echo "       Fix the path or remove it from COMPOSE_OVERLAYS; an overlay is never skipped." >&2
      return 1
    fi
    _out+=(-f "$file")
  done < <(overlay_list_items "$overlays")
  return 0
}
