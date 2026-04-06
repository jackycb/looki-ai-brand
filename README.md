# Looki Intelligence Wall

Premium TV-friendly intelligence wall for **Looki & Looki L1**. Single-page, 1920x1080, fullscreen browser.

## Security Notice

| Path | Contains | Git-tracked? |
|------|----------|:---:|
| `.env.local` | API keys, bot tokens, passwords | **NO** — `.gitignore`d |
| `data/browser/` | Cookies, sessions from ChromeDriver login | **NO** — `.gitignore`d |
| `.server_secrets` | Server deploy credentials | **NO** — `.gitignore`d |

**Never commit these paths.** If you see them in `git status` as tracked, run:
```bash
git rm --cached .env.local   # remove from index, keep local file
```

For production, point `CHROME_USER_DATA_DIR` to a path **outside** the repo (e.g. `/opt/looki-wall/browser-profile/`).

## Quick Start

```bash
npm install
cp .env.example .env.local   # edit with your API keys
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Press **F11** for fullscreen.

Default mode is `DATA_MODE=mock` — loads sample data from `data/samples/`, clearly marked **SAMPLE** on every card and in the header.

### Using Real Data

```bash
# Edit .env.local: set DATA_MODE=real, add API keys
npm run fetch:data       # fetch -> normalize -> enrich -> cache
npm run dev              # serve from cache, auto-refreshes per FETCH_INTERVAL_MIN (default 120 min)
```

## Data Channels

| Channel | Method | Config |
|---|---|---|
| **YouTube** | API (Data API v3) | `YOUTUBE_API_KEY` |
| **Discord** | API (Bot API v10) | `DISCORD_BOT_TOKEN` + `DISCORD_GUILD_ID` |
| **X.com** | API (v2 Bearer) | `X_BEARER_TOKEN` |
| **JD.com** | **ChromeDriver browser** | `JD_PRODUCT_IDS` + `JD_MODE=browser` |
| **Tmall** | **ChromeDriver browser** | `TMALL_PRODUCT_IDS` + `TMALL_MODE=browser` |
| **小红书** | **ChromeDriver browser** | `XHS_ENABLED=true` + `XHS_MODE=browser` |
| **Amazon** | Scraper + optional browser | `AMAZON_ASINS` + `AMAZON_MODE=auto` |

**API channels** (Discord, YouTube, X.com) use official APIs and don't need browser login.

**Browser channels** (JD, Tmall, 小红书) use ChromeDriver with a persistent login profile. This is required because these sites have strong anti-bot detection and require login to view reviews/content.

---

## ChromeDriver Setup (JD / Tmall / 小红书)

### Prerequisites

1. **Google Chrome** installed
2. **ChromeDriver** installed and matching your Chrome version:
   ```bash
   # macOS
   brew install chromedriver
   # or download from https://chromedriver.chromium.org/downloads
   ```

### Step 1: Start ChromeDriver

```bash
chromedriver --port=9515
```

Verify it's running:
```bash
curl http://127.0.0.1:9515/status
# Should return: {"value":{"ready":true,...}}
```

### Step 2: First-Time Manual Login

Set `CHROME_HEADLESS=false` in `.env.local`, then run:

```bash
# Login to all platforms (JD, Tmall, 小红书)
npx tsx scripts/browser-login.ts

# Or login to a specific platform
npx tsx scripts/browser-login.ts --platform jd
npx tsx scripts/browser-login.ts --platform tmall
npx tsx scripts/browser-login.ts --platform xhs
```

This opens a real Chrome window. Log in manually:
- **JD**: Scan QR code or enter credentials
- **Tmall/Taobao**: Scan QR code or enter credentials
- **小红书**: Scan QR code or enter phone number

Press Enter in the terminal when done. Cookies are saved to `CHROME_USER_DATA_DIR` (default: `./data/browser/profile/`).

> **⚠️ Security Warning**
>
> - `data/browser/` contains real login cookies and session tokens. **Never commit it to Git.**
> - `.env.local` contains API keys, bot tokens, and passwords. **Never commit it to Git.**
> - Both are listed in `.gitignore`. Do not remove those entries.
> - For production, consider pointing `CHROME_USER_DATA_DIR` to a path **outside** the repo (e.g. `/opt/looki-wall/browser-profile/`).

### Step 3: Switch to Headless Mode

After login, change `.env.local`:
```bash
CHROME_HEADLESS=true
```

Now scheduled scraping will reuse the saved cookies without opening a visible browser.

### Step 4: Run Scraper

```bash
npm run fetch:data
```

### Login Expiry

Login cookies typically last 7-30 days depending on the platform. When cookies expire:

1. The scraper will log `⚠ login_required` and skip that platform
2. Re-run the login script:
   ```bash
   CHROME_HEADLESS=false npx tsx scripts/browser-login.ts --platform jd
   ```
3. Switch back to `CHROME_HEADLESS=true`

The `CHROME_USER_DATA_DIR` is preserved across sessions. You never lose other platform logins when re-logging one platform.

---

## Discord Bot Setup

The Discord adapter auto-discovers channels from a guild and supports threads/forums.

### 1. Create a Bot

1. Go to [Discord Developer Portal](https://discord.com/developers/applications)
2. Click **New Application** -> name it (e.g. "Looki Wall Bot")
3. Go to **Bot** tab -> click **Reset Token** -> copy the token
4. Under **Privileged Gateway Intents**, enable **Message Content Intent**
5. Set `DISCORD_BOT_TOKEN=<your-token>` in `.env.local`

### 2. Invite Bot to Server

1. Go to **OAuth2 -> URL Generator**
2. Select scopes: `bot`
3. Select bot permissions: `Read Messages/View Channels`, `Read Message History`
4. Copy the generated URL and open it in your browser
5. Select your server and authorize

### 3. Configure

```bash
DISCORD_BOT_TOKEN=your-bot-token-here
DISCORD_GUILD_ID=1278260286792536126
```

## JD Product Reviews

### Get Product ID

From a JD product URL like `https://item.jd.com/100228933817.html`, the product ID is `100228933817`.

