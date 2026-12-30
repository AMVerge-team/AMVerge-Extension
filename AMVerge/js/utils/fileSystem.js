(function () {
  var fs = null;
  var path = null;
  var os = null;
  var childProcess = null;

  function nodeRequire(mod) {
    try { return window.cep_node.require(mod); } catch (e) {}
    try { return window.__adobe_cep__.node.require(mod); } catch (e) {}
    try { return require(mod); } catch (e) {}
    return null;
  }

  fs = nodeRequire('fs');
  path = nodeRequire('path');
  os = nodeRequire('os');
  childProcess = nodeRequire('child_process');

  function appSetting(name) {
    if (!window.App || !window.App.settings) return '';
    return String(window.App.settings[name] || '').trim();
  }

  function endsWithStr(str, suffix) {
    var s = String(str || '');
    var suf = String(suffix || '');
    return suf.length === 0 || s.slice(-suf.length) === suf;
  }

  var FileSystem = {
    fs: fs,
    path: path,
    os: os,
    childProcess: childProcess,

    isAvailable: function () {
      return fs !== null;
    },

    isWindows: function () {
      return typeof process !== 'undefined' && process.platform === 'win32';
    },

    createFolder: function (folder) {
      if (!fs || !path) return false;
      try {
        var resolved = path.resolve(folder);
        if (fs.existsSync(resolved)) return true;
        var parent = path.dirname(resolved);
        if (parent && parent !== resolved && !fs.existsSync(parent)) {
          this.createFolder(parent);
        }
        try {
          fs.mkdirSync(resolved);
        } catch (mkdirErr) {
          if (!mkdirErr || mkdirErr.code !== 'EEXIST') throw mkdirErr;
        }
        return true;
      } catch (e) {
        dbg('error', 'FileSystem', 'createFolder: ' + e);
        return false;
      }
    },

    fileExists: function (filePath) {
      if (!fs) return false;
      try {
        return fs.existsSync(filePath);
      } catch (e) {
        return false;
      }
    },

    listFiles: function (dir, extension) {
      if (!fs) return [];
      try {
        var files = fs.readdirSync(dir);
        if (extension) {
          return files.filter(function (f) { return endsWithStr(f, extension); }).map(function (f) { return path.join(dir, f); });
        }
        return files.map(function (f) { return path.join(dir, f); });
      } catch (e) {
        return [];
      }
    },

    deleteFile: function (filePath) {
      if (!fs) return;
      try { fs.unlinkSync(filePath); } catch (e) {}
    },

    deleteFolderRecursive: function (folderPath) {
      if (!fs) return;
      // `self`, not `this`: inside the forEach callback `this` is undefined, so
      // the recursive call threw on the first subfolder it met and the outer
      // catch swallowed it, leaving the folder half deleted and no trace of why
      var self = this;
      try {
        if (fs.existsSync(folderPath)) {
          fs.readdirSync(folderPath).forEach(function (file) {
            var cur = path.join(folderPath, file);
            if (fs.lstatSync(cur).isDirectory()) {
              self.deleteFolderRecursive(cur);
            } else {
              fs.unlinkSync(cur);
            }
          });
          fs.rmdirSync(folderPath);
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'Could not fully delete ' + folderPath + ': ' + e.message);
      }
    },

    getFolderSizeBytes: function (folderPath) {
      if (!fs || !folderPath) return 0;
      var self = this;
      var total = 0;
      try {
        if (!fs.existsSync(folderPath)) return 0;
        fs.readdirSync(folderPath).forEach(function (file) {
          var cur = path.join(folderPath, file);
          try {
            var stat = fs.lstatSync(cur);
            if (stat.isDirectory()) {
              total += self.getFolderSizeBytes(cur);
            } else {
              total += stat.size || 0;
            }
          } catch (e) {}
        });
      } catch (e) {}
      return total;
    },

    formatBytes: function (bytes) {
      if (!bytes || bytes <= 0) return '0 MB';
      var gb = bytes / (1024 * 1024 * 1024);
      if (gb >= 1) return gb.toFixed(gb >= 10 ? 1 : 2) + ' GB';
      var mb = bytes / (1024 * 1024);
      return Math.max(1, Math.round(mb)) + ' MB';
    },

    fileUrl: function (filePath) {
      var normalized = String(filePath || '').replace(/\\/g, '/');
      var encoded = encodeURI(normalized)
        .replace(/#/g, '%23')
        .replace(/\?/g, '%3F');
      if (this.isWindows() && normalized.indexOf('//') === 0) {
        return 'file:' + encoded;
      }
      if (normalized.charAt(0) === '/') {
        return 'file://' + encoded.replace(/^\/+/, '/');
      }
      return 'file:///' + encoded;
    },

    getExtension: function (filePath) {
      if (!path) return '';
      var ext = path.extname(filePath);
      return ext ? ext.slice(1) : '';
    },

    getFileName: function (filePath) {
      if (!path) return '';
      return path.basename(filePath);
    },

    getFileNameWithoutExtension: function (filePath) {
      if (!path) return '';
      return path.basename(filePath, path.extname(filePath));
    },

    /** deterministic 16-char hex hash for keeping Windows paths under MAX_PATH */
    shortHash: function (str) {
      var s = String(str || '');
      var h1 = 0x811c9dc5;
      var h2 = 0x01000193;
      for (var i = 0; i < s.length; i++) {
        var c = s.charCodeAt(i);
        h1 ^= c;
        h1 = Math.imul(h1, 0x01000193);
        h2 ^= c + i;
        h2 = Math.imul(h2, 0x85ebca6b);
      }
      var p1 = (h1 >>> 0).toString(16);
      var p2 = (h2 >>> 0).toString(16);
      return ('00000000' + p1).slice(-8) + ('00000000' + p2).slice(-8);
    },

    /** bounded subfolder name so long source titles do not push clip/proxy paths past Windows MAX_PATH (260) */
    getEpisodeFolderName: function (filePath) {
      var stem = this.getFileNameWithoutExtension(filePath);
      if (!stem) return 'episode';
      var clean = stem.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/g, '');
      if (!clean) clean = 'episode';
      if (clean.length <= 40) return clean;
      var prefix = clean.slice(0, 31).replace(/[. _-]+$/g, '');
      var hash = this.shortHash(stem).slice(0, 8);
      return (prefix ? prefix + '_' : '') + hash;
    },

    getTempDir: function () {
      if (!os) return '';
      return os.tmpdir();
    },

    getHomeDir: function () {
      if (!os) return '';
      return os.homedir();
    },

    chooseFile: function (title, startFolder, filter) {
      var cp = this.childProcess || childProcess;
      if (!cp) return '';
      try {
        filter = filter || 'Video files|*.mp4;*.mkv;*.mov;*.avi;*.webm|All files|*.*';
        startFolder = startFolder || '';
        var psScript = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true',
          '$f = New-Object System.Windows.Forms.OpenFileDialog',
          "$f.Title = '" + (title || 'Select video').replace(/'/g, "''") + "'",
          "$f.Filter = '" + filter.replace(/'/g, "''") + "'",
          startFolder ? "$f.InitialDirectory = '" + startFolder.replace(/'/g, "''") + "'" : '',
          '$f.Multiselect = $false',
          'try { if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { $f.FileName } else { "" } } finally { $f.Dispose(); $top.Dispose() }'
        ].filter(Boolean).join('; ');
        var result = cp.execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', psScript], {
          encoding: 'utf8',
          timeout: 60000,
          windowsHide: true
        });
        return (result || '').trim();
      } catch (e) {
        return '';
      }
    },

    chooseFolder: function (title, startFolder) {
      var cp = this.childProcess || childProcess;
      if (!cp) return '';
      try {
        var psScript = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true',
          '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
          "$f.Description = '" + (title || 'Select folder').replace(/'/g, "''") + "'",
          startFolder ? "$f.SelectedPath = '" + startFolder.replace(/'/g, "''") + "'" : '',
          'try { if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { $f.SelectedPath } else { "" } } finally { $f.Dispose(); $top.Dispose() }'
        ].filter(Boolean).join('; ');
        var result = cp.execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', psScript], {
          encoding: 'utf8',
          timeout: 60000,
          windowsHide: true
        });
        return (result || '').trim();
      } catch (e) {
        return '';
      }
    },

    openFileDialog: function (opts) {
      opts = opts || {};
      var title = opts.title || 'Select file';
      var startFolder = opts.startFolder || '';
      var multiple = !!opts.multiple;
      var exts = [];
      if (Array.isArray(opts.extensions) && opts.extensions.length) {
        exts = opts.extensions.map(function (ext) { return ext.replace(/^\*?\./, ''); });
      } else if (Array.isArray(opts.filters) && opts.filters.length) {
        for (var fi = 0; fi < opts.filters.length; fi++) {
          var fExts = opts.filters[fi].extensions || [];
          for (var fj = 0; fj < fExts.length; fj++) {
            var cleanExt = fExts[fj].replace(/^\*?\./, '');
            if (cleanExt && cleanExt !== '*') exts.push(cleanExt);
          }
        }
      }

      if (window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx) {
        try {
          var cepRes = window.cep.fs.showOpenDialogEx(
            multiple,
            false,
            title,
            startFolder,
            exts.length ? exts : null,
            '',
            'Select'
          );
          if (cepRes && cepRes.err === 0 && Array.isArray(cepRes.data) && cepRes.data.length) {
            return multiple ? cepRes.data : cepRes.data[0];
          }
          return multiple ? [] : '';
        } catch (cepErr) {
          dbg('warn', 'FileSystem', 'cep.fs.showOpenDialogEx failed: ' + cepErr);
        }
      }

      var filter = opts.filter || 'All files|*.*';
      if (exts.length) {
        var extList = exts.map(function (ext) { return '*.' + ext; }).join(';');
        filter = 'Supported files|' + extList + '|All files|*.*';
      }
      var cp = this.childProcess || childProcess;
      if (!cp) return multiple ? [] : '';
      try {
        if (this.isWindows()) {
          var psScript = [
            '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
            'Add-Type -AssemblyName System.Windows.Forms',
            '$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true',
            '$f = New-Object System.Windows.Forms.OpenFileDialog',
            "$f.Title = '" + title.replace(/'/g, "''") + "'",
            "$f.Filter = '" + filter.replace(/'/g, "''") + "'",
            startFolder ? "$f.InitialDirectory = '" + startFolder.replace(/'/g, "''") + "'" : '',
            '$f.Multiselect = ' + (multiple ? '$true' : '$false'),
            'try { if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { if ($f.Multiselect) { $f.FileNames -join "`n" } else { $f.FileName } } else { "" } } finally { $f.Dispose(); $top.Dispose() }'
          ].filter(Boolean).join('; ');
          var res = cp.execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', psScript], {
            encoding: 'utf8',
            timeout: 60000,
            windowsHide: true
          });
          var trimmed = (res || '').trim();
          if (!trimmed) return multiple ? [] : '';
          return multiple ? trimmed.split(/\r?\n/).filter(Boolean) : trimmed;
        }
        if (process.platform === 'darwin') {
          var script = multiple
            ? 'on run argv\nset fs to choose file with prompt (item 1 of argv) with multiple selections allowed\nset out to ""\nrepeat with f in fs\nset out to out & (POSIX path of f) & linefeed\nend repeat\nreturn out\nend run'
            : 'on run argv\nreturn POSIX path of (choose file with prompt (item 1 of argv))\nend run';
          var macRes = cp.execFileSync('osascript', ['-e', script, '--', title], { encoding: 'utf8', timeout: 60000 });
          var macTrim = (macRes || '').trim();
          if (!macTrim) return multiple ? [] : '';
          return multiple ? macTrim.split(/\r?\n/).filter(Boolean) : macTrim;
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'openFileDialog failed: ' + e);
      }
      return multiple ? [] : '';
    },

    openFolderDialog: function (title, startFolder) {
      if (window.cep && window.cep.fs && window.cep.fs.showOpenDialogEx) {
        try {
          var cepRes = window.cep.fs.showOpenDialogEx(
            false,
            true,
            title || 'Select folder',
            startFolder || '',
            null,
            '',
            'Select Folder'
          );
          if (cepRes && cepRes.err === 0 && Array.isArray(cepRes.data) && cepRes.data.length) {
            return cepRes.data[0];
          }
          return '';
        } catch (cepErr) {
          dbg('warn', 'FileSystem', 'cep.fs.showOpenDialogEx (folder) failed: ' + cepErr);
        }
      }
      if (this.isWindows()) {
        return this.chooseFolder(title, startFolder);
      }
      var cp = this.childProcess || childProcess;
      if (process.platform === 'darwin' && cp) {
        try {
          var folderScript = 'on run argv\nreturn POSIX path of (choose folder with prompt (item 1 of argv))\nend run';
          var res = cp.execFileSync('osascript', [
            '-e', folderScript, '--', title || 'Select folder'
          ], { encoding: 'utf8', timeout: 60000 });
          return (res || '').trim();
        } catch (e) {
          dbg('warn', 'FileSystem', 'openFolderDialog failed: ' + e);
        }
      }
      return '';
    },

    saveFileDialog: function (opts) {
      opts = opts || {};
      var title = opts.title || 'Save file';
      var defaultName = opts.defaultName || '';
      var startFolder = opts.startFolder || '';
      var filter = opts.filter || 'All files|*.*';

      if (window.cep && window.cep.fs && window.cep.fs.showSaveDialogEx) {
        try {
          var saveExts = opts.extensions || (defaultName.indexOf('.scoutdb') !== -1 ? ['scoutdb'] : null);
          var cepRes = window.cep.fs.showSaveDialogEx(
            title,
            startFolder,
            saveExts,
            defaultName,
            '',
            'Save'
          );
          if (cepRes && cepRes.err === 0 && cepRes.data) {
            return cepRes.data;
          }
          return '';
        } catch (cepErr) {
          dbg('warn', 'FileSystem', 'cep.fs.showSaveDialogEx failed: ' + cepErr);
        }
      }
      var cp = this.childProcess || childProcess;
      if (!cp) return '';
      try {
        if (this.isWindows()) {
          var psScript = [
            '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
            'Add-Type -AssemblyName System.Windows.Forms',
            '$top = New-Object System.Windows.Forms.Form; $top.TopMost = $true',
            '$f = New-Object System.Windows.Forms.SaveFileDialog',
            "$f.Title = '" + title.replace(/'/g, "''") + "'",
            "$f.Filter = '" + filter.replace(/'/g, "''") + "'",
            defaultName ? "$f.FileName = '" + defaultName.replace(/'/g, "''") + "'" : '',
            startFolder ? "$f.InitialDirectory = '" + startFolder.replace(/'/g, "''") + "'" : '',
            'try { if ($f.ShowDialog($top) -eq [System.Windows.Forms.DialogResult]::OK) { $f.FileName } else { "" } } finally { $f.Dispose(); $top.Dispose() }'
          ].filter(Boolean).join('; ');
          var res = cp.execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', psScript], {
            encoding: 'utf8',
            timeout: 60000,
            windowsHide: true
          });
          return (res || '').trim();
        }
        if (process.platform === 'darwin') {
          var osaArgs;
          if (defaultName) {
            osaArgs = [
              '-e',
              'on run argv\nreturn POSIX path of (choose file name with prompt (item 1 of argv) default name (item 2 of argv))\nend run',
              '--', title, defaultName
            ];
          } else {
            osaArgs = [
              '-e',
              'on run argv\nreturn POSIX path of (choose file name with prompt (item 1 of argv))\nend run',
              '--', title
            ];
          }
          var macRes = cp.execFileSync('osascript', osaArgs, { encoding: 'utf8', timeout: 60000 });
          return (macRes || '').trim();
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'saveFileDialog failed: ' + e);
      }
      return '';
    },

    revealInExplorer: function (filePath) {
      var cp = this.childProcess || childProcess;
      if (!cp || !filePath) return false;
      try {
        if (this.isWindows()) {
          var normalizedPath = path ? path.normalize(filePath) : filePath;
          cp.spawn('explorer.exe', ['/select,' + normalizedPath], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          return true;
        }
        if (process.platform === 'darwin') {
          cp.spawn('open', ['-R', filePath], { detached: true, stdio: 'ignore' }).unref();
          return true;
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'revealInExplorer failed: ' + e);
      }
      return false;
    },

    openFolder: function (dirPath) {
      var cp = this.childProcess || childProcess;
      if (!cp || !dirPath) return false;
      try {
        if (this.isWindows()) {
          var normalizedDir = path ? path.normalize(dirPath) : dirPath;
          var winChild = cp.spawn('explorer.exe', [normalizedDir], { detached: true, stdio: 'ignore', windowsHide: true });
          if (winChild && typeof winChild.unref === 'function') winChild.unref();
          return true;
        }
        if (process.platform === 'darwin') {
          var macChild = cp.spawn('open', [dirPath], { detached: true, stdio: 'ignore' });
          if (macChild && typeof macChild.unref === 'function') macChild.unref();
          return true;
        }
        var linChild = cp.spawn('xdg-open', [dirPath], { detached: true, stdio: 'ignore' });
        if (linChild && typeof linChild.unref === 'function') linChild.unref();
        return true;
      } catch (e) {
        dbg('warn', 'FileSystem', 'openFolder failed: ' + e);
      }
      return false;
    },

    findFfmpeg: function () {
      return this.getPortableFfmpeg() || 'ffmpeg';
    },

    findFfprobe: function () {
      return this.getPortableFfprobe() || 'ffprobe';
    },

    writeFile: function (filePath, content) {
      if (!fs) return false;
      try {
        fs.writeFileSync(filePath, content, 'utf8');
        return true;
      } catch (e) {
        return false;
      }
    },

    readFile: function (filePath) {
      if (!fs) return '';
      try {
        return fs.readFileSync(filePath, 'utf8');
      } catch (e) {
        return '';
      }
    },

    /** this extension's own folder, for reaching bundled binaries */
    getExtensionRoot: function () {
      try {
        if (window.__adobe_cep_ && window.__adobe_cep_.getSystemPath) {
          var viaCep = window.__adobe_cep_.getSystemPath('extension');
          if (viaCep) return viaCep;
        }
      } catch (e) {}

      // outside a CEP host (tests, a plain browser) fall back to the page URL,
      // which is <extension>/index.html
      try {
        var href = decodeURI(window.location.href).replace(/^file:\/{2,3}/, '');
        return this.path.dirname(href.split('?')[0].split('#')[0]);
      } catch (e) {
        return '';
      }
    },

    getAppDataDirs: function () {
      var path = this.path;
      var home = this.getHomeDir();
      var roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      var appSupport = path.join(home, 'Library', 'Application Support');
      return [
        path.join(roaming, 'app.amverge'),
        path.join(appSupport, 'app.amverge'),
        path.join(home, '.local', 'share', 'app.amverge'),
        path.join(roaming, 'AMVerge')
      ];
    },

    readAppPaths: function () {
      if (!fs || !path) return null;
      var result = null;
      var dirs = this.getAppDataDirs();
      for (var i = 0; i < dirs.length; i++) {
        var p = path.join(dirs[i], 'paths.json');
        if (this.fileExists(p)) {
          try {
            var parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (parsed && typeof parsed === 'object') {
              if (!result) result = {};
              for (var key in parsed) {
                if (parsed[key] && result[key] === undefined) result[key] = parsed[key];
              }
            }
          } catch (e) {
            dbg('warn', 'FileSystem', 'readAppPaths failed for ' + p + ': ' + e);
          }
        }
        var pointerFile = path.join(dirs[i], 'ai_storage_path.txt');
        if (this.fileExists(pointerFile)) {
          try {
            var root = fs.readFileSync(pointerFile, 'utf8').trim();
            if (root) {
              if (!result) result = {};
              if (!result.ai_config_dir) result.ai_config_dir = path.join(root, 'config');
              if (!result.hf_home_dir) result.hf_home_dir = path.join(root, 'hf-cache');
              if (!result.runtime_dir) result.runtime_dir = path.join(root, 'runtime');
            }
          } catch (e) {}
        }
      }
      return result;
    },

    getAppEpisodesStorageDir: function () {
      var path = this.path;
      var manual = appSetting('appEpisodesPath');
      if (manual) {
        if (this.fileExists(manual)) return manual;
        var nested = path.join(manual, 'episodes_storage');
        if (this.fileExists(nested)) return nested;
      }
      var appPaths = this.readAppPaths();
      if (appPaths && appPaths.episodes_storage_dir && this.fileExists(appPaths.episodes_storage_dir)) {
        return appPaths.episodes_storage_dir;
      }
      var dirs = this.getAppDataDirs();
      for (var i = 0; i < dirs.length; i++) {
        var candidate = path.join(dirs[i], 'episodes', 'episodes_storage');
        if (this.fileExists(candidate)) return candidate;
      }
      return null;
    },

    getSceneScoutDir: function () {
      var envOverride = (process.env.AMVERGE_SCENE_SCOUT_DIR || '').trim();
      if (envOverride) return envOverride;
      var pMod = this.path;
      var appPaths = this.readAppPaths();
      if (appPaths && appPaths.scene_scout_dir) {
        return appPaths.scene_scout_dir;
      }
      var manualEpisodes = appSetting('appEpisodesPath');
      var episodesDir = '';
      if (manualEpisodes && pMod) {
        var nestedEp = pMod.join(manualEpisodes, 'episodes_storage');
        episodesDir = this.fileExists(nestedEp) ? nestedEp : manualEpisodes;
      } else if (appPaths && appPaths.episodes_storage_dir) {
        episodesDir = String(appPaths.episodes_storage_dir).trim();
      }
      if (episodesDir && pMod) {
        return pMod.join(pMod.dirname(episodesDir), 'amverge-scene-scout');
      }
      var home = this.getHomeDir();
      if (!pMod) return '';
      if (this.isWindows()) {
        var appData = process.env.APPDATA || (home ? pMod.join(home, 'AppData', 'Roaming') : '');
        return appData ? pMod.join(appData, 'AMVerge', 'amverge-scene-scout') : '';
      }
      if (process.platform === 'darwin') {
        return home ? pMod.join(home, 'Library', 'Application Support', 'AMVerge', 'amverge-scene-scout') : '';
      }
      return home ? pMod.join(home, '.local', 'share', 'AMVerge', 'amverge-scene-scout') : '';
    },

    getAppProcessEnv: function () {
      var env = {};
      for (var key in process.env) {
        if (process.env.hasOwnProperty(key)) env[key] = process.env[key];
      }
      delete env.PYTHONHOME;
      var appPaths = this.readAppPaths();
      if (appPaths) {
        if (!env.AMVERGE_CONFIG_DIR && appPaths.ai_config_dir) {
          env.AMVERGE_CONFIG_DIR = appPaths.ai_config_dir;
        }
        if (!env.HF_HOME && !env.HF_HUB_CACHE && appPaths.hf_home_dir) {
          env.HF_HOME = appPaths.hf_home_dir;
          delete env.TRANSFORMERS_CACHE;
        }
        if (!env.AMVERGE_SCENE_SCOUT_DIR && appPaths.scene_scout_dir) {
          env.AMVERGE_SCENE_SCOUT_DIR = appPaths.scene_scout_dir;
        }
      }
      if (!env.AMVERGE_SCENE_SCOUT_DIR && this.getSceneScoutDir) {
        var resolvedScoutDir = this.getSceneScoutDir();
        if (resolvedScoutDir) {
          env.AMVERGE_SCENE_SCOUT_DIR = resolvedScoutDir;
        }
      }
      env.PYTHONUTF8 = '1';
      env.PYTHONIOENCODING = 'utf-8';
      return env;
    },

    /** roots that can hold the shared AMVerge Python runtime, best first.
     *
     * The shared location belongs to neither product, so whichever installed
     * first provides it. The `app.amverge` entries are where the desktop app
     * used to keep its own: a venv hardcodes its absolute path, so an existing
     * one is used where it stands rather than moved.
     */
    getRuntimeRoots: function () {
      var path = this.path;
      var home = this.getHomeDir();
      var roots = [];

      var manual = appSetting('appRuntimePath');
      if (manual) roots.push(manual);
      var override = process.env.AMVERGE_RUNTIME_DIR;
      if (override) roots.push(override);

      var appPaths = this.readAppPaths();
      if (appPaths && appPaths.runtime_dir) {
        roots.push(appPaths.runtime_dir);
      }
      var appDataDirs = this.getAppDataDirs();
      for (var i = 0; i < appDataDirs.length; i++) {
        var pointerFile = path.join(appDataDirs[i], 'ai_storage_path.txt');
        if (this.fileExists(pointerFile)) {
          try {
            var customRoot = fs.readFileSync(pointerFile, 'utf8').trim();
            if (customRoot) {
              roots.push(path.join(customRoot, 'runtime'));
              roots.push(customRoot);
            }
          } catch (e) {}
        }
      }

      var local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
      var roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      var appSupport = path.join(home, 'Library', 'Application Support');

      // shared, product-named
      roots.push(path.join(local, 'AMVerge', 'runtime'));
      roots.push(path.join(appSupport, 'AMVerge', 'runtime'));
      roots.push(path.join(home, '.local', 'share', 'AMVerge', 'runtime'));

      // legacy, app-owned
      roots.push(path.join(roaming, 'app.amverge'));
      roots.push(path.join(appSupport, 'app.amverge'));
      roots.push(path.join(home, '.local', 'share', 'app.amverge'));

      return roots;
    },

    /** Python interpreter from the shared AMVerge runtime, or null.
     *
     * Using the same interpreter as the app means a pack installed in either
     * product is immediately usable in the other, instead of torch being
     * downloaded twice into two Pythons that know nothing about each other.
     *
     * Null when no runtime has been provisioned yet, in which case the caller
     * falls back to the configured or PATH python.
     */
    getAppAiPython: function () {
      try {
        var path = this.path;
        var roots = this.getRuntimeRoots();

        for (var i = 0; i < roots.length; i++) {
          var candidates = [
            path.join(roots[i], 'pyenv', 'Scripts', 'python.exe'),
            path.join(roots[i], 'pyenv', 'bin', 'python')
          ];
          for (var j = 0; j < candidates.length; j++) {
            if (this.fileExists(candidates[j])) return candidates[j];
          }
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'getAppAiPython failed: ' + e);
      }
      return null;
    },

    /** the `amverge` console script from the app's AI venv, or null.
     *
     * Preferred over `python -m amverge`, because a wheel install does not
     * necessarily ship `amverge/__main__.py` and `-m` then fails with "package
     * cannot be directly executed". The console script is generated from the
     * project's entry point, so it exists in every install, and it is what the
     * desktop app itself spawns.
     */
    getAppAiCli: function () {
      var python = this.getAppAiPython();
      return python ? this.siblingCliFor(python) : null;
    },

    /** the `amverge` script that sits beside a given interpreter, or null */
    siblingCliFor: function (pythonPath) {
      try {
        var path = this.path;
        var binDir = path.dirname(pythonPath);
        var names = process.platform === 'win32' ? ['amverge.exe', 'amverge.cmd'] : ['amverge'];
        for (var i = 0; i < names.length; i++) {
          var candidate = path.join(binDir, names[i]);
          if (this.fileExists(candidate)) return candidate;
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'siblingCliFor failed: ' + e);
      }
      return null;
    },

    /** Directory where amverge stores portable FFmpeg (matches Python config.py) */
    getAmvergeConfigDir: function () {
      var path = this.path;
      var home = this.getHomeDir();
      
      // Check AMVERGE_CONFIG_DIR env var first (highest priority)
      var override = (process.env.AMVERGE_CONFIG_DIR || '').trim();
      if (override) return override;
      
      // Check if app paths has ai_config_dir (from paths.json or ai_storage_path.txt)
      var appPaths = this.readAppPaths();
      if (appPaths && appPaths.ai_config_dir) {
        return appPaths.ai_config_dir;
      }
      
      // Default locations (matches Python's config.py fallback)
      var roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
      if (process.platform === 'win32') {
        return path.join(roaming, 'com.amverge.cli');
      } else if (process.platform === 'darwin') {
        return path.join(home, 'Library', 'Application Support', 'com.amverge.cli');
      }
      return path.join(home, '.config', 'com.amverge.cli');
    },

    /** Directory where portable FFmpeg is stored */
    getPortableFfmpegDir: function () {
      return this.path.join(this.getAmvergeConfigDir(), 'ffmpeg');
    },

    /** Find portable FFmpeg executable, or null if not installed */
    getPortableFfmpeg: function () {
      var path = this.path;
      var ffmpegDir = this.getPortableFfmpegDir();
      var names = process.platform === 'win32' ? ['ffmpeg.exe', 'ffmpeg'] : ['ffmpeg'];
      
      for (var i = 0; i < names.length; i++) {
        // Check bin/ subdirectory first (extracted zip structure)
        var binCandidate = path.join(ffmpegDir, 'bin', names[i]);
        if (this.fileExists(binCandidate)) return binCandidate;
        
        // Check root of ffmpeg dir
        var rootCandidate = path.join(ffmpegDir, names[i]);
        if (this.fileExists(rootCandidate)) return rootCandidate;
      }
      return null;
    },

    /** Find portable FFprobe executable, or null if not installed */
    getPortableFfprobe: function () {
      var path = this.path;
      var ffmpegDir = this.getPortableFfmpegDir();
      var names = process.platform === 'win32' ? ['ffprobe.exe', 'ffprobe'] : ['ffprobe'];
      
      for (var i = 0; i < names.length; i++) {
        var binCandidate = path.join(ffmpegDir, 'bin', names[i]);
        if (this.fileExists(binCandidate)) return binCandidate;
        
        var rootCandidate = path.join(ffmpegDir, names[i]);
        if (this.fileExists(rootCandidate)) return rootCandidate;
      }
      return null;
    },

    /** Check if FFmpeg is available (PATH or portable) */
    isFfmpegAvailable: function () {
      // Check portable first
      if (this.getPortableFfmpeg()) return true;
      
      // Check PATH
      if (!this.childProcess) return false;
      try {
        this.childProcess.execFileSync('ffmpeg', ['-version'], {
          encoding: 'utf8',
          timeout: 5000,
          windowsHide: true
        });
        return true;
      } catch (e) {
        return false;
      }
    },

    readAppTheme: function () {
      if (!fs || !path || !os) return null;
      try {
        var localAppData = process.env.LOCALAPPDATA || path.join(this.getHomeDir(), 'AppData', 'Local');
        var roamingAppData = process.env.APPDATA || path.join(this.getHomeDir(), 'AppData', 'Roaming');

        // Check if there is an explicit theme.json
        var jsonPaths = [
          path.join(roamingAppData, 'app.amverge', 'theme.json'),
          path.join(this.getHomeDir(), 'Library', 'Application Support', 'app.amverge', 'theme.json'),
          path.join(roamingAppData, 'com.amverge.cli', 'theme.json'),
          path.join(roamingAppData, 'AMVerge', 'theme.json')
        ];
        for (var j = 0; j < jsonPaths.length; j++) {
          if (fs.existsSync(jsonPaths[j])) {
            try {
              var parsed = JSON.parse(fs.readFileSync(jsonPaths[j], 'utf8'));
              if (parsed && parsed.accentColor) return parsed;
            } catch (e) {}
          }
        }

        // Search Tauri / WebView2 LevelDB storage for amverge.theme.v2
        var levelDbDirs = [
          path.join(localAppData, 'app.amverge', 'EBWebView', 'Default', 'Local Storage', 'leveldb'),
          path.join(localAppData, 'com.amiri.amverge', 'EBWebView', 'Default', 'Local Storage', 'leveldb')
        ];

        for (var i = 0; i < levelDbDirs.length; i++) {
          var ldir = levelDbDirs[i];
          if (!fs.existsSync(ldir)) continue;
          var files = fs.readdirSync(ldir);
          files.sort();
          files.reverse();

          for (var k = 0; k < files.length; k++) {
            var f = files[k];
            if (!endsWithStr(f, '.log') && !endsWithStr(f, '.ldb')) continue;
            var fullPath = path.join(ldir, f);
            try {
              var buffer = fs.readFileSync(fullPath);
              var str = buffer.toString('utf8');
              var idx = 0;
              var latestJson = null;

              while (true) {
                var pos = str.indexOf('"accentColor"', idx);
                if (pos === -1) break;
                var openBrace = str.lastIndexOf('{', pos);
                var closeBrace = str.indexOf('}', pos);
                if (openBrace !== -1 && closeBrace !== -1 && closeBrace > openBrace) {
                  var candidate = str.substring(openBrace, closeBrace + 1);
                  try {
                    var obj = JSON.parse(candidate);
                    if (obj && obj.accentColor) {
                      latestJson = obj;
                    }
                  } catch (err) {}
                }
                idx = pos + 13;
              }

              if (latestJson) {
                return latestJson;
              }
            } catch (readErr) {}
          }
        }

        // Fallback: Check if background.jpg exists in backgrounds dir
        var defaultBg = path.join(roamingAppData, 'app.amverge', 'backgrounds', 'background.jpg');
        if (fs.existsSync(defaultBg)) {
          return {
            accentColor: '#22c55e',
            backgroundGradientColor: '#001a00',
            backgroundImagePath: defaultBg,
            backgroundOpacity: 1.0,
            backgroundBlur: 0
          };
        }
      } catch (e) {
        dbg('warn', 'FileSystem', 'readAppTheme failed: ' + e);
      }
      return null;
    }
  };

  window.FileSystem = FileSystem;
})();
