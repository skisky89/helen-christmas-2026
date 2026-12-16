function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderCargoSection(container, vehicleData) {
  const zones = vehicleData?.zones || [];
  if (!zones.length) return;
  let activeZoneId = zones[0].id;

  container.innerHTML = `
    <div class="card">
      <div class="card-title-row">
        <div>
          <h3 class="card-title">🚙 ${escapeHtml(vehicleData.name)} — Cargo &amp; Seating Blueprint</h3>
          <p class="muted" style="margin:2px 0 0">
            ${escapeHtml(vehicleData.cargoBehind3rd)} behind 3rd row • <strong>${escapeHtml(vehicleData.cargo3rdFlat)}</strong> • ${escapeHtml(vehicleData.wheelWellWidth)}
          </p>
        </div>
      </div>
      <p style="font-size:13.5px;margin-bottom:12px"><strong>Seating:</strong> ${escapeHtml(vehicleData.seating)}</p>

      <div class="pill-bar" id="cargo-zone-pills">
        ${zones.map((z, idx) => `
          <button type="button" class="filter-pill ${idx === 0 ? 'active' : ''}" data-zone-select="${escapeHtml(z.id)}">
            ${escapeHtml(z.code)}
          </button>
        `).join('')}
      </div>

      <div class="cargo-layout">
        <div class="cargo-svg-wrap">
          <svg viewBox="0 0 320 500" width="100%" role="img" aria-label="Interactive vehicle cargo zone diagram">
            <!-- Vehicle Shell -->
            <rect x="28" y="16" width="264" height="468" rx="44" fill="#FAF6F0" stroke="#2C221E" stroke-width="3"/>
            <!-- Windshield -->
            <path d="M52 78 Q160 54 268 78 L256 112 Q160 96 64 112 Z" fill="#DDE7EE" stroke="#6A5D54" stroke-width="1.5"/>
            <text x="160" y="46" text-anchor="middle" font-size="11" font-weight="700" fill="#6A5D54">FRONT / HOOD</text>

            <!-- Zone 4: Front Console & Door Pockets -->
            <g class="cargo-zone-hit" data-zone-hit="zone-4">
              <rect x="52" y="118" width="74" height="62" rx="10" fill="#E8ECEF" stroke="#2B5D7C" stroke-width="1.5"/>
              <rect x="194" y="118" width="74" height="62" rx="10" fill="#E8ECEF" stroke="#2B5D7C" stroke-width="1.5"/>
              <rect id="svg-zone-4" x="134" y="118" width="52" height="66" rx="10" fill="rgba(43,93,124,0.22)" stroke="#2B5D7C" stroke-width="2.5"/>
              <text x="160" y="148" text-anchor="middle" font-size="11" font-weight="700" fill="#183A4F">Zone 4</text>
              <text x="160" y="163" text-anchor="middle" font-size="9" fill="#183A4F">Console</text>
            </g>

            <!-- 2nd Row Captain's Chairs + Zone 3 Center Gap -->
            <rect x="50" y="198" width="76" height="68" rx="12" fill="#EFE7DA" stroke="#6A5D54" stroke-width="1.5"/>
            <text x="88" y="230" text-anchor="middle" font-size="10" font-weight="700" fill="#2C221E">3yo 5-Pt</text>
            <text x="88" y="244" text-anchor="middle" font-size="9" fill="#6A5D54">Car Seat</text>

            <rect x="194" y="198" width="76" height="68" rx="12" fill="#EFE7DA" stroke="#6A5D54" stroke-width="1.5"/>
            <text x="232" y="230" text-anchor="middle" font-size="10" font-weight="700" fill="#2C221E">11yo</text>
            <text x="232" y="244" text-anchor="middle" font-size="9" fill="#6A5D54">Captain's</text>

            <g class="cargo-zone-hit" data-zone-hit="zone-3">
              <rect id="svg-zone-3" x="132" y="196" width="56" height="72" rx="10" fill="rgba(200,146,58,0.28)" stroke="#C8923A" stroke-width="2.5"/>
              <text x="160" y="229" text-anchor="middle" font-size="11" font-weight="700" fill="#6B440C">Zone 3</text>
              <text x="160" y="243" text-anchor="middle" font-size="9" fill="#6B440C">Center Gap</text>
            </g>

            <!-- Wheel Well Width Indicator -->
            <line x1="48" y1="280" x2="272" y2="280" stroke="#6A5D54" stroke-dasharray="4 3" stroke-width="1"/>
            <text x="160" y="276" text-anchor="middle" font-size="9" font-weight="600" fill="#6A5D54">~47.6" between wheel wells • 3rd Row Folded Flat</text>

            <!-- Zone 1: Deep Cargo Floor -->
            <g class="cargo-zone-hit" data-zone-hit="zone-1">
              <rect id="svg-zone-1" x="48" y="288" width="224" height="86" rx="12" fill="rgba(27,59,47,0.18)" stroke="#1B3B2F" stroke-width="3"/>
              <text x="160" y="324" text-anchor="middle" font-size="13" font-weight="700" fill="#1B3B2F">Zone 1 — Deep Cargo Floor</text>
              <text x="160" y="342" text-anchor="middle" font-size="10" fill="#1B3B2F">Suitcases (Stowed Gear), Gear Bins, Boot Crate</text>
            </g>

            <!-- Zone 2: Rear / Upper Cargo near Liftgate -->
            <g class="cargo-zone-hit" data-zone-hit="zone-2">
              <rect id="svg-zone-2" x="48" y="382" width="224" height="80" rx="12" fill="rgba(158,42,43,0.18)" stroke="#9E2A2B" stroke-width="3"/>
              <text x="160" y="416" text-anchor="middle" font-size="13" font-weight="700" fill="#781D1E">Zone 2 — Upper &amp; Liftgate</text>
              <text x="160" y="434" text-anchor="middle" font-size="10" fill="#781D1E">Load LAST / Unload FIRST • Gifts, Stroller, Tote</text>
            </g>

            <text x="160" y="476" text-anchor="middle" font-size="11" font-weight="700" fill="#6A5D54">REAR LIFTGATE (85.5 cu. ft. total)</text>
          </svg>
        </div>

        <div id="cargo-zone-detail" class="card card-warm"></div>
      </div>
    </div>
  `;

  function updateZoneDetail() {
    const z = zones.find((item) => item.id === activeZoneId) || zones[0];
    const detailEl = container.querySelector('#cargo-zone-detail');

    container.querySelectorAll('[data-zone-select]').forEach((btn) => {
      btn.classList.toggle('active', btn.getAttribute('data-zone-select') === activeZoneId);
    });

    zones.forEach((zoneItem) => {
      const rect = container.querySelector(`#svg-${zoneItem.id}`);
      if (rect) {
        rect.setAttribute('stroke-width', zoneItem.id === activeZoneId ? '4.5' : '2');
      }
    });

    detailEl.innerHTML = `
      <div class="badge-row" style="margin-top:0">
        <span class="badge" style="background:${escapeHtml(z.color)};color:#fff">${escapeHtml(z.code)}</span>
        <span class="badge badge-gold">${escapeHtml(z.loadOrder)}</span>
      </div>
      <h4 style="font-size:17px;margin-bottom:6px">${escapeHtml(z.name)}</h4>
      <p class="muted" style="margin-bottom:10px">${escapeHtml(z.summary)}</p>
      <ul style="margin:0;padding-left:18px;font-size:13.5px;display:flex;flex-direction:column;gap:6px">
        ${z.items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}
      </ul>
    `;
  }

  container.querySelectorAll('[data-zone-select]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeZoneId = btn.getAttribute('data-zone-select');
      updateZoneDetail();
    });
  });

  container.querySelectorAll('[data-zone-hit]').forEach((g) => {
    g.addEventListener('click', () => {
      activeZoneId = g.getAttribute('data-zone-hit');
      updateZoneDetail();
    });
  });

  updateZoneDetail();
}
