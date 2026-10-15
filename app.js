const hostels = {
  men: [
    ['MH A', 'Men’s Hostel A'], ['MH B', 'Men’s Hostel B'], ['MH B Annex', 'Men’s Hostel B Annex'],
    ['MH C', 'Men’s Hostel C'], ['MH D', 'Men’s Hostel D'], ['MH D Annex', 'Men’s Hostel D Annex'],
    ['MH E', 'Men’s Hostel E'], ['MH F', 'Men’s Hostel F'], ['MH G', 'Men’s Hostel G'],
    ['MH H', 'Men’s Hostel H'], ['MH J', 'Men’s Hostel J'], ['MH K', 'Men’s Hostel K'],
    ['MH L', 'Men’s Hostel L'], ['MH M', 'Men’s Hostel M'], ['MH M Annex', 'Men’s Hostel M Annex'],
    ['MH N', 'Men’s Hostel N'], ['MH N Annex', 'Men’s Hostel N Annex'], ['MH P', 'Men’s Hostel P'],
    ['MH Q', 'Men’s Hostel Q'], ['MH R', 'Men’s Hostel R'], ['MH S', 'Men’s Hostel S'], ['MH T', 'Men’s Hostel T'],
  ],
  ladies: [
    ['LH A', 'Ladies’ Hostel A'], ['LH B', 'Ladies’ Hostel B'], ['LH C', 'Ladies’ Hostel C'],
    ['LH D', 'Ladies’ Hostel D'], ['LH E', 'Ladies’ Hostel E'], ['LH F', 'Ladies’ Hostel F'],
    ['LH G', 'Ladies’ Hostel G'], ['LH H', 'Ladies’ Hostel H'], ['LH J', 'Ladies’ Hostel J'],
    ['RGT H', 'RGT Hostel'], ['LH GH (Annex)', 'Ladies’ Hostel GH Annex'],
  ],
};

let profile = null;
let stats = { activeListings: 0, interestsSent: 0, savedItems: 0 };
let listings = [];
let currentListing = null;
let activeCategory = 'all';
const saved = new Set();
let resendInterval = null;
let offlineMode = window.location.protocol === 'file:';

