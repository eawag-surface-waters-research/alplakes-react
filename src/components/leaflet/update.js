import L from "leaflet";
import axios from "axios";
import COLORS from "../colors/colors.json";
import CONFIG from "../../config.json";
import Translate from "../../translations.json";
import {
  getColor,
  round,
  formatTime,
  formatDatetime,
  capitalize,
  formatWmsDate,
} from "./general";
import "./leaflet_raster";
import "./leaflet_streamlines";
import "./leaflet_floatgeotiff";
import "./leaflet_particletracking";
import "./leaflet_polylinedraw";
import "./leaflet_vectorfield";
import "./leaflet_markerdraw";
import { frameTimestep, nearestFrame, isOutOfRange } from "./frames";
import icons from "./icons.json";

export const update = async (
  map,
  layers,
  updates,
  language,
  addControls,
  removeControls,
  server,
  play,
  togglePlay,
) => {
  const functions = {
    addLayer: {
      tiff: addTiff,
      points: addPoints,
      raster: addRaster,
      vector: addVectorField,
      direction: addDirectionField,
    },
    updateLayer: {
      tiff: updateTiff,
      raster: updateRaster,
      vector: updateVectorField,
      direction: updateDirectionField,
      streamlines: updateStreamlines,
      particles: updateParticles,
      wms: updateWms,
    },
  };
  if (play) togglePlay();
  for (let i = 0; i < updates.length; i++) {
    if (
      updates[i].event in functions &&
      updates[i].type in functions[updates[i].event]
    ) {
      if (!(updates[i].id in layers)) layers[updates[i].id] = {};
      await functions[updates[i].event][updates[i].type](
        map,
        layers,
        updates[i].id,
        updates[i].options,
        language,
        server,
      );
    } else if (updates[i].event === "loaded") {
    } else if (updates[i].event === "removeLayer") {
      genericRemoveLayer(map, layers, updates[i].id);
    } else if (updates[i].event === "reorderLayer") {
      reorderLayer(layers, updates[i].id, updates[i].options.zIndex);
    } else if (updates[i].event === "addPlay") {
      addPlay(updates[i].options, addControls);
    } else if (updates[i].event === "removePlay") {
      removeControls();
    } else if (updates[i].event === "bounds") {
      setBounds(map, updates[i].options);
    } else if (updates[i].event === "updateMarker") {
      updateMarker(map, updates[i].options);
    } else if (updates[i].event === "deleteMarker") {
      deleteMarker(map, updates[i].id);
    } else {
      console.error(
        `Event ${updates[i].event} has no function ${updates[i].type}`,
      );
    }
  }
};

