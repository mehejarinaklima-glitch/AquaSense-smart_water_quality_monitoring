# 💧 AquaSense — Smart Water-Quality Monitoring

AquaSense is an end-to-end water-quality monitoring system: an **ESP32 sensor node** measures pH,
TDS, turbidity and temperature, streams the readings over **USB or Firebase**, and a **web app**
screens every reading against **WHO / KEBS** drinking-water limits, explains the result with charts,
a 3D map and a spoken briefing in **English or Bangla**, and can optionally test a dataset with a
**hybrid machine-learning model**.

Everything runs in the browser — there is no backend server, and uploaded data stays on the user's device.

---

## Features

- **Live monitor** — stream readings from Firebase Realtime Database or straight from the ESP32 over a USB cable
  (Web Serial). Sessions are recorded and saved automatically when you stop or the device disconnects.
- **Upload & analyse** — drop in a CSV or Excel file; every reading is screened in seconds.
- **Analysis dashboard** — verdict, compliance breakdown, limit bands, control charts, trends, sample table and
  CSV export.
- **3D Bangladesh map** — sampling sites on an extruded map with division borders and national highways;
  locations come from `Latitude`/`Longitude` or `Location` columns and are validated.
- **AI voice briefing** — a short spoken summary in English or Bangla (Google Gemini TTS with an offline fallback),
  plus voice Q&A.
- **Hybrid ML model (optional)** — Random Forest + XGBoost + ExtraTrees stacked with logistic regression, classifying
  readings into six problem types, with SHAP explanations, a decision map and a model card. Runs fully in the browser.
- **Files** — every upload and live session is kept in browser storage (IndexedDB) and can be reopened or downloaded.
- Light and dark themes, responsive layout, keyboard accessible.

## Screening limits

| Parameter | Safe range | Flagged for review |
|---|---|---|
| pH | 6.5 – 8.5 | within 0.3 of a limit |
| Total dissolved solids | ≤ 1000 ppm | within 100 ppm |
| Turbidity | ≤ 5 NTU | within 1 NTU |
| Temperature | recorded for context | — |

AquaSense is a **screening tool**. Confirm unsafe results with an accredited laboratory.

## Architecture

```mermaid
flowchart LR
    subgraph Hardware
        S[pH · TDS · Turbidity · DS18B20] --> A[ADS1115 ADC] --> E[ESP32]
    end
    E -- USB serial --> W[Web Serial]
    E -- Wi-Fi --> F[(Firebase<br/>Realtime DB)]
    F -- REST stream --> L
    W --> L[Live monitor]
    U[CSV / Excel upload] --> P[Parser + WHO/KEBS screening]
    L --> P
    P --> D[(IndexedDB<br/>browser storage)]
    P --> V[Analysis dashboard<br/>charts · 3D map]
    P --> M[Hybrid ML model<br/>Web Worker + SHAP]
    P --> G[Voice briefing<br/>Gemini TTS / browser voice]
```

## Repository structure

```
.
├── src/                    React web app
│   ├── components/         pages, charts, 3D map, hybrid-model panel
│   ├── ml/                 hybrid model engine (pure JS) + Web Worker
│   ├── utils/              screening rules, voice, locations, briefs
│   ├── data/bd-map.json    simplified Bangladesh boundaries + highways
│   └── api.js              file parsing, storage, USB serial and Firebase
├── public/models/          exported hybrid model + model card
├── firmware/               ESP32 Arduino sketch and wiring guide
├── ml/                     notebook, training data, retraining script
├── Dockerfile, nginx.conf  container build (static site behind nginx)
└── .github/workflows/      CI: lint, build, Docker image
```

## Getting started

Requires **Node.js 20.19+** (22 recommended).

```bash
git clone https://github.com/mehejarinaklima-glitch/AquaSense-smart_water_quality_monitoring.git
cd AquaSense-smart_water_quality_monitoring
npm ci
cp .env.example .env      # optional: add a Gemini key for the AI voice
npm run dev               # http://localhost:5173
```

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serve the production build locally |
| `npm run lint` | Lint with oxlint |

### Environment variables

| Variable | Required | Description |
|---|---|---|
| `VITE_GEMINI_API_KEY` | No | Google Gemini key for the natural AI voice. Without it the app uses its built-in summary and the browser's voice. It is bundled into the site, so restrict the key to your domain. |

## Data format

CSV or Excel with a header row. Column names are matched case-insensitively.

| Column | Required | Accepted names |
|---|---|---|
| pH | ✓ | `pH` |
| TDS | ✓ | `TDS`, `tds_ppm`, `TDS (ppm)` |
| Turbidity | ✓ | `Turbidity`, `turbidity_ntu`, `Turbidity (NTU)` |
| Temperature | | `Temperature`, `temp`, `temp_c` |
| Sample ID | | `sample_id`, `sample`, `id` |
| Timestamp | | `timestamp`, `time`, `date` |
| Location | | `Latitude` + `Longitude`, or `Location` / `Site` |

Example: [`ml/data/final_check.csv`](ml/data/final_check.csv).

## Live monitoring

- **Firebase** — enter your Realtime Database URL and path (e.g. `water_quality`). Database rules must allow reading
  that path.
- **USB** — Google Chrome or Microsoft Edge on a computer, served from `https://` or `localhost`. Pick the baud rate
  that matches `Serial.begin(...)` (115200 for the AquaSense firmware).

See [`firmware/README.md`](firmware/README.md) for wiring, calibration commands and the Firebase data layout.

## Deployment

**Netlify** (static): build command `npm run build`, publish directory `dist`. `public/_redirects` handles
client-side routing. Add `VITE_GEMINI_API_KEY` under *Site settings → Environment variables* if you use the AI voice.

**Docker**:

```bash
docker build -t aquasense --build-arg VITE_GEMINI_API_KEY=your-key .
docker run -p 8080:80 aquasense   # http://localhost:8080
```

## Machine-learning model

The hybrid model reaches **99.03 %** hold-out accuracy and **99.08 % ± 0.73 %** grouped 5-fold CV on
10,560 readings. Training, export and verification are documented in [`ml/README.md`](ml/README.md).

## Tech stack

React 19 · Vite · Tailwind CSS 4 · Recharts · custom SVG charts · Web Workers · Web Serial API ·
Firebase Realtime Database (REST) · IndexedDB (localForage) · Google Gemini TTS · scikit-learn / XGBoost (training)

## Data sources & attribution

- Bangladesh boundaries © [geoBoundaries](https://www.geoboundaries.org) (CC BY 4.0; BBS / OCHA)
- National highways © [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors (ODbL)
- TDS conversion based on the DFRobot SEN0244 example (GNU LGPL)