const offlineSeedListings = [
  { id: 'seed-keyboard', title: 'Mechanical keyboard', category: 'tech', condition: 'Like new', price: 1800, location: 'Men’s Hostel', sellerName: 'Rohan K.', createdAt: '2026-10-14T08:00:00.000Z' },
  { id: 'seed-calculus', title: 'Calculus textbook set', category: 'academics', condition: 'Good', price: 450, location: 'Ladies Hostel', sellerName: 'Nandini S.', createdAt: '2026-10-14T07:45:00.000Z' },
  { id: 'seed-lamp', title: 'Study desk lamp', category: 'essentials', condition: 'New', price: 600, location: 'SJT', sellerName: 'Akash P.', createdAt: '2026-10-14T07:20:00.000Z' },
  { id: 'seed-coat', title: 'White lab coat', category: 'fashion', condition: 'Good', price: 350, location: 'Ladies Hostel', sellerName: 'Nisha R.', createdAt: '2026-10-14T06:30:00.000Z' },
];
const offlineKey = 'vlx-offline-data-v1';
const offlineSessionKey = 'vlx-offline-session-v1';
const offlineId = prefix => `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
function offlineRead() {
  try {
    return JSON.parse(localStorage.getItem(offlineKey)) || { users: [], listings: [...offlineSeedListings], favorites: [], interests: [], pending: null };
  } catch { return { users: [], listings: [...offlineSeedListings], favorites: [], interests: [], pending: null }; }
}
function offlineWrite(data) { localStorage.setItem(offlineKey, JSON.stringify(data)); }
function offlineStats(data, userId) {
  return {
    activeListings: data.listings.filter(item => item.sellerId === userId).length,
    savedItems: data.favorites.filter(item => item.userId === userId).length,
    interestsSent: data.interests.filter(item => item.userId === userId).length,
  };
}
function offlineUser(data) {
  const userId = localStorage.getItem(offlineSessionKey);
  return data.users.find(item => item.id === userId) || null;
}
function localError(status, message) {
  const error = new Error(message);
  error.status = status;
  throw error;
}
async function offlineApi(path, options = {}) {
  const data = offlineRead();
  const body = options.body ? JSON.parse(options.body) : {};
  const user = offlineUser(data);
  if (path === '/api/health') return { ok: true, otpProvider: 'offline-demo' };
  if (path === '/api/auth/start' && options.method === 'POST') {
    data.pending = { ...body, code: '123456', expiresAt: Date.now() + 600000 };
    offlineWrite(data);
    return { ok: true, devCode: '123456' };
  }
  if (path === '/api/auth/verify' && options.method === 'POST') {
    if (!data.pending || data.pending.email !== body.email || body.code !== data.pending.code || Date.now() > data.pending.expiresAt) localError(401, 'Use the code 123456, or request a new code.');
    let signedIn = data.users.find(item => item.email === data.pending.email);
    if (!signedIn) { signedIn = { id: offlineId('user'), ...data.pending, createdAt: new Date().toISOString() }; delete signedIn.code; delete signedIn.expiresAt; data.users.push(signedIn); }
    else Object.assign(signedIn, data.pending);
    delete signedIn.code; delete signedIn.expiresAt;
    data.pending = null;
    localStorage.setItem(offlineSessionKey, signedIn.id);
    offlineWrite(data);
    return { ok: true, user: signedIn, stats: offlineStats(data, signedIn.id) };
  }
  if (path === '/api/auth/logout' && options.method === 'POST') { localStorage.removeItem(offlineSessionKey); return { ok: true }; }
  if (path === '/api/me') {
    if (!user) localError(401, 'Sign in is required.');
    return { user, stats: offlineStats(data, user.id) };
  }
  if (path === '/api/listings' && !options.method) return { listings: [...data.listings].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)) };
  if (path === '/api/listings' && options.method === 'POST') {
    if (!user) localError(401, 'Sign in is required.');
    const listing = { id: offlineId('listing'), title: body.title, category: body.category, condition: body.condition, price: Number(body.price), location: body.location, sellerName: user.name, sellerId: user.id, createdAt: new Date().toISOString() };
    data.listings.push(listing); offlineWrite(data);
    return { ok: true, listing, stats: offlineStats(data, user.id) };
  }
  const favorite = path.match(/^\/api\/listings\/([^/]+)\/favorite$/);
  if (favorite && options.method === 'POST') {
    if (!user) localError(401, 'Sign in is required.');
    const listingId = decodeURIComponent(favorite[1]);
    const index = data.favorites.findIndex(item => item.userId === user.id && item.listingId === listingId);
    const savedItem = index < 0;
    if (savedItem) data.favorites.push({ userId: user.id, listingId }); else data.favorites.splice(index, 1);
    offlineWrite(data); return { ok: true, saved: savedItem, stats: offlineStats(data, user.id) };
  }
  const interest = path.match(/^\/api\/listings\/([^/]+)\/interest$/);
  if (interest && options.method === 'POST') {
    if (!user) localError(401, 'Sign in is required.');
    const listingId = decodeURIComponent(interest[1]);
    if (!data.interests.some(item => item.userId === user.id && item.listingId === listingId)) data.interests.push({ userId: user.id, listingId });
    offlineWrite(data); return { ok: true, stats: offlineStats(data, user.id) };
  }
  localError(404, 'Not found.');
}

const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
const escapeHtml = value => String(value ?? '').replace(/[&<>'"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' })[character]);
const digits = value => String(value || '').replace(/\D/g, '');
const formatPrice = price => `₹ ${Number(price).toLocaleString('en-IN')}`;
const firstWord = name => (name || 'Student').trim().split(/\s+/)[0];
const initials = name => (name || 'VLX Student').split(/\s+/).map(word => word[0]).slice(0, 2).join('').toUpperCase();
const categoryArt = { tech: '⌨', academics: '∑', essentials: '◒', fashion: '♙', other: '✦' };

async function api(path, options = {}) {
  if (offlineMode) return offlineApi(path, options);
  const response = await fetch(path, {
    credentials: 'same-origin',
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(options.headers || {}) },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || 'Something went wrong. Please try again.');
    error.status = response.status;
    error.fields = data.fields;
    throw error;
  }
  return data;
}

function setConnection(message, state = '') {
  const status = $('#server-status');
  status.textContent = message;
  status.className = `server-status ${state}`;
}

function showToast(message, type = '') {
  const toast = $('#toast');
  toast.textContent = message;
  toast.className = `toast show ${type}`;
  window.clearTimeout(showToast.timer);
  showToast.timer = window.setTimeout(() => { toast.className = 'toast'; }, 3200);
}

function setButton(button, busy, label) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.innerHTML;
    button.disabled = true;
    button.textContent = label;
  } else {
    button.disabled = false;
    button.innerHTML = button.dataset.label || button.innerHTML;
  }
}

function showAuth(view = 'login') {
  $('#auth-shell').hidden = false;
  $('#app-shell').hidden = true;
  $('#login-view').classList.toggle('active', view === 'login');
  $('#otp-view').classList.toggle('active', view === 'otp');
}

function openApp() {
  $('#auth-shell').hidden = true;
  $('#app-shell').hidden = false;
  showView('home');
  renderProfile();
  renderListings();
}

function showView(view) {
  $$('.view').forEach(item => item.classList.toggle('active', item.id === `${view}-view`));
  $$('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  if (view === 'profile') renderProfile();
  if (view === 'browse') renderListings();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function clearFieldErrors() {
  $$('#signup-form .field').forEach(field => field.classList.remove('error'));
  $$('#signup-form small[id$="-error"]').forEach(error => { error.textContent = ''; });
}

function displayErrors(fields = {}) {
  Object.entries(fields).forEach(([fieldId, message]) => {
    const field = $(`#${fieldId}`);
    const error = $(`#${fieldId}-error`);
    field?.closest('.field')?.classList.add('error');
    if (error) error.textContent = message;
  });
}