const addRaster = async (map, layers, id, options, language, server) => {
  var defaultOptions = {
    paletteName: "vik",
    opacity: 1,
    interpolate: false,
  };
  var displayOptions = { ...defaultOptions, ...options.displayOptions };
  let palette = COLORS[displayOptions["paletteName"]].map((c) => {
    return { color: [c[0], c[1], c[2]], point: c[3] };
  });
  displayOptions.palette = palette;
  layers[id]["data"] = {
    geometry: options.geometry,
    data: options.data,
    empty: !!options.empty,
  };
  layers[id]["raster"] = new L.Raster(
    options.geometry,
    options.data,
    displayOptions,
  ).addTo(map);
  layers[id]["raster"].setEmpty(options.empty);

  if ("profile" in options.displayOptions && options.displayOptions.profile) {
    layers[id]["profile_control"] = L.control
      .markerDraw({
        fire: (event) => server.getProfile(event, id),
        id: map.getContainer().id,
        enabledFunction: server.disableControls,
        svgIcon: icons["profile"],
        title: Translate.threedModelProfile[language],
        hover: Translate.addProfile[language],
      })
      .addTo(map);
  }

  if (
    "timeseries" in options.displayOptions &&
    options.displayOptions.timeseries
  ) {
    layers[id]["wave_timeseries_control"] = L.control
      .markerDraw({
        fire: (event) => server.getWaveTimeseries(event, id),
        id: map.getContainer().id,
        enabledFunction: server.disableControls,
        svgIcon: icons["waveTimeseries"],
        title: Translate.waveTimeseries[language],
        hover: Translate.addWaveTimeseries[language],
      })
      .addTo(map);
  }

  if ("transect" in options.displayOptions && options.displayOptions.transect) {
    layers[id]["transect_layer"] = L.layerGroup([]).addTo(map);
    layers[id]["transect_layer"].setZIndex(999);
    layers[id]["transect_control"] = L.control
      .polylineDraw({
        fire: (event) => server.getTransect(event, id),
        layer: layers[id]["transect_layer"],
        id: map.getContainer().id,
        title: Translate.threedModelTransect[language],
        enabledFunction: server.disableControls,
      })
      .addTo(map);
  }

  if ("labels" in options) {
    const labelLayer = L.layerGroup([]).addTo(map);
    for (let i = 0; i < options.labels.length; i++) {
      var value;
      if (options.empty) {
        value = null;
      } else if (options.data.length === 2) {
        let valueA = options.data[0][options.labels[i].i][options.labels[i].j];
        let valueB = options.data[1][options.labels[i].i][options.labels[i].j];
        value = valueA + (valueB - valueA) * displayOptions.interpolate;
      } else {
        value = options.data[options.labels[i].i][options.labels[i].j];
      }
      let marker = L.marker(options.labels[i].latlng, {
        icon: L.divIcon({
          className: "leaflet-mouse-marker",
          iconAnchor: [20, 20],
          iconSize: [40, 40],
        }),
      }).addTo(labelLayer);
      marker.bindTooltip(
        `<a href=${
          options.labels[i].url
        }><div class="temperature-label"><div class="name">${
          options.labels[i].name
        }</div><div class="value">${
          typeof value === "number"
            ? String(Math.round(value * 10) / 10) + displayOptions["unit"]
            : ""
        }</div></div></a>`,
        {
          id: options.labels[i].name,
          unit: displayOptions["unit"],
          permanent: true,
          direction: options.labels[i].direction
            ? options.labels[i].direction
            : "top",
          offset: L.point(0, 0),
          interactive: true,
        },
      );
    }
    layers[id]["labels"] = labelLayer;
  }
};

const updateRaster = (map, layers, id, options, language) => {
  if ("raster" in layers[id]) {
    if (options.raster) {
      layers[id]["raster"].update(false, options);
    } else {
      map.removeLayer(layers[id]["raster"]);
      delete layers[id]["raster"];
    }
  } else if ("data" in layers[id]) {
    if (options.raster) {
      var defaultOptions = {
        paletteName: "vik",
        opacity: 1,
        interpolate: false,
      };
      var displayOptions = { ...defaultOptions, ...options };
      let palette = COLORS[displayOptions["paletteName"]].map((c) => {
        return { color: [c[0], c[1], c[2]], point: c[3] };
      });
      displayOptions.palette = palette;
      layers[id]["raster"] = new L.Raster(
        layers[id].data.geometry,
        layers[id].data.data,
        displayOptions,
      ).addTo(map);
      layers[id]["raster"].setEmpty(layers[id].data.empty);
    }
  }
};

const updateLabels = (labels_layer, raster_layer) => {
  labels_layer.getLayers().forEach((m) => {
    let tooltip = m.getTooltip();
    let { value } = raster_layer._getValue(L.latLng(tooltip._latlng));
    m.getTooltip().setContent(
      `<div class="temperature-label"><div class="name">${
        tooltip.options.id
      }</div><div class="value">${
        typeof value === "number"
          ? Math.round(value * 10) / 10 + tooltip.options.unit
          : ""
      }</div></div>`,
    );
  });
};

const addVectorField = async (map, layers, id, options, language, server) => {
  var defaultOptions = {
    opacity: 1,
    interpolate: false,
  };
  var displayOptions = {
    ...defaultOptions,
    ...options.displayOptions,
    enabledFunction: server.disableControls,
    title: Translate.addParticles[language],
    hover: Translate.addParticles[language],
  };
  displayOptions.id = options.id;
  layers[id]["data"] = {
    geometry: options.geometry,
    data: options.data,
    empty: !!options.empty,
  };
  layers[id]["vector"] = new L.vectorfield(
    options.geometry,
    options.data,
    displayOptions,
  ).addTo(map);
  layers[id]["vector"].setEmpty(options.empty);

  if (options.noParticles) {
  } else {
    layers[id]["particles_control"] = L.control
      .particleTracking(
        options.geometry,
        options.fullData,
        options.datetime,
        options.times,
        displayOptions,
      )
      .addTo(map);
  }
};

