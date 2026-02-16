// ═══════════════════════════════════════════════════════════════
//  SkyLens – Weather Forecast App
//  OpenWeatherMap API + IndexedDB Favorites + Wikipedia
// ═══════════════════════════════════════════════════════════════

const API_KEY = '8360f019cafb34cf0023d325ab6a097d';
const API_BASE = 'https://api.openweathermap.org';
const MAX_FAVS = 5;
const IDB_NAME = 'skylens_favs';
const IDB_VER = 1;
const IDB_STORE = 'cities';

// ── State ──
const state = { idb: null, favs: [], currentCity: null, wikiCache: {} };

// ── DOM ──
const $ = (id) => document.getElementById(id);
const cityInput = $('cityInput');
const searchBtn = $('searchBtn');
const errorEl = $('error');
const loadingEl = $('loading');
const currentWeatherEl = $('currentWeather');
const forecastSection = $('forecastSection');
const forecastGrid = $('forecastGrid');
const hourlySection = $('hourlySection');
const hourlyScroll = $('hourlyScroll');
const wikiPanel = $('wikiPanel');
const wikiTitle = $('wikiTitle');
const wikiBody = $('wikiBody');
const favCount = $('favCount');
const favEmpty = $('favEmpty');
const favGrid = $('favGrid');
const refreshAllBtn = $('refreshAllBtn');
const favStarBtn = $('favStarBtn');

// ═══════════════════════════════════════════════════════════════
//  IndexedDB
// ═══════════════════════════════════════════════════════════════

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, IDB_VER);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'key' });
      }
    };
    req.onsuccess = (e) => resolve(e.target.result);
    req.onerror = () => reject(req.error);
  });
}

function dbGetAll(db) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const req = tx.objectStore(IDB_STORE).getAll();
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function dbPut(db, record) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function dbDel(db, key) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    tx.objectStore(IDB_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ═══════════════════════════════════════════════════════════════
//  Wikipedia API
// ═══════════════════════════════════════════════════════════════

async function fetchWiki(cityName) {
  if (state.wikiCache[cityName]) return state.wikiCache[cityName];
  try {
    const searchUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(cityName)}&srlimit=1&format=json&origin=*`;
    const sr = await (await fetch(searchUrl)).json();
    if (!sr.query?.search?.length) { state.wikiCache[cityName] = null; return null; }

    const title = sr.query.search[0].title;
    const pageUrl = `https://en.wikipedia.org/w/api.php?action=query&titles=${encodeURIComponent(title)}&prop=extracts|pageimages&exintro=1&explaintext=1&pithumbsize=300&format=json&origin=*`;
    const pr = await (await fetch(pageUrl)).json();
    const page = Object.values(pr.query?.pages || {})[0];
    if (!page || page.missing !== undefined) { state.wikiCache[cityName] = null; return null; }

    const result = {
      title: page.title,
      extract: page.extract || '',
      thumbnail: page.thumbnail?.source || null,
      url: `https://en.wikipedia.org/wiki/${encodeURIComponent(page.title.replace(/ /g, '_'))}`,
    };
    state.wikiCache[cityName] = result;
    return result;
  } catch { state.wikiCache[cityName] = null; return null; }
}

// ═══════════════════════════════════════════════════════════════
//  OpenWeatherMap API
// ═══════════════════════════════════════════════════════════════

async function apiFetch(path) {
  const sep = path.includes('?') ? '&' : '?';
  const res = await fetch(`${API_BASE}${path}${sep}appid=${API_KEY}`);
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new Error(body?.message || `HTTP ${res.status}`);
  }
  return res.json();
}

async function fetchCityWeather(query) {
  // Geocode
  const geo = await apiFetch(`/geo/1.0/direct?q=${encodeURIComponent(query)}&limit=1`);
  if (!geo.length) throw new Error('City not found. Try: City, Country Code (e.g. "London, GB").');
  const { lat, lon, name, country, state: st } = geo[0];

  // Current + forecast in parallel
  const [current, forecast] = await Promise.all([
    apiFetch(`/data/2.5/weather?lat=${lat}&lon=${lon}&units=metric`),
    apiFetch(`/data/2.5/forecast?lat=${lat}&lon=${lon}&units=metric`),
  ]);

  return { lat, lon, name, country, state: st, current, forecast };
}