function signupValues() {
  return {
    name: $('#name').value.trim(),
    email: $('#email').value.trim().toLowerCase(),
    phone: digits($('#phone').value),
    hostelWing: $('#hostel-wing').value,
    hostelBlock: $('#hostel-block').value,
  };
}

function validateSignup(values) {
  const errors = {};
  if (values.name.length < 3) errors.name = 'Enter your full name.';
  if (!/^[^\s@]+@vit(student)?\.ac\.in$/i.test(values.email)) errors.email = 'Use your VIT email address.';
  if (values.phone.length !== 10) errors.phone = 'Enter a valid 10-digit phone number.';
  if (!values.hostelWing) errors['hostel-wing'] = 'Choose your hostel residence.';
  if (!values.hostelBlock) errors['hostel-block'] = 'Choose your hostel block.';
  return errors;
}

function populateHostels() {
  const wing = $('#hostel-wing').value;
  const block = $('#hostel-block');
  const holder = $('#hostel-block-field');
  block.innerHTML = '<option value="">Select your hostel block</option>';
  (hostels[wing] || []).forEach(([value, label]) => {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = `${value} — ${label}`;
    block.append(option);
  });
  holder.hidden = !wing;
  block.disabled = !wing;
}

function maskPhone(value) {
  const number = digits(value);
  return number ? `+91 ••••• ${number.slice(-5)}` : '';
}

async function startSignup(event) {
  event.preventDefault();
  clearFieldErrors();
  const values = signupValues();
  const localErrors = validateSignup(values);
  if (Object.keys(localErrors).length) {
    displayErrors(localErrors);
    return;
  }
  const button = $('#signup-submit');
  setButton(button, true, 'Sending code…');
  try {
    const result = await api('/api/auth/start', { method: 'POST', body: JSON.stringify(values) });
    profile = values;
    $('#masked-phone').textContent = maskPhone(values.phone);
    $('#otp-message').innerHTML = result.devCode
      ? `Development mode: use code <strong>${result.devCode}</strong>.`
      : 'A secure code has been sent to your phone.';
    $$('#otp-form input')[0].focus();
    showAuth('otp');
    startResendTimer();
  } catch (error) {
    if (error.fields) displayErrors(error.fields);
    else showToast(error.message, 'error');
  } finally {
    setButton(button, false);
  }
}

function otpCode() { return $$('#otp-form input').map(input => input.value).join(''); }

async function verifyOtp(event) {
  event.preventDefault();
  const code = otpCode();
  if (!/^\d{6}$/.test(code)) {
    $('#otp-message').textContent = 'Enter all six digits of your code.';
    return;
  }
  const button = $('#verify-submit');
  setButton(button, true, 'Verifying…');
  try {
    const result = await api('/api/auth/verify', { method: 'POST', body: JSON.stringify({ email: profile.email, code }) });
    profile = result.user;
    stats = result.stats;
    await loadListings();
    openApp();
    showToast(`Welcome to VLX, ${firstWord(profile.name)}.`, 'success');
  } catch (error) {
    $('#otp-message').textContent = error.message;
    $$('#otp-form input').forEach(input => { input.value = ''; });
    $$('#otp-form input')[0].focus();
  } finally {
    setButton(button, false);
  }
}

