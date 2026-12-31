---
name: mobile-release
description: Release the Club Ping mobile app to the App Store and Google Play — work out whether the changes since the last shipped build make it a major, minor or patch release, confirm the version number, bump the metadata through a PR, and run the EAS builds with auto-submit. Use this whenever the user wants to ship, release, publish, or cut a version of the mobile app, says things like "release 1.2.0", "ship the app", "new version on both stores", "push a build to TestFlight", "submit to Play", or asks what the next version number should be — even when they name the version themselves, since the analysis and the bump still have to happen.
---

# Mobile release

One version number covers both stores. A release is: work out what is actually
shipping, agree on the number, bump it through a PR, get the demo club and the
store images ready, then build and submit. The deep material — credentials, store listing, the Play service
account, the native-config traps — lives in `mobile/DISTRIBUTION.md`; read it
when something in step 5 or 6 goes wrong rather than duplicating it here.

## 1. Find what is actually shipping

The baseline is not "the last version bump commit" — it is the commit that was
last *built*. Ask EAS:

```bash
cd mobile && eas build:list --limit 10 --non-interactive
```

Each entry carries a `Commit` and a `Platform`. Take the newest **finished**
`production` build for each platform. If the two disagree, use the older one:
the version number covers both, so the release has to account for everything
neither store has yet.

Then list what changed since — but only what reaches the binary:

```bash
git log --oneline <baseline-sha>..HEAD -- mobile src/lib src/types
```

`mobile/` is the app. `src/lib` and `src/types` are in there too, because
`mobile/babel.config.js` aliases `@shared/lib` and `@shared/types` at them — a
change to `src/lib/` ships inside the app even though it lives in the web tree.

Everything else does not reach the binary: `src/pages`, `src/components`,
`functions/`, `migrations/`, `e2e/`, the docs, and the Play listing assets under
`mobile/assets/store/`. A commit that only touches those changes what a member
sees on the web, not what is installed on their phone.

**If nothing touches the binary, stop and say so.** A release with no binary
change still costs an App Store review and asks every tester to download the
same app again. Let the user decide whether it is worth it.

**Then decide whether the store images need recapturing.** The eight screens
are, in the listing's order, Accueil, la composition, les classements, le
planning de la phase, les résultats d'une journée à partager, les journées, le
profil d'une joueuse et les entraînements. Say which of them this release
visibly changes, and ask what is on disk now:

```bash
npm run store:screenshots -- --check
```

`✗` means the set on this machine is incomplete, or from before the list
changed: nothing will upload until it is recaptured or the folder is emptied.
`✓` gives the date of the oldest image, and only a person can say whether a
screen has moved since. Recapturing takes a simulator, an emulator and most of
an hour, so **put it to the user**, with your recommendation, rather than
deciding alone; most releases change nothing a screenshot shows. If the answer
is yes it happens in step 5, before the builds.

### A store release, or an `eas update`?

This project can also ship over the air: `app.json` has `updates.url`, the
`production` profile has a channel, and `runtimeVersion` is on the `appVersion`
policy. Say which of the two a change needs rather than assuming a release.

It **must** be a store release — an OTA cannot carry it — when the diff touches
`mobile/app.json` beyond the version, `mobile/plugins/`, a native dependency or
the Expo SDK. It **should** be a store release, even when an OTA could carry it,
for anything a member would notice: an OTA has no version number, no notes on
either store, no consent, and no trace — the app just changes under them on a
later launch. A crash fix or a wrong label is what OTA is for.

If an OTA is the answer, one thing decides whether it works: `appVersion` policy
means the runtime version *is* `expo.version`, so **publish before bumping**.
`eas update --branch production --environment production --platform ios
--message "…"` (then `--platform android`) while the repo still says 1.2.0
reaches the 1.2.0 installs — one platform at a time: the default `all` includes
the web, whose export fails; run it after a bump to 1.3.0 and it targets a runtime
nobody has yet. Fold what went out into the current version's section of
`mobile/CHANGELOG.md` either way. `mobile/DISTRIBUTION.md` has the rest.

## 2. Decide major, minor or patch

Judge by what a **member notices**, not by the size of the diff. A 400-line
refactor that changes nothing on screen is a patch; a 12-line change that puts a
new control in front of people is a minor.

