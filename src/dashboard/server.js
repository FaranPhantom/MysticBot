import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { logger } from '../utils/logger.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.join(__dirname, 'public');
const sessions = new Map();
const oauthStates = new Map();
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STATE_TTL_MS = 10 * 60 * 1000;
const DISCORD_API = 'https://discord.com/api/v10';
const MANAGE_GUILD = 0x20n;
const ADMINISTRATOR = 0x8n;

function parseCookies(header = '') {
  return Object.fromEntries(header.split(';').map(part => {
    const index = part.indexOf('=');
    return index < 0 ? ['', ''] : [part.slice(0, index).trim(), decodeURIComponent(part.slice(index + 1).trim())];
  }).filter(([key]) => key));
}

function setSessionCookie(res, sessionId) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `mysticbot_session=${encodeURIComponent(sessionId)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=604800${secure}`);
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `mysticbot_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function getSession(req) {
  const id = parseCookies(req.headers.cookie).mysticbot_session;
  const session = id ? sessions.get(id) : null;
  if (!session) return null;
  if (session.expiresAt <= Date.now()) {
    sessions.delete(id);
    return null;
  }
  session.expiresAt = Date.now() + SESSION_TTL_MS;
  return session;
}

function requireSession(req, res, next) {
  const session = getSession(req);
  if (!session) return res.status(401).json({ error: 'Please sign in with Discord.' });
  req.dashboardSession = session;
  next();
}

async function discordRequest(url, options = {}) {
  const response = await fetch(url, options);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(body.message || 'Discord API request failed');
    error.status = response.status;
    throw error;
  }
  return body;
}

function canManageGuild(guild) {
  try {
    const permissions = BigInt(guild.permissions || '0');
    return (permissions & ADMINISTRATOR) === ADMINISTRATOR || (permissions & MANAGE_GUILD) === MANAGE_GUILD;
  } catch {
    return false;
  }
}

function userCanManage(session, guildId) {
  return session.guilds?.some(guild => guild.id === guildId && canManageGuild(guild));
}

export function mountDashboard(app, bot) {
  app.use('/dashboard', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.use('/dashboard', (awaitlessStatic()));

  app.get('/auth/discord', (req, res) => {
    const clientId = bot.config.bot.clientId;
    if (!clientId || !process.env.DISCORD_CLIENT_SECRET) {
      return res.status(503).send('Dashboard login is not configured. Set DISCORD_CLIENT_SECRET and CLIENT_ID.');
    }
    const state = crypto.randomBytes(24).toString('hex');
    oauthStates.set(state, Date.now() + STATE_TTL_MS);
    const redirectUri = process.env.DASHBOARD_REDIRECT_URI || `${req.protocol}://${req.get('host')}/auth/discord/callback`;
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'code',
      scope: 'identify guilds',
      state,
      prompt: 'none',
    });
    res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
  });

  app.get('/auth/discord/callback', async (req, res) => {
    const { code, state } = req.query;
    const expiry = oauthStates.get(state);
    oauthStates.delete(state);
    if (!code || !state || !expiry || expiry < Date.now()) return res.status(400).send('Login expired. Please try again.');
    try {
      const redirectUri = process.env.DASHBOARD_REDIRECT_URI || `${req.protocol}://${req.get('host')}/auth/discord/callback`;
      const form = new URLSearchParams({
        client_id: bot.config.bot.clientId,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: 'authorization_code',
        code: String(code),
        redirect_uri: redirectUri,
      });
      const token = await discordRequest(`${DISCORD_API}/oauth2/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form,
      });
      const [user, guilds] = await Promise.all([
        discordRequest(`${DISCORD_API}/users/@me`, { headers: { Authorization: `Bearer ${token.access_token}` } }),
        discordRequest(`${DISCORD_API}/users/@me/guilds`, { headers: { Authorization: `Bearer ${token.access_token}` } }),
      ]);
      const sessionId = crypto.randomBytes(32).toString('hex');
      sessions.set(sessionId, {
        user: { id: user.id, username: user.username, globalName: user.global_name, avatar: user.avatar },
        accessToken: token.access_token,
        refreshToken: token.refresh_token,
        tokenExpiresAt: Date.now() + (token.expires_in * 1000),
        guilds: Array.isArray(guilds) ? guilds.filter(canManageGuild) : [],
        expiresAt: Date.now() + SESSION_TTL_MS,
      });
      setSessionCookie(res, sessionId);
      res.redirect('/dashboard/');
    } catch (error) {
      logger.warn('MysticBot dashboard OAuth failed:', error.message);
      res.status(502).send('Discord sign-in failed. Please try again.');
    }
  });

  app.post('/auth/logout', (req, res) => {
    const id = parseCookies(req.headers.cookie).mysticbot_session;
    if (id) sessions.delete(id);
    clearSessionCookie(res);
    res.status(200).json({ ok: true });
  });

  app.get('/api/dashboard/session', requireSession, (req, res) => {
    const { user } = req.dashboardSession;
    res.json({ user, guildCount: req.dashboardSession.guilds.length });
  });

  app.get('/api/dashboard/guilds', requireSession, (req, res) => {
    const guilds = req.dashboardSession.guilds.map(guild => ({
      id: guild.id,
      name: guild.name,
      icon: guild.icon,
      owner: guild.owner,
      botAdded: Boolean(bot.guilds.cache.has(guild.id)),
      memberCount: bot.guilds.cache.get(guild.id)?.memberCount ?? null,
    }));
    res.json({ guilds });
  });

  app.get('/api/dashboard/guilds/:guildId/overview', requireSession, async (req, res) => {
    const { guildId } = req.params;
    if (!/^\d{17,20}$/.test(guildId) || !userCanManage(req.dashboardSession, guildId)) {
      return res.status(403).json({ error: 'You do not have permission to manage this server.' });
    }
    const guild = bot.guilds.cache.get(guildId);
    if (!guild) return res.status(409).json({ error: 'MysticBot is not in this server yet. Add the bot first.' });
    res.json({
      guild: { id: guild.id, name: guild.name, icon: guild.iconURL({ size: 128 }), memberCount: guild.memberCount },
      bot: { online: bot.isReady(), ping: bot.ws.ping, commandCount: bot.commands.size },
      modules: [
        { name: 'Moderation', description: 'Warnings and server safety', status: 'Coming soon', icon: 'shield' },
        { name: 'Welcome', description: 'Welcome messages and auto roles', status: 'Coming soon', icon: 'message' },
        { name: 'Tickets', description: 'Support panels and ticket settings', status: 'Coming soon', icon: 'ticket' },
        { name: 'Leveling', description: 'XP, levels and rewards', status: 'Coming soon', icon: 'chart' },
        { name: 'Logging', description: 'Server event logs', status: 'Coming soon', icon: 'logs' },
        { name: 'Reaction roles', description: 'Self-assignable roles', status: 'Coming soon', icon: 'roles' },
      ],
    });
  });

  app.use('/dashboard', (req, res, next) => {
    if (req.path === '/' || req.path === '/index.html') {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  });
}

function awaitlessStatic() {
  return (req, res, next) => {
    const requested = req.path === '/' ? '/index.html' : req.path;
    const file = path.resolve(publicDir, `.${requested}`);
    if (!file.startsWith(publicDir + path.sep)) return res.sendStatus(403);
    res.sendFile(file, error => {
      if (error && !res.headersSent) next();
    });
  };
}