function startResendTimer() {
  window.clearInterval(resendInterval);
  let left = 30;
  const resend = $('#resend-otp');
  resend.disabled = true;
  const paint = () => { $('#resend-count').textContent = left ? `(${left}s)` : ''; };
  paint();
  resendInterval = window.setInterval(() => {
    left -= 1;
    paint();
    if (!left) {
      window.clearInterval(resendInterval);
      resend.disabled = false;
    }
  }, 1000);
}

async function resendOtp() {
  if (!profile?.email) return;
  const resend = $('#resend-otp');
  resend.disabled = true;
  try {
    const result = await api('/api/auth/start', { method: 'POST', body: JSON.stringify(profile) });
    $('#otp-message').innerHTML = result.devCode
      ? `New development code: <strong>${result.devCode}</strong>.`
      : 'A new secure code has been sent to your phone.';
    startResendTimer();
  } catch (error) {
    $('#otp-message').textContent = error.message;
    resend.disabled = false;
  }
}

function listingCard(listing) {
  const category = categoryArt[listing.category] ? listing.category : 'other';
  return `<article class="card" data-listing-id="${escapeHtml(listing.id)}" tabindex="0" role="button">
    <div class="art ${category}">${categoryArt[category]}</div>
    <span class="tag">${escapeHtml(listing.category)} · ${escapeHtml(listing.condition)}</span>
    <strong>${escapeHtml(listing.title)}</strong>
    <small>${escapeHtml(listing.location)} · ${escapeHtml(listing.sellerName)}</small>
    <b>${formatPrice(listing.price)}</b>
  </article>`;
}

function filteredListings() {
  const term = (($('#browse-search')?.value || $('#home-search')?.value || '')).trim().toLowerCase();
  return listings.filter(listing => {
    const text = `${listing.title} ${listing.category} ${listing.condition} ${listing.location}`.toLowerCase();
    return (activeCategory === 'all' || listing.category === activeCategory) && (!term || text.includes(term));
  });
}

function renderListings() {
  const browse = filteredListings();
  $('#browse-listings').innerHTML = browse.map(listingCard).join('');
  $('#no-results').hidden = browse.length > 0;
  $('#home-listings').innerHTML = listings.slice(0, 3).map(listingCard).join('');
}

async function loadListings() {
  const result = await api('/api/listings');
  listings = result.listings;
  renderListings();
}

function showListing(id) {
  currentListing = listings.find(listing => listing.id === id);
  if (!currentListing) return;
  const listing = currentListing;
  const category = categoryArt[listing.category] ? listing.category : 'other';
  const art = $('#detail-art');
  art.className = `art ${category}`;
  art.textContent = categoryArt[category];
  $('#detail-category').textContent = `${listing.category} · campus listing`;
  $('#detail-title').textContent = listing.title;
  $('#detail-price').textContent = formatPrice(listing.price);
  $('#detail-seller').textContent = listing.sellerName;
  $('#seller-initials').textContent = initials(listing.sellerName);
  $('#detail-location').textContent = `${listing.location} · Pickup on campus`;
  $('#favorite').textContent = saved.has(listing.id) ? '♥ Saved' : '♡ Save for later';
  showView('product');
}

function renderProfile() {
  if (!profile) return;
  $('#first-name').textContent = firstWord(profile.name);
  $('#avatar').textContent = initials(profile.name);
  $('#profile-name').textContent = profile.name;
  $('#profile-email').textContent = profile.email;
  $('#profile-phone').textContent = maskPhone(profile.phone);
  $('#profile-hostel').textContent = `${profile.hostelWing === 'ladies' ? 'Ladies’ Hostel' : 'Men’s Hostel'} · ${profile.hostelBlock}`;
  $('#stat-listings').textContent = stats.activeListings || 0;
  $('#stat-interests').textContent = stats.interestsSent || 0;
  $('#stat-saved').textContent = stats.savedItems || 0;
  const mine = listings.filter(listing => listing.sellerId === profile.id);
  $('#profile-listings').innerHTML = mine.length ? mine.map(listingCard).join('') : '<p class="empty">Nothing listed yet. Add your first campus listing.</p>';
}

async function publishListing(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const values = Object.fromEntries(new FormData(form));
  const button = form.querySelector('button[type="submit"]');
  setButton(button, true, 'Publishing…');
  try {
    const result = await api('/api/listings', { method: 'POST', body: JSON.stringify(values) });
    stats = result.stats;
    listings.unshift(result.listing);
    form.reset();
    renderListings();
    renderProfile();
    showView('profile');
    showToast('Your listing is live on VLX.', 'success');
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    setButton(button, false);
  }
}