// ═══════════════════════════════════════════════════════════════
//  Search handler
// ═══════════════════════════════════════════════════════════════

async function handleSearch(query) {
  query = query || cityInput.value.trim();
  if (!query) return showError('Please enter a city name.');

  hideError(); showLoading(); hideResults();

  try {
    const data = await fetchCityWeather(query);
    state.currentCity = data;

    renderCurrent(data);
    renderDaily(data.forecast.list);
    renderHourly(data.forecast.list.slice(0, 12));
    updateFavStar();

    // Wikipedia (non-blocking)
    renderWikiLoading(data.name);
    fetchWiki(data.name).then((wiki) => renderWiki(data.name, wiki));
  } catch (err) {
    showError(err.message);
  } finally {
    hideLoading();
  }
}

// ═══════════════════════════════════════════════════════════════
//  Favorites logic
// ═══════════════════════════════════════════════════════════════

function favKey(name, country) { return `${name}_${country}`; }

function isFav(name, country) {
  return state.favs.some((f) => f.key === favKey(name, country));
}

async function toggleFav() {
  if (!state.currentCity) return;
  const { name, country, lat, lon, current } = state.currentCity;
  const key = favKey(name, country);

  if (isFav(name, country)) {
    await dbDel(state.idb, key);
    state.favs = state.favs.filter((f) => f.key !== key);
  } else {
    if (state.favs.length >= MAX_FAVS) {
      showError(`Max ${MAX_FAVS} favorites. Remove one first.`);
      setTimeout(hideError, 3000);
      return;
    }
    const record = {
      key, name, country, lat, lon,
      temp: Math.round(current.main.temp),
      desc: current.weather[0].description,
      icon: current.weather[0].icon,
      humidity: current.main.humidity,
      wind: current.wind.speed,
      lastRefreshed: Date.now(),
    };
    await dbPut(state.idb, record);
    state.favs.push(record);
  }
  renderFavs();
  updateFavStar();
}

async function removeFav(key) {
  await dbDel(state.idb, key);
  state.favs = state.favs.filter((f) => f.key !== key);
  renderFavs();
  updateFavStar();
}

async function refreshFav(key) {
  const card = document.querySelector(`.fav-card[data-key="${key}"]`);
  if (card) card.classList.add('refreshing');

  const fav = state.favs.find((f) => f.key === key);
  if (!fav) return;

  try {
    const current = await apiFetch(`/data/2.5/weather?lat=${fav.lat}&lon=${fav.lon}&units=metric`);
    fav.temp = Math.round(current.main.temp);
    fav.desc = current.weather[0].description;
    fav.icon = current.weather[0].icon;
    fav.humidity = current.main.humidity;
    fav.wind = current.wind.speed;
    fav.lastRefreshed = Date.now();
    await dbPut(state.idb, fav);
  } catch { /* keep old data */ }

  await sleep(300);
  if (card) card.classList.remove('refreshing');
  renderFavs();
}

async function refreshAllFavs() {
  for (const fav of state.favs) {
    await refreshFav(fav.key);
  }
}

function updateFavStar() {
  if (!state.currentCity) return;
  const active = isFav(state.currentCity.name, state.currentCity.country);
  favStarBtn.innerHTML = active ? '&#9733;' : '&#9734;';
  favStarBtn.classList.toggle('active', active);
  favStarBtn.title = active ? 'Remove from favorites' : 'Add to favorites';
}

