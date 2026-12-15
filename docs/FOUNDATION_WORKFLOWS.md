# Training Notes foundation workflows

Journal opens first. **Record** in the raised navigation action starts the same setup from every main tab. The Journal header separates **Record** from **Add**, where an athlete can log a session manually, write a note, or import an activity.

## Plan, record and review

- In **Calendar → Synchronize calendars**, import an ICS or CSV file. Give the plan a name and review the dates, selections and training targets before saving. Manage visibility, name and individual workouts under imported plans. Calendar sharing lets you name one combined ICS export.
- In **Record → Workout**, select an item from today's visible agenda. Its title, targets, goal, effort and labels travel with the recording. The chosen effort and plan labels become Journal tags that local metric and rule filters can use. Measured duration, pace, power and heart rate come from the recorded data or a manual log.
- In **Record → Advanced**, choose live fields and optionally pick a saved route or generate an online loop. Recommendations use the selected sport and effort. Time-based recommendations use recent matching sessions or a pace or speed you enter. Saving a session keeps a reusable route available for later. A selected workout is optional.
- In the Journal, a session opens with its notes, recorded measurements and links to the review map and files. Review fields are configured independently of live recording fields. Edits to a recorded session cover title, notes and tags. Manually entered measurements are editable. **Remove from journal** excludes an entry from the local views and metrics. **Settings → Data & Privacy → Removed entries** lets you restore it.

## Dashboard

The tab starts in the dashboard chooser until the athlete sets an explicit default. The default is stored locally and opens each time the tab is entered. **Choose or manage dashboards** returns to the chooser, where the athlete can switch, change the default or clear it. Personal dashboards and installed recipes can both be selected. Existing layouts and the last-used selection are preserved on upgrade.

## Data, connections and offline behavior

**Settings → Data & Privacy → Raw files & data** previews and shares canonical Journal JSON, the original GPX and the raw Bluetooth packet file where present. **Settings → Connections → Export** groups these actions with Calendar and recipe sharing. Calendar Google authorization requires the project owner's OAuth setup. Online map tiles and route generation use their existing explicit consent.

Bluetooth capture preserves packets that reach the app from supported Heart Rate, Cycling Power and Fitness Machine Indoor Bike measurements during active recording. Packets retain the original characteristic payload, device/characteristic identity, receipt timestamp and supported decoded fields. Stored averages select the most frequently sampled source per channel and keep the other sources in the raw file. Incomplete captures are indicated when the app detects loss, including the per-recording packet limit. Connection interruptions and background delivery can leave gaps. Recordings made before capture support can only expose the fields they stored.

Device work remains reviewable through its raw files and the offline rule proposal flow. User-defined recipes and local MCP use their existing reviewed import path. Calendar labels and real measurements can inform filters and rules. The foundation does not estimate physiological thresholds from zone labels or reconstruct measurements that were never recorded.
