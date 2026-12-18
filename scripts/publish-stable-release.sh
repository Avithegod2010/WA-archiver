#!/usr/bin/env bash
# GitHub Actions only. Never replace a previously uploaded versioned asset.
set -euo pipefail
tag="${1:?tag required}"
dir="${2:?artifact directory required}"
notes="${3:?release notes path required}"
[[ "$tag" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "::error::Invalid stable tag"; exit 1; }
[[ -s "$dir/SHA256SUMS.txt" ]] || { echo "::error::Missing artifact checksums"; exit 1; }
( cd "$dir" && sha256sum --strict --check SHA256SUMS.txt )

shopt -s nullglob
assets=("$dir"/*)
existing="$(mktemp -d)"
trap 'rm -rf "$existing"' EXIT
repository="${GITHUB_REPOSITORY:?repository required}"
# A network, permission or API error is not evidence that the release is absent.
matches="$(gh api --paginate "repos/$repository/releases?per_page=100" |
  jq -cs --arg tag "$tag" '[.[][] | select(.tag_name == $tag)] | length')"
if [[ "$matches" == 0 ]]; then
  # Create a draft with no assets: GitHub won't expose a partial publication.
  # Do not pass uploads or expose the release if creation fails.
  options=(--verify-tag --draft --title "WA Archiver $tag")
  if [[ -s "$notes" ]]; then options+=(--notes-file "$notes"); else options+=(--generate-notes); fi
  gh release create "$tag" "${options[@]}"
elif [[ "$matches" != 1 ]]; then
  echo "::error::Multiple releases use the same stable tag; refusing to choose or modify one"
  exit 1
fi
release="$(gh release view "$tag" --json isDraft,isPrerelease,assets)"

draft="$(jq -er '.isDraft | tostring' <<<"$release")"
jq -e '.isPrerelease == false and (.assets | type == "array")' <<<"$release" >/dev/null
names="$(jq -r '.assets[].name' <<<"$release")"
if [[ -n "$names" ]]; then
  while IFS= read -r name; do
    [[ "$name" =~ ^[a-zA-Z0-9][-a-zA-Z0-9._]*$ && -f "$dir/$name" ]] ||
      { echo "::error::An existing stable asset is not part of this build; refusing to proceed"; exit 1; }
  done <<<"$names"
  gh release download "$tag" --pattern '*' --dir "$existing"
  while IFS= read -r name; do
    cmp -s "$dir/$name" "$existing/$name" ||
      { echo "::error::Existing stable asset $name differs; publish a new version instead"; exit 1; }
  done <<<"$names"
fi

missing=()
for asset in "${assets[@]}"; do
  [[ -f "$asset" ]] || { echo "::error::Unexpected artifact path"; exit 1; }
  if [[ ! -f "$existing/${asset##*/}" ]]; then missing+=("$asset"); fi
done

if [[ "$draft" == false ]]; then
  (( ${#missing[@]} == 0 )) ||
    { echo "::error::Published stable release has missing assets; refusing to modify it"; exit 1; }
  echo "Published stable release already contains identical assets; no changes."
  exit 0
fi

if (( ${#missing[@]} > 0 )); then
  gh release upload "$tag" "${missing[@]}"
fi
verified="$(mktemp -d "$existing/verified.XXXXXX")"
gh release download "$tag" --pattern '*' --dir "$verified"
actual=("$verified"/*)
(( ${#actual[@]} == ${#assets[@]} )) || { echo "::error::Draft asset count changed"; exit 1; }
for asset in "${assets[@]}"; do
  cmp -s "$asset" "$verified/${asset##*/}" ||
    { echo "::error::Draft transfer verification failed"; exit 1; }
done
gh release edit "$tag" --draft=false
