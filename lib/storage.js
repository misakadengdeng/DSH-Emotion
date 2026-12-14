import fs from 'node:fs';
import path from 'node:path';
import { DEFAULT_CONFIG, DIMENSIONS, mergeConfig } from './config.js';
import { createInitialState } from './engine.js';

export class EmotionStorage {
  constructor(pluginDir, dataDirOverride) {
    this.dataDir = dataDirOverride || path.join(pluginDir, 'data');
    fs.mkdirSync(this.dataDir, { recursive: true });

    this.configFile = path.join(this.dataDir, 'config.json');
    this.stateFile = path.join(this.dataDir, 'state.json');
    this.metaFile = path.join(this.dataDir, 'cursor.json');
    this.observationsFile = path.join(this.dataDir, 'observations.jsonl');
    this.eventsFile = path.join(this.dataDir, 'events.jsonl');
    this.statesFile = path.join(this.dataDir, 'states.jsonl');
    this.runtimeFile = path.join(this.dataDir, 'runtime.jsonl');
    this.pendingFile = path.join(this.dataDir, 'pending-snapshot.json');
    this.recover();
  }

  loadConfig(initialOverride = {}) {
    try {
      if (fs.existsSync(this.configFile)) {
        const saved = JSON.parse(fs.readFileSync(this.configFile, 'utf8'));
        return mergeConfig(DEFAULT_CONFIG, { ...initialOverride, ...saved });
      }
    } catch {}
    return mergeConfig(DEFAULT_CONFIG, initialOverride);
  }

  writeJsonAtomic(filePath, data) {
    const tmp = filePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(tmp, filePath);
  }

  saveConfig(cfg) {
    this.writeJsonAtomic(this.configFile, cfg);
  }

  loadState() {
    try {
      if (fs.existsSync(this.stateFile)) {
        return JSON.parse(fs.readFileSync(this.stateFile, 'utf8'));
      }
    } catch {}
    return createInitialState();
  }

  saveState(state) {
    this.writeJsonAtomic(this.stateFile, state);
  }

  loadCursors() {
    try {
      if (fs.existsSync(this.metaFile)) {
        return JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
      }
    } catch {}
    return {};
  }

  saveCursors(cursors) {
    this.writeJsonAtomic(this.metaFile, cursors);
  }

  appendJsonl(filePath, records) {
    const list = Array.isArray(records) ? records : [records];
    const lines = list.filter(Boolean).map((r) => JSON.stringify(r)).join('\n');
    if (!lines) return;
    fs.appendFileSync(filePath, lines + '\n', 'utf8');
  }

  readJsonl(filePath, { days = 30, limit = 500 } = {}) {
    if (!fs.existsSync(filePath)) return [];
    const cutoff = days > 0 ? Date.now() - days * 86400000 : 0;
    const raw = fs.readFileSync(filePath, 'utf8').trim();
    if (!raw) return [];
    const lines = raw.split('\n');
    const out = [];
    for (let i = lines.length - 1; i >= 0 && out.length < limit; i--) {
      try {
        const obj = JSON.parse(lines[i]);
        const ts = Date.parse(obj.timestamp || obj.updated_at || '');
        if (cutoff > 0 && Number.isFinite(ts) && ts < cutoff) break;
        out.push(obj);
      } catch {}
    }
    return out.reverse();
  }

  // One writer per plugin instance. Redo only the unfinished suffix after interruption.
  recover() {
    if (!fs.existsSync(this.pendingFile)) return false;
    const tx = JSON.parse(fs.readFileSync(this.pendingFile, 'utf8'));
    if (tx.version !== 1 || !tx.state || !tx.cursors || !Array.isArray(tx.logs)) throw new Error('Invalid pending snapshot');
    for (const { key, start, text } of tx.logs) {
      if (!['statesFile','eventsFile','observationsFile','runtimeFile'].includes(key) ||
          !Number.isSafeInteger(start) || start < 0 || typeof text !== 'string') throw new Error('Invalid pending log');
      const file = this[key];
      const length = (fs.existsSync(file) ? fs.statSync(file).size : 0) - start;
      const data = Buffer.from(text);
      if (length < 0 || length > data.length) throw new Error('History changed outside transaction');
      if (length) {
        const check = Buffer.alloc(length);
        const fd = fs.openSync(file, 'r');
        try {
          if (fs.readSync(fd, check, 0, length, start) !== length ||
              !check.equals(data.subarray(0, length))) throw new Error('History conflict');
        } finally { fs.closeSync(fd); }
      }
      if (length < data.length) fs.appendFileSync(file, data.subarray(length));
    }
    this.saveState(tx.state);
    this.saveCursors(tx.cursors);
    fs.unlinkSync(this.pendingFile);
    return true;
  }

  recordSnapshot(state, observations, runtimeEvents, timelineEvent, cursors = this.loadCursors(), history = true) {
    if (fs.existsSync(this.pendingFile)) throw new Error('Snapshot recovery required');
    const logs = [];
    const add = (key, rows) => {
      if (!rows?.length) return;
      const file = this[key];
      const start = fs.existsSync(file) ? fs.statSync(file).size : 0;
      logs.push({ key, start, text: rows.map(row => JSON.stringify(row)).join('\n') + '\n' });
    };
    if (history) {
      add('statesFile', [{ timestamp: state.updated_at, dimensions: state.dimensions,
        label: state.label, consistency: state.consistency, algorithm_version: state.algorithm_version }]);
      add('observationsFile', observations);
      add('runtimeFile', runtimeEvents);
      if (timelineEvent) add('eventsFile', [timelineEvent]);
    }
    this.writeJsonAtomic(this.pendingFile, { version: 1, state, cursors, logs });
    this.recover();
  }

  getHistory(days = 7) {
    const states = this.readJsonl(this.statesFile, { days, limit: 400 });
    const events = this.readJsonl(this.eventsFile, { days, limit: 150 });
    return { states, events };
  }

  exportData(format = 'jsonl', days = 30) {
    const states = this.readJsonl(this.statesFile, { days, limit: Infinity });
    const events = this.readJsonl(this.eventsFile, { days, limit: Infinity });
    if (format === 'csv') {
      const header = ['timestamp', 'label', ...DIMENSIONS].join(',');
      const rows = states.map((s) => {
        const vals = DIMENSIONS.map((d) => s.dimensions?.[d] ?? '');
        return [s.timestamp, `"${(s.label || '').replace(/"/g, '""')}"`, ...vals].join(',');
      });
      return [header, ...rows].join('\n');
    }
    return JSON.stringify({ exported_at: new Date().toISOString(), days, states, events }, null, 2);
  }

  clearAll(cursors = this.loadCursors()) {
    this.saveCursors(cursors);
    for (const f of [this.observationsFile, this.eventsFile, this.statesFile, this.runtimeFile, this.pendingFile]) {
      if (fs.existsSync(f)) fs.unlinkSync(f);
    }
    const fresh = createInitialState();
    this.saveState(fresh);
    return fresh;
  }
}
