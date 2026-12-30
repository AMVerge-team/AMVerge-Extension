(function () {
  var App = {
    settings: {
      pythonPath: '',
      outputDir: '',
      appRuntimePath: '',
      appEpisodesPath: '',
      detectionMethod: 'keyframe_detection',
      layerPrefix: 'AMVerge_',
      autoScale: true,
      accentColor: '#22c55e',
      backgroundGradient: '#001a00',
      backgroundImagePath: null,
      backgroundOpacity: 1.0,
      backgroundBlur: 0,
      gridPreviewSpeed: 1.0,
      showClipTimestamps: true,
      syncThemeWithApp: false,
      maxCacheGB: 20,
      depthPassEnabled: false,
      upscalePassEnabled: false,
      appFont: '',
      uiRadius: 8,
      compactMode: false,
      theme: 'dark',
      sceneScoutEnabled: true,
      scoutComputeDevice: 'auto',
      scoutIndexingQuality: 'balanced',
      scoutAutoUpgradeDatabases: true,
      scoutBackupBeforeUpgrade: true
    },

    _currentVideo: null,
    _currentOutputDir: null,
    _currentScenes: [],
    _importedCount: 0,
    _selectedLayerInfo: null,
    _layerPollTimer: null,
    _fetchingLayer: false,
    _lastLayerRaw: '',

    init: function () {
      dbg('info', 'App', 'Initializing AMVerge...');

      this.loadSettings();
      this.applyHostBranding();
      this.initModules();
      window.SettingsPanel.populate(this.settings);
      this.bindEvents();
      this.bindColorPickerEvents();
      this.applyAccentColor(this.settings.accentColor, this.settings.backgroundGradient);
      this.applyBackgroundMedia();
      this.applyTimestampVisibility(this.settings.showClipTimestamps !== false);
      if (window.ToolsPanel && window.ToolsPanel.syncVisibility) {
        window.ToolsPanel.syncVisibility();
      }
      if (window.ScoutPanel && window.ScoutPanel.syncVisibility) {
        window.ScoutPanel.syncVisibility();
      }
      if (this.settings.syncThemeWithApp) {
        this.syncThemeFromApp(false);
        this.startThemeSyncWatcher();
      }
      this.startLayerPoll();

      var s = this;
      window.addEventListener('focus', function () {
        if (s.settings.syncThemeWithApp) {
          s.syncThemeFromApp(false);
        }
      });
      document.addEventListener('visibilitychange', function () {
        if (!document.hidden && s.settings.syncThemeWithApp) {
          s.syncThemeFromApp(false);
        }
      });

      if (!window.ToolsSetup.isComplete()) {
        window.ToolsSetup.show();
      } else {
        document.getElementById('app').style.display = '';
        this.switchTab('home');
        setTimeout(function () {
          s.runDoctor();
        }, 600);
      }

      // banner sits in the main ui, so a run during setup shows once setup ends
      window.UpdateCheck.run();

      dbg('info', 'App', 'AMVerge ready');
    },

    isPremiereHost: function () {
      try {
        if (window.csInterface && window.csInterface.getHostEnvironment) {
          var env = window.csInterface.getHostEnvironment();
          if (env && env.appId === 'PPRO') return true;
        }
        if (window.__adobe_cep__ && window.__adobe_cep__.getHostEnvironment) {
          var raw = JSON.parse(window.__adobe_cep__.getHostEnvironment() || '{}');
          if (raw && raw.appId === 'PPRO') return true;
        }
      } catch (e) {}
      return false;
    },

    getHostDisplayName: function () {
      return this.isPremiereHost() ? 'Premiere Pro' : 'After Effects';
    },

    getHostShortName: function () {
      return this.isPremiereHost() ? 'Pr' : 'AE';
    },

    applyHostBranding: function () {
      if (!this.isPremiereHost()) return;
      var setupRoot = document.getElementById('setup-gate');
      if (setupRoot) {
        var nodes = setupRoot.querySelectorAll('p');
        for (var i = 0; i < nodes.length; i++) {
          nodes[i].textContent = nodes[i].textContent.replace(/After Effects/g, 'Premiere Pro');
        }
      }
      var pillLocal = document.getElementById('sourcePillLocal');
      if (pillLocal) {
        pillLocal.title = 'Detect scenes directly in Premiere Pro';
        var span = pillLocal.querySelector('span');
        if (span) span.textContent = 'Pr Local';
      }
      var importBtn = document.getElementById('importToAeBtn');
      if (importBtn) {
        importBtn.innerHTML = '<svg class="icon"><use href="#icon-import"/></svg><span>Import Selected to Pr</span>';
      }
    },

    initModules: function () {
      window.ConsolePanel.init();
      window.ImportPanel.init(this);
      window.ClipsPanel.init(this);
      window.PreviewPanel.init(this);
      window.SettingsPanel.init(this);
      window.AiInstallModal.init(this);
      window.ToolsSetup.init(this);
      if (window.ToolsPanel) window.ToolsPanel.init();
      if (window.ScoutPanel) window.ScoutPanel.init();
      window.HistoryPanel.init(this);
      window.CutProgressCard.init();
      window.CustomSelect.enhanceAll();

      var s = this;
      window.ClipsPanel.onSelectionChange(function (count) {
        window.PreviewPanel.updateImportBtn(count);
      });
    },

    bindEvents: function () {
      var s = this;
      this.bindPreviewResizer();

      document.addEventListener('mousedown', function (e) {
        var popover = document.getElementById('colorPickerPopover');
        var container = document.getElementById('colorPickerContainer');
        if (popover && container && popover.style.display !== 'none') {
          if (!container.contains(e.target)) {
            popover.style.display = 'none';
            s._setPickerOpen(popover, false);
          }
        }
      });
      document.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') {
          var about = document.getElementById('aboutModal');
          if (about && about.classList.contains('open')) {
            s.closeAbout();
          }
        }
      });
    },

    _PREVIEW_MIN: 150,
    _PREVIEW_MAX: 520,
    _previewHeight: 260,

    bindPreviewResizer: function () {
      var s = this;
      var divider = document.getElementById('mainDivider');
      var layout = document.getElementById('splitLayout');
      if (!divider || !layout) return;

      var stored = parseInt(window.StorageManager.getItem('previewHeight', ''), 10);
      if (!isNaN(stored)) this._previewHeight = stored;
      var collapsed = window.StorageManager.getItem('previewCollapsed', '0') === '1';
      this.setPreviewHeight(collapsed ? 0 : this._previewHeight);
      this.watchPlayerWidth();

      divider.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        e.preventDefault();
        divider.classList.add('dragging');

        var pane = document.getElementById('rightPane');
        var startY = e.clientY;
        var startHeight = collapsed ? 0 : pane.offsetHeight;

        function onMove(e2) {
          s.setPreviewHeight(startHeight + (e2.clientY - startY));
        }
        function onUp() {
          divider.classList.remove('dragging');
          collapsed = layout.classList.contains('preview-collapsed');
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          window.StorageManager.setItem('previewCollapsed', collapsed ? '1' : '0');
          if (!collapsed) {
            window.StorageManager.setItem('previewHeight', String(s._previewHeight));
          }
        }

        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });

      // double click toggles, for anyone who would rather not drag
      divider.addEventListener('dblclick', function () {
        var isCollapsed = layout.classList.contains('preview-collapsed');
        s.setPreviewHeight(isCollapsed ? s._previewHeight : 0);
        collapsed = !isCollapsed;
        window.StorageManager.setItem('previewCollapsed', collapsed ? '1' : '0');
      });
    },

    setPreviewHeight: function (px) {
      var layout = document.getElementById('splitLayout');
      if (!layout) return;

      // anything under the minimum snaps shut, so there is no unusable sliver
      if (px < this._PREVIEW_MIN) {
        layout.classList.add('preview-collapsed');
        layout.style.setProperty('--preview-height', '0px');
        if (window.VideoPlayer) window.VideoPlayer.clear();
        return;
      }

      var height = Math.min(this._PREVIEW_MAX, px);
      this._previewHeight = height;
      layout.classList.remove('preview-collapsed');
      layout.style.setProperty('--preview-height', height + 'px');
      this.syncPlayerWidth();
    },

    // the player gets its width from 16:9 against the pane height, so matching
    // it means measuring. drives --player-width for the import button
    syncPlayerWidth: function () {
      var win = document.getElementById('previewWindow');
      var container = document.getElementById('previewContainer');
      if (!win || !container) return;
      var width = win.offsetWidth;
      if (width > 0) container.style.setProperty('--player-width', width + 'px');
    },

    watchPlayerWidth: function () {
      var s = this;
      var win = document.getElementById('previewWindow');
      if (!win) return;
      if (typeof ResizeObserver === 'function') {
        new ResizeObserver(function () { s.syncPlayerWidth(); }).observe(win);
      } else {
        window.addEventListener('resize', function () { s.syncPlayerWidth(); });
      }
      s.syncPlayerWidth();
    },

    bindColorPickerEvents: function () {
      var hexInput = document.getElementById('hexInput');
      if (!hexInput) return;
      var debouncedSet = window._debounce(function () {
        App.setAccentColor('#' + this.value);
      }, 100);
      hexInput.addEventListener('input', debouncedSet);
    },

    // --- Tab switching ---
    switchTab: function (tab) {
      var pages = ['home', 'scout', 'tools', 'console', 'settings', 'history', 'changelog'];
      for (var i = 0; i < pages.length; i++) {
        var el = document.getElementById('page-' + pages[i]);
        if (el) el.classList.toggle('active', pages[i] === tab);
      }
      var btns = document.querySelectorAll('.sidebar-btn[data-page]');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].dataset.page === tab);
      }
      if (tab === 'console') {
        if (window.ConsolePanel) window.ConsolePanel.activate();
      } else {
        if (window.ConsolePanel) window.ConsolePanel.deactivate();
      }
      if (tab === 'scout') {
        if (window.ScoutPanel && window.ScoutPanel.onActivate) window.ScoutPanel.onActivate();
      } else {
        if (window.ScoutPanel && window.ScoutPanel.onDeactivate) window.ScoutPanel.onDeactivate();
      }
      if (tab === 'tools' || tab === 'settings') {
        if (window.ToolsPanel) window.ToolsPanel.refreshPackStatus();
        if (tab === 'settings' && window.ScoutPanel) window.ScoutPanel.refreshPackStatus();
      }
      if (tab === 'history') {
        if (window.HistoryPanel) window.HistoryPanel.render();
      }
      if (tab === 'changelog') {
        if (window.ChangelogPanel) window.ChangelogPanel.render();
      }
    },

    /** logo: back to the import screen, keeping the episode loaded so the home
     *  button can return to it. a run in progress owns the screen and is left alone */
    showImportScreen: function () {
      this.switchTab('home');
      if (window.AmvergeHandler && window.AmvergeHandler.isRunning()) return;
      document.getElementById('scenePanel').style.display = 'none';
      document.getElementById('importArea').style.display = '';
      window.ImportPanel.showIdle();
    },

    /** home button: back to the grid of the last episode, or the import screen if none */
    goHome: function () {
      this.switchTab('home');
      if (window.AmvergeHandler && window.AmvergeHandler.isRunning()) return;
      if (!this._currentScenes || !this._currentScenes.length) return;
      document.getElementById('importArea').style.display = 'none';
      document.getElementById('scenePanel').style.display = '';
      window.ImportPanel.hide();
    },

    showAbout: function () {
      var modal = document.getElementById('aboutModal');
      if (modal) {
        modal.classList.add('open');
        modal.setAttribute('aria-hidden', 'false');
      }
      var verEl = document.getElementById('aboutVersionLabel');
      if (verEl && window.UpdateCheck && window.UpdateCheck.getInstalledVersion) {
        var ver = window.UpdateCheck.getInstalledVersion();
        if (ver) verEl.textContent = 'v' + ver;
      }
      var logEl = document.getElementById('aboutChangelogBody');
      if (logEl && window.UpdateCheck && window.UpdateCheck.fetchSharedChangelog) {
        window.UpdateCheck.fetchSharedChangelog(function (entry) {
          if (!entry) {
            var local = (window.ChangelogPanel && window.ChangelogPanel.entries && window.ChangelogPanel.entries[0]) ? window.ChangelogPanel.entries[0] : null;
            if (local) {
              var localBullets = [].concat(local.added || [], local.improved || [], local.fixed || []);
              entry = { version: 'Extension v' + local.version + (local.title ? ' - ' + local.title : ''), bullets: localBullets.slice(0, 6) };
            } else {
              logEl.innerHTML = '<p class="about-changelog-status">Changelog unavailable offline.</p>';
              return;
            }
          }
          logEl.innerHTML = '';
          var heading = document.createElement('p');
          heading.className = 'about-changelog-version';
          var strong = document.createElement('strong');
          strong.textContent = entry.version;
          heading.appendChild(strong);
          logEl.appendChild(heading);
          if (entry.bullets && entry.bullets.length) {
            var ul = document.createElement('ul');
            for (var i = 0; i < entry.bullets.length; i++) {
              var li = document.createElement('li');
              li.textContent = entry.bullets[i];
              ul.appendChild(li);
            }
            logEl.appendChild(ul);
          }
        });
      }
    },

    closeAbout: function () {
      var modal = document.getElementById('aboutModal');
      if (modal) {
        modal.classList.remove('open');
        modal.setAttribute('aria-hidden', 'true');
      }
    },

    copyAboutVersion: function () {
      var ver = (window.UpdateCheck && window.UpdateCheck.getInstalledVersion) ? window.UpdateCheck.getInstalledVersion() : '';
      var text = 'AMVerge Extension' + (ver ? ' v' + ver : '');
      try {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        if (window.showToast) window.showToast('Copied ' + text, 'info');
      } catch (e) {}
    },

    openExternalUrl: function (url) {
      if (window.__adobe_cep__ && window.__adobe_cep__.openURLInDefaultBrowser) {
        window.__adobe_cep__.openURLInDefaultBrowser(url);
      } else if (window.FileSystem && window.FileSystem.childProcess) {
        var cmd = process.platform === 'win32' ? 'start "" "' + url + '"' : 'open "' + url + '"';
        window.FileSystem.childProcess.exec(cmd);
      }
    },

    cancelDetection: function () {
      if (window.AmvergeHandler && window.AmvergeHandler.isRunning()) {
        window.AmvergeHandler.cancel();
        document.getElementById('importArea').style.display = '';
        window.ImportPanel.showIdle();
        document.getElementById('scenePanel').style.display = 'none';
        window.showToast('Detection cancelled', 'info');
      }
    },

    startLayerPoll: function () {
      var s = this;
      if (s._layerPollTimer) clearInterval(s._layerPollTimer);
      s._layerPollTimer = setInterval(function () { s.refreshSelectedLayer(); }, 2000);
      s.refreshSelectedLayer();
    },

    stopLayerPoll: function () {
      if (this._layerPollTimer) {
        clearInterval(this._layerPollTimer);
        this._layerPollTimer = null;
      }
    },

    refreshSelectedLayer: function () {
      var s = this;
      if (!window.__adobe_cep__ || !window.__adobe_cep__.evalScript) return;
      if (this._fetchingLayer) return;
      this._fetchingLayer = true;
      window.__adobe_cep__.evalScript('getSelectedLayerInfo()', function (raw) {
        s._fetchingLayer = false;
        raw = raw || '{}';
        if (raw === s._lastLayerRaw) return;
        s._lastLayerRaw = raw;
        try {
          s._selectedLayerInfo = JSON.parse(raw);
        } catch (e) {
          s._selectedLayerInfo = null;
        }
        s.updateLayerInfoDisplay();
        if (window.ToolsPanel && s._selectedLayerInfo) window.ToolsPanel.onLayerSelectionChanged(s._selectedLayerInfo);
      });
    },

    /** the detect button always shows: greyed with a hint until a video layer is selected, then names it by its number */
    updateLayerInfoDisplay: function () {
      var btn = document.getElementById('detectActiveLayerBtn');
      var label = document.getElementById('detectLayerLabel');
      var layer = this._selectedLayerInfo;
      var isPpro = this.isPremiereHost();
      var itemWord = isPpro ? 'Clip' : 'Layer';
      var itemWordLower = isPpro ? 'clip' : 'layer';
      // a timeline layer only: host.jsx also reports project-panel or viewer footage, which carries no layer index
      var ready = Boolean(layer && layer.ok && layer.filePath && layer.layerIndex);
      var name = ready ? (layer.layerName || layer.name || 'Footage') : '';
      var number = ready ? (isPpro ? ': ' + name : ' #' + layer.layerIndex) : '';

      if (btn) {
        btn.disabled = !ready;
        // the full layer name is on hover, since the button only shows its number
        var hostName = this.getHostDisplayName();
        btn.title = ready ? 'Detect scenes in ' + name : 'Select a video ' + itemWordLower + ' in ' + hostName;
      }
      if (label) label.textContent = ready ? 'Detect Selected ' + itemWord + number : 'Select a ' + itemWordLower + ' to detect its scenes';
    },

    startImportFromActiveLayer: function () {
      var layer = this._selectedLayerInfo;
      if (layer && layer.ok && layer.filePath && layer.layerIndex) {
        this.runDetection(layer.filePath);
      } else {
        var hostName = this.getHostDisplayName();
        var itemWordLower = this.isPremiereHost() ? 'clip' : 'layer';
        window.showToast('Select a video ' + itemWordLower + ' in ' + hostName + ' first', 'warn');
      }
    },

    // --- Import video ---
    startImport: function () {
      var homeDir = window.FileSystem ? window.FileSystem.getHomeDir() : '';
      var videoPath = window.FileSystem ? window.FileSystem.chooseFile('Select video to detect scenes', homeDir) : '';
      if (!videoPath) return;
      this.runDetection(videoPath);
    },

    closeCacheFullModal: function () {
      this._pendingDetectionVideo = null;
      var modal = document.getElementById('cacheFullModal');
      if (modal) modal.style.display = 'none';
    },

    openHistoryFromCacheModal: function () {
      this.closeCacheFullModal();
      this.showPage('history');
    },

    continuePendingDetection: function () {
      var videoPath = this._pendingDetectionVideo;
      this.closeCacheFullModal();
      if (videoPath) this.runDetection(videoPath, true);
    },

    runDetection: function (videoPath, forceProceed) {
      if (!forceProceed && window.HistoryPanel && window.HistoryPanel.isCacheFull) {
        var check = window.HistoryPanel.isCacheFull(this.settings.maxCacheGB);
        if (check.full) {
          this._pendingDetectionVideo = videoPath;
          var usedStr = window.FileSystem && window.FileSystem.formatBytes
            ? window.FileSystem.formatBytes(check.usedBytes)
            : Math.round(check.usedBytes / (1024 * 1024 * 1024)) + ' GB';
          var desc = document.getElementById('cacheFullDesc');
          if (desc) {
            desc.textContent = 'Episode cache is using ' + usedStr + ' (limit: ' + this.settings.maxCacheGB + ' GB). ' +
              'Clear old episodes in History, raise the limit in Settings, or continue anyway.';
          }
          var modal = document.getElementById('cacheFullModal');
          if (modal) modal.style.display = '';
          return;
        }
      }

      var s = this;
      this._currentVideo = videoPath;
      this._currentScenes = [];
      this._importedCount = 0;

      // one folder per episode, also under a custom output directory: history evicts
      // runs by deleting their folder, which must never take another run or the user's files
      var outputDir = this.settings.outputDir;
      if (window.FileSystem && window.FileSystem.path && window.FileSystem.os) {
        var base = outputDir || window.FileSystem.path.join(window.FileSystem.getTempDir(), 'AMVerge');
        outputDir = window.FileSystem.path.join(base, window.FileSystem.getEpisodeFolderName(videoPath));
      }
      // kept so deleting this run from history can close the open episode
      this._currentOutputDir = outputDir;

      window.ImportPanel.showProgress();
      document.getElementById('scenePanel').style.display = 'none';

      // set once phase 1 hands the grid over, so the completion path knows to
      // merge into a grid the user may already have been picking clips in
      this._gridLive = false;
      window.CutProgressCard.reset();

      window.AmvergeHandler.detect(videoPath, outputDir, {
        method: this.settings.detectionMethod,
        threshold: this.settings.threshold || 0.5,
        // unset by default, which the handler reads as "use NVDEC if the shared
        // environment has it". set it to 'ffmpeg' to force the software path
        decodeMethod: this.settings.decodeMethod || '',
        cli: this._resolveCliCandidates()
      }, {
        onProgress: function (pct, msg, stage) {
          window.ImportPanel.setProgress(pct, msg);
        },

        // the full scene list arrives before any clip is cut. held until phase
        // 1, because a grid of tiles with nothing behind them is not useful
        onInitialClips: function (clips) {
          s._currentScenes = clips;
        },

        onClipReady: function (idx, clipPath, mode) {
          for (var i = 0; i < s._currentScenes.length; i++) {
            var sc = s._currentScenes[i];
            var sIdx = sc.scene_index !== undefined ? sc.scene_index : i;
            if (sIdx !== idx) continue;
            sc.clip_path = clipPath;
            sc.path = clipPath;
            break;
          }
          // anything arriving after the grid is live belongs to the slow phase,
          // whatever cut mode it used, so the log follows the phase not the mode
          if (s._gridLive) {
            window.ClipsPanel.applyClip(idx, clipPath, mode);
            window.CutProgressCard.log('scene ' + (idx + 1) + ' · ' + (mode || 'done'));
          }
        },

        onThumbnail: function (idx) {
          if (s._gridLive) window.ClipsPanel.markThumbnail(idx);
        },

        // the lossless clips are all cut. everything left is a re-encode, which
        // is the slow half, so the grid opens now and that runs behind it
        onPhase1Complete: function () {
          s._gridLive = true;
          window.ClipsPanel.loadScenes(s._currentScenes);
          document.getElementById('importArea').style.display = 'none';
          document.getElementById('scenePanel').style.display = '';
          window.ImportPanel.hide();
        },

        onReencodeProgress: function (done, total) {
          if (!total) return;
          if (!window.CutProgressCard.isVisible() && done < total) {
            window.CutProgressCard.show('Re-encoding ' + total + ' clips');
          }
          window.CutProgressCard.setProgress(done, total);
        },

        onComplete: function (result) {
          var scenes = result.scenes || [];

          if (s._gridLive) {
            // the grid has been up since phase 1, so fold the finished paths
            // and thumbnails in rather than rebuilding and losing the selection
            window.ClipsPanel.mergeScenes(scenes);
            s._currentScenes = window.ClipsPanel._scenes;
            if (window.CutProgressCard.isVisible()) {
              window.CutProgressCard.finish('Clips ready');
            }
          } else {
            if (scenes.length > 0) {
              s._currentScenes = scenes;
              window.ClipsPanel.loadScenes(scenes);
            }
            document.getElementById('importArea').style.display = 'none';
            document.getElementById('scenePanel').style.display = '';
            window.ImportPanel.hide();
          }

          window.HistoryPanel.addRun(videoPath, outputDir, scenes.length, s.settings.detectionMethod);
          window.showToast('Detected ' + scenes.length + ' scenes', 'success');
        },
        onError: function (err) {
          window.CutProgressCard.hide();

          // the lossless clips still work, so keep the grid and just report
          if (s._gridLive) {
            window.showToast('Some clips failed to cut: ' + err, 'error');
            dbg('error', 'App', err);
            return;
          }

          document.getElementById('importArea').style.display = '';
          document.getElementById('scenePanel').style.display = 'none';
          // restore the idle controls, not just the container that holds them
          window.ImportPanel.showIdle();

          // a missing AI pack is a setup problem, not a failure to report as
          // one, so it offers the install instead of a red toast
          if (window.AiInstallModal && window.AiInstallModal.looksLikeMissingMlPack(err)) {
            window.AiInstallModal.open();
            dbg('warn', 'App', 'AI pack missing: ' + err);
            return;
          }

          window.showToast('Detection failed: ' + err, 'error');
          dbg('error', 'App', err);
        }
      });
    },

    /** how to invoke the CLI: `{ command, prefix }`.
     *
     * The console script is preferred over `python -m amverge` everywhere it
     * exists. A wheel install does not necessarily ship `amverge/__main__.py`,
     * and `-m` then fails outright with "package cannot be directly executed",
     * which is exactly what the app's own venv does. The script is generated
     * from the project entry point, so it is always present.
     *
     * Order: an explicit setting, then the desktop app's AI venv so a pack
     * installed in the app is shared here, then PATH.
     */
    _resolveCli: function () {
      return this._resolveCliCandidates()[0];
    },

    /** every CLI worth trying, in the same preference order.
     *
     * Detection has to run in one specific environment, the one holding the AI
     * packs, so it takes the first of these and stops. Preview proxies only
     * need ffmpeg, and the preferred CLI is often an older release than a local
     * checkout, so that path walks the whole list until one knows the command.
     */
    _resolveCliCandidates: function () {
      var fs = window.FileSystem;
      var list = [];

      if (this.settings.pythonPath) {
        var sibling = fs && fs.siblingCliFor ? fs.siblingCliFor(this.settings.pythonPath) : null;
        if (sibling) list.push({ command: sibling, prefix: [] });
        else list.push({ command: this.settings.pythonPath, prefix: ['-m', 'amverge'] });
      }

      if (fs && fs.getAppAiCli) {
        var shared = fs.getAppAiCli();
        if (shared) {
          dbg('info', 'App', 'Using desktop app AI environment: ' + shared);
          list.push({ command: shared, prefix: [] });
        }
      }

      // PATH, console script first. spawning a name that is not installed just
      // raises ENOENT, which the caller treats as "try the next one"
      list.push({ command: 'amverge', prefix: [] });
      list.push({ command: 'python', prefix: ['-m', 'amverge'] });
      return list;
    },

    /** the interpreter behind `_resolveCli`, for anything that needs pip */
    _resolvePython: function () {
      if (this.settings.pythonPath) return this.settings.pythonPath;
      if (window.FileSystem && window.FileSystem.getAppAiPython) {
        var shared = window.FileSystem.getAppAiPython();
        if (shared) return shared;
      }
      return 'python';
    },

    // --- Scene selection & preview ---
    selectScene: function (idx) {
      var scene = null;
      for (var i = 0; i < this._currentScenes.length; i++) {
        var s = this._currentScenes[i];
        var sidx = s.scene_index !== undefined ? s.scene_index : i;
        if (sidx === idx) { scene = s; break; }
      }
      if (scene) {
        window.PreviewPanel.showScene(scene);
      } else {
        // a silent miss here was indistinguishable from a broken preview
        dbg('error', 'App', 'No scene matching idx=' + idx +
            ' among ' + this._currentScenes.length + ' scenes');
      }
      // deliberately does not touch the selection: focusing a clip to look at
      // it must not discard what the user has ticked for export
    },

    // --- Source Mode (AE Local vs AMVerge App) ---
    _activeSource: 'local',
    _localSavedState: null,
    _appSavedState: null,

    refreshAppSyncView: function () {
      if (window.HistoryPanel && window.HistoryPanel.syncFromDesktopApp) {
        window.HistoryPanel.syncFromDesktopApp();
      }
      var list = document.getElementById('appSyncQuickList');
      if (!list) return;
      var eps = (window.HistoryPanel && window.HistoryPanel._appEpisodes) ? window.HistoryPanel._appEpisodes.slice(0, 4) : [];
      if (!eps.length) {
        list.innerHTML = '';
        return;
      }
      var html = '';
      for (var i = 0; i < eps.length; i++) {
        var ep = eps[i];
        var name = ep.videoPath.split('\\').pop().split('/').pop() || ep.videoPath;
        var safeName = name.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        var safeManifest = ep.manifestPath ? ep.manifestPath.replace(/\\/g, '\\\\').replace(/'/g, "\\'") : '';
        var safeDir = ep.outputDir.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        var cnt = ep.sceneCount === 1 ? '1 scene' : ep.sceneCount + ' scenes';
        html += '<div class="app-sync-ep-row" onclick="HistoryPanel.loadItem(\'' + safeManifest + '\', \'' + safeDir + '\')" title="Open ' + safeName + '">' +
          '<span class="app-sync-ep-name">' + safeName + '</span>' +
          '<span class="app-sync-ep-meta">' + cnt + '</span>' +
        '</div>';
      }
      list.innerHTML = html;
    },

    setSourceMode: function (mode) {
      if (this._activeSource === mode) return;

      var prev = this._activeSource;
      var activePtr = window.HistoryPanel && window.HistoryPanel._activeEpisodePointer;
      // Save current view state before switching
      var currentState = {
        scenes: this._currentScenes.slice(),
        video: this._currentVideo,
        outputDir: this._currentOutputDir,
        gridLive: !!this._gridLive,
        pointerKey: prev === 'app' && window.HistoryPanel ? window.HistoryPanel._activeEpisodeKey : null
      };

      if (prev === 'local') {
        this._localSavedState = currentState;
      } else {
        this._appSavedState = currentState;
      }

      this._activeSource = mode;

      var pillLocal = document.getElementById('sourcePillLocal');
      var pillApp = document.getElementById('sourcePillApp');
      var pillGroup = document.getElementById('sourcePillGroup');
      if (pillGroup) pillGroup.setAttribute('data-source', mode);

      var pageHome = document.getElementById('page-home');
      if (pageHome) pageHome.setAttribute('data-source', mode);
      if (mode === 'app') this.refreshAppSyncView();
      if (pillLocal) {
        pillLocal.classList.toggle('active', mode === 'local');
        pillLocal.setAttribute('aria-selected', mode === 'local' ? 'true' : 'false');
      }
      if (pillApp) {
        pillApp.classList.toggle('active', mode === 'app');
        pillApp.setAttribute('aria-selected', mode === 'app' ? 'true' : 'false');
      }

      if (mode === 'local') {
        if (this._localSavedState && this._localSavedState.scenes.length > 0) {
          this._currentScenes = this._localSavedState.scenes;
          this._currentVideo = this._localSavedState.video;
          this._currentOutputDir = this._localSavedState.outputDir;
          this._gridLive = this._localSavedState.gridLive;
          window.ClipsPanel.loadScenes(this._currentScenes);
          window.PreviewPanel.clearPreview();
          document.getElementById('importArea').style.display = 'none';
          document.getElementById('scenePanel').style.display = '';
          window.ImportPanel.hide();
        } else {
          this.closeEpisode();
        }
      } else {
        // App Sync Mode: prefer live desktop pointer when present or changed
        var targetState = this._appSavedState;
        var ptrKey = window.HistoryPanel ? window.HistoryPanel._activeEpisodeKey : null;
        if (targetState && targetState.scenes.length > 0 && (!activePtr || targetState.pointerKey === ptrKey)) {
          this._currentScenes = targetState.scenes;
          this._currentVideo = targetState.video;
          this._currentOutputDir = targetState.outputDir;
          this._gridLive = false;
          window.ClipsPanel.loadScenes(this._currentScenes);
          window.PreviewPanel.clearPreview();
          document.getElementById('importArea').style.display = 'none';
          document.getElementById('scenePanel').style.display = '';
          window.ImportPanel.hide();
        } else if (window.HistoryPanel && window.HistoryPanel.loadActiveDesktopEpisode) {
          var loaded = window.HistoryPanel.loadActiveDesktopEpisode({ silentToast: false });
          if (!loaded) {
            window.showToast('No active episode open in AMVerge Desktop App', 'info');
            this.closeEpisode();
          }
        }
      }
    },

    // the pill no longer shows a live dot or scene count; kept because HistoryPanel's sync loop still calls it
    updateAppBadge: function () {},

    /** back to the import screen, dropping the loaded episode.
     *
     * The panel otherwise has no way out of a loaded episode: once the scene
     * grid is up it stays up for the session, and the only route back is
     * reloading the extension.
     */
    closeEpisode: function () {
      this._currentScenes = [];
      this._currentVideo = null;
      this._currentOutputDir = null;
      this._gridLive = false;
      window.CutProgressCard.hide();

      window.ClipsPanel.loadScenes([]);
      window.PreviewPanel.clearPreview();

      document.getElementById('scenePanel').style.display = 'none';
      document.getElementById('importArea').style.display = '';
      window.ImportPanel.showIdle();
    },

    // --- Import to AE ---
    importSelectedToAE: function () {
      var s = this;
      var selected = window.ClipsPanel.getSelectedScenes();
      if (selected.length === 0) {
        window.showToast('No scenes selected', 'error');
        return;
      }

      this._importedCount = 0;
      var total = selected.length;
      var timelineStart = 0;

      function importNext(i) {
        if (i >= selected.length) {
          window.showToast('Imported ' + total + ' scene' + (total !== 1 ? 's' : '') + ' to ' + s.getHostShortName(), 'success');
          s.switchTab('home');
          return;
        }

        var scene = selected[i];
        var clipPath = scene.clip_path || scene.path ||
          (scene.source_range ? (scene.original_path || s._currentVideo || '') : '');
        dbg('debug', 'App', 'Scene ' + i + ' clip_path=' + (scene.clip_path || 'null') + ' path=' + (scene.path || 'null'));
        if (!clipPath) {
          importNext(i + 1);
          return;
        }

        var layerName = s.settings.layerPrefix + (scene.scene_index !== undefined ? scene.scene_index + 1 : i + 1);

        var escapedPath = clipPath.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        var escapedName = layerName.replace(/"/g, '\\"');
        var autoScale = s.settings.autoScale !== false;
        var offset = i > 0;
        var prevDuration = i > 0 ? (selected[i - 1].end_sec || selected[i - 1].end || 0) - (selected[i - 1].start_sec || selected[i - 1].start || 0) : 0;
        var sceneStart = scene.source_range ? (scene.start_sec || scene.start || 0) : 0;
        var sceneDuration = Math.max(0, (scene.end_sec || scene.end || 0) - (scene.start_sec || scene.start || 0));
        var layerStart = timelineStart;
        timelineStart += sceneDuration;

        dbg('debug', 'App', 'Importing scene ' + i + ' path=' + clipPath);

        if (window.__adobe_cep__ && window.__adobe_cep__.evalScript) {
          var finished = false;
          function finish(result) {
            if (finished) return;
            finished = true;
            dbg('debug', 'App', 'evalScript result raw: ' + (result || 'null'));
            var res = {};
            try { res = JSON.parse(result || '{}'); } catch (e) {}
            if (res.ok) {
              s._importedCount++;
            } else {
              dbg('warn', 'App', 'Import failed: ' + (res.message || 'unknown'));
            }
            importNext(i + 1);
          }
          window.__adobe_cep__.evalScript('importClipToAE("' + escapedPath + '","' + escapedName + '",' + (autoScale ? 'true' : 'false') + ',' + (offset ? 'true' : 'false') + ',' + prevDuration + ',' + sceneStart + ',' + sceneDuration + ',' + layerStart + ')', finish);
          setTimeout(function () { finish(null); }, 30000);
        } else {
          dbg('warn', 'App', 'AE bridge not available');
          importNext(i + 1);
        }
      }

      importNext(0);
    },

    // --- Settings ---
    loadSettings: function () {
      var saved = window.StorageManager.loadSettings();
      for (var key in this.settings) {
        if (saved[key] !== undefined) this.settings[key] = saved[key];
      }
    },

    saveSettings: function () {
      var prevScoutAutoUpgrade = !!this.settings.scoutAutoUpgradeDatabases;

      this.settings.pythonPath = document.getElementById('settingsPythonPath').value;
      this.settings.outputDir = document.getElementById('settingsOutputDir').value;
      this.settings.appRuntimePath = document.getElementById('settingsAppRuntimePath').value;
      this.settings.appEpisodesPath = document.getElementById('settingsAppEpisodesPath').value;
      this.settings.detectionMethod = document.getElementById('settingsDetectionMethod').value;
      this.settings.layerPrefix = document.getElementById('settingsLayerPrefix').value;
      this.settings.autoScale = document.getElementById('settingsAutoScale').checked;
      var showTimestampsBox = document.getElementById('settingsShowTimestamps');
      this.settings.showClipTimestamps = showTimestampsBox ? showTimestampsBox.checked : true;
      var syncBox = document.getElementById('settingsSyncTheme');
      this.settings.syncThemeWithApp = syncBox ? syncBox.checked : false;
      var fontSel = document.getElementById('settingsAppFont');
      if (fontSel) this.settings.appFont = fontSel.value || '';
      var radiusInp = document.getElementById('settingsUiRadius');
      if (radiusInp) this.settings.uiRadius = parseInt(radiusInp.value, 10) || 8;
      var compactBox = document.getElementById('settingsCompactMode');
      if (compactBox) this.settings.compactMode = compactBox.checked;
      var limitBox = document.getElementById('settingsMaxCacheGB');
      if (limitBox) {
        var limit = parseFloat(limitBox.value);
        this.settings.maxCacheGB = isNaN(limit) || limit < 0 ? 20 : limit;
        limitBox.value = this.settings.maxCacheGB;
      }

      var scoutAutoUpgradeBox = document.getElementById('settingsScoutAutoUpgrade');
      if (scoutAutoUpgradeBox) this.settings.scoutAutoUpgradeDatabases = !!scoutAutoUpgradeBox.checked;
      var scoutBackupBox = document.getElementById('settingsScoutBackupUpgrade');
      if (scoutBackupBox) this.settings.scoutBackupBeforeUpgrade = !!scoutBackupBox.checked;

      if (this.settings.syncThemeWithApp) {
        // clearing the hash forces the pull. the watcher skips a theme it has
        // already seen, so re-enabling after picking a colour by hand would
        // otherwise match the last sync and quietly do nothing
        this._lastSyncedThemeHash = null;
        this.syncThemeFromApp(false);
        this.startThemeSyncWatcher();
      } else {
        this.stopThemeSyncWatcher();
      }

      this.applyTimestampVisibility(this.settings.showClipTimestamps);
      window.StorageManager.saveSettings(this.settings);

      var scoutAutoUpgradeEnabled = !prevScoutAutoUpgrade && !!this.settings.scoutAutoUpgradeDatabases;
      if (scoutAutoUpgradeEnabled && window.ScoutPanel && typeof window.ScoutPanel.onAutoUpgradeEnabled === 'function') {
        window.ScoutPanel.onAutoUpgradeEnabled();
      }
    },

    applyAccentColor: function (color, gradient) {
      this.settings.accentColor = color;
      if (gradient) this.settings.backgroundGradient = gradient;
      document.documentElement.style.setProperty('--accent', color);
      var rgb = this._hexToRgb(color);
      document.documentElement.style.setProperty('--accent-rgb', rgb.r + ', ' + rgb.g + ', ' + rgb.b);
      if (this.settings.backgroundGradient) {
        document.documentElement.style.setProperty('--bg-accent', this.settings.backgroundGradient);
      }

      var logoFilter = this._computeLogoFilter(rgb.r, rgb.g, rgb.b);
      document.documentElement.style.setProperty('--logo-filter', logoFilter);

      var previewBox = document.getElementById('colorPreviewBox');
      if (previewBox) previewBox.style.background = color;
      window.StorageManager.saveSettings(this.settings);
    },

    _bgExtractSeq: 0,
    _bgFrameCache: {},

    applyBackgroundMedia: function () {
      var img = document.getElementById('appBgImage');
      var clearBtn = document.getElementById('clearBgMediaBtn');
      var btnLabel = document.getElementById('bgMediaBtnLabel');

      if (!img) return;

      this._bgExtractSeq = (this._bgExtractSeq || 0) + 1;
      var seq = this._bgExtractSeq;

      var mediaPath = this.settings.backgroundImagePath;
      if (!mediaPath) {
        img.style.display = 'none';
        img.src = '';
        if (clearBtn) clearBtn.style.display = 'none';
        if (btnLabel) btnLabel.textContent = 'Upload';
        return;
      }

      var opacity = this.settings.backgroundOpacity !== undefined ? this.settings.backgroundOpacity : 1;
      var blur = 'blur(' + (this.settings.backgroundBlur || 0) + 'px)';
      img.style.opacity = opacity;
      img.style.filter = blur;

      var isVideo = /\.(mp4|webm|mov|mkv|avi|m4v)$/i.test(mediaPath);
      var fileUrl = window.FileSystem.fileUrl(mediaPath);

      if (!isVideo) {
        img.src = fileUrl;
        img.style.display = 'block';
      } else if (this._bgFrameCache[mediaPath]) {
        img.src = this._bgFrameCache[mediaPath];
        img.style.display = 'block';
      } else {
        this._extractBgVideoFrame(mediaPath, fileUrl, seq, img);
      }

      if (clearBtn) clearBtn.style.display = 'inline-flex';
      if (btnLabel) btnLabel.textContent = 'Change';
    },

    /** grab a single still frame from a video background so CEF never runs a
     *  second looping <video> behind the clip grid and preview player. */
    _extractBgVideoFrame: function (mediaPath, fileUrl, seq, img) {
      var s = this;
      var finished = false;
      var probe = document.createElement('video');
      probe.muted = true;
      probe.playsInline = true;
      probe.preload = 'auto';

      var dispose = function () {
        probe.onloadeddata = null;
        probe.onerror = null;
        try {
          probe.pause();
          probe.removeAttribute('src');
          probe.load();
        } catch (e) {}
      };

      var applySrc = function (src) {
        if (finished) return;
        finished = true;
        dispose();
        if (s._bgExtractSeq !== seq) return;
        s._bgFrameCache[mediaPath] = src;
        img.src = src;
        img.style.display = 'block';
      };

      var fallbackFfmpeg = function () {
        if (finished) return;
        var fsMod = window.FileSystem;
        var cp = fsMod && fsMod.childProcess;
        var pathMod = fsMod && fsMod.path;
        if (!cp || !pathMod || !fsMod.getTempDir) {
          finished = true;
          dispose();
          return;
        }
        if (window.PreviewProxy && window.PreviewProxy._resolveBinaries) {
          window.PreviewProxy._resolveBinaries();
        }
        var ff = (window.PreviewProxy && window.PreviewProxy._ffmpeg) || 'ffmpeg';
        var outDir = pathMod.join(fsMod.getTempDir(), 'AMVerge');
        try { fsMod.createFolder(outDir); } catch (e) {}
        var outFile = pathMod.join(outDir, 'bg_still_' + Date.now() + '.jpg');
        cp.execFile(ff, ['-y', '-v', 'error', '-ss', '0.1', '-i', mediaPath, '-frames:v', '1', '-q:v', '2', outFile], {
          windowsHide: true, timeout: 10000
        }, function (err) {
          if (err) {
            finished = true;
            dispose();
            return;
          }
          applySrc(window.FileSystem.fileUrl(outFile));
        });
      };

      probe.onloadeddata = function () {
        if (finished) return;
        try {
          var w = probe.videoWidth || 1280;
          var h = probe.videoHeight || 720;
          var canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          var ctx = canvas.getContext('2d');
          ctx.drawImage(probe, 0, 0, w, h);
          applySrc(canvas.toDataURL('image/jpeg', 0.92));
        } catch (e) {
          fallbackFfmpeg();
        }
      };

      probe.onerror = function () {
        fallbackFfmpeg();
      };

      probe.src = fileUrl;
    },

    pickBackgroundMedia: function () {
      var mediaPath = window.FileSystem.chooseFile('Select background image or video', '', 'Media files|*.png;*.jpg;*.jpeg;*.webp;*.gif;*.mp4;*.webm;*.mov|All files|*.*');
      if (mediaPath) {
        this.settings.backgroundImagePath = mediaPath;
        this.applyBackgroundMedia();
        window.StorageManager.saveSettings(this.settings);
        if (window.SettingsPanel) window.SettingsPanel.populate(this.settings);
        window.showToast('Background media applied', 'success');
      }
    },

    clearBackgroundMedia: function () {
      this.settings.backgroundImagePath = null;
      this.applyBackgroundMedia();
      window.StorageManager.saveSettings(this.settings);
      if (window.SettingsPanel) window.SettingsPanel.populate(this.settings);
      window.showToast('Background media cleared', 'info');
    },

    onBgOpacityChange: function (val) {
      var num = parseFloat(val);
      this.settings.backgroundOpacity = num;
      var lbl = document.getElementById('bgOpacityValue');
      if (lbl) lbl.textContent = Math.round(num * 100) + '%';
      var img = document.getElementById('appBgImage');
      if (img) img.style.opacity = num;
      window.StorageManager.saveSettings(this.settings);
    },

    onBgBlurChange: function (val) {
      var num = parseInt(val, 10);
      this.settings.backgroundBlur = num;
      var lbl = document.getElementById('bgBlurValue');
      if (lbl) lbl.textContent = num + 'px';
      var img = document.getElementById('appBgImage');
      if (img) img.style.filter = 'blur(' + num + 'px)';
      window.StorageManager.saveSettings(this.settings);
    },

    onPreviewSpeedChange: function (val) {
      var num = parseFloat(val);
      this.settings.gridPreviewSpeed = num;
      var lbl = document.getElementById('previewSpeedValue');
      if (lbl) lbl.textContent = num.toFixed(1) + 'x';
      window.StorageManager.saveSettings(this.settings);
    },

    applyTimestampVisibility: function (visible) {
      var show = visible !== false;
      if (document.body && document.body.classList) {
        document.body.classList.toggle('hide-clip-timestamps', !show);
      }
      var overlays = document.querySelectorAll('.clip-time, #page-scout .clip-overlay');
      for (var i = 0; i < overlays.length; i++) {
        overlays[i].style.display = show ? '' : 'none';
      }
    },

    resetThemeToDefaults: function () {
      this.settings.accentColor = '#22c55e';
      this.settings.backgroundGradient = '#001a00';
      this.settings.backgroundImagePath = null;
      this.settings.backgroundOpacity = 1.0;
      this.settings.backgroundBlur = 0;
      this.settings.gridPreviewSpeed = 1.0;
      this.settings.showClipTimestamps = true;

      this.applyAccentColor(this.settings.accentColor, this.settings.backgroundGradient);
      this.applyBackgroundMedia();
      this.applyTimestampVisibility(true);

      if (window.SettingsPanel) window.SettingsPanel.populate(this.settings);
      window.StorageManager.saveSettings(this.settings);
      window.showToast('Appearance reset to defaults', 'info');
    },

    setAccentColor: function (color) {
      if (!color || color === '#') return;
      this._stopSyncingTheme();
      this.applyAccentColor(color);
      var hexInput = document.getElementById('hexInput');
      if (hexInput) hexInput.value = color.replace('#', '');
      var presetItems = document.querySelectorAll('.color-preset-item');
      for (var i = 0; i < presetItems.length; i++) {
        presetItems[i].classList.toggle('active', presetItems[i].dataset.color.toLowerCase() === color.toLowerCase());
      }
    },

    /** picking a colour here contradicts "follow the app", so it wins.
     *
     * Otherwise the choice survives until the next reload or window focus, when
     * the watcher pulls the app's theme back over it and the user's selection
     * disappears with no explanation.
     */
    _stopSyncingTheme: function () {
      if (!this.settings.syncThemeWithApp) return;

      this.settings.syncThemeWithApp = false;
      if (this._themeSyncTimer) {
        clearInterval(this._themeSyncTimer);
        this._themeSyncTimer = null;
      }
      var box = document.getElementById('settingsSyncTheme');
      if (box) box.checked = false;
      window.StorageManager.saveSettings(this.settings);
      if (window.showToast) {
        window.showToast('Theme sync with the app turned off', 'info');
      }
    },

    setThemePreset: function (accent, gradient) {
      this._stopSyncingTheme();
      this.applyAccentColor(accent, gradient);
      var hexInput = document.getElementById('hexInput');
      if (hexInput) hexInput.value = accent.replace('#', '');
      var presetItems = document.querySelectorAll('.color-preset-item');
      for (var i = 0; i < presetItems.length; i++) {
        presetItems[i].classList.toggle('active', presetItems[i].dataset.color.toLowerCase() === accent.toLowerCase());
      }
    },

    _themeSyncTimer: null,
    _lastSyncedThemeHash: '',

    startThemeSyncWatcher: function () {
      this.stopThemeSyncWatcher();
      if (!this.settings.syncThemeWithApp) return;

      var s = this;
      this._themeSyncTimer = setInterval(function () {
        s.syncThemeFromApp(false);
      }, 1500);
    },

    stopThemeSyncWatcher: function () {
      if (this._themeSyncTimer) {
        clearInterval(this._themeSyncTimer);
        this._themeSyncTimer = null;
      }
    },

    syncThemeFromApp: function (showToastNotice) {
      if (!window.FileSystem || !window.FileSystem.readAppTheme) return;
      try {
        var theme = window.FileSystem.readAppTheme();

        if (theme) {
          var themeHash = JSON.stringify(theme);
          if (!showToastNotice && themeHash === this._lastSyncedThemeHash) {
            return;
          }
          this._lastSyncedThemeHash = themeHash;

          if (theme.accentColor) {
            this.settings.accentColor = theme.accentColor;
            this.settings.backgroundGradient = theme.backgroundGradientColor || theme.backgroundGradient || '#001a00';
            this.applyAccentColor(this.settings.accentColor, this.settings.backgroundGradient);
          }

          if (theme.backgroundImagePath) {
            var rawPath = theme.backgroundImagePath.split('?')[0];
            this.settings.backgroundImagePath = rawPath;
          } else {
            this.settings.backgroundImagePath = null;
          }

          if (theme.backgroundOpacity !== undefined) {
            this.settings.backgroundOpacity = theme.backgroundOpacity;
          }
          if (theme.backgroundBlur !== undefined) {
            this.settings.backgroundBlur = theme.backgroundBlur;
          }
          if (theme.gridPreviewSpeed !== undefined) {
            this.settings.gridPreviewSpeed = theme.gridPreviewSpeed;
          }
          if (theme.showClipTimestamps !== undefined) {
            this.settings.showClipTimestamps = theme.showClipTimestamps;
          }

          this.applyBackgroundMedia();
          this.applyTimestampVisibility(this.settings.showClipTimestamps !== false);
      if (window.ToolsPanel && window.ToolsPanel.syncVisibility) {
        window.ToolsPanel.syncVisibility();
      }
      if (window.ScoutPanel && window.ScoutPanel.syncVisibility) {
        window.ScoutPanel.syncVisibility();
      }

          if (window.SettingsPanel) {
            window.SettingsPanel.populate(this.settings);
          }
          window.StorageManager.saveSettings(this.settings);

          if (showToastNotice) window.showToast('Theme synced from AMVerge App', 'success');
        } else if (showToastNotice) {
          // applyAccentColor, not setThemePreset: the latter treats a colour
          // change as a manual choice and turns this very sync off
          this.applyAccentColor('#22c55e', '#001a00');
          window.showToast('Default AMVerge theme applied', 'info');
        }
      } catch (e) {
        if (showToastNotice) window.showToast('Could not sync theme: ' + e.message, 'error');
      }
    },

    toggleColorPicker: function () {
      var anchor = document.getElementById('colorPreviewBox');
      if (window.SettingsPanel && window.SettingsPanel.openColorPicker && anchor) {
        window.SettingsPanel.openColorPicker(null, anchor);
      }
    },

    _setPickerOpen: function (popover, open) {
      var group = popover.parentNode;
      while (group && group.classList && !group.classList.contains('settings-group')) {
        group = group.parentNode;
      }
      if (group && group.classList) group.classList.toggle('picker-open', open);

      // the settings page scrolls, so on a short panel the popover opens past
      // the bottom edge and is clipped
      if (!open) return;
      try {
        popover.scrollIntoView({ block: 'nearest' });
      } catch (e) {
        popover.scrollIntoView(false);
      }
    },

    _hexToRgb: function (hex) {
      var result = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex);
      return result ? { r: parseInt(result[1], 16), g: parseInt(result[2], 16), b: parseInt(result[3], 16) } : { r: 34, g: 197, b: 94 };
    },

    _computeLogoFilter: function (r, g, b) {
      var rNorm = r / 255;
      var gNorm = g / 255;
      var bNorm = b / 255;
      var max = Math.max(rNorm, gNorm, bNorm);
      var min = Math.min(rNorm, gNorm, bNorm);
      var delta = max - min;

      var h = 0;
      var s = 0;
      var l = (max + min) / 2;

      if (delta !== 0) {
        s = l > 0.5 ? delta / (2 - max - min) : delta / (max + min);
        if (max === rNorm) {
          h = ((gNorm - bNorm) / delta) + (gNorm < bNorm ? 6 : 0);
        } else if (max === gNorm) {
          h = ((bNorm - rNorm) / delta) + 2;
        } else {
          h = ((rNorm - gNorm) / delta) + 4;
        }
        h = h * 60;
      }

      // Base green in logo is approximately Hue: 142deg, Saturation: 70%, Lightness: 50%
      var baseHue = 142;
      var hueShift = Math.round(h - baseHue);

      if (s < 0.08) {
        // Monochrome / White / Grey
        return 'grayscale(100%) brightness(' + Math.round(l * 200 + 40) + '%)';
      }

      var satPct = Math.round(Math.max(0.2, s / 0.7) * 100);
      var brightPct = Math.round(Math.max(0.6, l / 0.5) * 100);

      return 'hue-rotate(' + hueShift + 'deg) saturate(' + satPct + '%) brightness(' + brightPct + '%)';
    },

    // --- File dialogs ---
    browsePython: function () {
      var path = window.FileSystem.chooseFile('Select python.exe', '', 'python.exe|python.exe|All files|*.*');
      if (path) {
        document.getElementById('settingsPythonPath').value = path;
        this.saveSettings();
      }
    },

    browseOutputDir: function () {
      var dir = window.FileSystem.chooseFolder('Select output directory');
      if (dir) {
        document.getElementById('settingsOutputDir').value = dir;
        this.saveSettings();
      }
    },

    browseAppRuntime: function () {
      var dir = window.FileSystem.chooseFolder('Select the AMVerge AI runtime folder');
      if (dir) {
        document.getElementById('settingsAppRuntimePath').value = dir;
        this.saveSettings();
      }
    },

    browseAppEpisodes: function () {
      var dir = window.FileSystem.chooseFolder('Select the AMVerge episodes storage folder');
      if (dir) {
        document.getElementById('settingsAppEpisodesPath').value = dir;
        this.saveSettings();
        if (window.HistoryPanel) window.HistoryPanel.syncFromDesktopApp();
      }
    },

    // --- Diagnostics ---
    /* report on the interpreter detection actually uses.*/
    runDoctor: function () {
      var s = this;
      if (!window.FileSystem || !window.FileSystem.childProcess) return;

      var python = this._resolvePython();
      var run = function (args, timeout) {
        var res = window.FileSystem.childProcess.spawnSync(python, args, {
          encoding: 'utf8',
          timeout: timeout || 10000,
          windowsHide: true,
          env: window.FileSystem.getAppProcessEnv()
        });
        if (!res || res.error || res.status !== 0) return null;
        return ((res.stdout || '') + (res.stderr || '')).trim();
      };

      var status = {};

      var version = run(['--version'], 5000);
      status.python = version || 'Not found';
      status.pythonOk = Boolean(version);

      // asked of the package itself: `pip show` needs pip, which the app's
      // uv-made environment does not have
      var cliVersion = run(['-c', 'import amverge; print(amverge.__version__)']);
      status.amverge = cliVersion ? 'v' + cliVersion : 'Not installed';
      status.amvergeOk = Boolean(cliVersion);

      var torch = run([
        '-c',
        'import torch; print(torch.cuda.get_device_name(0) if torch.cuda.is_available() else "CPU only")'
      ], 30000);
      status.gpu = torch || 'PyTorch not installed';

      // whether NVDEC decode is available here, which is the thing the GPU row
      // above does not answer on its own
      var nelux = run([
        '-c',
        'from amverge.core.detection.nelux_runtime import nelux_available; print("ready" if nelux_available() else "off")'
      ], 30000);
      // remembered so the settings button can offer the opposite action
      this._gpuDecodeOn = nelux === 'ready';
      status.gpuDecodeOn = this._gpuDecodeOn;
      status.gpuDecode = nelux === 'ready' ? 'NVDEC enabled' : 'Off';

      status.interpreter = python;

      window.SettingsPanel.updateSystemStatus(status);
    },

    /** install NVDEC decode into the shared runtime.
     *
     * Works whether or not the desktop app is installed: both provision the
     * same environment, so whichever runs first supplies it and the other
     * simply finds it.
     */
    installGpuDecode: function () {
      var s = this;
      if (!window.AmvergeRuntime) return;

      // turning it off only removes Nelux, so it is quick and downloads nothing
      if (this._gpuDecodeOn) {
        window.AiInstallModal.openRuntimeJob({
          title: 'GPU decode',
          lede: 'Turn GPU decode off?',
          note: 'Removes Nelux. Nothing is downloaded and no other AI feature ' +
                'is affected; scene detection falls back to FFmpeg decoding.',
          job: { extras: ['ml'], gpu: true, gpuDecode: false },
          onFinished: function () { s.runDoctor(); }
        });
        return;
      }

      window.AiInstallModal.openRuntimeJob({
        title: 'GPU decode',
        note: 'Decodes video on the GPU for AI scene detection. Needs an NVIDIA ' +
              'GPU from the RTX 20 series or newer, and downloads PyTorch (~3 GB).',
        job: { extras: ['ml'], gpu: true, gpuDecode: true },
        onFinished: function () { s.runDoctor(); }
      });
    },

    // --- Setup wizard bridge ---
    _setupNext: function () {
      window.ToolsSetup.runCheck();
    },

    _setupSkip: function () {
      window.ToolsSetup.skip();
      document.getElementById('app').style.display = '';
      this.switchTab('home');
      this.startLayerPoll();
    },

    _setupInstall: function () {
      var s = this;
      window.ToolsSetup.installAmverge(function (success) {
        if (success) s.runDoctor();
      });
    },

    _setupFinish: function () {
      window.ToolsSetup.finish();
      document.getElementById('app').style.display = '';
      this.switchTab('home');
      this.runDoctor();
      this.startLayerPoll();
    },

    confirmFactoryReset: function () {
      var modal = document.getElementById('resetConfirmModal');
      if (modal) modal.style.display = '';
    },

    closeResetConfirmModal: function () {
      var modal = document.getElementById('resetConfirmModal');
      if (modal) modal.style.display = 'none';
    },

    executeFactoryReset: function () {
      this.closeResetConfirmModal();

      if (window.ScoutHandler && typeof window.ScoutHandler.unloadModel === 'function') {
        window.ScoutHandler.unloadModel({ force: true });
      }

      window.StorageManager.removeItem('setup_complete');
      window.StorageManager.removeItem('setup_skipped');
      window.StorageManager.removeItem('workflow_mode');
      window.StorageManager.removeItem('settings');
      window.StorageManager.removeItem('history');
      if (window.ScoutStore && typeof window.ScoutStore.clear === 'function') {
        window.ScoutStore.clear();
      } else {
        try { localStorage.removeItem('amverge_scout_v1'); } catch (e) {}
      }
      if (window.ToolsSetup) window.ToolsSetup._resolvedPython = null;

      this.settings = {
        pythonPath: '',
        outputDir: '',
        appRuntimePath: '',
        appEpisodesPath: '',
        detectionMethod: 'keyframe_detection',
        layerPrefix: 'AMVerge_',
        autoScale: true,
        accentColor: '#22c55e',
        backgroundGradient: '#001a00',
        backgroundImagePath: null,
        backgroundOpacity: 1.0,
        backgroundBlur: 0,
        gridPreviewSpeed: 1.0,
        showClipTimestamps: true,
        syncThemeWithApp: false,
        maxCacheGB: 20,
        depthPassEnabled: false,
        upscalePassEnabled: false,
        appFont: '',
        uiRadius: 8,
        compactMode: false,
        theme: 'dark',
        sceneScoutEnabled: true,
        scoutComputeDevice: 'auto',
        scoutIndexingQuality: 'balanced',
        scoutAutoUpgradeDatabases: true,
        scoutBackupBeforeUpgrade: true
      };

      this.applyAccentColor(this.settings.accentColor, this.settings.backgroundGradient);
      this.applyBackgroundMedia();
      this.applyTimestampVisibility(true);
      if (window.ToolsPanel && window.ToolsPanel.syncVisibility) {
        window.ToolsPanel.syncVisibility();
      }
      if (window.ScoutPanel && typeof window.ScoutPanel.resetState === 'function') {
        window.ScoutPanel.resetState();
      }
      if (window.ScoutPanel && window.ScoutPanel.syncVisibility) {
        window.ScoutPanel.syncVisibility();
      }
      if (window.SettingsPanel && window.SettingsPanel.populate) {
        window.SettingsPanel.populate(this.settings);
      }

      document.getElementById('app').style.display = 'none';
      if (window.ToolsSetup) {
        window.ToolsSetup.show();
      }
      window.showToast('Extension reset to setup wizard', 'info');
    }
  };

  window.showToast = function (msg, type) {
    type = type || 'info';
    var container = document.getElementById('toastContainer');
    if (!container) return;
    var toast = document.createElement('div');
    toast.className = 'toast ' + type;
    toast.textContent = msg;
    container.appendChild(toast);
    setTimeout(function () {
      toast.classList.add('fade-out');
      setTimeout(function () { if (toast.parentNode) toast.parentNode.removeChild(toast); }, 300);
    }, 3000);
  };

  window.addEventListener('DOMContentLoaded', function () {
    window.App = App;
    App.init();
  });
})();
