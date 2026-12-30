# 1.92MW NVIDIA GB200 liquid-cooled AIDC 3D thermal and A* rover digital twin

Live interactive WebGL application: [https://zzgtylor.github.io/pascal-aidc-thermal-twin/](https://zzgtylor.github.io/pascal-aidc-thermal-twin/) | [English UI (?lang=en)](https://zzgtylor.github.io/pascal-aidc-thermal-twin/?lang=en) | [Pascal Max Native 3D Cloud Viewer](https://editor.pascal.app/s/pvg_RLjhmkIjjR93F6S1YhMv7F-sj4_h_91oe5yBd5USWKI)

Interactive 3D WebGL digital twin of a 1.92MW NVIDIA GB200 NVL72 liquid-cooled AI data center compute hall. The application parses a 49-node architectural scene generated with `@pascal-app/cli` MCP, solves a 2D finite-difference thermal diffusion and forced-convection field on a 48 by 28 grid at 0.5m resolution, plans collision-free 8-directional A* autonomous mobile robot paths around thermal plumes, and streams 5Hz telemetry frames over FastAPI WebSockets and optional MQTT broker publishing.

![1.92MW GB200 Liquid-Cooled AIDC Thermal Hotspot Inspection](./public/renders/aidc-hotspot.jpg)

## Author contact

* X [@ZzgTylor](https://x.com/ZzgTylor)
* Email [fiee973939@gmail.com](mailto:fiee973939@gmail.com)
* Phone and WhatsApp [+1 (448) 442-6128](https://wa.me/14484426128)

## Hall inventory and telemetry parameters

| Parameter | Specification |
| --- | --- |
| Pascal MCP scene | `public/data/aidc-hall-build.json` with 49 nodes from 48 MCP tool calls and 0 collisions |
| Compute racks | 16 NVIDIA GB200 NVL72 120kW liquid-cooled racks split across Pod A and Pod B |
| Coolant distribution | 4 liquid-to-liquid 600kW CDUs supplying PG25 secondary coolant |
| Power and robotics | 2 modular 1.2MW PDU switchgear lineups and 1 inductive AMR dock at `[-10.2, -6.2]` |
| Thermal PDE grid | 48 columns by 28 rows at 0.5m cell size across `x` in `[-12, 12]` and `z` in `[-8, 6]` |
| Facility PUE range | 1.09 in nominal operation up to 1.26 during Pod B primary chilled-water throttling |
| AMR standoff window | 1.8m to 2.5m outside the active thermal keep-out contour with unobstructed line of sight |

## Architecture and domain modules

* `src/domain/types.ts` defines the typed data structures for Pascal architectural nodes, rack and CDU telemetry records, the 48 by 28 thermal field, and A* path outputs.
* `src/domain/pascalAidcParser.ts` evaluates parametric `{ op, args }` expressions inside `public/data/aidc-hall-build.json` and extracts coordinates and oriented bounding boxes for all 16 racks, 4 CDUs, 2 PDUs, 5 columns, walls, zones, and `AMR-DOCK-01`.
* `src/domain/thermalFieldSolver.ts` runs 56 iterations of an explicit 2D finite-difference diffusion and upwind forced-convection solver driven by rack IT load, coolant outlet temperature, and CDU pump speed.
* `src/domain/astarPathfinder.ts` inflates equipment and wall obstacles by rover clearance, selects a line-of-sight thermal camera inspection cell 1.8m to 2.5m outside the active hazard contour, and computes both `baselineShortestPath` and `thermalSafePath`.
* `src/components/AidcThermalCanvas3D.tsx` renders the Three.js scene, instanced 3D volumetric thermal voxel plumes, floor heatmap tiles, dashed baseline versus emerald safe A* paths, 4 camera stops, and the animated LiDAR and dual-thermal PTZ rover.
* `src/App.tsx` provides bilingual Chinese and English controls, 4 thermal fault scenarios, a 36C to 52C keep-out slider, a draggable 3D versus studio render split curtain, and a live WebSocket and MQTT inspector modal.
* `backend/telemetry_server.py` serves `GET /api/health`, `GET /api/telemetry`, `POST /api/scenario/{scenario_id}`, and `WebSocket /ws/telemetry` at 5Hz while publishing frames to MQTT topic `aidc/hall01/telemetry` whenever `MQTT_BROKER_URL` is configured.

## Run the web application

Install dependencies and start the Vite development server:

	npm install
	npm run dev

Open `http://127.0.0.1:5175` in a browser. Append `?lang=en` to load the English interface directly.

## Run the FastAPI WebSocket and MQTT server

Create a virtual environment, install backend requirements, and launch the telemetry server on port 8765:

	python3 -m venv .venv
	.venv/bin/pip install -r backend/requirements.txt
	.venv/bin/python backend/telemetry_server.py

Set `MQTT_BROKER_URL` before launch to publish every 5Hz frame to an MQTT broker on topic `aidc/hall01/telemetry`:

	MQTT_BROKER_URL=mqtt://127.0.0.1:1883 .venv/bin/python backend/telemetry_server.py

Open the stream modal in the top bar of the web UI and click **Connect Live WS** against `ws://127.0.0.1:8765/ws/telemetry` to switch from the built-in 60fps deterministic solver to live backend streaming.

## Verification commands

Run the Vitest domain engine test suite, TypeScript compiler check, Vite production build, and Python backend test suite:

	npm test
	npm run build
	.venv/bin/pytest -v backend/test_telemetry_server.py

## License

Released under the MIT License. See `LICENSE` for details.
