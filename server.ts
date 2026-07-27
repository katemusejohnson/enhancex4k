import 'dotenv/config';
import express from 'express';
import { Telegraf } from 'telegraf';
import { v4 as uuid } from 'uuid';
import { v2 as cloudinary } from 'cloudinary';
import Replicate from 'replicate';
import sqlite3 from 'sqlite3';
import cors from 'cors';
import crypto from 'crypto';
import sharp from 'sharp';

const app = express();
const PORT = process.env.PORT || 3000;
const STARS_COST = 50;
const FREE_UPSCALES = 3;
const REPLICATE_MODEL =
  'nightmareai/real-esrgan:f121d640bd286e1fdc67f9799164c1d5be36ff74576ee11c803ae5b665dd46aa';

interface UserRow {
  user_id: number;
  username: string | null;
  free_upscales_left: number;
  total_upscales: number;
  created_at: string;
}

interface UpscaleRow {
  id: string;
  user_id: number;
  original_url: string;
  upscaled_url: string | null;
  status: string;
  created_at: string;
  completed_at: string | null;
}

const allowedOrigins = [
  process.env.MINI_APP_URL,
  'http://localhost:5173',
  'http://127.0.0.1:5173',
].filter(Boolean) as string[];

// ===== MIDDLEWARE =====
app.use(express.json({ limit: '20mb' }));
app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin || allowedOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, true); // Allow Telegram webview origins in production
      }
    },
  })
);
app.use(express.static('public'));

// ===== DATABASE SETUP =====
const db = new sqlite3.Database(process.env.DATABASE_URL?.replace('sqlite:', '') || './data.db');

