(function () {
  var STORAGE_KEY = 'amverge_scout_v1';

  var VALID_SUBJECT_TAGS = {
    right: true,
    'down-right': true,
    down: true,
    'down-left': true,
    left: true,
    'up-left': true,
    up: true,
    'up-right': true,
    still: true,
    unclear: true
  };

  var VALID_INDEX_DETECTIONS = {
    keyframe_detection: true,
    transnetv2_gpu: true,
    single_scene: true
  };

  var DEFAULT_STATE = {
    settings: {
      topK: 24,
      skipEpisodeEdges: false,
      hideSimilarScenes: true,
      hybridTextWeight: 0.5,
      gridCols: 0,
      similarThreshold: 0.90,
      lastIndexDetection: 'keyframe_detection',
      startSubjects: [],
      includeUnclear: false
    },
    openedDatabase: null,
    selectedDatabases: [],
    expandedDatabases: [],
    hiddenVideos: [],
    externalPaths: [],
    unloadedPaths: [],
    displayNames: {},
    heroDismissed: false,
    panelSplitPct: 44
  };

  var _state = null;

  function _log(level, msg) {
    if (typeof dbg === 'function') {
      dbg(level, 'ScoutStore', msg);
    }
  }

  function _isWin() {
    if (typeof window !== 'undefined' && window.FileSystem && typeof window.FileSystem.isWindows === 'function') {
      return window.FileSystem.isWindows();
    }
    return typeof process !== 'undefined' && process.platform === 'win32';
  }

  function _normPath(p) {
    var s = String(p || '').trim();
    if (!s) return '';
    if (_isWin() || /^[a-zA-Z]:[\\/]/.test(s) || /^\\\\/.test(s)) {
      s = s.replace(/\\/g, '/').replace(/\/+$/, '');
      if (/^[a-zA-Z]:$/.test(s)) s += '/';
      return s.toLowerCase();
    }
    if (s.charAt(0) === '/') {
      s = s.replace(/\/+$/, '') || '/';
    } else if (s.length > 1) {
      s = s.replace(/\/+$/, '');
    }
    return s;
  }

  function _samePath(a, b) {
    var na = _normPath(a);
    var nb = _normPath(b);
    return !!na && na === nb;
  }

  function _findPathIndex(arr, target) {
    if (!arr || !arr.length) return -1;
    var nt = _normPath(target);
    if (!nt) return -1;
    for (var i = 0; i < arr.length; i++) {
      if (_normPath(arr[i]) === nt) return i;
    }
    return -1;
  }

  function _dedupPaths(arr) {
    if (!Array.isArray(arr)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var item = arr[i];
      var key = _normPath(item);
      if (!key || seen[key]) continue;
      seen[key] = true;
      out.push(item);
    }
    return out;
  }

  function _clone(obj) {
    try { return JSON.parse(JSON.stringify(obj)); } catch (e) { return obj; }
  }

  function _clampSimilarThreshold(val) {
    if (val === null || val === undefined || val === '' || typeof val === 'boolean') return 0.90;
    var n = Number(val);
    if (!isFinite(n)) return 0.90;
    if (n < 0.50) return 0.50;
    if (n > 0.99) return 0.99;
    return n;
  }

  function _sanitizeIndexDetection(val) {
    return (typeof val === 'string' && VALID_INDEX_DETECTIONS[val]) ? val : 'keyframe_detection';
  }

  function _sanitizeStartSubjects(arr) {
    if (!Array.isArray(arr)) return [];
    var seen = {};
    var out = [];
    for (var i = 0; i < arr.length; i++) {
      var tag = arr[i];
      if (typeof tag === 'string' && VALID_SUBJECT_TAGS[tag] && !seen[tag]) {
        seen[tag] = true;
        out.push(tag);
      }
    }
    return out;
  }

  function _load() {
    var base = _clone(DEFAULT_STATE);
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          if (parsed.settings && typeof parsed.settings === 'object') {
            base.settings.topK = typeof parsed.settings.topK === 'number' ? parsed.settings.topK : 24;
            base.settings.skipEpisodeEdges = !!parsed.settings.skipEpisodeEdges;
            base.settings.hideSimilarScenes = parsed.settings.hideSimilarScenes !== false;
            base.settings.hybridTextWeight = typeof parsed.settings.hybridTextWeight === 'number' ? parsed.settings.hybridTextWeight : 0.5;
            base.settings.gridCols = typeof parsed.settings.gridCols === 'number' ? parsed.settings.gridCols : 0;
            base.settings.similarThreshold = _clampSimilarThreshold(parsed.settings.similarThreshold);
            base.settings.lastIndexDetection = _sanitizeIndexDetection(parsed.settings.lastIndexDetection);
            base.settings.startSubjects = _sanitizeStartSubjects(parsed.settings.startSubjects);
            base.settings.includeUnclear = !!parsed.settings.includeUnclear;
          }
          if (parsed.openedDatabase) base.openedDatabase = parsed.openedDatabase;
          if (Array.isArray(parsed.selectedDatabases)) base.selectedDatabases = _dedupPaths(parsed.selectedDatabases);
          if (Array.isArray(parsed.expandedDatabases)) base.expandedDatabases = _dedupPaths(parsed.expandedDatabases);
          if (Array.isArray(parsed.hiddenVideos)) base.hiddenVideos = _dedupPaths(parsed.hiddenVideos);
          if (Array.isArray(parsed.externalPaths)) base.externalPaths = _dedupPaths(parsed.externalPaths);
          if (Array.isArray(parsed.unloadedPaths)) base.unloadedPaths = _dedupPaths(parsed.unloadedPaths);
          if (parsed.displayNames && typeof parsed.displayNames === 'object') {
            var names = {};
            for (var k in parsed.displayNames) {
              if (parsed.displayNames.hasOwnProperty(k) && parsed.displayNames[k]) {
                var nk = _normPath(k);
                if (nk) names[nk] = parsed.displayNames[k];
              }
            }
            base.displayNames = names;
          }
          if (typeof parsed.heroDismissed === 'boolean') base.heroDismissed = parsed.heroDismissed;
          if (typeof parsed.panelSplitPct === 'number') base.panelSplitPct = parsed.panelSplitPct;
        }
      }
    } catch (e) {
      _log('warn', 'load error: ' + e);
    }
    _state = base;
    return _state;
  }

  function _save() {
    if (!_state) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(_state));
    } catch (e) {
      _log('warn', 'save error: ' + e);
    }
  }

  window.ScoutStore = {
    normPath: _normPath,
    samePath: _samePath,

    get: function () {
      if (!_state) _load();
      return _state;
    },

    save: _save,

    clear: function () {
      _state = _clone(DEFAULT_STATE);
      try {
        localStorage.removeItem(STORAGE_KEY);
      } catch (e) {
        _log('warn', 'clear error: ' + e);
      }
      return _state;
    },

    getSettings: function () {
      return this.get().settings;
    },

    updateSettings: function (patch) {
      var s = this.get();
      if (patch && typeof patch === 'object') {
        for (var k in patch) {
          if (!patch.hasOwnProperty(k)) continue;
          if (k === 'similarThreshold') {
            s.settings.similarThreshold = _clampSimilarThreshold(patch[k]);
          } else if (k === 'lastIndexDetection') {
            s.settings.lastIndexDetection = _sanitizeIndexDetection(patch[k]);
          } else if (k === 'startSubjects') {
            s.settings.startSubjects = _sanitizeStartSubjects(patch[k]);
          } else if (k === 'includeUnclear') {
            s.settings.includeUnclear = !!patch[k];
          } else {
            s.settings[k] = patch[k];
          }
        }
      }
      _save();
      return s.settings;
    },

    toggleSelectedDatabase: function (dbPath) {
      var s = this.get();
      var idx = _findPathIndex(s.selectedDatabases, dbPath);
      if (idx === -1) s.selectedDatabases.push(dbPath);
      else s.selectedDatabases.splice(idx, 1);
      _save();
      return idx === -1;
    },

    isSelectedDatabase: function (dbPath) {
      return _findPathIndex(this.get().selectedDatabases, dbPath) !== -1;
    },

    setSelectedDatabases: function (paths) {
      var s = this.get();
      s.selectedDatabases = _dedupPaths(paths);
      _save();
    },

    toggleExpandedDatabase: function (dbPath) {
      var s = this.get();
      var idx = _findPathIndex(s.expandedDatabases, dbPath);
      if (idx === -1) s.expandedDatabases.push(dbPath);
      else s.expandedDatabases.splice(idx, 1);
      _save();
      return idx === -1;
    },

    isDatabaseExpanded: function (dbPath) {
      return _findPathIndex(this.get().expandedDatabases, dbPath) !== -1;
    },

    toggleHiddenVideo: function (videoPath) {
      var s = this.get();
      var idx = _findPathIndex(s.hiddenVideos, videoPath);
      if (idx === -1) s.hiddenVideos.push(videoPath);
      else s.hiddenVideos.splice(idx, 1);
      _save();
      return idx === -1;
    },

    isVideoHidden: function (videoPath) {
      return _findPathIndex(this.get().hiddenVideos, videoPath) !== -1;
    },

    setVideosHidden: function (videoPaths, hidden) {
      var s = this.get();
      if (!Array.isArray(videoPaths) || !videoPaths.length) return s.hiddenVideos;
      var shouldHide = !!hidden;
      for (var i = 0; i < videoPaths.length; i++) {
        var vp = videoPaths[i];
        if (!_normPath(vp)) continue;
        if (shouldHide) {
          if (_findPathIndex(s.hiddenVideos, vp) === -1) s.hiddenVideos.push(vp);
        } else {
          var idx;
          while ((idx = _findPathIndex(s.hiddenVideos, vp)) !== -1) {
            s.hiddenVideos.splice(idx, 1);
          }
        }
      }
      _save();
      return s.hiddenVideos;
    },

    setDisplayName: function (dbPath, name) {
      var s = this.get();
      var clean = (name || '').trim();
      var targetNorm = _normPath(dbPath);
      if (!targetNorm) return;
      for (var k in s.displayNames) {
        if (s.displayNames.hasOwnProperty(k) && _samePath(k, dbPath)) {
          delete s.displayNames[k];
        }
      }
      if (clean) s.displayNames[targetNorm] = clean;
      _save();
    },

    getDisplayName: function (db) {
      var s = this.get();
      if (db && db.path) {
        var norm = _normPath(db.path);
        if (s.displayNames[norm]) return s.displayNames[norm];
        if (s.displayNames[db.path]) return s.displayNames[db.path];
        for (var k in s.displayNames) {
          if (s.displayNames.hasOwnProperty(k) && _samePath(k, db.path)) {
            return s.displayNames[k];
          }
        }
      }
      return (db && db.name) || 'Collection';
    },

    addExternalPath: function (dbPath) {
      var s = this.get();
      if (_findPathIndex(s.externalPaths, dbPath) === -1) s.externalPaths.push(dbPath);
      var uIdx = _findPathIndex(s.unloadedPaths, dbPath);
      if (uIdx !== -1) s.unloadedPaths.splice(uIdx, 1);
      _save();
    },

    isPathUnloaded: function (dbPath) {
      return _findPathIndex(this.get().unloadedPaths, dbPath) !== -1;
    },

    unloadPath: function (dbPath) {
      var s = this.get();
      if (_findPathIndex(s.unloadedPaths, dbPath) === -1) s.unloadedPaths.push(dbPath);
      var selIdx = _findPathIndex(s.selectedDatabases, dbPath);
      if (selIdx !== -1) s.selectedDatabases.splice(selIdx, 1);
      var expIdx = _findPathIndex(s.expandedDatabases, dbPath);
      if (expIdx !== -1) s.expandedDatabases.splice(expIdx, 1);
      var extIdx = _findPathIndex(s.externalPaths, dbPath);
      if (extIdx !== -1) s.externalPaths.splice(extIdx, 1);
      _save();
    },

    forgetPath: function (dbPath) {
      var s = this.get();
      var idx;
      while ((idx = _findPathIndex(s.selectedDatabases, dbPath)) !== -1) s.selectedDatabases.splice(idx, 1);
      while ((idx = _findPathIndex(s.expandedDatabases, dbPath)) !== -1) s.expandedDatabases.splice(idx, 1);
      while ((idx = _findPathIndex(s.externalPaths, dbPath)) !== -1) s.externalPaths.splice(idx, 1);
      while ((idx = _findPathIndex(s.unloadedPaths, dbPath)) !== -1) s.unloadedPaths.splice(idx, 1);
      for (var k in s.displayNames) {
        if (s.displayNames.hasOwnProperty(k) && _samePath(k, dbPath)) {
          delete s.displayNames[k];
        }
      }
      if (s.openedDatabase && _samePath(s.openedDatabase, dbPath)) {
        s.openedDatabase = null;
      }
      _save();
    },

    restorePath: function (dbPath) {
      var s = this.get();
      var changed = false;
      var idx;
      while ((idx = _findPathIndex(s.unloadedPaths, dbPath)) !== -1) {
        s.unloadedPaths.splice(idx, 1);
        changed = true;
      }
      if (changed) _save();
      return changed;
    },

    setHeroDismissed: function (val) {
      var s = this.get();
      s.heroDismissed = !!val;
      _save();
    },

    setPanelSplitPct: function (pct) {
      var s = this.get();
      s.panelSplitPct = Math.max(25, Math.min(75, Number(pct) || 44));
      _save();
    }
  };
})();
