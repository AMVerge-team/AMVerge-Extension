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

  function psQuote(val) {
    return "'" + String(val || '').replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";
  }

  function parseFilterExtensions(filter) {
    if (!filter) return [];
    var parts = String(filter).split('|');
    var exts = [];
    for (var i = 1; i < parts.length; i += 2) {
      var patterns = parts[i].split(';');
      for (var j = 0; j < patterns.length; j++) {
        var pat = patterns[j].trim();
        if (pat === '*.*' || pat === '*') return [];
        var m = pat.match(/^\*\.([a-zA-Z0-9]+)$/);
        if (m && exts.indexOf(m[1].toLowerCase()) === -1) {
          exts.push(m[1].toLowerCase());
        }
      }
    }
    return exts;
  }

  function existingDirectory(dir) {
    if (!dir || !fs) return '';
    try {
      var resolved = path ? path.resolve(dir) : dir;
      if (fs.existsSync(resolved) && fs.statSync(resolved).isDirectory()) return resolved;
    } catch (e) {}
    return '';
  }

  function macChoose(kind, promptText, startFolder, exts) {
    var validStart = existingDirectory(startFolder);
    var expr = 'choose ' + kind + ' with prompt (item 1 of argv)';
    var args = [promptText];
    if (validStart) {
      args.push(validStart);
      expr += ' default location (POSIX file (item ' + args.length + ' of argv) as alias)';
    }
    if (exts && exts.length) {
      var startIdx = args.length + 1;
      args = args.concat(exts);
      expr += ' of type (items ' + startIdx + ' thru ' + args.length + ' of argv)';
    }
    var script = 'on run argv\n  return POSIX path of (' + expr + ')\nend run';
    var res = childProcess.execFileSync('osascript', ['-e', script, '--'].concat(args), {
      encoding: 'utf8',
      timeout: 300000
    });
    return (res || '').trim();
  }

  function runPsDialog(psLines) {
    var result = childProcess.execFileSync('powershell.exe', ['-STA', '-NoProfile', '-Command', psLines.join('; ')], {
      encoding: 'utf8',
      timeout: 300000,
      windowsHide: true
    });
    return (result || '').trim();
  }

  var FileSystem = {
    fs: fs,
    path: path,
    os: os,
    childProcess: childProcess,

    isAvailable: function () {
      return fs !== null;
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
          return files.filter(function (f) { return f.endsWith(extension); }).map(function (f) { return path.join(dir, f); });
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
      if (process.platform === 'win32' && normalized.indexOf('//') === 0) {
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
      if (!childProcess) return '';
      try {
        var promptText = title || 'Select video';
        filter = filter || 'Video files|*.mp4;*.mkv;*.mov;*.avi;*.webm|All files|*.*';
        startFolder = startFolder || '';
        if (process.platform === 'darwin') {
          return macChoose('file', promptText, startFolder, parseFilterExtensions(filter));
        }
        if (process.platform !== 'win32') return '';
        var psLines = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '$f = New-Object System.Windows.Forms.OpenFileDialog',
          '$f.Title = ' + psQuote(promptText),
          '$f.Filter = ' + psQuote(filter)
        ];
        if (startFolder) psLines.push('$f.InitialDirectory = ' + psQuote(startFolder));
        psLines.push('$f.Multiselect = $false');
        psLines.push("if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $f.FileName } else { '' }");
        return runPsDialog(psLines);
      } catch (e) {
        return '';
      }
    },

    chooseFolder: function (title, startFolder) {
      if (!childProcess) return '';
      try {
        var promptText = title || 'Select folder';
        startFolder = startFolder || '';
        if (process.platform === 'darwin') {
          var out = macChoose('folder', promptText, startFolder);
          return out.length > 1 ? out.replace(/\/+$/, '') : out;
        }
        if (process.platform !== 'win32') return '';
        var psLines = [
          '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
          'Add-Type -AssemblyName System.Windows.Forms',
          '$f = New-Object System.Windows.Forms.FolderBrowserDialog',
          '$f.Description = ' + psQuote(promptText)
        ];
        if (startFolder) psLines.push('$f.SelectedPath = ' + psQuote(startFolder));
        psLines.push("if ($f.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $f.SelectedPath } else { '' }");
        return runPsDialog(psLines);
      } catch (e) {
        return '';
      }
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
        if (window.__adobe_cep__ && window.__adobe_cep__.getSystemPath) {
          var viaCep = window.__adobe_cep__.getSystemPath('extension');
          if (viaCep) return viaCep;
        }
      } catch (e) {}

      try {
        var raw = String(window.location.href || '').split('?')[0].split('#')[0];
        var href = decodeURIComponent(raw);
        if (/^file:\/\/(?:localhost)?\//i.test(href)) {
          href = href.replace(/^file:\/\/(?:localhost)?/i, '');
          if (/^\/[A-Za-z]:\//.test(href)) href = href.slice(1);
        } else {
          href = href.replace(/^file:/i, '');
        }
        return this.path.dirname(href);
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

    getAppProcessEnv: function () {
      var env = {};
      for (var key in process.env) {
        if (process.env.hasOwnProperty(key)) env[key] = process.env[key];
      }
      var appPaths = this.readAppPaths();
      if (appPaths) {
        if (!env.AMVERGE_CONFIG_DIR && appPaths.ai_config_dir) {
          env.AMVERGE_CONFIG_DIR = appPaths.ai_config_dir;
        }
        if (!env.HF_HOME && !env.HF_HUB_CACHE && appPaths.hf_home_dir) {
          env.HF_HOME = appPaths.hf_home_dir;
        }
        if (!env.AMVERGE_SCENE_SCOUT_DIR && appPaths.scene_scout_dir) {
          env.AMVERGE_SCENE_SCOUT_DIR = appPaths.scene_scout_dir;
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

      if (process.platform === 'win32') {
        var local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        var roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming');
        roots.push(path.join(local, 'AMVerge', 'runtime'));
        roots.push(path.join(roaming, 'app.amverge'));
      } else if (process.platform === 'darwin') {
        var appSupport = path.join(home, 'Library', 'Application Support');
        roots.push(path.join(appSupport, 'AMVerge', 'runtime'));
        roots.push(path.join(appSupport, 'app.amverge'));
      } else {
        var xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
        roots.push(path.join(xdgData, 'AMVerge', 'runtime'));
        roots.push(path.join(xdgData, 'app.amverge'));
      }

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
            if (!f.endsWith('.log') && !f.endsWith('.ldb')) continue;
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
