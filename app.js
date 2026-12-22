// ============================================================================
// 1. CLASS STYLES (Edit colors, dash patterns, and sizes here)
// ============================================================================
const CLASS_STYLES = {
  significant:   { color: "#666666", fillColor: "#444444", weight: 2, radius: 10 },
  thaptamtrai: { fillColor: "#e6ee9c", weight: 2, fillOpacity: 0.3 },
  vungdatgoilakhanxuan: { fillColor: "#ce93d8", weight: 2, fillOpacity: 0.3 },
  huyenthienhacde: { fillColor: "#0097a7", weight: 2, fillOpacity: 0.3 },
  other:       { color: "#555555", fillColor: "#555555", weight: 2, fillOpacity: 1 },
  default:     { color: "#666666", fillColor: "#666666", weight: 2, radius: 8, fillOpacity: 1 },
  khuvucthoHTHD:   { color: "#646464", darkColor: "#d6d6d6", weight: 2},
  khuvucthoBCDV:   { color: "#a05c18", darkColor: "hsl(30, 58%, 63%)", weight: 2},

  // Custom styles for master.csv link_regular and link_strong connectors
  link_regular: {
    color: "#666666",
    darkColor: "#b0b0b0",
    weight: 1.5,
    opacity: 0.5,
    dashArray: "4, 4",
    activeOpacity: 0.85
  },
  link_strong: {
    color: "hsl(120, 30%, 40%)",
    darkColor: "hsl(120, 30%, 80%)",
    weight: 2.5,
    opacity: 0.8,
    dashArray: null,
    activeOpacity: 0.95
  },
  story1: {
    color: "#b45309",
    darkColor: "#fbbf24",
    weight: 3,
    opacity: 1,
    dashArray: null,
    activeOpacity: 1
  },
  story2: {
    color: "#0f766e",
    darkColor: "#5eead4",
    weight: 3,
    opacity: 1,
    dashArray: "6, 4",
    activeOpacity: 0.95
  }
};

// Set to true if your QGIS/GDAL tiles use inverted TMS Y-indexing
const GEOREF_TMS = false;
const GEOREF_MAX_NATIVE_ZOOM = 20;
const STORY_TOP_THRESHOLD_PX = 28;
const STORY_BOTTOM_SPACER_PX = Math.max(400, Math.round(window.innerHeight * 0.75));
const STORY_DRAWER_SIDE = "right"; // "left" | "right" (desktop/laptop)

// ============================================================================
// 2. INITIALIZE MAP & BASEMAPS (Carto Positron / Dark Matter - No Labels)
// ============================================================================
const CARTO_API_KEY = "cb1_2kpw_2_10acb7e509f67ece497dd0bf";

const map = L.map("map", {
  center: [21.0402243374561, 105.83079665726],
  zoom: 16,
  zoomControl: true
});

const basemaps = {
  light: L.tileLayer(
    `https://{s}.basemaps.cartocdn.com/light_nolabels/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`,
    {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      subdomains: "abcd",
      maxZoom: 20
    }
  ),
  dark: L.tileLayer(
    `https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png?key=${CARTO_API_KEY}`,
    {
      attribution: "&copy; OpenStreetMap &copy; CARTO",
      subdomains: "abcd",
      maxZoom: 20
    }
  )
};

let currentTheme = "dark";
document.documentElement.setAttribute("data-theme", "dark");
basemaps.dark.addTo(map);

// Custom panes so georeferenced tiles & vector layers keep a strict draw order
map.createPane("georefPane").style.zIndex = 250;
map.createPane("polygonsPane").style.zIndex = 410;
map.createPane("linesPane").style.zIndex = 420;
map.createPane("relatedLinesPane").style.zIndex = 425;
map.createPane("pointsPane").style.zIndex = 430;

// ============================================================================
// 3. STATE
// ============================================================================
let activeStrongTargets = new Set();
const incomingStrongLinks = {};  // targetId -> Array<{ sourceId, linkClass }>
let relatedLinesGroup = L.layerGroup().addTo(map);
const relatedGraph = {};         // identifier -> Map(targetId -> "link_strong" | "link_regular")
let activeStoryId = null;
let activeStepIndex = -1;
const masterIndex = {};          // identifier -> row from master.csv
const featureLayers = { points: [], lines: [], polygons: [] };
const layerGroups = {
  points: L.layerGroup().addTo(map),
  lines: L.layerGroup().addTo(map),
  polygons: L.layerGroup().addTo(map)
};
const activeClasses = new Set();
const hiddenFeatures = new Set();
let highlightedIds = new Set();
let activeFeatureOverrides = {};

let georefLayer = null;
let georefBadgeEl = null;
let storyScrollContainer = null;
let storyScrollHandler = null;
let storyScrollRaf = null;
let isSyncingFromUrl = false;