const updateVectorField = (map, layers, id, options, language) => {
  if ("vector" in layers[id]) {
    if (options.vector) {
      layers[id]["vector"].update(false, options);
    } else {
      map.removeLayer(layers[id]["vector"]);
      delete layers[id]["vector"];
    }
  } else if ("data" in layers[id]) {
    if (options.vector) {
      var defaultOptions = {
        opacity: 1,
        interpolate: false,
      };
      var displayOptions = { ...defaultOptions, ...options };
      layers[id]["vector"] = new L.vectorfield(
        layers[id].data.geometry,
        layers[id].data.data,
        displayOptions,
      ).addTo(map);
      layers[id]["vector"].setEmpty(layers[id].data.empty);
    }
  }
};

const directionToVectorData = (grid, magnitude = 1) =>
  grid.map((row) => {
    const u = row.map((d) =>
      isNaN(d) ? NaN : magnitude * Math.sin((d * Math.PI) / 180),
    );
    const v = row.map((d) =>
      isNaN(d) ? NaN : magnitude * Math.cos((d * Math.PI) / 180),
    );
    return u.concat(v);
  });

const addDirectionField = async (map, layers, id, options, language, server) => {
  var defaultOptions = {
    opacity: 1,
    interpolate: false,
    directionOnly: true,
  };
  var displayOptions = {
    ...defaultOptions,
    ...options.displayOptions,
    enabledFunction: server.disableControls,
  };
  var data = directionToVectorData(options.data);
  // `direction` marks the slot as holding converted (u|v) frames.
  layers[id]["data"] = {
    geometry: options.geometry,
    data,
    empty: !!options.empty,
    direction: true,
  };
  var field = L.vectorfield(options.geometry, data, displayOptions);
  field.options.min = 0;
  field.options.max = 3;
  field.addTo(map);
  field.setEmpty(options.empty);
  layers[id]["direction"] = field;
};

const updateDirectionField = (map, layers, id, options, language) => {
  if ("direction" in layers[id]) {
    if (options.direction) {
      layers[id]["direction"].update(false, { ...options, min: 0, max: 1 });
    } else {
      map.removeLayer(layers[id]["direction"]);
      delete layers[id]["direction"];
    }
  } else if ("data" in layers[id]) {
    if (options.direction) {
      var defaultOptions = {
        opacity: 1,
        interpolate: false,
        directionOnly: true,
      };
      var displayOptions = { ...defaultOptions, ...options };
      var field = L.vectorfield(
        layers[id].data.geometry,
        layers[id].data.data,
        displayOptions,
      );
      field.options.min = 0;
      field.options.max = 1;
      field.addTo(map);
      field.setEmpty(layers[id].data.empty);
      layers[id]["direction"] = field;
    }
  }
};

const updateStreamlines = (map, layers, id, options, language) => {
  if ("streamlines" in layers[id]) {
    if (options.streamlines) {
      layers[id]["streamlines"].update(false, options);
    } else {
      map.removeLayer(layers[id]["streamlines"]);
      delete layers[id]["streamlines"];
    }
  } else if ("data" in layers[id]) {
    if (options.streamlines) {
      layers[id]["streamlines"] = L.streamlines(
        layers[id].data.geometry,
        layers[id].data.data,
        options,
      ).addTo(map);
      layers[id]["streamlines"].setEmpty(layers[id].data.empty);
    }
  }
};

const updateParticles = (map, layers, id, options, language) => {
  if ("remove" in options && options.remove) {
    layers[id]["particles_control"].clear();
    options.remove = false;
  }
  if ("applyDiffusion" in options && options.applyDiffusion) {
    layers[id]["particles_control"].applyDiffusion();
    options.applyDiffusion = false;
  }
  layers[id]["particles_control"].update(false, options);
};

const addTiff = async (map, layers, id, options, language, server) => {
  var defaultOptions = {
    paletteName: "vik",
    opacity: 1,
  };
  var displayOptions = { ...defaultOptions, ...options.displayOptions };
  let palette = COLORS[displayOptions["paletteName"]].map((c) => {
    return { color: [c[0], c[1], c[2]], point: c[3] };
  });
  displayOptions.palette = palette;
  let { data } = await axios.get(options.url, {
    responseType: "arraybuffer",
  });
  layers[id]["tiff"] = await L.floatgeotiff(data, displayOptions).addTo(map);
  if (!map["satelliteTimeseriesControl"]) {
    map["satelliteTimeseriesControl"] = L.control
      .markerDraw({
        fire: (event) => server.getSatelliteTimeseries(event),
        id: map.getContainer().id,
        onlyOne: false,
        enabledFunction: server.disableControls,
        svgIcon: icons["satelliteTimeseries"],
        title: Translate.satelliteTimeseries[language],
        hover: Translate.addTimeseries[language],
      })
      .addTo(map);
  }
};

