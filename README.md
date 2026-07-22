# EnhanceX 4K

Production-ready Telegram Mini App for 4x photo upscaling using REAL-ESRGAN (Replicate), Cloudinary storage, and Node.js + React.

## Architecture

```
User opens bot → /start → Mini App loads
       ↓
User selects photo → Mini App sends to backend
       ↓
Backend calls Replicate API (4x upscale)
       ↓
Result saved to Cloudinary → sent back to Mini App
       ↓
User sees before/after → can share via inline mode or direct link
```

## Project Structure

```
enhancex4k/
├── server.ts              # Express API + Telegraf bot
├── package.json           # Backend dependencies
├── railway.toml           # Railway deployment config
├── Procfile               # Process definition
├── .env.example           # Environment template
└── frontend/              # React + Vite Mini App
    ├── src/App.tsx
    ├── src/App.css
    ├── vite.config.ts
    └── vercel.json
```

## Prerequisites

| Service | How to get |
|---------|-----------|
| Telegram Bot Token | @BotFather → `/newbot` |
| Cloudinary | [cloudinary.com](https://cloudinary.com) → free account |
| Replicate | [replicate.com](https://replicate.com) → API token |
| Node.js 18+ | [nodejs.org](https://nodejs.org) |

## Local Development

```bash
# Backend
cd enhancex4k
npm install
cp .env.example .env
# Fill in all API keys

npm run dev
# → http://localhost:3000

# Frontend (separate terminal)
cd frontend
npm install
npm run dev
# → http://localhost:5173 (proxies /api to :3000)
```

For Telegram testing locally, expose both services with [ngrok](https://ngrok.com) or [cloudflared](https://developers.cloudflare.com/cloudflare-one/connections/connect-apps/install-and-setup/tunnel-guide/).

## Deploy to Railway + Vercel (< 30 min)

### Step 1: Push to GitHub

```bash
cd enhancex4k
git init
git add .
git commit -m "Initial EnhanceX 4K MVP"
git remote add origin https://github.com/YOUR_USER/enhancex4k.git
git push -u origin main
```

### Step 2: Deploy Backend (Railway)

1. Go to [railway.app](https://railway.app) → **New Project** → **Deploy from GitHub**
2. Select your `enhancex4k` repo (root directory, not `frontend/`)
3. Add environment variables from `.env.example`:

   | Variable | Value |
   |----------|-------|
   | `TELEGRAM_BOT_TOKEN` | From @BotFather |
   | `TELEGRAM_WEBHOOK_URL` | `https://YOUR-APP.up.railway.app` |
   | `REPLICATE_API_TOKEN` | From Replicate dashboard |
   | `CLOUDINARY_CLOUD_NAME` | From Cloudinary |
   | `CLOUDINARY_API_KEY` | From Cloudinary |
   | `CLOUDINARY_API_SECRET` | From Cloudinary |
   | `MINI_APP_URL` | Set after Vercel deploy (step 3) |
   | `BOT_URL` | Same as `TELEGRAM_WEBHOOK_URL` |
   | `PORT` | `3000` |

4. Railway auto-builds via `railway.toml` → copies your public URL
5. Verify: `curl https://YOUR-APP.up.railway.app/api/health`

### Step 3: Deploy Frontend (Vercel)

1. Go to [vercel.com](https://vercel.com) → **Add New Project** → import repo
2. Set **Root Directory** to `frontend`
3. Add environment variable:

   | Variable | Value |
   |----------|-------|
   | `VITE_API_URL` | `https://YOUR-APP.up.railway.app` |

4. Deploy → copy Vercel URL (e.g. `https://enhancex4k.vercel.app`)

### Step 4: Configure Telegram Bot

1. Open [@BotFather](https://t.me/BotFather)
2. `/mybots` → your bot → **Bot Settings** → **Menu Button** → set URL to Vercel URL
3. `/mybots` → **Edit Bot** → **Web App Settings** → paste Vercel URL
4. Back in Railway, update `MINI_APP_URL` to your Vercel URL → redeploy
5. Test: open bot → `/start` → tap **Open EnhanceX 4K**

## Environment Variables

### Backend (Railway)

| Variable | Required | Description |
|----------|----------|-------------|
| `TELEGRAM_BOT_TOKEN` | Yes | Bot token |
| `TELEGRAM_WEBHOOK_URL` | Yes | Public Railway URL (no `/webhook` suffix) |
| `REPLICATE_API_TOKEN` | Yes | Replicate API token |
| `CLOUDINARY_*` | Yes | Cloudinary credentials (3 vars) |
| `MINI_APP_URL` | Yes | Vercel frontend URL |
| `BOT_URL` | Yes | Same as webhook URL |
| `DATABASE_URL` | No | Default: `sqlite:./data.db` |
| `PORT` | No | Default: `3000` |

### Frontend (Vercel)

| Variable | Required | Description |
|----------|----------|-------------|
| `VITE_API_URL` | Yes | Railway backend URL |

## API Endpoints

| Method | Path | Description |
|--------|------|-------------|
| `POST` | `/api/user` | Get or create user |
| `POST` | `/api/upload` | Upload base64 image to Cloudinary |
| `POST` | `/api/upscale` | Run 4x upscale (returns 402 when quota exhausted) |
| `GET` | `/api/upscale/:job_id` | Get job status |
| `GET` | `/api/history/:user_id` | User upscale history |
| `POST` | `/api/validate-init-data` | Validate Telegram Mini App HMAC |
| `POST` | `/webhook` | Telegram bot webhook |
| `GET` | `/api/health` | Health check |

## Bot Commands

| Command | Action |
|---------|--------|
| `/start` | Welcome + Open Mini App button |
| `/upscale` | Quick upscale via Mini App |
| `/balance` | Show remaining free upscales |

## MVP Features

- Telegram bot with Mini App launcher
- Photo upload (file picker + drag & drop)
- Real 4x upscaling (REAL-ESRGAN via Replicate)
- Upscaled images persisted to Cloudinary
- Before/after comparison view
- Free quota (3 upscales), then 50 Stars gate
- Telegram initData HMAC validation
- Upscale history tab
- Share via Telegram inline mode
- SQLite user + job tracking
- Mobile-responsive UI

## Pre-Ship Checklist

- [ ] All env vars set on Railway and Vercel
- [ ] `/api/health` returns `{"status":"ok"}`
- [ ] Bot `/start` opens Mini App
- [ ] Photo upload → upscale → before/after works
- [ ] Free counter decrements (3 → 2 → 1 → 0)
- [ ] Stars payment gate appears after 3 free
- [ ] History tab shows completed upscales
- [ ] Mobile UI works on iPhone SE

## V2 Roadmap

- Full Telegram Stars `openInvoice` integration
- Batch upscaling (5+ photos)
- Face enhancement option
- Admin dashboard & analytics
- PostgreSQL for persistent storage on Railway
