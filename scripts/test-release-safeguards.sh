#!/usr/bin/env bash
# Offline fixtures only: throwaway signer keys and a local fake GitHub CLI.
set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cd "$(dirname "${BASH_SOURCE[0]}")/.."

mkdir -p "$tmp/payload" "$tmp/build" "$tmp/release" "$tmp/bin"
printf 'synthetic fixture\n' > "$tmp/payload/message.txt"
(cd "$tmp/payload" && zip -q "$tmp/fixture.aab" message.txt)
keytool -genkeypair -alias fixture -dname CN=Fixture -keyalg RSA -validity 1 \
  -storetype PKCS12 -keystore "$tmp/fixture.p12" -storepass fixture-only \
  -keypass fixture-only >/dev/null 2>&1
pin="$(keytool -exportcert -alias fixture -keystore "$tmp/fixture.p12" -storepass fixture-only | sha256sum | cut -d ' ' -f1)"
if java scripts/VerifyAabSigner.java "$tmp/fixture.aab" "$pin" >"$tmp/unsigned.log" 2>&1; then
  echo 'Unsigned AAB fixture unexpectedly passed' >&2
  exit 1
fi
java -m jdk.jartool/sun.security.tools.jarsigner.Main -keystore "$tmp/fixture.p12" \
  -storepass fixture-only "$tmp/fixture.aab" fixture >/dev/null
java scripts/VerifyAabSigner.java "$tmp/fixture.aab" "$pin"
if java scripts/VerifyAabSigner.java "$tmp/fixture.aab" "$(printf '%064d' 0)" >"$tmp/wrong-pin.log" 2>&1; then
  echo 'Wrong AAB fingerprint unexpectedly passed' >&2
  exit 1
fi
printf 'unsigned data\n' > "$tmp/payload/extra.txt"
(cd "$tmp/payload" && zip -q "$tmp/fixture.aab" extra.txt)
if java scripts/VerifyAabSigner.java "$tmp/fixture.aab" "$pin" >"$tmp/partial.log" 2>&1; then
  echo 'Partially signed AAB fixture unexpectedly passed' >&2
  exit 1
fi

cat > "$tmp/bin/gh" <<'MOCK'
#!/usr/bin/env bash
set -euo pipefail
if [[ "$1" == api ]]; then
  [[ ! -f "$FAKE_GH/fail-list" ]] || exit 1
  [[ -f "$FAKE_GH/state" ]] && echo '[{"tag_name":"v1.2.3"}]' || echo '[]'
  exit 0
fi
[[ "$1" == release && "$3" == v1.2.3 ]]
case "$2" in
  view)
    [[ "$(cat "$FAKE_GH/state")" == draft ]] && draft=true || draft=false
    jq -n --argjson draft "$draft" --args '
      {isDraft:$draft,isPrerelease:false,assets:[$ARGS.positional[] | {name:.}]}
    ' $(find "$FAKE_GH/release" -maxdepth 1 -type f -printf '%f\n' | sort)
    ;;
  create)
    [[ "$*" == *" --draft "* ]]
    [[ ! -f "$FAKE_GH/state" ]]
    printf 'draft' > "$FAKE_GH/state"
    ;;
  upload)
    [[ "$(cat "$FAKE_GH/state")" == draft ]]
    for file in "${@:4}"; do
      [[ -f "$file" && ! -e "$FAKE_GH/release/${file##*/}" ]]
      cp "$file" "$FAKE_GH/release/"
    done
    ;;
  download) cp "$FAKE_GH/release/"* "$7/" ;;
  edit)
    [[ "$4" == --draft=false && "$(cat "$FAKE_GH/state")" == draft ]]
    printf 'published' > "$FAKE_GH/state"
    ;;
  *) exit 1 ;;
esac
MOCK
chmod +x "$tmp/bin/gh"
export PATH="$tmp/bin:$PATH" FAKE_GH="$tmp" GITHUB_REPOSITORY="example/fixture"
printf 'artifact\n' > "$tmp/build/sample.apk"
(cd "$tmp/build" && sha256sum sample.apk > SHA256SUMS.txt)
publish() { bash scripts/publish-stable-release.sh v1.2.3 "$tmp/build" "$tmp/notes"; }
publish
[[ "$(cat "$tmp/state")" == published ]]
publish # identical public bytes are left untouched
printf 'changed\n' > "$tmp/build/sample.apk"
(cd "$tmp/build" && sha256sum sample.apk > SHA256SUMS.txt)
if publish; then echo 'Changed public bytes were accepted' >&2; exit 1; fi
[[ "$(cat "$tmp/release/sample.apk")" == artifact ]]
touch "$tmp/fail-list"
if publish; then echo 'API failure was accepted' >&2; exit 1; fi
[[ "$(cat "$tmp/state")" == published ]]
echo 'Offline release safeguards passed.'
