// AMVerge ExtendScript host
// Functions exposed to CEP JS via evalScript

function jsonEscape(value) {
  if (typeof value === "string") {
    return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  }
  return String(value);
}

function amvergeJson(ok, message, filePath, name, duration) {
  var out = '{"ok":' + (ok ? "true" : "false")
    + ',"message":"' + jsonEscape(message || "")
    + '","filePath":"' + jsonEscape(filePath || "")
    + '","name":"' + jsonEscape(name || "") + '"';
  if (typeof duration === "number" && isFinite(duration)) {
    out += ',"duration":' + duration;
  }
  out += '}';
  return out;
}

function amvergeBatchJson(ok, imported, failed, message) {
  return '{"ok":' + (ok ? "true" : "false")
    + ',"imported":' + (imported || 0)
    + ',"failed":' + (failed || 0)
    + ',"message":"' + jsonEscape(message || "") + '"}';
}

function isWindowsOS() {
  try {
    return typeof $ !== "undefined" && $.os && String($.os).toLowerCase().indexOf("windows") !== -1;
  } catch (e) {
    return false;
  }
}

function sameFsPath(a, b) {
  var sa = String(a || "");
  var sb = String(b || "");
  if (!sa || !sb) return false;
  if (isWindowsOS() || /^[A-Za-z]:[\\/]/.test(sa) || /^[A-Za-z]:[\\/]/.test(sb)) {
    return sa.replace(/\\/g, "/").toLowerCase() === sb.replace(/\\/g, "/").toLowerCase();
  }
  return sa === sb;
}

function amvergeDecodeArg(val) {
  if (typeof val !== "string") return val;
  if (val.indexOf("amverge_uri:") === 0) {
    try {
      return decodeURIComponent(val.slice(12));
    } catch (e) {
      return val.slice(12);
    }
  }
  return val;
}

function amvergeResolveFile(rawPath) {
  var decoded = amvergeDecodeArg(rawPath);
  var f = null;
  if (typeof File.encode === "function") {
    try {
      f = new File(File.encode(decoded));
    } catch (e) {
      f = null;
    }
  }
  if (!f || !f.exists) {
    f = new File(decoded);
  }
  return { file: f, path: decoded };
}

function amvergeParseJson(text) {
  if (typeof text !== "string") throw new Error("JSON input must be a string");
  var at = 0;
  var len = text.length;
  var maxDepth = 64;

  function skipWs() {
    while (at < len) {
      var c = text.charCodeAt(at);
      if (c === 32 || c === 9 || c === 10 || c === 13) at++;
      else break;
    }
  }

  function parseString() {
    if (text.charAt(at) !== '"') throw new Error("Expected string");
    at++;
    var out = "";
    while (at < len) {
      var ch = text.charAt(at);
      var code = text.charCodeAt(at);
      if (ch === '"') {
        at++;
        return out;
      }
      if (code < 32) throw new Error("Control character in string");
      if (ch === "\\") {
        at++;
        if (at >= len) throw new Error("Unterminated escape");
        var esc = text.charAt(at);
        at++;
        if (esc === '"' || esc === "\\" || esc === "/") out += esc;
        else if (esc === "b") out += "\b";
        else if (esc === "f") out += "\f";
        else if (esc === "n") out += "\n";
        else if (esc === "r") out += "\r";
        else if (esc === "t") out += "\t";
        else if (esc === "u") {
          var hex = text.slice(at, at + 4);
          if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw new Error("Invalid unicode escape");
          out += String.fromCharCode(parseInt(hex, 16));
          at += 4;
        } else {
          throw new Error("Invalid escape sequence");
        }
      } else {
        out += ch;
        at++;
      }
    }
    throw new Error("Unterminated string");
  }

  function parseNumber() {
    var start = at;
    if (text.charAt(at) === "-") at++;
    if (at >= len) throw new Error("Invalid number");
    if (text.charAt(at) === "0") {
      at++;
    } else if (text.charAt(at) >= "1" && text.charAt(at) <= "9") {
      while (at < len && text.charAt(at) >= "0" && text.charAt(at) <= "9") at++;
    } else {
      throw new Error("Invalid number");
    }
    if (at < len && text.charAt(at) === ".") {
      at++;
      if (at >= len || text.charAt(at) < "0" || text.charAt(at) > "9") throw new Error("Invalid fraction");
      while (at < len && text.charAt(at) >= "0" && text.charAt(at) <= "9") at++;
    }
    if (at < len && (text.charAt(at) === "e" || text.charAt(at) === "E")) {
      at++;
      if (at < len && (text.charAt(at) === "+" || text.charAt(at) === "-")) at++;
      if (at >= len || text.charAt(at) < "0" || text.charAt(at) > "9") throw new Error("Invalid exponent");
      while (at < len && text.charAt(at) >= "0" && text.charAt(at) <= "9") at++;
    }
    var num = Number(text.slice(start, at));
    if (!isFinite(num)) throw new Error("Number out of range");
    return num;
  }

  function parseArray(depth) {
    if (depth > maxDepth) throw new Error("Maximum JSON depth exceeded");
    at++;
    var arr = [];
    skipWs();
    if (at < len && text.charAt(at) === "]") {
      at++;
      return arr;
    }
    while (at < len) {
      skipWs();
      arr.push(parseValue(depth + 1));
      skipWs();
      var ch = text.charAt(at);
      if (ch === "]") {
        at++;
        return arr;
      }
      if (ch !== ",") throw new Error("Expected comma or closing bracket");
      at++;
    }
    throw new Error("Unterminated array");
  }

  function parseObject(depth) {
    if (depth > maxDepth) throw new Error("Maximum JSON depth exceeded");
    at++;
    var obj = {};
    skipWs();
    if (at < len && text.charAt(at) === "}") {
      at++;
      return obj;
    }
    while (at < len) {
      skipWs();
      var key = parseString();
      skipWs();
      if (text.charAt(at) !== ":") throw new Error("Expected colon");
      at++;
      skipWs();
      obj[key] = parseValue(depth + 1);
      skipWs();
      var ch = text.charAt(at);
      if (ch === "}") {
        at++;
        return obj;
      }
      if (ch !== ",") throw new Error("Expected comma or closing brace");
      at++;
    }
    throw new Error("Unterminated object");
  }

  function parseValue(depth) {
    skipWs();
    if (at >= len) throw new Error("Unexpected end of JSON");
    var ch = text.charAt(at);
    if (ch === "{") return parseObject(depth);
    if (ch === "[") return parseArray(depth);
    if (ch === '"') return parseString();
    if (ch === "-" || (ch >= "0" && ch <= "9")) return parseNumber();
    if (text.slice(at, at + 4) === "true") {
      at += 4;
      return true;
    }
    if (text.slice(at, at + 5) === "false") {
      at += 5;
      return false;
    }
    if (text.slice(at, at + 4) === "null") {
      at += 4;
      return null;
    }
    throw new Error("Unexpected token at " + at);
  }

  var result = parseValue(0);
  skipWs();
  if (at !== len) throw new Error("Unexpected trailing content");
  return result;
}