function renderFavs() {
  favCount.textContent = `(${state.favs.length}/${MAX_FAVS})`;
  favEmpty.classList.toggle('hidden', state.favs.length > 0);
  favGrid.classList.toggle('hidden', state.favs.length === 0);

  favGrid.innerHTML = state.favs.map((f) => `
    <div class="fav-card" data-key="${esc(f.key)}">
      <div class="fav-card-top">
        <span class="fav-card-name" data-query="${esc(f.name)}, ${esc(f.country)}">${esc(f.name)}, ${esc(f.country)}</span>
        <div class="fav-card-actions">
          <button class="fav-action refresh" data-key="${esc(f.key)}" title="Refresh">&#x21bb;</button>
          <button class="fav-action remove" data-key="${esc(f.key)}" title="Remove">&times;</button>
        </div>
      </div>
      <div class="fav-card-temp">
        <img src="https://openweathermap.org/img/wn/${f.icon}.png" width="28" height="28" alt="" style="vertical-align:middle;">
        ${f.temp}°C
      </div>
      <div class="fav-card-desc">${esc(f.desc)}</div>
      <div class="fav-card-meta">H: ${f.humidity}% &middot; W: ${f.wind} m/s &middot; ${timeSince(f.lastRefreshed)}</div>
    </div>`).join('');

  // Bind events
  favGrid.querySelectorAll('.fav-action.refresh').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); refreshFav(btn.dataset.key); }));
  favGrid.querySelectorAll('.fav-action.remove').forEach((btn) =>
    btn.addEventListener('click', (e) => { e.stopPropagation(); removeFav(btn.dataset.key); }));
  favGrid.querySelectorAll('.fav-card-name').forEach((el) =>
    el.addEventListener('click', () => { cityInput.value = el.dataset.query; handleSearch(); }));
}

// ═══════════════════════════════════════════════════════════════
//  Render: Current Weather
// ═══════════════════════════════════════════════════════════════

function renderCurrent(data) {
  const { name, state: st, country, lat, lon, current: c } = data;
  const parts = [name]; if (st) parts.push(st); if (country) parts.push(country);

  $('locationName').textContent = parts.join(', ');
  $('locationCoords').textContent = `${lat.toFixed(3)}° N, ${lon.toFixed(3)}° E`;
  $('currentIcon').src = `https://openweathermap.org/img/wn/${c.weather[0].icon}@4x.png`;
  $('currentIcon').alt = c.weather[0].description;
  $('currentTemp').textContent = `${Math.round(c.main.temp)}°C`;
  $('currentDesc').textContent = c.weather[0].description;
  $('feelsLike').textContent = `${Math.round(c.main.feels_like)}°C`;
  $('curHumidity').textContent = `${c.main.humidity}%`;
  $('curWind').textContent = `${c.wind.speed} m/s`;
  $('curPressure').textContent = `${c.main.pressure} hPa`;
  $('curVisibility').textContent = c.visibility ? `${(c.visibility / 1000).toFixed(1)} km` : '--';
  $('curClouds').textContent = `${c.clouds.all}%`;

  currentWeatherEl.classList.remove('hidden');
}

// ═══════════════════════════════════════════════════════════════
//  Render: Wikipedia
// ═══════════════════════════════════════════════════════════════

function renderWikiLoading(cityName) {
  wikiTitle.textContent = cityName;
  wikiBody.innerHTML = '<p class="hint">Searching Wikipedia...</p>';
  wikiPanel.classList.remove('hidden');
}

function renderWiki(cityName, wiki) {
  wikiTitle.textContent = wiki ? wiki.title : cityName;
  if (wiki && wiki.extract) {
    const short = wiki.extract.length > 500 ? wiki.extract.substring(0, 500) + '...' : wiki.extract;
    wikiBody.innerHTML = `
      ${wiki.thumbnail ? `<img class="wiki-thumb" src="${esc(wiki.thumbnail)}" alt="${esc(wiki.title)}">` : ''}
      <p class="wiki-extract">${esc(short)}</p>
      <a class="wiki-link" href="${esc(wiki.url)}" target="_blank" rel="noopener">Read more on Wikipedia &rarr;</a>`;
  } else {
    wikiBody.innerHTML = `<p class="wiki-none">No Wikipedia article found for "${esc(cityName)}".</p>`;
  }
}

// ═══════════════════════════════════════════════════════════════
//  Render: Daily Forecast
// ═══════════════════════════════════════════════════════════════

