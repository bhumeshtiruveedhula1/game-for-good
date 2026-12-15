# FloodGame
### An Interactive 3D Simulation Game for Flood Mitigation & Disaster Education
Developed by the [Hydroinformatics Lab (IHI Lab) at Tulane University](https://hydroinformatics.tulane.edu/)

📄 **Read the Paper:** [FloodGame: An interactive 3D serious game on flood mitigation for disaster awareness and education (*Environmental Modelling & Software*, 2025)](https://doi.org/10.1016/j.envsoft.2025.106418)

<div align="center">
    <img src="./css/img/gameplay.png" alt="FloodGame Gameplay" style="width:88%; border-radius: 14px; box-shadow: 0 12px 36px rgba(0,0,0,0.35); margin: 15px 0;">
</div>

⭐ **If you find FloodGame helpful for research, teaching, or learning about flood resilience, please consider giving this repository a star! It helps others discover the project and supports our open-source work.**

---

## Competition release candidate • Overview & attribution

This branch (`competition/release-candidate`) builds upon [FloodGame](https://github.com/uihilab/FloodGame) while preserving the original hydrological equations, city maps, damage curves, and mitigation pricing. The repository separates upstream work from competition additions:

- **Original FloodGame (Tulane IHI Lab)**: 3D Three.js r116dev city scenes, six historical US disaster maps, connected flood-fill simulation (threshold 55), building damage/population accounting, purchase controls, weather/USGS helpers, rule-based Guide, and PostgreSQL/PostgREST logging gateway.
- **Competition stabilization (M1)**: Hardened file/database/API access, added direct PostgreSQL support and tests, removed external upstream telemetry, vendored offline browser assets, fixed purchase/refund/demolition math, and disabled unsimulated actions.
- **Numerical strategist & OpenVINO model (M2B)**: Implemented `backend/strategist/` deterministic single/pair simulator engine, compact MLP pair-interaction surrogate (`ai/artifacts/strategist.*`), and optional native `openvino-node` CPU batch inference verified against exact simulation.
- **Live strategy engine & release preparation (M2C & M3)**: Connected `window.floodIntelligenceBridge`, persistent worker execution (`POST /api/strategist/analyze`), Flood Intelligence panel (`js/floodIntelligence.js`), cyan intervention highlights, simulator exposure overlay, strict live-state parity, jQuery `3.7.1` security upgrade, bounded public rate limiting, [Render Blueprint](render.yaml), **Standard Play / Manual Challenge / Assisted Challenge** comparison & reload-based replay (`js/resultsComparison.js`), optional mission objectives, and context-sensitive guided onboarding (`js/tutorialManager.js`).

See [contribution history](CONTRIBUTIONS.md), [M3 release report](M3_RELEASE_REPORT.md), [M3 regression results](M3_REGRESSION_RESULTS.csv), [release checklist](RELEASE_CHECKLIST.md), [M2C integration report](M2C_INTEGRATION_REPORT.md), [strategist API reference](STRATEGIST_API.md), [AI setup](AI_SETUP.md), [model card](AI_MODEL_CARD.md), [security changes](SECURITY_CHANGES.md), and [deployment guide](DEPLOYMENT_GUIDE.md).

## Run locally

Use Node.js 24 or newer with npm, a WebGL-capable desktop browser and hardware acceleration. Python, Google credentials and a database are unnecessary for the built-in scenarios.

1. Obtain the competition source tree and open a terminal in the repository root directory containing `package.json` and `server.js`.
2. Run the following commands. Use `npm ci --omit=optional` if native `openvino-node` is not desired or unsupported on the target host (deterministic recommendations remain available). In Windows PowerShell use `npm.cmd` if script execution is restricted.

   ```sh
   npm ci
   npm start
   ```

3. Open [the local game](http://localhost:3005/) and check [server health](http://localhost:3005/health). The health response is `{"status":"ok"}`. Use the HTTP server even when offline. Opening index.html directly skips the server and module loading will fail.
4. If the port is busy, stop your previous instance with Ctrl+C or set `$env:PORT='3006'` in PowerShell before starting and open that port. The default service listens on all IPv4 interfaces. Use a trusted network and local firewall.
5. Run `npm test` to exercise the server. The database integration case runs when TEST_DATABASE_URL points to an initialized disposable PostgreSQL database. Run `npm audit` for the npm dependency tree. Vendored browser code has a separate [security review](SECURITY_CHANGES.md).

### Optional chat storage

Copy .env.example to .env locally using `Copy-Item .env.example .env` if you need configuration. Keep it private. Use your own PostgreSQL database, run [setup.sql](setup.sql) in its public schema and set DATABASE_URL on the server. Restart and check the connection diagnostic. [Deployment instructions](DEPLOYMENT_GUIDE.md) cover permissions, PostgREST compatibility, optional admin access and verification. With logging disabled the guide still answers and displays a notice. When configured, prompts and responses are stored with session, city and timestamp. Avoid sharing personal information in chat.

## How to play

1. Click **Next**, choose a built-in city, graphics setting, weather preset, **Gameplay Mode** (`Standard Play`, `Manual Challenge`, or `Assisted Challenge`), and optional **Mission Objective**, then click **Launch Simulation**. Wait for the terrain and buildings to load.
2. Follow or skip the optional **Tutorial** card at any time (replayable via the top-right **Tutorial** button; never auto-purchases defenses and automatically omits intelligence stages in Manual Challenge).
3. Drag to orbit, scroll to zoom and right-drag or use arrow keys to pan. Use **Risk** to see vulnerable areas. Click a tile and open **Abilities** to see options and prices.
4. Spend the $50 million budget on flood walls, sandbags, elevation, insurance or relocation. For relocation choose an open park as the destination. Demolition removes a building for $250. Uncheck a purchased wall or sandbag to undo it.
5. Open **Guide** (unavailable in Manual Challenge) for rule-based advice about the city and budget. It matches keywords to preset answers. It has no inference model and cannot change your city.
6. Open **Flood Intelligence** (unavailable in Manual Challenge; top-right button or **INTEL** in the bottom bar) to analyze your current city state for simulator-verified flood walls, sandbags, elevation upgrades, and nearby defense pairs across **Protect People**, **Economic Efficiency**, and **Protect Infrastructure**. Choose **Simulation Strategist — Recommended** (deterministic default) or **Intel OpenVINO Strategist — Experimental** (CPU neural pair shortlisting when `openvino-node` is installed), toggle **Show Flood Exposure**, and use **Locate** / **Inspect** to highlight tiles and pre-fill the existing purchase controls for manual confirmation.
7. Click **Finish** during the countdown or wait for it to expire. Review the primary outcome cards, infrastructure metrics, side-by-side comparison against matching completed runs (same city, budget, threshold, scenario, and baseline), and **Replay as Manual Challenge** / **Replay as Assisted Challenge** controls. Close the report to inspect the flooded city.

## What the game measures

- A fixed level of 55 spreads from water cells to four connected neighbors below that threshold. The highest of the wall, sandbag and building elevation values raises a tile's effective height. Water rises visually to the resulting depth. The weather presets and optional USGS gauge readings provide context only. The game does not simulate rainfall runoff.
- Building loss uses stored structure and content damage curves. Insurance leaves 15% of the modeled loss. The upstream damage and critical-building classifications omit water treatment (Wat). Population impact counts occupants of flooded buildings. These educational figures cannot predict real flood damage or casualties.
- The minimap uses a local radar view. All six cities and the required scripts, fonts and models are served locally. Internet access is needed for live USGS readings. The game reports unavailable readings when offline.
- Custom generation is disabled for hosted play because it launches Python and overwrites shared data. Shelters and wet/dry floodproofing lack simulated benefits. Unsupported structure options with missing prices or placement models are unavailable. Change Tile still offers road and grass. Sandbags offer the three priced heights.

| Defense | Upstream price in this build |
| --- | --- |
| Flood wall | $38, $76, $143 or $190 per perimeter foot for 1–4 ft, using 500 ft for open land |
| Sandbags | $33, $66 or $99 per perimeter foot for 1–3 ft on buildings |
| Elevation | $30–54 per square foot depending on height |
| Insurance | 0.5% or 1% of combined property and contents value |
| Relocation | $81 per square foot |

## Real-World Historical Scenarios

FloodGame comes with 6 historical US flood disaster scenarios:

* **St. Bernard Parish, Louisiana (Hurricane Katrina, 2005)**:
  A coastal parish next to New Orleans. In 2005, storm surge breached canal levees, submerging 98% of the parish under 8–12 feet of water. *Strategy: Build high flood walls along canals and protect residential areas.*
* **Des Moines, Iowa (The Great Flood of 1993)**:
  Located where the Des Moines and Raccoon Rivers meet. In 1993, the municipal Water Works was submerged, leaving 250,000 people without clean tap water for 12 days. *Strategy: Defend the water treatment plant and downtown banks.*
* **Cedar Rapids, Iowa (Record 2008 Flood)**:
  A major manufacturing hub on the Cedar River. In 2008, the river crested 11 feet above any past record, flooding 1,300 city blocks. *Strategy: Build levees around food factories and water utilities.*
* **Iowa City, Iowa (2008 Midwest Floods)**:
  Bisected by the Iowa River. In 2008, the upstream Coralville Reservoir overflowed, causing $750M in damage to University labs, student housing, and medical centers. *Strategy: Protect hospitals, schools, and university housing.*
* **Davenport, Iowa (Record 2019 Flood)**:
  Has no permanent concrete sea wall, choosing instead to keep its riverfront open with parks and temporary barriers. In 2019, temporary barriers breached, flooding downtown for 51 straight days. *Strategy: Use temporary sandbags and elevation.*
* **Greenville, Mississippi (Great 1927 Flood)**:
  A historic Mississippi Delta town at the site of the famous 1927 levee breach that flooded 27,000 square miles. *Strategy: Protect river ports and grain storage facilities.*

---

## API

The Node service serves the frontend and same-origin JSON API. `GET /health` checks liveness. `POST /api/strategist/analyze` validates a compact live-state overlay and runs simulator/OpenVINO strategy optimization on a persistent worker thread (see [STRATEGIST_API.md](STRATEGIST_API.md)). `POST /log` accepts `session_id`, `role` (`user` or `assistant`), `message` and optional `location`. `GET /get-logs` accepts an optional `session_id` filter. `GET`, `PATCH` and `DELETE /logs/:id` manage one row. All log reads and modifications require `x-api-key`. `POST /generate-map` is unavailable by default.

## License and credits

The upstream [LICENSE](LICENSE) contains GPLv3. The npm metadata declares ISC. This branch preserves both declarations and does not resolve or change the upstream license. See [CONTRIBUTIONS.md](CONTRIBUTIONS.md) for attribution and outstanding permissions.

## Contributing

FloodGame is free and open-source. We welcome help from developers, teachers, and researchers:
* **Bug Reports & Ideas**: Open an issue on GitHub.
* **Code Contributions**: Submit a pull request with new features, visual improvements, or optimization fixes.
* **Teaching & Classroom Use**: If you are using FloodGame in a course or workshop, feel free to reach out to our lab team!

⭐ **Enjoying FloodGame? Please leave a star on GitHub — it helps more students and researchers find the tool!**

---

## Acknowledgements

FloodGame is developed and maintained by the **Hydroinformatics Lab (IHI Lab) at Tulane University**: [https://hydroinformatics.tulane.edu/](https://hydroinformatics.tulane.edu/)

This work is supported by the **National Science Foundation (NSF)** under the Pathways to Enable Open-Source Ecosystems (POSE) program.

---

## Citation & References

If you use FloodGame in your research, software, or teaching, please cite the official journal publication:

### Related Lab Publications
* **Demiray, B. Z., Sermet, Y., Yildirim, E., & Demir, I. (2025).** FloodGame: An interactive 3D serious game on flood mitigation for disaster awareness and education. *Environmental Modelling & Software*, 188, 106418. [https://doi.org/10.1016/j.envsoft.2025.106418](https://doi.org/10.1016/j.envsoft.2025.106418)
* **Ewing, G., Mantilla, R., Krajewski, W., & Demir, I. (2022).** Interactive hydrological modelling and simulation on client-side web systems: An educational case study. *Journal of Hydroinformatics*, 24(6), 1194–1206. [https://doi.org/10.2166/hydro.2022.061](https://doi.org/10.2166/hydro.2022.061)
* **Sermet, Y., & Demir, I. (2022).** GeospatialVR: A web-based virtual reality framework for collaborative environmental simulations. *Computers & Geosciences*, 159, 105010. [https://doi.org/10.1016/j.cageo.2021.105010](https://doi.org/10.1016/j.cageo.2021.105010)
* **Erazo Ramirez, C., Sermet, Y., Molkenthin, F., & Demir, I. (2022).** HydroLang: An open-source web-based programming framework for hydrological sciences. *Environmental Modelling & Software*, 157, 105525. [https://doi.org/10.1016/j.envsoft.2022.105525](https://doi.org/10.1016/j.envsoft.2022.105525)
* **Xiang, Z., & Demir, I. (2022).** Flood markup language – A standards-based exchange language for flood risk communication. *Environmental Modelling & Software*, 152, 105397. [https://doi.org/10.1016/j.envsoft.2022.105397](https://doi.org/10.1016/j.envsoft.2022.105397)
* **Haltas, I., Yildirim, E., Oztas, F., & Demir, I. (2021).** A comprehensive flood event specification and inventory: 1930–2020 Turkey case study. *International Journal of Disaster Risk Reduction*, 56, 102086. [https://doi.org/10.1016/j.ijdrr.2021.102086](https://doi.org/10.1016/j.ijdrr.2021.102086)

---

<div align="center">
    <sub>FloodGame · Hydroinformatics Lab at Tulane University · Open Source · Web-Native · Community-Governed</sub>
</div>
