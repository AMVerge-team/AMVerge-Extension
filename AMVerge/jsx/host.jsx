// AMVerge ExtendScript host
// Functions exposed to CEP JS via evalScript

function jsonEscape(value) {
  if (typeof value === "string") {
    return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t");
  }
  return String(value);
}

function amvergeJson(ok, message, filePath, name) {
  return '{"ok":' + (ok ? "true" : "false") + ',"message":"' + jsonEscape(message || "") + '","filePath":"' + jsonEscape(filePath || "") + '","name":"' + jsonEscape(name || "") + '"}';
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

    var targetFile = new File(filePath);
    if (!targetFile.exists) {
      return amvergeJson(false, "File not found: " + filePath);
    }

    var targetBin = pproFindOrCreateBin(app.project.rootItem, "AMVerge Clips") || app.project.rootItem;
    var projectItem = pproFindItemByPath(targetBin, targetFile.fsName) || pproFindItemByPath(app.project.rootItem, targetFile.fsName);

    if (!projectItem) {
      var imported = app.project.importFiles([targetFile.fsName], true, targetBin, false);
      if (!imported) {
        return amvergeJson(false, "Failed to import footage into Premiere Pro");
      }
      projectItem = pproFindItemByPath(targetBin, targetFile.fsName);
      if (!projectItem && targetBin.children && targetBin.children.numItems > 0) {
        projectItem = targetBin.children[targetBin.children.numItems - 1];
      }
    }

    if (!projectItem) {
      return amvergeJson(false, "Imported clip could not be located in project");
    }

    if (layerName && projectItem.name !== layerName) {
      try {
        projectItem.name = layerName;
      } catch (e) {}
    }

    if (typeof sourceIn === "number" && sourceIn >= 0 && typeof sourceDuration === "number" && sourceDuration > 0) {
      try {
        // Premiere Pro ticks: 254016000000 ticks per second
        var inTicks = String(Math.round(sourceIn * 254016000000));
        var outTicks = String(Math.round((sourceIn + sourceDuration) * 254016000000));
        projectItem.setInPoint(inTicks, 4);
        projectItem.setOutPoint(outTicks, 4);
      } catch (e) {}
    }

    var seq = app.project.activeSequence;
    if (seq && seq.videoTracks && seq.videoTracks.numTracks > 0) {
      var targetTime = typeof timelineStart === "number" && timelineStart >= 0
        ? timelineStart
        : seq.getPlayerPosition();
      // overwriteClip places at the playhead without shifting later timeline cuts
      seq.videoTracks[0].overwriteClip(projectItem, targetTime);
      return amvergeJson(true, "Imported clip to active sequence", filePath, layerName || projectItem.name);
    }

    return amvergeJson(true, "Imported clip into AMVerge Clips bin", filePath, layerName || projectItem.name);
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

// Import a scene clip into AE or Premiere Pro - individual params
function importClipToAE(filePath, layerName, autoScale, offset, prevDuration, sourceIn, sourceDuration, timelineStart) {
  if (isPremiere()) {
    return importClipToPremiere(filePath, layerName, sourceIn, sourceDuration, timelineStart);
  }
  try {
    if (!app.project) {
      return amvergeJson(false, "No project open");
    }

    var targetFile = new File(filePath);
    if (!targetFile.exists) {
      return amvergeJson(false, "File not found: " + filePath);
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

    // Find or create 'AMVerge Clips' folder in Project bin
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

    // Check if footage already imported in project
    var footage = null;
    for (var j = 1; j <= app.project.numItems; j++) {
      var item = app.project.item(j);
      if (item instanceof FootageItem && item.mainSource && item.mainSource.file) {
        if (item.mainSource.file.fsName === targetFile.fsName) {
          footage = item;
          break;
        }
      }
    }

    if (!footage) {
      var importOptions = new ImportOptions(targetFile);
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
    layer.startTime = timelineStart - sourceIn;
    if (typeof sourceDuration === "number" && sourceDuration > 0) {
      layer.inPoint = timelineStart;
      layer.outPoint = timelineStart + sourceDuration;
    }

    // Auto-scale to comp dimensions while preserving aspect ratio
    if (autoScale !== false && footage.width > 0 && footage.height > 0) {
      var scaleX = (comp.width / footage.width) * 100;
      var scaleY = (comp.height / footage.height) * 100;
      var uniformScale = Math.min(scaleX, scaleY);
      layer.property("Scale").setValue([uniformScale, uniformScale]);
    }

    return amvergeJson(true, "Successfully imported clip", filePath, layerName || footage.name);
  } catch (err) {
    return amvergeJson(false, "ExtendScript error: " + String(err));
  }
}

// Import a scene clip into AE
// Receives JSON string: { filePath, layerName, autoScale, startTime, offset, prevDuration }
function importSceneToAE(jsonStr) {
  var data = {};
  try {
    data = JSON.parse(jsonStr);
  } catch (e) {
    return amvergeJson(false, "Invalid JSON input");
  }

  return importClipToAE(data.filePath, data.layerName, data.autoScale, data.offset, data.prevDuration, data.sourceIn, data.sourceDuration, data.timelineStart);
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

function _toAbsRenderTime(displayTime, comp) {
  var frameDur = comp.frameDuration || (1 / (comp.frameRate || 24));
  var t = displayTime - (comp.displayStartTime || 0);
  t = Math.round(t / frameDur) * frameDur;
  if (t < 0) t = 0;
  if (t > comp.duration) t = comp.duration;
  return t;
}

// Render selected AE layer (or pre-comp) via Render Queue to a temp file for AI Tools
function renderSelectedLayerForTool(outputPathDir, layerName, layerIndex) {
  if (isPremiere()) {
    return '{"ok":false,"message":"AE render is only supported in After Effects"}';
  }
  var comp = null;
  var renderComp = null;
  var origWorkStart = 0;
  var origWorkDur = 0;
  var savedWorkArea = false;
  var originalSolos = [];
  var solosModified = false;

  var restoreState = function () {
    if (savedWorkArea && renderComp) {
      try {
        renderComp.workAreaStart = origWorkStart;
        renderComp.workAreaDuration = origWorkDur;
      } catch (e) {}
    }
    if (solosModified) {
      for (var k = 0; k < originalSolos.length; k++) {
        try { originalSolos[k].layer.solo = originalSolos[k].solo; } catch (e) {}
      }
    }
  };

  try {
    if (!app.project) return '{"ok":false,"message":"No project open"}';
    comp = app.project.activeItem;
    if (!comp || !(comp instanceof CompItem)) {
      return '{"ok":false,"message":"No active composition"}';
    }

    var layer = null;
    if (layerIndex && layerIndex >= 1 && layerIndex <= comp.numLayers) {
      layer = comp.layer(layerIndex);
    }
    if (!layer && comp.selectedLayers && comp.selectedLayers.length > 0) {
      layer = comp.selectedLayers[0];
    }
    if (!layer && layerName) {
      for (var n = 1; n <= comp.numLayers; n++) {
        if (comp.layer(n).name === layerName) {
          layer = comp.layer(n);
          break;
        }
      }
    }
    if (!layer) {
      return '{"ok":false,"message":"Selected layer not found in active comp"}';
    }

    var isPrecomp = (layer instanceof AVLayer) && layer.source && (layer.source instanceof CompItem);
    var frameDur = 0;
    var absStart = 0;
    var absDur = 0;

    if (isPrecomp) {
      renderComp = layer.source;
      frameDur = renderComp.frameDuration || (1 / (renderComp.frameRate || 24));
      absStart = 0;
      absDur = Math.max(frameDur, renderComp.duration);
    } else {
      if (!(layer instanceof AVLayer) || !layer.source || layer.source.hasVideo === false) {
        return '{"ok":false,"message":"Selected layer has no renderable video"}';
      }
      renderComp = comp;
      frameDur = renderComp.frameDuration || (1 / (renderComp.frameRate || 24));
      absStart = _toAbsRenderTime(layer.inPoint, renderComp);
      var absEnd = _toAbsRenderTime(layer.outPoint, renderComp);
      absDur = Math.max(frameDur, absEnd - absStart);

      // Save solo states and isolate target layer
      for (var s = 1; s <= renderComp.numLayers; s++) {
        var lyr = renderComp.layer(s);
        if (lyr.enabled) {
          originalSolos.push({ layer: lyr, solo: lyr.solo });
        }
      }
      solosModified = true;
      for (var s2 = 0; s2 < originalSolos.length; s2++) {
        originalSolos[s2].layer.solo = (originalSolos[s2].layer === layer);
      }
    }

    origWorkStart = renderComp.workAreaStart;
    origWorkDur = renderComp.workAreaDuration;
    savedWorkArea = true;
    renderComp.workAreaStart = absStart;
    renderComp.workAreaDuration = Math.min(absDur, Math.max(frameDur, renderComp.duration - absStart));

    var outFolder = new Folder(outputPathDir);
    if (!outFolder.exists) outFolder.create();

    var rq = app.project.renderQueue;
    var rqItem = rq.items.add(renderComp);
    rqItem.timeSpanStart = absStart + (renderComp.displayStartTime || 0);
    rqItem.timeSpanDuration = absDur;

    var om = rqItem.outputModule(1);
    var ext = ".avi";
    try {
      if (om.file && om.file.name) {
        var m = om.file.name.match(/(\.[a-zA-Z0-9]+)$/);
        if (m) ext = m[1];
      }
    } catch (e) {}

    var tempBase = "AMVerge_Render_" + (new Date().getTime());
    var outFile = new File(outFolder.fsName + "/" + tempBase + ext);
    om.file = outFile;

    rq.render();
    try { rqItem.remove(); } catch (e) {}
    restoreState();

    var finalPath = outFile.exists ? outFile.fsName : "";
    if (!finalPath) {
      var matches = outFolder.getFiles(tempBase + "*");
      if (matches && matches.length > 0 && matches[0] instanceof File) {
        finalPath = matches[0].fsName;
      }
    }
    if (!finalPath) {
      return '{"ok":false,"message":"AE render completed but output file was not found"}';
    }

    return '{"ok":true,"filePath":"' + jsonEscape(finalPath) + '","name":"' + jsonEscape(layer.name || "Render") + '","isTemp":true}';
  } catch (err) {
    restoreState();
    return '{"ok":false,"message":"' + jsonEscape(String(err)) + '"}';
  }
}

// Import AI Tool output into active AE comp, aligned to target layer and auto-scaled to comp
function importToolOutputToAE(filePath, targetLayerIndex, hideOriginal) {
  if (isPremiere()) {
    return importClipToPremiere(filePath);
  }
  try {
    var f = new File(filePath);
    if (!f.exists) {
      return '{"ok":false,"message":"Output file not found: ' + jsonEscape(filePath) + '"}';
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