// ============================================================================
// 4. URL HASH & ADDRESS BAR ROUTING
//    Supports:
//      #<identifier>          (e.g. #KhuThiNghiemThucVat)
//      #<identifier>/<step>   (e.g. #KhuThiNghiemThucVat/2)
//      <path>/<identifier>/#2 (GitHub Pages style with SPA 404 fallback)
//      ?point=<identifier>#<step>
// ============================================================================
function getBasePath() {
  const parts = window.location.pathname.split("/").filter(Boolean);
  if (!parts.length) return "/";

  const last = parts[parts.length - 1];
  // Keep index.html or repo root; strip trailing identifier segment if present
  if (last.includes(".") || !masterIndex[last]) {
    return window.location.pathname.endsWith("/")
      ? window.location.pathname
      : window.location.pathname + "/";
  }

  parts.pop();
  return "/" + (parts.length ? parts.join("/") + "/" : "");
}

function parseRouteFromUrl() {
  const params = new URLSearchParams(window.location.search);
  const hashRaw = decodeURIComponent((window.location.hash || "").replace(/^#/, "")).trim();
  const pathParts = window.location.pathname
    .split("/")
    .filter(Boolean)
    .map((p) => decodeURIComponent(p));

  let id = null;
  let stepNumber = 1;

  // 1) ?point=KhuThiNghiemThucVat#2
  if (params.get("point")) {
    id = params.get("point").trim();
    const hNum = parseInt(hashRaw, 10);
    if (!Number.isNaN(hNum) && hNum >= 1) stepNumber = hNum;
    return { id, stepNumber };
  }

  // 2) #KhuThiNghiemThucVat/2  OR  #KhuThiNghiemThucVat
  if (hashRaw && !/^\d+$/.test(hashRaw)) {
    const [hashId, hashStep] = hashRaw.split("/");
    if (hashId) id = hashId.trim();
    const hNum = parseInt(hashStep, 10);
    if (!Number.isNaN(hNum) && hNum >= 1) stepNumber = hNum;
    return { id, stepNumber };
  }

  // 3) /repo/KhuThiNghiemThucVat/#2  OR  /repo/KhuThiNghiemThucVat
  if (pathParts.length) {
    const lastSegment = pathParts[pathParts.length - 1];
    if (masterIndex[lastSegment]) {
      id = lastSegment;
      const hNum = parseInt(hashRaw, 10);
      if (!Number.isNaN(hNum) && hNum >= 1) stepNumber = hNum;
      return { id, stepNumber };
    }
  }

  return { id: null, stepNumber: 1 };
}

function updateAddressBar(identifier, stepNumber = 1, replace = false) {
  if (isSyncingFromUrl) return;

  if (!identifier) {
    const cleanUrl = window.location.pathname + window.location.search;
    if (replace) window.history.replaceState(null, "", cleanUrl);
    else window.history.pushState(null, "", cleanUrl);
    return;
  }

  const safeStep = Math.max(1, Number(stepNumber) || 1);
  // Keep hash format universally compatible with GitHub Pages without 404s
  const nextHash = `#${encodeURIComponent(identifier)}/${safeStep}`;
  if (window.location.hash !== nextHash) {
    if (replace) window.history.replaceState(null, "", nextHash);
    else window.history.pushState(null, "", nextHash);
  }
}

async function applyRouteFromUrl() {
  const { id, stepNumber } = parseRouteFromUrl();
  if (!id || !masterIndex[id]) return;

  isSyncingFromUrl = true;
  openStory(id, stepNumber);
  isSyncingFromUrl = false;
}

// ============================================================================
// 5. LOAD DATA (master.csv + link_regular/link_strong graph + GeoJSON files)
// ============================================================================
async function init() {
  const drawerSide =
    String(STORY_DRAWER_SIDE || "left").trim().toLowerCase() === "right"
      ? "right"
      : "left";
  document.documentElement.setAttribute("data-story-side", drawerSide);
  await loadMasterCSV();
  await buildRelatedGraph();
  await Promise.all([
    loadGeoJSON("data/polygons.geojson", "polygons"),
    loadGeoJSON("data/lines.geojson", "lines"),
    loadGeoJSON("data/points.geojson", "points")
  ]);
  enforceEntityDrawOrder();
  applyFilters();
  renderRelatedLines();
  buildFilterUI();
  setupUIEvents();
  applyStoryDrawerSide();

  // Open deep-linked feature & paragraph if present in URL
  applyRouteFromUrl();

  window.addEventListener("hashchange", applyRouteFromUrl);
  window.addEventListener("popstate", applyRouteFromUrl);
}

function applyStoryDrawerSide(side = STORY_DRAWER_SIDE) {
  const normalized =
    String(side || "left").trim().toLowerCase() === "right" ? "right" : "left";
  document.documentElement.dataset.storySide = normalized;

  if (map && map.zoomControl) {
    map.zoomControl.setPosition(normalized === "right" ? "topleft" : "topright");
  }
  return normalized;
}

function loadMasterCSV() {
  return new Promise((resolve) => {
    Papa.parse("data/master.csv", {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        results.data.forEach((rawRow) => {
          const row = {};
          Object.keys(rawRow).forEach((key) => {
            row[key.trim()] = typeof rawRow[key] === "string" ? rawRow[key].trim() : rawRow[key];
          });

          const id = (row.identifier || "").trim();
          if (!id) return;
          masterIndex[id] = {
            ...row,
            identifier: id,
            title: (row.title || "").trim(),
            important: String(row.important).toLowerCase() === "true",
            class: (row.class || "default").trim(),
            visible_default:
              row.visible_default === "" || row.visible_default == null
                ? true
                : String(row.visible_default).toLowerCase() !== "false",
            story_show: (row.story_show || "").trim(),
            story_hide: (row.story_hide || "").trim(),
            link_regular: (row.link_regular || "").trim(),
            link_strong: (row.link_strong || "").trim()
          };
          if (!masterIndex[id].visible_default) {
            hiddenFeatures.add(id);
          }
          activeClasses.add(masterIndex[id].class);
        });
        resolve();
      },
      error: () => resolve()
    });
  });
}

function addGraphEdge(fromId, toId, strength = "link_regular") {
  const a = (fromId || "").trim();
  const b = (toId || "").trim();
  if (!a || !b || a === b) return;

  if (!relatedGraph[a]) relatedGraph[a] = new Map();
  const prev = relatedGraph[a].get(b);
  if (prev && prev !== "link_regular" && strength === "link_regular") return;
  relatedGraph[a].set(b, strength);
}

function parseIdList(value) {
  return (value || "")
    .split(/[;,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseLinkStrongEntries(value) {
  return (value || "")
    .split(/[;,]/)
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [rawId, rawClass] = entry.split(":").map((s) => (s || "").trim());
      return {
        targetId: rawId,
        linkClass: rawClass || "link_strong"
      };
    })
    .filter((item) => item.targetId);
}

function getStrongLinksForStory(identifier) {
  const meta = masterIndex[identifier];
  if (!meta) return [];
  return parseLinkStrongEntries(meta.link_strong).filter(
    (item) => item.targetId !== identifier
  );
}

function parseFeatureStyles(value) {
  const map = {};
  (value || "")
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .forEach((entry) => {
      const [rawId, rawColor, rawOpacity, rawWeight] = entry
        .split(":")
        .map((s) => (s || "").trim());
      if (!rawId) return;

      const parsedOpacity = Number(rawOpacity);
      const hasOpacity = rawOpacity !== "" && !Number.isNaN(parsedOpacity);

      const parsedWeight = Number(rawWeight);
      const hasWeight = rawWeight !== "" && !Number.isNaN(parsedWeight) && parsedWeight > 0;

      map[rawId] = {
        fillColor: rawColor || undefined,
        color: rawColor || undefined,
        fillOpacity: hasOpacity ? Math.min(1, Math.max(0, parsedOpacity)) : undefined,
        weight: hasWeight ? Math.min(20, Math.max(0.5, parsedWeight)) : undefined
      };
    });
  return map;
}

function loadStoryCSV(identifier) {
  return new Promise((resolve) => {
    Papa.parse(`stories/${identifier}.csv`, {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        const rows = results.data.map((rawRow) => {
          const clean = {};
          Object.keys(rawRow).forEach((key) => {
            clean[key.trim()] = typeof rawRow[key] === "string" ? rawRow[key].trim() : rawRow[key];
          });
          return clean;
        });
        resolve(rows);
      },
      error: () => resolve([])
    });
  });
}

async function buildRelatedGraph() {
  Object.keys(relatedGraph).forEach((k) => delete relatedGraph[k]);
  Object.keys(incomingStrongLinks).forEach((k) => delete incomingStrongLinks[k]);

  // 1) Edges declared in master.csv (link_regular & link_strong)
  Object.values(masterIndex).forEach((meta) => {
    const sourceId = meta.identifier;

    parseIdList(meta.link_regular).forEach((targetId) => {
      addGraphEdge(sourceId, targetId, "link_regular");
      addGraphEdge(targetId, sourceId, "link_regular");
    });

    parseLinkStrongEntries(meta.link_strong).forEach(({ targetId, linkClass }) => {
      if (!incomingStrongLinks[targetId]) incomingStrongLinks[targetId] = [];
      if (!incomingStrongLinks[targetId].some((e) => e.sourceId === sourceId && e.linkClass === linkClass)) {
        incomingStrongLinks[targetId].push({ sourceId, linkClass });
      }
      addGraphEdge(sourceId, targetId, linkClass);
      addGraphEdge(targetId, sourceId, linkClass);
    });
  });

  // 2) Edges declared inside individual story CSVs (related_ids -> link_regular unless already strong)
  const ids = Object.keys(masterIndex);
  const allStoryRows = await Promise.all(ids.map((id) => loadStoryCSV(id)));

  ids.forEach((sourceId, idx) => {
    const rows = allStoryRows[idx] || [];
    rows.forEach((row) => {
      parseIdList(row.related_ids || row.related || "").forEach((targetId) => {
        addGraphEdge(sourceId, targetId, "link_regular");
        addGraphEdge(targetId, sourceId, "link_regular");
      });
    });
  });
}

async function loadGeoJSON(url, type) {
  try {
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();

    const paneName =
      type === "polygons" ? "polygonsPane" :
      type === "lines" ? "linesPane" : "pointsPane";

    const geoLayer = L.geoJSON(data, {
      pane: paneName,
      style: (feature) => ({ ...getFeatureStyle(feature, type), pane: paneName }),
      pointToLayer: (feature, latlng) => {
        const style = { ...getFeatureStyle(feature, "points"), pane: "pointsPane" };
        return L.circleMarker(latlng, style);
      },
      onEachFeature: (feature, layer) => {
        const id = (feature.properties?.identifier || "").trim();
        const meta = masterIndex[id] || { identifier: id, title: id, class: "default", important: false };
        layer._meta = meta;
        layer._geomType = type;

        if (type === "points") {
          layer.bindTooltip(meta.title || id, { direction: "top", offset: [0, -6] });
          layer.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            openStory(id, 1);
          });
        } else if (type === "polygons") {
          layer.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            openStory(id, 1);
          });
        } else {
          layer.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
          });
        }

        featureLayers[type].push(layer);
        layer.addTo(layerGroups[type]);
      }
    });
    return geoLayer;
  } catch (err) {
    console.warn(`Could not load ${url}:`, err);
  }
}

