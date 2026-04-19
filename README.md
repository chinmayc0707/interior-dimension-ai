# Interior Dimension AI

A deployable room-dimension estimator for interior design planning. Upload a room photo or floor plan, mark a known reference span, add design notes, and get a measurement schedule, material takeoff notes, layout guidance, and verification steps.

## Free API

The app uses the Gemini Developer API when `GEMINI_API_KEY` is set. Google lists a free tier for small projects, and the default model is `gemini-2.5-flash`, a stable multimodal model. Without a key, the app still runs in local scale mode and uses the marked reference span for basic planning estimates.

## Run Locally

```bash
node server.js
```

Open `http://localhost:3000`.

Optional environment variables:

```bash
GEMINI_API_KEY=your_google_ai_studio_key
GEMINI_MODEL=gemini-2.5-flash
PORT=3000
```

## Deploy On Render

1. Push this folder to a GitHub repository.
2. In Render, create a new Blueprint from that repository.
3. Render will read `render.yaml` and create the web service on the free plan.
4. Set `GEMINI_API_KEY` in the Render environment settings.
5. Deploy and open `/health` to confirm the service is live.

## Notes

The output is for design planning, not construction documents. Confirm wall lengths, ceiling height, openings, and fixed service locations with a tape or laser measure before buying materials or building.