const updateTiff = async (map, layers, id, options, language) => {
  if (layers[id]["tiff"].options.url === options.url) {
    await layers[id]["tiff"].update(false, options);
  } else {
    let { data } = await axios.get(options.url, {
      responseType: "arraybuffer",
    });
    await layers[id]["tiff"].update(data, options);
    updateWms(map, layers, id, options, language);
  }
};

const updateWms = async (map, layers, id, options, language) => {
  try {
    map.removeLayer(layers[id]["wms"]);
    delete layers[id]["wms"];
  } catch (e) {}
  if (options.wms) {
    var url = "";
    var type = "TRUE_COLOR";
    var attribution =
      '&copy; <a href="https://dataspace.copernicus.eu/" target="_blank">Copernicus Data Space Ecosystem</a>';
    var time = formatWmsDate(options.time);
    if (options.url.includes("sentinel2")) {
      url = CONFIG.sentinel2_wms;
    } else if (options.url.includes("sentinel3")) {
      url = CONFIG.sentinel3_wms;
    } else if (
      options.url.includes("_L9_") ||
      options.url.includes("_L8_") ||
      options.url.includes("landsat")
    ) {
      url = CONFIG.landsat89_wms;
      type = "1_TRUE_COLOR";
      attribution += ', Landsat courtesy of <a href="https://www.usgs.gov/" target="_blank">USGS</a>';
    }
    layers[id]["wms"] = L.tileLayer
      .wms(url, {
        tileSize: 512,
        attribution: attribution,
        minZoom: 6,
        maxZoom: 16,
        preset: type,
        layers: type,
        time: time,
        gain: 1,
        gamma: 1,
        maxcc: 100,
      })
      .addTo(map);
  }
};

const updateMarker = (map, options) => {
  map["satelliteTimeseriesControl"].updateMarker(options.markerID, options);
};

const deleteMarker = (map, id) => {
  map["satelliteTimeseriesControl"].deleteMarker(id);
};

const addPoints = async (map, layers, id, options, language, server) => {
  let palette = COLORS[options.displayOptions.paletteName].map((c) => {
    return { color: [c[0], c[1], c[2]], point: c[3] };
  });
  const minDate = new Date();
  minDate.setHours(0, 0, 0, 0);
  const layer = L.layerGroup([]).addTo(map);
  for (let i = 0; i < options.data.features.length; i++) {
    let station = options.data.features[i];
    let time = new Date(station.properties.last_time * 1000);
    var marker;
    var color = getColor(
      station.properties.last_value,
      options.displayOptions.min,
      options.displayOptions.max,
      palette,
    );
    if (station.properties.icon === "river") {
      marker = L.marker(
        [station.geometry.coordinates[1], station.geometry.coordinates[0]],
        {
          icon: L.divIcon({
            className: "custom-square-marker",
            html: `<div style="background-color: rgb(${color[0]},${color[1]},${
              color[2]
            });opacity: ${station.properties.recent ? 1 : 0.2}"></div>`,
            iconSize: [10, 10],
            iconAnchor: [5, 5],
          }),
          value: station.properties.last_value,
        },
      ).addTo(layer);
    } else {
      marker = L.marker(
        [station.geometry.coordinates[1], station.geometry.coordinates[0]],
        {
          icon: L.divIcon({
            className: "custom-circle-marker",
            html: `<div style="background-color: rgb(${color[0]},${color[1]},${
              color[2]
            });opacity: ${station.properties.recent ? 1 : 0.2}"></div>`,
            iconSize: [14, 14],
            iconAnchor: [7, 7],
          }),
          value: station.properties.latest_value,
        },
      ).addTo(layer);
    }
    marker.bindTooltip(
      station.properties.permenant
        ? `<div class="value now">${
            round(station.properties.last_value, 1) + options.unit
          }</div>`
        : `<div class="time">${
            station.properties.recent ? formatTime(time) : formatDatetime(time)
          }</div><div class="value">${
            round(station.properties.last_value, 1) + options.unit
          }</div>`,
      {
        direction: "top",
        permanent: station.properties.permenant,
        className: "current_temperature_tooltip",
        offset: [0, -2],
      },
    );
    var { label, source: dataSource, url, icon } = station.properties;
    marker.bindPopup(
      `<div class=title>${label}</div><table><tr><td>${
        Translate.lastreading[language]
      }</td><td>${
        round(station.properties.last_value, 2) + options.unit
      }</td></tr><tr><td>Time</td><td>${formatDatetime(
        time,
      )}</td></tr><tr><td>${Translate.type[language]}</td><td>${capitalize(
        icon,
      )} station</td></tr><tr><td>${
        Translate.source[language]
      }</td><td>${dataSource}</td></tr></table><a class="external-link" href="${url}" target="_blank">${
        Translate.viewdataset[language]
      }</a>`,
    );
  }
  layers[id]["points"] = layer;
};

