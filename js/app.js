import {
  clearStoredFamilyKey,
  decryptEncJson,
  getStoredFamilyKey,
  parseAndCleanHash,
  saveStoredFamilyKey,
  saveStoredSyncUrl
} from './crypto.js';
import { FamilySyncStore } from './sync.js';
import { ensureMapRendered, mapsQueryUrl, renderMapPanel } from './map.js';
import { renderCargoSection } from './cargo.js';

const CHECKS_KEY = 'hc26_checks_v1';
const USER_NAME_KEY = 'hc26_user_name_v1';
const HEIGHT_KEY = 'hc26_heights_v1';

const appState = {
  familyKey: '',
  familyData: null,
  parentsData: null,
  syncStore: null,
  activeTab: 'checkin',
  activeDayFilter: 'all',
  activeExploreTag: 'all',
  activeDiningFilter: 'all',
  heights: loadHeights(),
  checks: loadChecks(),
  userName: loadUserName(),
  mapInitialized: false,
  countdownTimer: null
};

const QUICK_FAMILY_NAMES = [
  'Mom',
  'Dad',
  'Grandma',
  'Grandparents',
  'Cousins Crew',
  'Whole Crew'
];

const QUICK_CHECKIN_CHIPS = [
  "Passing Buc-ee's near Atlanta!",
  'Stopped for lunch near Montgomery / Auburn, AL',
  'Crossing into North Georgia',
  "Picking up groceries at Betty's / Ingles",
  'Arrived safely at the cabin!',
  'Heading home — safe travels everyone!'
];

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function loadChecks() {
  try {
    return JSON.parse(localStorage.getItem(CHECKS_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveChecks() {
  try {
    localStorage.setItem(CHECKS_KEY, JSON.stringify(appState.checks));
  } catch {
    // Ignore
  }
}

function loadUserName() {
  try {
    return localStorage.getItem(USER_NAME_KEY) || 'Dad';
  } catch {
    return 'Dad';
  }
}

function saveUserName(name) {
  appState.userName = (name || '').trim() || 'Family Member';
  try {
    localStorage.setItem(USER_NAME_KEY, appState.userName);
  } catch {
    // Ignore
  }
}

function loadHeights() {
  try {
    const parsed = JSON.parse(localStorage.getItem(HEIGHT_KEY) || 'null');
    if (parsed && typeof parsed.kid3 === 'number' && typeof parsed.kid11 === 'number') {
      return parsed;
    }
  } catch {
    // Ignore
  }
  return { kid3: 38, kid11: 56 };
}

function saveHeights() {
  try {
    localStorage.setItem(HEIGHT_KEY, JSON.stringify(appState.heights));
  } catch {
    // Ignore
  }
}

function showToast(msg) {
  const toast = document.getElementById('toast');
  if (!toast) return;
  toast.textContent = msg;
  toast.hidden = false;
  window.clearTimeout(toast._timer);
  toast._timer = window.setTimeout(() => {
    toast.hidden = true;
  }, 3200);
}

function haversineMiles(lat1, lng1, lat2, lng2) {
  const toRad = (d) => (d * Math.PI) / 180;
  const R = 3958.8;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function formatTimeAgo(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.round((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.round(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function weatherEmoji(icon) {
  const map = {
    sun: '☀️',
    'sun-rain': '⛅',
    rain: '🌧️',
    'cloud-rain': '🌦️',
    snowflake: '❄️',
    frost: '🧣'
  };
  return map[icon] || '⛰️';
}

/* ==================== BOOTSTRAP & UNLOCK ==================== */

document.addEventListener('DOMContentLoaded', async () => {
  const { key: hashKey, sync: hashSync } = parseAndCleanHash();
  if (hashSync) {
    saveStoredSyncUrl(hashSync);
  }

  const unlockForm = document.getElementById('unlock-form');
  const passcodeInput = document.getElementById('family-passcode');
  const toggleBtn = document.getElementById('toggle-passcode-vis');
  const errEl = document.getElementById('unlock-error');

  toggleBtn.addEventListener('click', () => {
    const show = passcodeInput.type === 'password';
    passcodeInput.type = show ? 'text' : 'password';
    toggleBtn.textContent = show ? 'Hide' : 'Show';
  });

  unlockForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.hidden = true;
    const candidate = passcodeInput.value.trim();
    if (!candidate) return;
    await attemptFamilyUnlock(candidate, true);
  });

  const initialCandidate = hashKey || getStoredFamilyKey();
  if (initialCandidate) {
    await attemptFamilyUnlock(initialCandidate, false);
  }

  window.addEventListener('hashchange', async () => {
    const { key: newKey, sync: newSync } = parseAndCleanHash();
    if (newSync) {
      saveStoredSyncUrl(newSync);
      if (appState.syncStore) {
        await appState.syncStore.setAppsScriptUrl(newSync);
      }
    }
    if (newKey && !appState.familyData) {
      await attemptFamilyUnlock(newKey, false);
    }
  });
});

async function attemptFamilyUnlock(passcode, showErrors) {
  const normalized = String(passcode || '').trim().toLowerCase();
  const btn = document.getElementById('unlock-btn');
  const errEl = document.getElementById('unlock-error');
  btn.disabled = true;
  btn.textContent = 'Decrypting...';

  try {
    const data = await decryptEncJson('./data/family.enc.json', normalized);
    saveStoredFamilyKey(normalized);
    appState.familyKey = normalized;
    appState.familyData = data;
    initUnlockedApp();
  } catch {
    clearStoredFamilyKey();
    btn.disabled = false;
    btn.textContent = 'Unlock Trip Hub';
    if (showErrors) {
      errEl.textContent = 'Incorrect passcode. Please check the family group chat and try again.';
      errEl.hidden = false;
    }
  }
}

function initUnlockedApp() {
  const fam = appState.familyData;
  document.title = fam.meta.title;
  document.getElementById('lock-screen').hidden = true;
  document.getElementById('app-shell').hidden = false;

  document.getElementById('top-title').textContent = fam.meta.title;
  document.getElementById('top-dates').textContent = fam.meta.datesLabel;
  document.getElementById('hero-kicker').textContent = fam.meta.datesLabel;
  document.getElementById('hero-title').textContent = fam.meta.title;
  document.getElementById('hero-group').textContent = fam.meta.groupSummary;
  document.getElementById('cell-alert-banner').innerHTML = `<span>📶</span><span>${escapeHtml(fam.meta.cellNote)}</span>`;

  renderWeatherStrip();
  startCountdown();

  appState.syncStore = new FamilySyncStore(fam, () => {
    updateSyncStatusUi();
    if (appState.activeTab === 'checkin') renderCheckinPanel();
    if (appState.activeTab === 'rooms') renderRoomsPanel();
    if (appState.activeTab === 'vote') renderVotePanel();
    if (appState.activeTab === 'parents' && appState.parentsData) renderSyncSetupStatusOnly();
  });

  appState.syncStore.startPolling();
  appState.syncStore.syncNow();
  updateSyncStatusUi();

  bindGlobalEvents();
  switchTab('checkin');
}

function renderWeatherStrip() {
  const strip = document.getElementById('weather-strip');
  const days = appState.familyData.weather?.days || [];
  strip.innerHTML = days.map((d) => {
    const extraClass = d.id === 'day-5' ? 'coldest' : (d.rain.includes('%') && !d.rain.startsWith('0%')) ? 'rainy' : '';
    return `
      <div class="weather-card ${extraClass}">
        <div class="weather-day">
          <span>${escapeHtml(d.shortDay)}</span>
          <span>${weatherEmoji(d.icon)}</span>
        </div>
        <div class="weather-temps">${d.high}° / ${d.low}°F</div>
        <div class="weather-cond">${escapeHtml(d.condition)}</div>
        <div class="weather-rain">${escapeHtml(d.rain)}</div>
      </div>
    `;
  }).join('');
}

function startCountdown() {
  const valEl = document.getElementById('countdown-value');
  const startMs = new Date(appState.familyData.meta.tripStartISO).getTime();
  const endMs = new Date(appState.familyData.meta.tripEndISO).getTime();

  function tick() {
    const now = Date.now();
    if (now < startMs) {
      const diff = startMs - now;
      const days = Math.floor(diff / 86400000);
      const hrs = Math.floor((diff % 86400000) / 3600000);
      const mins = Math.floor((diff % 3600000) / 60000);
      valEl.textContent = `${days}d ${hrs}h ${mins}m`;
    } else if (now <= endMs) {
      valEl.textContent = 'Trip Underway!';
    } else {
      valEl.textContent = 'Memories Made';
    }
  }

  tick();
  window.clearInterval(appState.countdownTimer);
  appState.countdownTimer = window.setInterval(tick, 30000);
}

function updateSyncStatusUi() {
  const dot = document.getElementById('sync-dot');
  const label = document.getElementById('sync-label');
  const footerMeta = document.getElementById('footer-sync-meta');
  if (!dot || !label || !appState.syncStore) return;

  const st = appState.syncStore.status;
  dot.className = 'sync-dot';
  if (st.mode === 'live') {
    dot.classList.add('live');
    label.textContent = 'Live Synced';
    footerMeta.textContent = st.lastSyncedAt
      ? `Synced ${formatTimeAgo(st.lastSyncedAt)}`
      : 'Connected to Google Sheet';
  } else if (st.mode === 'error') {
    dot.classList.add('err');
    label.textContent = 'Offline Cache';
    footerMeta.textContent = st.error || 'Sync paused (saved locally)';
  } else {
    label.textContent = 'Local Mode';
    footerMeta.textContent = 'Local Mode (connect Google Sheet in Parents tab for live family sync)';
  }
}

function bindGlobalEvents() {
  document.getElementById('tab-buttons').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-tab]');
    if (!btn) return;
    switchTab(btn.getAttribute('data-tab'));
  });

  document.querySelectorAll('[data-jump-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      switchTab(btn.getAttribute('data-jump-tab'));
      document.querySelector('.tab-nav')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  });

  document.getElementById('sync-status-btn').addEventListener('click', async () => {
    if (appState.syncStore.appsScriptUrl) {
      await appState.syncStore.syncNow();
      showToast('Synced latest family updates!');
    } else {
      switchTab('parents');
      showToast('Enter PIN in Parents tab to connect Google Sheet live sync.');
    }
  });

  document.getElementById('print-btn').addEventListener('click', () => {
    window.print();
  });

  document.getElementById('lock-site-btn').addEventListener('click', () => {
    clearStoredFamilyKey();
    appState.parentsData = null;
    window.location.reload();
  });
}

function switchTab(tabId) {
  appState.activeTab = tabId;

  document.querySelectorAll('#tab-buttons .tab-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-tab') === tabId);
  });

  document.querySelectorAll('.tab-panel').forEach((panel) => {
    const isTarget = panel.getAttribute('data-panel') === tabId;
    panel.hidden = !isTarget;
    panel.classList.toggle('active', isTarget);
  });

  if (tabId === 'checkin') renderCheckinPanel();
  if (tabId === 'itinerary') renderItineraryPanel();
  if (tabId === 'explore') renderExplorePanel();
  if (tabId === 'map') {
    const mapPanel = document.getElementById('panel-map');
    if (!appState.mapInitialized) {
      renderMapPanel(mapPanel, appState.familyData);
      appState.mapInitialized = true;
    }
    ensureMapRendered(mapPanel, appState.familyData);
  }
  if (tabId === 'rooms') renderRoomsPanel();
  if (tabId === 'cabin') renderCabinPanel();
  if (tabId === 'vote') renderVotePanel();
  if (tabId === 'parents') renderParentsPanel();
}