db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS users (
      user_id INTEGER PRIMARY KEY,
      username TEXT,
      free_upscales_left INTEGER DEFAULT 3,
      total_upscales INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS upscales (
      id TEXT PRIMARY KEY,
      user_id INTEGER,
      original_url TEXT,
      upscaled_url TEXT,
      status TEXT DEFAULT 'pending',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      completed_at DATETIME
    )
  `);
});

const dbGet = <T>(sql: string, params: unknown[] = []): Promise<T | undefined> =>
  new Promise((resolve, reject) => {
    db.get(sql, params, (err, row) => (err ? reject(err) : resolve(row as T | undefined)));
  });

const dbRun = (sql: string, params: unknown[] = []): Promise<void> =>
  new Promise((resolve, reject) => {
    db.run(sql, params, (err) => (err ? reject(err) : resolve()));
  });

// ===== CLOUDINARY SETUP =====
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key: process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET,
});

// ===== REPLICATE SETUP =====
const replicate = new Replicate({
  auth: process.env.REPLICATE_API_TOKEN,
});

// ===== TELEGRAM INIT DATA VALIDATION =====
function validateTelegramInitData(initData: string, botToken: string): boolean {
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get('hash');
    if (!hash) return false;

    params.delete('hash');
    const dataCheckString = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, value]) => `${key}=${value}`)
      .join('\n');

    const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
    const calculatedHash = crypto
      .createHmac('sha256', secretKey)
      .update(dataCheckString)
      .digest('hex');

    return calculatedHash === hash;
  } catch {
    return false;
  }
}

async function localUpscale(imageUrl: string): Promise<Buffer> {
  const res = await fetch(imageUrl);
  const arrayBuffer = await res.arrayBuffer();
  const inputBuffer = Buffer.from(arrayBuffer);

  const image = sharp(inputBuffer).rotate();
  const metadata = await image.metadata();
  const targetWidth = (metadata.width || 512) * 2;

  return image
    .resize({ width: targetWidth, kernel: 'lanczos3' })
    .sharpen({ sigma: 1.2 })
    .jpeg({ quality: 92 })
    .toBuffer();
}

async function ensureUser(userId: number, username?: string): Promise<UserRow> {
  const existing = await dbGet<UserRow>('SELECT * FROM users WHERE user_id = ?', [userId]);
  if (existing) return existing;

  await dbRun('INSERT INTO users (user_id, username) VALUES (?, ?)', [
    userId,
    username || null,
  ]);
  return {
    user_id: userId,
    username: username || null,
    free_upscales_left: FREE_UPSCALES,
    total_upscales: 0,
    created_at: new Date().toISOString(),
  };
}

// ===== TELEGRAM BOT SETUP =====
const botToken = process.env.TELEGRAM_BOT_TOKEN;
if (!botToken) {
  console.warn('⚠️  TELEGRAM_BOT_TOKEN not set — bot commands will not work');
}

const bot = botToken ? new Telegraf(botToken) : null;

if (bot) {
  bot.start((ctx) => {
    const webAppUrl = `${process.env.MINI_APP_URL}?user_id=${ctx.from.id}&username=${ctx.from.username || ''}`;
    ctx.reply(
      '🖼️ *EnhanceX 4K — Crystal-Clear Photo Upscaling*\n\nTap below to open the app and upscale your first photo for free!\n\nFirst 3 free, then 50 ⭐ each.',
      {
        parse_mode: 'Markdown',
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '📱 Open EnhanceX 4K',
                web_app: { url: webAppUrl },
              },
            ],
          ],
        },
      }
    );
  });

  bot.command('upscale', (ctx) => {
    const webAppUrl = `${process.env.MINI_APP_URL}?user_id=${ctx.from.id}&mode=quick`;
    ctx.reply('Send a photo to upscale:', {
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: 'Quick Upscale',
              web_app: { url: webAppUrl },
            },
          ],
        ],
      },
    });
  });

  bot.command('balance', async (ctx) => {
    const user = await ensureUser(ctx.from.id, ctx.from.username);
    ctx.reply(
      `💫 You have ${user.free_upscales_left} free upscales left.\n\nAfter that: ${STARS_COST} ⭐ per upscale.`
    );
  });

  bot.on('text', (ctx) => {
    // Skip if it's actually a command we don't otherwise handle
    if (ctx.message.text.startsWith('/')) {
      ctx.reply('🤔 Unknown command. Try /start to open the app, or /balance to check your free upscales.');
      return;
    }
    const webAppUrl = `${process.env.MINI_APP_URL}?user_id=${ctx.from.id}&username=${ctx.from.username || ''}`;
    ctx.reply(
      '📸 Send me a photo through the app to enhance it — tap below to open EnhanceX 4K.',
      {
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: '📱 Open EnhanceX 4K',
                web_app: { url: webAppUrl },
              },
            ],
          ],
        },
      }
    );
  });
}

// ===== API ROUTES =====

// 1. Get user info
app.post('/api/user', async (req, res) => {
  const { user_id, username } = req.body;

  if (!user_id) {
    res.status(400).json({ error: 'user_id is required' });
    return;
  }

  try {
    const user = await ensureUser(Number(user_id), username);
    res.json(user);
  } catch (err) {
    console.error('User fetch error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 2. Upload original photo to Cloudinary
app.post('/api/upload', async (req, res) => {
  const { image_base64 } = req.body;

  if (!image_base64) {
    res.status(400).json({ error: 'image_base64 is required' });
    return;
  }

  try {
    const result = await cloudinary.uploader.upload(
      `data:image/jpeg;base64,${image_base64}`,
      { folder: 'enhancex_originals' }
    );
    res.json({ url: result.secure_url });
  } catch (err) {
    console.error('Upload error:', err);
    res.status(500).json({ error: 'Upload failed' });
  }
});

// 3. Submit upscaling job
app.post('/api/upscale', async (req, res) => {
  const { user_id, image_url, init_data, paid } = req.body;

  if (!user_id || !image_url) {
    res.status(400).json({ error: 'user_id and image_url are required' });
    return;
  }

  const job_id = uuid();
  let usedFreeCredit = false;

  try {
    const user = await ensureUser(Number(user_id));

    if (user.free_upscales_left > 0) {
      usedFreeCredit = true;
      await dbRun(
        'UPDATE users SET free_upscales_left = free_upscales_left - 1, total_upscales = total_upscales + 1 WHERE user_id = ?',
        [user_id]
      );
    } else if (paid) {
      if (!init_data || !botToken || !validateTelegramInitData(init_data, botToken)) {
        res.status(401).json({ error: 'Invalid Telegram session' });
        return;
      }
      // Stars payment validation hook — integrate Telegram Payments API in V2
      await dbRun('UPDATE users SET total_upscales = total_upscales + 1 WHERE user_id = ?', [
        user_id,
      ]);
    } else {
      res.status(402).json({
        error: 'payment_required',
        stars_cost: STARS_COST,
        message: `Free upscales used. Pay ${STARS_COST} ⭐ to continue.`,
      });
      return;
    }

    await dbRun(
      'INSERT INTO upscales (id, user_id, original_url, status) VALUES (?, ?, ?, ?)',
      [job_id, user_id, image_url, 'processing']
    );

    const UPSCALE_PROVIDER = process.env.UPSCALE_PROVIDER || 'local';

    let upscaled_url: string;

    if (UPSCALE_PROVIDER === 'replicate') {
      const output = await replicate.run(REPLICATE_MODEL, {
        input: { image: image_url, scale: 4 },
      });

      const replicateUrl = Array.isArray(output) ? String(output[0]) : String(output);

    // Persist upscaled image to Cloudinary (spec: result saved to Cloudinary)
    const cloudResult = await cloudinary.uploader.upload(replicateUrl, {
      folder: 'enhancex_upscaled',
      resource_type: 'image',
    });
    upscaled_url = cloudResult.secure_url;
  } else {
    const buffer = await localUpscale(image_url);
    const cloudResult = await cloudinary.uploader.upload(
      `data:image/jpeg;base64,${buffer.toString('base64')}`,
      { folder: 'enhancex_upscaled', resource_type: 'image' }
    );
    upscaled_url = cloudResult.secure_url;
  }

    await dbRun(
      'UPDATE upscales SET upscaled_url = ?, status = ?, completed_at = CURRENT_TIMESTAMP WHERE id = ?',
      [upscaled_url, 'completed', job_id]
    );

    const updatedUser = await dbGet<UserRow>('SELECT * FROM users WHERE user_id = ?', [user_id]);

    res.json({
      job_id,
      upscaled_url,
      original_url: image_url,
      status: 'completed',
      free_upscales_left: updatedUser?.free_upscales_left ?? 0,
    });
  } catch (err) {
    console.error('Upscaling error:', err);

    if (usedFreeCredit) {
      await dbRun(
        'UPDATE users SET free_upscales_left = free_upscales_left + 1, total_upscales = total_upscales - 1 WHERE user_id = ?',
        [user_id]
      ).catch(() => {});
    }

    await dbRun('UPDATE upscales SET status = ? WHERE id = ?', ['failed', job_id]).catch(() => {});
    res.status(500).json({ error: 'Upscaling failed' });
  }
});

// 4. Get upscale result
app.get('/api/upscale/:job_id', async (req, res) => {
  const { job_id } = req.params;

  try {
    const row = await dbGet<UpscaleRow>('SELECT * FROM upscales WHERE id = ?', [job_id]);
    if (!row) {
      res.status(404).json({ error: 'Job not found' });
    } else {
      res.json(row);
    }
  } catch (err) {
    console.error('Job fetch error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 5. User upscale history
app.get('/api/history/:user_id', async (req, res) => {
  const userId = Number(req.params.user_id);

  if (!userId) {
    res.status(400).json({ error: 'Invalid user_id' });
    return;
  }

  try {
    const rows = await new Promise<UpscaleRow[]>((resolve, reject) => {
      db.all(
        'SELECT * FROM upscales WHERE user_id = ? AND status = ? ORDER BY created_at DESC LIMIT 20',
        [userId, 'completed'],
        (err, result) => (err ? reject(err) : resolve(result as UpscaleRow[]))
      );
    });
    res.json({ history: rows });
  } catch (err) {
    console.error('History fetch error:', err);
    res.status(500).json({ error: 'Database error' });
  }
});

// 6. Validate Telegram Mini App initData (for payments)
app.post('/api/validate-init-data', (req, res) => {
  const { init_data } = req.body;

  if (!init_data) {
    res.status(400).json({ valid: false, error: 'init_data is required' });
    return;
  }

  if (!botToken) {
    res.status(500).json({ valid: false, error: 'Bot token not configured' });
    return;
  }

  const valid = validateTelegramInitData(init_data, botToken);
  res.json({ valid, stars_cost: STARS_COST });
});

// 7. Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    services: {
      telegram: !!botToken,
      cloudinary: !!process.env.CLOUDINARY_CLOUD_NAME,
      replicate: !!process.env.REPLICATE_API_TOKEN,
    },
  });
});

// 8. Telegram Webhook (for bot updates)
if (bot) {
  app.post('/webhook', (req, res) => {
    bot.handleUpdate(req.body, res);
  });
}

// ===== LAUNCH SERVER =====
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📱 Mini App URL: ${process.env.MINI_APP_URL || '(not set)'}`);

  if (bot && process.env.TELEGRAM_WEBHOOK_URL) {
    // Продакшн: используем webhook
    const webhookUrl = `${process.env.TELEGRAM_WEBHOOK_URL}/webhook`;
    bot.telegram
      .setWebhook(webhookUrl)
      .then(() => console.log(`🔗 Webhook set: ${webhookUrl}`))
      .catch((err) => console.error('Failed to set webhook:', err));
  } else if (bot) {
    // Локальная разработка: используем polling
    bot.launch()
      .then(() => console.log('🤖 Bot started in polling mode (local dev)'))
      .catch((err) => console.error('Failed to launch bot:', err));
  }
});