function isPremiere() {
  try {
    if (typeof BridgeTalk !== "undefined" && BridgeTalk.appName && String(BridgeTalk.appName).toLowerCase().indexOf("premiere") !== -1) {
      return true;
    }
    if (typeof app !== "undefined") {
      if (app.appName && String(app.appName).indexOf("Premiere") !== -1) return true;
      if (app.project && typeof app.project.rootItem !== "undefined" && typeof CompItem === "undefined") return true;
    }
    return false;
  } catch (e) {
    return false;
  }
}

function pproFindOrCreateBin(parentItem, binName) {
  if (!parentItem || !parentItem.children) return null;
  for (var i = 0; i < parentItem.children.numItems; i++) {
    var child = parentItem.children[i];
    if (child && child.type === ProjectItemType.BIN && child.name === binName) {
      return child;
    }
  }
  return parentItem.createBin(binName);
}

function pproFindItemByPath(parentItem, targetFsName) {
  if (!parentItem || !parentItem.children) return null;
  var lowerTarget = String(targetFsName).toLowerCase();
  for (var i = 0; i < parentItem.children.numItems; i++) {
    var child = parentItem.children[i];
    if (!child) continue;
    if (child.type === ProjectItemType.BIN) {
      var nested = pproFindItemByPath(child, targetFsName);
      if (nested) return nested;
    } else if (child.getMediaPath) {
      try {
        var mediaPath = child.getMediaPath();
        if (mediaPath && String(mediaPath).toLowerCase() === lowerTarget) {
          return child;
        }
      } catch (e) {}
    }
  }
  return null;
}

function importClipToPremiere(filePath, layerName, sourceIn, sourceDuration, timelineStart) {
  try {
    if (!app.project || !app.project.rootItem) {
      return amvergeJson(false, "No project open");
    }

    var resolved = amvergeResolveFile(filePath);
    var targetFile = resolved.file;
    layerName = amvergeDecodeArg(layerName);
    if (!targetFile.exists) {
      return amvergeJson(false, "File not found: " + resolved.path);
    }

    var targetBin = pproFindOrCreateBin(app.project.rootItem, "AMVerge Clips") || app.project.rootItem;
    var projectItem = pproFindItemByPath(targetBin, targetFile.fsName) || pproFindItemByPath(app.project.rootItem, targetFile.fsName);
    var wasNewlyImported = false;

    if (!projectItem) {
      var imported = app.project.importFiles([targetFile.fsName], true, targetBin, false);
      if (!imported) {
        return amvergeJson(false, "Failed to import footage into Premiere Pro");
      }
      wasNewlyImported = true;
      projectItem = pproFindItemByPath(targetBin, targetFile.fsName);
      if (!projectItem && targetBin.children && targetBin.children.numItems > 0) {
        projectItem = targetBin.children[targetBin.children.numItems - 1];
      }
    }

    if (!projectItem) {
      return amvergeJson(false, "Imported clip could not be located in project");
    }

    var hasRange = typeof sourceIn === "number" && sourceIn >= 0 && typeof sourceDuration === "number" && sourceDuration > 0;
    if (wasNewlyImported && !hasRange && layerName && projectItem.name !== layerName) {
      try {
        projectItem.name = layerName;
      } catch (e) {}
    }

    var prevIn = null;
    var prevOut = null;
    var modifiedRange = false;
    if (hasRange) {
      try {
        if (projectItem.getInPoint) prevIn = projectItem.getInPoint(4);
        if (projectItem.getOutPoint) prevOut = projectItem.getOutPoint(4);
      } catch (eSave) {}
      try {
        var inTicks = String(Math.round(sourceIn * 254016000000));
        var outTicks = String(Math.round((sourceIn + sourceDuration) * 254016000000));
        projectItem.setInPoint(inTicks, 4);
        projectItem.setOutPoint(outTicks, 4);
        modifiedRange = true;
      } catch (e) {}
    }

    var seq = app.project.activeSequence;
    var resultJson;
    if (seq && seq.videoTracks && seq.videoTracks.numTracks > 0) {
      var targetTime = typeof timelineStart === "number" && timelineStart >= 0
        ? timelineStart
        : seq.getPlayerPosition();
      seq.videoTracks[0].overwriteClip(projectItem, targetTime);
      resultJson = amvergeJson(true, "Imported clip to active sequence", resolved.path, layerName || projectItem.name, hasRange ? sourceDuration : undefined);
    } else {
      resultJson = amvergeJson(true, "Imported clip into AMVerge Clips bin", resolved.path, layerName || projectItem.name, hasRange ? sourceDuration : undefined);
    }

    if (modifiedRange) {
      try {
        if (prevIn && prevIn.ticks !== undefined) projectItem.setInPoint(String(prevIn.ticks), 4);
        else if (typeof prevIn === "string" && prevIn) projectItem.setInPoint(prevIn, 4);
        else if (projectItem.clearInPoint) projectItem.clearInPoint(4);
        if (prevOut && prevOut.ticks !== undefined) projectItem.setOutPoint(String(prevOut.ticks), 4);
        else if (typeof prevOut === "string" && prevOut) projectItem.setOutPoint(prevOut, 4);
        else if (projectItem.clearOutPoint) projectItem.clearOutPoint(4);
      } catch (eRestore) {}
    }

    return resultJson;
  } catch (err) {
    return amvergeJson(false, "Premiere ExtendScript error: " + String(err));
  }
}