function renderDaily(list) {
  const dayMap = {};
  for (const item of list) {
    const dk = item.dt_txt.split(' ')[0];
    if (!dayMap[dk]) dayMap[dk] = { date: dk, temps: [], descs: [], icons: [], hum: [], wind: [], pop: [] };
    const d = dayMap[dk];
    d.temps.push(item.main.temp);
    d.descs.push(item.weather[0].description);
    d.icons.push(item.weather[0].icon);
    d.hum.push(item.main.humidity);
    d.wind.push(item.wind.speed);
    d.pop.push(item.pop || 0);
  }

  const days = Object.values(dayMap).map((d) => {
    const dayIcons = d.icons.filter((i) => i.endsWith('d'));
    const pool = dayIcons.length ? dayIcons : d.icons;
    return {
      date: d.date,
      hi: Math.round(Math.max(...d.temps)),
      lo: Math.round(Math.min(...d.temps)),
      icon: mode(pool), desc: mode(d.descs),
      hum: Math.round(avg(d.hum)),
      wind: avg(d.wind).toFixed(1),
      pop: Math.round(Math.max(...d.pop) * 100),
    };
  });

  const todayStr = new Date().toISOString().split('T')[0];
  forecastGrid.innerHTML = days.map((day) => {
    const dt = new Date(day.date + 'T12:00:00');
    const dn = dt.toLocaleDateString('en-US', { weekday: 'short' });
    const dl = dt.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    const isToday = day.date === todayStr;
    return `
      <div class="day-card ${isToday ? 'today' : ''}">
        <div class="day-name">${isToday ? 'Today' : dn}</div>
        <div class="day-date">${dl}</div>
        <img class="day-icon" src="https://openweathermap.org/img/wn/${day.icon}@2x.png" alt="${day.desc}">
        <div class="day-desc">${day.desc}</div>
        <div class="day-temps"><span class="temp-high">${day.hi}°</span><span class="temp-low">${day.lo}°</span></div>
        <div class="day-details">
          <span>Humidity ${day.hum}%</span>
          <span>Wind ${day.wind} m/s</span>
          <span>Rain ${day.pop}%</span>
        </div>
      </div>`;
  }).join('');
  forecastSection.classList.remove('hidden');
}

// ═══════════════════════════════════════════════════════════════
//  Render: Hourly
// ═══════════════════════════════════════════════════════════════

function renderHourly(items) {
  hourlyScroll.innerHTML = items.map((item) => {
    const dt = new Date(item.dt * 1000);
    const time = dt.toLocaleTimeString('en-US', { hour: 'numeric', hour12: true });
    const pop = Math.round((item.pop || 0) * 100);
    return `
      <div class="hour-card">
        <div class="hour-time">${time}</div>
        <img class="hour-icon" src="https://openweathermap.org/img/wn/${item.weather[0].icon}@2x.png" alt="">
        <div class="hour-temp">${Math.round(item.main.temp)}°</div>
        ${pop > 0 ? `<div class="hour-rain">${pop}%</div>` : ''}
      </div>`;
  }).join('');
  hourlySection.classList.remove('hidden');
}

// ═══════════════════════════════════════════════════════════════
//  Helpers
// ═══════════════════════════════════════════════════════════════

function mode(arr) {
  const f = {};
  for (const v of arr) f[v] = (f[v] || 0) + 1;
  return Object.entries(f).sort((a, b) => b[1] - a[1])[0][0];
}
function avg(arr) { return arr.length ? arr.reduce((s, v) => s + v, 0) / arr.length : 0; }
function esc(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function timeSince(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function showError(msg) { errorEl.textContent = msg; errorEl.classList.remove('hidden'); }
function hideError() { errorEl.classList.add('hidden'); }
function showLoading() { loadingEl.classList.remove('hidden'); }
function hideLoading() { loadingEl.classList.add('hidden'); }
function hideResults() {
  currentWeatherEl.classList.add('hidden');
  forecastSection.classList.add('hidden');
  hourlySection.classList.add('hidden');
  wikiPanel.classList.add('hidden');
}

// ═══════════════════════════════════════════════════════════════
//  Init
// ═══════════════════════════════════════════════════════════════

async function init() {
  // Events
  searchBtn.addEventListener('click', () => handleSearch());
  cityInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') handleSearch(); });
  favStarBtn.addEventListener('click', toggleFav);
  refreshAllBtn.addEventListener('click', refreshAllFavs);

  document.querySelectorAll('.chip[data-city]').forEach((chip) => {
    chip.addEventListener('click', () => { cityInput.value = chip.dataset.city; handleSearch(); });
  });

  // IndexedDB
  try {
    state.idb = await openDB();
    state.favs = await dbGetAll(state.idb);
  } catch (err) {
    console.warn('IndexedDB unavailable:', err);
    state.favs = [];
  }
  renderFavs();
}

init();