- **patch** (1.1.2 → 1.1.3) — fixes, wording, layout, performance, a filter that
  narrows a list that was already there. Nothing a member has to learn.
- **minor** (1.1.3 → 1.2.0) — a member can now do something they could not
  before: a new screen, a new tab, a capability that did not exist.
- **major** (1.x → 2.0.0) — reserved. Nothing in a club app forces one on its
  own; it would take a reshaped navigation, a change that signs everybody out,
  or dropping an OS version. **Never pick it unaided.** If the changes look
  major, say why and let the user make that call.

Read the commit bodies, not just the subjects — this repo writes them in French
and they explain the intent, which is exactly what the judgement needs.

## 3. Confirm the number

Use `AskUserQuestion`. Offer the deduced bump first, labelled *(Recommandé)*,
with the adjacent options beside it — the user may know about something that has
not landed yet, or may want to hold a feature back.

Before the question, show your reasoning in a couple of lines: the baseline
build, what changed, and why that reads as patch or minor. The question is cheap
to answer when the analysis is already on screen.

## 4. Bump the metadata

Through a PR — `CLAUDE.md` applies to the release like anything else: issue
first, branch from it, never push to `main`. The issue is worth writing properly:
it is where the release notes live for whoever looks back at this version.

Two files, one command each, from `mobile/`:

```bash
npm version <new-version> --no-git-tag-version
```

That covers `mobile/package.json` and `mobile/package-lock.json`. Then set
`expo.version` in `mobile/app.json` to the same string.

**And give the version its notes.** `mobile/CHANGELOG.md` opens with `## À
paraître`; retitle that section `## <version> — <date>` and open a fresh empty one
above it. The text is French, from the member's side — what they can now do, not
which module changed. It belongs in this PR: written here it gets reviewed with
the bump; written at submission time it gets improvised, which is how a release
ships "Corrections de bugs". Step 6 renders it into the three store fields.

Play accepts 500 characters against the App Store's 4 000, and every release so
far has run over. If the section does not fit, add a `### Play` subsection to it
— the shorter text Play will show, written rather than truncated. `npm run
test:run` fails on a version that fits neither, so this PR is where it surfaces.

