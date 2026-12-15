# Maestro device flows

End-to-end flows for the dashboard designer on a real Android phone or emulator, against the
preview APK (`eas build --profile preview`). Every flow starts from a clean install and turns on
**sample data**, so they never read or change a real journal.

```bash
curl -fsSL "https://get.maestro.mobile.dev" | bash   # once
adb install training-notes.apk
maestro test .maestro/                               # all flows
maestro test .maestro/designer-approve-draft.yaml    # one flow
```

| Flow | Checklist row |
|---|---|
| designer-sample-mode | D01 |
| designer-add-module | D02 |
| designer-template | D03 |
| designer-approve-draft | D05 |
| designer-history-restore | D08 |

Controls are found by `testID` where text would be ambiguous (switches, footer buttons). If a flow
fails, `maestro test --debug-output out/` keeps screenshots of each step for the bug report.
