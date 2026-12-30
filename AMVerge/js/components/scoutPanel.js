(function () {
  var PLACEHOLDERS = [
    'sword fight in the rain...',
    'dramatic sunset close-up...',
    'running through neon city at night...',
    'cherry blossoms falling in slow motion...',
    'character looking up at the sky...'
  ];

  var MAX_PASTE_BYTES = 50 * 1024 * 1024;

  var _databases = [];
  var _videosByDb = {};
  var _backfilledDbs = {};
  var _upgradeAttempted = {};
  var _upgradeQueue = [];
  var _upgrading = false;
  var _upgradeSucceededAny = false;
  var _mode = 'search';
  var _results = [];
  var _flowResults = [];
  var _selectedIds = {};
  var _lastClickedIdx = -1;
  var _lastClickedGrid = null;
  var _flowFrom = null;
  var _addFiles = [];
  var _pendingActionAfterDbPrompt = null;
  var _ctxHit = null;
  var _ctxDbPath = null;
  var _missingHit = null;
  var _renameDbPath = null;
  var _confirmAction = null;
  var _queryImagePath = null;
  var _queryImageIsTemp = false;
  var _pastedTempFiles = [];
  var _createDbCustomPath = null;
  var _packInstalled = true;
  var _initialized = false;
  var _placeholderIdx = 0;
  var _placeholderTimer = null;
  var _searchSeq = 0;
  var _flowSearchSeq = 0;
  var _searchHasRun = false;
  var _autoRerunTimer = null;
  var _indexingDbPath = null;
  var _logoLoading = false;
  var _logoMounted = false;
  var _hoverVideo = null;
  var _hoverTimer = null;
  var _dbFilterQuery = '';
  var _memActionBusy = false;
  var _standbyInFlight = false;
  var _dragDepth = 0;
  var _dropTargetDbEl = null;
  var _pendingDropFiles = null;

  var VIDEO_EXTS = {
    mp4: 1, mkv: 1, mov: 1, avi: 1, webm: 1, m4v: 1, mpg: 1, mpeg: 1,
    ts: 1, m2ts: 1, flv: 1, wmv: 1, ogv: 1, '3gp': 1, vob: 1, rmvb: 1, asf: 1, mxf: 1
  };

  var IMAGE_EXTS = {
    png: 1, jpg: 1, jpeg: 1, webp: 1, bmp: 1, gif: 1
  };

  var DB_EXTS = {
    scoutdb: 1, db: 1, scdb: 1
  };

  var SUBJECT_ARROWS = {
    right: '\u2192',
    'down-right': '\u2198',
    down: '\u2193',
    'down-left': '\u2199',
    left: '\u2190',
    'up-left': '\u2196',
    up: '\u2191',
    'up-right': '\u2197',
    still: '\u2022',
    unclear: '?'
  };

  var LOGO_COLOR_TO_ACCENT = {
    '#7CF2EE': 'ss-logo-light', '#78ECE7': 'ss-logo-light',
    '#4BD1D4': 'ss-logo-base', '#56B7B7': 'ss-logo-mid',
    '#26A4A4': 'ss-logo-dark', '#129B9B': 'ss-logo-deep',
    '#FCC18A': 'ss-logo-white-light', '#F7BA7D': 'ss-logo-white-light',
    '#F5A656': 'ss-logo-white-base', '#FD983F': 'ss-logo-white-base', '#FA8F49': 'ss-logo-white-base',
    '#FB8B39': 'ss-logo-white-mid', '#FB8935': 'ss-logo-white-mid', '#FB7B1E': 'ss-logo-white-mid',
    '#F56E1B': 'ss-logo-white-dark', '#FA6E07': 'ss-logo-white-dark', '#FA6D05': 'ss-logo-white-dark', '#F76610': 'ss-logo-white-dark',
    '#F86306': 'ss-logo-white-deep', '#F45908': 'ss-logo-white-deep'
  };

  function _$(id) { return document.getElementById(id); }

  function _log(level, scope, msg) {
    if (typeof window.dbg === 'function') {
      window.dbg(level, 'Scout:' + scope, String(msg || ''));
    }
  }

  function _logErr(scope, err) {
    _log('error', scope, err && err.message ? err.message : String(err || 'Unknown error'));
  }

  function _toast(msg, type) {
    if (typeof window.showToast === 'function') window.showToast(msg, type || 'info');
  }

  function _normPath(p) {
    if (window.ScoutStore && typeof window.ScoutStore.normPath === 'function') {
      return window.ScoutStore.normPath(p);
    }
    var s = String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
    if (typeof process !== 'undefined' && process.platform === 'win32') {
      s = s.toLowerCase();
    }
    return s;
  }

  function _samePath(a, b) {
    if (window.ScoutStore && typeof window.ScoutStore.samePath === 'function') {
      return window.ScoutStore.samePath(a, b);
    }
    return _normPath(a) === _normPath(b);
  }

  function _hasPath(list, target) {
    if (!list || !list.length) return false;
    for (var i = 0; i < list.length; i++) {
      if (_samePath(list[i], target)) return true;
    }
    return false;
  }

  function _findDbByPath(dbPath) {
    for (var i = 0; i < _databases.length; i++) {
      if (_samePath(_databases[i].path, dbPath)) return _databases[i];
    }
    return null;
  }

  function _basename(p) {
    if (!p) return '';
    return String(p).replace(/\\/g, '/').split('/').pop() || p;
  }

  function _fileStem(p) {
    var base = _basename(p);
    var dot = base.lastIndexOf('.');
    return (dot > 0 ? base.slice(0, dot) : base).toLowerCase();
  }

  function _resolveDbPathsForHit(hit) {
    if (!hit || !hit.database) return [];
    var raw = String(hit.database);
    var exact = _findDbByPath(raw);
    if (exact && exact.path) return [exact.path];

    var targetStem = _fileStem(raw);
    var store = window.ScoutStore ? window.ScoutStore.get() : { selectedDatabases: [] };
    var selected = store.selectedDatabases || [];
    var matched = [];
    var seen = {};
    var i;

    for (i = 0; i < selected.length; i++) {
      if (_fileStem(selected[i]) === targetStem) {
        var nk = _normPath(selected[i]);
        if (!seen[nk]) {
          seen[nk] = true;
          matched.push(selected[i]);
        }
      }
    }
    if (matched.length) return matched;

    for (i = 0; i < _databases.length; i++) {
      var db = _databases[i];
      if (db && db.path && (_fileStem(db.path) === targetStem || (db.name && String(db.name).toLowerCase() === targetStem))) {
        var nk2 = _normPath(db.path);
        if (!seen[nk2]) {
          seen[nk2] = true;
          matched.push(db.path);
        }
      }
    }
    return matched.length ? matched : [raw];
  }

  function _esc(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function _thumbDataUrl(b64) {
    if (!b64 || typeof b64 !== 'string') return '';
    var clean = b64.replace(/\s+/g, '');
    if (!clean || !/^[A-Za-z0-9+/=]+$/.test(clean)) return '';
    var mime = 'image/jpeg';
    if (clean.indexOf('UklGR') === 0) mime = 'image/webp';
    else if (clean.indexOf('iVBOR') === 0) mime = 'image/png';
    return 'data:' + mime + ';base64,' + clean;
  }

  function _safeThumbSrc(url) {
    if (!url || typeof url !== 'string') return '';
    if (/^data:image\/(jpeg|webp|png);base64,[A-Za-z0-9+/=]+$/.test(url)) return url;
    return '';
  }

  function _fileUrl(p) {
    if (!p) return '';
    if (window.FileSystem && typeof window.FileSystem.fileUrl === 'function') {
      return window.FileSystem.fileUrl(p);
    }
    return 'file:///' + String(p).replace(/\\/g, '/').replace(/^\/+/, '');
  }

  function _base64ToBuffer(b64) {
    var fromFn = typeof Buffer !== 'undefined' && typeof Buffer['from'] === 'function' ? Buffer['from'] : null;
    if (fromFn) return fromFn(b64, 'base64');
    return new Buffer(b64, 'base64');
  }

  function _scanVideoFolder(dir, depth, out) {
    if (!window.FileSystem || !window.FileSystem.fs || !window.FileSystem.path || depth > 16) return;
    var fs = window.FileSystem.fs;
    var path = window.FileSystem.path;
    var entries;
    try { entries = fs.readdirSync(dir); } catch (e) { _logErr('scanFolder', e); return; }
    entries.sort(function (a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); });
    for (var i = 0; i < entries.length; i++) {
      var full = path.join(dir, entries[i]);
      var st;
      try { st = fs.statSync(full); } catch (e) { continue; }
      if (st.isDirectory()) {
        _scanVideoFolder(full, depth + 1, out);
      } else {
        var ext = entries[i].split('.').pop().toLowerCase();
        if (VIDEO_EXTS[ext]) out.push(full);
      }
    }
  }

  function _fmtTime(sec) {
    var s = Math.max(0, Number(sec) || 0);
    var m = Math.floor(s / 60);
    var r = Math.floor(s % 60);
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function _getExt(p) {
    var base = _basename(p);
    var dot = base.lastIndexOf('.');
    return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
  }

  function _subjectArrow(s) {
    return SUBJECT_ARROWS[s] || '?';
  }

  function _cameraLabel(c) {
    var s = String(c || '');
    if (s.indexOf('pan-') === 0) return 'pan ' + _subjectArrow(s.slice(4));
    if (s === 'zoom-in') return 'zoom in';
    if (s === 'zoom-out') return 'zoom out';
    return s || 'unclear';
  }

  function _describeMotion(tags) {
    if (!tags || typeof tags !== 'object') return '';
    var subj;
    if (tags.subject === 'still') {
      subj = 'subject still';
    } else if (tags.subject === 'unclear') {
      subj = 'subject unclear';
    } else {
      subj = 'moving ' + tags.subject + (tags.speed ? ', ' + tags.speed : '');
    }
    return subj + ' \u00b7 camera ' + _cameraLabel(tags.camera);
  }

  function _scoreConfidence(score, scoreKind) {
    if (typeof score !== 'number' || isNaN(score)) return null;
    if (scoreKind === 'image') {
      if (score >= 0.88) return { label: 'Very High', tier: 'very_high' };
      if (score >= 0.80) return { label: 'High', tier: 'high' };
      if (score >= 0.72) return { label: 'Good', tier: 'good' };
      if (score >= 0.62) return { label: 'Fair', tier: 'fair' };
      return { label: 'Low', tier: 'low' };
    }
    if (scoreKind === 'hybrid') {
      if (score >= 0.88) return { label: 'Very High', tier: 'very_high' };
      if (score >= 0.80) return { label: 'High', tier: 'high' };
      if (score >= 0.70) return { label: 'Good', tier: 'good' };
      if (score >= 0.57) return { label: 'Fair', tier: 'fair' };
      return { label: 'Low', tier: 'low' };
    }
    if (score >= 0.30) return { label: 'Very High', tier: 'very_high' };
    if (score >= 0.24) return { label: 'High', tier: 'high' };
    if (score >= 0.18) return { label: 'Good', tier: 'good' };
    if (score >= 0.12) return { label: 'Fair', tier: 'fair' };
    return { label: 'Low', tier: 'low' };
  }

  function _formatDuration(startSec, endSec) {
    if (typeof startSec !== 'number' || isNaN(startSec)) return '';
    if (typeof endSec !== 'number' || isNaN(endSec) || endSec <= startSec) return '';
    var diff = endSec - startSec;
    if (diff < 60) return diff.toFixed(1).replace(/\.0$/, '') + 's';
    return _fmtTime(diff);
  }

  function _isDaemonBusy() {
    return !!(_memActionBusy || (window.ScoutHandler && typeof window.ScoutHandler.isBusy === 'function' && window.ScoutHandler.isBusy()));
  }

  function _formatUpgradeSuccessToast(res) {
    var msg = 'Database upgraded to v4.';
    if (res && res.backupPath) {
      msg += ' Backup saved: ' + _basename(res.backupPath);
    }
    return msg;
  }

  function _isInsideRoot(dbPath) {
    if (!dbPath || !window.ScoutHandler || typeof window.ScoutHandler.getRoot !== 'function') return false;
    var root = window.ScoutHandler.getRoot();
    if (!root) return false;
    var nr = _normPath(root);
    var np = _normPath(dbPath);
    return !!nr && np.indexOf(nr + '/') === 0;
  }

  function _scheduleAutoRerun(delayMs) {
    if (_autoRerunTimer) {
      clearTimeout(_autoRerunTimer);
      _autoRerunTimer = null;
    }
    var store = window.ScoutStore.get();
    if (!store.heroDismissed) return;
    var shouldSearch = false;
    var shouldFlow = false;
    if (_mode === 'flow') {
      shouldFlow = !!(_flowFrom && _flowFrom.path);
    } else {
      var inp = _$('scoutSearchInput');
      var hasQuery = !!(inp && inp.value.trim()) || !!_queryImagePath;
      shouldSearch = _searchHasRun && hasQuery;
    }
    if (!shouldSearch && !shouldFlow) return;
    _autoRerunTimer = setTimeout(function () {
      _autoRerunTimer = null;
      if (_mode === 'flow') {
        if (_flowFrom && _flowFrom.path) window.ScoutPanel.runFlowSearch();
      } else {
        var sInp = _$('scoutSearchInput');
        if (_searchHasRun && ((sInp && sInp.value.trim()) || _queryImagePath)) {
          window.ScoutPanel.runSearch();
        }
      }
    }, delayMs || 0);
  }

  function _buildHitTitle(h) {
    var lines = [];
    if (h.videoPath) lines.push(_basename(h.videoPath));
    var sSec = _hitStartSec(h);
    var eSec = _hitEndSec(h);
    var dur = _formatDuration(sSec, eSec);
    lines.push(_fmtTime(sSec) + ' - ' + _fmtTime(eSec) + (dur ? ' (' + dur + ')' : ''));
    if (typeof h.score === 'number' && !isNaN(h.score)) {
      var pct = Math.round(h.score * 100);
      var conf = _scoreConfidence(h.score, h.scoreKind);
      var line = pct + '%' + (conf ? ' (' + conf.label + ')' : '');
      if (h.scoreKind === 'hybrid' && typeof h.textScore === 'number' && typeof h.imageScore === 'number') {
        line += ' [T:' + Math.round(h.textScore * 100) + '% I:' + Math.round(h.imageScore * 100) + '%]';
      }
      lines.push(line);
    }
    if (h.motion && typeof h.motion === 'object') {
      if (h.motion.start) lines.push('Starts: ' + _describeMotion(h.motion.start));
      if (h.motion.end) lines.push('Ends: ' + _describeMotion(h.motion.end));
    }
    return lines.join('\n');
  }

  function _hitId(hit) {
    return 'scout_' + (hit.database || '') + '_' + (hit.videoPath || '') + '_' + (hit.sceneIndex || 0) + '_' + (hit.startMs || 0);
  }

  function _getDevice() {
    var appS = (window.App && window.App.settings) || {};
    return appS.scoutComputeDevice || 'auto';
  }

  function _getQuality() {
    var appS = (window.App && window.App.settings) || {};
    return appS.scoutIndexingQuality || 'balanced';
  }

  function _getHostShort() {
    if (window.App && typeof window.App.getHostShortName === 'function') {
      return window.App.getHostShortName();
    }
    return 'AE';
  }

  function _syncHostLabels() {
    var host = _getHostShort();
    var nodes = document.querySelectorAll('#page-scout [data-scout-host]');
    for (var i = 0; i < nodes.length; i++) {
      nodes[i].textContent = host;
    }
  }

  function _parseAccentRgb() {
    var rootStyle = null;
    try {
      rootStyle = window.getComputedStyle(document.documentElement);
    } catch (e) {}
    if (rootStyle) {
      var rgbRaw = String(rootStyle.getPropertyValue('--accent-rgb') || '').trim();
      var parts = rgbRaw.split(',');
      if (parts.length === 3) {
        var r = parseInt(parts[0], 10);
        var g = parseInt(parts[1], 10);
        var b = parseInt(parts[2], 10);
        if (!isNaN(r) && !isNaN(g) && !isNaN(b)) return [r, g, b];
      }
      var hex = String(rootStyle.getPropertyValue('--accent') || '').trim().replace('#', '');
      if (hex.length === 3) {
        hex = hex.charAt(0) + hex.charAt(0) + hex.charAt(1) + hex.charAt(1) + hex.charAt(2) + hex.charAt(2);
      }
      if (/^[0-9a-f]{6}$/i.test(hex)) {
        return [
          parseInt(hex.slice(0, 2), 16),
          parseInt(hex.slice(2, 4), 16),
          parseInt(hex.slice(4, 6), 16)
        ];
      }
    }
    return [34, 197, 94];
  }

  function _mixRgb(a, b, weightA) {
    var wb = 1 - weightA;
    var r = Math.max(0, Math.min(255, Math.round(a[0] * weightA + b[0] * wb)));
    var g = Math.max(0, Math.min(255, Math.round(a[1] * weightA + b[1] * wb)));
    var bl = Math.max(0, Math.min(255, Math.round(a[2] * weightA + b[2] * wb)));
    return 'rgb(' + r + ', ' + g + ', ' + bl + ')';
  }

  function _syncLogoPalette() {
    var el = _$('scoutHeroLogo');
    if (!el) return;
    var rgb = _parseAccentRgb();
    el.style.setProperty('--ss-logo-light', _mixRgb(rgb, [255, 255, 255], 0.55));
    el.style.setProperty('--ss-logo-base', 'rgb(' + rgb[0] + ', ' + rgb[1] + ', ' + rgb[2] + ')');
    el.style.setProperty('--ss-logo-mid', _mixRgb(rgb, [0, 0, 0], 0.82));
    el.style.setProperty('--ss-logo-dark', _mixRgb(rgb, [0, 0, 0], 0.70));
    el.style.setProperty('--ss-logo-deep', _mixRgb(rgb, [0, 0, 0], 0.60));
  }

  function _toFiniteNumber(val) {
    if (typeof val === 'number') return isFinite(val) ? val : null;
    if (typeof val === 'string' && val.trim() !== '') {
      var n = Number(val);
      return isFinite(n) ? n : null;
    }
    return null;
  }

  function _calcProgressPct(done, total) {
    var d = _toFiniteNumber(done);
    var t = _toFiniteNumber(total);
    if (d === null || t === null || t <= 0) return null;
    if (d < 0) d = 0;
    return Math.max(0, Math.min(100, Math.round((d / t) * 100)));
  }

  function _formatDownloadingModelTitle(pct) {
    return (pct !== null && pct > 0)
      ? ('Downloading AI model (' + pct + '%)...')
      : 'Downloading AI model (~4.5 GB)...';
  }

  function _formatIndexProgressLabel(labelPrefix, p, pct) {
    var stage = p && p.stage ? p.stage : 'indexing';
    if (stage === 'downloading_model') {
      return _formatDownloadingModelTitle(pct);
    }
    if (stage === 'loading_model') {
      return 'Loading AI model...';
    }
    return labelPrefix + stage;
  }

  function _handleSearchProgress(gridId, p) {
    if (!p) return;
    if (p.stage === 'downloading_model') {
      var pct = _calcProgressPct(p.done, p.total);
      if (pct !== null && pct > 0) {
        _showLoadingState(
          gridId,
          _formatDownloadingModelTitle(pct),
          'Fetching SigLIP 2 (~4.5 GB, first time only)',
          pct
        );
      } else {
        _showLoadingState(
          gridId,
          _formatDownloadingModelTitle(null),
          'Fetching SigLIP 2 (first time only)'
        );
      }
    } else if (p.stage === 'loading_model') {
      _showLoadingState(gridId, 'Loading AI model...', 'Warming up SigLIP 2 (once per session)');
    }
  }

  function _showProgress(label, done, total) {
    var wrap = _$('scoutProgressWrap');
    var lbl = _$('scoutProgressLabel');
    var pctEl = _$('scoutProgressPct');
    var fill = _$('scoutProgressFill');
    if (!wrap) return;
    wrap.style.display = '';
    var pctVal = _calcProgressPct(done, total);
    var pct = pctVal !== null ? pctVal : 0;
    if (lbl) lbl.textContent = label;
    if (pctEl) pctEl.textContent = pct + '%';
    if (fill) fill.style.width = pct + '%';
  }

  function _hideProgress() {
    var wrap = _$('scoutProgressWrap');
    if (wrap) wrap.style.display = 'none';
  }

  function _showLoadingState(gridId, title, subtitle, pct) {
    var grid = _$(gridId);
    if (!grid) return;
    var hasPct = typeof pct === 'number' && isFinite(pct) && pct > 0;
    var clampedPct = hasPct ? Math.max(0, Math.min(100, Math.round(pct))) : null;
    var titleText = title || 'Searching...';
    var subText = subtitle || 'Scanning indexed scenes...';
    var card = typeof grid.querySelector === 'function' ? grid.querySelector('.scout-loading-card') : null;
    if (card && typeof card.querySelector === 'function') {
      var titleEl = card.querySelector('.scout-loading-title');
      var subEl = card.querySelector('.scout-loading-sub');
      var fillEl = card.querySelector('.scout-loading-bar-fill');
      if (titleEl && subEl && fillEl) {
        titleEl.textContent = titleText;
        subEl.textContent = subText;
        if (clampedPct !== null) {
          fillEl.style.left = '0';
          fillEl.style.width = clampedPct + '%';
          fillEl.style.animation = 'none';
        } else {
          fillEl.style.left = '';
          fillEl.style.width = '';
          fillEl.style.animation = '';
        }
        return;
      }
    }
    var fillStyle = clampedPct !== null
      ? ' style="left:0;width:' + clampedPct + '%;animation:none"'
      : '';
    grid.innerHTML =
      '<div class="scout-loading-card">' +
      '  <div class="scout-spinner"></div>' +
      '  <div class="scout-loading-title">' + _esc(titleText) + '</div>' +
      '  <div class="scout-loading-sub">' + _esc(subText) + '</div>' +
      '  <div class="scout-loading-bar"><div class="scout-loading-bar-fill"' + fillStyle + '></div></div>' +
      '</div>';
  }

  function _setStatus(msg, isError, isFlow) {
    var el = _$(isFlow ? 'scoutFlowStatusMsg' : 'scoutStatusMsg');
    if (!el) return;
    if (!msg) {
      el.style.display = 'none';
      el.textContent = '';
      el.classList.remove('error');
    } else {
      el.style.display = '';
      el.textContent = msg;
      el.classList.toggle('error', !!isError);
    }
  }

  function _syncHeroState() {
    var store = window.ScoutStore.get();
    var hero = _$('scoutHeroView');
    var active = _$('scoutActiveView');
    if (!hero || !active) return;
    if (store.heroDismissed) {
      hero.style.display = 'none';
      active.style.display = '';
    } else {
      hero.style.display = '';
      active.style.display = 'none';
    }
  }

  function _syncSettingsUI() {
    var store = window.ScoutStore.get();
    var topK = store.settings.topK || 24;
    var chips = document.querySelectorAll('#scoutSettingsPopover .scout-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle('active', Number(chips[i].getAttribute('data-topk')) === topK);
    }
    var custom = _$('scoutTopKCustom');
    if (custom) custom.value = topK;
    var hideChk = _$('scoutHideSimilarChk');
    if (hideChk) hideChk.checked = store.settings.hideSimilarScenes !== false;
    var edgeChk = _$('scoutSkipEdgesChk');
    if (edgeChk) edgeChk.checked = !!store.settings.skipEpisodeEdges;
    var qSel = _$('scoutQualitySelect');
    if (qSel) {
      qSel.value = _getQuality();
      if (window.CustomSelect && typeof window.CustomSelect.syncLabel === 'function') {
        window.CustomSelect.syncLabel(qSel);
      }
    }
    var dSel = _$('scoutDeviceSelect');
    if (dSel) {
      _setDeviceSelectValue(dSel, _getDevice());
    }
  }

  function _setDeviceSelectValue(sel, val) {
    if (!sel) return;
    var target = val || 'auto';
    var found = false;
    for (var i = 0; i < sel.options.length; i++) {
      if (sel.options[i].value === target) {
        found = true;
        break;
      }
    }
    if (!found && target) {
      var opt = document.createElement('option');
      opt.value = target;
      opt.textContent = target;
      opt.setAttribute('data-scout-placeholder', '1');
      sel.appendChild(opt);
    }
    sel.value = target;
    if (window.CustomSelect && typeof window.CustomSelect.syncLabel === 'function') {
      window.CustomSelect.syncLabel(sel);
    }
  }

  function _syncSelectionUI() {
    var count = Object.keys(_selectedIds).length;
    var bar = _$('scoutSelectionBar');
    var lbl = _$('scoutSelCount');
    if (lbl) lbl.textContent = count + ' selected';
    if (bar) bar.style.display = count > 0 ? 'flex' : 'none';
  }

  function _clearSelectionState() {
    _selectedIds = {};
    _lastClickedIdx = -1;
    _lastClickedGrid = null;
    _syncSelectionUI();
    var selectedCards = document.querySelectorAll('#page-scout .clip-wrapper.selected');
    for (var i = 0; i < selectedCards.length; i++) {
      selectedCards[i].classList.remove('selected');
    }
  }

  function _populateGpuDevices() {
    if (!window.ScoutHandler || !window.ScoutHandler.listGpuDevices) return;
    window.ScoutHandler.listGpuDevices(function (err, res) {
      if (err) {
        _logErr('listGpuDevices', err);
        return;
      }
      var devices = (res && res.devices) || [];
      var sel = _$('scoutDeviceSelect');
      if (!sel) return;
      var cur = _getDevice();
      while (sel.options.length > 3) sel.remove(3);
      for (var i = 0; i < devices.length; i++) {
        var d = devices[i];
        var val = d.id || d.device || ('cuda:' + i);
        if (val === 'cpu') continue;
        var opt = document.createElement('option');
        opt.value = val;
        opt.textContent = d.label || ((d.name || val) + (d.backend ? ' (' + d.backend + ')' : ''));
        sel.appendChild(opt);
      }
      _setDeviceSelectValue(sel, cur);
    });
  }

  function _renderDatabases() {
    var list = _$('scoutDbList');
    if (!list) return;
    var store = window.ScoutStore.get();
    var visibleAll = [];
    for (var k = 0; k < _databases.length; k++) {
      if (!_hasPath(store.unloadedPaths, _databases[k].path)) {
        visibleAll.push(_databases[k]);
      }
    }

    var filterWrap = _$('scoutDbFilterWrap');
    var filterClr = _$('scoutDbFilterClear');
    var filterQ = String(_dbFilterQuery || '').toLowerCase().trim();
    if (filterWrap) {
      filterWrap.style.display = (visibleAll.length >= 4 || !!filterQ) ? '' : 'none';
    }
    if (filterClr) {
      filterClr.style.display = filterQ ? 'inline-flex' : 'none';
    }

    if (!visibleAll.length) {
      list.innerHTML = '<div class="scout-empty-hint">No collections yet.<br>Click + to create one.</div>';
      return;
    }

    var visible = [];
    for (var f = 0; f < visibleAll.length; f++) {
      if (!filterQ) {
        visible.push(visibleAll[f]);
      } else {
        var fName = window.ScoutStore.getDisplayName(visibleAll[f]).toLowerCase();
        var rawN = String(visibleAll[f].name || '').toLowerCase();
        var baseN = _basename(visibleAll[f].path).toLowerCase();
        if (fName.indexOf(filterQ) !== -1 || rawN.indexOf(filterQ) !== -1 || baseN.indexOf(filterQ) !== -1) {
          visible.push(visibleAll[f]);
        }
      }
    }

    if (!visible.length) {
      list.innerHTML = '<div class="scout-empty-hint">No collections match filter.</div>';
      return;
    }

    var html = '';
    for (var i = 0; i < visible.length; i++) {
      var db = visible[i];
      var dbKey = _normPath(db.path);
      var isSel = _hasPath(store.selectedDatabases, db.path);
      var isExp = window.ScoutStore && typeof window.ScoutStore.isDatabaseExpanded === 'function'
        ? window.ScoutStore.isDatabaseExpanded(db.path)
        : false;
      var name = window.ScoutStore.getDisplayName(db);
      var needsUpgrade = db.schemaStatus === 'needs_upgrade';
      var unsupported = db.schemaStatus === 'unsupported_newer';
      var pEsc = _esc(db.path);
      var nameEsc = _esc(name);
      var vidCount = _esc(String(Number(db.videoCount) || 0));
      var scnCount = _esc(String(Number(db.sceneCount) || 0));

      html += '<div class="scout-db-item' + (isSel ? ' selected' : '') + (isExp ? ' expanded' : '') + '" data-db-path="' + pEsc + '" data-db-ready="' + (_isDbReady(db) ? '1' : '0') + '">';
      html += '  <div class="scout-db-row">';
      html += '    <label class="custom-checkbox"><input type="checkbox"' + (isSel ? ' checked' : '') + (needsUpgrade || unsupported ? ' disabled' : '') + ' data-action="toggle-db" data-path="' + pEsc + '" aria-label="Select ' + nameEsc + '"><span class="checkmark"></span></label>';
      html += '    <button type="button" class="scout-db-expand-btn" title="' + nameEsc + '" aria-expanded="' + (isExp ? 'true' : 'false') + '" data-action="expand-db" data-path="' + pEsc + '">';
      html += '      <svg class="icon scout-db-caret"><use href="#icon-chevron-right"/></svg>';
      html += '      <span class="scout-db-name">' + nameEsc + '</span>';
      html += '    </button>';
      html += '    <button type="button" class="scout-icon-btn scout-db-more-btn" title="Collection actions" aria-label="Actions for ' + nameEsc + '" data-action="db-menu" data-path="' + pEsc + '"><svg class="icon"><use href="#icon-scout-dots"/></svg></button>';
      html += '  </div>';
      html += '  <div class="scout-db-meta">';
      html += '    <span class="scout-db-meta-counts">' + vidCount + ' vids &middot; ' + scnCount + ' scenes</span>';
      if (needsUpgrade) {
        html += '    <button type="button" class="scout-db-badge-warn" data-action="upgrade-db" data-path="' + pEsc + '">v' + _esc(String(db.schemaVersion || 3)) + ' Upgrade</button>';
      } else if (unsupported) {
        html += '    <span class="scout-db-badge-warn">v' + _esc(String(db.schemaVersion || 5)) + ' Newer DB</span>';
      }
      html += '  </div>';

      if (isExp) {
        var vids = _videosByDb[dbKey];
        html += '  <div class="scout-db-videos">';
        if (!vids) {
          html += '    <div class="scout-empty-hint">Loading videos...</div>';
        } else if (!vids.length) {
          html += '    <div class="scout-empty-hint">No videos indexed</div>';
        } else {
          for (var j = 0; j < vids.length; j++) {
            var v = vids[j];
            var hidden = window.ScoutStore.isVideoHidden(v.filepath);
            var vpEsc = _esc(v.filepath);
            var vnEsc = _esc(v.name || _basename(v.filepath));
            var vidIdEsc = _esc(String(v.id));
            var eyeIcon = hidden ? '#icon-scout-eye-slash' : '#icon-scout-eye';
            var eyeTitle = hidden ? 'Show in search' : 'Hide from search';
            html += '    <div class="scout-video-row' + (hidden ? ' hidden-video' : '') + '">';
            html += '      <span class="scout-video-name" title="' + vpEsc + '">' + vnEsc + '</span>';
            html += '      <button type="button" class="scout-icon-btn" title="' + eyeTitle + '" aria-label="' + eyeTitle + ' ' + vnEsc + '" data-action="hide-video" data-path="' + vpEsc + '"><svg class="icon"><use href="' + eyeIcon + '"/></svg></button>';
            html += '      <button type="button" class="scout-icon-btn" title="Remove video" aria-label="Remove ' + vnEsc + '" data-action="delete-video" data-path="' + pEsc + '" data-vid-id="' + vidIdEsc + '"><svg class="icon"><use href="#icon-x"/></svg></button>';
            html += '    </div>';
          }
        }
        html += '  </div>';
      }
      html += '</div>';
    }
    list.innerHTML = html;
  }

  function _applyGridCols(grid) {
    if (!grid) return;
    var cols = window.ScoutStore.get().settings.gridCols || 0;
    grid.style.gridTemplateColumns = cols > 0 ? ('repeat(' + cols + ', minmax(0, 1fr))') : '';
  }

  function _hitStartSec(h) {
    if (!h) return 0;
    if (typeof h.startSec === 'number') return h.startSec;
    if (typeof h.start_sec === 'number') return h.start_sec;
    if (typeof h.startMs === 'number') return h.startMs / 1000;
    if (typeof h.start_ms === 'number') return h.start_ms / 1000;
    return 0;
  }

  function _hitEndSec(h) {
    if (!h) return 0;
    if (typeof h.endSec === 'number') return h.endSec;
    if (typeof h.end_sec === 'number') return h.end_sec;
    if (typeof h.endMs === 'number') return h.endMs / 1000;
    if (typeof h.end_ms === 'number') return h.end_ms / 1000;
    return 0;
  }

  function _stopHoverPreview() {
    if (_hoverTimer) { clearTimeout(_hoverTimer); _hoverTimer = null; }
    if (_hoverVideo) {
      try {
        _hoverVideo.pause();
        _hoverVideo.removeAttribute('src');
        _hoverVideo.load();
        if (_hoverVideo.parentNode) _hoverVideo.parentNode.removeChild(_hoverVideo);
      } catch (e) {}
      _hoverVideo = null;
    }
  }

  function _startHoverPreview(card, hit) {
    _stopHoverPreview();
    if (!card || !hit || !hit.videoPath) return;
    var startS = _hitStartSec(hit);
    var endS = _hitEndSec(hit);
    var speed = (window.App && window.App.settings && window.App.settings.gridPreviewSpeed)
      ? Number(window.App.settings.gridPreviewSpeed)
      : 1.0;
    if (isNaN(speed) || speed <= 0) speed = 1.0;
    _hoverTimer = setTimeout(function () {
      if (!card.parentNode) return;
      var v = document.createElement('video');
      v.className = 'scout-hover-video';
      v.muted = true;
      v.playsInline = true;
      v.preload = 'metadata';
      v.onloadedmetadata = function () {
        try {
          v.playbackRate = speed;
          v.currentTime = startS;
          var p = v.play();
          if (p && typeof p['catch'] === 'function') p['catch'](function () {});
        } catch (e) {}
      };
      v.ontimeupdate = function () {
        if (endS > startS && v.currentTime >= endS) {
          try { v.currentTime = startS; } catch (e) {}
        }
      };
      v.src = _fileUrl(hit.videoPath);
      card.appendChild(v);
      _hoverVideo = v;
    }, 180);
  }

  function _buildHitCardHtml(h, i, containerId) {
    var safeGrid = containerId === 'scoutFlowResultsGrid' ? 'scoutFlowResultsGrid' : 'scoutResultsGrid';
    var id = _hitId(h);
    var sel = !!_selectedIds[id];
    var thumb = _safeThumbSrc(_thumbDataUrl(h.thumbnailB64)) || _safeThumbSrc(h._fallbackThumb);
    var scoreHtml = '';
    if (typeof h.score === 'number') {
      scoreHtml = _esc(Math.round(h.score * 100) + '%');
      if (h.scoreKind === 'hybrid' && typeof h.textScore === 'number' && typeof h.imageScore === 'number') {
        scoreHtml += _esc(' (T:' + Math.round(h.textScore * 100) + ' I:' + Math.round(h.imageScore * 100) + ')');
      }
    }
    var timeLbl = _fmtTime(_hitStartSec(h)) + ' - ' + _fmtTime(_hitEndSec(h));
    var showTime = !(window.App && window.App.settings && window.App.settings.showClipTimestamps === false);
    var titleEsc = _esc(_buildHitTitle(h));

    var html = '<div class="clip-wrapper' + (sel ? ' selected' : '') + '" tabindex="0" data-hit-idx="' + i + '" data-grid="' + safeGrid + '" title="' + titleEsc + '"';
    html += ' onclick="ScoutPanel.onHitClick(event, ' + i + ', \'' + safeGrid + '\')"';
    html += ' ondblclick="ScoutPanel.onHitDblClick(event, ' + i + ', \'' + safeGrid + '\')"';
    html += ' onkeydown="ScoutPanel.onHitKeyDown(event, ' + i + ', \'' + safeGrid + '\')"';
    html += ' onmouseenter="ScoutPanel.onHitEnter(this, ' + i + ', \'' + safeGrid + '\')"';
    html += ' onmouseleave="ScoutPanel.onHitLeave()"';
    html += ' oncontextmenu="ScoutPanel.onHitContext(event, ' + i + ', \'' + safeGrid + '\')">';
    if (thumb) {
      html += '  <img class="clip-thumb" src="' + thumb + '" loading="lazy" alt="" draggable="false">';
    } else {
      html += '  <div class="scout-thumb-placeholder" data-fallback-idx="' + i + '"><svg class="icon"><use href="#icon-video"/></svg></div>';
    }
    if (scoreHtml) html += '  <span class="scout-hit-score">' + scoreHtml + '</span>';
    html += '  <div class="clip-overlay"' + (showTime ? '' : ' style="display:none"') + '><span class="clip-time">' + _esc(timeLbl) + '</span></div>';
    html += '  <div class="clip-selection"></div>';
    html += '  <button type="button" class="scout-hit-import-btn" onclick="event.stopPropagation();ScoutPanel.importSingleHit(' + i + ', \'' + safeGrid + '\')" ondblclick="event.stopPropagation()">Import</button>';
    html += '</div>';
    return html;
  }

  function _hydrateMissingThumbnails(grid, hits, startIdx, endIdx, seq, isFlow) {
    if (!grid || !hits || !window.ScoutHandler || !window.ScoutHandler.extractThumbnailMemory) return;
    var missingDbs = {};
    for (var k = startIdx; k < endIdx; k++) {
      var h = hits[k];
      if (!h || h.thumbnailB64 || h._fallbackThumb || h._fallbackRequested) continue;
      h._fallbackRequested = true;
      var resolvedDbs = _resolveDbPathsForHit(h);
      for (var r = 0; r < resolvedDbs.length; r++) {
        missingDbs[_normPath(resolvedDbs[r])] = resolvedDbs[r];
      }
      (function (idx, hit) {
        window.ScoutHandler.extractThumbnailMemory(hit.videoPath, _hitStartSec(hit), function (err, dataUrl) {
          if (err || !dataUrl) return;
          var activeSeq = isFlow ? _flowSearchSeq : _searchSeq;
          if (activeSeq !== seq) return;
          var safe = _safeThumbSrc(dataUrl);
          if (!safe) return;
          hit._fallbackThumb = safe;
          var ph = grid.querySelector('[data-fallback-idx="' + idx + '"]');
          if (ph && ph.parentNode) {
            var img = document.createElement('img');
            img.className = 'clip-thumb';
            img.src = safe;
            img.alt = '';
            img.draggable = false;
            ph.parentNode.replaceChild(img, ph);
          }
        });
      })(k, h);
    }

    if (!window.ScoutHandler.generateThumbnails) return;
    var dbKeys = Object.keys(missingDbs);
    for (var d = 0; d < dbKeys.length; d++) {
      var normKey = dbKeys[d];
      var fullDbPath = missingDbs[normKey];
      if (_backfilledDbs[normKey]) continue;
      if (_indexingDbPath && _samePath(_indexingDbPath, fullDbPath)) continue;
      _backfilledDbs[normKey] = true;
      window.ScoutHandler.generateThumbnails(fullDbPath, { missingOnly: true, trackActive: false }, function (err) {
        if (err) _logErr('backfillThumbs', err);
      });
    }
  }

  function _getScrollContainerForGrid(containerId) {
    return _$(containerId === 'scoutFlowResultsGrid' ? 'scoutFlowResultsScroll' : 'scoutResultsScroll');
  }

  function _renderHitsGrid(hits, containerId, seq) {
    var grid = _$(containerId);
    if (!grid) return;
    var isFlow = containerId === 'scoutFlowResultsGrid';
    var scroller = _getScrollContainerForGrid(containerId);
    if (scroller) scroller.scrollTop = 0;

    if (!hits || !hits.length) {
      grid.innerHTML = '<div class="scout-empty-hint" style="grid-column:1/-1;padding:24px">No matching scenes found.</div>';
      _applyGridCols(grid);
      return;
    }

    var INITIAL_BATCH = 60;
    var rendered = Math.min(hits.length, INITIAL_BATCH);
    var html = '';
    for (var i = 0; i < rendered; i++) {
      html += _buildHitCardHtml(hits[i], i, containerId);
    }
    grid.innerHTML = html;
    _applyGridCols(grid);

    grid._scoutRendered = rendered;
    grid._scoutHits = hits;
    grid._scoutSeq = seq;
    grid._scoutIsFlow = isFlow;

    var scrollTarget = scroller || grid;
    if (!scrollTarget._scoutScrollBound) {
      scrollTarget._scoutScrollBound = true;
      scrollTarget.addEventListener('scroll', function () {
        var g = _$(containerId);
        if (!g || !g._scoutHits || g._scoutRendered >= g._scoutHits.length) return;
        if (scrollTarget.scrollTop + scrollTarget.clientHeight >= scrollTarget.scrollHeight - 240) {
          var prevEnd = g._scoutRendered;
          var nextEnd = Math.min(g._scoutHits.length, prevEnd + 40);
          var chunk = '';
          for (var j = prevEnd; j < nextEnd; j++) {
            chunk += _buildHitCardHtml(g._scoutHits[j], j, containerId);
          }
          g.insertAdjacentHTML('beforeend', chunk);
          g._scoutRendered = nextEnd;
          _hydrateMissingThumbnails(g, g._scoutHits, prevEnd, nextEnd, g._scoutSeq, g._scoutIsFlow);
        }
      });
    }

    _hydrateMissingThumbnails(grid, hits, 0, rendered, seq, isFlow);
  }

  function _getHitsForGrid(gridId) {
    return gridId === 'scoutFlowResultsGrid' ? _flowResults : _results;
  }

  function _openMissingModalForHit(hit) {
    _missingHit = hit;
    var mp = _$('scoutMissingFilePath');
    if (mp) mp.textContent = hit.videoPath || '';
    var modal = _$('scoutMissingFileModal');
    if (modal) modal.style.display = 'flex';
  }

  function _importHitsToNLE(hitsList, mode) {
    if (!hitsList || !hitsList.length) return;
    if (!window.__adobe_cep__ || !window.__adobe_cep__.evalScript) {
      _toast('Host bridge unavailable outside After Effects / Premiere.', 'error');
      return;
    }

    if (window.FileSystem && typeof window.FileSystem.fileExists === 'function') {
      var missing = [];
      for (var m = 0; m < hitsList.length; m++) {
        if (!hitsList[m].videoPath || !window.FileSystem.fileExists(hitsList[m].videoPath)) {
          missing.push(hitsList[m]);
        }
      }
      if (missing.length > 0) {
        if (hitsList.length > 1) {
          _toast(missing.length + ' of ' + hitsList.length + ' selected clip(s) missing on disk: ' + _basename(missing[0].videoPath), 'error');
        }
        _openMissingModalForHit(missing[0]);
        return;
      }
    }

    var autoScale = (window.App && window.App.settings && window.App.settings.autoScale !== false);
    var clips = [];
    for (var i = 0; i < hitsList.length; i++) {
      var h = hitsList[i];
      var sIn = _hitStartSec(h);
      var sOut = _hitEndSec(h);
      var rawName = _basename(h.videoPath).replace(/\.[^.]+$/, '') + '_s' + (h.sceneIndex || 0);
      clips.push({
        filePath: 'amverge_uri:' + encodeURIComponent(h.videoPath),
        layerName: 'amverge_uri:' + encodeURIComponent(rawName),
        sourceIn: sIn,
        sourceDuration: Math.max(0.05, sOut - sIn)
      });
    }

    var payload = JSON.stringify({
      mode: mode || 'playhead',
      autoScale: autoScale,
      clips: clips
    });
    var safeArg = JSON.stringify(payload)
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');

    window.__adobe_cep__.evalScript('importScenesBatchToAE(' + safeArg + ')', function (res) {
      if (!res || res === 'EvalScript error.') {
        _logErr('batchImport', res || 'Empty response from host');
        _toast('Import failed: ' + (res || 'No response from host.'), 'error');
        return;
      }
      var parsed = null;
      try {
        parsed = JSON.parse(res);
      } catch (e) {
        _logErr('batchImport', e);
        _toast('Import failed: invalid host response.', 'error');
        return;
      }
      if (!parsed || parsed.ok === false || parsed.success === false) {
        _toast((parsed && parsed.message) || 'Import failed.', 'error');
        return;
      }
      var count = typeof parsed.imported === 'number' ? parsed.imported : clips.length;
      _toast('Imported ' + count + ' clip' + (count === 1 ? '' : 's') + ' to ' + _getHostShort() + '.', 'success');
    });
  }

  function _isDbReady(db) {
    if (!db) return false;
    var st = db.schemaStatus || db.schema_status || 'ready';
    return st === 'ready';
  }

  function _getReadyVisibleDbs() {
    var store = window.ScoutStore.get();
    var out = [];
    for (var i = 0; i < _databases.length; i++) {
      var db = _databases[i];
      if (_isDbReady(db) && !_hasPath(store.unloadedPaths, db.path)) {
        out.push(db);
      }
    }
    return out;
  }

  function _ensureSelectedDbs(thenFn) {
    var store = window.ScoutStore.get();
    var ready = _getReadyVisibleDbs();
    var active = [];
    for (var i = 0; i < store.selectedDatabases.length; i++) {
      var selPath = store.selectedDatabases[i];
      for (var j = 0; j < ready.length; j++) {
        if (_samePath(ready[j].path, selPath)) {
          active.push(ready[j].path);
          break;
        }
      }
    }
    if (active.length > 0) {
      thenFn(active);
      return;
    }
    if (!ready.length) {
      _toast('Create a collection and index at least one video first.', 'error');
      return;
    }
    _pendingActionAfterDbPrompt = thenFn;
    var list = _$('scoutDbPromptList');
    if (list) {
      var html = '';
      for (var k = 0; k < ready.length; k++) {
        var pEsc = _esc(ready[k].path);
        html += '<label class="scout-pop-check"><span class="custom-checkbox"><input type="checkbox" value="' + pEsc + '" checked><span class="checkmark"></span></span><span>' + _esc(window.ScoutStore.getDisplayName(ready[k])) + '</span></label>';
      }
      list.innerHTML = html;
    }
    var modal = _$('scoutDbPromptModal');
    if (modal) modal.style.display = 'flex';
  }

  function _discardUnfinishedVideos(dbPath, done) {
    if (!dbPath || !window.ScoutHandler || !window.ScoutHandler.listVideos || !window.ScoutHandler.deleteVideo) {
      if (done) done();
      return;
    }
    window.ScoutHandler.listVideos(dbPath, function (err, vids) {
      if (err || !vids || !vids.length) {
        if (done) done();
        return;
      }
      var unfinished = [];
      for (var i = 0; i < vids.length; i++) {
        if (vids[i] && vids[i].status === 'indexing' && vids[i].id != null) {
          unfinished.push(vids[i].id);
        }
      }
      if (!unfinished.length) {
        if (done) done();
        return;
      }
      var idx = 0;
      function nextDel() {
        if (idx >= unfinished.length) {
          if (done) done();
          return;
        }
        window.ScoutHandler.deleteVideo(dbPath, unfinished[idx++], function () {
          nextDel();
        });
      }
      nextDel();
    });
  }

  function _drainUpgradeQueue() {
    if (_upgrading) return;
    if (!_upgradeQueue.length) {
      if (_upgradeSucceededAny) {
        _upgradeSucceededAny = false;
        window.ScoutPanel.refreshDatabases();
      }
      return;
    }
    _upgrading = true;
    var dbPath = _upgradeQueue.shift();
    var appS = (window.App && window.App.settings) || {};
    var backup = appS.scoutBackupBeforeUpgrade !== false;
    window.ScoutHandler.upgradeDatabase(dbPath, backup, function (err) {
      _upgrading = false;
      if (err) {
        _logErr('autoUpgrade', err);
      } else {
        _upgradeSucceededAny = true;
      }
      _drainUpgradeQueue();
    });
  }

  function _enqueueAutoUpgrades(dbs) {
    var appS = (window.App && window.App.settings) || {};
    if (!appS.scoutAutoUpgradeDatabases) return;
    var added = false;
    for (var i = 0; i < dbs.length; i++) {
      var db = dbs[i];
      if (!db || !db.path || db.schemaStatus !== 'needs_upgrade') continue;
      var key = _normPath(db.path);
      if (_upgradeAttempted[key]) continue;
      _upgradeAttempted[key] = true;
      _upgradeQueue.push(db.path);
      added = true;
    }
    if (added) _drainUpgradeQueue();
  }

  function _initSplitter() {
    var splitter = _$('scoutFlowSplitter');
    var topEl = _$('scoutFlowTop');
    var viewEl = _$('scoutFlowView');
    if (!splitter || !topEl || !viewEl) return;
    topEl.style.height = (window.ScoutStore.get().panelSplitPct || 44) + '%';

    splitter.addEventListener('mousedown', function (e) {
      e.preventDefault();
      var rect = viewEl.getBoundingClientRect();
      function onMove(ev) {
        if (!rect.height) return;
        var pct = ((ev.clientY - rect.top) / rect.height) * 100;
        pct = Math.max(25, Math.min(75, pct));
        topEl.style.height = pct + '%';
        window.ScoutStore.setPanelSplitPct(pct);
      }
      function onUp() {
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      }
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  function _mountLogo() {
    var el = _$('scoutHeroLogo');
    if (!el || _logoMounted || _logoLoading) return;
    _logoLoading = true;
    _syncLogoPalette();
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('GET', './assets/Scene_Scout_logo_full.svg', true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) return;
        _logoLoading = false;
        if (xhr.status === 0 || xhr.status === 200) {
          var svg = xhr.responseText || '';
          if (!svg) return;
          svg = svg.replace(/<path\s+fill="#FFFFFF"[^>]*(?:\/>|>\s*<\/path>)/i, '');
          svg = svg.replace(/fill="#FFFFFF"/gi, 'fill="none"');
          svg = svg.replace(/<svg([^>]*?)>/i, function (_m, attrs) {
            var cleaned = attrs
              .replace(/\s(width|height|x|y|enable-background)="[^"]*"/gi, '')
              .replace(/viewBox="[^"]*"/i, 'viewBox="40 300 1145 460"');
            return '<svg' + cleaned + ' class="scene-scout-logo-svg" aria-hidden="true">';
          });
          for (var hex in LOGO_COLOR_TO_ACCENT) {
            if (LOGO_COLOR_TO_ACCENT.hasOwnProperty(hex)) {
              svg = svg.replace(new RegExp('fill="' + hex + '"', 'gi'), 'class="' + LOGO_COLOR_TO_ACCENT[hex] + '"');
            }
          }
          el.innerHTML = svg;
          _logoMounted = true;
          _syncLogoPalette();
        }
      };
      xhr.send(null);
    } catch (e) {
      _logoLoading = false;
      _logErr('mountLogo', e);
    }
  }

  function _cleanupTempPastedImage(filePath) {
    if (!filePath || !window.FileSystem || !window.FileSystem.fs) return;
    try {
      if (window.FileSystem.fs.existsSync(filePath)) {
        window.FileSystem.fs.unlinkSync(filePath);
      }
    } catch (e) {}
  }

  function _cleanupAllPastedTempFiles() {
    for (var i = 0; i < _pastedTempFiles.length; i++) {
      _cleanupTempPastedImage(_pastedTempFiles[i]);
    }
    _pastedTempFiles = [];
  }

  function _prunePasteDir(dir) {
    if (!window.FileSystem || !window.FileSystem.fs || !window.FileSystem.path) return;
    var fs = window.FileSystem.fs;
    var pathMod = window.FileSystem.path;
    var names;
    try { names = fs.readdirSync(dir); } catch (e) { return; }
    var files = [];
    var total = 0;
    for (var i = 0; i < names.length; i++) {
      var full = pathMod.join(dir, names[i]);
      try {
        var st = fs.statSync(full);
        if (st.isFile()) {
          files.push({ path: full, size: st.size, mtime: st.mtime ? st.mtime.getTime() : 0 });
          total += st.size;
        }
      } catch (e) {}
    }
    if (total <= MAX_PASTE_BYTES) return;
    files.sort(function (a, b) { return a.mtime - b.mtime; });
    for (var j = 0; j < files.length && total > MAX_PASTE_BYTES; j++) {
      try {
        fs.unlinkSync(files[j].path);
        total -= files[j].size;
      } catch (e) {}
    }
  }

  function _startPlaceholderTimer() {
    if (_placeholderTimer) return;
    _placeholderTimer = setInterval(function () {
      var page = _$('page-scout');
      if (!page || !page.classList.contains('active')) {
        _stopPlaceholderTimer();
        return;
      }
      _placeholderIdx = (_placeholderIdx + 1) % PLACEHOLDERS.length;
      var inp = _$('scoutSearchInput');
      if (inp) inp.placeholder = PLACEHOLDERS[_placeholderIdx];
    }, 5000);
  }

  function _stopPlaceholderTimer() {
    if (_placeholderTimer) {
      clearInterval(_placeholderTimer);
      _placeholderTimer = null;
    }
  }

  function _hasOpenModal() {
    var ids = [
      'scoutConfirmModal',
      'scoutMissingFileModal',
      'scoutRenameDbModal',
      'scoutDbPromptModal',
      'scoutAddEpisodesModal',
      'scoutCreateDbModal'
    ];
    for (var i = 0; i < ids.length; i++) {
      var el = _$(ids[i]);
      if (el && el.style.display !== 'none') return true;
    }
    return false;
  }

  function _isExternalFileDrag(e) {
    var dt = e && e.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.types && dt.types.length) {
      for (var i = 0; i < dt.types.length; i++) {
        if (dt.types[i] === 'Files' || dt.types[i] === 'text/uri-list') return true;
      }
    }
    return false;
  }

  function _closeTopOpenModal() {
    var modalClosers = [
      ['scoutConfirmModal', 'closeConfirmModal'],
      ['scoutMissingFileModal', 'closeMissingModal'],
      ['scoutRenameDbModal', 'closeRenameModal'],
      ['scoutDbPromptModal', 'closeDbPromptModal'],
      ['scoutAddEpisodesModal', 'closeAddEpisodesModal'],
      ['scoutCreateDbModal', 'closeCreateModal']
    ];
    for (var i = 0; i < modalClosers.length; i++) {
      var el = _$(modalClosers[i][0]);
      if (el && el.style.display !== 'none') {
        window.ScoutPanel[modalClosers[i][1]]();
        return true;
      }
    }
    return false;
  }

  function _bindModalDismiss() {
    var pairs = [
      ['scoutCreateDbModal', 'closeCreateModal'],
      ['scoutAddEpisodesModal', 'closeAddEpisodesModal'],
      ['scoutDbPromptModal', 'closeDbPromptModal'],
      ['scoutMissingFileModal', 'closeMissingModal'],
      ['scoutRenameDbModal', 'closeRenameModal'],
      ['scoutConfirmModal', 'closeConfirmModal']
    ];
    for (var i = 0; i < pairs.length; i++) {
      (function (id, closer) {
        var overlay = _$(id);
        if (!overlay) return;
        overlay.addEventListener('click', function (e) {
          if (e.target === overlay) window.ScoutPanel[closer]();
        });
      })(pairs[i][0], pairs[i][1]);
    }
    var createInp = _$('scoutNewDbName');
    if (createInp) {
      createInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          window.ScoutPanel.confirmCreateDb();
        }
      });
    }
    var renameInp = _$('scoutRenameDbInput');
    if (renameInp) {
      renameInp.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          window.ScoutPanel.confirmRenameDb();
        }
      });
    }
  }

  function _decodeFileUri(uri) {
    var clean = String(uri || '').trim();
    if (!clean || clean.charAt(0) === '#') return '';
    if (clean.indexOf('file://') !== 0) return '';
    var rest = clean.slice(7);
    if (rest.indexOf('localhost/') === 0) rest = rest.slice(9);
    try {
      rest = decodeURIComponent(rest);
    } catch (e) {}
    if (/^\/[A-Za-z]:\//.test(rest)) {
      rest = rest.slice(1).replace(/\//g, '\\');
    }
    return rest;
  }

  function _extractDroppedPaths(dt) {
    var paths = [];
    var seen = {};
    var imageBlob = null;
    if (!dt) return { paths: paths, imageBlob: null };

    if (dt.files && dt.files.length) {
      for (var i = 0; i < dt.files.length; i++) {
        var f = dt.files[i];
        if (!f) continue;
        if (f.path) {
          var nk = _normPath(f.path);
          if (nk && !seen[nk]) {
            seen[nk] = true;
            paths.push(f.path);
          }
        } else if (!imageBlob && f.type && f.type.indexOf('image/') === 0) {
          imageBlob = f;
        }
      }
    }

    if (!paths.length && typeof dt.getData === 'function') {
      var rawUri = '';
      try { rawUri = dt.getData('text/uri-list') || ''; } catch (e1) {}
      if (!rawUri) {
        try { rawUri = dt.getData('text/plain') || ''; } catch (e2) {}
      }
      if (rawUri) {
        var lines = rawUri.split(/\r?\n/);
        for (var j = 0; j < lines.length; j++) {
          var decoded = _decodeFileUri(lines[j]);
          if (decoded) {
            var dk = _normPath(decoded);
            if (dk && !seen[dk]) {
              seen[dk] = true;
              paths.push(decoded);
            }
          }
        }
      }
    }

    return { paths: paths, imageBlob: imageBlob };
  }

  function _findDropDbRow(target) {
    var el = target;
    while (el && el !== document.body) {
      if (el.classList && el.classList.contains('scout-db-item') && el.getAttribute('data-db-path') && el.getAttribute('data-db-ready') === '1') {
        return el;
      }
      el = el.parentNode;
    }
    return null;
  }

  function _clearDragFeedback() {
    if (_dropTargetDbEl) {
      _dropTargetDbEl.classList.remove('is-drop-target');
      _dropTargetDbEl = null;
    }
    var overlay = _$('scoutDropOverlay');
    if (overlay) overlay.style.display = 'none';
  }

  function _detectDragHint(e) {
    var dt = e && e.dataTransfer;
    var hasDb = false;
    var hasImg = false;
    if (dt && dt.files && dt.files.length) {
      for (var i = 0; i < dt.files.length; i++) {
        var f = dt.files[i];
        var ext = f && f.name ? _getExt(f.name) : '';
        if (DB_EXTS[ext]) hasDb = true;
        else if (IMAGE_EXTS[ext] || (f && f.type && f.type.indexOf('image/') === 0)) hasImg = true;
      }
    } else if (dt && dt.items && dt.items.length) {
      for (var j = 0; j < dt.items.length; j++) {
        var it = dt.items[j];
        if (it && it.type && it.type.indexOf('image/') === 0) hasImg = true;
      }
    }
    if (hasDb) return 'Drop .scoutdb to open';
    var store = window.ScoutStore.get();
    if (hasImg && (!store.heroDismissed || _mode === 'search')) return 'Drop image to search';
    if (store.heroDismissed && _mode === 'flow') return 'Drop clip to match';
    return 'Drop videos to index';
  }

  function _updateDragFeedback(e) {
    var row = _findDropDbRow(e && e.target);
    if (_dropTargetDbEl && _dropTargetDbEl !== row) {
      _dropTargetDbEl.classList.remove('is-drop-target');
      _dropTargetDbEl = null;
    }
    var overlay = _$('scoutDropOverlay');
    var lbl = _$('scoutDropLabel');
    if (row) {
      _dropTargetDbEl = row;
      row.classList.add('is-drop-target');
      if (overlay) overlay.style.display = 'none';
      return;
    }
    if (lbl) lbl.textContent = _detectDragHint(e);
    if (overlay) overlay.style.display = 'flex';
  }

  function _handleDrop(e, targetRow) {
    var extracted = _extractDroppedPaths(e && e.dataTransfer);
    var paths = extracted.paths;
    if (!paths.length && extracted.imageBlob) {
      window.ScoutPanel._attachPastedImage(extracted.imageBlob);
      return;
    }
    if (!paths.length) return;

    var dbPaths = [];
    var imgPaths = [];
    var videoFiles = [];
    var fsMod = window.FileSystem && window.FileSystem.fs;

    for (var i = 0; i < paths.length; i++) {
      var p = paths[i];
      var isDir = false;
      if (fsMod && typeof fsMod.statSync === 'function') {
        try {
          isDir = fsMod.statSync(p).isDirectory();
        } catch (errStat) {}
      }
      if (isDir) {
        _scanVideoFolder(p, 0, videoFiles);
        continue;
      }
      var ext = _getExt(p);
      if (DB_EXTS[ext]) dbPaths.push(p);
      else if (IMAGE_EXTS[ext]) imgPaths.push(p);
      else if (VIDEO_EXTS[ext]) videoFiles.push(p);
    }

    if (dbPaths.length > 0) {
      window.ScoutPanel.openExistingDbPath(dbPaths[0]);
      return;
    }

    if (targetRow) {
      var targetDb = targetRow.getAttribute('data-db-path');
      if (videoFiles.length > 0) {
        window.ScoutPanel.openAddEpisodesModal(targetDb, videoFiles);
      } else {
        _toast('Drop video files or folders onto a collection to index.', 'info');
      }
      return;
    }

    var store = window.ScoutStore.get();
    if (imgPaths.length > 0 && (!store.heroDismissed || _mode === 'search')) {
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _queryImagePath = imgPaths[0];
      _queryImageIsTemp = false;
      if (!store.heroDismissed) {
        window.ScoutStore.setHeroDismissed(true);
        _syncHeroState();
      }
      window.ScoutPanel.setMode('search');
      window.ScoutPanel._syncRefImgUI();
      _toast('Reference image attached.', 'info');
      return;
    }

    if (store.heroDismissed && _mode === 'flow' && videoFiles.length === 1) {
      window.ScoutPanel.setFlowClip({ path: videoFiles[0], startMs: null, endMs: null });
      return;
    }

    if (videoFiles.length > 0) {
      var ready = _getReadyVisibleDbs();
      if (ready.length > 0) {
        var preferredDb = ready[0].path;
        for (var s = 0; s < store.selectedDatabases.length; s++) {
          for (var r = 0; r < ready.length; r++) {
            if (_samePath(ready[r].path, store.selectedDatabases[s])) {
              preferredDb = ready[r].path;
              break;
            }
          }
          if (preferredDb !== ready[0].path) break;
        }
        window.ScoutPanel.openAddEpisodesModal(preferredDb, videoFiles);
      } else {
        _pendingDropFiles = videoFiles.slice();
        _toast('Create a collection to index ' + videoFiles.length + ' dropped video(s).', 'info');
        window.ScoutPanel.openCreateModal();
      }
      return;
    }

    _toast('Unsupported dropped file type.', 'info');
  }

  window.ScoutPanel = {
    init: function () {
      if (_initialized) return;
      _initialized = true;
      _mountLogo();
      _syncHeroState();
      _syncSettingsUI();
      _syncHostLabels();
      _initSplitter();
      _bindModalDismiss();
      if (window.CustomSelect && typeof window.CustomSelect.enhanceAll === 'function') {
        window.CustomSelect.enhanceAll();
      }

      var sb = _$('scoutSidebar');
      if (sb && window.innerWidth <= 600) {
        sb.classList.add('collapsed');
      }

      var dbList = _$('scoutDbList');
      if (dbList) {
        dbList.addEventListener('change', function (e) {
          var t = e.target;
          if (t && t.getAttribute('data-action') === 'toggle-db') {
            window.ScoutPanel.toggleDbSelect(t.getAttribute('data-path'));
          }
        });
        dbList.addEventListener('click', function (e) {
          var el = e.target;
          while (el && el !== dbList && !el.getAttribute('data-action')) el = el.parentNode;
          if (!el || el === dbList) return;
          var act = el.getAttribute('data-action');
          var p = el.getAttribute('data-path');
          if (act === 'expand-db') window.ScoutPanel.toggleDbExpand(p);
          else if (act === 'db-menu') {
            e.stopPropagation();
            window.ScoutPanel.openDbContextMenu(e, p, el);
          } else if (act === 'upgrade-db') window.ScoutPanel.upgradeDb(p);
          else if (act === 'hide-video') window.ScoutPanel.toggleHideVideo(p);
          else if (act === 'delete-video') window.ScoutPanel.deleteVideo(p, Number(el.getAttribute('data-vid-id')));
        });
        dbList.addEventListener('contextmenu', function (e) {
          var el = e.target;
          while (el && el !== dbList && !el.getAttribute('data-db-path')) el = el.parentNode;
          if (!el || el === dbList) return;
          e.preventDefault();
          window.ScoutPanel.openDbContextMenu(e, el.getAttribute('data-db-path'), null);
        });
      }

      var scoutPage = _$('page-scout');
      if (scoutPage) {
        scoutPage.addEventListener('dragenter', function (e) {
          if (!_isExternalFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (_hasOpenModal()) return;
          _dragDepth++;
          _updateDragFeedback(e);
        });
        scoutPage.addEventListener('dragover', function (e) {
          if (!_isExternalFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          if (_hasOpenModal()) {
            _dragDepth = 0;
            _clearDragFeedback();
            return;
          }
          if (e.dataTransfer) {
            try { e.dataTransfer.dropEffect = 'copy'; } catch (errDt) {}
          }
          _updateDragFeedback(e);
        });
        scoutPage.addEventListener('dragleave', function (e) {
          if (_dragDepth <= 0) return;
          e.preventDefault();
          e.stopPropagation();
          _dragDepth = Math.max(0, _dragDepth - 1);
          if (_dragDepth === 0) _clearDragFeedback();
        });
        scoutPage.addEventListener('drop', function (e) {
          if (!_isExternalFileDrag(e)) return;
          e.preventDefault();
          e.stopPropagation();
          _dragDepth = 0;
          var targetRow = _findDropDbRow(e.target);
          _clearDragFeedback();
          if (_hasOpenModal()) return;
          _handleDrop(e, targetRow);
        });
        scoutPage.addEventListener('paste', function (e) {
          var cd = e.clipboardData;
          if (!cd || !cd.items) return;
          for (var i = 0; i < cd.items.length; i++) {
            var item = cd.items[i];
            if (item.type && item.type.indexOf('image/') === 0) {
              var blob = item.getAsFile();
              if (blob) {
                e.preventDefault();
                window.ScoutPanel._attachPastedImage(blob);
                break;
              }
            }
          }
        });

        if (typeof MutationObserver === 'function') {
          var pageObs = new MutationObserver(function () {
            if (!scoutPage.classList.contains('active')) {
              window.ScoutPanel.onDeactivate();
            }
          });
          pageObs.observe(scoutPage, { attributes: true, attributeFilter: ['class'] });
        }
      }

      if (typeof MutationObserver === 'function') {
        var themeObs = new MutationObserver(function () {
          _syncLogoPalette();
        });
        themeObs.observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
      }

      var heroInput = _$('scoutHeroInput');
      if (heroInput) {
        heroInput.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') window.ScoutPanel.submitHeroSearch();
        });
      }
      var searchInput = _$('scoutSearchInput');
      if (searchInput) {
        searchInput.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') window.ScoutPanel.runSearch();
        });
        searchInput.addEventListener('input', function () {
          var clearBtn = _$('scoutClearSearchBtn');
          if (clearBtn) clearBtn.style.display = (searchInput.value || _queryImagePath) ? '' : 'none';
          window.ScoutPanel._syncRefImgUI();
        });
      }
      var flowQuery = _$('scoutFlowQueryInput');
      if (flowQuery) {
        flowQuery.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') window.ScoutPanel.runFlowSearch();
        });
      }

      document.addEventListener('click', function (e) {
        var ctx = _$('scoutContextMenu');
        if (ctx && ctx.style.display !== 'none') ctx.style.display = 'none';
        var dbCtx = _$('scoutDbContextMenu');
        if (dbCtx && dbCtx.style.display !== 'none') dbCtx.style.display = 'none';
        var pop = _$('scoutSettingsPopover');
        var btn = _$('scoutSettingsBtn');
        if (pop && pop.style.display !== 'none' && !pop.contains(e.target) && (!btn || !btn.contains(e.target))) {
          pop.style.display = 'none';
        }
      });

      document.addEventListener('keydown', function (e) {
        var page = _$('page-scout');
        if (!page || !page.classList.contains('active')) return;
        if (e.key === 'Escape') {
          if (_closeTopOpenModal()) {
            e.preventDefault();
            return;
          }
          var ctx = _$('scoutContextMenu');
          if (ctx && ctx.style.display !== 'none') {
            ctx.style.display = 'none';
            e.preventDefault();
            return;
          }
          var dbCtx = _$('scoutDbContextMenu');
          if (dbCtx && dbCtx.style.display !== 'none') {
            dbCtx.style.display = 'none';
            e.preventDefault();
            return;
          }
          var pop = _$('scoutSettingsPopover');
          if (pop && pop.style.display !== 'none') {
            pop.style.display = 'none';
            e.preventDefault();
            return;
          }
          var sidebar = _$('scoutSidebar');
          if (sidebar && window.innerWidth <= 600 && !sidebar.classList.contains('collapsed')) {
            sidebar.classList.add('collapsed');
            e.preventDefault();
            return;
          }
          if (Object.keys(_selectedIds).length > 0) {
            _clearSelectionState();
            e.preventDefault();
            return;
          }
          return;
        }
        var tag = (e.target && e.target.tagName || '').toLowerCase();
        var inInput = tag === 'input' || tag === 'textarea' || tag === 'select';
        if ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'a' && !inInput && !_hasOpenModal()) {
          var store = window.ScoutStore.get();
          if (store.heroDismissed) {
            var activeGridId = _mode === 'flow' ? 'scoutFlowResultsGrid' : 'scoutResultsGrid';
            var activeHits = _getHitsForGrid(activeGridId);
            if (activeHits && activeHits.length) {
              e.preventDefault();
              for (var ai = 0; ai < activeHits.length; ai++) {
                _selectedIds[_hitId(activeHits[ai])] = activeHits[ai];
              }
              var activeGrid = _$(activeGridId);
              if (activeGrid) {
                var cards = activeGrid.querySelectorAll('.clip-wrapper');
                for (var ci = 0; ci < cards.length; ci++) {
                  cards[ci].classList.add('selected');
                }
              }
              _syncSelectionUI();
            }
          }
          return;
        }
        if ((e.key === '/' && !inInput) || ((e.ctrlKey || e.metaKey) && String(e.key || '').toLowerCase() === 'f')) {
          var sInp = _$('scoutSearchInput');
          if (sInp) {
            e.preventDefault();
            window.ScoutPanel.enterMode('search');
            sInp.focus();
            sInp.select();
          }
        } else if (e.key === 'Enter' && !inInput) {
          var selKeys = Object.keys(_selectedIds);
          if (selKeys.length > 0) {
            e.preventDefault();
            var list = [];
            for (var k = 0; k < selKeys.length; k++) list.push(_selectedIds[selKeys[k]]);
            _importHitsToNLE(list, e.shiftKey ? 'span_selected' : 'playhead');
          }
        }
      });

      var scrollIds = ['scoutResultsScroll', 'scoutFlowResultsScroll'];
      for (var s = 0; s < scrollIds.length; s++) {
        (function (sid) {
          var sc = _$(sid);
          if (!sc) return;
          sc.addEventListener('wheel', function (e) {
            if (!e.ctrlKey) return;
            e.preventDefault();
            var cur = window.ScoutStore.get().settings.gridCols || 3;
            var next = e.deltaY > 0 ? Math.min(8, cur + 1) : Math.max(1, cur - 1);
            window.ScoutStore.updateSettings({ gridCols: next });
            _applyGridCols(_$('scoutResultsGrid'));
            _applyGridCols(_$('scoutFlowResultsGrid'));
          });
        })(scrollIds[s]);
      }

      window.addEventListener('beforeunload', _cleanupAllPastedTempFiles);

      this.syncVisibility();
    },

    onActivate: function () {
      this.init();
      _syncHeroState();
      _syncLogoPalette();
      _syncHostLabels();
      _startPlaceholderTimer();
      this.refreshPackStatus();
      this.refreshDatabases();
      _populateGpuDevices();
      _syncSettingsUI();
    },

    onDeactivate: function () {
      _stopHoverPreview();
      _stopPlaceholderTimer();
      _dragDepth = 0;
      _clearDragFeedback();
      var fv = _$('scoutFlowVideo');
      if (fv && typeof fv.pause === 'function') {
        try { fv.pause(); } catch (e) {}
      }
      var pop = _$('scoutSettingsPopover');
      if (pop) pop.style.display = 'none';
      var ctx = _$('scoutContextMenu');
      if (ctx) ctx.style.display = 'none';
      var dbCtx = _$('scoutDbContextMenu');
      if (dbCtx) dbCtx.style.display = 'none';
      if (window.ScoutHandler && typeof window.ScoutHandler.standbyModel === 'function' && !_memActionBusy && !_standbyInFlight) {
        var st = typeof window.ScoutHandler.getDaemonState === 'function'
          ? window.ScoutHandler.getDaemonState()
          : null;
        var backend = String((st && st.backend) || '').toLowerCase();
        var busy = typeof window.ScoutHandler.isBusy === 'function' && window.ScoutHandler.isBusy();
        if (st && st.running && st.loaded && !st.standby && backend !== 'cpu' && !busy) {
          _standbyInFlight = true;
          window.ScoutHandler.standbyModel(function () {
            _standbyInFlight = false;
          });
        }
      }
    },

    onAutoUpgradeEnabled: function () {
      _upgradeAttempted = {};
      _enqueueAutoUpgrades(_databases);
    },

    syncVisibility: function () {
      var appS = (window.App && window.App.settings) || {};
      var enabled = appS.sceneScoutEnabled !== false;
      var btn = _$('sidebarScoutBtn');
      if (btn) btn.style.display = enabled ? '' : 'none';
      var chk = _$('settingsEnableScout');
      if (chk) chk.checked = enabled;
      if (!enabled) _stopPlaceholderTimer();
    },

    resetState: function () {
      _searchSeq++;
      _flowSearchSeq++;
      if (_autoRerunTimer) {
        clearTimeout(_autoRerunTimer);
        _autoRerunTimer = null;
      }
      _stopHoverPreview();
      _stopPlaceholderTimer();
      _dragDepth = 0;
      _clearDragFeedback();
      _databases = [];
      _videosByDb = {};
      _backfilledDbs = {};
      _upgradeAttempted = {};
      _upgradeQueue = [];
      _upgrading = false;
      _upgradeSucceededAny = false;
      _mode = 'search';
      _results = [];
      _flowResults = [];
      _clearSelectionState();
      _flowFrom = null;
      _addFiles = [];
      _pendingActionAfterDbPrompt = null;
      _ctxHit = null;
      _ctxDbPath = null;
      _missingHit = null;
      _renameDbPath = null;
      _confirmAction = null;
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _cleanupAllPastedTempFiles();
      _queryImagePath = null;
      _queryImageIsTemp = false;
      _createDbCustomPath = null;
      _searchHasRun = false;
      _indexingDbPath = null;
      _dbFilterQuery = '';
      _memActionBusy = false;
      _standbyInFlight = false;
      _pendingDropFiles = null;

      var inp = _$('scoutSearchInput');
      if (inp) inp.value = '';
      var heroInp = _$('scoutHeroInput');
      if (heroInp) heroInp.value = '';
      var flowQ = _$('scoutFlowQueryInput');
      if (flowQ) flowQ.value = '';
      var dbFilter = _$('scoutDbFilterInput');
      if (dbFilter) dbFilter.value = '';
      var searchGrid = _$('scoutResultsGrid');
      if (searchGrid) searchGrid.innerHTML = '';
      var flowGrid = _$('scoutFlowResultsGrid');
      if (flowGrid) flowGrid.innerHTML = '';
      var flowName = _$('scoutFlowClipName');
      if (flowName) {
        flowName.textContent = 'No clip selected';
        flowName.title = '';
      }
      var fv = _$('scoutFlowVideo');
      if (fv) {
        if (typeof fv.pause === 'function') {
          try { fv.pause(); } catch (e) {}
        }
        fv.onloadedmetadata = null;
        fv.ontimeupdate = null;
        if (typeof fv.removeAttribute === 'function') fv.removeAttribute('src');
        if (typeof fv.load === 'function') {
          try { fv.load(); } catch (e2) {}
        }
        fv.style.display = 'none';
      }
      var ph = _$('scoutFlowPlaceholder');
      if (ph) ph.style.display = '';

      var overlayIds = [
        'scoutSettingsPopover',
        'scoutContextMenu',
        'scoutDbContextMenu',
        'scoutConfirmModal',
        'scoutMissingFileModal',
        'scoutRenameDbModal',
        'scoutDbPromptModal',
        'scoutAddEpisodesModal',
        'scoutCreateDbModal'
      ];
      for (var i = 0; i < overlayIds.length; i++) {
        var ov = _$(overlayIds[i]);
        if (ov) ov.style.display = 'none';
      }

      _hideProgress();
      _setStatus('', false, false);
      _setStatus('', false, true);
      this._syncRefImgUI();
      _syncHeroState();
      this.setMode('search');
      _syncSettingsUI();
      _renderDatabases();
    },

    toggleEnabled: function (checked) {
      if (window.App && window.App.settings) {
        window.App.settings.sceneScoutEnabled = !!checked;
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
      this.syncVisibility();
    },

    refreshPackStatus: function () {
      if (!window.ScoutHandler || !window.ScoutHandler.checkPackInstalled) return;
      window.ScoutHandler.checkPackInstalled('scout', function (err, ok) {
        var installed = !err && !!ok;
        _packInstalled = installed;
        var banner = _$('scoutPackBanner');
        if (banner) banner.style.display = installed ? 'none' : '';
        var installBtn = _$('settingsInstallScoutBtn');
        if (installBtn) {
          installBtn.textContent = installed ? 'Installed' : 'Install';
          installBtn.disabled = installed;
        }
      });
    },

    installPack: function (kind) {
      if (!window.AiInstallModal || !window.AiInstallModal.openRuntimeJob) {
        _toast('AI Installer modal unavailable.', 'error');
        return;
      }
      var isMl = kind === 'ml';
      window.AiInstallModal.openRuntimeJob({
        title: isMl ? 'Install TransNetV2 (AI)' : 'Install Scene Scout',
        lede: isMl
          ? 'Install TransNetV2 for AI scene boundary detection.'
          : 'Install Scene Scout (SigLIP 2 + PyTorch + OpenCV) to search your library.',
        downloadText: isMl
          ? '~2.7 GB (TransNetV2 + PyTorch)'
          : '~3.5 GB (SigLIP 2 + PyTorch + OpenCV)',
        note: 'Installed into the shared AMVerge Python environment.',
        job: { extras: [isMl ? 'ml' : 'scout'], gpu: true },
        onFinished: function () {
          window.ScoutPanel.refreshPackStatus();
        }
      });
    },

    refreshDatabases: function () {
      if (!window.ScoutHandler || !window.ScoutHandler.listDatabases) return;
      window.ScoutHandler.listDatabases(function (err, dbs) {
        if (err) {
          var errList = _$('scoutDbList');
          if (errList) errList.innerHTML = '<div class="scout-empty-hint">' + _esc(err.message || 'Failed to load collections') + '</div>';
          return;
        }
        var list = (dbs || []).slice();
        var store = window.ScoutStore.get();
        var known = {};
        for (var i = 0; i < list.length; i++) {
          known[_normPath(list[i].path)] = true;
        }
        var extPaths = [];
        var rawExt = store.externalPaths || [];
        for (var e = 0; e < rawExt.length; e++) {
          var ep = rawExt[e];
          if (ep && !known[_normPath(ep)] && !_hasPath(store.unloadedPaths, ep)) {
            extPaths.push(ep);
          }
        }

        function finishList() {
          _databases = list;
          if (!store.selectedDatabases.length) {
            var firstReady = null;
            for (var f = 0; f < _databases.length; f++) {
              if (_isDbReady(_databases[f]) && !_hasPath(store.unloadedPaths, _databases[f].path)) {
                firstReady = _databases[f];
                break;
              }
            }
            if (firstReady) window.ScoutStore.setSelectedDatabases([firstReady.path]);
          }
          _renderDatabases();
          _enqueueAutoUpgrades(_databases);
          for (var ex = 0; ex < _databases.length; ex++) {
            var exDb = _databases[ex];
            if (!exDb || !exDb.path) continue;
            var exKey = _normPath(exDb.path);
            if (window.ScoutStore && window.ScoutStore.isDatabaseExpanded && window.ScoutStore.isDatabaseExpanded(exDb.path) && !_videosByDb[exKey]) {
              (function (targetPath, targetKey) {
                window.ScoutHandler.listVideos(targetPath, function (vErr, vids) {
                  _videosByDb[targetKey] = vErr ? [] : (vids || []);
                  _renderDatabases();
                });
              })(exDb.path, exKey);
            }
          }
        }

        if (!extPaths.length || !window.ScoutHandler.databaseInfo) {
          finishList();
          return;
        }

        var remaining = extPaths.length;
        for (var x = 0; x < extPaths.length; x++) {
          (function (extPath) {
            window.ScoutHandler.databaseInfo(extPath, function (infoErr, info) {
              if (!infoErr && info && info.path && !known[_normPath(info.path)]) {
                list.push(info);
                known[_normPath(info.path)] = true;
              }
              remaining--;
              if (remaining <= 0) finishList();
            });
          })(extPaths[x]);
        }
      });
    },

    toggleSidebar: function () {
      var sb = _$('scoutSidebar');
      if (sb) sb.classList.toggle('collapsed');
    },

    showHero: function () {
      _stopHoverPreview();
      _clearSelectionState();
      var fv = _$('scoutFlowVideo');
      if (fv && typeof fv.pause === 'function') {
        try { fv.pause(); } catch (e) {}
      }
      window.ScoutStore.setHeroDismissed(false);
      _syncHeroState();
    },

    enterMode: function (mode) {
      var ready = _getReadyVisibleDbs();
      if (!ready.length) {
        _toast('Create a collection and index at least one video first.', 'error');
        return;
      }
      window.ScoutStore.setHeroDismissed(true);
      _syncHeroState();
      this.setMode(mode || 'search');
    },

    setMode: function (mode) {
      var nextMode = mode === 'flow' ? 'flow' : 'search';
      if (nextMode !== _mode) {
        _stopHoverPreview();
        _clearSelectionState();
        if (nextMode !== 'flow') {
          var fv = _$('scoutFlowVideo');
          if (fv && typeof fv.pause === 'function') {
            try { fv.pause(); } catch (e) {}
          }
        }
      }
      _mode = nextMode;
      var sBtn = _$('scoutModeSearchBtn');
      var fBtn = _$('scoutModeFlowBtn');
      var sView = _$('scoutSearchView');
      var fView = _$('scoutFlowView');
      if (sBtn) sBtn.classList.toggle('active', _mode === 'search');
      if (fBtn) fBtn.classList.toggle('active', _mode === 'flow');
      if (sView) sView.style.display = _mode === 'search' ? '' : 'none';
      if (fView) fView.style.display = _mode === 'flow' ? '' : 'none';
    },

    setDbFilter: function (val) {
      _dbFilterQuery = String(val || '');
      var inp = _$('scoutDbFilterInput');
      if (inp && inp.value !== _dbFilterQuery) inp.value = _dbFilterQuery;
      _renderDatabases();
    },

    pickHeroReferenceImage: function () {
      if (!window.FileSystem || !window.FileSystem.openFileDialog) return;
      var file = window.FileSystem.openFileDialog({
        title: 'Select reference image',
        multiple: false,
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
      });
      if (!file) return;
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _queryImagePath = Array.isArray(file) ? file[0] : file;
      _queryImageIsTemp = false;
      var heroInput = _$('scoutHeroInput');
      var searchInput = _$('scoutSearchInput');
      var q = heroInput ? heroInput.value.trim() : '';
      if (searchInput && q) searchInput.value = q;
      window.ScoutStore.setHeroDismissed(true);
      _syncHeroState();
      this.setMode('search');
      this._syncRefImgUI();
      if (_getReadyVisibleDbs().length > 0) {
        this.runSearch();
      } else {
        _toast('Reference image attached.', 'info');
      }
    },

    submitHeroSearch: function () {
      var ready = _getReadyVisibleDbs();
      if (!ready.length) {
        _toast('Create a collection and index at least one video first.', 'error');
        return;
      }
      var heroInput = _$('scoutHeroInput');
      var searchInput = _$('scoutSearchInput');
      var q = heroInput ? heroInput.value.trim() : '';
      if (searchInput) searchInput.value = q;
      this.enterMode('search');
      if (q) this.runSearch();
    },

    _syncRefImgUI: function () {
      var bar = _$('scoutRefImgBar');
      var hybridWrap = _$('scoutHybridWrap');
      var thumb = _$('scoutRefImgThumb');
      var nameEl = _$('scoutRefImgName');
      var slider = _$('scoutHybridSlider');
      var inp = _$('scoutSearchInput');
      var hasText = !!(inp && inp.value.trim());
      if (bar) bar.style.display = _queryImagePath ? 'flex' : 'none';
      if (hybridWrap) hybridWrap.style.display = (_queryImagePath && hasText) ? 'flex' : 'none';
      if (_queryImagePath) {
        if (thumb) thumb.src = _fileUrl(_queryImagePath);
        if (nameEl) nameEl.textContent = _basename(_queryImagePath);
        if (slider) {
          var s = window.ScoutStore.get().settings;
          var weight = (s && typeof s.hybridTextWeight === 'number' && !isNaN(s.hybridTextWeight)) ? s.hybridTextWeight : 0.5;
          slider.value = Math.round(weight * 100);
        }
      } else if (thumb) {
        thumb.removeAttribute('src');
      }
      var clearBtn = _$('scoutClearSearchBtn');
      if (clearBtn) clearBtn.style.display = (hasText || _queryImagePath) ? '' : 'none';
    },

    _attachPastedImage: function (blob) {
      if (!window.FileSystem || !window.FileSystem.fs || !window.FileSystem.path || !window.FileSystem.os) return;
      if (blob && typeof blob.size === 'number' && blob.size > MAX_PASTE_BYTES) {
        _toast('Pasted image exceeds 50 MB limit.', 'error');
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        try {
          var base64 = String(reader.result || '').split(',')[1];
          if (!base64) return;
          var buf = _base64ToBuffer(base64);
          if (buf.length > MAX_PASTE_BYTES) {
            _toast('Pasted image exceeds 50 MB limit.', 'error');
            return;
          }
          var dir = window.FileSystem.path.join(window.FileSystem.os.tmpdir(), 'amverge_scout_query');
          window.FileSystem.createFolder(dir);
          if (_queryImageIsTemp && _queryImagePath) {
            _cleanupTempPastedImage(_queryImagePath);
          }
          var outPath = window.FileSystem.path.join(dir, 'pasted_' + Date.now() + '.png');
          window.FileSystem.fs.writeFileSync(outPath, buf);
          _pastedTempFiles.push(outPath);
          _prunePasteDir(dir);
          _queryImagePath = outPath;
          _queryImageIsTemp = true;
          if (!window.ScoutStore.get().heroDismissed) {
            window.ScoutStore.setHeroDismissed(true);
            _syncHeroState();
            window.ScoutPanel.setMode('search');
          }
          window.ScoutPanel._syncRefImgUI();
          _toast('Reference image attached.', 'info');
        } catch (err) {
          _logErr('pasteImage', err);
          _toast('Failed to attach pasted image.', 'error');
        }
      };
      reader.readAsDataURL(blob);
    },

    pickReferenceImage: function () {
      if (!window.FileSystem || !window.FileSystem.openFileDialog) return;
      var file = window.FileSystem.openFileDialog({
        title: 'Select reference image',
        multiple: false,
        extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif']
      });
      if (!file) return;
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _queryImagePath = Array.isArray(file) ? file[0] : file;
      _queryImageIsTemp = false;
      this._syncRefImgUI();
    },

    clearReferenceImage: function () {
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _queryImagePath = null;
      _queryImageIsTemp = false;
      this._syncRefImgUI();
    },

    setHybridWeight: function (val) {
      var n = parseInt(val, 10);
      var w = isNaN(n) ? 0.5 : Math.max(0, Math.min(1, n / 100));
      window.ScoutStore.updateSettings({ hybridTextWeight: w });
      _scheduleAutoRerun(180);
    },

    clearSearch: function () {
      _searchSeq++;
      _searchHasRun = false;
      _stopHoverPreview();
      var inp = _$('scoutSearchInput');
      if (inp) inp.value = '';
      if (_queryImageIsTemp && _queryImagePath) {
        _cleanupTempPastedImage(_queryImagePath);
      }
      _queryImagePath = null;
      _queryImageIsTemp = false;
      this._syncRefImgUI();
      _results = [];
      _clearSelectionState();
      var grid = _$('scoutResultsGrid');
      if (grid) grid.innerHTML = '';
      _setStatus('', false, false);
    },

    runSearch: function () {
      var inp = _$('scoutSearchInput');
      var query = inp ? inp.value.trim() : '';
      if (!query && !_queryImagePath) return;
      if (!_packInstalled) {
        this.installPack('scout');
        return;
      }
      var refImg = _queryImagePath || null;
      _ensureSelectedDbs(function (dbs) {
        var seq = ++_searchSeq;
        _searchHasRun = true;
        _stopHoverPreview();
        _clearSelectionState();
        var store = window.ScoutStore.get();
        _setStatus('', false, false);
        _showLoadingState('scoutResultsGrid', 'Searching scenes...', 'Matching against selected collections');
        window.ScoutHandler.search({
          query: query,
          image: refImg,
          textWeight: store.settings.hybridTextWeight != null ? store.settings.hybridTextWeight : 0.5,
          databases: dbs,
          excludeVideos: store.hiddenVideos,
          topK: store.settings.topK || 24,
          skipEdgesMs: store.settings.skipEpisodeEdges ? 150000 : 0,
          hideSimilar: store.settings.hideSimilarScenes !== false,
          device: _getDevice(),
          onProgress: function (p) {
            if (seq !== _searchSeq) return;
            _handleSearchProgress('scoutResultsGrid', p);
          }
        }, function (err, res) {
          if (seq !== _searchSeq) return;
          if (err) {
            var errGrid = _$('scoutResultsGrid');
            if (errGrid) errGrid.innerHTML = '';
            if (window.ScoutHandler.isCanceledError && window.ScoutHandler.isCanceledError(err)) {
              _setStatus('Search canceled.', false, false);
            } else {
              _setStatus(err.message || 'Search failed', true, false);
            }
            return;
          }
          _results = (res && res.results) || [];
          _clearSelectionState();
          var lbl = query ? ('"' + query + '"') : _basename(refImg);
          _setStatus(_results.length + ' result' + (_results.length === 1 ? '' : 's') + ' for ' + lbl, false, false);
          _renderHitsGrid(_results, 'scoutResultsGrid', seq);
        });
      });
    },

    pickFlowClip: function () {
      if (!window.FileSystem || !window.FileSystem.openFileDialog) return;
      var file = window.FileSystem.openFileDialog({ multiple: false, extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi'] });
      var picked = Array.isArray(file) ? file[0] : file;
      if (!picked) return;
      this.setFlowClip({ path: picked, startMs: null, endMs: null });
    },

    setFlowClip: function (flowObj) {
      _flowFrom = flowObj;
      var nameEl = _$('scoutFlowClipName');
      var vid = _$('scoutFlowVideo');
      var ph = _$('scoutFlowPlaceholder');
      if (nameEl) {
        nameEl.textContent = _basename(flowObj.path);
        nameEl.title = flowObj.path || '';
      }
      if (vid) {
        var startSec = flowObj.startMs != null ? (flowObj.startMs / 1000) : null;
        var endSec = flowObj.endMs != null ? (flowObj.endMs / 1000) : null;
        vid.onloadedmetadata = function () {
          if (startSec != null) {
            try { vid.currentTime = startSec; } catch (e) {}
          }
        };
        vid.ontimeupdate = function () {
          if (startSec != null && endSec != null && endSec > startSec && vid.currentTime >= endSec) {
            try { vid.currentTime = startSec; } catch (e) {}
          }
        };
        vid.src = _fileUrl(flowObj.path);
        vid.style.display = 'block';
      }
      if (ph) ph.style.display = 'none';
      this.runFlowSearch();
    },

    runFlowSearch: function () {
      if (!_flowFrom || !_flowFrom.path) {
        _toast('Pick a reference clip first.', 'error');
        return;
      }
      if (!_packInstalled) {
        this.installPack('scout');
        return;
      }
      var qInp = _$('scoutFlowQueryInput');
      var query = qInp ? qInp.value.trim() : '';
      var flowRef = _flowFrom;
      _ensureSelectedDbs(function (dbs) {
        var seq = ++_flowSearchSeq;
        _stopHoverPreview();
        _clearSelectionState();
        var store = window.ScoutStore.get();
        _setStatus('', false, true);
        _showLoadingState('scoutFlowResultsGrid', 'Matching follow-up scenes...', 'Analyzing motion & visual continuity');
        window.ScoutHandler.search({
          query: query,
          databases: dbs,
          excludeVideos: store.hiddenVideos,
          topK: store.settings.topK || 24,
          skipEdgesMs: store.settings.skipEpisodeEdges ? 150000 : 0,
          hideSimilar: store.settings.hideSimilarScenes !== false,
          flowFrom: flowRef,
          device: _getDevice(),
          onProgress: function (p) {
            if (seq !== _flowSearchSeq) return;
            _handleSearchProgress('scoutFlowResultsGrid', p);
          }
        }, function (err, res) {
          if (seq !== _flowSearchSeq) return;
          if (err) {
            var errGrid = _$('scoutFlowResultsGrid');
            if (errGrid) errGrid.innerHTML = '';
            if (window.ScoutHandler.isCanceledError && window.ScoutHandler.isCanceledError(err)) {
              _setStatus('Match canceled.', false, true);
            } else {
              _setStatus(err.message || 'Flow search failed', true, true);
            }
            return;
          }
          _flowResults = (res && res.results) || [];
          _clearSelectionState();
          _setStatus(_flowResults.length + ' matching scene' + (_flowResults.length === 1 ? '' : 's'), false, true);
          _renderHitsGrid(_flowResults, 'scoutFlowResultsGrid', seq);
        });
      });
    },

    toggleDbSelect: function (dbPath) {
      window.ScoutStore.toggleSelectedDatabase(dbPath);
      _renderDatabases();
    },

    toggleDbExpand: function (dbPath) {
      var key = _normPath(dbPath);
      var expanded = window.ScoutStore && typeof window.ScoutStore.toggleExpandedDatabase === 'function'
        ? window.ScoutStore.toggleExpandedDatabase(dbPath)
        : false;
      _renderDatabases();
      if (expanded && !_videosByDb[key]) {
        window.ScoutHandler.listVideos(dbPath, function (err, vids) {
          _videosByDb[key] = err ? [] : (vids || []);
          _renderDatabases();
        });
      }
    },

    openCreateModal: function () {
      _createDbCustomPath = null;
      var m = _$('scoutCreateDbModal');
      var inp = _$('scoutNewDbName');
      if (inp) inp.value = '';
      this.updateCreateDbPreview();
      if (m) m.style.display = 'flex';
      if (inp) inp.focus();
    },

    updateCreateDbPreview: function () {
      var el = _$('scoutNewDbPathPreview');
      if (!el) return;
      if (_createDbCustomPath) {
        el.textContent = _createDbCustomPath;
        el.title = _createDbCustomPath;
        return;
      }
      var inp = _$('scoutNewDbName');
      var stem = (inp && inp.value.trim() ? inp.value.trim() : 'collection').replace(/[<>:"/\\|?*]+/g, '_');
      var root = window.ScoutHandler && window.ScoutHandler.getRoot ? window.ScoutHandler.getRoot() : '';
      var full = root && window.FileSystem && window.FileSystem.path
        ? window.FileSystem.path.join(root, stem + '.scoutdb')
        : (stem + '.scoutdb');
      el.textContent = full;
      el.title = full;
    },

    chooseCreateDbLocation: function () {
      if (!window.FileSystem || !window.FileSystem.saveFileDialog) return;
      var inp = _$('scoutNewDbName');
      var stem = (inp && inp.value.trim() ? inp.value.trim() : 'collection').replace(/[<>:"/\\|?*]+/g, '_');
      var chosen = window.FileSystem.saveFileDialog({
        title: 'Choose Scene Scout database location',
        defaultName: stem + '.scoutdb',
        startFolder: window.ScoutHandler && window.ScoutHandler.getRoot ? window.ScoutHandler.getRoot() : '',
        filter: 'Scene Scout Database|*.scoutdb|All files|*.*'
      });
      if (!chosen) return;
      if (!/\.scoutdb$/i.test(chosen)) chosen += '.scoutdb';
      _createDbCustomPath = chosen;
      this.updateCreateDbPreview();
    },

    closeCreateModal: function () {
      var m = _$('scoutCreateDbModal');
      if (m) m.style.display = 'none';
      _createDbCustomPath = null;
      _pendingDropFiles = null;
    },

    confirmCreateDb: function () {
      var inp = _$('scoutNewDbName');
      var name = inp ? inp.value.trim() : '';
      var target = _createDbCustomPath || name;
      if (!target) return;
      var isExternal = !!_createDbCustomPath;
      var queuedDrop = _pendingDropFiles ? _pendingDropFiles.slice() : null;
      this.closeCreateModal();
      window.ScoutHandler.createDatabase(target, function (err, db) {
        if (err) {
          _toast(err.message || 'Failed to create collection', 'error');
          return;
        }
        if (db && db.path) {
          if (window.ScoutStore && typeof window.ScoutStore.restorePath === 'function') {
            window.ScoutStore.restorePath(db.path);
          }
          if (isExternal) window.ScoutStore.addExternalPath(db.path);
          if (!_hasPath(window.ScoutStore.get().selectedDatabases, db.path)) {
            window.ScoutStore.toggleSelectedDatabase(db.path);
          }
          if (!_findDbByPath(db.path)) {
            _databases.push(db);
          }
        }
        _toast('Created collection "' + (name || _basename(target)) + '"', 'success');
        window.ScoutPanel.refreshDatabases();
        if (queuedDrop && queuedDrop.length && db && db.path) {
          window.ScoutPanel.openAddEpisodesModal(db.path, queuedDrop);
        }
      });
    },

    openExistingDb: function () {
      if (!window.FileSystem || !window.FileSystem.openFileDialog) return;
      var file = window.FileSystem.openFileDialog({ multiple: false, extensions: ['scoutdb', 'db', 'scdb'] });
      var picked = Array.isArray(file) ? file[0] : file;
      if (!picked) return;
      this.openExistingDbPath(picked);
    },

    openExistingDbPath: function (picked) {
      if (!picked) return;
      var self = this;

      function onOpened(dbPath) {
        if (window.ScoutStore && typeof window.ScoutStore.restorePath === 'function') {
          window.ScoutStore.restorePath(dbPath);
        }
        if (!_isInsideRoot(dbPath)) {
          window.ScoutStore.addExternalPath(dbPath);
        }
        if (!_hasPath(window.ScoutStore.get().selectedDatabases, dbPath)) {
          window.ScoutStore.toggleSelectedDatabase(dbPath);
        }
        self.refreshDatabases();
      }

      window.ScoutHandler.openDatabase(picked, function (err, db) {
        if (err && err.schemaStatus === 'needs_upgrade') {
          var appS = (window.App && window.App.settings) || {};
          if (appS.scoutAutoUpgradeDatabases) {
            _showProgress('Upgrading database to v4...', 50, 100);
            window.ScoutHandler.upgradeDatabase(picked, appS.scoutBackupBeforeUpgrade !== false, function (upErr, upRes) {
              _hideProgress();
              if (upErr) {
                _toast(upErr.message || 'Database upgrade failed', 'error');
                return;
              }
              _toast(_formatUpgradeSuccessToast(upRes), 'success');
              onOpened(picked);
            });
          } else {
            self.openConfirmModal(
              'Upgrade Collection?',
              '"' + _basename(picked) + '" uses an older database schema. Upgrade it to v4 now?',
              function () {
                _showProgress('Upgrading database to v4...', 50, 100);
                window.ScoutHandler.upgradeDatabase(picked, appS.scoutBackupBeforeUpgrade !== false, function (upErr, upRes) {
                  _hideProgress();
                  if (upErr) {
                    _toast(upErr.message || 'Database upgrade failed', 'error');
                    return;
                  }
                  _toast(_formatUpgradeSuccessToast(upRes), 'success');
                  onOpened(picked);
                });
              },
              'Upgrade'
            );
          }
          return;
        }
        if (err) {
          _toast(err.message || 'Could not open database', 'error');
          return;
        }
        if (db && db.path) onOpened(db.path);
        else self.refreshDatabases();
      });
    },

    renameDb: function (dbPath) {
      var db = _findDbByPath(dbPath);
      var cur = window.ScoutStore.getDisplayName(db || { path: dbPath, name: '' });
      _renameDbPath = dbPath;
      var inp = _$('scoutRenameDbInput');
      var m = _$('scoutRenameDbModal');
      if (inp) inp.value = cur;
      if (m) m.style.display = 'flex';
      if (inp) { inp.focus(); inp.select(); }
    },

    closeRenameModal: function () {
      var m = _$('scoutRenameDbModal');
      if (m) m.style.display = 'none';
      _renameDbPath = null;
    },

    confirmRenameDb: function () {
      var inp = _$('scoutRenameDbInput');
      if (_renameDbPath && inp) {
        window.ScoutStore.setDisplayName(_renameDbPath, inp.value);
        _renderDatabases();
      }
      this.closeRenameModal();
    },

    openConfirmModal: function (title, desc, onConfirm, actionLabel) {
      _confirmAction = onConfirm;
      var t = _$('scoutConfirmTitle');
      var d = _$('scoutConfirmDesc');
      var b = _$('scoutConfirmActionBtn');
      var m = _$('scoutConfirmModal');
      if (t) t.textContent = title;
      if (d) d.textContent = desc;
      if (b) b.textContent = actionLabel || 'Delete';
      if (m) m.style.display = 'flex';
    },

    closeConfirmModal: function () {
      var m = _$('scoutConfirmModal');
      if (m) m.style.display = 'none';
      _confirmAction = null;
    },

    executeConfirmAction: function () {
      var fn = _confirmAction;
      this.closeConfirmModal();
      if (fn) fn();
    },

    deleteDb: function (dbPath, dbName) {
      this.openConfirmModal('Delete Collection?', 'Delete "' + dbName + '" from disk? This cannot be undone.', function () {
        window.ScoutHandler.deleteDatabase(dbPath, function (err) {
          if (err) {
            _toast(err.message || 'Failed to delete collection', 'error');
            return;
          }
          if (window.ScoutStore && typeof window.ScoutStore.forgetPath === 'function') {
            window.ScoutStore.forgetPath(dbPath);
          } else if (window.ScoutStore && typeof window.ScoutStore.get === 'function') {
            var st = window.ScoutStore.get();
            var keep = [];
            for (var si = 0; si < st.selectedDatabases.length; si++) {
              if (!_samePath(st.selectedDatabases[si], dbPath)) keep.push(st.selectedDatabases[si]);
            }
            window.ScoutStore.setSelectedDatabases(keep);
          }
          delete _videosByDb[_normPath(dbPath)];
          _toast('Deleted collection "' + dbName + '"', 'success');
          window.ScoutPanel.refreshDatabases();
        });
      });
    },

    upgradeDb: function (dbPath) {
      var appS = (window.App && window.App.settings) || {};
      _upgradeAttempted[_normPath(dbPath)] = true;
      _showProgress('Upgrading database to v4...', 50, 100);
      window.ScoutHandler.upgradeDatabase(dbPath, appS.scoutBackupBeforeUpgrade !== false, function (err, res) {
        _hideProgress();
        if (err) {
          _toast(err.message || 'Upgrade failed', 'error');
          return;
        }
        _toast(_formatUpgradeSuccessToast(res), 'success');
        window.ScoutPanel.refreshDatabases();
      });
    },

    openDbContextMenu: function (ev, dbPath, anchorEl) {
      var db = _findDbByPath(dbPath);
      if (!db) return;
      _ctxDbPath = db.path;

      var hitMenu = _$('scoutContextMenu');
      if (hitMenu) hitMenu.style.display = 'none';
      var pop = _$('scoutSettingsPopover');
      if (pop) pop.style.display = 'none';

      var menu = _$('scoutDbContextMenu');
      if (!menu) return;

      var ready = _isDbReady(db);
      var needsUpgrade = db.schemaStatus === 'needs_upgrade';
      var addBtn = _$('scoutDbCtxAdd');
      var relinkBtn = _$('scoutDbCtxRelink');
      var upgradeBtn = _$('scoutDbCtxUpgrade');
      var revealBtn = _$('scoutDbCtxReveal');

      if (addBtn) addBtn.disabled = !ready;
      if (relinkBtn) relinkBtn.disabled = !ready;
      if (upgradeBtn) upgradeBtn.style.display = needsUpgrade ? '' : 'none';
      if (revealBtn) {
        var isWin = window.FileSystem && typeof window.FileSystem.isWindows === 'function' && window.FileSystem.isWindows();
        revealBtn.textContent = isWin ? 'Reveal in Explorer' : 'Reveal in Finder';
      }

      menu.style.visibility = 'hidden';
      menu.style.display = 'flex';
      var mw = menu.offsetWidth || 200;
      var mh = menu.offsetHeight || 260;
      var anchorX = ev && typeof ev.clientX === 'number' ? ev.clientX : 16;
      var anchorY = ev && typeof ev.clientY === 'number' ? ev.clientY : 60;
      if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
        var r = anchorEl.getBoundingClientRect();
        anchorX = r.right - mw;
        anchorY = r.bottom + 4;
      }
      var left = Math.max(8, Math.min(anchorX, window.innerWidth - mw - 8));
      var top = Math.max(8, Math.min(anchorY, window.innerHeight - mh - 8));
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
      menu.style.visibility = '';
    },

    dbCtxAddVideos: function () {
      if (!_ctxDbPath) return;
      this.openAddEpisodesModal(_ctxDbPath);
    },

    dbCtxRelink: function () {
      var dbPath = _ctxDbPath;
      if (!dbPath || !window.FileSystem || !window.FileSystem.openFolderDialog) return;
      var dir = window.FileSystem.openFolderDialog('Select folder to relink moved videos');
      if (!dir) return;
      _showProgress('Relinking moved videos...', 50, 100);
      window.ScoutHandler.relinkDatabase(dbPath, [dir], true, function (err, res) {
        _hideProgress();
        if (err) {
          _toast(err.message || 'Relink failed', 'error');
          return;
        }
        var checked = (res && res.checked) || 0;
        var missing = (res && res.missing) || 0;
        var relinked = (res && res.relinked) || 0;
        _toast('Checked ' + checked + ' (' + missing + ' missing) \u00b7 Relinked ' + relinked, relinked > 0 ? 'success' : 'info');
        delete _videosByDb[_normPath(dbPath)];
        window.ScoutPanel.refreshDatabases();
      });
    },

    dbCtxUpgrade: function () {
      if (_ctxDbPath) this.upgradeDb(_ctxDbPath);
    },

    dbCtxRename: function () {
      if (_ctxDbPath) this.renameDb(_ctxDbPath);
    },

    dbCtxReveal: function () {
      if (_ctxDbPath && window.FileSystem && window.FileSystem.revealInExplorer) {
        window.FileSystem.revealInExplorer(_ctxDbPath);
      }
    },

    dbCtxRemoveFromList: function () {
      var dbPath = _ctxDbPath;
      if (!dbPath) return;
      var db = _findDbByPath(dbPath);
      var name = window.ScoutStore.getDisplayName(db || { path: dbPath, name: _basename(dbPath) });
      window.ScoutStore.unloadPath(dbPath);
      delete _videosByDb[_normPath(dbPath)];
      _renderDatabases();
      _toast('Removed "' + name + '" from list.', 'info');
    },

    dbCtxDeleteFromDisk: function () {
      var dbPath = _ctxDbPath;
      if (!dbPath) return;
      var db = _findDbByPath(dbPath);
      var name = (db && db.name) || _basename(dbPath);
      this.deleteDb(dbPath, name);
    },

    toggleHideVideo: function (videoPath) {
      window.ScoutStore.toggleHiddenVideo(videoPath);
      _renderDatabases();
    },

    deleteVideo: function (dbPath, videoId) {
      this.openConfirmModal('Remove Video?', 'Remove this video from the collection?', function () {
        window.ScoutHandler.deleteVideo(dbPath, videoId, function (err) {
          if (err) {
            _toast(err.message || 'Failed to remove video', 'error');
            return;
          }
          delete _videosByDb[_normPath(dbPath)];
          window.ScoutPanel.refreshDatabases();
        });
      });
    },

    openAddEpisodesModal: function (preselectDbPath, prefillFiles) {
      _addFiles = Array.isArray(prefillFiles) && prefillFiles.length ? prefillFiles.slice() : [];
      this._renderAddFilesList();
      var sel = _$('scoutAddDbSelect');
      if (sel) {
        var ready = _getReadyVisibleDbs();
        var html = '';
        for (var i = 0; i < ready.length; i++) {
          html += '<option value="' + _esc(ready[i].path) + '">' + _esc(window.ScoutStore.getDisplayName(ready[i])) + '</option>';
        }
        sel.innerHTML = html;
        var chosenVal = '';
        if (preselectDbPath) {
          for (var p = 0; p < ready.length; p++) {
            if (_samePath(ready[p].path, preselectDbPath)) {
              chosenVal = ready[p].path;
              break;
            }
          }
        }
        if (!chosenVal && ready.length) {
          var selDbs = window.ScoutStore.get().selectedDatabases || [];
          for (var s = 0; s < selDbs.length && !chosenVal; s++) {
            for (var r = 0; r < ready.length; r++) {
              if (_samePath(ready[r].path, selDbs[s])) {
                chosenVal = ready[r].path;
                break;
              }
            }
          }
          if (!chosenVal) chosenVal = ready[0].path;
        }
        if (chosenVal) sel.value = chosenVal;
        if (window.CustomSelect) {
          window.CustomSelect.enhance(sel);
          window.CustomSelect.syncLabel(sel);
        }
      }
      var detSel = _$('scoutAddDetectorSelect');
      if (detSel) {
        var storeS = window.ScoutStore.get().settings || {};
        detSel.value = storeS.lastIndexDetection || 'keyframe_detection';
        if (window.CustomSelect) {
          window.CustomSelect.enhance(detSel);
          window.CustomSelect.syncLabel(detSel);
        }
      }
      var m = _$('scoutAddEpisodesModal');
      if (m) m.style.display = 'flex';
    },

    closeAddEpisodesModal: function () {
      var m = _$('scoutAddEpisodesModal');
      if (m) m.style.display = 'none';
    },

    browseAddVideos: function () {
      if (!window.FileSystem || !window.FileSystem.openFileDialog) return;
      var files = window.FileSystem.openFileDialog({ multiple: true, extensions: ['mp4', 'mkv', 'mov', 'webm', 'avi'] });
      if (!files || !files.length) return;
      _addFiles = files;
      this._renderAddFilesList();
    },

    browseAddFolder: function () {
      if (!window.FileSystem || !window.FileSystem.openFolderDialog) return;
      var dir = window.FileSystem.openFolderDialog('Select folder of videos to index');
      if (!dir) return;
      var found = [];
      _scanVideoFolder(dir, 0, found);
      if (!found.length) {
        _toast('No video files found in selected folder.', 'info');
        return;
      }
      _addFiles = found;
      this._renderAddFilesList();
    },

    _renderAddFilesList: function () {
      var listEl = _$('scoutAddFilesList');
      if (!listEl) return;
      if (!_addFiles.length) {
        listEl.textContent = 'No files selected';
        return;
      }
      var cap = Math.min(_addFiles.length, 40);
      var preview = '';
      for (var i = 0; i < cap; i++) {
        preview += '<div>' + _esc(_basename(_addFiles[i])) + '</div>';
      }
      if (_addFiles.length > 40) {
        preview += '<div style="opacity:0.65">...and ' + (_addFiles.length - 40) + ' more</div>';
      }
      listEl.innerHTML = preview;
    },

    confirmAddEpisodes: function () {
      if (_isDaemonBusy() || _indexingDbPath) {
        _toast('Wait for the current Scene Scout job to finish first.', 'error');
        return;
      }
      var dbSel = _$('scoutAddDbSelect');
      var detSel = _$('scoutAddDetectorSelect');
      var dbPath = dbSel ? dbSel.value : '';
      var detector = detSel ? detSel.value : 'keyframe_detection';
      if (!dbPath) {
        _toast('Create a collection first.', 'error');
        return;
      }
      if (!_addFiles.length) {
        _toast('Choose at least one video file.', 'error');
        return;
      }
      window.ScoutStore.updateSettings({ lastIndexDetection: detector });
      this.closeAddEpisodesModal();
      var files = _addFiles.slice();
      var idx = 0;
      _indexingDbPath = dbPath;

      function nextFile() {
        if (idx >= files.length) {
          _indexingDbPath = null;
          _hideProgress();
          delete _videosByDb[_normPath(dbPath)];
          window.ScoutPanel.refreshDatabases();
          _toast('Finished indexing ' + files.length + ' video(s).', 'success');
          return;
        }
        var file = files[idx++];
        var labelPrefix = '[' + idx + '/' + files.length + '] ' + _basename(file) + ' - ';
        _showProgress(labelPrefix + 'Starting...', 0, 100);
        window.ScoutHandler.addVideo({
          videoPath: file,
          database: dbPath,
          detector: detector,
          quality: _getQuality(),
          device: _getDevice(),
          onProgress: function (p) {
            var pct = _calcProgressPct(p && p.done, p && p.total);
            _showProgress(
              _formatIndexProgressLabel(labelPrefix, p, pct),
              p ? p.done : 0,
              p ? p.total : 0
            );
          }
        }, function (err) {
          if (err) {
            _indexingDbPath = null;
            _hideProgress();
            delete _videosByDb[_normPath(dbPath)];
            var isCanceled = !!(window.ScoutHandler.isCanceledError && window.ScoutHandler.isCanceledError(err));
            if (isCanceled) {
              _discardUnfinishedVideos(dbPath, function () {
                window.ScoutPanel.refreshDatabases();
              });
            } else {
              _toast(err.message || 'Indexing failed', 'error');
              window.ScoutPanel.refreshDatabases();
            }
            return;
          }
          nextFile();
        });
      }
      nextFile();
    },

    cancelOperation: function () {
      _indexingDbPath = null;
      if (window.ScoutHandler && window.ScoutHandler.abort) {
        window.ScoutHandler.abort();
      }
      _hideProgress();
      _toast('Canceled.', 'info');
    },

    toggleSettingsPopover: function () {
      var pop = _$('scoutSettingsPopover');
      if (!pop) return;
      var open = pop.style.display === 'none';
      pop.style.display = open ? 'flex' : 'none';
      if (open) _syncSettingsUI();
    },

    setTopK: function (val) {
      var n = Math.max(1, Math.min(500, parseInt(val, 10) || 24));
      window.ScoutStore.updateSettings({ topK: n });
      _syncSettingsUI();
      _scheduleAutoRerun(120);
    },

    toggleHideSimilar: function (checked) {
      window.ScoutStore.updateSettings({ hideSimilarScenes: !!checked });
      _syncSettingsUI();
      _scheduleAutoRerun(0);
    },

    toggleSkipEdges: function (checked) {
      window.ScoutStore.updateSettings({ skipEpisodeEdges: !!checked });
      _scheduleAutoRerun(0);
    },

    setIndexingQuality: function (val) {
      if (window.App && window.App.settings) {
        window.App.settings.scoutIndexingQuality = val;
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
    },

    setComputeDevice: function (val) {
      if (window.App && window.App.settings) {
        window.App.settings.scoutComputeDevice = val;
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
      if (window.ScoutHandler && window.ScoutHandler.unloadModel && !_isDaemonBusy()) {
        window.ScoutHandler.unloadModel(function () {});
      }
    },

    freeMemory: function () {
      if (!window.ScoutHandler || !window.ScoutHandler.unloadModel) return;
      if (_isDaemonBusy()) {
        _toast('Model is busy with an active job.', 'error');
        return;
      }
      _memActionBusy = true;
      window.ScoutHandler.unloadModel(function (err) {
        _memActionBusy = false;
        if (err) {
          _toast(err.code === 'BUSY' ? 'Cannot unload while an indexing job is active.' : (err.message || 'Failed to free AI memory.'), 'error');
          return;
        }
        _toast('Scene Scout AI memory freed.', 'success');
      });
    },

    closeDbPromptModal: function () {
      var m = _$('scoutDbPromptModal');
      if (m) m.style.display = 'none';
      _pendingActionAfterDbPrompt = null;
    },

    confirmDbPrompt: function () {
      var chks = document.querySelectorAll('#scoutDbPromptList input[type="checkbox"]:checked');
      var picked = [];
      for (var i = 0; i < chks.length; i++) picked.push(chks[i].value);
      if (!picked.length) return;
      window.ScoutStore.setSelectedDatabases(picked);
      _renderDatabases();
      var fn = _pendingActionAfterDbPrompt;
      this.closeDbPromptModal();
      if (fn) fn(picked);
    },

    onHitEnter: function (card, idx, gridId) {
      var hits = _getHitsForGrid(gridId);
      if (hits[idx]) _startHoverPreview(card, hits[idx]);
    },

    onHitLeave: function () {
      _stopHoverPreview();
    },

    onHitKeyDown: function (ev, idx, gridId) {
      if (ev.key === ' ' || ev.key === 'Spacebar') {
        ev.preventDefault();
        this.onHitClick(ev, idx, gridId);
      } else if (ev.key === 'Enter') {
        var hits = _getHitsForGrid(gridId);
        if (hits[idx]) {
          ev.preventDefault();
          _importHitsToNLE([hits[idx]], ev.shiftKey ? 'span_selected' : 'playhead');
        }
      }
    },

    onHitClick: function (ev, idx, gridId) {
      var hits = _getHitsForGrid(gridId);
      var hit = hits[idx];
      if (!hit) return;
      var grid = _$(gridId);

      if (ev && ev.shiftKey && _lastClickedGrid === gridId && _lastClickedIdx >= 0) {
        var from = Math.min(_lastClickedIdx, idx);
        var to = Math.max(_lastClickedIdx, idx);
        for (var r = from; r <= to; r++) {
          if (!hits[r]) continue;
          _selectedIds[_hitId(hits[r])] = hits[r];
          var rCard = grid ? grid.querySelector('.clip-wrapper[data-hit-idx="' + r + '"]') : null;
          if (rCard) rCard.classList.add('selected');
        }
        _lastClickedIdx = idx;
        _syncSelectionUI();
        return;
      }

      var id = _hitId(hit);
      var isSel;
      if (_selectedIds[id]) {
        delete _selectedIds[id];
        isSel = false;
      } else {
        _selectedIds[id] = hit;
        isSel = true;
      }
      _lastClickedIdx = idx;
      _lastClickedGrid = gridId;
      _syncSelectionUI();
      var card = grid ? grid.querySelector('.clip-wrapper[data-hit-idx="' + idx + '"]') : null;
      if (card) card.classList.toggle('selected', isSel);
    },

    onHitDblClick: function (ev, idx, gridId) {
      if (ev) {
        ev.preventDefault();
        ev.stopPropagation();
      }
      var hits = _getHitsForGrid(gridId);
      if (hits[idx]) _importHitsToNLE([hits[idx]], 'playhead');
    },

    clearSelection: function () {
      _clearSelectionState();
    },

    importSingleHit: function (idx, gridId) {
      var hits = _getHitsForGrid(gridId);
      if (hits[idx]) _importHitsToNLE([hits[idx]]);
    },

    importSelectedToAE: function () {
      var keys = Object.keys(_selectedIds);
      var list = [];
      for (var i = 0; i < keys.length; i++) list.push(_selectedIds[keys[i]]);
      _importHitsToNLE(list);
    },

    onHitContext: function (ev, idx, gridId) {
      ev.preventDefault();
      var dbMenu = _$('scoutDbContextMenu');
      if (dbMenu) dbMenu.style.display = 'none';
      var hits = _getHitsForGrid(gridId);
      _ctxHit = hits[idx] || null;
      if (!_ctxHit) return;
      var menu = _$('scoutContextMenu');
      if (!menu) return;
      menu.style.visibility = 'hidden';
      menu.style.display = 'flex';
      var mw = menu.offsetWidth || 180;
      var mh = menu.offsetHeight || 160;
      var left = Math.max(8, Math.min(ev.clientX, window.innerWidth - mw - 8));
      var top = Math.max(8, Math.min(ev.clientY, window.innerHeight - mh - 8));
      menu.style.left = left + 'px';
      menu.style.top = top + 'px';
      menu.style.visibility = '';
    },

    ctxImport: function () {
      if (_ctxHit) _importHitsToNLE([_ctxHit], 'playhead');
    },

    ctxImportSpan: function () {
      if (_ctxHit) _importHitsToNLE([_ctxHit], 'span_selected');
    },

    ctxFlow: function () {
      if (!_ctxHit) return;
      this.enterMode('flow');
      this.setFlowClip({
        path: _ctxHit.videoPath,
        startMs: _ctxHit.startMs != null ? _ctxHit.startMs : Math.round(_hitStartSec(_ctxHit) * 1000),
        endMs: _ctxHit.endMs != null ? _ctxHit.endMs : Math.round(_hitEndSec(_ctxHit) * 1000)
      });
    },

    ctxReveal: function () {
      if (_ctxHit && window.FileSystem && window.FileSystem.revealInExplorer) {
        window.FileSystem.revealInExplorer(_ctxHit.videoPath);
      }
    },

    ctxCopyTime: function () {
      if (!_ctxHit) return;
      var text = _fmtTime(_hitStartSec(_ctxHit)) + ' - ' + _fmtTime(_hitEndSec(_ctxHit));
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        _toast('Copied ' + text, 'info');
      } catch (e) {
        _logErr('copyTime', e);
      }
    },

    closeMissingModal: function () {
      var m = _$('scoutMissingFileModal');
      if (m) m.style.display = 'none';
      _missingHit = null;
    },

    relinkMissingFile: function () {
      if (!_missingHit || !window.FileSystem || !window.FileSystem.openFolderDialog) return;
      var dir = window.FileSystem.openFolderDialog();
      if (!dir) return;
      var dbs = _resolveDbPathsForHit(_missingHit);
      this.closeMissingModal();
      if (!dbs.length) return;
      var totalRelinked = 0;
      var idx = 0;
      var lastErr = null;
      function nextDb() {
        if (idx >= dbs.length) {
          if (lastErr && totalRelinked === 0) {
            _toast(lastErr.message || 'Relink failed', 'error');
          } else {
            _toast('Relinked ' + totalRelinked + ' file(s).', 'success');
          }
          window.ScoutPanel.refreshDatabases();
          return;
        }
        window.ScoutHandler.relinkDatabase(dbs[idx++], [dir], true, function (err, res) {
          if (err) lastErr = err;
          else if (res && res.relinked) totalRelinked += res.relinked;
          nextDb();
        });
      }
      nextDb();
    },

    removeMissingVideo: function () {
      if (!_missingHit) return;
      var hit = _missingHit;
      var dbs = _resolveDbPathsForHit(hit);
      this.closeMissingModal();
      if (!dbs.length) return;
      var idx = 0;
      var removedAny = false;
      function nextDb() {
        if (idx >= dbs.length) {
          if (removedAny) _toast('Removed missing video from collection.', 'info');
          window.ScoutPanel.refreshDatabases();
          return;
        }
        var dbPath = dbs[idx++];
        window.ScoutHandler.listVideos(dbPath, function (err, vids) {
          if (err || !vids || !vids.length) {
            nextDb();
            return;
          }
          var match = null;
          for (var i = 0; i < vids.length; i++) {
            if (_samePath(vids[i].filepath, hit.videoPath)) {
              match = vids[i];
              break;
            }
          }
          if (!match) {
            nextDb();
            return;
          }
          window.ScoutHandler.deleteVideo(dbPath, match.id, function (delErr) {
            if (!delErr) {
              removedAny = true;
              delete _videosByDb[_normPath(dbPath)];
            }
            nextDb();
          });
        });
      }
      nextDb();
    }
  };
})();