const addPlay = (options, addControls) => {
  addControls(
    options.period,
    options.datetime,
    options.timestep,
    options.data,
    options.sparkline,
    options.ranges,
  );
};

const reorderLayer = (layers, id, zIndex) => {
  if (!(id in layers)) return;
  var renderKeys = ["raster", "vector", "direction", "streamlines", "tiff", "particles"];
  for (let key of renderKeys) {
    var instance = layers[id][key];
    if (instance && typeof instance.setZIndex === "function") {
      instance.setZIndex(zIndex);
    }
  }
};

const genericRemoveLayer = (map, layers, id) => {
  for (let key of Object.keys(layers[id])) {
    if (key.includes("control")) {
      try {
        map.removeControl(layers[id][key]);
      } catch (e) {
        console.error(`Failed to remove layer ${key}`);
      }
    } else {
      try {
        map.removeLayer(layers[id][key]);
      } catch (e) {
        console.error(`Failed to remove layer ${key}`);
      }
    }
  }
  layers[id] = {};

  if (map["satelliteTimeseriesControl"]) {
    let remove = true;
    for (let key of Object.keys(layers)) {
      if (key.includes("satellite") && "tiff" in layers[key]) {
        remove = false;
      }
    }
    if (remove) {
      map.removeControl(map["satelliteTimeseriesControl"]);
      map["satelliteTimeseriesControl"] = null;
    }
  }
};

// One dot per active layer (filled if the lake has it) and a short summary.
// Nothing is shown while loading, if the check failed or with no active layers.
const nearbyLakeStatus = (availability, language) => {
  if (!availability || availability.active === 0) return "";
  const have = availability.available.length;
  const total = availability.active;
  var text;
  if (have === total) {
    text = Translate.nearbyLakeAllAvailable[language];
  } else if (have === 0) {
    text = Translate.nearbyLakeNoneAvailable[language];
  } else {
    text = Translate.nearbyLakeSomeAvailable[language]
      .replace("{a}", have)
      .replace("{b}", total);
  }
  const dots = Array.from(
    { length: Math.min(total, 6) },
    (_, i) => `<span class="dot${i < have ? " on" : ""}"></span>`,
  ).join("");
  return `<div class="status"><span class="dots">${dots}</span>${text}</div>`;
};

const nearbyLakeLabel = (name, status = "", hint = "") =>
  `<div class="nearby-lake-label"><div class="text"><div class="name">${name}</div>${status}${hint}</div><div class="go"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></div></div>`;