/* ==================== TAB 1: FAMILY CHECK-IN ==================== */

function renderCheckinPanel() {
  const panel = document.getElementById('panel-checkin');
  const sync = appState.syncStore;
  const checkins = [...(sync.state.checkins || [])].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  // Latest check-in per person
  const latestByPerson = new Map();
  for (const ci of checkins) {
    const key = (ci.name || 'Guest').trim().toLowerCase();
    if (!latestByPerson.has(key)) {
      latestByPerson.set(key, ci);
    }
  }

  const latestList = Array.from(latestByPerson.values());

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Family Road-Trip Check-Ins</h2>
        <p class="section-lead">Drop an approximate location update like "Passing Buc-ee's near Atlanta!" so everyone knows who's close.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="refresh-checkins-btn" class="btn-secondary btn-sm">↻ Refresh Feed</button>
      </div>
    </div>

    ${!sync.appsScriptUrl ? `
      <div class="alert-banner mb-16">
        <span>💡</span>
        <span><strong>Local Demo Mode:</strong> Check-ins save on this device right now. Connect a free Google Sheet in the <strong>Parents</strong> tab so everyone's phones sync live!</span>
      </div>
    ` : ''}

    <div class="grid-sidebar">
      <div class="card">
        <div class="card-title-row">
          <h3 class="card-title">Post a Quick Check-In</h3>
          <span class="badge badge-spruce">No Account Needed</span>
        </div>

        <form id="checkin-form" class="form-stack">
          <div>
            <label class="field-label" for="ci-name">Your Name / Car</label>
            <input id="ci-name" class="input" type="text" required maxlength="50" value="${escapeHtml(appState.userName)}" placeholder="e.g. Mom, Dad, Grandma Mary">
            <div class="quick-chips mt-12">
              ${QUICK_FAMILY_NAMES.map((n) => `<button type="button" class="chip-btn" data-fill-name="${escapeHtml(n)}">${escapeHtml(n)}</button>`).join('')}
            </div>
          </div>

          <div>
            <label class="field-label" for="ci-status">Current Status</label>
            <select id="ci-status" class="select">
              <option value="On the Road">🚗 On the Road</option>
              <option value="Stopped / Snacks">⛽ Stopped / Gas &amp; Snacks</option>
              <option value="Near Helen / Cleveland">⛰️ Near Helen / Cleveland</option>
              <option value="At the Cabin">🏡 At the Cabin</option>
              <option value="Heading Home">🔙 Heading Home</option>
            </select>
          </div>

          <div>
            <label class="field-label" for="ci-location">Approximate Location / Milestone</label>
            <input id="ci-location" class="input" type="text" required maxlength="140" placeholder="e.g. Passing Buc-ee's near Atlanta!">
            <div class="quick-chips mt-12">
              ${QUICK_CHECKIN_CHIPS.map((txt) => `<button type="button" class="chip-btn" data-fill-loc="${escapeHtml(txt)}">${escapeHtml(txt)}</button>`).join('')}
            </div>
          </div>

          <div class="grid-2" style="gap:10px">
            <div>
              <label class="field-label" for="ci-eta">ETA / Note (optional)</label>
              <input id="ci-eta" class="input" type="text" maxlength="60" placeholder="e.g. Cabin ~3:00 PM EST">
            </div>
            <div>
              <label class="field-label" for="ci-dist">Approx. Miles to Cabin</label>
              <div style="display:flex;gap:6px">
                <input id="ci-dist" class="input" type="text" maxlength="40" placeholder="Optional">
                <button type="button" id="geo-dist-btn" class="btn-secondary btn-sm" title="Compute approximate distance to cabin on your phone without saving raw coordinates">📍 GPS</button>
              </div>
            </div>
          </div>

          <button type="submit" class="btn-primary btn-full">Share Check-In</button>
        </form>
      </div>

      <div>
        <h3 style="font-size:18px;margin-bottom:10px">Latest Car / Family Status (${latestList.length})</h3>
        ${latestList.length ? `
          <div class="checkin-status-grid">
            ${latestList.map((item) => `
              <div class="status-mini-card">
                <div class="card-title-row" style="margin-bottom:4px">
                  <strong>${escapeHtml(item.name)}</strong>
                  <span class="badge badge-spruce">${escapeHtml(item.status)}</span>
                </div>
                <p style="font-size:13.5px;margin-bottom:4px">${escapeHtml(item.location)}</p>
                <div class="muted" style="font-size:12px">
                  ${item.eta ? `ETA: ${escapeHtml(item.eta)} • ` : ''}
                  ${item.distance ? `${escapeHtml(item.distance)} • ` : ''}
                  ${escapeHtml(formatTimeAgo(item.timestamp))}
                </div>
              </div>
            `).join('')}
          </div>
        ` : `
          <div class="card card-warm mb-16">
            <p class="muted" style="margin:0">No road check-ins yet! Post the first update when anyone hits the road (e.g., <em>"Passing Buc-ee's near Atlanta!"</em>).</p>
          </div>
        `}

        <h3 style="font-size:18px;margin-bottom:10px">Check-In Timeline</h3>
        <div class="timeline-list">
          ${checkins.length ? checkins.slice(0, 20).map((ci) => `
            <div class="timeline-item">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:3px">
                <strong>${escapeHtml(ci.name)}</strong>
                <span class="muted" style="font-size:12px">${escapeHtml(formatTimeAgo(ci.timestamp))}</span>
              </div>
              <div style="font-size:14px">${escapeHtml(ci.location)}</div>
              <div class="badge-row" style="margin-bottom:0">
                <span class="badge">${escapeHtml(ci.status)}</span>
                ${ci.eta ? `<span class="badge badge-gold">ETA: ${escapeHtml(ci.eta)}</span>` : ''}
                ${ci.distance ? `<span class="badge badge-blue">${escapeHtml(ci.distance)}</span>` : ''}
              </div>
            </div>
          `).join('') : '<p class="muted">Updates will appear here in reverse-chronological order.</p>'}
        </div>
      </div>
    </div>
  `;

  panel.querySelector('#refresh-checkins-btn').addEventListener('click', async () => {
    await appState.syncStore.syncNow();
    showToast('Check-in feed refreshed.');
  });

  panel.querySelectorAll('[data-fill-name]').forEach((btn) => {
    btn.addEventListener('click', () => {
      panel.querySelector('#ci-name').value = btn.getAttribute('data-fill-name');
    });
  });

  panel.querySelectorAll('[data-fill-loc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      panel.querySelector('#ci-location').value = btn.getAttribute('data-fill-loc');
    });
  });

  panel.querySelector('#geo-dist-btn').addEventListener('click', () => {
    if (!navigator.geolocation) {
      showToast('Phone GPS unavailable in this browser.');
      return;
    }
    const distInput = panel.querySelector('#ci-dist');
    distInput.value = 'Locating...';
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const miles = haversineMiles(
          pos.coords.latitude,
          pos.coords.longitude,
          appState.familyData.meta.cabinLat,
          appState.familyData.meta.cabinLng
        );
        distInput.value = `~${miles} mi from cabin`;
      },
      () => {
        distInput.value = '';
        showToast('Location permission declined — type an approximate city/exit instead.');
      },
      { timeout: 8000 }
    );
  });

  panel.querySelector('#checkin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = panel.querySelector('#ci-name').value.trim();
    const status = panel.querySelector('#ci-status').value;
    const location = panel.querySelector('#ci-location').value.trim();
    const eta = panel.querySelector('#ci-eta').value.trim();
    const distance = panel.querySelector('#ci-dist').value.trim();
    if (!name || !location) return;

    saveUserName(name);
    await appState.syncStore.dispatch({
      action: 'checkin',
      id: `ci-${Date.now()}`,
      timestamp: new Date().toISOString(),
      name,
      status,
      location,
      eta,
      distance
    });
    showToast(`Checked in: ${name} — ${location}`);
  });
}

/* ==================== TAB 2: ITINERARY ==================== */

function renderItineraryPanel() {
  const panel = document.getElementById('panel-itinerary');
  const days = appState.familyData.itinerary || [];
  const weatherById = new Map((appState.familyData.weather?.days || []).map((w) => [w.id, w]));

  const visibleDays = appState.activeDayFilter === 'all'
    ? days
    : days.filter((d) => d.id === appState.activeDayFilter);

  const totalItems = days.reduce((acc, d) => acc + d.items.length, 0);
  const doneItems = days.reduce(
    (acc, d) => acc + d.items.filter((i) => appState.checks[i.id]).length,
    0
  );

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Day-by-Day Master Itinerary (Dec 21–26)</h2>
        <p class="section-lead">Tap items as we complete them (saved on your device). Weather forecast: ${escapeHtml(appState.familyData.weather.summary)}</p>
      </div>
      <span class="badge badge-spruce">${doneItems} / ${totalItems} Completed</span>
    </div>

    <div class="pill-bar" id="day-filter-pills">
      <button type="button" class="filter-pill ${appState.activeDayFilter === 'all' ? 'active' : ''}" data-day="all">All 6 Days</button>
      ${days.map((d) => `
        <button type="button" class="filter-pill ${appState.activeDayFilter === d.id ? 'active' : ''}" data-day="${escapeHtml(d.id)}">
          ${escapeHtml(d.shortTab)}
        </button>
      `).join('')}
    </div>

    <div style="display:flex;flex-direction:column;gap:16px">
      ${visibleDays.map((day) => {
        const w = weatherById.get(day.weatherId);
        return `
          <article class="card">
            <div class="card-title-row">
              <div>
                <h3 class="card-title">${escapeHtml(day.dateLabel)} — ${escapeHtml(day.subtitle)}</h3>
                ${w ? `<p class="muted" style="margin:3px 0 0">${weatherEmoji(w.icon)} <strong>${w.high}° / ${w.low}°F</strong> • ${escapeHtml(w.rain)} • ${escapeHtml(w.wind)}</p>` : ''}
              </div>
              ${w ? `<span class="badge badge-gold">Wear: ${escapeHtml(w.wearTip)}</span>` : ''}
            </div>

            <div class="mt-12">
              ${day.items.map((item) => {
                const checked = !!appState.checks[item.id];
                return `
                  <label class="check-item ${checked ? 'done' : ''}">
                    <input type="checkbox" data-check-id="${escapeHtml(item.id)}" ${checked ? 'checked' : ''}>
                    <div style="flex:1">
                      <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                        <strong class="check-text">${escapeHtml(item.time)} — ${escapeHtml(item.title)}</strong>
                        <span class="badge">${escapeHtml(item.category)}</span>
                      </div>
                      <div class="muted" style="font-size:13px">${escapeHtml(item.location)}</div>
                      <div style="font-size:13.5px;margin-top:3px">${escapeHtml(item.note)}</div>
                      ${item.warning ? `<div class="inline-warning">⚠️ ${escapeHtml(item.warning)}</div>` : ''}
                    </div>
                  </label>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('')}
    </div>
  `;

  panel.querySelector('#day-filter-pills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-day]');
    if (!btn) return;
    appState.activeDayFilter = btn.getAttribute('data-day');
    renderItineraryPanel();
  });

  panel.querySelectorAll('[data-check-id]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-check-id');
      appState.checks[id] = cb.checked;
      saveChecks();
      renderItineraryPanel();
    });
  });
}

