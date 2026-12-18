// ============================================================================
// 1. CLASS STYLES (Edit colors, dash patterns, and sizes here)
// ============================================================================
const CLASS_STYLES = {
  spiritual:   { color: "#6eacc5", fillColor: "#30c0d9", weight: 2, radius: 10 },
  cultural:    { color: "#2b6cb0", fillColor: "#2b6cb0", weight: 2, radius: 10 },
  route:       { color: "#d97706", weight: 3, dashArray: "6, 4" },
  tree:        { color: "#649b56", fillColor: "#93a76e", weight: 2, radius: 8 },
  mount:       { color: "#c5a35a", fillColor: "#ce8a4b", weight: 2, radius: 10 },
  thaptamtrai: { fillColor: "#e6ee9c", weight: 2, fillOpacity: 0.3 },
  vungdatgoilakhanxuan: { fillColor: "#ce93d8", weight: 2, fillOpacity: 0.3 },
  huyenthienhacde: { fillColor: "#0097a7", weight: 2, fillOpacity: 0.3 },
  governmental:{ color: "#82afaf", fillColor: "#82afaf", weight: 2, radius: 10 },
  other:       { color: "#555555", fillColor: "#555555", weight: 2, fillOpacity: 0.15 },
  default:     { color: "#666666", fillColor: "#666666", weight: 2, radius: 6, fillOpacity: 0.15 }
};

// Set to true if your QGIS/GDAL tiles use inverted TMS Y-indexing
const GEOREF_TMS = false;
const GEOREF_MAX_NATIVE_ZOOM = 20;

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

let currentTheme = "light";
basemaps.light.addTo(map);

// Custom pane so georeferenced tiles sit cleanly above basemap & below vector features
map.createPane("georefPane").style.zIndex = 250;
map.createPane("polygonsPane").style.zIndex = 410;
map.createPane("linesPane").style.zIndex = 420;
map.createPane("relatedLinesPane").style.zIndex = 425;
map.createPane("pointsPane").style.zIndex = 430;

// ============================================================================
// 3. STATE
// ============================================================================
let relatedLinesGroup = L.layerGroup().addTo(map);
const relatedGraph = {};         // identifier -> Set of related identifiers
let activeStoryId = null;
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

let georefLayer = null;
let georefBadgeEl = null;
let storyObserver = null;
let storyScrollContainer = null;
let storyScrollHandler = null;

// ============================================================================
// 4. LOAD DATA (master.csv + story CSV graph + GeoJSON files)
// ============================================================================
async function init() {
  await loadMasterCSV();
  await buildRelatedGraph();
  await Promise.all([
    loadGeoJSON("data/polygons.geojson", "polygons"),
    loadGeoJSON("data/lines.geojson", "lines"),
    loadGeoJSON("data/points.geojson", "points")
  ]);
  enforceEntityDrawOrder();
  renderRelatedLines();
  buildFilterUI();
  setupUIEvents();
}

function loadMasterCSV() {
  return new Promise((resolve) => {
    Papa.parse("data/master.csv", {
      download: true,
      header: true,
      skipEmptyLines: true,
      complete: (results) => {
        results.data.forEach((row) => {
          const id = (row.identifier || "").trim();
          if (!id) return;
          masterIndex[id] = {
            ...row,
            identifier: id,
            title: (row.title || "").trim(),
            important: String(row.important).toLowerCase() === "true",
            class: (row.class || "default").trim()
          };
          activeClasses.add(masterIndex[id].class);
        });
        resolve();
      },
      error: () => resolve()
    });
  });
}