// Other lakes are invisible until hovered. Hover shows a label that follows
// the mouse with the lake name and availability of the active layers; click
// opens the same view for that lake.
export const addNearbyLakes = (map, lakes, language, server) => {
  if (map.nearbyLakes) {
    map.removeLayer(map.nearbyLakes.group);
    map.off("click", map.nearbyLakes.onMapClick);
  }
  if (!map.getPane("nearbyLakeAreas")) {
    const pane = map.createPane("nearbyLakeAreas");
    pane.style.zIndex = 450;
    pane.classList.add("nearby-lakes-pane");
  }
  const renderer = L.svg({ pane: "nearbyLakeAreas" });
  const group = L.featureGroup().addTo(map);
  const options = {
    pane: "nearbyLakeAreas",
    renderer,
    bubblingMouseEvents: false,
    className: "nearby-lake-area",
    stroke: false,
    fillOpacity: 0,
  };

  // Touch devices have no hover: the first tap shows the label, the second navigates
  const tapState = { armed: false, close: false };
  const disarm = () => {
    const close = tapState.close;
    tapState.armed = false;
    tapState.close = false;
    if (close) close();
  };
  const onMapClick = disarm;
  map.on("click", onMapClick);

  for (const lake of lakes) {
    if (!lake.latitude || !lake.longitude) continue;
    const name = lake.name[language] || lake.name.EN || lake.key;

    // Invisible hover/click area: the lake polygon, or a small circle at the
    // lake's point when there is no polygon (GeoJSON passes the options
    // through to each child path)
    const area = lake.geometry
      ? L.geoJSON(lake.geometry, options)
      : L.circleMarker([lake.latitude, lake.longitude], {
          ...options,
          radius: 12,
        });
    area.bindTooltip(nearbyLakeLabel(name), {
      sticky: true,
      direction: "top",
      offset: [0, -14],
      opacity: 1,
      className: "nearby-lake-tooltip",
    });

    const refresh = async () => {
      const availability = await server.getLakeAvailability(lake.key);
      const hint =
        tapState.armed === lake.key
          ? `<div class="hint">${Translate.nearbyLakeTapAgain[language]}</div>`
          : "";
      area.setTooltipContent(
        nearbyLakeLabel(name, nearbyLakeStatus(availability, language), hint),
      );
    };
    const open = () => refresh();
    const close = () => {
      if (tapState.armed === lake.key) return;
      area.closeTooltip();
    };
    const click = (e) => {
      const touch =
        L.Browser.mobile ||
        (e.originalEvent && e.originalEvent.pointerType === "touch");
      if (touch && tapState.armed !== lake.key) {
        disarm();
        tapState.armed = lake.key;
        tapState.close = close;
        open();
        area.openTooltip(e.latlng);
        return;
      }
      server.goToLake(lake.key);
    };

    area.on({ mouseover: open, mouseout: close, click }).addTo(group);
  }
  map.nearbyLakes = { group, onMapClick };
};

const setBounds = (map, bounds) => {
  map.fitBounds(L.latLngBounds(L.latLng(bounds[0]), L.latLng(bounds[1])), {
    padding: [20, 20],
  });
};

export const setPlayDatetime = (
  layers,
  datetime,
  period,
  data,
  ranges = false,
) => {
  for (let key of Object.keys(data)) {
    if (!layers[key] || !data[key] || data[key].length === 0) continue;
    // Each layer is indexed against its own data range; falls back to the
    // shared period for callers that don't supply ranges.
    const [start, end] = (ranges && ranges[key]) || period;
    const length = data[key].length;
    // Outside the range the layer is hidden (setEmpty) but still holds the
    // nearest real frame, so a layer created from layers[key].data later is
    // valid and redraws as soon as the time comes back into range.
    const empty = isOutOfRange(datetime, start, end);
    const t = Math.min(Math.max(datetime, start), end);
    const i = nearestFrame(t, start, end, length);
    const frame = data[key][i];
    if ("data" in layers[key]) {
      layers[key]["data"]["data"] = layers[key]["data"]["direction"]
        ? directionToVectorData(frame)
        : frame;
      layers[key]["data"]["empty"] = empty;
    }
    for (let plot_type of Object.keys(layers[key])) {
      const layer = layers[key][plot_type];
      if (plot_type === "data") {
      } else if (plot_type === "raster") {
        // Interpolate between the frames either side of the time.
        const timestep = frameTimestep(start, end, length);
        const r0 = Math.max(
          Math.min(Math.floor((t - start) / timestep), length - 2),
          0,
        );
        const r1 = Math.min(r0 + 1, length - 1);
        const interpolate =
          r1 === r0
            ? 0
            : Math.min(Math.max((t - (start + r0 * timestep)) / timestep, 0), 1);
        layer.update([data[key][r0], data[key][r1]], { interpolate });
        layer.setEmpty(empty);
      } else if (plot_type === "labels") {
        updateLabels(layer, layers[key]["raster"]);
      } else if (plot_type === "particles_control") {
        layer.update(datetime, false);
      } else if (
        plot_type.includes("transect") ||
        plot_type.includes("profile") ||
        plot_type.includes("wave_timeseries")
      ) {
      } else if (plot_type === "direction") {
        layer.update(layers[key]["data"]["data"], false);
        layer.setEmpty(empty);
      } else {
        layer.update(frame, false);
        if (typeof layer.setEmpty === "function") layer.setEmpty(empty);
      }
    }
  }
};
