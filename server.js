import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import cookieParser from 'cookie-parser';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const { ADMIN_USERNAME, ADMIN_PASSWORD, JWT_SECRET, PORT = 3000, NODE_ENV } = process.env;
if (!ADMIN_USERNAME || !ADMIN_PASSWORD || !JWT_SECRET || JWT_SECRET.length < 32) {
  console.error('Isi ADMIN_USERNAME, ADMIN_PASSWORD, dan JWT_SECRET (min. 32 karakter) di file .env');
  process.exit(1);
}

const dir = path.dirname(fileURLToPath(import.meta.url));
const db = new Database(path.join(dir, 'data.db'));
db.pragma('journal_mode = WAL');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin'
  );
  CREATE TABLE IF NOT EXISTS articles (
    id INTEGER PRIMARY KEY,
    title TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','published')),
    author_name TEXT NOT NULL DEFAULT 'MUHAMMAD RIZKY PRAWIRA',
    npm TEXT NOT NULL DEFAULT '25.0801.0017',
    course TEXT NOT NULL DEFAULT 'AIK III',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
`);

// Akun admin dibuat/diperbarui dari .env setiap server dinyalakan
db.prepare(`INSERT INTO users (username, password_hash, role) VALUES (?, ?, 'admin')
  ON CONFLICT(username) DO UPDATE SET password_hash = excluded.password_hash`)
  .run(ADMIN_USERNAME, bcrypt.hashSync(ADMIN_PASSWORD, 12));
const DUMMY_HASH = bcrypt.hashSync('dummy', 12);

const COOKIE = 'token';
const cookieOpts = { httpOnly: true, sameSite: 'strict', secure: NODE_ENV === 'production', maxAge: 8 * 3600 * 1000 };

const currentUser = (req) => {
  try { return jwt.verify(req.cookies[COOKIE], JWT_SECRET); } catch { return null; }
};
const adminOnly = (req, res, next) => {
  const user = currentUser(req);
  if (!user) return res.status(401).json({ error: 'Silakan login dulu' });
  if (user.role !== 'admin') return res.status(403).json({ error: 'Hanya admin yang boleh' });
  req.user = user;
  next();
};

function parseArticle(b) {
  const title = String(b?.title ?? '').trim();
  const content = String(b?.content ?? '').trim();
  const status = b?.status === 'published' ? 'published' : 'draft';
  if (!title || title.length > 140) return { error: 'Judul wajib diisi (maks. 140 karakter)' };
  if (content.length > 50000) return { error: 'Isi artikel terlalu panjang' };
  return { title, content, status };
}

const app = express();
app.disable('x-powered-by');
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      'style-src': ["'self'", 'https://fonts.googleapis.com'],
      'font-src': ['https://fonts.gstatic.com'],
    },
  },
}));
app.use(express.json({ limit: '200kb' }));
app.use(cookieParser());

// ---------- Auth ----------
const loginLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, message: { error: 'Terlalu banyak percobaan, coba lagi nanti' } });

app.post('/api/login', loginLimiter, async (req, res) => {
  const username = String(req.body?.username ?? '');
  const password = String(req.body?.password ?? '');
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
  const ok = await bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) return res.status(401).json({ error: 'Username atau password salah' });
  const token = jwt.sign({ sub: user.id, username: user.username, role: user.role }, JWT_SECRET, { expiresIn: '8h' });
  res.cookie(COOKIE, token, cookieOpts).json({ user: { username: user.username, role: user.role } });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE, { ...cookieOpts, maxAge: undefined }).json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const u = currentUser(req);
  res.json({ user: u ? { username: u.username, role: u.role } : null });
});

// ---------- Artikel ----------
// Publik: hanya artikel terbit. Admin: semua termasuk draf.
app.get('/api/articles', (req, res) => {
  const isAdmin = currentUser(req)?.role === 'admin';
  const rows = db.prepare(
    `SELECT id, title, status, created_at FROM articles ${isAdmin ? '' : "WHERE status = 'published'"} ORDER BY created_at DESC, id DESC`
  ).all();
  res.json({ articles: rows });
});

app.get('/api/articles/:id', (req, res) => {
  const a = db.prepare('SELECT * FROM articles WHERE id = ?').get(Number(req.params.id));
  const isAdmin = currentUser(req)?.role === 'admin';
  if (!a || (a.status !== 'published' && !isAdmin)) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  res.json({ article: a });
});

app.post('/api/articles', adminOnly, (req, res) => {
  const p = parseArticle(req.body);
  if (p.error) return res.status(400).json({ error: p.error });
  const r = db.prepare('INSERT INTO articles (title, content, status) VALUES (?, ?, ?)').run(p.title, p.content, p.status);
  res.status(201).json({ id: Number(r.lastInsertRowid) });
});

app.put('/api/articles/:id', adminOnly, (req, res) => {
  const p = parseArticle(req.body);
  if (p.error) return res.status(400).json({ error: p.error });
  const r = db.prepare('UPDATE articles SET title = ?, content = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?')
    .run(p.title, p.content, p.status, Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  res.json({ ok: true });
});

app.delete('/api/articles/:id', adminOnly, (req, res) => {
  const r = db.prepare('DELETE FROM articles WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'Artikel tidak ditemukan' });
  res.json({ ok: true });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Endpoint tidak ada' }));
app.use(express.static(path.join(dir, '../frontend')));
app.use((err, req, res, next) => res.status(400).json({ error: 'Permintaan tidak valid' }));

app.listen(PORT, () => console.log(`Server jalan di http://localhost:${PORT}`));
