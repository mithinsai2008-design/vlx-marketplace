/* VLX backend — Node.js only, no npm install required. */
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const ROOT = __dirname;
// Keep the project dependency-free while still supporting a normal local .env file.
function loadLocalEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const text = line.trim();
    if (!text || text.startsWith('#')) continue;
    const separator = text.indexOf('=');
    if (separator < 1) continue;
    const key = text.slice(0, separator).trim();
    let value = text.slice(separator + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
loadLocalEnv();
const IS_PRODUCTION = process.env.NODE_ENV === 'production';
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || (IS_PRODUCTION ? '0.0.0.0' : '127.0.0.1');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const DATA_FILE = path.join(DATA_DIR, 'vlx-db.json');
const OTP_PROVIDER = process.env.OTP_PROVIDER || 'development';
const OTP_SECRET = process.env.OTP_SECRET || 'change-this-before-production';
const OTP_TTL = 10 * 60 * 1000;
const SESSION_TTL = 14 * 24 * 60 * 60 * 1000;

if (IS_PRODUCTION && (OTP_PROVIDER !== 'twilio-verify' || OTP_SECRET === 'change-this-before-production')) {
  throw new Error('Production requires OTP_PROVIDER=twilio-verify and a unique OTP_SECRET.');
}

const HOSTEL_BLOCKS = new Set([
  'MH A', 'MH B', 'MH B Annex', 'MH C', 'MH D', 'MH D Annex', 'MH E', 'MH F', 'MH G', 'MH H', 'MH J', 'MH K', 'MH L', 'MH M', 'MH M Annex', 'MH N', 'MH N Annex', 'MH P', 'MH Q', 'MH R', 'MH S', 'MH T',
  'LH A', 'LH B', 'LH C', 'LH D', 'LH E', 'LH F', 'LH G', 'LH H', 'LH J', 'RGT H', 'LH GH (Annex)',
]);

const seedListings = [
  { id: 'seed-keyboard', title: 'Mechanical keyboard', category: 'tech', condition: 'Like new', price: 1800, location: 'Men’s Hostel', sellerName: 'Rohan K.', createdAt: '2026-10-14T08:00:00.000Z' },
  { id: 'seed-calculus', title: 'Calculus textbook set', category: 'academics', condition: 'Good', price: 450, location: 'Ladies Hostel', sellerName: 'Nandini S.', createdAt: '2026-10-14T07:45:00.000Z' },
  { id: 'seed-lamp', title: 'Study desk lamp', category: 'essentials', condition: 'New', price: 600, location: 'SJT', sellerName: 'Akash P.', createdAt: '2026-10-14T07:20:00.000Z' },
  { id: 'seed-coat', title: 'White lab coat', category: 'fashion', condition: 'Good', price: 350, location: 'Ladies Hostel', sellerName: 'Nisha R.', createdAt: '2026-10-14T06:30:00.000Z' },
];

const now = () => new Date().toISOString();
const id = prefix => `${prefix}_${crypto.randomBytes(16).toString('base64url')}`;
const hash = value => crypto.createHash('sha256').update(value).digest('hex');
const codeHash = value => crypto.createHmac('sha256', OTP_SECRET).update(value).digest('hex');
const safeEqual = (left, right) => {
  const first = Buffer.from(left || '');
  const second = Buffer.from(right || '');
  return first.length === second.length && crypto.timingSafeEqual(first, second);
};
const clean = (value, length = 100) => String(value || '').trim().replace(/\s+/g, ' ').slice(0, length);
const email = value => clean(value, 150).toLowerCase();
const phone = value => String(value || '').replace(/\D/g, '');
const validVitEmail = value => /^[^\s@]+@vit(student)?\.ac\.in$/i.test(value);

function initialData() { return { users: [], pending: [], sessions: [], listings: [], favorites: [], interests: [] }; }
function dbRead() {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  if (!fs.existsSync(DATA_FILE)) fs.writeFileSync(DATA_FILE, JSON.stringify(initialData(), null, 2), { mode: 0o600 });
  return { ...initialData(), ...JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')) };
}
function dbWrite(db) {
  const temporary = `${DATA_FILE}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, DATA_FILE);
}
function prune(db) {
  const current = Date.now();
  db.pending = db.pending.filter(record => new Date(record.expiresAt).getTime() > current);
  db.sessions = db.sessions.filter(record => new Date(record.expiresAt).getTime() > current);
}
function cookies(request) {
  return Object.fromEntries((request.headers.cookie || '').split(';').map(part => part.trim()).filter(Boolean).map(part => {
    const index = part.indexOf('=');
    return [decodeURIComponent(part.slice(0, index)), decodeURIComponent(part.slice(index + 1))];
  }));
}
function userFromSession(request, db) {
  const token = cookies(request).vlx_session;
  if (!token) return null;
  const session = db.sessions.find(item => safeEqual(item.tokenHash, hash(token)));
  return session ? db.users.find(item => item.id === session.userId) || null : null;
}
function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, phone: user.phone, hostelWing: user.hostelWing, hostelBlock: user.hostelBlock, createdAt: user.createdAt };
}
function userStats(db, userId) {
  return {
    activeListings: db.listings.filter(item => item.sellerId === userId).length,
    savedItems: db.favorites.filter(item => item.userId === userId).length,
    interestsSent: db.interests.filter(item => item.userId === userId).length,
  };
}
function setSession(response, db, userId) {
  const token = id('session');
  db.sessions.push({ id: id('sess'), tokenHash: hash(token), userId, createdAt: now(), expiresAt: new Date(Date.now() + SESSION_TTL).toISOString() });
  const flags = [`vlx_session=${encodeURIComponent(token)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${Math.floor(SESSION_TTL / 1000)}`];
  if (IS_PRODUCTION) flags.push('Secure');
  response.setHeader('Set-Cookie', flags.join('; '));
}
function clearSession(response) { response.setHeader('Set-Cookie', 'vlx_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0'); }
function send(response, status, payload) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(payload));
}
function readJson(request) {
  return new Promise((resolve, reject) => {
    let text = '';
    request.on('data', chunk => {
      text += chunk;
      if (Buffer.byteLength(text) > 30_000) request.destroy();
    });
    request.on('end', () => { try { resolve(text ? JSON.parse(text) : {}); } catch { reject(new Error('Invalid request data.')); } });
    request.on('error', reject);
  });
}
function validateSignup(body) {
  const value = { name: clean(body.name, 80), email: email(body.email), phone: phone(body.phone), hostelWing: body.hostelWing, hostelBlock: clean(body.hostelBlock, 80) };
  const fields = {};
  if (value.name.length < 3) fields.name = 'Enter your full name.';
  if (!validVitEmail(value.email)) fields.email = 'Use a VIT student email address.';
  if (value.phone.length !== 10) fields.phone = 'Enter a valid 10-digit phone number.';
  if (!['men', 'ladies'].includes(value.hostelWing)) fields['hostel-wing'] = 'Choose a hostel residence.';
  if (!HOSTEL_BLOCKS.has(value.hostelBlock)) fields['hostel-block'] = 'Choose a valid VIT Vellore hostel block.';
  if (value.hostelWing === 'men' && value.hostelBlock.startsWith('LH')) fields['hostel-block'] = 'Choose a Men’s Hostel block.';
  if (value.hostelWing === 'ladies' && value.hostelBlock.startsWith('MH')) fields['hostel-block'] = 'Choose a Ladies’ Hostel block.';
  return { value, fields };
}
async function twilioSend(number) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID } = process.env;
  if (!TWILIO_ACCOUNT_SID || !TWILIO_AUTH_TOKEN || !TWILIO_VERIFY_SERVICE_SID) throw new Error('Twilio Verify credentials are missing in .env.');
  const response = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(TWILIO_VERIFY_SERVICE_SID)}/Verifications`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ To: `+91${number}`, Channel: 'sms' }) });
  if (!response.ok) throw new Error('The verification SMS could not be sent. Check Twilio and the phone number.');
}
async function twilioCheck(number, code) {
  const { TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_VERIFY_SERVICE_SID } = process.env;
  const response = await fetch(`https://verify.twilio.com/v2/Services/${encodeURIComponent(TWILIO_VERIFY_SERVICE_SID)}/VerificationCheck`, { method: 'POST', headers: { Authorization: `Basic ${Buffer.from(`${TWILIO_ACCOUNT_SID}:${TWILIO_AUTH_TOKEN}`).toString('base64')}`, 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ To: `+91${number}`, Code: code }) });
  if (!response.ok) return false;
  return (await response.json()).status === 'approved';
}