/* ==================== TAB 3: EXPLORE & FOOD ==================== */

function renderHeightBadge(attr) {
  const { kid3, kid11 } = appState.heights;
  const hr = attr.heightRules;
  if (!hr) return '';

  if (hr.type === 'coaster') {
    const kid3Ok = kid3 >= hr.minPassInches;
    const kid11Solo = kid11 >= hr.minSoloInches;
    return `
      <div class="inline-warning" style="background:${kid3Ok ? 'var(--spruce-soft)' : 'var(--cranberry-soft)'};border-color:transparent;color:${kid3Ok ? 'var(--spruce)' : 'var(--cranberry)'}">
        📏 3yo (${kid3}"): ${kid3Ok ? 'Eligible to ride WITH adult (16+)' : `Needs ${hr.minPassInches}"+ to ride with adult`}
        <br>📏 11yo (${kid11}"): ${kid11Solo ? 'Eligible to DRIVE SOLO (54"+)!' : 'Rides with adult until 54"'}
      </div>
    `;
  }

  if (hr.type === 'funfactory') {
    const kid11Solo = kid11 >= hr.minSoloKartInches;
    return `
      <div class="inline-warning" style="background:var(--blue-soft);border-color:transparent;color:var(--blue)">
        🏎️ 3yo (${kid3}"): Tiny Towne mini Jeeps ($10) or Double Go-Kart passenger ($30)
        <br>🏎️ 11yo (${kid11}"): ${kid11Solo ? 'Eligible for SOLO Adult Go-Kart (58"+)!' : `Needs ${hr.minSoloKartInches}"+ for solo kart (eligible for Double Kart + Laser Tag)`}
      </div>
    `;
  }

  if (hr.type === 'unicoi') {
    return `
      <div class="inline-warning" style="background:var(--spruce-soft);border-color:transparent;color:var(--spruce)">
        🏹 11yo Eligible: Archery/Air Gun ($5) + Zipline Levels 1–3 (ages 8+/10+, 50+ lbs) • Closed-toe shoes required
      </div>
    `;
  }

  return '';
}

function renderExplorePanel() {
  const panel = document.getElementById('panel-explore');
  const fam = appState.familyData;

  const attrFilters = [
    { id: 'all', label: `All (${fam.attractions.length})` },
    { id: 'toddler', label: '🧸 3yo Friendly' },
    { id: 'bigKids', label: '🎯 11yo & Big Cousins' },
    { id: 'grandmother', label: '👵 Grandmother Accessible' },
    { id: 'indoor', label: '🏠 Indoor / Rain-Safe' },
    { id: 'openDec25', label: '🎄 Open Dec 25' },
    { id: 'groupDiscount', label: '🎟️ 10+ Group Discounts' }
  ];

  const filteredAttrs = appState.activeExploreTag === 'all'
    ? fam.attractions
    : fam.attractions.filter((a) => (a.tags || []).includes(appState.activeExploreTag));

  const diningFilters = [
    { id: 'all', label: `All Dining & Catering (${fam.dining.length})` },
    { id: 'reservations', label: '📅 Reservations' },
    { id: 'spacious', label: '🍺 Spacious Walk-Ins' },
    { id: 'openDec25', label: '🎄 Open Dec 25' },
    { id: 'catering', label: '🧺 Catering & Groceries' }
  ];

  const filteredDining = appState.activeDiningFilter === 'all'
    ? fam.dining
    : fam.dining.filter((d) => (d.tags || []).includes(appState.activeDiningFilter));

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Attractions, Holiday Hours &amp; Kid Height Checker</h2>
        <p class="section-lead">Adjust the height sliders to verify ride eligibility and filter spots by weather, accessibility, or Dec 25 status.</p>
      </div>
    </div>

    <div class="height-box">
      <div class="height-sliders">
        <div class="slider-control">
          <label class="field-label" for="slider-kid3">3-Year-Old Shoe-On Height: <span class="mono" id="val-kid3">${appState.heights.kid3}"</span></label>
          <input id="slider-kid3" type="range" min="32" max="46" step="1" value="${appState.heights.kid3}">
          <div class="muted" style="font-size:12px">Coaster passenger minimum: 38"+ with adult (16+)</div>
        </div>
        <div class="slider-control">
          <label class="field-label" for="slider-kid11">11-Year-Old Shoe-On Height: <span class="mono" id="val-kid11">${appState.heights.kid11}"</span></label>
          <input id="slider-kid11" type="range" min="50" max="64" step="1" value="${appState.heights.kid11}">
          <div class="muted" style="font-size:12px">Coaster solo: 54"+ • Fun Factory solo adult kart: 58"+</div>
        </div>
      </div>
    </div>

    <div class="pill-bar" id="explore-tag-pills">
      ${attrFilters.map((f) => `
        <button type="button" class="filter-pill ${appState.activeExploreTag === f.id ? 'active' : ''}" data-attr-tag="${f.id}">
          ${escapeHtml(f.label)}
        </button>
      `).join('')}
    </div>

    <div class="grid-3 mb-16" id="attractions-grid">
      ${filteredAttrs.map((a) => `
        <article class="card">
          <div class="card-title-row">
            <h3 class="card-title">${escapeHtml(a.name)}</h3>
          </div>
          <div class="badge-row">
            <span class="badge">${escapeHtml(a.category)}</span>
            <span class="badge ${a.dec25Status.toLowerCase().includes('closed') ? 'badge-cranberry' : 'badge-spruce'}">${escapeHtml(a.dec25Status)}</span>
            <span class="badge badge-gold">${escapeHtml(a.dec24Status)}</span>
          </div>
          <p style="font-size:13px"><strong>Hours:</strong> ${escapeHtml(a.hours)}</p>
          <p style="font-size:13px"><strong>Cost:</strong> ${escapeHtml(a.price)}</p>
          ${a.groupDiscount && a.groupDiscount !== '—' ? `<p style="font-size:13px"><strong>Group / Pass:</strong> ${escapeHtml(a.groupDiscount)}</p>` : ''}
          <p class="muted" style="font-size:13px">${escapeHtml(a.notes)}</p>
          ${renderHeightBadge(a)}
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <a class="btn-secondary btn-sm" href="${mapsQueryUrl(a)}" target="_blank" rel="noopener">🧭 Directions</a>
            ${a.phone ? `<a class="btn-ghost btn-sm" href="tel:${escapeHtml(a.phone)}">📞 ${escapeHtml(a.phone)}</a>` : ''}
          </div>
        </article>
      `).join('')}
    </div>

    <hr style="border:none;border-top:1px solid var(--border);margin:26px 0">

    <div class="section-header">
      <div>
        <h2>Dining, Group Strategy &amp; Cabin Catering</h2>
        <p class="section-lead">Tip: Most Helen German restaurants do NOT take holiday reservations—hit spacious walk-ins off-peak (11:30 AM or 4:30 PM).</p>
      </div>
    </div>

    <div class="pill-bar" id="dining-tag-pills">
      ${diningFilters.map((f) => `
        <button type="button" class="filter-pill ${appState.activeDiningFilter === f.id ? 'active' : ''}" data-din-tag="${f.id}">
          ${escapeHtml(f.label)}
        </button>
      `).join('')}
    </div>

    <div class="grid-3 mb-16">
      ${filteredDining.map((d) => `
        <article class="card">
          <div class="card-title-row">
            <h3 class="card-title">${escapeHtml(d.name)}</h3>
          </div>
          <div class="badge-row">
            <span class="badge badge-spruce">${escapeHtml(d.type)}</span>
          </div>
          <p style="font-size:13px"><strong>Holiday Hours:</strong> ${escapeHtml(d.holidayHours)}</p>
          <p class="muted" style="font-size:13px">${escapeHtml(d.groupTip)}</p>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
            <a class="btn-secondary btn-sm" href="${mapsQueryUrl(d)}" target="_blank" rel="noopener">🧭 Maps</a>
            ${d.phone ? `<a class="btn-ghost btn-sm" href="tel:${escapeHtml(d.phone)}">📞 ${escapeHtml(d.phone)}</a>` : ''}
          </div>
        </article>
      `).join('')}
    </div>

    <hr style="border:none;border-top:1px solid var(--border);margin:26px 0">

    <div class="section-header">
      <div>
        <h2>Running, Gym &amp; Mountain Biking Options</h2>
        <p class="section-lead">Best dry workout windows: Mon afternoon, Tue morning &amp; crisp Fri morning.</p>
      </div>
    </div>

    <div class="grid-3">
      <article class="card card-warm">
        <h3 class="card-title">🏋️ On-Site &amp; Nearby Gyms</h3>
        <p style="font-size:13.5px;margin-top:8px"><strong>${escapeHtml(fam.fitness.onsite.title)}:</strong> ${escapeHtml(fam.fitness.onsite.details)}</p>
        <ul style="padding-left:18px;font-size:13.5px">
          ${fam.fitness.gyms.map((g) => `<li><strong>${escapeHtml(g.name)}</strong> — ${escapeHtml(g.note)}</li>`).join('')}
        </ul>
      </article>
      <article class="card">
        <h3 class="card-title">🏃 Running Routes</h3>
        <ul style="padding-left:18px;font-size:13.5px;display:flex;flex-direction:column;gap:8px;margin-top:8px">
          ${fam.fitness.running.map((r) => `<li><strong>${escapeHtml(r.name)}</strong> <span class="badge">${escapeHtml(r.stats)}</span><br><span class="muted">${escapeHtml(r.note)}</span></li>`).join('')}
        </ul>
      </article>
      <article class="card">
        <h3 class="card-title">🚵 Biking Routes</h3>
        <div class="inline-warning">⚠️ ${escapeHtml(fam.fitness.bikingNotice)}</div>
        <ul style="padding-left:18px;font-size:13.5px;display:flex;flex-direction:column;gap:8px;margin-top:8px">
          ${fam.fitness.biking.map((b) => `<li><strong>${escapeHtml(b.name)}</strong> <span class="badge">${escapeHtml(b.stats)}</span><br><span class="muted">${escapeHtml(b.note)}</span></li>`).join('')}
        </ul>
      </article>
    </div>
  `;

  panel.querySelector('#slider-kid3').addEventListener('input', (e) => {
    appState.heights.kid3 = Number(e.target.value);
    saveHeights();
    renderExplorePanel();
  });

  panel.querySelector('#slider-kid11').addEventListener('input', (e) => {
    appState.heights.kid11 = Number(e.target.value);
    saveHeights();
    renderExplorePanel();
  });

  panel.querySelector('#explore-tag-pills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-attr-tag]');
    if (!btn) return;
    appState.activeExploreTag = btn.getAttribute('data-attr-tag');
    renderExplorePanel();
  });

  panel.querySelector('#dining-tag-pills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-din-tag]');
    if (!btn) return;
    appState.activeDiningFilter = btn.getAttribute('data-din-tag');
    renderExplorePanel();
  });
}

