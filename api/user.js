import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';

function getDbUrl() {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.VITE_NEON_DATABASE_URL ||
    ''
  ).trim();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(String(password), salt, 64);
  const keyBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

let schemaReady = false;
async function ensureSchema(sql) {
  if (schemaReady) return;
  await sql`
    CREATE TABLE IF NOT EXISTS play_users (
      id VARCHAR(255) PRIMARY KEY,
      username VARCHAR(255) NOT NULL,
      email VARCHAR(255),
      avatar_url TEXT DEFAULT '',
      status_text VARCHAR(255) DEFAULT 'Online',
      library_ids JSONB DEFAULT '[]'::jsonb,
      wishlist_ids JSONB DEFAULT '[]'::jsonb,
      cart_ids JSONB DEFAULT '[]'::jsonb,
      fast_launch_ids JSONB DEFAULT '[]'::jsonb,
      streaming_list_ids JSONB DEFAULT '[]'::jsonb,
      streaming_liked_ids JSONB DEFAULT '[]'::jsonb,
      settings JSONB DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      updated_at TIMESTAMPTZ DEFAULT NOW()
    );
  `;
  await sql`ALTER TABLE play_users ADD COLUMN IF NOT EXISTS password_hash TEXT;`;
  await sql`ALTER TABLE play_users ADD COLUMN IF NOT EXISTS watch_progress JSONB DEFAULT '[]'::jsonb;`;
  await sql`ALTER TABLE play_users ADD COLUMN IF NOT EXISTS reminder_ids JSONB DEFAULT '[]'::jsonb;`;
  await sql`
    CREATE TABLE IF NOT EXISTS game_saves (
      user_id VARCHAR(255) NOT NULL,
      game_id VARCHAR(255) NOT NULL,
      console VARCHAR(50) NOT NULL,
      save_type VARCHAR(30) NOT NULL,
      save_data TEXT NOT NULL,
      updated_at TIMESTAMPTZ DEFAULT NOW(),
      PRIMARY KEY (user_id, game_id, save_type)
    );
  `;
  schemaReady = true;
}