async function api(request, response, pathname) {
  const db = dbRead();
  prune(db);
  if (pathname === '/api/health' && request.method === 'GET') return send(response, 200, { ok: true, otpProvider: OTP_PROVIDER });
  if (pathname === '/api/auth/start' && request.method === 'POST') {
    const { value, fields } = validateSignup(await readJson(request));
    if (Object.keys(fields).length) return send(response, 422, { error: 'Please check the highlighted details.', fields });
    db.pending = db.pending.filter(item => item.email !== value.email);
    const pending = { id: id('pending'), ...value, provider: OTP_PROVIDER, attempts: 0, expiresAt: new Date(Date.now() + OTP_TTL).toISOString() };
    if (OTP_PROVIDER === 'twilio-verify') await twilioSend(value.phone);
    else { const code = String(crypto.randomInt(100000, 1_000_000)); pending.codeHash = codeHash(`${pending.id}:${code}`); pending.devCode = code; }
    db.pending.push(pending); dbWrite(db);
    return send(response, 200, { ok: true, devCode: OTP_PROVIDER === 'development' && !IS_PRODUCTION ? pending.devCode : undefined });
  }
  if (pathname === '/api/auth/verify' && request.method === 'POST') {
    const body = await readJson(request); const pending = db.pending.find(item => item.email === email(body.email)); const code = String(body.code || '').replace(/\D/g, '');
    if (!pending) return send(response, 400, { error: 'The code expired. Request a new one.' });
    if (pending.attempts >= 5) return send(response, 429, { error: 'Too many attempts. Request another code.' });
    pending.attempts += 1;
    const approved = pending.provider === 'twilio-verify' ? await twilioCheck(pending.phone, code) : safeEqual(pending.codeHash, codeHash(`${pending.id}:${code}`));
    if (!approved) { dbWrite(db); return send(response, 401, { error: 'The verification code is incorrect.' }); }
    let user = db.users.find(item => item.email === pending.email);
    if (!user) { user = { id: id('usr'), name: pending.name, email: pending.email, phone: pending.phone, hostelWing: pending.hostelWing, hostelBlock: pending.hostelBlock, createdAt: now() }; db.users.push(user); }
    else Object.assign(user, { name: pending.name, phone: pending.phone, hostelWing: pending.hostelWing, hostelBlock: pending.hostelBlock });
    db.pending = db.pending.filter(item => item.id !== pending.id); setSession(response, db, user.id); dbWrite(db);
    return send(response, 200, { ok: true, user: publicUser(user), stats: userStats(db, user.id) });
  }
  if (pathname === '/api/auth/logout' && request.method === 'POST') {
    const token = cookies(request).vlx_session; if (token) db.sessions = db.sessions.filter(item => !safeEqual(item.tokenHash, hash(token))); dbWrite(db); clearSession(response); return send(response, 200, { ok: true });
  }
  const user = userFromSession(request, db);
  if (pathname === '/api/me' && request.method === 'GET') { if (!user) return send(response, 401, { error: 'Sign in is required.' }); return send(response, 200, { user: publicUser(user), stats: userStats(db, user.id) }); }
  if (pathname === '/api/listings' && request.method === 'GET') return send(response, 200, { listings: [...db.listings, ...seedListings].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) });
  if (pathname === '/api/listings' && request.method === 'POST') {
    if (!user) return send(response, 401, { error: 'Sign in is required.' }); const body = await readJson(request);
    const title = clean(body.title, 100); const category = String(body.category || '').toLowerCase(); const condition = clean(body.condition, 30); const price = Number(body.price); const location = clean(body.location, 100);
    if (title.length < 3 || !['academics', 'tech', 'essentials', 'fashion', 'other'].includes(category) || !condition || !Number.isFinite(price) || price < 0 || !location) return send(response, 422, { error: 'Complete the title, category, condition, price, and pickup location.' });
    const listing = { id: id('listing'), title, category, condition, price: Math.round(price), location, sellerName: user.name, sellerId: user.id, createdAt: now() }; db.listings.push(listing); dbWrite(db);
    return send(response, 201, { ok: true, listing, stats: userStats(db, user.id) });
  }
  const favorite = pathname.match(/^\/api\/listings\/([^/]+)\/favorite$/);
  if (favorite && request.method === 'POST') {
    if (!user) return send(response, 401, { error: 'Sign in is required.' }); const listingId = decodeURIComponent(favorite[1]); const index = db.favorites.findIndex(item => item.userId === user.id && item.listingId === listingId); let saved = false;
    if (index >= 0) db.favorites.splice(index, 1); else { db.favorites.push({ id: id('fav'), userId: user.id, listingId, createdAt: now() }); saved = true; } dbWrite(db); return send(response, 200, { ok: true, saved, stats: userStats(db, user.id) });
  }
  const interest = pathname.match(/^\/api\/listings\/([^/]+)\/interest$/);
  if (interest && request.method === 'POST') {
    if (!user) return send(response, 401, { error: 'Sign in is required.' }); const listingId = decodeURIComponent(interest[1]); if (!db.interests.some(item => item.userId === user.id && item.listingId === listingId)) db.interests.push({ id: id('int'), userId: user.id, listingId, createdAt: now() }); dbWrite(db); return send(response, 200, { ok: true, stats: userStats(db, user.id) });
  }
  return send(response, 404, { error: 'Not found.' });
}

