import { getStoredSyncUrl, saveStoredSyncUrl } from './crypto.js';

const CACHE_KEY = 'hc26_live_cache_v1';

export class FamilySyncStore {
  constructor(familyData, onChange) {
    this.familyData = familyData;
    this.syncToken = familyData.meta.syncToken;
    this.onChange = onChange;
    this.defaultSyncUrl = (familyData.meta.defaultSyncUrl || '').trim();
    this.appsScriptUrl = getStoredSyncUrl() || this.defaultSyncUrl;
    this.pollTimer = null;
    this.status = {
      mode: this.appsScriptUrl ? 'connecting' : 'local',
      lastSyncedAt: null,
      error: null
    };
    this.state = this.loadInitialState();
  }

  loadInitialState() {
    let cached = null;
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) cached = JSON.parse(raw);
    } catch {
      cached = null;
    }

    const mealsById = new Map();
    for (const m of this.familyData.defaultMeals || []) {
      mealsById.set(m.slotId, { ...m });
    }
    if (cached?.meals) {
      for (const m of cached.meals) {
        if (m.slotId && !String(m.slotId).startsWith('room-')) {
          const base = mealsById.get(m.slotId) || {};
          mealsById.set(m.slotId, { ...base, ...m });
        }
      }
    }

    const cachedNotes = Array.isArray(cached?.notes)
      ? cached.notes.filter((n) => !String(n.category || '').startsWith('Room::'))
      : [];

    return {
      checkins: Array.isArray(cached?.checkins) ? cached.checkins : [],
      votes: Array.isArray(cached?.votes) ? cached.votes : [],
      meals: Array.from(mealsById.values()),
      notes: cachedNotes.length
        ? cachedNotes
        : [...(this.familyData.defaultNotes || [])]
    };
  }

  saveCache() {
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(this.state));
    } catch {
      // Ignore storage limits
    }
  }

  mergeRemoteState(remote) {
    const mealsById = new Map();
    for (const m of this.familyData.defaultMeals || []) {
      mealsById.set(m.slotId, { ...m });
    }
    for (const rm of remote.meals || []) {
      if (rm.slotId && !String(rm.slotId).startsWith('room-')) {
        const base = mealsById.get(rm.slotId) || {};
        mealsById.set(rm.slotId, {
          ...base,
          ...rm,
          label: rm.label || base.label || rm.slotId,
          day: rm.day || base.day || ''
        });
      }
    }

    const filteredRemoteNotes = Array.isArray(remote.notes)
      ? remote.notes.filter((n) => !String(n.category || '').startsWith('Room::'))
      : [];
    const remoteNotes = filteredRemoteNotes.length
      ? filteredRemoteNotes
      : [...(this.familyData.defaultNotes || [])];

    this.state = {
      checkins: Array.isArray(remote.checkins) ? remote.checkins : [],
      votes: Array.isArray(remote.votes) ? remote.votes : [],
      meals: Array.from(mealsById.values()),
      notes: remoteNotes
    };
    this.saveCache();
  }

  setAppsScriptUrl(url) {
    this.appsScriptUrl = (url || '').trim();
    saveStoredSyncUrl(this.appsScriptUrl);
    if (!this.appsScriptUrl) {
      this.stopPolling();
      this.status = { mode: 'local', lastSyncedAt: null, error: null };
      this.onChange();
      return Promise.resolve({ ok: true, mode: 'local' });
    }
    this.startPolling();
    return this.syncNow();
  }

  startPolling() {
    this.stopPolling();
    if (!this.appsScriptUrl) return;
    this.pollTimer = window.setInterval(() => {
      if (!document.hidden) {
        this.syncNow();
      }
    }, 45000);
  }

  stopPolling() {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  async syncNow() {
    if (!this.appsScriptUrl) {
      this.status = { mode: 'local', lastSyncedAt: null, error: null };
      this.onChange();
      return { ok: true, mode: 'local' };
    }
    try {
      const sep = this.appsScriptUrl.includes('?') ? '&' : '?';
      const url = `${this.appsScriptUrl}${sep}token=${encodeURIComponent(this.syncToken)}&t=${Date.now()}`;
      const res = await fetch(url, { method: 'GET', cache: 'no-store' });
      const data = await res.json();
      if (!data.ok) {
        throw new Error(data.error || 'Sync rejected');
      }
      this.mergeRemoteState(data);
      this.status = {
        mode: 'live',
        lastSyncedAt: new Date().toISOString(),
        error: null
      };
      this.onChange();
      return { ok: true, mode: 'live' };
    } catch (err) {
      this.status = {
        mode: 'error',
        lastSyncedAt: this.status.lastSyncedAt,
        error: err.message || 'Offline'
      };
      this.onChange();
      return { ok: false, error: this.status.error };
    }
  }

  applyLocalAction(actionPayload) {
    const now = new Date().toISOString();
    const { action } = actionPayload;

    if (action === 'checkin') {
      this.state.checkins.push({
        id: actionPayload.id,
        timestamp: actionPayload.timestamp || now,
        name: actionPayload.name,
        status: actionPayload.status,
        location: actionPayload.location,
        eta: actionPayload.eta || '',
        distance: actionPayload.distance || ''
      });
    } else if (action === 'vote') {
      const key = `${actionPayload.pollId}::${actionPayload.voter.trim().toLowerCase()}`;
      const existingIdx = this.state.votes.findIndex((v) => v.key === key);
      const item = {
        key,
        pollId: actionPayload.pollId,
        optionId: actionPayload.optionId,
        optionLabel: actionPayload.optionLabel,
        voter: actionPayload.voter.trim(),
        timestamp: now
      };
      if (existingIdx >= 0) {
        this.state.votes[existingIdx] = item;
      } else {
        this.state.votes.push(item);
      }
    } else if (action === 'claimMeal') {
      const idx = this.state.meals.findIndex((m) => m.slotId === actionPayload.slotId);
      const updated = {
        slotId: actionPayload.slotId,
        label: actionPayload.label,
        day: actionPayload.day,
        claimedBy: actionPayload.claimedBy,
        dish: actionPayload.dish,
        dietaryNotes: actionPayload.dietaryNotes,
        updatedAt: now
      };
      if (idx >= 0) {
        this.state.meals[idx] = { ...this.state.meals[idx], ...updated };
      } else {
        this.state.meals.push(updated);
      }
    } else if (action === 'addNote') {
      this.state.notes.push({
        id: actionPayload.id,
        timestamp: actionPayload.timestamp || now,
        author: actionPayload.author,
        category: actionPayload.category,
        text: actionPayload.text
      });
    } else if (action === 'deleteNote') {
      this.state.notes = this.state.notes.filter((n) => n.id !== actionPayload.id);
    }

    this.saveCache();
    this.onChange();
  }

  async dispatch(actionPayload) {
    this.applyLocalAction(actionPayload);

    if (!this.appsScriptUrl) {
      return { ok: true, localOnly: true };
    }

    try {
      const res = await fetch(this.appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          ...actionPayload,
          token: this.syncToken
        })
      });
      const data = await res.json();
      if (!data.ok) {
        throw new Error(data.error || 'Sync write failed');
      }
      this.mergeRemoteState(data);
      this.status = {
        mode: 'live',
        lastSyncedAt: new Date().toISOString(),
        error: null
      };
      this.onChange();
      return { ok: true, localOnly: false };
    } catch (err) {
      this.status = {
        mode: 'error',
        lastSyncedAt: this.status.lastSyncedAt,
        error: err.message || 'Network error (saved locally)'
      };
      this.onChange();
      return { ok: false, error: this.status.error };
    }
  }

  buildMagicInviteUrl(passphrase, includeSync = true) {
    const base = `${window.location.origin}${window.location.pathname}`;
    const params = new URLSearchParams();
    if (passphrase) params.set('key', passphrase);
    if (includeSync && this.appsScriptUrl && this.appsScriptUrl !== this.defaultSyncUrl) {
      params.set('sync', this.appsScriptUrl);
    }
    return `${base}#${params.toString()}`;
  }
}