function formatUserRow(r) {
  return {
    id: r.id,
    email: r.email || r.id,
    username: r.username || (r.email || r.id || 'Usuario').split('@')[0],
    avatarUrl: r.avatar_url || '',
    statusText: r.status_text || 'Online · Conta Gratuita',
    streamingListIds: Array.isArray(r.streaming_list_ids) ? r.streaming_list_ids : [],
    streamingLikedIds: Array.isArray(r.streaming_liked_ids) ? r.streaming_liked_ids : [],
    watchProgress: Array.isArray(r.watch_progress) ? r.watch_progress : [],
    reminderIds: Array.isArray(r.reminder_ids) ? r.reminder_ids : [],
    libraryIds: Array.isArray(r.library_ids) ? r.library_ids : [],
    wishlistIds: Array.isArray(r.wishlist_ids) ? r.wishlist_ids : [],
    settings: r.settings && typeof r.settings === 'object' ? r.settings : {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string' && req.body.trim()) {
    try {
      return JSON.parse(req.body);
    } catch {
      return {};
    }
  }
  const chunks = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const dbUrl = getDbUrl();
  if (!dbUrl) {
    return res.status(503).json({
      success: false,
      error: 'Banco de dados Neon nao configurado no servidor.',
    });
  }

  try {
    const sql = neon(dbUrl);
    await ensureSchema(sql);

    if (req.method === 'GET') {
      const reqUrl = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
      const action = reqUrl.searchParams.get('action') || 'profile';
      const email = (reqUrl.searchParams.get('email') || '').trim().toLowerCase();

      if (action === 'load_game') {
        const userId = (reqUrl.searchParams.get('userId') || 'PlayerOne').trim();
        const gameId = (reqUrl.searchParams.get('gameId') || '').trim();
        const saveType = (reqUrl.searchParams.get('saveType') || 'state').trim();
        const rows = await sql`
          SELECT user_id, game_id, console, save_type, save_data, updated_at
          FROM game_saves
          WHERE user_id = ${userId} AND game_id = ${gameId} AND save_type = ${saveType}
          LIMIT 1;
        `;
        if (!rows.length) return res.status(200).json({ success: true, save: null });
        const r = rows[0];
        return res.status(200).json({
          success: true,
          save: {
            userId: r.user_id,
            gameId: r.game_id,
            console: r.console,
            saveType: r.save_type,
            saveData: r.save_data,
            updatedAt: r.updated_at,
          },
        });
      }

      if (action === 'list_games') {
        const userId = (reqUrl.searchParams.get('userId') || 'PlayerOne').trim();
        const rows = await sql`
          SELECT user_id, game_id, console, save_type, save_data, updated_at
          FROM game_saves
          WHERE user_id = ${userId}
          ORDER BY updated_at DESC;
        `;
        return res.status(200).json({
          success: true,
          saves: rows.map((r) => ({
            userId: r.user_id,
            gameId: r.game_id,
            console: r.console,
            saveType: r.save_type,
            saveData: r.save_data,
            updatedAt: r.updated_at,
          })),
        });
      }

      if (!email) {
        return res.status(400).json({ success: false, error: 'Email obrigatorio.' });
      }

      const rows = await sql`
        SELECT id, username, email, avatar_url, status_text, library_ids, wishlist_ids,
               streaming_list_ids, streaming_liked_ids, watch_progress, reminder_ids,
               settings, created_at, updated_at
        FROM play_users
        WHERE id = ${email} OR email = ${email}
        LIMIT 1;
      `;
      if (!rows.length) {
        return res.status(404).json({ success: false, error: 'Usuario nao encontrado.' });
      }
      return res.status(200).json({ success: true, user: formatUserRow(rows[0]) });
    }

    if (req.method === 'POST') {
      const body = await readJsonBody(req);
      const action = String(body.action || '').trim();

      // 1. REGISTER FREE ACCOUNT
      if (action === 'register') {
        const cleanEmail = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '').trim();
        const cleanName = String(body.username || cleanEmail.split('@')[0] || 'Usuario').trim().slice(0, 48);

        if (!cleanEmail || !cleanEmail.includes('@')) {
          return res.status(400).json({ success: false, error: 'Informe um e-mail valido.' });
        }
        if (password.length < 6) {
          return res.status(400).json({ success: false, error: 'A senha precisa ter no minimo 6 caracteres.' });
        }

        const existing = await sql`
          SELECT id, password_hash FROM play_users WHERE id = ${cleanEmail} OR email = ${cleanEmail} LIMIT 1;
        `;
        if (existing.length > 0 && existing[0].password_hash) {
          return res.status(409).json({
            success: false,
            error: 'Este e-mail ja possui cadastro. Use a aba Entrar.',
          });
        }

        const pwHash = hashPassword(password);
        const rows = await sql`
          INSERT INTO play_users (
            id, username, email, password_hash, status_text,
            library_ids, wishlist_ids, streaming_list_ids, streaming_liked_ids,
            watch_progress, reminder_ids, settings, created_at, updated_at
          )
          VALUES (
            ${cleanEmail}, ${cleanName}, ${cleanEmail}, ${pwHash}, 'Conta Gratuita · Sincronizado',
            '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
            '[]'::jsonb, '[]'::jsonb, '{}'::jsonb, NOW(), NOW()
          )
          ON CONFLICT (id) DO UPDATE SET
            username = EXCLUDED.username,
            email = EXCLUDED.email,
            password_hash = EXCLUDED.password_hash,
            updated_at = NOW()
          RETURNING id, username, email, avatar_url, status_text, library_ids, wishlist_ids,
                    streaming_list_ids, streaming_liked_ids, watch_progress, reminder_ids,
                    settings, created_at, updated_at;
        `;

        return res.status(200).json({
          success: true,
          user: formatUserRow(rows[0]),
          dbConnected: true,
        });
      }

      // 2. LOGIN EXISTING ACCOUNT
      if (action === 'login') {
        const cleanEmail = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '').trim();

        if (!cleanEmail || !cleanEmail.includes('@')) {
          return res.status(400).json({ success: false, error: 'Informe um e-mail valido.' });
        }

        const rows = await sql`
          SELECT id, username, email, avatar_url, status_text, password_hash, library_ids, wishlist_ids,
                 streaming_list_ids, streaming_liked_ids, watch_progress, reminder_ids,
                 settings, created_at, updated_at
          FROM play_users
          WHERE id = ${cleanEmail} OR email = ${cleanEmail}
          LIMIT 1;
        `;

        if (!rows.length) {
          return res.status(404).json({
            success: false,
            error: 'Conta nao encontrada. Crie sua conta gratis na aba Criar Conta.',
          });
        }

        const userRow = rows[0];
        // Legacy rows without password_hash: set password on first login
        if (!userRow.password_hash) {
          const pwHash = hashPassword(password || 'play123456');
          await sql`UPDATE play_users SET password_hash = ${pwHash}, updated_at = NOW() WHERE id = ${userRow.id};`;
        } else if (!verifyPassword(password, userRow.password_hash)) {
          return res.status(401).json({
            success: false,
            error: 'Senha incorreta. Verifique e tente novamente.',
          });
        }

        return res.status(200).json({
          success: true,
          user: formatUserRow(userRow),
          dbConnected: true,
        });
      }

      // 3. SYNC FULL PROFILE, WATCH PROGRESS, LISTS, REMINDERS & PREFERENCES
      if (action === 'sync') {
        const cleanEmail = String(body.email || '').trim().toLowerCase();
        if (!cleanEmail || !cleanEmail.includes('@')) {
          return res.status(400).json({ success: false, error: 'Email invalido para sincronizacao.' });
        }

        const username = body.username ? String(body.username).trim().slice(0, 48) : null;
        const statusText = body.statusText ? String(body.statusText).trim().slice(0, 120) : null;
        const listJson = JSON.stringify(Array.isArray(body.streamingListIds) ? body.streamingListIds : []);
        const likedJson = JSON.stringify(Array.isArray(body.streamingLikedIds) ? body.streamingLikedIds : []);
        const progressJson = JSON.stringify(Array.isArray(body.watchProgress) ? body.watchProgress.slice(0, 80) : []);
        const remindersJson = JSON.stringify(Array.isArray(body.reminderIds) ? body.reminderIds : []);
        const libraryJson = JSON.stringify(Array.isArray(body.libraryIds) ? body.libraryIds : []);
        const wishlistJson = JSON.stringify(Array.isArray(body.wishlistIds) ? body.wishlistIds : []);
        const settingsJson = JSON.stringify(body.settings && typeof body.settings === 'object' ? body.settings : {});

        await sql`
          UPDATE play_users
          SET
            username = COALESCE(${username}, username),
            status_text = COALESCE(${statusText}, status_text),
            streaming_list_ids = ${listJson}::jsonb,
            streaming_liked_ids = ${likedJson}::jsonb,
            watch_progress = ${progressJson}::jsonb,
            reminder_ids = ${remindersJson}::jsonb,
            library_ids = ${libraryJson}::jsonb,
            wishlist_ids = ${wishlistJson}::jsonb,
            settings = ${settingsJson}::jsonb,
            updated_at = NOW()
          WHERE id = ${cleanEmail} OR email = ${cleanEmail};
        `;

        return res.status(200).json({ success: true, syncedAt: new Date().toISOString() });
      }

      // 4. CLOUD GAME SAVE
      if (action === 'save_game') {
        const userId = String(body.userId || 'PlayerOne').trim();
        const gameId = String(body.gameId || '').trim();
        const consoleName = String(body.console || 'PS1').trim();
        const saveType = String(body.saveType || 'state').trim();
        const saveData = String(body.saveData || '');
        if (!gameId) return res.status(400).json({ success: false, error: 'gameId obrigatorio.' });

        await sql`
          INSERT INTO game_saves (user_id, game_id, console, save_type, save_data, updated_at)
          VALUES (${userId}, ${gameId}, ${consoleName}, ${saveType}, ${saveData}, NOW())
          ON CONFLICT (user_id, game_id, save_type)
          DO UPDATE SET save_data = EXCLUDED.save_data, updated_at = NOW();
        `;
        return res.status(200).json({ success: true });
      }

      return res.status(400).json({ success: false, error: 'Acao desconhecida.' });
    }

    return res.status(405).json({ success: false, error: 'Method not allowed' });
  } catch (err) {
    console.error('/api/user error:', err);
    return res.status(500).json({
      success: false,
      error: err?.message || 'Erro interno no banco de dados.',
    });
  }
}