function mime(file) { return ({ '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8' })[path.extname(file)] || 'application/octet-stream'; }
function staticFile(response, pathname) {
  const file = path.resolve(ROOT, `.${pathname === '/' ? '/index.html' : pathname}`);
  if (!file.startsWith(`${ROOT}${path.sep}`) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(response, 404, { error: 'Not found.' });
  response.writeHead(200, { 'Content-Type': mime(file), 'Cache-Control': 'no-cache' }); fs.createReadStream(file).pipe(response);
}
const server = http.createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff'); response.setHeader('X-Frame-Options', 'DENY'); response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin'); response.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'");
  try { const pathname = decodeURIComponent(new URL(request.url, `http://${request.headers.host || 'localhost'}`).pathname); if (pathname.startsWith('/api/')) await api(request, response, pathname); else staticFile(response, pathname); }
  catch (error) { console.error(error); if (!response.headersSent) send(response, 500, { error: error.message || 'Unexpected server error.' }); else response.end(); }
});
server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`VLX is running at ${url}`);
  console.log(`OTP provider: ${OTP_PROVIDER}`);
  if (process.env.OPEN_BROWSER === '1' && process.platform === 'win32') {
    const browser = spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' });
    browser.unref();
  }
});
server.on('error', error => {
  if (error.code === 'EADDRINUSE') console.error(`Port ${PORT} is already in use. Close the other VLX/Node window, then run start-vlx.bat again.`);
  else console.error(`VLX could not start: ${error.message}`);
  process.exitCode = 1;
});
