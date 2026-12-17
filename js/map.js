let mapInstance = null;
let markersLayer = null;
let currentFilter = 'all';

const CATEGORY_META = {
  cabin: { label: 'Home Base Cabin', color: '#9E2A2B', emoji: '🏡' },
  attraction: { label: 'Attractions & Parks', color: '#1B3B2F', emoji: '🌲' },
  dining: { label: 'Dining & Groceries', color: '#C8923A', emoji: '🥨' },
  drinks: { label: 'Wineries & Breweries', color: '#6B2D5C', emoji: '🍷' },
  medical: { label: 'Urgent Care, ER & Pharmacy', color: '#2B5D7C', emoji: '🏥' }
};

export function buildAllMapPoints(familyData) {
  const points = [];

  points.push({
    id: 'cabin-home-base',
    category: 'cabin',
    name: `${familyData.homeBase.name} (Cabin Base)`,
    subtitle: '5 King BRs • 3 mi from Helen',
    address: familyData.homeBase.address,
    phone: familyData.homeBase.hostPhone,
    note: `Host: ${familyData.homeBase.hostName} • ${familyData.meta.cellNote}`,
    lat: familyData.meta.cabinLat,
    lng: familyData.meta.cabinLng
  });

  for (const attr of familyData.attractions || []) {
    if (typeof attr.lat === 'number' && typeof attr.lng === 'number') {
      points.push({
        id: `attr-${attr.id}`,
        category: 'attraction',
        name: attr.name,
        subtitle: attr.category,
        address: attr.address,
        phone: attr.phone,
        note: `${attr.dec25Status} • ${attr.price}`,
        lat: attr.lat,
        lng: attr.lng
      });
    }
  }

  for (const d of familyData.dining || []) {
    if (typeof d.lat === 'number' && typeof d.lng === 'number') {
      points.push({
        id: `din-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
        category: 'dining',
        name: d.name,
        subtitle: d.type,
        address: d.address,
        phone: d.phone,
        note: d.holidayHours,
        lat: d.lat,
        lng: d.lng
      });
    }
  }

  for (const v of familyData.drinksGuide?.venues || []) {
    if (typeof v.lat === 'number' && typeof v.lng === 'number') {
      points.push({
        id: `drink-${v.id}`,
        category: 'drinks',
        name: v.name,
        subtitle: `${v.kind} • ${v.distance}`,
        address: v.address,
        phone: v.phone,
        note: `${v.dec24Status} • ${v.dec25Status}`,
        lat: v.lat,
        lng: v.lng
      });
    }
  }

  for (const med of familyData.medical || []) {
    if (med.type === 'Emergency') continue;
    points.push({
      id: `med-${med.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
      category: 'medical',
      name: med.name,
      subtitle: med.type,
      address: med.address,
      phone: med.phone,
      note: `${med.hours} — ${med.note}`,
      lat: med.lat,
      lng: med.lng
    });
  }

  return points;
}

export function mapsQueryUrl(point) {
  const query = point.address || `${point.lat},${point.lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderMapPanel(container, familyData) {
  const points = buildAllMapPoints(familyData);

  container.innerHTML = `
    <div class="section-header">
      <div>
        <h2>Interactive Area Map &amp; Offline Directory</h2>
        <p class="section-lead">Tap any pin for directions or phone links. Full directory below works even in valley cell dead zones.</p>
      </div>
      <div style="display:flex;gap:8px;flex-wrap:wrap">
        <button type="button" id="center-cabin-btn" class="btn-secondary btn-sm">🏡 Center on Cabin</button>
        <button type="button" id="fit-all-pins-btn" class="btn-ghost btn-sm">🗺️ Fit All Pins</button>
      </div>
    </div>

    <div class="pill-bar" id="map-filter-pills">
      <button type="button" class="filter-pill active" data-map-cat="all">All Pins (${points.length})</button>
      ${Object.entries(CATEGORY_META).map(([key, meta]) => {
        const count = points.filter((p) => p.category === key).length;
        return `<button type="button" class="filter-pill" data-map-cat="${key}">${meta.emoji} ${meta.label} (${count})</button>`;
      }).join('')}
    </div>

    <div class="map-wrapper">
      <div id="leaflet-map" aria-label="Interactive map of Helen and Sautee Nacoochee attractions"></div>
    </div>

    <div class="grid-3" id="map-directory-grid"></div>
  `;

  const pillsWrap = container.querySelector('#map-filter-pills');
  pillsWrap.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-map-cat]');
    if (!btn) return;
    currentFilter = btn.getAttribute('data-map-cat');
    pillsWrap.querySelectorAll('.filter-pill').forEach((el) => {
      el.classList.toggle('active', el === btn);
    });
    updateMapAndDirectory(container, familyData, points);
  });

  container.querySelector('#center-cabin-btn').addEventListener('click', () => {
    if (mapInstance) {
      mapInstance.setView([familyData.meta.cabinLat, familyData.meta.cabinLng], 13);
    }
  });

  container.querySelector('#fit-all-pins-btn').addEventListener('click', () => {
    if (!mapInstance || typeof window.L === 'undefined') return;
    const filtered = currentFilter === 'all'
      ? points
      : points.filter((p) => p.category === currentFilter);
    if (!filtered.length) return;
    const bounds = window.L.latLngBounds(filtered.map((p) => [p.lat, p.lng]));
    mapInstance.fitBounds(bounds, { padding: [30, 30] });
  });

  updateMapAndDirectory(container, familyData, points);
}

export function ensureMapRendered(container, familyData) {
  const mapEl = container.querySelector('#leaflet-map');
  if (!mapEl || typeof window.L === 'undefined') return;

  if (!mapInstance) {
    mapInstance = window.L.map(mapEl, {
      scrollWheelZoom: false
    }).setView([34.700, -83.720], 11);

    window.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
      attribution: '&copy; OpenStreetMap contributors'
    }).addTo(mapInstance);

    markersLayer = window.L.layerGroup().addTo(mapInstance);
  }

  const points = buildAllMapPoints(familyData);
  updateMapMarkers(points);

  window.setTimeout(() => {
    if (mapInstance) mapInstance.invalidateSize();
  }, 120);
}

function updateMapMarkers(points) {
  if (!markersLayer || typeof window.L === 'undefined') return;
  markersLayer.clearLayers();

  const filtered = currentFilter === 'all'
    ? points
    : points.filter((p) => p.category === currentFilter);

  for (const p of filtered) {
    const meta = CATEGORY_META[p.category] || CATEGORY_META.attraction;
    const icon = window.L.divIcon({
      className: 'custom-pin-wrap',
      html: `<div class="custom-pin" style="background:${meta.color}">${meta.emoji}</div>`,
      iconSize: [28, 28],
      iconAnchor: [14, 14]
    });

    const phoneHtml = p.phone
      ? `<div><a href="tel:${escapeHtml(p.phone)}">📞 ${escapeHtml(p.phone)}</a></div>`
      : '';

    const popupHtml = `
      <div style="min-width:190px;font-family:var(--font-sans);font-size:13px;line-height:1.4">
        <strong style="font-size:14px">${escapeHtml(p.name)}</strong><br>
        <span style="color:#6A5D54">${escapeHtml(p.subtitle)}</span>
        <div style="margin-top:4px">${escapeHtml(p.address)}</div>
        <div style="margin-top:4px;color:#1B3B2F">${escapeHtml(p.note)}</div>
        <div style="margin-top:6px;display:flex;gap:10px;flex-wrap:wrap">
          <a href="${mapsQueryUrl(p)}" target="_blank" rel="noopener">🧭 Open in Google Maps</a>
          ${phoneHtml}
        </div>
      </div>
    `;

    window.L.marker([p.lat, p.lng], { icon }).bindPopup(popupHtml).addTo(markersLayer);
  }
}

function updateMapAndDirectory(container, familyData, points) {
  updateMapMarkers(points);
  const grid = container.querySelector('#map-directory-grid');
  if (!grid) return;

  const filtered = currentFilter === 'all'
    ? points
    : points.filter((p) => p.category === currentFilter);

  grid.innerHTML = filtered.map((p) => {
    const meta = CATEGORY_META[p.category] || CATEGORY_META.attraction;
    return `
      <article class="card">
        <div class="card-title-row">
          <h3 class="card-title">${meta.emoji} ${escapeHtml(p.name)}</h3>
        </div>
        <div class="badge-row">
          <span class="badge">${escapeHtml(p.subtitle)}</span>
        </div>
        <p class="muted">${escapeHtml(p.address)}</p>
        <p style="font-size:13.5px">${escapeHtml(p.note)}</p>
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
          <a class="btn-secondary btn-sm" href="${mapsQueryUrl(p)}" target="_blank" rel="noopener">🧭 Directions</a>
          ${p.phone ? `<a class="btn-ghost btn-sm" href="tel:${escapeHtml(p.phone)}">📞 ${escapeHtml(p.phone)}</a>` : ''}
        </div>
      </article>
    `;
  }).join('');
}
