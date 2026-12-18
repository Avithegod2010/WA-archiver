# Manual release checklist — your side of the desk

Owner steps before publishing. Start with the [release safeguards and signing
configuration](launch-checklist.md#required-before-the-next-stable-android-release).

---

## 1. Play Console — upload the .aab (≈ 30 min first time)

The bundle is attached to every GitHub Release since **v1.7.0** as
`WA-Archiver-vX.Y.Z-release.aab`. Latest: <https://github.com/Avithegod2010/WA-archiver/releases/latest>

1. Create the app: <https://play.google.com/console> → **Create app**
   - Name: **WA Archiver** · Default language: English (US)
   - App or game: **App** · Free/paid: **Free**
2. **App signing**: keep Google-managed signing key (recommended).
3. **Play App Signing + upload key**: the CI signs the .aab with your
   release keystore — that becomes your *upload key*.
4. Store listing (reuse the copy in
   `fastlane/metadata/android/io.github.avithegod2010.waarchiver/en-US/`):
   - Short + full description, icon 512×512, **2+ phone screenshots**
     (see `docs/screenshots/`), feature graphic 1024×500.
5. **App content** forms (all standard for a local-only app):
   - Privacy policy URL: `https://github.com/Avithegod2010/WA-archiver/blob/main/PRIVACY.md`
   - Data safety: **No data collected, no data shared** (true — local-first)
   - Content rating questionnaire → Everyone
   - Target audience: 13+ · Ads: **No ads**
6. **Production → Create release**: upload
   the approved candidate AAB. Confirm its version code and upload signer,
   and use the matching section from `CHANGELOG.md`.
7. Submit for review. First review typically 1–7 days.

> Tips: Data-safety "No data collected" matches PRIVACY.md exactly — reviewers
> check this. The AI toolbox uses *your own* Gemini key, so no API key is
> embedded in the APK (say so in the review notes if asked).

## 2. IzzyOnDroid submission (≈ 10 min)

Paste-ready text lives in **`docs/izzy-submission-draft.md`** (updated to
v1.8.1). Short version:

1. Free GitLab account → <https://gitlab.com>
2. New issue at <https://gitlab.com/IzzyOnDroid/repo/-/issues/new>
   → **App request** template → title `App request: WA Archiver`
3. Paste the draft → submit. Izzy then auto-indexes every future tag.

## 3. Real-device sanity test

Use a spare device or isolated profile and a synthetic multilingual chat with
replies, edits, repeated messages, and at least one attachment with a known
hash. Never clear, uninstall, or overwrite a working archive during testing.

- [ ] Upgrade an installed copy of the prior stable release with a signed
  candidate. Verify the original test archive and linked attachment reopen
  after force-stop/relaunch, with the same message counts and media hash.
- [ ] Verify message backup and restore, including what attachment bytes are
  not included. On a second clean test install, import the fixture and verify
  rolling recovery restores the expected data; compare actual available media.
- [ ] Confirm an interrupted restore can retry without omissions or duplicates,
  and cancel an import without losing an existing destination.
- [ ] Download and verify the actual TXT bytes; include replies, reactions, and
  edits. Compare structured backup separately from what TXT can represent.
- [ ] Turn Auto-push off, reload, and repeat local import/export. Check for no
  outbound transfer with a controlled test configuration, not a real cloud archive.
- [ ] Open or share an intentionally exported file. Confirm unrelated private
  cache and external-storage files are not exposed by the app's FileProvider.
- [ ] Record device/Android version, candidate commit, fixture, and pass/fail
  independently from CI. Inspect Pages preview and test normal keyboard use.

## 4. After every release (automated — verify once)

- [ ] CI green on the tag: <https://github.com/Avithegod2010/WA-archiver/actions>
- [ ] Release assets present: 1 × .aab + 4 × APK
- [ ] Auto-update checker shows the new version inside the old app (it polls
      `releases/latest`)