/* ==================== TAB 4B: ROOMS & NEGOTIATION ==================== */

const QUICK_ROOM_CHIPS = [
  'Open to swap?',
  'Saving main level for Grandmas!',
  'Bribing with coffee duty ☕',
  'Works for us!'
];

function roomStatusStyle(status) {
  if (status === 'Claimed') return { cardClass: 'room-claimed', badgeClass: 'badge-spruce', icon: '✅' };
  if (status === 'Open to Trade') return { cardClass: 'room-trade', badgeClass: 'badge-gold', icon: '🤝' };
  if (status === 'Priority Hold (Grandmas)') return { cardClass: 'room-priority', badgeClass: 'badge-blue', icon: '👵' };
  return { cardClass: '', badgeClass: '', icon: '🟢' };
}

function renderRoomsPanel() {
  const panel = document.getElementById('panel-rooms');
  const sync = appState.syncStore;
  const rooms = sync.state.rooms || [];
  const roomNotes = [...(sync.state.roomNotes || [])].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  const kingRooms = rooms.filter((r) => r.roomId !== 'room-kids-flex');
  const claimedCount = kingRooms.filter((r) => r.claimedBy && r.status !== 'Open').length;
  const tradeCount = rooms.filter((r) => r.status === 'Open to Trade').length;
  const openCount = kingRooms.length - claimedCount;
  const roomNameMap = new Map(rooms.map((r) => [r.roomId, r.name]));

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Cabin Room Claiming &amp; Trade Board</h2>
        <p class="section-lead">All 5 King bedrooms + kids sleeping setup. Claim a room, mark it Open to Trade, or negotiate swaps live across phones.</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <label class="field-label" for="rooms-actor-input" style="margin:0">Acting as:</label>
        <input id="rooms-actor-input" class="input" style="width:165px;padding:7px 10px" type="text" value="${escapeHtml(appState.userName)}">
        <button type="button" id="rooms-refresh-btn" class="btn-secondary btn-sm">↻ Refresh</button>
      </div>
    </div>

    <div class="pill-bar mb-12" style="align-items:center">
      <span class="badge badge-spruce">✅ ${claimedCount} / ${kingRooms.length} King Rooms Claimed</span>
      <span class="badge">🟢 ${openCount} Open</span>
      ${tradeCount ? `<span class="badge badge-gold">🤝 ${tradeCount} Open to Trade</span>` : ''}
      ${QUICK_FAMILY_NAMES.map((n) => `<button type="button" class="chip-btn" data-room-actor="${escapeHtml(n)}">${escapeHtml(n)}</button>`).join('')}
    </div>

    <div class="alert-banner mb-16">
      <span>👵</span>
      <span><strong>Accessibility Note:</strong> The 2 main-level King suites (<strong>Main-Level Master</strong> &amp; <strong>Guest King #2</strong>) have <strong>ZERO interior stairs</strong> — priority holds for grandmothers!</span>
    </div>

    <div class="grid-2 mb-16">
      ${rooms.map((room) => {
        const st = roomStatusStyle(room.status);
        const notesForRoom = roomNotes.filter((n) => n.roomId === room.roomId);
        const isUnclaimed = !room.claimedBy && room.status === 'Open';
        const statusOpts = ['Open', 'Claimed', 'Open to Trade', 'Priority Hold (Grandmas)'];

        return `
          <article class="card room-card ${st.cardClass}">
            <div class="card-title-row" style="margin-bottom:2px">
              <div>
                <h3 class="card-title">🛏️ ${escapeHtml(room.name)}</h3>
                <div class="muted" style="font-size:12.5px">${escapeHtml(room.level)}</div>
              </div>
              <span class="badge ${st.badgeClass}">
                ${st.icon} ${escapeHtml(room.status)}${room.claimedBy ? ` • ${escapeHtml(room.claimedBy)}` : ''}
              </span>
            </div>

            <div class="badge-row" style="margin:2px 0">
              ${(room.features || []).map((f) => `<span class="badge">${escapeHtml(f)}</span>`).join('')}
            </div>

            <p style="font-size:13.5px;margin:0">${escapeHtml(room.highlight)}</p>
            ${room.suggestedFor ? `<p class="muted" style="font-size:12.5px;margin:0"><strong>Best fit:</strong> ${escapeHtml(room.suggestedFor)}</p>` : ''}

            ${isUnclaimed ? `
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <button type="button" class="btn-primary btn-sm" data-quick-claim="${escapeHtml(room.roomId)}">
                  ✋ Quick Claim as ${escapeHtml(appState.userName)}
                </button>
              </div>
            ` : ''}

            <form class="room-claim-form form-stack" data-room-id="${escapeHtml(room.roomId)}" data-room-name="${escapeHtml(room.name)}" data-room-level="${escapeHtml(room.level)}">
              <div class="grid-2" style="gap:8px">
                <div>
                  <label class="field-label">Claimed By</label>
                  <input name="claimedBy" class="input" type="text" maxlength="60" value="${escapeHtml(room.claimedBy)}" placeholder="Name / Household">
                </div>
                <div>
                  <label class="field-label">Room Status</label>
                  <select name="status" class="select">
                    ${statusOpts.map((opt) => `<option value="${escapeHtml(opt)}" ${room.status === opt ? 'selected' : ''}>${escapeHtml(opt)}</option>`).join('')}
                  </select>
                </div>
              </div>
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <input name="tradeNote" class="input" style="flex:1;min-width:180px" type="text" maxlength="180" value="${escapeHtml(room.tradeNote)}" placeholder="Who's sleeping here / trade terms (e.g. 'Open to swap for quiet room')">
                <button type="submit" class="btn-secondary btn-sm" style="white-space:nowrap">Save Room</button>
              </div>
            </form>

            <div class="room-thread">
              <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
                <strong style="font-size:12.5px;color:var(--muted)">💬 Room Negotiation &amp; Notes (${notesForRoom.length})</strong>
              </div>
              ${notesForRoom.length ? `
                <div class="room-msg-list">
                  ${notesForRoom.map((n) => `
                    <div class="room-msg">
                      <div class="room-msg-head">
                        <span><strong>${escapeHtml(n.author)}</strong> • <span class="muted" style="font-size:11.5px">${escapeHtml(formatTimeAgo(n.timestamp))}</span></span>
                        <button type="button" class="btn-ghost btn-sm" style="padding:2px 6px;font-size:11px" data-del-room-note="${escapeHtml(n.id)}" title="Remove message">✕</button>
                      </div>
                      <div>${escapeHtml(n.text)}</div>
                    </div>
                  `).join('')}
                </div>
              ` : '<p class="muted" style="font-size:12px;margin:4px 0 8px">No swap offers or comments yet.</p>'}

              <div class="quick-chips" style="margin-bottom:6px">
                ${QUICK_ROOM_CHIPS.map((c) => `<button type="button" class="chip-btn" data-room-chip="${escapeHtml(c)}" data-chip-target="${escapeHtml(room.roomId)}">${escapeHtml(c)}</button>`).join('')}
              </div>

              <form class="room-note-form" data-note-room="${escapeHtml(room.roomId)}" style="display:flex;gap:6px">
                <input name="text" class="input" type="text" required maxlength="300" placeholder="Propose a swap or add room note...">
                <button type="submit" class="btn-secondary btn-sm" style="white-space:nowrap">Send</button>
              </form>
            </div>
          </article>
        `;
      }).join('')}
    </div>

    <article class="card card-warm">
      <div class="card-title-row">
        <div>
          <h3 class="card-title">🤝 All-House Trade Board &amp; Floorplan Chat</h3>
          <p class="muted" style="margin:2px 0 0">Combined timeline of all swap offers, room trades, and kids sleeping coordination.</p>
        </div>
      </div>

      <form id="general-room-note-form" class="mt-12 mb-12" style="display:flex;gap:8px;flex-wrap:wrap">
        <input id="general-room-note-input" class="input" style="flex:1;min-width:220px" type="text" required maxlength="300" placeholder="Ask the group about overall room splits or pack-n-play placement...">
        <button type="submit" class="btn-primary btn-sm">Post to Trade Board</button>
      </form>

      <div class="timeline-list">
        ${roomNotes.length ? roomNotes.map((n) => `
          <div class="timeline-item">
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:2px">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <strong>${escapeHtml(n.author)}</strong>
                <span class="badge badge-gold">${escapeHtml(roomNameMap.get(n.roomId) || 'General Floorplan')}</span>
              </div>
              <div style="display:flex;gap:6px;align-items:center">
                <span class="muted" style="font-size:12px">${escapeHtml(formatTimeAgo(n.timestamp))}</span>
                <button type="button" class="btn-ghost btn-sm" style="padding:2px 6px;font-size:11px" data-del-room-note="${escapeHtml(n.id)}" title="Remove">✕</button>
              </div>
            </div>
            <div style="font-size:13.5px">${escapeHtml(n.text)}</div>
          </div>
        `).join('') : '<p class="muted" style="margin:0">No room trades or floorplan notes yet — claim a room above or drop an offer!</p>'}
      </div>
    </article>
  `;

  panel.querySelector('#rooms-actor-input').addEventListener('change', (e) => {
    saveUserName(e.target.value);
    renderRoomsPanel();
  });

  panel.querySelectorAll('[data-room-actor]').forEach((btn) => {
    btn.addEventListener('click', () => {
      saveUserName(btn.getAttribute('data-room-actor'));
      renderRoomsPanel();
    });
  });

  panel.querySelector('#rooms-refresh-btn').addEventListener('click', async () => {
    await appState.syncStore.syncNow();
    showToast('Rooms & trade board synced.');
  });

  panel.querySelectorAll('[data-quick-claim]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const roomId = btn.getAttribute('data-quick-claim');
      const room = rooms.find((r) => r.roomId === roomId);
      const actor = (panel.querySelector('#rooms-actor-input').value || '').trim() || appState.userName;
      saveUserName(actor);
      await appState.syncStore.dispatch({
        action: 'claimRoom',
        roomId,
        roomName: room?.name || roomId,
        level: room?.level || '',
        claimedBy: actor,
        status: 'Claimed',
        tradeNote: room?.tradeNote || ''
      });
      showToast(`${room?.name || 'Room'} claimed for ${actor}!`);
    });
  });

  panel.querySelectorAll('.room-claim-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const roomId = form.getAttribute('data-room-id');
      const roomName = form.getAttribute('data-room-name');
      const level = form.getAttribute('data-room-level');
      const claimedBy = form.querySelector('[name="claimedBy"]').value.trim();
      let status = form.querySelector('[name="status"]').value;
      if (claimedBy && status === 'Open') {
        status = 'Claimed';
      }
      if (!claimedBy && status === 'Claimed') {
        status = 'Open';
      }
      const tradeNote = form.querySelector('[name="tradeNote"]').value.trim();

      await appState.syncStore.dispatch({
        action: 'claimRoom',
        roomId,
        roomName,
        level,
        claimedBy,
        status,
        tradeNote
      });
      showToast(`${roomName} updated (${status})!`);
    });
  });

  panel.querySelectorAll('[data-room-chip]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetId = btn.getAttribute('data-chip-target');
      const form = panel.querySelector(`.room-note-form[data-note-room="${targetId}"]`);
      if (form) {
        form.querySelector('[name="text"]').value = btn.getAttribute('data-room-chip');
      }
    });
  });

  panel.querySelectorAll('.room-note-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const roomId = form.getAttribute('data-note-room');
      const text = form.querySelector('[name="text"]').value.trim();
      const author = (panel.querySelector('#rooms-actor-input').value || '').trim() || appState.userName;
      if (!text) return;
      saveUserName(author);
      await appState.syncStore.dispatch({
        action: 'addRoomNote',
        id: `rmn-${Date.now()}`,
        timestamp: new Date().toISOString(),
        author,
        roomId,
        text
      });
      showToast('Room note posted!');
    });
  });

  panel.querySelector('#general-room-note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = panel.querySelector('#general-room-note-input');
    const text = input.value.trim();
    const author = (panel.querySelector('#rooms-actor-input').value || '').trim() || appState.userName;
    if (!text) return;
    saveUserName(author);
    await appState.syncStore.dispatch({
      action: 'addRoomNote',
      id: `rmn-${Date.now()}`,
      timestamp: new Date().toISOString(),
      author,
      roomId: 'general',
      text
    });
    showToast('Posted to Room Trade Board!');
  });

  panel.querySelectorAll('[data-del-room-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await appState.syncStore.dispatch({
        action: 'deleteRoomNote',
        id: btn.getAttribute('data-del-room-note')
      });
      showToast('Room message removed.');
    });
  });
}

/* ==================== TAB 5: CABIN & SAFETY ==================== */

function renderCabinPanel() {
  const panel = document.getElementById('panel-cabin');
  const fam = appState.familyData;
  const hb = fam.homeBase;
  const gp = fam.guestPacking;

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>${escapeHtml(hb.name)} &amp; Safety Info</h2>
        <p class="section-lead">${escapeHtml(hb.listingTitle)} • ${escapeHtml(hb.vrbo)}</p>
      </div>
    </div>

    <div class="grid-2 mb-16">
      <article class="card">
        <h3 class="card-title">🏡 Home Base &amp; Host Contact</h3>
        <p style="font-size:14px;margin-top:8px"><strong>Address:</strong> ${escapeHtml(hb.address)}</p>
        <p class="muted">${escapeHtml(hb.distanceNote)} • ${escapeHtml(hb.propertySummary)}</p>
        <p style="font-size:14px"><strong>Host:</strong> ${escapeHtml(hb.hostName)} • <a href="tel:${escapeHtml(hb.hostPhone)}">${escapeHtml(hb.hostPhone)}</a> • <a href="mailto:${escapeHtml(hb.hostEmail)}">${escapeHtml(hb.hostEmail)}</a></p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <a class="btn-primary btn-sm" href="${mapsQueryUrl({ address: hb.address })}" target="_blank" rel="noopener">🧭 Navigate to Cabin</a>
          <button type="button" id="copy-cabin-addr-btn" class="btn-secondary btn-sm">📋 Copy Address</button>
        </div>
        <div class="inline-warning mt-12">
          <strong>House Rules:</strong>
          <ul style="margin:4px 0 0;padding-left:18px">
            ${hb.rules.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}
          </ul>
        </div>
      </article>

      <article class="card card-warm">
        <h3 class="card-title">🛏️ 5 King Bedrooms &amp; Accessibility</h3>
        <p style="font-size:13.5px;margin-top:8px">${escapeHtml(hb.bedroomsSummary)}</p>
        <ul style="padding-left:18px;font-size:13px;display:flex;flex-direction:column;gap:6px">
          ${hb.roomList.map((r) => `<li><strong>${escapeHtml(r.name)}</strong> <span class="badge">${escapeHtml(r.level)}</span> — ${escapeHtml(r.highlight)}</li>`).join('')}
        </ul>
        <div style="margin-top:12px">
          <button type="button" id="cabin-jump-rooms-btn" class="btn-primary btn-sm">🛏️ Open Room Claiming &amp; Trade Board →</button>
        </div>
      </article>
    </div>

    <div class="grid-3 mb-16">
      <article class="card">
        <h3 class="card-title">♨️ Hot Tub, Sauna &amp; Spa</h3>
        <ul style="padding-left:18px;font-size:13.5px;margin-top:8px;display:flex;flex-direction:column;gap:5px">
          ${hb.spa.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}
        </ul>
      </article>
      <article class="card">
        <h3 class="card-title">🏓 Game Room &amp; Outdoor Living</h3>
        <ul style="padding-left:18px;font-size:13.5px;margin-top:8px;display:flex;flex-direction:column;gap:5px">
          ${hb.gameRoom.map((g) => `<li>${escapeHtml(g)}</li>`).join('')}
          ${hb.outdoor.map((o) => `<li>${escapeHtml(o)}</li>`).join('')}
        </ul>
      </article>
      <article class="card">
        <h3 class="card-title">🍳 Chef's Kitchen &amp; Laundry</h3>
        <ul style="padding-left:18px;font-size:13.5px;margin-top:8px;display:flex;flex-direction:column;gap:5px">
          ${hb.kitchen.map((k) => `<li>${escapeHtml(k)}</li>`).join('')}
        </ul>
      </article>
    </div>

    <div class="grid-2 mb-16">
      <article class="card">
        <h3 class="card-title">🎒 Extended-Family Packing Checklist</h3>
        <p class="muted" style="margin-top:4px">Already provided at cabin: ${escapeHtml(gp.provided.join(' • '))}</p>
        <div class="mt-12">
          ${gp.bring.map((item, idx) => {
            const id = `gp-${idx}`;
            const checked = !!appState.checks[id];
            return `
              <label class="check-item ${checked ? 'done' : ''}">
                <input type="checkbox" data-check-id="${id}" ${checked ? 'checked' : ''}>
                <span class="check-text">${escapeHtml(item)}</span>
              </label>
            `;
          }).join('')}
        </div>
      </article>

      <article class="card card-urgent">
        <h3 class="card-title">🏥 Urgent Care, 24/7 ER &amp; Pharmacies</h3>
        <p class="muted" style="margin-top:4px">Save or print these before mountain signal drops in Sautee Nacoochee.</p>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
          ${fam.medical.map((m) => `
            <div style="padding:10px 12px;border-radius:10px;background:#fff;border:1px solid var(--border)">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <strong>${escapeHtml(m.name)}</strong>
                <span class="badge badge-cranberry">${escapeHtml(m.type)}</span>
              </div>
              <div class="muted" style="font-size:12.5px">${escapeHtml(m.address)}</div>
              <div style="font-size:13px;margin-top:3px">${escapeHtml(m.hours)} — ${escapeHtml(m.note)}</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
                <a class="btn-danger btn-sm" href="tel:${escapeHtml(m.phone)}">📞 Call ${escapeHtml(m.phone)}</a>
                ${m.type !== 'Emergency' ? `<a class="btn-secondary btn-sm" href="${mapsQueryUrl(m)}" target="_blank" rel="noopener">🧭 Maps</a>` : ''}
              </div>
            </div>
          `).join('')}
        </div>
      </article>
    </div>
  `;

  panel.querySelector('#cabin-jump-rooms-btn').addEventListener('click', () => {
    switchTab('rooms');
    document.querySelector('.tab-nav')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  panel.querySelector('#copy-cabin-addr-btn').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(hb.address);
      showToast('Cabin address copied!');
    } catch {
      showToast(hb.address);
    }
  });

  panel.querySelectorAll('[data-check-id]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-check-id');
      appState.checks[id] = cb.checked;
      saveChecks();
      renderCabinPanel();
    });
  });
}