**Raise `CLIENT_LATEST_VERSION` in `wrangler.toml` to the same string** (#508).
It is what tells builds already in members' hands that a newer one exists — but
it is a **ceiling**, not an announcement (#708). It goes live with this PR's
deploy, days before either store has approved anything, and on its own word it
used to send every member to a store page with nothing new on it. The server
now advertises the lower of the var and what the stores actually serve, read
hourly by `.github/workflows/store-versions.yml`: an iPhone hears about the new
version once the App Store serves it, an Android phone once Play does, and
builds up to 1.7.0 — which cannot say which store they came from — once both
do. So bumping it here is right, and nothing has to be remembered later.

`npm run test:run` fails if it ever runs *ahead* of `mobile/app.json`. Leave
`CLIENT_MIN_VERSION` where it is: it blocks, and a release is not a reason to
block anybody — and unlike the ceiling, it is not held back by the stores. It
moves only for a named reason (1.6.0 since #604).

**Leave `versionCode` and `buildNumber` alone.** `eas.json` sets
`appVersionSource: "remote"`, so EAS owns them and increments each on its own at
build time. Writing them by hand puts the repo and EAS out of step, and the
store rejects the collision much later, when the build has already been made.

Open the PR, let CI go green, squash-merge, delete the branch, prune. Build from
`main` — the build records the commit it came from, and a build off a branch
leaves the trail pointing somewhere that no longer exists.

### If the release changes native config

Anything in `mobile/app.json` beyond the version, or anything in
`mobile/plugins/`, decides what lands in `Info.plist`, the entitlements and
`AndroidManifest.xml`. Nothing in CI reads any of it — no test, no typecheck, no
linter — so a mistake there is invisible until an installed build launches. 1.1.0
shipped to the App Store and crashed on every launch for exactly this (#420).

Print what the change actually generates before shipping it:

```bash
npx expo config --type introspect
```

`mobile/DISTRIBUTION.md` has the specific traps, including why an iOS usage
string must never be deleted to "not ask for" a permission.

**A new key under `ios.entitlements` means a new capability on the App ID**
(#761) — `associatedDomains` in 1.9.0. The provisioning profile EAS stores
predates it, and a `--non-interactive` build reuses that profile and fails in
Xcode ("doesn't include the Associated Domains capability"). Plan the iOS build
of that release as interactive and handed to the user from the start (step 6).

**The first release built on the Xcode 27 image (#787) is checked on an iOS 27
device before the stores.** `eas.json` pins `macos-tahoe-26.6-xcode-27.2`, and
the scene life cycle now comes from `expo-build-properties`'
`ios.enableSceneSupport` instead of our own plugin. An app built with the iOS
27 SDK without scenes dies at launch with no message (#588), and a simulator
still on iOS 26 launches it fine. So for that release: build `preview` (or
TestFlight) first, open it on a device running iOS 27 — sign in, open a match
from a shared link — and only then submit. A failing prebuild there is the
guard working, not something to work around.

## 5. Demo club and screenshots, before the builds

In this order, from an up-to-date `main` whose deploy has finished: the images
are of the app being shipped, reading the live API.

**Re-anchor the demo club — every release**, not only when recapturing:

```bash
npm run demo:refresh          # prints its plan, writes nothing
npm run demo:refresh -- --apply
```

A store reviewer signs into the live app with the review account, and the demo
club's calendar is built from offsets rather than dates precisely so it can be
re-anchored: three journées played with their scores, one in the coming week,
the rest of the phase a fortnight apart. Skip it and somebody opening the app in
November finds a season that ended in September, with an empty "prochaines
journées" — which is what the screenshots were showing before #520.

It writes to **production**: show the plan and get a yes before `--apply`. It
refuses any id outside the demo club (`assertDemoOnly`) and only ever touches
`demo-*` and the review account, never a real licensee. If the submission slips
by more than a few days, run it again just before: the coming match has to still
be coming.

**Recapture, if that was the decision in step 1:**

```bash
npm run store:screenshots
```

All three targets — one alone leaves a set the check refuses — run in the
background; `-- iphone`, `-- ipad` or `-- android` redoes a single one. It reads
the review login from `.dev.vars` by itself: never print it. The script knows an
image's size, not what is in it, so look at all twenty-four, then **show them to
the user and wait for their go-ahead**: `notes` puts them on both listings.
`mobile/DISTRIBUTION.md` has the traps, the emulator's clock and DNS first.

## 6. Build and submit

**First, check the credentials and the images — before either build starts:**

```bash
npm run store:fastlane -- preflight
```

A few seconds, no network. It ends with the check of step 1 on the screenshots
(#895): a whole, current set, or an empty folder, which leaves the live images
alone. Before that, it asserts the App Store Connect key (`ASC_KEY_ID`,
`ASC_ISSUER_ID`, `ASC_KEY_CONTENT`, parsed not just counted) and the Play
service-account file. These are only reached otherwise when `store:fastlane --
notes` needs them, which is *after* both cloud builds, both uploads, and inside
the window that shuts the moment a version goes to review. 1.4.0 learned
`ASC_KEY_ID` was unset exactly there: Play got its notes, the App Store and
TestFlight did not, and that text cannot be added later without a new version
number (#519).

It does not phone Apple or Google, so it cannot tell you a key has been
**revoked**, nor that the Play account lacks a per-app permission — both surface
at upload, in Apple's or Google's own words. What it catches is the thing that
actually happened: a variable nobody had set on this machine.

From `mobile/`, one command per platform:

```bash
eas build --platform ios --profile production --auto-submit --non-interactive
```

```bash
eas build --platform android --profile production --auto-submit --non-interactive
```

Run them in the background and in parallel — they are independent cloud builds
and each takes anywhere from five minutes to half an hour. Report the build
number and versionCode EAS assigns as it starts, so the user can follow along on
expo.dev.

**`--auto-submit`, never `npm run submit:ios` / `submit:android`.** Those scripts
pass `--latest`, which means "the most recent production build" and not "the one
we just made" — after any build that did not reach the store, they retry a
version the store has already seen and are rejected for it. `--auto-submit`
submits the artifact it just produced.

`--non-interactive` works because the credentials already live on the EAS
servers: the iOS distribution certificate and App Store Connect API key, the
Android upload keystore, and `mobile/google-play-service-account.json` for the
Play upload. If a credential prompt does block a build, that is the one case
`DISTRIBUTION.md` means about needing a real terminal — hand it back to the user
rather than trying to fake a TTY.

The other case is a **new iOS capability** (#761): the stored profile lacks it,
and only an Apple sign-in can add it, which non-interactive mode never does. Give
the user the interactive command, **with the `cd`**, since from the repo root EAS
reads the web `package.json`, writes a stray `eas.json` and `app.json` and fails
on "Invalid slug":

```bash
cd mobile && eas build --platform ios --profile production --auto-submit
```

They answer yes to the Apple sign-in; EAS enables the capability and regenerates
the profile. Android still runs in the background meanwhile. A watcher waiting
on the iOS build must wait for a build number **above** the failed one — the
failed build stays the newest entry until the new one is queued.

### Where the builds land

Neither goes straight to the public. iOS arrives in App Store Connect for
TestFlight and review; Android lands on the Play `internal` track, set by
`eas.json`. **Promotion to production is manual, from each console** — say this
plainly when reporting, so nobody thinks the release is live when it is not.

On the iOS side that promotion starts with a **new version record** in App Store
Connect, named for the exact `expo.version` of this release. The record's number
is what the product page shows, and it is allowed to differ from the build's — the
live record still says 1.0 while carrying the 1.2.0 binary, because no record was
ever made for 1.1.x or 1.2.0. One release, one new record, so the store page and
the repo finally agree.

### The three fields EAS does not fill

`eas submit` uploads the binary and no text at all. Fastlane fills the three
text fields from `mobile/CHANGELOG.md` — **Nouveautés de cette version** (App
Store), **Éléments à tester** (TestFlight) and **Notes de version** (Play). Once
both builds have finished (from `mobile/` or the repo root — either works):

```bash
npm run store:fastlane -- notes
```

**Through the npm script, never `bundle exec fastlane` directly.** `bundle` on a
plain PATH is macOS's system Ruby 2.6, which fails with
`Could not find 'bundler'`; the script resolves Homebrew's Ruby and sets the
UTF-8 locale fastlane needs to upload accented French intact.

**After the builds, never before — and before submitting for review.** The
generator reads the version's numbers off a finished production build of that
exact version; run before, there is no such build and it stops. And App Store
Connect freezes *Nouveautés de cette version* once a version leaves the editable
state, so `ios_notes` run after submission fails with *"The version number has
been previously used"* — deliver finding no editable record and being refused a
new one. That text then costs another version and another review. That is deliberate — a Play changelog named for the wrong
`versionCode` uploads nothing and reports success.

The same lane uploads the screenshots in the folders, and **replaces** what both
listings show. It refuses a set that is not whole and current.

It then **attaches the build** to the iOS version record, so *Add for Review* is
not blocked on "You must choose a build", and reads the version back: it says
« rattaché » only of what App Store Connect shows (#901). It comes after the
TestFlight step, which waits for Apple to finish processing. If it still stops
there, wait for the TestFlight mail, then run that step alone — and
`android_notes`, which had not been reached:

```bash
npm run store:fastlane -- attach_build
```

Two things still need a human, and both belong in the report: pressing **Submit
for review** in App Store Connect, and promoting off the Play `internal` track.
The lanes create the version record, fill the text, attach the build and upload
the images; they publish nothing.

**The update banner follows on its own.** Once a store serves the version —
Apple has released it, or a Play release on the track members install from
(`production`, else `beta`, else `alpha`; never `internal`) has passed
Google's review and is fully rolled out —
the next hourly run of `store-versions.yml` records it and the banner appears
for that store's builds. A staged Play rollout does not count until it reaches
100 %: members outside the fraction would press the banner and find nothing.
To skip the wait after a promotion:

```bash
gh workflow run store-versions.yml
```

Its log says what each store serves and from which Play track. A red run means
a store could not be read — its last known version is kept, so the banner holds
back rather than misleads, but say so in the report.

If the version is over Play's 500 characters, the generator fails with the count
and asks for a `### Play` subsection in the CHANGELOG — the short text, written
rather than cut. Write it in the step-4 PR alongside the notes it shortens, not
here: `npm run test:run` checks it, so a missing one fails CI on that PR rather
than blocking a release. `mobile/DISTRIBUTION.md` has the rest.

## Reporting

When both finish, give the user the version, the iOS build number, the Android
versionCode, the submission links, and what is left for them to do by hand. If
one platform fails and the other succeeds, say so and keep the successful one —
they are separate releases that happen to share a number.
