# Deploying Priya on Render

Two services, both in Render's Singapore region, created together from `render.yaml`:

| Service | What it is | Plan |
|---|---|---|
| `priya-backend` | FastAPI voice server (speech-to-text, Groq, text-to-speech) | Standard, 2 GB, with a 1 GB disk for the database |
| `priya-frontend` | Next.js dashboard and the public demo page `/try` | Starter |

The public link to share is **`https://<your-frontend>.onrender.com/try`**. It needs no login.

## Before you start

1. **New API keys.** The old Cartesia and Deepgram keys were published in an old public repo. Revoke them and create new ones.
2. Have these ready: Groq, Sarvam, Cartesia and Smallest API keys (Deepgram only if you use it), your Firebase web-app config (`frontend-next/.env.local`), and the admin email list.

## Steps

1. Render Dashboard → **New** → **Blueprint** → connect GitHub → pick `roymathewwww/priya-voice-agent` → **Apply**.
2. Render asks for every value marked `sync: false`:
   - Backend: `GROQ_API_KEY`, `SARVAM_API_KEY`, `CARTESIA_API_KEY`, `SMALLEST_API_KEY`, `DEEPGRAM_API_KEY` (can be blank), `PLATFORM_ADMIN_EMAILS` (comma-separated). Leave `FINETUNED_HF_ENDPOINT_URL` and `HF_TOKEN` blank for now.
   - Frontend: the `NEXT_PUBLIC_FIREBASE_*` values, `NEXT_PUBLIC_ADMIN_EMAILS`, and `NEXT_PUBLIC_API_URL`. If you don't know the backend URL yet, enter `https://priya-backend.onrender.com` and fix it in step 4.
3. Wait for both deploys to go green. The backend's first build takes about 10 minutes (it installs the speech models).
4. Open `priya-backend` in Render and copy its URL. If it differs from what you entered, update `NEXT_PUBLIC_API_URL` on `priya-frontend` and click **Manual Deploy**. `NEXT_PUBLIC_*` values are baked in at build time.
5. **Firebase** → Authentication → Settings → **Authorized domains** → add your frontend's `onrender.com` domain. Without this, dashboard login fails; `/try` works anyway.
6. Open `https://<frontend>/try`, press **Start talking**, allow the microphone, and talk.

## Using the fine-tuned Kaggle model

Groq answers by default (about 1 s per reply, always on). To use the fine-tuned model instead, run `Backend/finetune/serve_priya_kaggle.ipynb` on Kaggle, then on `priya-backend` set:

- `USE_FINETUNED_MODEL=true`
- `FINETUNED_HF_ENDPOINT_URL=<the trycloudflare URL from cell 5>`
- `HF_TOKEN=<your PRIYA_API_KEY secret>`

Replies take 3–4 s. Groq takes over automatically whenever the Kaggle session stops. The URL changes every time the notebook restarts, so update it each time.

## Good to know

- **Database:** stored on the backend's disk (`/var/data/platform.db`). On the very first start it is created from `Backend/db/platform.seed.db`.
- **Agent flow files** (`Backend/db/agents/*.json`) are not on the disk. Flow edits made in the deployed dashboard are lost on the next deploy, so make flow changes locally and push them.
- **Costs:** every call on `/try` uses your Groq, Sarvam and Cartesia credits.
- **Security, before adding Twilio:** the backend's write endpoints (create, edit or delete agents) accept anyone unless `PLATFORM_API_KEY` is enforced and the dashboard sends it. Fix this before enabling outbound calling.
