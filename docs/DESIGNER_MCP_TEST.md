# Testing the dashboard designer with Claude over MCP

Two ways to test, both on the sample journal so your own data is never involved:

- **A. On a computer only (fastest).** A phone simulator plays the phone's part. Use it to see what Claude receives, how it recommends modules and layouts, and how the drafts round trip.
- **B. With the app on your phone.** Turn on sample data in the app and exchange the files through a synced folder (iCloud Drive, Google Drive, OneDrive).

What Claude can see is the same in both: the metric list (names, units, types, zones, which calculations are allowed), the visuals and size rules, your dashboards and their recipes, the drafts waiting and what happened to earlier proposals. **No session values.** Aggregate numbers for one draft (`preview_stats`, at most 24) only after you allow it on the phone.

## A. Computer only

From the project folder, after `npm install`:

```bash
npm run designer:sim -- init --folder designer-exchange
```

This writes `designer-exchange/training-notes-ai-context.json` (what the phone would share) from six months of sample rides, runs and swims, and prints a **pairing key** (`TNP-…`). Give that key to the companion once:

```bash
npm run mcp:designer -- pair --folder designer-exchange
```

Paste the key and press Enter. The companion stores it in `~/.training-notes/designer-companion.json` (readable only by you), never in the exchange folder, and prints a fingerprint that matches the simulator's. From then on every draft it writes is signed, and the simulator — like the app — refuses drafts that are unsigned, signed with another key, changed after signing, imported twice, or older than 14 days.

**Claude Code:** open this project in Claude Code. `.mcp.json` registers the `training-notes-designer` server on `designer-exchange`; approve it when asked. **Claude Desktop:** add to `claude_desktop_config.json` (Settings → Developer → Edit config), with your own absolute path:

```json
{
  "mcpServers": {
    "training-notes-designer": {
      "command": "node",
      "args": ["--import", "tsx", "/ABSOLUTE/PATH/training-notes/scripts/designer-mcp.mts", "--folder", "/ABSOLUTE/PATH/training-notes/designer-exchange"],
      "cwd": "/ABSOLUTE/PATH/training-notes"
    }
  }
}
```

Then ask Claude, for example:

1. *"Look at my Training Notes capabilities and dashboards. What would you add to my Bike dashboard to see whether my aerobic fitness is improving? Propose it."*
2. *"Propose a time-in-zones module for my rides, placed before Power vs heart rate."*
3. *"My Run base dashboard has a module I can never fill. Propose a layout change."*
4. *"Ask for the numbers behind your first draft and tell me if the trend is worth a large module."*

After Claude proposes, play the phone:

```bash
npm run designer:sim -- sync --folder designer-exchange
```

(imports the drafts with the same parser and validator as the app). Add `--allow-stats` to answer `preview_stats` as if you tapped **Allow once**, `--approve all` or `--approve <draftId>` to tap **Add**, `--discard <draftId>` to discard. Then:

```bash
npm run designer:sim -- show --folder designer-exchange
```

shows every dashboard as the phone would calculate it (state, headline, series, caveat). Claude sees the result on its next `list_dashboards`.

## B. With the app

1. Dashboards → More → **Try with sample data** (or AI connection → Preferences → Use sample data). A *Sample data* banner stays visible; your journal and dashboards are untouched. Switch back with **Use mine**.
2. AI connection → **Pair with computer**. The phone shows a key (`TNP-…`) and a fingerprint. On the computer run `npm run mcp:designer -- pair --folder <synced folder>` and paste the key (use **Copy key** to send it to yourself). Both sides now show the same fingerprint.
3. AI connection → **Share metric list** → save `training-notes-ai-context.json` into a synced folder, e.g. `iCloud Drive/TrainingNotes`.
4. On the computer, point the MCP server's `--folder` at that synced folder and ask Claude as above. Drafts appear in `<folder>/drafts/`.
5. On the phone: AI connection → **Import draft file** → pick the draft. Review it, then **Add to dashboard** or **Discard**. For a `preview_stats` request, import the request file and answer on the draft.
6. Share the metric list again so Claude sees what you decided.

No computer at hand? In sample mode, AI connection → **Receive a sample proposal** creates a signed proposal as the companion would, so you can try the review screen on the phone alone.

### Versions

Both files say which exchange protocol they use (now 2) and the context file also says which app version and designer file version made it. When the phone and the companion disagree, the side that notices says which one to update (*"Update the desktop companion"* / *"Update the Training Notes app"*) and nothing is imported. `get_capabilities` shows the app and companion versions, so Claude can tell you too.

## Expected results (checked)

The loop was run end to end against the sample journal (see `tests/dashboard-designer.test.ts` and the commands above):

| Step | Result |
|---|---|
| `get_capabilities` | power W and heart rate bpm (mean only, with zones), distance, cadence, speed, route (GPS), tags, notes; no running power |
| `propose_module` with a colour | refused: `STYLE_KEY_FORBIDDEN` at `visual.color` |
| summing heart rate | refused: `CALC_NOT_ALLOWED`, hint lists `time_in_zones` |
| "Power at 135–145 bpm" by month, after Weekly volume | draft; after **Allow once** `preview_stats` returns Jun 164 → Nov 181 W |
| approve all | Bike v3 with the two AI-made modules in place and filled; Run base v2 without the unfillable module |
