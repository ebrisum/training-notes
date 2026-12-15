# Session Studio

The attached HTML is the reference for the linked map and telemetry presentation. Training Notes reuses its native MapLibre basemap and ported the planned and recorded route styling, fit and zoom controls, endpoints, cursor, and timestamp-based scrubbing to its React Native components. The attached Python engine is the reference for deterministic loop variants, distance calibration and geometric ranking. The supplied diagram guides the separation between local recordings, calculations, user configuration and rendering.

## Before, during and after a session

| Stage | Workflow |
| --- | --- |
| Set up | In Journal, open the recorder. Optionally select today’s planned workout or imported calendar event. Choose running or cycling, outdoor or indoor, an effort and a time or distance target. Choose a saved route, request recommendations, or start freely. |
| Preview | Check the planned line before starting. Locally saved route suggestions are matched by sport and target distance. They can start elsewhere, so check the map before selecting. Online loops start near the GPS position requested for that action. |
| Record | The same map shows the planned line alongside newly captured GPS points. The live cursor follows the latest point and can be moved to inspect earlier points. Pause, resume, lap and finish remain available independently of the chosen live fields. |
| Review | Open the saved session map in Journal. Compare the retained plan and recorded trace, scrub the GPS chart and choose your summary fields. Save the recorded route or selected plan to your local library for another session. |

Choosing an agenda item preserves a reference and the reviewed title in the recording. It does not mark the workout complete or revise the calendar event. Plan-duration estimates sum the existing blocks and the preview displays the first block’s power target as context.

## Estimates, providers and data ownership

- A distance target is used directly. A time target uses the median speed of up to 30 recent personal sessions from the last 120 days, with the same sport and the selected effort label. Two usable sessions are required. If there is too little history, supply running pace in min:sec/km or cycling speed in km/h. The app uses the effort tag the athlete chose, with no inferred physiological zone or preset pace.
- Saved routes work offline. They preserve pause and gap boundaries, and the journal retains the original GPS file. Reusable route geometry preserves segment boundaries while capping the number of displayed vertices. Saved route suggestions are matched by distance, so review their location before using them.
- **Generate a route online** asks for confirmation and foreground location. The request sends the start and generated waypoint coordinates to the public FOSSGIS foot or bicycle router. It does not send workout history, sensor data or an app account. The service logs route requests. Training Notes requests two variants and may request one distance correction, serialised at one request per second. It shows routed results that meet closure and distance checks. [Provider privacy and usage](https://routing.openstreetmap.de/about.html) · [Fix OpenStreetMap](https://www.openstreetmap.org/fixthemap)
- **Show streets** is a separate opt-in action that requests basemap tiles for the visible area. If the basemap fails, the local map can still display the available geometry. [MapLibre for Expo](https://maplibre.org/maplibre-react-native/docs/setup/expo/)
- Live fields and review fields are stored independently on the device. Review uses measurements actually available in the saved session, including elapsed time, distance and lap count. Linked charts use saved timestamps and GPS geometry. Bluetooth fields are available live. This version does not store a Bluetooth telemetry stream for replay.
- Local preferences, route reuse and recording metadata stay separate from the schedule, rules and optional MCP modules. The prototype’s demo sessions, HTML runtime and alternate geocoders are not part of the app.

## Device acceptance

Open Journal → Record session, select an agenda workout and confirm the filled target. Generate an online route, then select it and start recording. Confirm that the two lines remain visually distinct as GPS points arrive. Pause and lock the phone, resume and finish. In the session map, scrub to a point, save the route and edit the review fields. Start a new outdoor session in airplane mode and confirm that the saved route is selectable and live fields retain their separate configuration. Repeat indoor without a GPS route and verify that available live sensor values show without fabricated readings in review.
