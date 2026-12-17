# STS User Manual

`STS_User_Manual.docx` is the step-by-step user manual of the AP Stock Transfer System, with screenshots. Edit it in Word as you like; regenerating overwrites it, so copy your edited version elsewhere first (or put the change in `outline.cjs`).

## How it is made
1. **Capture** (`capture/*.capture.ts`): Playwright drives Dev with the saved sessions in `.auth/dev` (main = User/Admin, firstApprover, finalApprover). A recorder hooks into the suite's page objects: each click becomes a numbered step with a screenshot (the clicked element outlined in red), typed fields become a field / value table. Sign-ins are never recorded.
2. **Texts** (`outline.cjs`, `roles.cjs`): chapters, intros, notes, and the wording of the recorded steps (`stepOptions`: `rename`, `drop`, `fields` per procedure).
3. **Build** (`build-manual.cjs`): writes the .docx from both (A4, contents, page numbers).

```
npm --prefix docs/user-manual install                                   # once (docx library, only for this folder)
npx playwright test --config docs/user-manual/playwright.config.ts      # all chapters (about 45 min)
npx playwright test --config docs/user-manual/playwright.config.ts -g "04 Certificates"   # one chapter
node docs/user-manual/build-manual.cjs
```
Screens that cannot be captured (the MyApps / Ping sign-in portal, `screenshots/00-sign-in-portal/`) come from screenshots you take; outline them in red with
`CROP="x,y,w,h" node docs/user-manual/annotate.cjs <in.png> <out.jpg> "x,y,w,h" ...` and add them as a `manualSteps` block in `outline.cjs`.

In Word, right-click the table of contents > Update Field after opening a new build.

## Demo data
The screenshots use the demo company **Sample Corporation** (`SAMPLECO12141618`) and its stockholders, recorded in `demo-data.json` with every transaction made for the manual (SUB-, DIR-, TRF-, REP-, VOID-, RED-, AMD- refs). A chapter whose transaction already exists is not made again; the Add forms of Maintenance and Settings are filled in and cancelled. Delete `demo-data.json` to make a fresh demo company (new records in Dev).