function getFeatureStyle(feature, type) {
  const id = (feature.properties?.identifier || "").trim();
  const meta = masterIndex[id] || { class: "default", important: false };
  const override = activeFeatureOverrides[id];

  const isStoryAnchor = activeStoryId !== null && id === activeStoryId;
  const isStrongTarget = activeStoryId !== null && activeStrongTargets.has(id);
  const isRelated = highlightedIds.has(id);
  const isHighlighted = isStoryAnchor || isStrongTarget || isRelated;

  const effectiveClass =
    activeStoryId !== null && !isHighlighted && !override ? "default" : meta.class;
  const base = CLASS_STYLES[effectiveClass] || CLASS_STYLES.default;

  if (type === "points") {
    const useImportantSize = activeStoryId === null ? meta.important : isStoryAnchor;
    return {
      radius:
        (base.radius || 6) +
        (useImportantSize ? 4 : 0) +
        (isRelated ? 3 : 0),
      color: override?.color || (isHighlighted ? "#000000" : "#ffffff"),
      weight: override?.weight ?? (isHighlighted || useImportantSize ? 3 : 1.5),
      fillColor: override?.fillColor || base.fillColor || base.color,
      fillOpacity:
        override?.fillOpacity ??
        (activeStoryId === null
          ? (meta.important ? 0.95 : 0.7)
          : (isHighlighted ? 0.95 : 0.35))
    };
  }

  return {
    color: override?.color || (isRelated ? "#d94f30" : base.color),
    weight: override?.weight ?? (isRelated ? (base.weight || 2) + 3 : base.weight || 2),
    dashArray: isRelated ? null : base.dashArray || null,
    fillColor: override?.fillColor || base.fillColor || base.color,
    fillOpacity:
      override?.fillOpacity ??
      (activeStoryId === null
        ? (base.fillOpacity ?? 0.15)
        : (isHighlighted ? 0.35 : 0.06))
  };
}