async function favoriteListing() {
  if (!currentListing) return;
  try {
    const result = await api(`/api/listings/${encodeURIComponent(currentListing.id)}/favorite`, { method: 'POST' });
    result.saved ? saved.add(currentListing.id) : saved.delete(currentListing.id);
    stats = result.stats;
    $('#favorite').textContent = result.saved ? '♥ Saved' : '♡ Save for later';
    renderProfile();
    showToast(result.saved ? 'Saved to your profile.' : 'Removed from saved items.');
  } catch (error) { showToast(error.message, 'error'); }
}

async function markInterested() {
  if (!currentListing) return;
  try {
    const result = await api(`/api/listings/${encodeURIComponent(currentListing.id)}/interest`, { method: 'POST' });
    stats = result.stats;
    renderProfile();
    showToast('Interest saved. You can arrange a safe campus exchange.', 'success');
  } catch (error) { showToast(error.message, 'error'); }
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch { /* Local sign-out still proceeds. */ }
  profile = null;
  stats = { activeListings: 0, interestsSent: 0, savedItems: 0 };
  saved.clear();
  $('#signup-form').reset();
  populateHostels();
  clearFieldErrors();
  showAuth('login');
  showToast('You have been logged out.');
}

function wireEvents() {
  $('#hostel-wing').addEventListener('change', populateHostels);
  $('#phone').addEventListener('input', event => { event.target.value = digits(event.target.value).slice(0, 10); });
  $('#signup-form').addEventListener('submit', startSignup);
  $('#otp-form').addEventListener('submit', verifyOtp);
  $('#back-login').addEventListener('click', () => { window.clearInterval(resendInterval); showAuth('login'); });
  $('#resend-otp').addEventListener('click', resendOtp);
  $('#listing-form').addEventListener('submit', publishListing);
  $('#logout').addEventListener('click', logout);
  $('#favorite').addEventListener('click', favoriteListing);
  $('#interest').addEventListener('click', markInterested);
  $$('#otp-form input').forEach((input, index, inputs) => {
    input.addEventListener('input', () => { input.value = digits(input.value).slice(-1); if (input.value && inputs[index + 1]) inputs[index + 1].focus(); });
    input.addEventListener('keydown', event => { if (event.key === 'Backspace' && !input.value && inputs[index - 1]) inputs[index - 1].focus(); });
    input.addEventListener('paste', event => { const value = digits(event.clipboardData.getData('text')).slice(0, 6); if (!value) return; event.preventDefault(); value.split('').forEach((number, place) => { if (inputs[place]) inputs[place].value = number; }); inputs[Math.min(value.length, 6) - 1].focus(); });
  });
  $$('.content, .bottom-nav, .sidebar').forEach(element => element.addEventListener('click', event => {
    const viewButton = event.target.closest('[data-view]');
    if (viewButton) { showView(viewButton.dataset.view); return; }
    const card = event.target.closest('[data-listing-id]');
    if (card) showListing(card.dataset.listingId);
  }));
  $$('.cards, #profile-listings').forEach(element => element.addEventListener('keydown', event => {
    if ((event.key === 'Enter' || event.key === ' ') && event.target.matches('[data-listing-id]')) { event.preventDefault(); showListing(event.target.dataset.listingId); }
  }));
  $('#home-search').addEventListener('input', () => { $('#browse-search').value = $('#home-search').value; activeCategory = 'all'; renderListings(); });
  $('#browse-search').addEventListener('input', renderListings);
  $('#categories').addEventListener('click', event => {
    const button = event.target.closest('[data-category]');
    if (!button) return;
    activeCategory = button.dataset.category;
    $$('#categories button').forEach(item => item.classList.toggle('active', item === button));
    renderListings();
  });
}

async function boot() {
  wireEvents();
  populateHostels();
  try {
    const health = await api('/api/health');
    setConnection(offlineMode ? 'Offline demo · saved in this browser' : `Server connected · OTP ${health.otpProvider === 'development' ? 'development mode' : 'SMS enabled'}`, 'ok');
    await loadListings();
    try {
      const account = await api('/api/me');
      profile = account.user;
      stats = account.stats;
      openApp();
    } catch (error) {
      if (error.status !== 401) throw error;
      showAuth('login');
    }
  } catch (error) {
    setConnection('Not connected. Run start-vlx.bat, then open http://localhost:3000.', 'error');
    showAuth('login');
  }
}

boot();
