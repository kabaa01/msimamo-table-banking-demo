/* ============================================================
   storage.js — localStorage persistence + JSON import/export.
   Everything stays on the member's own device; there is no
   server. That is a deliberate, disclosed limitation of a static
   GitHub Pages demo, not an oversight — see README.
   ============================================================ */
(function (root) {
  'use strict';

  const KEY = 'tablebank.v1.state';

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.members)) {
        throw new Error('Stored data is malformed');
      }
      return parsed;
    } catch (err) {
      console.warn('TBStorage.load: could not read saved data, falling back to seed data.', err);
      return null;
    }
  }

  function save(state) {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      console.error('TBStorage.save failed', err);
      return false;
    }
  }

  function reset() {
    localStorage.removeItem(KEY);
  }

  function exportJSON(state) {
    return JSON.stringify(state, null, 2);
  }

  function importJSON(text) {
    let parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error('That file is not valid JSON.');
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('Unexpected file format.');
    if (!parsed.group || !Array.isArray(parsed.members)) {
      throw new Error('This file does not look like a table banking export (missing group/members).');
    }
    return parsed;
  }

  root.TBStorage = { load: load, save: save, reset: reset, exportJSON: exportJSON, importJSON: importJSON, KEY: KEY };
})(typeof window !== 'undefined' ? window : this);