function enforceEntityDrawOrder() {
  featureLayers.polygons.forEach((layer) => {
    if (layer.bringToBack) layer.bringToBack();
  });
  featureLayers.lines.forEach((layer) => {
    if (layer.bringToFront) layer.bringToFront();
  });
  featureLayers.points.forEach((layer) => {
    if (layer.bringToFront) layer.bringToFront();
  });
}

function refreshStyles() {
  ["polygons", "lines", "points"].forEach((type) => {
    featureLayers[type].forEach((layer) => {
      const style = getFeatureStyle(layer.feature, type);
      if (layer.setStyle) layer.setStyle(style);
      if (type === "points" && layer.setRadius) layer.setRadius(style.radius);
    });
  });
  enforceEntityDrawOrder();
}

function getFeatureLatLngById(identifier) {
  const pointMatch = featureLayers.points.find(
    (layer) => (layer._meta?.identifier || "").trim() === identifier
  );
  if (pointMatch && pointMatch.getLatLng) return pointMatch.getLatLng();

  const polyMatch = featureLayers.polygons.find(
    (layer) => (layer._meta?.identifier || "").trim() === identifier
  );
  if (polyMatch && polyMatch.getBounds) return polyMatch.getBounds().getCenter();

  return null;
}

function renderRelatedLines() {
  relatedLinesGroup.clearLayers();

  const drawnPairs = new Set();

  const getEdgeStyle = (strength, isActiveEdge) => {
    const preset = CLASS_STYLES[strength] || CLASS_STYLES.link_regular;
    const strokeColor =
      currentTheme === "dark" ? (preset.darkColor || preset.color) : preset.color;
    return {
      pane: "relatedLinesPane",
      color: strokeColor,
      weight: isActiveEdge ? (preset.weight || 1.5) + 0.75 : (preset.weight || 1.5),
      opacity: isActiveEdge ? (preset.activeOpacity ?? 0.9) : (preset.opacity ?? 0.5),
      dashArray: isActiveEdge ? null : (preset.dashArray ?? null),
      interactive: false
    };
  };

  const drawEdge = (fromId, toId, strength, isActiveEdge) => {
    if (!fromId || !toId || fromId === toId) return;
    const key = [fromId, toId].sort().join("::");
    if (drawnPairs.has(key)) return;
    drawnPairs.add(key);

    const a = getFeatureLatLngById(fromId);
    const b = getFeatureLatLngById(toId);
    if (!a || !b) return;

    L.polyline([a, b], getEdgeStyle(strength, isActiveEdge)).addTo(relatedLinesGroup);
  };

  // Closed state: draw full master.csv link_regular / link_strong graph
  // Closed state: draw full master.csv link_regular / link_strong graph
  if (!activeStoryId) {
    Object.entries(relatedGraph).forEach(([fromId, targetMap]) => {
      targetMap.forEach((strength, toId) => drawEdge(fromId, toId, strength, false));
    });
    return;
  }

  // Story open: hide the global graph, draw strong links + current paragraph's related_ids
  const neighborMap = relatedGraph[activeStoryId] || new Map();

  activeStrongTargets.forEach((toId) => {
    const strength = neighborMap.get(toId) || "link_strong";
    drawEdge(activeStoryId, toId, strength, true);
  });

  (incomingStrongLinks[activeStoryId] || []).forEach(({ sourceId, linkClass }) => {
    drawEdge(sourceId, activeStoryId, linkClass || "link_strong", true);
  });

  highlightedIds.forEach((toId) => {
    const strength = neighborMap.get(toId) || "link_regular";
    drawEdge(activeStoryId, toId, strength, true);
  });

  // Story open: hide the global graph, but draw lines for the current row's related_ids
  if (!highlightedIds.size) return;

  highlightedIds.forEach((toId) => {
    const strength = neighborMap.get(toId) || "link_regular";
    drawEdge(activeStoryId, toId, strength, true);
  });
}

