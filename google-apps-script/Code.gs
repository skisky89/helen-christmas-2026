/**
 * Family Holiday Hub — Google Sheet Live Sync Backend
 * Deploy as Web App: Execute as "Me", Who has access "Anyone".
 */
const SHARED_TOKEN = 'alpine-family-sync-v1';

const SHEETS = {
  checkins: {
    name: 'CheckIns',
    headers: ['id', 'timestamp', 'name', 'status', 'location', 'eta', 'distance']
  },
  votes: {
    name: 'Votes',
    headers: ['key', 'pollId', 'optionId', 'optionLabel', 'voter', 'timestamp']
  },
  meals: {
    name: 'Meals',
    headers: ['slotId', 'label', 'day', 'claimedBy', 'dish', 'dietaryNotes', 'updatedAt']
  },
  notes: {
    name: 'Notes',
    headers: ['id', 'timestamp', 'author', 'category', 'text']
  }
};

function setupSheets() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  Object.keys(SHEETS).forEach(function (k) {
    ensureSheet_(ss, SHEETS[k].name, SHEETS[k].headers);
  });
}

function ensureSheet_(ss, name, headers) {
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
    sheet.getRange(1, 1, 1, headers.length)
      .setFontWeight('bold')
      .setBackground('#1B3B2F')
      .setFontColor('#FFFFFF');
    sheet.setFrozenRows(1);
  } else if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

function readRows_(sheet, headers) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, headers.length).getValues();
  return values
    .filter(function (row) {
      return row.some(function (cell) {
        return cell !== '' && cell !== null;
      });
    })
    .map(function (row) {
      const obj = {};
      headers.forEach(function (h, i) {
        obj[h] = row[i] instanceof Date ? row[i].toISOString() : String(row[i] || '');
      });
      return obj;
    });
}

function getAllState_() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sCheck = ensureSheet_(ss, SHEETS.checkins.name, SHEETS.checkins.headers);
  const sVotes = ensureSheet_(ss, SHEETS.votes.name, SHEETS.votes.headers);
  const sMeals = ensureSheet_(ss, SHEETS.meals.name, SHEETS.meals.headers);
  const sNotes = ensureSheet_(ss, SHEETS.notes.name, SHEETS.notes.headers);

  return {
    ok: true,
    serverTime: new Date().toISOString(),
    checkins: readRows_(sCheck, SHEETS.checkins.headers),
    votes: readRows_(sVotes, SHEETS.votes.headers),
    meals: readRows_(sMeals, SHEETS.meals.headers),
    notes: readRows_(sNotes, SHEETS.notes.headers)
  };
}

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function doGet(e) {
  const token = (e && e.parameter && e.parameter.token) || '';
  if (token !== SHARED_TOKEN) {
    return jsonOut_({ ok: false, error: 'Unauthorized' });
  }
  return jsonOut_(getAllState_());
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const body = JSON.parse(raw);
    if (!body || body.token !== SHARED_TOKEN) {
      return jsonOut_({ ok: false, error: 'Unauthorized' });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const action = body.action;
    const now = new Date().toISOString();

    if (action === 'checkin') {
      const sheet = ensureSheet_(ss, SHEETS.checkins.name, SHEETS.checkins.headers);
      const id = String(body.id || 'ci-' + Date.now());
      sheet.appendRow([
        id,
        body.timestamp || now,
        String(body.name || '').slice(0, 60),
        String(body.status || 'On the Road').slice(0, 40),
        String(body.location || '').slice(0, 140),
        String(body.eta || '').slice(0, 60),
        String(body.distance || '').slice(0, 40)
      ]);
    } else if (action === 'vote') {
      const sheet = ensureSheet_(ss, SHEETS.votes.name, SHEETS.votes.headers);
      const pollId = String(body.pollId || '');
      const voter = String(body.voter || '').trim();
      const key = pollId + '::' + voter.toLowerCase();
      const rowData = [
        key,
        pollId,
        String(body.optionId || ''),
        String(body.optionLabel || ''),
        voter.slice(0, 60),
        now
      ];
      const existing = findRowByFirstCol_(sheet, key);
      if (existing > 1) {
        sheet.getRange(existing, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
      }
    } else if (action === 'claimMeal') {
      const sheet = ensureSheet_(ss, SHEETS.meals.name, SHEETS.meals.headers);
      const slotId = String(body.slotId || '');
      const rowData = [
        slotId,
        String(body.label || '').slice(0, 120),
        String(body.day || '').slice(0, 40),
        String(body.claimedBy || '').slice(0, 60),
        String(body.dish || '').slice(0, 140),
        String(body.dietaryNotes || '').slice(0, 180),
        now
      ];
      const existing = findRowByFirstCol_(sheet, slotId);
      if (existing > 1) {
        sheet.getRange(existing, 1, 1, rowData.length).setValues([rowData]);
      } else {
        sheet.appendRow(rowData);
      }
    } else if (action === 'addNote') {
      const sheet = ensureSheet_(ss, SHEETS.notes.name, SHEETS.notes.headers);
      const id = String(body.id || 'note-' + Date.now());
      sheet.appendRow([
        id,
        body.timestamp || now,
        String(body.author || '').slice(0, 60),
        String(body.category || 'General').slice(0, 40),
        String(body.text || '').slice(0, 400)
      ]);
    } else if (action === 'deleteNote') {
      const sheet = ensureSheet_(ss, SHEETS.notes.name, SHEETS.notes.headers);
      const row = findRowByFirstCol_(sheet, String(body.id || ''));
      if (row > 1) {
        sheet.deleteRow(row);
      }
    } else {
      return jsonOut_({ ok: false, error: 'Unknown action: ' + action });
    }

    return jsonOut_(getAllState_());
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err && err.message ? err.message : err) });
  } finally {
    try {
      lock.releaseLock();
    } catch (e2) {}
  }
}

function findRowByFirstCol_(sheet, target) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2 || !target) return -1;
  const col = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (let i = 0; i < col.length; i++) {
    if (String(col[i][0]) === target) {
      return i + 2;
    }
  }
  return -1;
}