/* ==================== TAB 6: VOTE, MEALS & NOTES ==================== */

function renderVotePanel() {
  const panel = document.getElementById('panel-vote');
  const fam = appState.familyData;
  const sync = appState.syncStore;
  const votes = sync.state.votes || [];
  const meals = sync.state.meals || [];
  const notes = [...(sync.state.notes || [])].sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Family Polls, Meal Sign-Ups &amp; Shared Notes</h2>
        <p class="section-lead">Set your name once below, then tap any poll option to vote or claim a cabin meal slot.</p>
      </div>
      <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
        <label class="field-label" for="active-voter-input" style="margin:0">Acting as:</label>
        <input id="active-voter-input" class="input" style="width:170px;padding:7px 10px" type="text" value="${escapeHtml(appState.userName)}">
        <button type="button" id="vote-refresh-btn" class="btn-secondary btn-sm">↻ Refresh</button>
      </div>
    </div>

    <h3 style="font-size:20px;margin-bottom:12px">🗳️ Family Activity &amp; Dining Polls</h3>
    <div class="grid-2 mb-16">
      ${fam.defaultPolls.map((poll) => {
        const pollVotes = votes.filter((v) => v.pollId === poll.id);
        const totalVotes = pollVotes.length;
        const myVote = pollVotes.find(
          (v) => v.voter.trim().toLowerCase() === appState.userName.trim().toLowerCase()
        );

        return `
          <article class="card">
            <div class="card-title-row">
              <h4 class="card-title">${escapeHtml(poll.question)}</h4>
              <span class="badge">${totalVotes} vote${totalVotes === 1 ? '' : 's'}</span>
            </div>
            <div class="mt-12">
              ${poll.options.map((opt) => {
                const optVotes = pollVotes.filter((v) => v.optionId === opt.id);
                const pct = totalVotes ? Math.round((optVotes.length / totalVotes) * 100) : 0;
                const isMine = myVote && myVote.optionId === opt.id;
                const votersTxt = optVotes.map((v) => v.voter).join(', ');
                return `
                  <button type="button" class="poll-option ${isMine ? 'selected' : ''}" data-vote-poll="${escapeHtml(poll.id)}" data-vote-opt="${escapeHtml(opt.id)}" data-vote-label="${escapeHtml(opt.label)}">
                    <div class="poll-bar-fill" style="width:${pct}%"></div>
                    <div class="poll-option-inner">
                      <span>${isMine ? '✅ ' : ''}${escapeHtml(opt.label)}</span>
                      <span class="mono" style="font-size:12px">${optVotes.length} (${pct}%)</span>
                    </div>
                    ${votersTxt ? `<div class="muted" style="position:relative;z-index:1;font-size:11.5px;margin-top:2px">${escapeHtml(votersTxt)}</div>` : ''}
                  </button>
                `;
              }).join('')}
            </div>
          </article>
        `;
      }).join('')}
    </div>

    <h3 style="font-size:20px;margin:22px 0 12px">🍳 Cabin Meal &amp; Treat Sign-Ups</h3>
    <div class="grid-2 mb-16">
      ${meals.map((m) => `
        <article class="card ${m.claimedBy ? 'card-warm' : ''}">
          <div class="card-title-row">
            <div>
              <h4 class="card-title">${escapeHtml(m.label)}</h4>
              <div class="muted" style="font-size:12.5px">${escapeHtml(m.day)}</div>
            </div>
            <span class="badge ${m.claimedBy ? 'badge-spruce' : 'badge-gold'}">
              ${m.claimedBy ? `Claimed: ${escapeHtml(m.claimedBy)}` : 'Open to Claim'}
            </span>
          </div>
          <form class="meal-claim-form form-stack mt-12" data-meal-id="${escapeHtml(m.slotId)}" data-meal-label="${escapeHtml(m.label)}" data-meal-day="${escapeHtml(m.day)}">
            <div class="grid-2" style="gap:8px">
              <div>
                <label class="field-label">Claimed By</label>
                <input name="claimedBy" class="input" type="text" value="${escapeHtml(m.claimedBy)}" placeholder="Household / Name">
              </div>
              <div>
                <label class="field-label">Bringing / Dish</label>
                <input name="dish" class="input" type="text" value="${escapeHtml(m.dish)}" placeholder="e.g. Cinnamon rolls, fruit">
              </div>
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              <input name="dietaryNotes" class="input" type="text" value="${escapeHtml(m.dietaryNotes)}" placeholder="Notes / allergies">
              <button type="submit" class="btn-secondary btn-sm" style="white-space:nowrap">Save Slot</button>
            </div>
          </form>
        </article>
      `).join('')}
    </div>

    <h3 style="font-size:20px;margin:22px 0 12px">📝 Shared Family Notes &amp; Reminders</h3>
    <div class="grid-sidebar">
      <article class="card">
        <h4 class="card-title">Post a Trip Note</h4>
        <form id="note-form" class="form-stack mt-12">
          <div>
            <label class="field-label" for="note-cat">Category</label>
            <select id="note-cat" class="select">
              <option value="Tip">Tip / Reminder</option>
              <option value="Groceries">Groceries / Supplies</option>
              <option value="Schedule">Schedule Update</option>
              <option value="Cabin">Cabin Question</option>
            </select>
          </div>
          <div>
            <label class="field-label" for="note-text">Message</label>
            <textarea id="note-text" class="textarea" required maxlength="400" placeholder="Share allergy reminders, grocery requests, or arrival timing..."></textarea>
          </div>
          <button type="submit" class="btn-primary btn-full">Add Note</button>
        </form>
      </article>

      <div class="timeline-list">
        ${notes.map((n) => `
          <article class="card">
            <div class="card-title-row" style="margin-bottom:4px">
              <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                <strong>${escapeHtml(n.author)}</strong>
                <span class="badge badge-blue">${escapeHtml(n.category)}</span>
              </div>
              <div style="display:flex;gap:8px;align-items:center">
                <span class="muted" style="font-size:12px">${escapeHtml(formatTimeAgo(n.timestamp))}</span>
                <button type="button" class="btn-ghost btn-sm" data-del-note="${escapeHtml(n.id)}" title="Remove note">✕</button>
              </div>
            </div>
            <p style="margin:4px 0 0;font-size:14px">${escapeHtml(n.text)}</p>
          </article>
        `).join('')}
      </div>
    </div>
  `;

  panel.querySelector('#active-voter-input').addEventListener('change', (e) => {
    saveUserName(e.target.value);
    renderVotePanel();
  });

  panel.querySelector('#vote-refresh-btn').addEventListener('click', async () => {
    await appState.syncStore.syncNow();
    showToast('Polls & meals synced.');
  });

  panel.querySelectorAll('[data-vote-poll]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const voterInput = panel.querySelector('#active-voter-input');
      const voter = (voterInput.value || '').trim() || 'Family Member';
      saveUserName(voter);
      await appState.syncStore.dispatch({
        action: 'vote',
        pollId: btn.getAttribute('data-vote-poll'),
        optionId: btn.getAttribute('data-vote-opt'),
        optionLabel: btn.getAttribute('data-vote-label'),
        voter
      });
      showToast(`Vote saved for ${voter}!`);
    });
  });

  panel.querySelectorAll('.meal-claim-form').forEach((form) => {
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      await appState.syncStore.dispatch({
        action: 'claimMeal',
        slotId: form.getAttribute('data-meal-id'),
        label: form.getAttribute('data-meal-label'),
        day: form.getAttribute('data-meal-day'),
        claimedBy: form.querySelector('[name="claimedBy"]').value.trim(),
        dish: form.querySelector('[name="dish"]').value.trim(),
        dietaryNotes: form.querySelector('[name="dietaryNotes"]').value.trim()
      });
      showToast('Meal slot updated!');
    });
  });

  panel.querySelector('#note-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const author = (panel.querySelector('#active-voter-input').value || '').trim() || 'Family Member';
    const category = panel.querySelector('#note-cat').value;
    const text = panel.querySelector('#note-text').value.trim();
    if (!text) return;
    saveUserName(author);
    await appState.syncStore.dispatch({
      action: 'addNote',
      id: `note-${Date.now()}`,
      timestamp: new Date().toISOString(),
      author,
      category,
      text
    });
    showToast('Shared note posted!');
  });

  panel.querySelectorAll('[data-del-note]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      await appState.syncStore.dispatch({
        action: 'deleteNote',
        id: btn.getAttribute('data-del-note')
      });
      showToast('Note removed.');
    });
  });
}

/* ==================== TAB 7: PARENTS VAULT (PIN LOCKED) ==================== */

function renderParentsPanel() {
  const panel = document.getElementById('panel-parents');
  if (!appState.parentsData) {
    renderPinKeypad(panel);
    return;
  }

  const p = appState.parentsData;
  const sync = appState.syncStore;
  const overdueGroup = p.countdownChecklist.find((g) => g.urgent);

  panel.innerHTML = `
    <div class="section-header">
      <div>
        <h2>🔒 ${escapeHtml(p.title)}</h2>
        <p class="section-lead">${escapeHtml(p.subtitle)} (PIN unlocked in memory only)</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="lock-parents-btn" class="btn-danger btn-sm">🔒 Lock Parents Tab</button>
      </div>
    </div>

    ${overdueGroup ? `
      <article class="card card-urgent mb-16">
        <div class="card-title-row">
          <div>
            <span class="badge badge-cranberry">${escapeHtml(overdueGroup.badge)}</span>
            <h3 class="card-title" style="margin-top:6px">${escapeHtml(overdueGroup.title)}</h3>
          </div>
        </div>
        <div class="mt-12">
          ${overdueGroup.tasks.map((t) => renderCheckItemHtml(t.id, t.text)).join('')}
        </div>
      </article>
    ` : ''}

    <!-- Google Sheet + Apps Script Live Sync Setup -->
    <article class="card mb-16" id="sync-setup-card">
      <div class="card-title-row">
        <div>
          <h3 class="card-title">🔄 Live Family Sync (Google Sheet + Apps Script)</h3>
          <p class="muted" style="margin:2px 0 0">Connect once in ~2 minutes so Check-Ins, Polls, Meals &amp; Notes sync live across everyone's phones.</p>
        </div>
        <span class="badge ${sync.status.mode === 'live' ? 'badge-spruce' : 'badge-gold'}" id="parents-sync-badge">
          ${sync.status.mode === 'live' ? 'Live Connected' : 'Not Connected (Local Mode)'}
        </span>
      </div>

      <div class="grid-2 mt-12">
        <div>
          <ol style="padding-left:18px;font-size:13.5px;display:flex;flex-direction:column;gap:6px;margin:0 0 12px">
            <li>Open <a href="https://sheets.new" target="_blank" rel="noopener">sheets.new</a> and create a Google Sheet (e.g. <em>Holiday Hub Sync</em>).</li>
            <li>Click <strong>Extensions → Apps Script</strong>, replace everything with the script on the right, and click <strong>Save</strong>.</li>
            <li>Click <strong>Deploy → New deployment → Web app</strong>. Set <em>Execute as: Me</em> and <em>Who has access: Anyone</em>.</li>
            <li>Authorize once, copy the Web App URL (ending in <code>/exec</code>), and paste it below!</li>
          </ol>

          <label class="field-label" for="apps-script-url-input">Apps Script Web App URL</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:10px">
            <input id="apps-script-url-input" class="input" style="flex:1;min-width:220px" type="url" value="${escapeHtml(sync.appsScriptUrl)}" placeholder="https://script.google.com/macros/s/.../exec">
            <button type="button" id="save-sync-url-btn" class="btn-primary btn-sm">Save &amp; Test</button>
          </div>

          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="copy-magic-link-btn" class="btn-gold btn-sm">🔗 Copy Magic Family Invite Link</button>
            <button type="button" id="test-sync-now-btn" class="btn-secondary btn-sm">↻ Sync Now</button>
          </div>
          <p class="muted mt-12" style="font-size:12px">Tip: The Magic Invite Link automatically unlocks the site for family AND connects your Apps Script URL in one tap!</p>
        </div>

        <div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px">
            <span class="field-label" style="margin:0">google-apps-script/Code.gs</span>
            <button type="button" id="copy-codegs-btn" class="btn-secondary btn-sm">📋 Copy Code.gs</button>
          </div>
          <div id="codegs-preview" class="code-box">Loading Code.gs...</div>
        </div>
      </div>
    </article>

    <!-- Cargo Diagram -->
    <div id="cargo-mount" class="mb-16"></div>

    <!-- Outbound & Return Drive Rotation -->
    <article class="card mb-16">
      <h3 class="card-title">🛣️ 7-Hour Drive Plan &amp; Entertainment Blocks</h3>
      <p style="font-size:13.5px;margin-top:8px"><strong>${escapeHtml(p.drivePlan.outbound.label)}</strong><br><span class="muted">${escapeHtml(p.drivePlan.outbound.route)}</span></p>
      <div class="grid-3 mt-12 mb-12">
        ${p.drivePlan.outbound.blocks.map((b) => `
          <div class="card card-warm" style="padding:12px">
            <div class="badge badge-blue" style="margin-bottom:6px">${escapeHtml(b.time)}</div>
            <div style="font-weight:700;font-size:14px;margin-bottom:4px">${escapeHtml(b.title)}</div>
            <div class="muted" style="font-size:13px">${escapeHtml(b.detail)}</div>
          </div>
        `).join('')}
      </div>
      <div class="inline-warning">
        <strong>${escapeHtml(p.drivePlan.returnTrip.label)}:</strong> ${escapeHtml(p.drivePlan.returnTrip.route)}
      </div>
    </article>

    <!-- Remaining Countdown Checklists -->
    <h3 style="font-size:20px;margin:20px 0 10px">🗓️ Pre-Travel Countdown Timeline</h3>
    <div class="grid-2 mb-16">
      ${p.countdownChecklist.filter((g) => !g.urgent).map((g) => `
        <article class="card">
          <div class="card-title-row">
            <h4 class="card-title">${escapeHtml(g.title)}</h4>
            <span class="badge badge-spruce">${escapeHtml(g.badge)}</span>
          </div>
          <div class="mt-12">
            ${g.tasks.map((t) => renderCheckItemHtml(t.id, t.text)).join('')}
          </div>
        </article>
      `).join('')}
    </div>

    <!-- Immediate-Family & Spoiler Vault Packing Checklists -->
    <h3 style="font-size:20px;margin:20px 0 10px">🧳 Packing Checklists &amp; Spoiler Vault</h3>
    <div class="grid-2">
      ${p.packingLists.map((list) => `
        <article class="card ${list.vaultHighlight ? 'card-urgent' : ''}">
          <h4 class="card-title">${escapeHtml(list.title)}</h4>
          <div class="mt-12">
            ${list.items.map((item) => renderCheckItemHtml(item.id, item.text)).join('')}
          </div>
        </article>
      `).join('')}
    </div>
  `;

  renderCargoSection(panel.querySelector('#cargo-mount'), p.vehicle);
  loadCodeGsPreview(panel);

  panel.querySelector('#lock-parents-btn').addEventListener('click', () => {
    appState.parentsData = null;
    renderParentsPanel();
    showToast('Parents Vault locked.');
  });

  panel.querySelector('#save-sync-url-btn').addEventListener('click', async () => {
    const val = panel.querySelector('#apps-script-url-input').value.trim();
    const res = await appState.syncStore.setAppsScriptUrl(val);
    if (!val) {
      showToast('Returned to Local Mode.');
    } else if (res.ok) {
      showToast('Connected & synced with Google Sheet!');
    } else {
      showToast(`Could not reach Apps Script URL: ${res.error}`);
    }
    renderSyncSetupStatusOnly();
  });

  panel.querySelector('#test-sync-now-btn').addEventListener('click', async () => {
    const res = await appState.syncStore.syncNow();
    showToast(res.ok ? 'Google Sheet sync OK!' : `Sync error: ${res.error}`);
    renderSyncSetupStatusOnly();
  });

  panel.querySelector('#copy-magic-link-btn').addEventListener('click', async () => {
    const link = appState.syncStore.buildMagicInviteUrl(appState.familyKey, true);
    try {
      await navigator.clipboard.writeText(link);
      showToast('Magic Family Invite Link copied!');
    } catch {
      window.prompt('Copy Magic Family Invite Link:', link);
    }
  });

  panel.querySelectorAll('[data-check-id]').forEach((cb) => {
    cb.addEventListener('change', () => {
      const id = cb.getAttribute('data-check-id');
      appState.checks[id] = cb.checked;
      saveChecks();
      const row = cb.closest('.check-item');
      if (row) row.classList.toggle('done', cb.checked);
    });
  });
}

function renderCheckItemHtml(id, text) {
  const checked = !!appState.checks[id];
  return `
    <label class="check-item ${checked ? 'done' : ''}">
      <input type="checkbox" data-check-id="${escapeHtml(id)}" ${checked ? 'checked' : ''}>
      <span class="check-text" style="font-size:13.5px">${escapeHtml(text)}</span>
    </label>
  `;
}

function renderSyncSetupStatusOnly() {
  const badge = document.getElementById('parents-sync-badge');
  if (!badge || !appState.syncStore) return;
  const isLive = appState.syncStore.status.mode === 'live';
  badge.className = `badge ${isLive ? 'badge-spruce' : 'badge-gold'}`;
  badge.textContent = isLive ? 'Live Connected' : 'Not Connected (Local Mode)';
}

async function loadCodeGsPreview(panel) {
  const box = panel.querySelector('#codegs-preview');
  const copyBtn = panel.querySelector('#copy-codegs-btn');
  if (!box || !copyBtn) return;

  try {
    const res = await fetch('./google-apps-script/Code.gs', { cache: 'no-store' });
    const code = await res.text();
    box.textContent = code;
    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(code);
        showToast('Code.gs copied to clipboard!');
      } catch {
        showToast('Select and copy Code.gs from the code box.');
      }
    });
  } catch {
    box.textContent = 'Open google-apps-script/Code.gs in the repository to copy.';
  }
}

function renderPinKeypad(panel) {
  let pinBuffer = '';

  panel.innerHTML = `
    <div class="pin-card">
      <div style="font-size:30px;margin-bottom:6px">🔒</div>
      <h2 style="font-size:24px;margin-bottom:6px">Parents Vault</h2>
      <p class="muted">Enter PIN to unlock road-trip cargo zones, pre-travel checklist, gifts &amp; spoiler-protected plans.</p>

      <div class="pin-dots" id="pin-dots">
        <span class="pin-dot"></span>
        <span class="pin-dot"></span>
        <span class="pin-dot"></span>
      </div>

      <div class="keypad-grid" id="keypad-grid">
        ${['1', '2', '3', '4', '5', '6', '7', '8', '9', 'Clear', '0', '⌫'].map((k) => `
          <button type="button" class="keypad-btn" data-key="${k}">${k}</button>
        `).join('')}
      </div>

      <form id="pin-fallback-form" style="display:flex;gap:8px;justify-content:center;max-width:260px;margin:0 auto">
        <input id="pin-text-input" class="input mono" type="password" inputmode="numeric" maxlength="8" placeholder="Or type PIN" style="text-align:center">
        <button type="submit" class="btn-primary btn-sm">Unlock</button>
      </form>
      <p id="pin-error" class="form-error mt-12" role="alert" hidden></p>
    </div>
  `;

  const dots = panel.querySelectorAll('.pin-dot');
  const errEl = panel.querySelector('#pin-error');
  const textInput = panel.querySelector('#pin-text-input');

  function syncDots() {
    dots.forEach((d, idx) => d.classList.toggle('filled', idx < pinBuffer.length));
    textInput.value = pinBuffer;
  }

  async function tryPin(candidate) {
    errEl.hidden = true;
    try {
      const data = await decryptEncJson('./data/parents.enc.json', candidate);
      appState.parentsData = data;
      renderParentsPanel();
      showToast('Parents Vault unlocked.');
    } catch {
      pinBuffer = '';
      syncDots();
      errEl.textContent = 'Incorrect PIN. Try again.';
      errEl.hidden = false;
    }
  }

  panel.querySelector('#keypad-grid').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-key]');
    if (!btn) return;
    const k = btn.getAttribute('data-key');
    if (k === 'Clear') {
      pinBuffer = '';
      syncDots();
      return;
    }
    if (k === '⌫') {
      pinBuffer = pinBuffer.slice(0, -1);
      syncDots();
      return;
    }
    if (pinBuffer.length < 3) {
      pinBuffer += k;
      syncDots();
      if (pinBuffer.length === 3) {
        tryPin(pinBuffer);
      }
    }
  });

  panel.querySelector('#pin-fallback-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const val = textInput.value.trim();
    if (val) tryPin(val);
  });
}