function addGraphEdge(fromId, toId) {
  const a = (fromId || "").trim();
  const b = (toId || "").trim();
  if (!a || !b || a === b) return;
  if (!relatedGraph[a]) relatedGraph[a] = new Set();
  relatedGraph[a].add(b);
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

  const ids = Object.keys(masterIndex);
  const allStoryRows = await Promise.all(ids.map((id) => loadStoryCSV(id)));

  ids.forEach((sourceId, idx) => {
    const rows = allStoryRows[idx] || [];
    rows.forEach((row) => {
      const rawRelated = row.related_ids || row.related || "";
      rawRelated
        .split(";")
        .map((s) => s.trim())
        .filter(Boolean)
        .forEach((targetId) => {
          addGraphEdge(sourceId, targetId);
          addGraphEdge(targetId, sourceId); // undirected view for initial overview & click filtering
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
            openStory(id);
          });
        } else if (type === "polygons") {
          layer.on("click", (e) => {
            L.DomEvent.stopPropagation(e);
            openStory(id);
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

  const isStoryAnchor = activeStoryId !== null && id === activeStoryId;
  const isRelated = highlightedIds.has(id);
  const isHighlighted = isStoryAnchor || isRelated;

  // While reading a story, only the clicked feature and its related_ids keep their class colors
  const effectiveClass =
    activeStoryId !== null && !isHighlighted ? "default" : meta.class;
  const base = CLASS_STYLES[effectiveClass] || CLASS_STYLES.default;

  if (type === "points") {
    const useImportantSize = activeStoryId === null ? meta.important : isStoryAnchor;
    return {
      radius:
        (base.radius || 6) +
        (useImportantSize ? 4 : 0) +
        (isRelated ? 3 : 0),
      color: isHighlighted ? "#000000" : "#ffffff",
      weight: isHighlighted || useImportantSize ? 3 : 1.5,
      fillColor: base.fillColor || base.color,
      fillOpacity: activeStoryId === null
        ? (meta.important ? 0.95 : 0.7)
        : (isHighlighted ? 0.95 : 0.35)
    };
  }

  return {
    color: isRelated ? "#d94f30" : base.color,
    weight: isRelated ? (base.weight || 2) + 3 : base.weight || 2,
    dashArray: isRelated ? null : base.dashArray || null,
    fillColor: base.fillColor || base.color,
    fillOpacity: activeStoryId === null
      ? (base.fillOpacity ?? 0.15)
      : (isHighlighted ? 0.35 : 0.06)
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

  const strokeColor = currentTheme === "dark" ? "#ff7a59" : "#d94f30";
  const drawnPairs = new Set();

  const drawEdge = (fromId, toId, isActiveEdge) => {
    if (!fromId || !toId || fromId === toId) return;
    const key = [fromId, toId].sort().join("::");
    if (drawnPairs.has(key)) return;
    drawnPairs.add(key);

    const a = getFeatureLatLngById(fromId);
    const b = getFeatureLatLngById(toId);
    if (!a || !b) return;

    L.polyline([a, b], {
      pane: "relatedLinesPane",
      color: strokeColor,
      weight: isActiveEdge ? 2 : 1.25,
      opacity: isActiveEdge ? 0.9 : 0.35,
      dashArray: isActiveEdge ? null : "4, 4",
      interactive: false
    }).addTo(relatedLinesGroup);
  };

  // Initial / closed state: show the full graph from all CSVs
  if (!activeStoryId) {
    Object.entries(relatedGraph).forEach(([fromId, targets]) => {
      targets.forEach((toId) => drawEdge(fromId, toId, false));
    });
    return;
  }

  // Story open: only show polylines relevant to the clicked feature (and active step's related_ids)
  const neighbors = relatedGraph[activeStoryId] || new Set();
  const targets = highlightedIds.size ? highlightedIds : neighbors;

  targets.forEach((toId) => {
    if (neighbors.has(toId) || highlightedIds.has(toId)) {
      drawEdge(activeStoryId, toId, true);
    }
  });
}

function cleanupStoryListeners() {
  if (storyObserver) {
    storyObserver.disconnect();
    storyObserver = null;
  }
  if (storyScrollContainer && storyScrollHandler) {
    storyScrollContainer.removeEventListener("scroll", storyScrollHandler);
  }
  storyScrollContainer = null;
  storyScrollHandler = null;
}

// ============================================================================
// 5. STORY DRAWER & SCROLL-DRIVEN MAP UPDATES
// ============================================================================
function openStory(identifier) {
  const meta = masterIndex[identifier] || { title: identifier, summary: "" };
  document.getElementById("story-title").textContent = (meta.title || "").trim() || identifier;
  document.getElementById("story-summary").textContent = meta.summary || "";

  const drawer = document.getElementById("story-drawer");
  const container = document.getElementById("story-content");
  cleanupStoryListeners();

  activeStoryId = identifier;
  highlightedIds.clear();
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
        container.innerHTML = "<p>No story entries found for this point.</p>";
        return;
      }

      rows.forEach((row, idx) => {
        const div = document.createElement("div");
        div.className = "story-step" + (idx === 0 ? " active" : "");
        div.dataset.index = idx;

        const essayText = row.essay || "";
        const hasHtmlTags = /<\/?[a-z][\s\S]*>/i.test(essayText);
        let html = hasHtmlTags ? essayText : `<p>${essayText}</p>`;

        if (row.image) {
          html += `
            <figure class="story-figure">
              <img src="media/${row.image}" alt="" />
              ${row.image_credit ? `<figcaption>${row.image_credit}</figcaption>` : ""}
            </figure>`;
        }
        div.innerHTML = html;
        div.addEventListener("click", () => {
          setActiveStep(div, row);
        });
        container.appendChild(div);
      });

      // Focus and activate the first row immediately
      setActiveStep(container.firstElementChild, rows[0]);

      // Ignore initial intersection callbacks until the user actually scrolls
      let userHasScrolled = false;
      storyScrollContainer = container;
      storyScrollHandler = () => {
        if (container.scrollTop > 2) {
          userHasScrolled = true;
        }
      };
      container.addEventListener("scroll", storyScrollHandler, { passive: true });

      storyObserver = new IntersectionObserver(
        (entries) => {
          if (!userHasScrolled) return;
          const visible = entries
            .filter((entry) => entry.isIntersecting)
            .sort((a, b) => Number(a.target.dataset.index) - Number(b.target.dataset.index));
          if (visible.length) {
            const topEntry = visible[0];
            const i = Number(topEntry.target.dataset.index);
            setActiveStep(topEntry.target, rows[i]);
          }
        },
        { root: container, threshold: 0.55 }
      );
      container.querySelectorAll(".story-step").forEach((el) => storyObserver.observe(el));
    },
    error: () => {
      container.innerHTML = `<p>Phần này mình chưa kịp làm rồi, quay lại sau ha!</p>`;
    }
  });
}

function setActiveStep(el, row) {
  document.querySelectorAll(".story-step").forEach((s) => s.classList.remove("active"));
  if (el) el.classList.add("active");

  const rawLat = row.lat === "" || row.lat == null ? NaN : Number(row.lat);
  const rawLng = row.lng === "" || row.lng == null ? NaN : Number(row.lng);

  const validLat = !Number.isNaN(rawLat) && Math.abs(rawLat) <= 90;
  const validLng = !Number.isNaN(rawLng) && Math.abs(rawLng) <= 180;

  if (validLat && validLng) {
    const rawZoom = row.zoom === "" || row.zoom == null ? map.getZoom() : Number(row.zoom);
    const z = Number.isNaN(rawZoom) ? map.getZoom() : Math.min(20, Math.max(10, rawZoom));
    map.flyTo([rawLat, rawLng], z, { duration: 1.0 });
  }

  highlightedIds = new Set(
    (row.related_ids || row.related || "")
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean)
  );
  refreshStyles();
  renderRelatedLines();

  updateGeorefLayer(row);
}

// ============================================================================
// 6. SINGLE GEOREFERENCED XYZ TILE OVERLAY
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
    tms: GEOREF_TMS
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
// 7. FILTER UI & THEME TOGGLE
// ============================================================================
function buildFilterUI() {
  const classBox = document.getElementById("class-filters");
  classBox.innerHTML = "";
  Array.from(activeClasses).sort().forEach((cls) => {
    const label = document.createElement("label");
    label.innerHTML = `<input type="checkbox" value="${cls}" checked /> ${cls}`;
    label.querySelector("input").addEventListener("change", (e) => {
      if (e.target.checked) activeClasses.add(cls);
      else activeClasses.delete(cls);
      applyFilters();
    });
    classBox.appendChild(label);
  });

  const featBox = document.getElementById("feature-filters");
  featBox.innerHTML = "";
  Object.values(masterIndex).forEach((meta) => {
    const label = document.createElement("label");
    label.innerHTML = `<input type="checkbox" value="${meta.identifier}" checked /> ${meta.title || meta.identifier}`;
    label.querySelector("input").addEventListener("change", (e) => {
      if (e.target.checked) hiddenFeatures.delete(meta.identifier);
      else hiddenFeatures.add(meta.identifier);
      applyFilters();
    });
    featBox.appendChild(label);
  });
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
  refreshStyles();
  renderRelatedLines();
  updateGeorefLayer({});
}

function setupUIEvents() {
  // Theme toggle
  const themeBtn = document.getElementById("theme-toggle");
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

  // Layer toggles
  document.querySelectorAll("[data-layer-toggle]").forEach((cb) => {
    cb.addEventListener("change", (e) => {
      const group = layerGroups[e.target.dataset.layerToggle];
      if (e.target.checked) group.addTo(map);
      else map.removeLayer(group);
    });
  });

  // Panel open/close
  document.getElementById("filter-toggle").addEventListener("click", () => {
    document.getElementById("filter-panel").classList.toggle("hidden");
  });
  document.getElementById("filter-close").addEventListener("click", () => {
    document.getElementById("filter-panel").classList.add("hidden");
  });
  document.getElementById("story-close").addEventListener("click", closeStory);

  // Clicking empty space on the map dismisses the story drawer
  map.on("click", closeStory);
}

init();