```bash
JD_PRODUCT_IDS=100228933817
JD_MODE=browser          # recommended: uses ChromeDriver with logged-in profile
JD_MAX_REVIEWS=300
```

**Three modes**:
- `browser` — ChromeDriver only (recommended, requires login)
- `auto` — API first, ChromeDriver fallback when API is blocked
- `api` — API only (often blocked by JD anti-bot)

## Tmall Product Reviews

```bash
TMALL_PRODUCT_IDS=1022163718634
TMALL_SKU_IDS=6033243528966
TMALL_MODE=browser        # recommended: uses ChromeDriver with logged-in profile
TMALL_MAX_REVIEWS=300
```

## X.com / Twitter

X.com integration requires an API v2 bearer token (Basic plan, $100/mo).

```bash
X_BEARER_TOKEN=your-bearer-token
X_SEARCH_QUERY=Looki L1 OR Looki wearable
X_MAX_TWEETS=200
```

## Architecture

### Three-Page Wall Rotation

| Page | Content |
|------|---------|
| **1. Global Map** | World map with geo-attributed sentiment dots |
| **2. Overseas Digest** | LLM summary + scrolling reviews + Top Issues |
| **3. China Digest** | LLM summary + scrolling reviews + Top Issues |

Pages auto-rotate: Global Map (10s), Overseas (20s), China (20s).

### Data Pipeline

```
Adapters -> RawItem -> normalize -> enrich (sentiment) -> cache JSON -> API -> UI
```

### LLM Analysis (Qwen / DashScope)

Set `DASHSCOPE_API_KEY` to enable:
- Per-item sentiment analysis with issue classification
- Per-platform summary bullets
- Per-region intelligence digest with representative quotes
- Top 5 positive themes

Falls back to keyword-based analysis when LLM is unavailable.

## File Structure

```
lib/ingestion/
├── browser/
│   ├── chromedriver.ts     # W3C WebDriver protocol client
│   ├── session.ts          # Session lifecycle + availability cache
│   └── types.ts            # Login detection patterns, ScrapeResult
├── adapters/
│   ├── youtube.ts          # YouTube Data API v3
│   ├── discord.ts          # Discord Bot API (guild auto-discovery)
│   ├── x.ts                # X.com API v2
│   ├── jd.ts               # JD adapter (API + browser modes)
│   ├── jd-browser.ts       # JD ChromeDriver scraper
│   ├── tmall.ts            # Tmall adapter (API + browser modes)
│   ├── tmall-browser.ts    # Tmall ChromeDriver scraper
│   ├── xiaohongshu.ts      # XHS adapter (scraper + browser modes)
│   ├── xiaohongshu-browser.ts  # XHS ChromeDriver scraper
│   ├── amazon.ts           # Amazon adapter (scraper + browser modes)
│   ├── amazon-browser.ts   # Amazon ChromeDriver scraper
│   └── registry.ts         # Adapter registry
├── types.ts                # FeedItem, WallData, Platform, etc.
├── config.ts               # Keywords, platform config
├── normalize.ts            # RawItem -> FeedItem
├── enrichment.ts           # Sentiment + issue classification
├── llm-analysis.ts         # Qwen LLM integration
├── cache.ts                # JSON cache + sample loader
├── loader.ts               # loadWallData() -> WallData
└── scheduler.ts            # Auto-fetch scheduler

scripts/
├── fetch-data.ts           # CLI: fetch all data
└── browser-login.ts        # First-time browser login helper
```

## Deployment (Docker)

```bash
docker build -t looki-wall .
docker run -d -p 3000:3000 --network host --env-file .env.local looki-wall
```

Use `--network host` so the container can reach ChromeDriver on `127.0.0.1:9515`.
