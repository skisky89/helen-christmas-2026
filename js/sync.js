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

  buildDefaultRoomsMap() {
    const roomsById = new Map();
    for (const r of this.familyData.homeBase?.roomList || []) {
      const roomId = r.id || `room-${r.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      roomsById.set(roomId, {
        roomId,
        name: r.name,
        level: r.level || '',
        accessibilityBadge: r.accessibilityBadge || '',
        highlight: r.highlight || '',
        features: Array.isArray(r.features) ? r.features : [],
        suggestedFor: r.suggestedFor || '',
        claimedBy: '',
        status: 'Open',
        tradeNote: '',
        updatedAt: ''
      });
    }
    return roomsById;
  }

  partitionMealsAndRooms(rawMeals) {
    const mealsById = new Map();
    for (const m of this.familyData.defaultMeals || []) {
      mealsById.set(m.slotId, { ...m });
    }
    const roomsById = this.buildDefaultRoomsMap();

    for (const row of rawMeals || []) {
      const id = String(row.slotId || row.roomId || '');
      if (!id) continue;

      if (id.startsWith('room-')) {
        const base = roomsById.get(id) || {
          roomId: id,
          name: row.label || id,
          level: row.day || '',
          accessibilityBadge: '',
          highlight: '',
          features: [],
          suggestedFor: '',
          claimedBy: '',
          status: 'Open',
          tradeNote: '',
          updatedAt: ''
        };
        roomsById.set(id, {
          ...base,
          claimedBy: row.claimedBy ?? base.claimedBy,
          status: row.status ?? row.dish ?? base.status,
          tradeNote: row.tradeNote ?? row.dietaryNotes ?? base.tradeNote,
          updatedAt: row.updatedAt || base.updatedAt
        });
      } else {
        const base = mealsById.get(id) || {};
        mealsById.set(id, {
          ...base,
          ...row,
          slotId: id,
          label: row.label || base.label || id,
          day: row.day || base.day || ''
        });
      }
    }

    return {
      meals: Array.from(mealsById.values()),
      rooms: Array.from(roomsById.values())
    };
  }

  partitionNotes(rawNotes, useDefaultsIfEmpty) {
    const general = [];
    const roomNotes = [];
    for (const n of rawNotes || []) {
      const cat = String(n.category || '');
      if (cat.startsWith('Room::')) {
        roomNotes.push({
          ...n,
          roomId: n.roomId || cat.slice(6) || 'general'
        });
      } else {
        general.push(n);
      }
    }
    return {
      notes: general.length || !useDefaultsIfEmpty
        ? general
        : [...(this.familyData.defaultNotes || [])],
      roomNotes
    };
  }

  loadInitialState() {
    let cached = null;
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw) cached = JSON.parse(raw);
    } catch {
      cached = null;
    }

    const combinedMealRows = [
      ...(Array.isArray(cached?.meals) ? cached.meals : []),
      ...(Array.isArray(cached?.rooms) ? cached.rooms : [])
    ];
    const { meals, rooms } = this.partitionMealsAndRooms(combinedMealRows);

    const combinedNoteRows = [
      ...(Array.isArray(cached?.notes) ? cached.notes : []),
      ...(Array.isArray(cached?.roomNotes) ? cached.roomNotes : [])
    ];
    const { notes, roomNotes } = this.partitionNotes(combinedNoteRows, true);

    return {
      checkins: Array.isArray(cached?.checkins) ? cached.checkins : [],
      votes: Array.isArray(cached?.votes) ? cached.votes : [],
      meals,
      rooms,
      notes,
      roomNotes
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
    const { meals, rooms } = this.partitionMealsAndRooms(remote.meals || []);
    const { notes, roomNotes } = this.partitionNotes(remote.notes || [], true);

    this.state = {
      checkins: Array.isArray(remote.checkins) ? remote.checkins : [],
      votes: Array.isArray(remote.votes) ? remote.votes : [],
      meals,
      rooms,
      notes,
      roomNotes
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
    } else if (action === 'claimRoom') {
      const idx = this.state.rooms.findIndex((r) => r.roomId === actionPayload.roomId);
      if (idx >= 0) {
        this.state.rooms[idx] = {
          ...this.state.rooms[idx],
          claimedBy: actionPayload.claimedBy,
          status: actionPayload.status,
          tradeNote: actionPayload.tradeNote,
          updatedAt: now
        };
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
    } else if (action === 'addRoomNote') {
      const roomId = actionPayload.roomId || 'general';
      this.state.roomNotes.push({
        id: actionPayload.id,
        timestamp: actionPayload.timestamp || now,
        author: actionPayload.author,
        category: `Room::${roomId}`,
        roomId,
        text: actionPayload.text
      });
    } else if (action === 'deleteRoomNote') {
      this.state.roomNotes = this.state.roomNotes.filter((n) => n.id !== actionPayload.id);
    }

    this.saveCache();
    this.onChange();
  }

  toRemotePayload(actionPayload) {
    const { action } = actionPayload;
    if (action === 'claimRoom') {
      return {
        action: 'claimMeal',
        slotId: actionPayload.roomId,
        label: actionPayload.roomName,
        day: actionPayload.level,
        claimedBy: actionPayload.claimedBy,
        dish: actionPayload.status,
        dietaryNotes: actionPayload.tradeNote
      };
    }
    if (action === 'addRoomNote') {
      return {
        action: 'addNote',
        id: actionPayload.id,
        timestamp: actionPayload.timestamp,
        author: actionPayload.author,
        category: `Room::${actionPayload.roomId || 'general'}`,
        text: actionPayload.text
      };
    }
    if (action === 'deleteRoomNote') {
      return {
        action: 'deleteNote',
        id: actionPayload.id
      };
    }
    return actionPayload;
  }

  async dispatch(actionPayload) {
    this.applyLocalAction(actionPayload);

    if (!this.appsScriptUrl) {
      return { ok: true, localOnly: true };
    }

    try {
      const remotePayload = this.toRemotePayload(actionPayload);
      const res = await fetch(this.appsScriptUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify({
          ...remotePayload,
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