function cleanupStoryListeners() {
  if (storyScrollRaf !== null) {
    cancelAnimationFrame(storyScrollRaf);
    storyScrollRaf = null;
  }
  if (storyScrollContainer && storyScrollHandler) {
    storyScrollContainer.removeEventListener("scroll", storyScrollHandler);
  }
  storyScrollContainer = null;
  storyScrollHandler = null;
  activeStepIndex = -1;
}

// ============================================================================
// 6. STORY DRAWER & SMOOTH SCROLL-DRIVEN MAP UPDATES
// ============================================================================

function openImageLightbox(src, alt = "", captionText = "") {
  const lightbox = document.getElementById("image-lightbox");
  const img = document.getElementById("lightbox-img");
  const caption = document.getElementById("lightbox-caption");
  if (!lightbox || !img) return;

  img.src = src;
  img.alt = alt;
  if (caption) {
    caption.textContent = captionText;
    caption.classList.toggle("hidden", !captionText);
  }
  lightbox.classList.remove("hidden");
}

function closeImageLightbox() {
  const lightbox = document.getElementById("image-lightbox");
  const img = document.getElementById("lightbox-img");
  if (!lightbox || lightbox.classList.contains("hidden")) return;
  lightbox.classList.add("hidden");
  if (img) img.src = "";
}

function findTopMostStepIndex(container, steps) {
  if (!steps.length) return -1;

  const containerRect = container.getBoundingClientRect();
  const topEdge = containerRect.top;
  const topThreshold = topEdge + STORY_TOP_THRESHOLD_PX;

  let currentIndex = 0;

  for (let i = 0; i < steps.length; i++) {
    const rect = steps[i].getBoundingClientRect();

    // If this section is completely above the viewport, move past it immediately
    if (rect.bottom <= topEdge + 2) {
      currentIndex = Math.min(steps.length - 1, i + 1);
      continue;
    }

    if (rect.top <= topThreshold) {
      currentIndex = i;
    } else {
      break;
    }
  }

  return currentIndex;
}