function pproGetSelectedLayerInfo() {
  try {
    if (!app.project) {
      return '{"ok":false,"message":"No project open"}';
    }

    var projectItem = null;
    var trackItem = null;
    var layerIndex = 0;
    var seq = app.project.activeSequence;

    if (seq && seq.getSelection) {
      var selection = seq.getSelection();
      if (selection && selection.length > 0) {
        for (var i = 0; i < selection.length; i++) {
          var item = selection[i];
          if (item && item.projectItem && item.mediaType !== "Audio") {
            trackItem = item;
            projectItem = item.projectItem;
            layerIndex = i + 1;
            break;
          }
        }
        if (!projectItem) {
          for (var k = 0; k < selection.length; k++) {
            if (selection[k] && selection[k].projectItem) {
              trackItem = selection[k];
              projectItem = selection[k].projectItem;
              layerIndex = k + 1;
              break;
            }
          }
        }
      }
    }

    if (!projectItem && seq && seq.videoTracks) {
      for (var t = 0; t < seq.videoTracks.numTracks && !projectItem; t++) {
        var vTrack = seq.videoTracks[t];
        if (!vTrack || !vTrack.clips) continue;
        for (var c = 0; c < vTrack.clips.numItems; c++) {
          var clip = vTrack.clips[c];
          if (clip && clip.isSelected && clip.isSelected() && clip.projectItem) {
            trackItem = clip;
            projectItem = clip.projectItem;
            layerIndex = c + 1;
            break;
          }
        }
      }
    }

    if (!projectItem && app.getCurrentProjectViewSelection) {
      var binSel = app.getCurrentProjectViewSelection();
      if (binSel && binSel.length > 0) {
        for (var j = 0; j < binSel.length; j++) {
          if (binSel[j] && binSel[j].type !== ProjectItemType.BIN && binSel[j].getMediaPath) {
            projectItem = binSel[j];
            layerIndex = j + 1;
            break;
          }
        }
      }
    }

    if (!projectItem) {
      return '{"ok":false,"message":"No clip selected"}';
    }

    var filePath = "";
    try {
      filePath = projectItem.getMediaPath() || "";
    } catch (e) {}

    var name = projectItem.name || "Unknown";
    var dur = 0;
    if (trackItem && trackItem.duration && typeof trackItem.duration.seconds === "number") {
      dur = trackItem.duration.seconds;
    }

    var json = '{"ok":true';
    json += ',"name":"' + jsonEscape(name) + '"';
    json += ',"filePath":"' + jsonEscape(filePath) + '"';
    json += ',"width":0,"height":0,"frameRate":0,"duration":' + dur.toFixed(2);
    json += ',"layerIndex":' + (layerIndex || 1);
    json += ',"layerName":"' + jsonEscape(String((trackItem && trackItem.name) || name)) + '"';
    if (seq) {
      json += ',"compName":"' + jsonEscape(String(seq.name || "")) + '"';
      if (trackItem) {
        json += ',"layerDuration":' + dur.toFixed(2);
      }
    }
    json += '}';
    return json;
  } catch (err) {
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

function pproCollectFootage(parentItem, parts) {
  if (!parentItem || !parentItem.children) return;
  for (var i = 0; i < parentItem.children.numItems; i++) {
    var child = parentItem.children[i];
    if (!child) continue;
    if (child.type === ProjectItemType.BIN) {
      pproCollectFootage(child, parts);
    } else if (child.getMediaPath) {
      try {
        var mediaPath = child.getMediaPath();
        if (mediaPath) {
          parts.push('{"name":"' + jsonEscape(child.name || "") + '","path":"' + jsonEscape(mediaPath) + '"}');
        }
      } catch (e) {}
    }
  }
}

function pproGetProjectFootage() {
  try {
    if (!app.project || !app.project.rootItem) {
      return '{"ok":false,"message":"No project open"}';
    }
    var parts = [];
    pproCollectFootage(app.project.rootItem, parts);
    return '{"ok":true,"items":[' + parts.join(',') + ']}';
  } catch (e) {
    return '{"ok":false,"message":"' + jsonEscape(e.toString()) + '"}';
  }
}

function importClipToAE(filePath, layerName, autoScale, offset, prevDuration, sourceIn, sourceDuration, timelineStart) {
  if (isPremiere()) {
    return importClipToPremiere(filePath, layerName, sourceIn, sourceDuration, timelineStart);
  }
  try {
    if (!app.project) {
      return amvergeJson(false, "No project open");
    }

    var resolved = amvergeResolveFile(filePath);
    var targetFile = resolved.file;
    layerName = amvergeDecodeArg(layerName);
    if (!targetFile.exists) {
      return amvergeJson(false, "File not found: " + resolved.path);
    }

    var comp = app.project.activeItem;
    if (!comp || !(comp instanceof CompItem)) {
      var foundComp = null;
      for (var i = 1; i <= app.project.numItems; i++) {
        if (app.project.item(i) instanceof CompItem) {
          foundComp = app.project.item(i);
          break;
        }
      }
      if (foundComp) {
        comp = foundComp;
      } else {
        comp = app.project.items.addComp("AMVerge Comp", 1920, 1080, 1.0, 60.0, 24.0);
      }
    }

    var folderName = "AMVerge Clips";
    var targetFolder = null;
    for (var f = 1; f <= app.project.numItems; f++) {
      var itm = app.project.item(f);
      if (itm instanceof FolderItem && itm.name === folderName) {
        targetFolder = itm;
        break;
      }
    }
    if (!targetFolder) {
      targetFolder = app.project.items.addFolder(folderName);
    }

    var footage = null;
    for (var j = 1; j <= app.project.numItems; j++) {
      var item = app.project.item(j);
      if (item instanceof FootageItem && !item.footageMissing && item.mainSource && item.mainSource.file) {
        if (sameFsPath(item.mainSource.file.fsName, targetFile.fsName)) {
          footage = item;
          break;
        }
      }
    }

    if (!footage) {
      var importOptions = new ImportOptions(targetFile);
      try { importOptions.sequence = false; } catch (eSeq) {}
      footage = app.project.importFile(importOptions);
    }

    if (!footage) {
      return amvergeJson(false, "Failed to import footage");
    }

    if (targetFolder && footage.parentFolder !== targetFolder) {
      footage.parentFolder = targetFolder;
    }

    var layer = comp.layers.add(footage);
    if (!layer) {
      return amvergeJson(false, "Failed to add layer to composition");
    }

    if (layerName) {
      layer.name = layerName;
    }

    if (typeof timelineStart !== "number") timelineStart = offset ? prevDuration : 0;
    if (typeof sourceIn !== "number" || sourceIn < 0) sourceIn = 0;

    var fd = (typeof footage.frameDuration === "number" && footage.frameDuration > 0) ? footage.frameDuration : 0;
    var fDur = (typeof footage.duration === "number" && footage.duration > 0) ? footage.duration : 0;

    if (fd > 0) {
      sourceIn = Math.round(sourceIn / fd) * fd;
    }
    if (fDur > 0 && sourceIn >= fDur) {
      sourceIn = Math.max(0, fDur - (fd > 0 ? fd : 0.05));
    }

    var appliedDur = null;
    layer.startTime = timelineStart - sourceIn;
    if (typeof sourceDuration === "number" && sourceDuration > 0) {
      var targetOut = sourceIn + sourceDuration;
      if (fd > 0) {
        targetOut = Math.round(targetOut / fd) * fd;
      }
      if (fDur > 0 && targetOut > fDur) {
        targetOut = fDur;
      }
      var minDur = fd > 0 ? fd : 0.05;
      appliedDur = Math.max(minDur, targetOut - sourceIn);
      if (fDur > 0 && sourceIn + appliedDur > fDur) {
        appliedDur = Math.max(0.01, fDur - sourceIn);
      }
      layer.inPoint = timelineStart;
      layer.outPoint = timelineStart + appliedDur;
    }

    if (autoScale !== false && footage.hasVideo !== false && footage.width > 0 && footage.height > 0) {
      var scaleX = (comp.width / footage.width) * 100;
      var scaleY = (comp.height / footage.height) * 100;
      var uniformScale = Math.min(scaleX, scaleY);
      var scaleProp = layer.property("Scale");
      if (scaleProp) scaleProp.setValue([uniformScale, uniformScale]);
    }

    return amvergeJson(true, "Successfully imported clip", resolved.path, layerName || footage.name, appliedDur !== null ? appliedDur : undefined);
  } catch (err) {
    return amvergeJson(false, "ExtendScript error: " + String(err));
  }
}

function importSceneToAE(jsonStr) {
  var data = {};
  try {
    data = amvergeParseJson(jsonStr);
  } catch (e) {
    return amvergeJson(false, "Invalid JSON input");
  }

  return importClipToAE(data.filePath, data.layerName, data.autoScale, data.offset, data.prevDuration, data.sourceIn, data.sourceDuration, data.timelineStart);
}

function pproComputeSpanRange(seq) {
  var minIn = null;
  var maxOut = null;
  try {
    if (seq && seq.getSelection) {
      var sel = seq.getSelection();
      if (sel && sel.length > 0) {
        for (var i = 0; i < sel.length; i++) {
          var item = sel[i];
          if (item && item.start && item.end && typeof item.start.seconds === "number" && typeof item.end.seconds === "number") {
            if (minIn === null || item.start.seconds < minIn) minIn = item.start.seconds;
            if (maxOut === null || item.end.seconds > maxOut) maxOut = item.end.seconds;
          }
        }
      }
    }
  } catch (e) {}
  if (minIn !== null && maxOut !== null && maxOut > minIn) {
    return { start: minIn, end: maxOut };
  }
  return null;
}

function computePlannedDurations(clips, spanStart, spanEnd) {
  var nats = [];
  var sumNat = 0;
  for (var i = 0; i < clips.length; i++) {
    var d = (typeof clips[i].sourceDuration === "number" && clips[i].sourceDuration > 0) ? clips[i].sourceDuration : 1;
    nats.push(d);
    sumNat += d;
  }
  if (spanEnd === null || spanEnd <= spanStart) {
    return nats;
  }
  var totalSpan = Math.max(0.05, spanEnd - spanStart);
  if (sumNat <= totalSpan) {
    return nats;
  }
  var scaled = [];
  for (var j = 0; j < nats.length; j++) {
    var share = (nats[j] / sumNat) * totalSpan;
    scaled.push(Math.min(nats[j], Math.max(0.05, share)));
  }
  return scaled;
}

function importScenesBatchToAE(jsonStr) {
  var data = {};
  try {
    data = amvergeParseJson(jsonStr);
  } catch (e) {
    return amvergeBatchJson(false, 0, 0, "Invalid JSON input");
  }

  var clips = data && data.clips ? data.clips : [];
  if (!clips.length) return amvergeBatchJson(false, 0, 0, "No clips to import");

  if (isPremiere()) {
    var tPpro = 0;
    var pproSpanEnd = null;
    try {
      if (app.project && app.project.activeSequence) {
        var activeSeq = app.project.activeSequence;
        if (activeSeq.getPlayerPosition) {
          tPpro = activeSeq.getPlayerPosition().seconds || 0;
        }
        if (data.mode === "span_selected") {
          var pproSpan = pproComputeSpanRange(activeSeq);
          if (pproSpan) {
            tPpro = pproSpan.start;
            pproSpanEnd = pproSpan.end;
          }
        }
      }
    } catch (ePpro) {}

    var pproDurs = computePlannedDurations(clips, tPpro, pproSpanEnd);
    var pproImported = 0;
    var pproFailed = 0;
    var pproFirstErr = "";

    for (var p = 0; p < clips.length; p++) {
      var pc = clips[p];
      var pdur = pproDurs[p];
      if (pproSpanEnd !== null) {
        var pRem = pproSpanEnd - tPpro;
        if (pRem <= 0.001) break;
        pdur = Math.min(pdur, pRem);
      }
      var pRaw = importClipToPremiere(pc.filePath, pc.layerName, pc.sourceIn || 0, pdur, tPpro);
      var pRes = null;
      try { pRes = amvergeParseJson(pRaw); } catch (eParseP) {}
      if (pRes && pRes.ok) {
        pproImported++;
        tPpro += (typeof pRes.duration === "number" && pRes.duration > 0) ? pRes.duration : pdur;
      } else {
        pproFailed++;
        if (!pproFirstErr) pproFirstErr = (pRes && pRes.message) ? pRes.message : "Premiere import failed";
      }
    }

    var pproOk = pproImported > 0 && pproFailed === 0;
    var pproMsg = pproOk
      ? ("Imported " + pproImported + " clip(s)")
      : (pproImported > 0
        ? ("Imported " + pproImported + " clip(s), " + pproFailed + " failed: " + pproFirstErr)
        : (pproFirstErr || "Failed to import clips"));
    return amvergeBatchJson(pproOk, pproImported, pproFailed, pproMsg);
  }

  try {
    var comp = app.project ? app.project.activeItem : null;
    if (!comp || !(comp instanceof CompItem)) {
      return amvergeBatchJson(false, 0, clips.length, "Please open or select a composition first.");
    }

    var startTime = comp.time || 0;
    var spanEnd = null;
    if (data.mode === "span_selected" && comp.selectedLayers && comp.selectedLayers.length > 0) {
      var minIn = comp.selectedLayers[0].inPoint;
      var maxOut = comp.selectedLayers[0].outPoint;
      for (var s = 1; s < comp.selectedLayers.length; s++) {
        if (comp.selectedLayers[s].inPoint < minIn) minIn = comp.selectedLayers[s].inPoint;
        if (comp.selectedLayers[s].outPoint > maxOut) maxOut = comp.selectedLayers[s].outPoint;
      }
      startTime = minIn;
      spanEnd = maxOut;
    }

    var plannedDurs = computePlannedDurations(clips, startTime, spanEnd);
    var importedCount = 0;
    var failedCount = 0;
    var firstError = "";

    app.beginUndoGroup("AMVerge Scene Scout Import");
    try {
      var cursor = startTime;
      for (var i = 0; i < clips.length; i++) {
        var c = clips[i];
        var dur = plannedDurs[i];
        if (spanEnd !== null) {
          var remaining = spanEnd - cursor;
          if (remaining <= 0.001) break;
          dur = Math.min(dur, remaining);
        }
        var raw = importClipToAE(c.filePath, c.layerName, data.autoScale !== false, 0, 0, c.sourceIn || 0, dur, cursor);
        var res = null;
        try { res = amvergeParseJson(raw); } catch (eParse) {}
        if (res && res.ok) {
          importedCount++;
          cursor += (typeof res.duration === "number" && res.duration > 0) ? res.duration : dur;
        } else {
          failedCount++;
          if (!firstError) firstError = (res && res.message) ? res.message : "Import failed";
        }
      }
    } finally {
      app.endUndoGroup();
    }

    var batchOk = importedCount > 0 && failedCount === 0;
    var batchMsg = batchOk
      ? ("Imported " + importedCount + " clip(s)")
      : (importedCount > 0
        ? ("Imported " + importedCount + " clip(s), " + failedCount + " failed: " + firstError)
        : (firstError || "Failed to import clips"));
    return amvergeBatchJson(batchOk, importedCount, failedCount, batchMsg);
  } catch (err) {
    return amvergeBatchJson(false, 0, clips.length, "ExtendScript batch error: " + String(err));
  }
}

// Get selected layer info from AE or Premiere Pro
function _resolveFileFromItem(item, depth) {
  if (!item || depth > 6) return null;

  // 1. FootageItem: FileSource, shorthand .file, or proxySource
  if (item instanceof FootageItem) {
    try {
      if (item.mainSource && item.mainSource instanceof FileSource && item.mainSource.file && item.mainSource.file.exists) {
        return {
          filePath: item.mainSource.file.fsName,
          sourceType: item.mainSource.isStill ? "still" : "footage",
          item: item
        };
      }
    } catch (e) {}
    try {
      if (item.file && item.file.exists) {
        return { filePath: item.file.fsName, sourceType: "footage", item: item };
      }
    } catch (e) {}
    try {
      if (item.proxySource && item.proxySource instanceof FileSource && item.proxySource.file && item.proxySource.file.exists) {
        return { filePath: item.proxySource.file.fsName, sourceType: "proxy", item: item };
      }
    } catch (e) {}
    return null;
  }

  // 2. CompItem (Pre-comp): proxySource first, then walk enabled video layers recursively
  if (item instanceof CompItem) {
    try {
      if (item.proxySource && item.proxySource instanceof FileSource && item.proxySource.file && item.proxySource.file.exists) {
        return { filePath: item.proxySource.file.fsName, sourceType: "precomp_proxy", item: item };
      }
    } catch (e) {}

    // Pass 1: enabled video layers (skip adjustment/null/guide layers)
    for (var i = 1; i <= item.numLayers; i++) {
      var lyr = item.layer(i);
      if (!lyr || !lyr.enabled) continue;
      if (lyr.adjustmentLayer || lyr.nullLayer || lyr.guideLayer) continue;
      if (!(lyr instanceof AVLayer) || !lyr.source) continue;
      var found = _resolveFileFromItem(lyr.source, depth + 1);
      if (found && found.filePath) {
        found.sourceType = depth === 0 ? "precomp_source" : found.sourceType;
        return found;
      }
    }

    // Pass 2: fallback to any AVLayer with a file source (even if muted/disabled)
    for (var j = 1; j <= item.numLayers; j++) {
      var lyr2 = item.layer(j);
      if (!lyr2 || lyr2.adjustmentLayer || lyr2.nullLayer) continue;
      if (!(lyr2 instanceof AVLayer) || !lyr2.source) continue;
      var found2 = _resolveFileFromItem(lyr2.source, depth + 1);
      if (found2 && found2.filePath) {
        found2.sourceType = depth === 0 ? "precomp_source" : found2.sourceType;
        return found2;
      }
    }
  }

  return null;
}

function _describeNonFileLayer(lyr) {
  if (!lyr) return "Unknown layer";
  if (lyr instanceof TextLayer) return "Text layer";
  if (lyr instanceof ShapeLayer) return "Shape layer";
  if (lyr instanceof CameraLayer) return "Camera layer";
  if (lyr instanceof LightLayer) return "Light layer";
  if (lyr.nullLayer) return "Null layer";
  if (lyr.adjustmentLayer) return "Adjustment layer";
  if (lyr instanceof AVLayer && lyr.source) {
    if (lyr.source instanceof CompItem) return "Pre-comp (no video file inside)";
    if (lyr.source instanceof FootageItem && lyr.source.mainSource instanceof SolidSource) return "Solid layer";
    if (lyr.source instanceof FootageItem && lyr.source.mainSource instanceof PlaceholderSource) return "Placeholder footage";
  }
  return "Unsupported layer";
}

function getSelectedLayerInfo() {
  if (isPremiere()) {
    return pproGetSelectedLayerInfo();
  }
  try {
    if (!app.project) {
      return '{"ok":false,"message":"No project open"}';
    }

    var comp = app.project.activeItem;
    var layer = null;
    var footage = null;
    var resolved = null;
    var skippedReason = "";

    // Check selected layers in active comp (normal footage, proxies, pre-comps, nested pre-comps)
    if (comp && comp instanceof CompItem) {
      var sel = comp.selectedLayers;
      if (sel && sel.length > 0) {
        for (var i = 0; i < sel.length; i++) {
          var lyr = sel[i];
          if (!lyr) continue;
          if (lyr instanceof AVLayer && lyr.source) {
            var res = _resolveFileFromItem(lyr.source, 0);
            if (res && res.filePath) {
              layer = lyr;
              footage = res.item;
              resolved = res;
              break;
            }
            if (!footage && lyr.source.width > 0 && lyr.source.height > 0) {
              layer = lyr;
              footage = lyr.source;
              skippedReason = _describeNonFileLayer(lyr);
            }
          } else if (!skippedReason) {
            skippedReason = _describeNonFileLayer(lyr);
          }
        }
      }
    }

    // Fallback: selected item in project panel (FootageItem or CompItem)
    if (!resolved && app.project.selection && app.project.selection.length > 0) {
      for (var j = 0; j < app.project.selection.length; j++) {
        var itm = app.project.selection[j];
        var resProj = _resolveFileFromItem(itm, 0);
        if (resProj && resProj.filePath) {
          footage = resProj.item;
          resolved = resProj;
          break;
        }
      }
    }

    // Fallback: active item is footage
    if (!resolved && comp instanceof FootageItem) {
      var resAct = _resolveFileFromItem(comp, 0);
      if (resAct && resAct.filePath) {
        footage = resAct.item;
        resolved = resAct;
      } else if (!footage) {
        footage = comp;
      }
    }

    if (!footage) {
      var msg = skippedReason
        ? (skippedReason + " has no video file on disk")
        : "No video layer or footage selected";
      return '{"ok":false,"message":"' + jsonEscape(msg) + '"}';
    }

    var w = parseInt(footage.width) || 0;
    var h = parseInt(footage.height) || 0;
    var fps = parseFloat(footage.frameRate) || 0;
    var dur = parseFloat(footage.duration) || 0;
    var name = footage.name || "Unknown";
    var filePath = resolved ? resolved.filePath : "";
    var sourceType = resolved ? resolved.sourceType : (footage instanceof CompItem ? "precomp" : "other");

    var json = '{"ok":true';
    json += ',"name":"' + jsonEscape(name) + '"';
    json += ',"filePath":"' + jsonEscape(filePath) + '"';
    json += ',"sourceType":"' + jsonEscape(sourceType) + '"';
    if (!filePath && skippedReason) {
      json += ',"sourceNote":"' + jsonEscape(skippedReason + " has no direct video file on disk") + '"';
    }
    json += ',"width":' + w;
    json += ',"height":' + h;
    json += ',"frameRate":' + fps.toFixed(3);
    json += ',"duration":' + dur.toFixed(2);

    if (comp && comp instanceof CompItem) {
      json += ',"compName":"' + jsonEscape(String(comp.name || "")) + '"';
      json += ',"compWidth":' + (parseInt(comp.width) || 0);
      json += ',"compHeight":' + (parseInt(comp.height) || 0);
      json += ',"compFrameRate":' + parseFloat(comp.frameRate || 0).toFixed(3);
      if (layer) {
        json += ',"layerName":"' + jsonEscape(String(layer.name || "")) + '"';
        json += ',"layerIndex":' + layer.index;
        var layerIn = parseFloat(layer.inPoint) || 0;
        var layerOut = parseFloat(layer.outPoint) || 0;
        json += ',"layerDuration":' + (layerOut - layerIn).toFixed(2);
      }
    }

    json += '}';
    return json;

  } catch (err) {
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

// List footage items in the project panel that have a source file
function getProjectFootage() {
  if (isPremiere()) {
    return pproGetProjectFootage();
  }
  try {
    if (!app.project) {
      return '{"ok":false,"message":"No project open"}';
    }
    var parts = [];
    for (var i = 1; i <= app.project.numItems; i++) {
      var itm = app.project.item(i);
      if (itm instanceof FootageItem && itm.mainSource && itm.mainSource.file) {
        parts.push('{"name":"' + jsonEscape(itm.name) + '","path":"' + jsonEscape(itm.mainSource.file.fsName) + '"}');
      }
    }
    return '{"ok":true,"items":[' + parts.join(',') + ']}';
  } catch (e) {
    return '{"ok":false,"message":"' + jsonEscape(e.toString()) + '"}';
  }
}

function _amvRestoreCapture() {
  var st = $.global.amvCapture;
  $.global.amvCapture = null;
  if (!st || !st.solos) return;
  for (var i = 0; i < st.solos.length; i++) {
    try { st.solos[i].layer.solo = st.solos[i].solo; } catch (e) {}
  }
}

function _amvFindCaptureLayer(comp, layerIndex, layerName) {
  var layer = null;
  if (layerIndex && layerIndex >= 1 && layerIndex <= comp.numLayers) {
    layer = comp.layer(layerIndex);
  }
  if (layer && layerName && layer.name !== layerName) {
    layer = null;
  }
  if (!layer && layerName) {
    for (var n = 1; n <= comp.numLayers; n++) {
      if (comp.layer(n).name === layerName) {
        layer = comp.layer(n);
        break;
      }
    }
  }
  if (!layer && comp.selectedLayers && comp.selectedLayers.length > 0) {
    layer = comp.selectedLayers[0];
  }
  return layer;
}

function beginLayerCapture(layerIndex, layerName) {
  if (isPremiere()) {
    return '{"ok":false,"message":"Frame capture is only supported in After Effects"}';
  }
  try {
    _amvRestoreCapture();
    if (!app.project) return '{"ok":false,"message":"No project open"}';
    var comp = app.project.activeItem;
    if (!comp || !(comp instanceof CompItem)) {
      return '{"ok":false,"message":"No active composition"}';
    }
    if (typeof comp.saveFrameToPng !== "function") {
      return '{"ok":false,"message":"This After Effects version cannot export comp frames (needs 2022 or later)"}';
    }
    var layer = _amvFindCaptureLayer(comp, layerIndex, layerName);
    if (!layer) {
      return '{"ok":false,"message":"Selected layer not found in active comp"}';
    }
    if (!(layer instanceof AVLayer) || !layer.source || layer.source.hasVideo === false) {
      return '{"ok":false,"message":"Selected layer has no renderable video"}';
    }
    if (!layer.enabled) {
      return '{"ok":false,"message":"Selected layer is switched off (eye icon)"}';
    }

    var frameDur = comp.frameDuration || (1 / (comp.frameRate || 24));
    var start = Math.max(0, layer.inPoint);
    var end = Math.min(comp.duration, layer.outPoint);
    if (end <= start) {
      return '{"ok":false,"message":"Selected layer is outside the comp time range"}';
    }
    var frames = Math.max(1, Math.round((end - start) / frameDur));

    var solos = [];
    for (var i = 1; i <= comp.numLayers; i++) {
      var lyr = comp.layer(i);
      solos.push({ layer: lyr, solo: lyr.solo, index: lyr.index });
    }
    $.global.amvCapture = { comp: comp, solos: solos };
    for (var j = 0; j < solos.length; j++) {
      try { solos[j].layer.solo = (solos[j].index === layer.index); } catch (e) {}
    }

    return '{"ok":true'
      + ',"frames":' + frames
      + ',"frameRate":' + (parseFloat(comp.frameRate) || 24).toFixed(3)
      + ',"start":' + start.toFixed(6)
      + ',"step":' + frameDur.toFixed(8)
      + ',"width":' + comp.width
      + ',"height":' + comp.height
      + '}';
  } catch (err) {
    _amvRestoreCapture();
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

function captureCompFrame(time, filePath) {
  try {
    var st = $.global.amvCapture;
    if (!st || !st.comp) {
      return '{"ok":false,"message":"No capture in progress"}';
    }
    var lastTime = Math.max(0, st.comp.duration - (st.comp.frameDuration || 0.001));
    var out = new File(filePath);
    st.comp.saveFrameToPng(Math.min(time, lastTime), out);
    return '{"ok":true}';
  } catch (err) {
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

function endLayerCapture() {
  _amvRestoreCapture();
  return '{"ok":true}';
}

function importToolOutputToAE(filePath, targetLayerIndex, hideOriginal) {
  if (isPremiere()) {
    return importClipToPremiere(filePath);
  }
  try {
    var resolved = amvergeResolveFile(filePath);
    var f = resolved.file;
    if (!f.exists) {
      return '{"ok":false,"message":"Output file not found: ' + jsonEscape(resolved.path) + '"}';
    }
    app.beginUndoGroup("Import AMVerge AI Tool Output");
    var opts = new ImportOptions(f);
    opts.importAs = ImportAsType.FOOTAGE;
    var footage = app.project.importFile(opts);

    var comp = app.project.activeItem;
    if (comp && comp instanceof CompItem) {
      var newLayer = comp.layers.add(footage);
      var refLayer = null;
      if (targetLayerIndex && targetLayerIndex >= 1 && targetLayerIndex <= comp.numLayers) {
        // Account for the newly added layer shifting indices by +1
        var shifted = targetLayerIndex + 1;
        if (shifted <= comp.numLayers) refLayer = comp.layer(shifted);
      }
      if (!refLayer && comp.selectedLayers && comp.selectedLayers.length > 0) {
        for (var i = 0; i < comp.selectedLayers.length; i++) {
          if (comp.selectedLayers[i] !== newLayer) {
            refLayer = comp.selectedLayers[i];
            break;
          }
        }
      }

      if (refLayer) {
        newLayer.startTime = refLayer.inPoint;
        try { newLayer.moveBefore(refLayer); } catch (e) {}
        if (hideOriginal) {
          try { refLayer.enabled = false; } catch (e) {}
        }
      } else {
        newLayer.startTime = comp.time;
      }

      // Auto-fit scale so 2x upscaled outputs match the comp frame
      if (footage.width > 0 && footage.height > 0 && comp.width > 0 && comp.height > 0) {
        var fitScale = Math.min((comp.width / footage.width) * 100, (comp.height / footage.height) * 100);
        try {
          newLayer.property("Scale").setValue([fitScale, fitScale]);
        } catch (e) {}
      }
    }

    app.endUndoGroup();
    return '{"ok":true}';
  } catch (err) {
    try { app.endUndoGroup(); } catch (e) {}
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

$.writeln("AMVerge host.jsx loaded");
