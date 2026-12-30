(function () {
  var COLOR_PRESETS = [
    { accent: '#22c55e', gradient: '#001a00' },
    { accent: '#3b82f6', gradient: '#000f1f' },
    { accent: '#ef4444', gradient: '#1a0000' },
    { accent: '#eab308', gradient: '#1a1400' },
    { accent: '#8b5cf6', gradient: '#0f0020' },
    { accent: '#f43f5e', gradient: '#1a0008' },
    { accent: '#06b6d4', gradient: '#001a1f' },
    { accent: '#f97316', gradient: '#1a0d00' },
    { accent: '#ffffff', gradient: '#141414' },
    { accent: '#bebebe', gradient: '#0f0f0f' },
    { accent: '#6366f1', gradient: '#06061f' },
    { accent: '#a855f7', gradient: '#14002b' }
  ];

  var SettingsPanel = {
    _activeSubTab: 'general',

    init: function (app) {
      this.app = app;
      this._buildColorPresets();
      this.switchSubTab(this._activeSubTab);
      var s = this;
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          var page = document.getElementById('page-settings');
          if (page && page.classList.contains('active')) {
            s.close();
          }
        }
      });
    },

    close: function () {
      if (window.App && typeof window.App.goHome === 'function') {
        window.App.goHome();
      }
    },

    switchSubTab: function (tab) {
      this._activeSubTab = tab || 'general';
      var btns = document.querySelectorAll('[data-settings-tab-btn]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-settings-tab-btn') === this._activeSubTab);
      }
      var panes = document.querySelectorAll('[data-settings-tab]');
      for (var j = 0; j < panes.length; j++) {
        panes[j].classList.toggle('active', panes[j].getAttribute('data-settings-tab') === this._activeSubTab);
      }
      if (this._activeSubTab === 'ai') {
        if (window.ToolsPanel) window.ToolsPanel.refreshPackStatus();
        if (window.ScoutPanel) window.ScoutPanel.refreshPackStatus();
        this.updateScoutBackupWarn();
      }
      if (this._activeSubTab === 'storage') {
        this.updateCacheUsage();
        this.refreshStorageBreakdown();
      }
    },

    setSearch: function (q) {
      var query = String(q || '').toLowerCase().trim();
      var clearBtn = document.getElementById('settingsSearchClear');
      if (clearBtn) clearBtn.style.display = query ? 'inline-flex' : 'none';

      var panes = document.querySelectorAll('[data-settings-tab]');
      var emptyEl = document.getElementById('settingsSearchEmpty');
      if (!query) {
        for (var i = 0; i < panes.length; i++) {
          var isAct = panes[i].getAttribute('data-settings-tab') === this._activeSubTab;
          panes[i].classList.toggle('active', isAct);
          var allRows = panes[i].querySelectorAll('.settings-row');
          for (var r = 0; r < allRows.length; r++) allRows[r].style.display = '';
          var allBlocks = panes[i].querySelectorAll('.settings-section-block');
          for (var b = 0; b < allBlocks.length; b++) allBlocks[b].style.display = '';
        }
        if (emptyEl) emptyEl.style.display = 'none';
        return;
      }

      var totalMatches = 0;
      for (var p = 0; p < panes.length; p++) {
        var pane = panes[p];
        var paneMatches = 0;
        var blocks = pane.querySelectorAll('.settings-section-block');
        for (var k = 0; k < blocks.length; k++) {
          var block = blocks[k];
          var rows = block.querySelectorAll('.settings-row');
          var blockMatches = 0;
          for (var j = 0; j < rows.length; j++) {
            var text = (rows[j].textContent || '').toLowerCase();
            var hit = text.indexOf(query) !== -1;
            rows[j].style.display = hit ? '' : 'none';
            if (hit) blockMatches++;
          }
          block.style.display = blockMatches > 0 ? '' : 'none';
          paneMatches += blockMatches;
        }
        pane.classList.toggle('active', paneMatches > 0);
        totalMatches += paneMatches;
      }
      if (emptyEl) emptyEl.style.display = totalMatches === 0 ? '' : 'none';
    },

    clearSearch: function () {
      var input = document.getElementById('settingsSearchInput');
      if (input) input.value = '';
      this.setSearch('');
    },

    populate: function (settings) {
      document.getElementById('settingsPythonPath').value = settings.pythonPath || '';
      document.getElementById('settingsOutputDir').value = settings.outputDir || '';
      document.getElementById('settingsAppRuntimePath').value = settings.appRuntimePath || '';
      document.getElementById('settingsAppEpisodesPath').value = settings.appEpisodesPath || '';
      var detection = document.getElementById('settingsDetectionMethod');
      detection.value = settings.detectionMethod || 'transnetv2_gpu';
      // assigning .value fires nothing, so the styled label has to be told
      if (window.CustomSelect) window.CustomSelect.syncLabel(detection);
      document.getElementById('settingsLayerPrefix').value = settings.layerPrefix || 'AMVerge_';
      document.getElementById('settingsAutoScale').checked = settings.autoScale !== false;
      var limitBox = document.getElementById('settingsMaxCacheGB');
      if (limitBox) limitBox.value = settings.maxCacheGB !== undefined ? settings.maxCacheGB : 20;

      var syncCheckbox = document.getElementById('settingsSyncTheme');
      if (syncCheckbox) syncCheckbox.checked = settings.syncThemeWithApp === true;

      var opacityInput = document.getElementById('settingsBgOpacity');
      if (opacityInput) opacityInput.value = settings.backgroundOpacity !== undefined ? settings.backgroundOpacity : 1;
      var opacityLabel = document.getElementById('bgOpacityValue');
      if (opacityLabel) opacityLabel.textContent = Math.round((settings.backgroundOpacity !== undefined ? settings.backgroundOpacity : 1) * 100) + '%';

      var blurInput = document.getElementById('settingsBgBlur');
      if (blurInput) blurInput.value = settings.backgroundBlur || 0;
      var blurLabel = document.getElementById('bgBlurValue');
      if (blurLabel) blurLabel.textContent = (settings.backgroundBlur || 0) + 'px';

      var speedInput = document.getElementById('settingsPreviewSpeed');
      if (speedInput) speedInput.value = settings.gridPreviewSpeed || 1.0;
      var speedLabel = document.getElementById('previewSpeedValue');
      if (speedLabel) speedLabel.textContent = (settings.gridPreviewSpeed || 1.0).toFixed(1) + 'x';

      var timestampsBox = document.getElementById('settingsShowTimestamps');
      if (timestampsBox) timestampsBox.checked = settings.showClipTimestamps !== false;

      this.syncScoutSettings(settings);
      var depthEnableBox = document.getElementById('settingsEnableDepth');
      if (depthEnableBox) depthEnableBox.checked = settings.depthPassEnabled === true;
      var upscaleEnableBox = document.getElementById('settingsEnableUpscale');
      if (upscaleEnableBox) upscaleEnableBox.checked = settings.upscalePassEnabled === true;

      var radiusInput = document.getElementById('settingsUiRadius');
      var radiusVal = settings.uiRadius !== undefined ? Number(settings.uiRadius) : 8;
      if (radiusInput) radiusInput.value = radiusVal;
      var radiusLabel = document.getElementById('uiRadiusValue');
      if (radiusLabel) radiusLabel.textContent = radiusVal + 'px';
      document.documentElement.style.setProperty('--radius', radiusVal + 'px');

      var compactBox = document.getElementById('settingsCompactMode');
      var isCompact = settings.compactMode === true;
      if (compactBox) compactBox.checked = isCompact;
      document.body.classList.toggle('compact-mode', isCompact);

      var fontSel = document.getElementById('settingsAppFont');
      var fontVal = settings.appFont || '';
      if (fontSel) {
        fontSel.value = fontVal;
        if (window.CustomSelect) window.CustomSelect.syncLabel(fontSel);
      }
      this.applyAppFont(fontVal);

      var clearBtn = document.getElementById('clearBgMediaBtn');
      var btnLabel = document.getElementById('bgMediaBtnLabel');
      if (clearBtn) clearBtn.style.display = settings.backgroundImagePath ? 'inline-flex' : 'none';
      if (btnLabel) btnLabel.textContent = settings.backgroundImagePath ? 'Change' : 'Upload';

      // opacity and blur only act on a background image, so they are hidden
      // until there is one rather than sitting there doing nothing
      var hasBackground = !!settings.backgroundImagePath;
      var opacityRow = document.getElementById('bgOpacityRow');
      var blurRow = document.getElementById('bgBlurRow');
      if (opacityRow) opacityRow.style.display = hasBackground ? '' : 'none';
      if (blurRow) blurRow.style.display = hasBackground ? '' : 'none';

      var hexInput = document.getElementById('hexInput');
      var color = settings.accentColor || '#22c55e';
      if (hexInput) hexInput.value = color.replace('#', '');
      var presetItems = document.querySelectorAll('.color-preset-item');
      for (var i = 0; i < presetItems.length; i++) {
        presetItems[i].classList.toggle('active', presetItems[i].dataset.color.toLowerCase() === color.toLowerCase());
      }
    },

    updateCacheUsage: function () {
      var label = document.getElementById('cacheUsageLabel');
      var bar = document.getElementById('cacheUsageBar');
      var fill = document.getElementById('cacheUsageFill');
      if (!label || !window.HistoryPanel || !window.HistoryPanel.getCacheUsageBytes) return;
      try {
        var usedBytes = window.HistoryPanel.getCacheUsageBytes();
        var usedGB = usedBytes / (1024 * 1024 * 1024);
        var limitGB = (window.App && window.App.settings && window.App.settings.maxCacheGB !== undefined)
          ? Number(window.App.settings.maxCacheGB)
          : 20;
        var usedText = usedGB < 0.01 && usedBytes > 0 ? '<0.01 GB' : usedGB.toFixed(2) + ' GB';
        if (limitGB > 0) {
          label.textContent = usedText + ' / ' + limitGB + ' GB';
          if (bar && fill) {
            var pct = Math.min(100, Math.round((usedGB / limitGB) * 100));
            bar.style.display = '';
            fill.style.width = pct + '%';
            fill.classList.toggle('full', pct >= 95);
            fill.classList.toggle('warn', pct >= 75 && pct < 95);
          }
        } else {
          label.textContent = usedText + ' used';
          if (bar) bar.style.display = 'none';
        }
      } catch (e) {}
    },

    _scanModelFiles: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.fs || !fs.path || !fs.getRuntimeRoots) return [];
      var roots = fs.getRuntimeRoots();
      var exts = { '.pth': 1, '.pt': 1, '.onnx': 1, '.safetensors': 1, '.ckpt': 1, '.bin': 1 };
      var subDirs = ['models', 'cache', 'weights', 'checkpoints', 'hf_cache', 'torch'];
      var found = [];
      var seen = {};

      var walk = function (dir, depth) {
        if (depth > 4 || !dir || !fs.fileExists(dir)) return;
        var entries;
        try { entries = fs.fs.readdirSync(dir); } catch (e) { return; }
        for (var i = 0; i < entries.length; i++) {
          var full = fs.path.join(dir, entries[i]);
          var stat;
          try { stat = fs.fs.statSync(full); } catch (e) { continue; }
          if (stat.isDirectory()) {
            walk(full, depth + 1);
          } else if (stat.isFile() && stat.size >= 1024 * 1024) {
            var ext = fs.path.extname(entries[i]).toLowerCase();
            if (exts[ext] && !seen[full]) {
              seen[full] = true;
              found.push({ name: entries[i], path: full, size: stat.size });
            }
          }
        }
      };

      for (var r = 0; r < roots.length; r++) {
        for (var s = 0; s < subDirs.length; s++) {
          walk(fs.path.join(roots[r], subDirs[s]), 0);
        }
      }
      found.sort(function (a, b) { return b.size - a.size; });
      return found;
    },

    _walkSizeAsync: function (dirPath, done) {
      var fs = window.FileSystem;
      if (!fs || !fs.fs || !fs.path || !dirPath || !fs.fileExists(dirPath)) {
        done(0);
        return;
      }
      var total = 0;
      var queue = [dirPath];
      var step = function () {
        var processed = 0;
        while (queue.length > 0 && processed < 40) {
          var cur = queue.pop();
          processed++;
          var entries;
          try { entries = fs.fs.readdirSync(cur); } catch (e) { continue; }
          for (var i = 0; i < entries.length; i++) {
            var full = fs.path.join(cur, entries[i]);
            var st;
            try { st = fs.fs.lstatSync(full); } catch (e) { continue; }
            if (st.isSymbolicLink()) continue;
            if (st.isDirectory()) {
              queue.push(full);
            } else if (st.isFile()) {
              total += st.size;
            }
          }
        }
        if (queue.length > 0) {
          setTimeout(step, 4);
        } else {
          done(total);
        }
      };
      setTimeout(step, 0);
    },

    _storageRunId: 0,

    refreshStorageBreakdown: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.formatBytes) return;
      var s = this;
      var runId = ++this._storageRunId;

      var setTxt = function (id, val) {
        var el = document.getElementById(id);
        if (el) el.textContent = val;
      };
      setTxt('storageTotalLabel', 'Calculating...');

      var episodesBytes = 0;
      try {
        if (window.HistoryPanel && window.HistoryPanel.getCacheUsageBytes) {
          episodesBytes += window.HistoryPanel.getCacheUsageBytes();
        }
      } catch (e) {}

      var models = this._scanModelFiles();
      var modelsBytes = 0;
      for (var m = 0; m < models.length; m++) modelsBytes += models[m].size;
      this._renderModels(models);

      var appEpDir = fs.getAppEpisodesStorageDir ? fs.getAppEpisodesStorageDir() : null;
      var pyenvDir = null;
      try {
        var roots = fs.getRuntimeRoots ? fs.getRuntimeRoots() : [];
        for (var r = 0; r < roots.length; r++) {
          var cand = fs.path.join(roots[r], 'pyenv');
          if (fs.fileExists(cand)) { pyenvDir = cand; break; }
        }
      } catch (e) {}

      var finish = function (appEpBytes, runtimeBytes) {
        if (runId !== s._storageRunId) return;
        var epTotal = episodesBytes + appEpBytes;
        var total = epTotal + runtimeBytes + modelsBytes;
        var setPct = function (id, bytes) {
          var el = document.getElementById(id);
          if (!el) return;
          if (total <= 0 || bytes <= 0) { el.style.width = '0%'; return; }
          el.style.width = Math.max(2, Math.round((bytes / total) * 100)) + '%';
        };
        setTxt('storageTotalLabel', fs.formatBytes(total));
        setTxt('storageValEpisodes', fs.formatBytes(epTotal));
        setTxt('storageValRuntime', fs.formatBytes(runtimeBytes));
        setTxt('storageValModels', fs.formatBytes(modelsBytes));
        setPct('storageSegEpisodes', epTotal);
        setPct('storageSegRuntime', runtimeBytes);
        setPct('storageSegModels', modelsBytes);
      };

      s._walkSizeAsync(appEpDir, function (appEpBytes) {
        if (runId !== s._storageRunId) return;
        s._walkSizeAsync(pyenvDir, function (runtimeBytes) {
          finish(appEpBytes, runtimeBytes);
        });
      });
    },

    _renderModels: function (models) {
      var list = document.getElementById('storageModelsList');
      if (!list) return;
      var fs = window.FileSystem;
      if (!models || models.length === 0) {
        list.innerHTML = '<div class="settings-row settings-models-empty">No downloaded AI model weights found.</div>';
        return;
      }
      var html = '';
      for (var i = 0; i < models.length; i++) {
        var m = models[i];
        var safePath = m.path.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        var safeName = m.name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        html += '<div class="settings-row settings-row-inline">';
        html += '<div class="settings-label-stack"><span class="settings-label" title="' + safeName + '">' + safeName + '</span></div>';
        html += '<div class="settings-control settings-control-end">';
        html += '<span class="model-row-meta">' + fs.formatBytes(m.size) + '</span>';
        html += '<button class="button button-small button-danger" onclick="SettingsPanel.deleteModel(\'' + safePath + '\')" title="Delete model weights"><svg class="icon"><use href="#icon-trash"/></svg></button>';
        html += '</div>';
        html += '</div>';
      }
      list.innerHTML = html;
    },

    deleteModel: function (filePath) {
      var fs = window.FileSystem;
      if (!fs || !fs.deleteFile) return;
      var ok = fs.deleteFile(filePath);
      if (window.showToast) {
        window.showToast(ok ? 'Model weights deleted' : 'Could not delete model file', ok ? 'success' : 'error');
      }
      this.refreshStorageBreakdown();
    },

    onUiRadiusChange: function (val) {
      var n = Math.max(0, Math.min(14, parseInt(val, 10) || 0));
      document.documentElement.style.setProperty('--radius', n + 'px');
      var lbl = document.getElementById('uiRadiusValue');
      if (lbl) lbl.textContent = n + 'px';
      if (window.App && window.App.settings) {
        window.App.settings.uiRadius = n;
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
    },

    onCompactModeChange: function (enabled) {
      document.body.classList.toggle('compact-mode', !!enabled);
      if (window.App && window.App.settings) {
        window.App.settings.compactMode = !!enabled;
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
    },

    onAppFontChange: function (fontName) {
      this.applyAppFont(fontName);
      if (window.App && window.App.settings) {
        window.App.settings.appFont = fontName || '';
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
    },

    applyAppFont: function (fontName) {
      var root = document.documentElement;
      var val = String(fontName || '').trim();
      var linkId = 'amv-google-font';
      var existing = document.getElementById(linkId);

      if (!val) {
        root.style.removeProperty('--font');
        root.style.removeProperty('--font-ui');
        if (existing) existing.parentNode.removeChild(existing);
        return;
      }

      if (val === 'system') {
        var sysStack = "'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif";
        root.style.setProperty('--font', sysStack);
        root.style.setProperty('--font-ui', sysStack);
        if (existing) existing.parentNode.removeChild(existing);
        return;
      }

      var url = 'https://fonts.googleapis.com/css2?family=' + encodeURIComponent(val).replace(/%20/g, '+') + ':wght@400;500;600;700&display=swap';
      if (!existing) {
        existing = document.createElement('link');
        existing.id = linkId;
        existing.rel = 'stylesheet';
        document.head.appendChild(existing);
      }
      if (existing.href !== url) existing.href = url;

      var stack = "'" + val.replace(/'/g, '') + "', 'Segoe UI', -apple-system, BlinkMacSystemFont, sans-serif";
      root.style.setProperty('--font', stack);
      root.style.setProperty('--font-ui', stack);
    },

    /* AniFlow-style Cross-CEP HSV Color Picker */
    _cpInit: false,
    _cpH: 142,
    _cpS: 0.83,
    _cpV: 0.77,
    _cpDrag: false,

    _hexToHsv: function (hex) {
      var clean = String(hex || '#22c55e').replace('#', '');
      if (clean.length === 3) clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
      var r = parseInt(clean.slice(0, 2), 16) / 255;
      var g = parseInt(clean.slice(2, 4), 16) / 255;
      var b = parseInt(clean.slice(4, 6), 16) / 255;
      if (isNaN(r) || isNaN(g) || isNaN(b)) return { h: 142, s: 0.83, v: 0.77 };
      var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
      var h = 0;
      if (d !== 0) {
        if (max === r) h = ((g - b) / d) % 6;
        else if (max === g) h = (b - r) / d + 2;
        else h = (r - g) / d + 4;
        h = Math.round(h * 60);
        if (h < 0) h += 360;
      }
      return { h: h, s: max === 0 ? 0 : d / max, v: max };
    },

    _hsvToHex: function (h, s, v) {
      var c = v * s;
      var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
      var m = v - c;
      var r = 0, g = 0, b = 0;
      if (h < 60) { r = c; g = x; }
      else if (h < 120) { r = x; g = c; }
      else if (h < 180) { g = c; b = x; }
      else if (h < 240) { g = x; b = c; }
      else if (h < 300) { r = x; b = c; }
      else { r = c; b = x; }
      var toHex = function (n) {
        var s2 = Math.round((n + m) * 255).toString(16);
        return s2.length < 2 ? '0' + s2 : s2;
      };
      return '#' + toHex(r) + toHex(g) + toHex(b);
    },

    _ensureColorPop: function () {
      if (this._cpInit) return;
      this._cpInit = true;
      var s = this;
      var pop = document.createElement('div');
      pop.id = 'amvColorPop';
      pop.className = 'hidden';
      pop.innerHTML =
        '<div id="amvColorPad"><div id="amvColorPadWhite"></div><div id="amvColorPadBlack"></div><div id="amvColorDot"></div></div>' +
        '<input type="range" id="amvColorHue" min="0" max="360" value="142">' +
        '<div id="amvColorHexRow"><input type="text" id="amvColorHex" maxlength="7" spellcheck="false"></div>' +
        '<div id="amvColorSwatches"></div>';
      document.body.appendChild(pop);

      var swWrap = document.getElementById('amvColorSwatches');
      var quick = ['#22c55e', '#ff2a3c', '#ff7a00', '#eab308', '#38bdf8', '#6366f1', '#ec4899', '#ffffff', '#b8b8b8', '#a855f7', '#06b6d4', '#f43f5e', '#3b82f6', '#10b981'];
      for (var i = 0; i < quick.length; i++) {
        (function (hex) {
          var btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'amv-cp-sw';
          btn.style.background = hex;
          btn.title = hex;
          btn.addEventListener('click', function () {
            var hsv = s._hexToHsv(hex);
            s._cpH = hsv.h; s._cpS = hsv.s; s._cpV = hsv.v;
            s._applyCpHsv(true);
          });
          swWrap.appendChild(btn);
        })(quick[i]);
      }

      var pad = document.getElementById('amvColorPad');
      var hue = document.getElementById('amvColorHue');
      var hexInp = document.getElementById('amvColorHex');

      var updatePad = function (e) {
        var r = pad.getBoundingClientRect();
        if (!r.width || !r.height) return;
        s._cpS = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
        s._cpV = Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height));
        s._applyCpHsv(true);
      };

      pad.addEventListener('mousedown', function (e) {
        e.preventDefault();
        s._cpDrag = true;
        updatePad(e);
      });
      window.addEventListener('mousemove', function (e) {
        if (s._cpDrag) updatePad(e);
      });
      window.addEventListener('mouseup', function () { s._cpDrag = false; });

      hue.addEventListener('input', function () {
        s._cpH = parseInt(hue.value, 10) || 0;
        s._applyCpHsv(true);
      });

      hexInp.addEventListener('input', function () {
        var v = hexInp.value.trim();
        if (v.charAt(0) !== '#') v = '#' + v;
        if (/^#[0-9a-f]{6}$/i.test(v)) {
          var hsv = s._hexToHsv(v);
          s._cpH = hsv.h; s._cpS = hsv.s; s._cpV = hsv.v;
          s._applyCpHsv(true);
        }
      });

      pop.addEventListener('click', function (e) { e.stopPropagation(); });
      document.addEventListener('click', function () { pop.classList.add('hidden'); });
    },

    _applyCpHsv: function (save) {
      var hex = this._hsvToHex(this._cpH, this._cpS, this._cpV);
      var pad = document.getElementById('amvColorPad');
      var dot = document.getElementById('amvColorDot');
      var hue = document.getElementById('amvColorHue');
      var hexInp = document.getElementById('amvColorHex');
      var swatch = document.getElementById('colorPreviewBox');
      if (pad) pad.style.backgroundColor = 'hsl(' + this._cpH + ', 100%, 50%)';
      if (dot) {
        dot.style.left = (this._cpS * 100) + '%';
        dot.style.top = ((1 - this._cpV) * 100) + '%';
      }
      if (hue) hue.value = String(this._cpH);
      if (hexInp && document.activeElement !== hexInp) hexInp.value = hex.toUpperCase();
      if (swatch) swatch.style.background = hex;
      if (save && window.App && window.App.applyAccentColor) {
        var darkGrad = this._hsvToHex(this._cpH, Math.min(1, this._cpS), 0.1);
        window.App.applyAccentColor(hex, darkGrad);
        if (window.StorageManager) window.StorageManager.saveSettings(window.App.settings);
      }
    },

    openColorPicker: function (e, anchor) {
      if (e) e.stopPropagation();
      this._ensureColorPop();
      var pop = document.getElementById('amvColorPop');
      if (!pop) return;
      if (!pop.classList.contains('hidden')) {
        pop.classList.add('hidden');
        return;
      }
      var cur = (window.App && window.App.settings && window.App.settings.accentColor) ? window.App.settings.accentColor : '#22c55e';
      var hsv = this._hexToHsv(cur);
      this._cpH = hsv.h; this._cpS = hsv.s; this._cpV = hsv.v;
      this._applyCpHsv(false);
      pop.classList.remove('hidden');
      var br = anchor.getBoundingClientRect();
      var pr = pop.getBoundingClientRect();
      var left = Math.max(6, Math.min(br.right - pr.width, window.innerWidth - pr.width - 6));
      var top = Math.max(6, Math.min(br.bottom + 6, window.innerHeight - pr.height - 6));
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    },

    openOutputDir: function () {
      var fs = window.FileSystem;
      if (!fs || !fs.childProcess || !fs.os || !fs.path) return;
      var dir = (window.App && window.App.settings && window.App.settings.outputDir)
        ? window.App.settings.outputDir
        : fs.path.join(fs.os.homedir(), 'Downloads', 'AMVerge');
      if (!fs.fileExists(dir)) fs.createFolder(dir);
      var cmd = process.platform === 'win32'
        ? 'explorer "' + dir.replace(/"/g, '') + '"'
        : 'open "' + dir.replace(/"/g, '\\"') + '"';
      fs.childProcess.exec(cmd);
    },

    syncScoutSettings: function (settings) {
      var s = settings || (window.App && window.App.settings) || {};
      var scoutEnableBox = document.getElementById('settingsEnableScout');
      if (scoutEnableBox) scoutEnableBox.checked = s.sceneScoutEnabled !== false;
      var scoutAutoUp = document.getElementById('settingsScoutAutoUpgrade');
      if (scoutAutoUp) scoutAutoUp.checked = s.scoutAutoUpgradeDatabases !== false;
      var scoutBackupUp = document.getElementById('settingsScoutBackupUpgrade');
      if (scoutBackupUp) scoutBackupUp.checked = s.scoutBackupBeforeUpgrade !== false;
      this.updateScoutBackupWarn();
    },

    updateScoutBackupWarn: function () {
      var autoUpEl = document.getElementById('settingsScoutAutoUpgrade');
      var backupEl = document.getElementById('settingsScoutBackupUpgrade');
      var warnEl = document.getElementById('settingsScoutNoBackupWarn');
      if (!warnEl) return;
      var autoOn = autoUpEl ? !!autoUpEl.checked : true;
      var backupOn = backupEl ? !!backupEl.checked : true;
      warnEl.style.display = (autoOn && !backupOn) ? '' : 'none';
    },

    onScoutUpgradeSettingChange: function () {
      this.updateScoutBackupWarn();
      if (window.App && typeof window.App.saveSettings === 'function') {
        window.App.saveSettings();
      }
    },

    refreshSystemStatus: function () {
      if (window.App && typeof window.App.detectEnvironment === 'function') {
        window.App.detectEnvironment();
      } else if (window.App && typeof window.App.checkSetup === 'function') {
        window.App.checkSetup();
      }
      if (window.showToast) window.showToast('Refreshing system status...', 'info');
    },

    copySystemInfo: function () {
      var getText = function (id) {
        var el = document.getElementById(id);
        return el ? el.textContent.trim() : 'Unknown';
      };
      var lines = [
        'AMVerge Extension System Info',
        'Platform: ' + (typeof process !== 'undefined' ? process.platform + ' ' + process.arch : navigator.platform),
        'Python: ' + getText('sysPythonStatus'),
        'amverge: ' + getText('sysAmvergeStatus'),
        'GPU: ' + getText('sysGpuStatus'),
        'GPU decode: ' + getText('sysGpuDecodeStatus')
      ];
      var interp = getText('sysInterpreter');
      if (interp) lines.push('Interpreter: ' + interp);
      var text = lines.join('\n');

      var ok = false;
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand('copy');
        document.body.removeChild(ta);
      } catch (e) {}
      if (window.showToast) {
        window.showToast(ok ? 'System info copied to clipboard' : 'Could not copy system info', ok ? 'success' : 'error');
      }
    },

    _buildColorPresets: function () {
      var grid = document.getElementById('colorPresetsGrid');
      if (!grid) return;
      grid.innerHTML = '';
      for (var i = 0; i < COLOR_PRESETS.length; i++) {
        var swatch = document.createElement('div');
        swatch.className = 'color-preset-item';
        swatch.style.background = COLOR_PRESETS[i].accent;
        swatch.dataset.color = COLOR_PRESETS[i].accent;
        (function (preset) {
          swatch.addEventListener('click', function () {
            if (window.App) window.App.setThemePreset(preset.accent, preset.gradient);
          });
        })(COLOR_PRESETS[i]);
        grid.appendChild(swatch);
      }
    },

    updateSystemStatus: function (status) {
      var pyEl = document.getElementById('sysPythonStatus');
      var amvEl = document.getElementById('sysAmvergeStatus');
      var gpuEl = document.getElementById('sysGpuStatus');

      var decodeEl = document.getElementById('sysGpuDecodeStatus');
      var envEl = document.getElementById('sysInterpreter');

      if (status) {
        // green marks a check that passed; the text itself carries no symbol
        if (pyEl) pyEl.textContent = status.python || 'Unknown';
        if (pyEl) pyEl.style.color = status.pythonOk ? 'var(--accent)' : '';
        if (amvEl) amvEl.textContent = status.amverge || 'Unknown';
        if (amvEl) amvEl.style.color = status.amvergeOk ? 'var(--accent)' : '';
        if (gpuEl) gpuEl.textContent = status.gpu || 'Unknown';
        if (decodeEl) {
          decodeEl.textContent = status.gpuDecode || 'Unknown';
          decodeEl.style.color = status.gpuDecodeOn ? 'var(--accent)' : '';
        }
        var decodeBtn = document.getElementById('gpuDecodeBtn');
        if (decodeBtn) decodeBtn.textContent = status.gpuDecodeOn ? 'Disable' : 'Enable';
        if (envEl) envEl.textContent = status.interpreter || '';
      } else {
        if (pyEl) { pyEl.textContent = 'Not checked'; pyEl.style.color = ''; }
        if (amvEl) { amvEl.textContent = 'Not checked'; amvEl.style.color = ''; }
        if (gpuEl) { gpuEl.textContent = 'Not checked'; gpuEl.style.color = ''; }
        if (decodeEl) { decodeEl.textContent = 'Not checked'; decodeEl.style.color = ''; }
        if (envEl) envEl.textContent = '';
      }
    }
  };

  window.SettingsPanel = SettingsPanel;
})();