function openStory(identifier, initialStepNumber = 1) {
  const meta = masterIndex[identifier] || { title: identifier, summary: "" };
  document.getElementById("story-title").textContent = (meta.title || "").trim() || identifier;
  document.getElementById("story-summary").textContent = meta.summary || "";
  const strongEntries = getStrongLinksForStory(identifier);
  activeStrongTargets = new Set(strongEntries.map((x) => x.targetId));

  const drawer = document.getElementById("story-drawer");
  const container = document.getElementById("story-content");
  cleanupStoryListeners();

  activeStoryId = identifier;
  applyStoryVisibility({ storyId: identifier });
  highlightedIds.clear();
  activeFeatureOverrides = {};
  refreshStyles();
  renderRelatedLines();

  container.scrollTop = 0;
  container.innerHTML = "<p>Loading story...</p>";
  drawer.classList.remove("hidden");

  Papa.parse(`stories/${identifier}.csv`, {
    download: true,
    header: true,
    skipEmptyLines: true,
    complete: (results) => {
      const rows = results.data
        .map((rawRow) => {
          const clean = {};
          Object.keys(rawRow).forEach((key) => {
            clean[key.trim()] = typeof rawRow[key] === "string" ? rawRow[key].trim() : rawRow[key];
          });
          return clean;
        })
        .filter((row) => row.essay || row.image || row.georef_xyz)
        .sort((a, b) => Number(a.row_order || 0) - Number(b.row_order || 0));

      container.innerHTML = "";
      container.scrollTop = 0;

      if (!rows.length) {
        container.innerHTML = "<p>Whoops, mình chưa kịp làm phần này rồi, quay lại sau ha!</p>";
        return;
      }

      const stepElements = rows.map((row, idx) => {
  const div = document.createElement("div");
  div.className = "story-step" + (idx === 0 ? " active" : "");
  div.dataset.index = idx;

  const essayText = row.essay || "";
  const hasHtmlTags = /<\/?[a-z][\s\S]*>/i.test(essayText);
  let html = hasHtmlTags ? essayText : `<p>${essayText}</p>`;

  if (row.image) {
    const cleanImg = row.image.replace(/^(\.\/|\.\.\/)?media\//i, "").trim();
    const imgCreditHtml = row.image_credit
      ? `<figcaption class="story-image-credit">Chú thích ảnh: ${row.image_credit}</figcaption>`
      : "";
    const georefCreditHtml = row.georef_label
      ? `<figcaption class="story-georef-credit">Chú thích bản đồ: ${row.georef_label}</figcaption>`
      : "";

    html += `
      <figure class="story-figure">
        <img src="media/${cleanImg}" alt="" />
        ${imgCreditHtml}
        ${georefCreditHtml}
      </figure>`;
  }
  div.innerHTML = html;

  const imgEl = div.querySelector(".story-figure img");
if (imgEl) {
  imgEl.addEventListener("click", (e) => {
    e.stopPropagation();
    const captions = Array.from(div.querySelectorAll(".story-figure figcaption"))
      .map((el) => el.textContent.trim())
      .filter(Boolean)
      .join(" — ");
    openImageLightbox(imgEl.currentSrc || imgEl.src, imgEl.alt || "", captions);
  });
}

  div.addEventListener("click", () => {
    container.scrollTo({ top: Math.max(0, div.offsetTop - 14), behavior: "smooth" });
    setActiveStep(div, row, idx, true);
  });
  container.appendChild(div);
  return div;
});

      const strongLinks = getStrongLinksForStory(identifier);
      if (strongLinks.length) {
        const navBox = document.createElement("div");
        navBox.className = "story-next-links";

        const heading = document.createElement("div");
        heading.className = "story-next-label";
        heading.textContent = "Tiếp theo";
        navBox.appendChild(heading);

        strongLinks.forEach(({ targetId, linkClass }) => {
        const targetMeta = masterIndex[targetId];
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "story-next-link";
        if (linkClass) btn.dataset.linkClass = linkClass;
        btn.textContent = (targetMeta?.title || targetId) + " →";
        btn.addEventListener("click", (e) => {
          e.stopPropagation();
          const pt = getFeatureLatLngById(targetId);
          if (pt) {
            map.flyTo(pt, Math.max(map.getZoom(), 17), { duration: 0.9 });
          }
          openStory(targetId, 1);
        });
        navBox.appendChild(btn);
      });

        container.appendChild(navBox);
      }

      // Add bottom breathing room AFTER the next-links block so it can scroll cleanly to the top
      const spacer = document.createElement("div");
      spacer.style.height = "85vh";
      spacer.setAttribute("aria-hidden", "true");
      container.appendChild(spacer);

      const targetIdx = Math.max(
        0,
        Math.min(rows.length - 1, (parseInt(initialStepNumber, 10) || 1) - 1)
      );

      // Jump directly to requested paragraph & update map
      if (targetIdx > 0) {
        setTimeout(() => {
          container.scrollTop = Math.max(0, stepElements[targetIdx].offsetTop - 14);
        }, 50);
      }
      setActiveStep(stepElements[targetIdx], rows[targetIdx], targetIdx, false);
      updateAddressBar(identifier, targetIdx + 1, true);

      // Smooth scroll listener modeled after StoryMap scrolling
      const syncScroll = () => {
        storyScrollRaf = null;
        const idx = findTopMostStepIndex(container, stepElements);
        if (idx !== -1 && idx !== activeStepIndex) {
          setActiveStep(stepElements[idx], rows[idx], idx, true);
        }
      };

      storyScrollContainer = container;
      storyScrollHandler = () => {
        if (storyScrollRaf === null) {
          storyScrollRaf = requestAnimationFrame(syncScroll);
        }
      };
      container.addEventListener("scroll", storyScrollHandler, { passive: true });
    },
    error: () => {
      container.innerHTML = `<p>Could not load <code>stories/${identifier}.csv</code>.</p>`;
    }
  });
}

function setActiveStep(el, row, index = -1, syncUrl = true) {
  activeStepIndex = index;
  document.querySelectorAll(".story-step").forEach((s) => s.classList.remove("active"));
  if (el) el.classList.add("active");

  const parseCoord = (val) => {
  if (val === "" || val == null) return NaN;
  const normalized = String(val).trim().replace(",", ".");
  return Number(normalized);
  };

  const rawLat = parseCoord(row.lat);
  const rawLng = parseCoord(row.lng);

  const validLat = !Number.isNaN(rawLat) && Math.abs(rawLat) <= 90;
  const validLng = !Number.isNaN(rawLng) && Math.abs(rawLng) <= 180;

  if (validLat && validLng) {
    const rawZoom = row.zoom === "" || row.zoom == null ? map.getZoom() : Number(row.zoom);
    const z = Number.isNaN(rawZoom) ? map.getZoom() : Math.min(20, Math.max(10, rawZoom));
    map.flyTo([rawLat, rawLng], z, { duration: 1.0 });
  }

  highlightedIds = new Set(parseIdList(row.related_ids || row.related || ""));
  activeFeatureOverrides = parseFeatureStyles(row.feature_styles || row.layer_overrides || "");
  applyStoryVisibility({ storyId: activeStoryId, row });
  refreshStyles();
  renderRelatedLines();
  updateGeorefLayer(row);

  if (syncUrl && activeStoryId && index >= 0) {
    updateAddressBar(activeStoryId, index + 1, true);
  }
}

// ============================================================================
// 7. SINGLE GEOREFERENCED XYZ TILE OVERLAY
// ============================================================================
function ensureGeorefBadge() {
  if (georefBadgeEl) return georefBadgeEl;
  const el = document.createElement("div");
  el.id = "georef-label";
  el.className = "hidden";
  el.style.cssText = [
    "position:fixed",
    "bottom:14px",
    "right:14px",
    "z-index:900",
    "padding:6px 10px",
    "border-radius:6px",
    "font-size:12px",
    "background:rgba(0,0,0,0.72)",
    "color:#fff",
    "pointer-events:none"
  ].join(";");
  document.body.appendChild(el);
  georefBadgeEl = el;
  return el;
}

function updateGeorefLayer(row = {}) {
  if (georefLayer) {
    map.removeLayer(georefLayer);
    georefLayer = null;
  }

  const compareSlider = document.getElementById("compare-slider");
  if (compareSlider) compareSlider.classList.add("hidden");

  const badge = ensureGeorefBadge();
  const url = (row.georef_xyz || "").trim();
  const label = (row.georef_label || "").trim();
  const rawOpacity = Number((row.georef_opacity ?? "").toString().trim());
  const opacity =
    row.georef_opacity !== undefined &&
    String(row.georef_opacity).trim() !== "" &&
    !Number.isNaN(rawOpacity)
      ? Math.min(1, Math.max(0, rawOpacity))
      : 1;

  if (!url) {
    badge.textContent = "";
    badge.classList.add("hidden");
    return;
  }

  let loggedError = false;
  georefLayer = L.tileLayer(url, {
    pane: "georefPane",
    maxZoom: 20,
    maxNativeZoom: GEOREF_MAX_NATIVE_ZOOM,
    tms: GEOREF_TMS,
    opacity
  });

  georefLayer.on("tileerror", (err) => {
    if (!loggedError) {
      loggedError = true;
      console.warn("Georef tile failed to load:", err.tile?.src || url);
    }
  });

  georefLayer.addTo(map);

  if (label) {
    badge.textContent = label;
    badge.classList.remove("hidden");
  } else {
    badge.textContent = "";
    badge.classList.add("hidden");
  }
}

// ============================================================================
// 8. FILTER UI & THEME TOGGLE
// ============================================================================
function buildFilterUI() {
  // Hidden for now: feature/class filtering is controlled per row via CSV feature_styles.
  return;
}

function applyStoryVisibility({ storyId = null, row = {} } = {}) {
  hiddenFeatures.clear();

  // 1. Master map defaults
  Object.values(masterIndex).forEach((meta) => {
    if (meta.visible_default === false) {
      hiddenFeatures.add(meta.identifier);
    }
  });

  // 2. Story-level overrides from master.csv
  if (storyId && masterIndex[storyId]) {
    parseIdList(masterIndex[storyId].story_hide).forEach((id) => hiddenFeatures.add(id));
    parseIdList(masterIndex[storyId].story_show).forEach((id) => hiddenFeatures.delete(id));
  }

  // 3. Paragraph/step-level overrides from stories/<id>.csv
  const onlyList = parseIdList(row.only_features || "");
  if (onlyList.length) {
    const allowed = new Set([...onlyList, storyId].filter(Boolean));
    Object.keys(masterIndex).forEach((id) => {
      if (!allowed.has(id)) hiddenFeatures.add(id);
    });
  } else {
    parseIdList(row.step_hide || row.hide_features || "").forEach((id) => hiddenFeatures.add(id));
    parseIdList(row.step_show || row.show_features || "").forEach((id) => hiddenFeatures.delete(id));
  }

  applyFilters();
}

function applyFilters() {
  ["points", "lines", "polygons"].forEach((type) => {
    featureLayers[type].forEach((layer) => {
      const m = layer._meta;
      const visible = activeClasses.has(m.class) && !hiddenFeatures.has(m.identifier);
      if (visible && !layerGroups[type].hasLayer(layer)) layer.addTo(layerGroups[type]);
      if (!visible && layerGroups[type].hasLayer(layer)) layerGroups[type].removeLayer(layer);
    });
  });
  enforceEntityDrawOrder();
}

function closeStory() {
  const drawer = document.getElementById("story-drawer");
  if (drawer.classList.contains("hidden")) return;

  cleanupStoryListeners();
  activeStoryId = null;

  drawer.classList.add("hidden");
  highlightedIds.clear();
  activeStrongTargets.clear();
  activeFeatureOverrides = {};
  applyStoryVisibility();
  refreshStyles();
  renderRelatedLines();
  updateGeorefLayer({});
  updateAddressBar(null, 1, true);
}

function setupUIEvents() {
  const lightbox = document.getElementById("image-lightbox");
  const lightboxClose = document.getElementById("lightbox-close");
  if (lightbox) {
    lightbox.addEventListener("click", (e) => {
      e.stopPropagation();
      if (e.target === lightbox) closeImageLightbox();
    });
  }
  if (lightboxClose) {
    lightboxClose.addEventListener("click", (e) => {
      e.stopPropagation();
      closeImageLightbox();
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeImageLightbox();
  });

  // Theme toggle
  const themeBtn = document.getElementById("theme-toggle");
  if (themeBtn) {
    themeBtn.addEventListener("click", () => {
      if (currentTheme === "light") {
        map.removeLayer(basemaps.light);
        basemaps.dark.addTo(map);
        currentTheme = "dark";
        document.documentElement.setAttribute("data-theme", "dark");
        themeBtn.textContent = "Light Mode";
      } else {
        map.removeLayer(basemaps.dark);
        basemaps.light.addTo(map);
        currentTheme = "light";
        document.documentElement.setAttribute("data-theme", "light");
        themeBtn.textContent = "Dark Mode";
      }
      renderRelatedLines();
    });
  }

  // Layer toggles
  document.querySelectorAll("[data-layer-toggle]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const group = layerGroups[e.target.dataset.layerToggle];
      if (!group) return;
      if (e.target.checked) group.addTo(map);
      else map.removeLayer(group);
    });
  });

  // Panel open/close (safe when filter markup is commented out in index.html)
  const filterToggle = document.getElementById("filter-toggle");
  const filterClose = document.getElementById("filter-close");
  const filterPanel = document.getElementById("filter-panel");
  if (filterToggle && filterPanel) {
    filterToggle.addEventListener("click", () => {
      filterPanel.classList.toggle("hidden");
    });
  }
  if (filterClose && filterPanel) {
    filterClose.addEventListener("click", () => {
      filterPanel.classList.add("hidden");
    });
  }

  const storyClose = document.getElementById("story-close");
  if (storyClose) {
    storyClose.addEventListener("click", closeStory);
  }

  // Clicking empty space on the map dismisses the story drawer
  map.on("click", closeStory);
}

init();
console.log("lines count:", featureLayers.lines.length);
if (featureLayers.lines[0]) {
  console.log("first line bounds:", featureLayers.lines[0].getBounds());
  map.fitBounds(featureLayers.lines[0].getBounds(), { padding: [40, 40] });
}