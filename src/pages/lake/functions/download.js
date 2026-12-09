import axios from "axios";
import CONFIG from "../../../config.json";
import pako from "pako";
import * as d3 from "d3";
import * as general from "./general";
import {
  frameTimestep,
  nearestFrame,
  isOutOfRange,
} from "../../../components/leaflet/frames";

export const collectMetadata = async (layers, graphSelection) => {
  const functions = {
    threed: threedMetadata,
    twod: twodMetadata,
    satellite: satelliteMetadata,
    measurements: measurementsMetadata,
    meteo: meteoMetadata,
  };
  for (let layer of layers) {
    if (layer.active) {
      if (!("metadata" in layer["sources"][layer["source"]])) {
        layer["sources"][layer["source"]]["metadata"] = await functions[
          layer.type
        ](layer["sources"][layer["source"]], layer.unit);
      }
      if (
        "metadata" in layer["sources"][layer["source"]] &&
        "graph" in layer["sources"][layer["source"]]["metadata"]
      ) {
        layer.graph = layer["sources"][layer["source"]]["metadata"]["graph"];
        graphSelection = { id: layer.id, type: Object.keys(layer.graph)[0] };
      }
    }
  }
  return { layers, graphSelection };
};

const threedMetadata = async (parameters, unit) => {
  const metadata = await downloadModelMetadata(
    parameters.model.toLowerCase(),
    parameters.key,
  );
  return metadata;
};

const twodMetadata = async (parameters, unit) => {
  const metadata = await download2DMetadata(
    parameters.model.toLowerCase(),
    parameters.key,
  );
  return metadata;
};

const satelliteMetadata = async (parameters, unit) => {
  var available = {};
  var csv = {};
  var reference = false;
  var csvSat = `Datetime,Satellite,Mean (${unit}),Min (${unit}),Max (${unit}),Pixel Coverage (%),URL\n`;
  if ("reference" in parameters) {
    try {
      ({ data: reference } = await axios.get(
        CONFIG.sencast_bucket + parameters.reference,
      ));
      reference.datetime = reference.datetime.map((t) =>
        general.satelliteStringToDate(t),
      );
      var csvRef = `Datetime,Value (${unit})\n`;
      for (let i = 0; i < reference.datetime.length; i++) {
        csvRef =
          csvRef +
          `${general.formatDateWithUTC(
            reference.datetime[i],
          )},${reference.value[i]}\n`;
      }
      csv["insitu"] = csvRef;
    } catch (e) {
      console.error("Cannot find reference dataset");
    }
  }
  var overallLake = "";
  for (let model of parameters.models) {
    let { data: files } = await axios.get(
      CONFIG.sencast_bucket + model.metadata,
    );
    let max_pixels = d3.max(files.map((m) => parseFloat(m.p)));
    for (let file of files) {
      let time = general.satelliteStringToDate(file.dt);
      let date = general.formatSencastDay(time);
      let { lake, satellite, group } = general.componentsFromFilename(file.k);
      overallLake = lake;
      let url = `${CONFIG.sencast_bucket}/alplakes/cropped/${group}/${lake}/${file.k.replace("_lowres", "")}`;
      let split = file.k.split("_");
      let tile = split[split.length - 1].split(".")[0];
      let percent = Math.ceil((parseFloat(file.vp) / max_pixels) * 100);
      let { min, max, mean: ave } = file;
      csvSat =
        csvSat +
        `${general.formatDateWithUTC(
          time,
        )},${satellite},${ave},${min},${max},${percent},${url}\n`;
      let image = {
        url,
        time,
        tile,
        satellite,
        model: model.model,
        percent,
        ave,
        min,
        max,
      };

      if (date in available) {
        available[date].images.push(image);
        available[date].max_percent = Math.max(
          available[date].max_percent,
          percent,
        );
        available[date].max = Math.max(available[date].max, max);
        let total_percent = available[date].images
          .map((i) => i.percent)
          .reduce((acc, currentValue) => acc + currentValue, 0);
        available[date].ave = general.weightedAverage(
          available[date].images.map((i) => i.ave),
          available[date].images.map((i) => i.percent / total_percent),
        );
      } else {
        available[date] = {
          images: [image],
          max_percent: percent,
          ave,
          min,
          max,
          time,
        };
      }
    }
  }
  csv["satellite_summary"] = csvSat;
  var images = general.filterImages(available, 10, []);
  var includeDates = Object.values(images).map((m) => m.time);
  if (includeDates.length === 0) {
    images = general.filterImages(available, 0, []);
    includeDates = Object.values(images).map((m) => m.time);
  }
  if (includeDates.length === 0) {
    return { available, image: false, includeDates };
  } else {
    includeDates.sort(general.compareDates);
    var currentDate = includeDates[includeDates.length - 1];
    var date = available[general.formatSencastDay(currentDate)];
    var image = date.images.filter((i) => i.percent === date.max_percent)[0];
    var graph = {
      satellite_timeseries: { available, reference, csv, lake: overallLake },
    };
    return { available, image, includeDates, graph };
  }
};

const measurementsMetadata = (parameters, unit) => {
  return {};
};

const meteoMetadata = (parameters, unit) => {
  return {};
};

// Initial time when none is set yet: now if the data reaches past now
// (forecast), otherwise the last frame; kept inside the requested period.
const defaultDatetime = (start, end, length, period) => {
  var datetime = end;
  const now = new Date();
  if (end > now && length > 1) {
    const timestep = frameTimestep(start, end, length);
    const index = Math.ceil((now - start) / timestep);
    datetime = new Date(start.getTime() + index * timestep);
  }
  if (period) {
    const t = Math.min(
      Math.max(datetime.getTime(), period[0].getTime()),
      period[1].getTime(),
    );
    datetime = new Date(t);
  }
  return datetime;
};

export const downloadData = async (
  add,
  layers,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  const functions = {
    threed: threedDownload,
    twod: twodDownload,
    satellite: satelliteDownload,
    measurements: measurementsDownload,
    meteo: meteoDownload,
  };
  var data;
  for (let layer of layers) {
    if (add.includes(layer.id)) {
      let out = await functions[layer.type](
        layer,
        updates,
        period,
        datetime,
        depth,
        mapId,
        initial,
      );
      if (out) {
        ({ data, updates, period, datetime, depth } = out);
        if (data) {
          layer["sources"][layer["source"]]["data"] = data;
        }
      } else {
        return false;
      }
    }
  }
  if (layers.filter((l) => l.active && l.playControls).length > 0) {
    var dataStore = {};
    var ranges = {};
    for (let layer of layers.filter((l) => l.active && l.playControls)) {
      const layerData = layer.sources[layer.source].data[layer.parameter];
      dataStore[layer.id] = layerData.data;
      ranges[layer.id] = [layerData.start.getTime(), layerData.end.getTime()];
    }
    // The slider spans only the times some layer has data for, within the
    // requested period. Times between layers' ranges are still possible and
    // are handled per layer (see setPlayDatetime).
    const spans = Object.values(ranges);
    var sliderPeriod = [
      Math.max(period[0].getTime(), Math.min(...spans.map((r) => r[0]))),
      Math.min(period[1].getTime(), Math.max(...spans.map((r) => r[1]))),
    ];
    if (!(sliderPeriod[0] < sliderPeriod[1])) {
      sliderPeriod = [period[0].getTime(), period[1].getTime()];
    }
    datetime = new Date(
      Math.min(Math.max(datetime.getTime(), sliderPeriod[0]), sliderPeriod[1]),
    );
    updates.push({
      event: "addPlay",
      options: {
        data: dataStore,
        period: sliderPeriod,
        datetime: datetime.getTime(),
        timestep: 1800000,
        ranges,
      },
    });
  }
  return { layers, updates, period, datetime, depth };
};

const threedDownload = async (
  layer,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  const source = layer.sources[layer.source];
  if (period === false) {
    period = [
      new Date(source.metadata.end_date.getTime() - 5 * 24 * 60 * 60 * 1000),
      source.metadata.end_date,
    ];
  }
  if (depth === false) {
    try {
      const default_depth = "default_depth" in layer ? layer.default_depth : 1;
      depth = general.closestValue(
        default_depth,
        layer.sources[layer.source].metadata.depth,
      );
    } catch (e) {
      console.error(e);
      depth = 0;
    }
  }
  const data = await download3DMap(
    source.model.toLowerCase(),
    source.key,
    period[0],
    period[1],
    depth,
    ["geometry", layer.parameter],
    source.metadata.height,
    initial,
  );
  if (data) {
    layer.displayOptions.unit = layer.unit;
    layer.displayOptions.min = data[layer.parameter].min;
    layer.displayOptions.max = data[layer.parameter].max;
    layer.displayOptions.dataMin = data[layer.parameter].min;
    layer.displayOptions.dataMax = data[layer.parameter].max;
    var index;
    const { start, end } = data[layer.parameter];
    const length = data[layer.parameter].data.length;
    if (datetime === false) {
      datetime = defaultDatetime(start, end, length, period);
    }
    index = nearestFrame(datetime, start, end, length);
    // Drawn hidden if the time is outside this layer's data.
    const empty = isOutOfRange(datetime, start, end);
    const plotTypes = ["raster", "streamlines", "direction"].filter(
      (p) => p in layer.displayOptions && layer.displayOptions[p],
    );
    for (let plotType of plotTypes) {
      updates.push({
        event: "addLayer",
        type: plotType,
        id: layer.id,
        options: {
          data: data[layer.parameter].data[index],
          geometry: data.geometry,
          empty,
          displayOptions: layer.displayOptions,
        },
      });
    }
    if (layer.display === "current") {
      updates.push({
        event: "addLayer",
        type: "vector",
        id: layer.id,
        options: {
          id: mapId,
          data: data[layer.parameter].data[index],
          fullData: data[layer.parameter].data,
          datetime: datetime.getTime(),
          times: data[layer.parameter].time.map((t) => t.getTime()),
          geometry: data.geometry,
          empty,
          displayOptions: layer.displayOptions,
        },
      });
    }
    return { data, updates, period, datetime, depth };
  } else {
    return false;
  }
};

const twodDownload = async (
  layer,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  const source = layer.sources[layer.source];
  if (period === false) {
    period = [
      new Date(source.metadata.end_date.getTime() - 5 * 24 * 60 * 60 * 1000),
      source.metadata.end_date,
    ];
  }
  const data = await download2DMap(
    source.model.toLowerCase(),
    source.key,
    period[0],
    period[1],
    ["geometry", layer.parameter],
    source.metadata.height,
    initial,
  );
  if (data) {
    layer.displayOptions.unit = layer.unit;
    layer.displayOptions.min = data[layer.parameter].min;
    layer.displayOptions.max = data[layer.parameter].max;
    layer.displayOptions.dataMin = data[layer.parameter].min;
    layer.displayOptions.dataMax = data[layer.parameter].max;
    var index;
    const { start, end } = data[layer.parameter];
    const length = data[layer.parameter].data.length;
    if (datetime === false) {
      datetime = defaultDatetime(start, end, length, period);
    }
    index = nearestFrame(datetime, start, end, length);
    // Drawn hidden if the time is outside this layer's data.
    const empty = isOutOfRange(datetime, start, end);
    const plotTypes = ["raster", "streamlines", "direction"].filter(
      (p) => p in layer.displayOptions && layer.displayOptions[p],
    );
    for (let plotType of plotTypes) {
      updates.push({
        event: "addLayer",
        type: plotType,
        id: layer.id,
        options: {
          data: data[layer.parameter].data[index],
          geometry: data.geometry,
          empty,
          displayOptions: layer.displayOptions,
        },
      });
    }
    return { data, updates, period, datetime, depth };
  } else {
    return false;
  }
};

const meteoDownload = async (
  layer,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  const source = layer.sources[layer.source];
  if (period === false) {
    // Whole hours, so slider steps line up with the hourly data.
    const hour = 60 * 60 * 1000;
    period = [
      new Date(Math.floor((Date.now() - 24 * hour) / hour) * hour),
      new Date(
        Math.ceil((Date.now() + source.forecast * 24 * hour) / hour) * hour,
      ),
    ];
  }
  const data = await downloadMeteo(
    source.model.toLowerCase(),
    source.bounds,
    period[0],
    period[1],
    ["geometry", layer.parameter],
  );
  if (data) {
    layer.displayOptions.unit = layer.unit;
    layer.displayOptions.min = data[layer.parameter].min;
    layer.displayOptions.max = data[layer.parameter].max;
    layer.displayOptions.dataMin = data[layer.parameter].min;
    layer.displayOptions.dataMax = data[layer.parameter].max;
    var index;
    const { start, end } = data[layer.parameter];
    const length = data[layer.parameter].data.length;
    if (datetime === false) {
      datetime = defaultDatetime(start, end, length, period);
    }
    index = nearestFrame(datetime, start, end, length);
    // Drawn hidden if the time is outside this layer's data.
    const empty = isOutOfRange(datetime, start, end);
    const plotTypes = ["raster", "streamlines", "direction"].filter(
      (p) => p in layer.displayOptions && layer.displayOptions[p],
    );
    for (let plotType of plotTypes) {
      updates.push({
        event: "addLayer",
        type: plotType,
        id: layer.id,
        options: {
          data: data[layer.parameter].data[index],
          geometry: data.geometry,
          empty,
          displayOptions: layer.displayOptions,
        },
      });
    }
    if (layer.display === "current") {
      updates.push({
        event: "addLayer",
        type: "vector",
        id: layer.id,
        options: {
          noParticles: true,
          data: data[layer.parameter].data[index],
          geometry: data.geometry,
          empty,
          displayOptions: layer.displayOptions,
        },
      });
    }
    return { data, updates, period, datetime, depth };
  } else {
    return false;
  }
};

const satelliteDownload = async (
  layer,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  layer.displayOptions["unit"] = layer.unit;
  updates.push({
    event: "addLayer",
    type: "tiff",
    id: "satellite_" + layer.parameter,
    options: {
      url: layer.sources[layer.source].metadata.image.url,
      time: layer.sources[layer.source].metadata.image.time,
      displayOptions: layer.displayOptions,
    },
  });
  return { data: false, updates, period, datetime, depth };
};

const measurementsDownload = async (
  layer,
  updates,
  period,
  datetime,
  depth,
  mapId,
  initial,
) => {
  var { data } = await axios.get(
    layer.sources[layer.source].url + general.hour(),
  );
  const now = new Date();
  const minDate = new Date(now.getTime() - 48 * 60 * 60 * 1000);
  for (let i = 0; i < data.features.length; i++) {
    let time = new Date(data.features[i].properties.last_time * 1000);
    if (
      data.features[i].properties.lake === layer.sources[layer.source].key &&
      time > minDate
    ) {
      data.features[i].properties.permenant = true;
      data.features[i].properties.recent = true;
    } else if (time > minDate) {
      data.features[i].properties.permenant = false;
      data.features[i].properties.recent = true;
    } else {
      data.features[i].properties.permenant = false;
      data.features[i].properties.recent = false;
    }
  }
  updates.push({
    event: "addLayer",
    type: "points",
    id: "current_temperature",
    options: {
      data: data,
      displayOptions: layer.displayOptions,
      unit: "°C",
      lake: layer.sources[layer.source].key,
    },
  });
  return { data: false, updates, period, datetime, depth };
};

export const getProfileAlplakesHydrodynamic = async (
  api,
  model,
  lake,
  period,
  latlng,
) => {
  const url = `${api}/simulations/depthtime/${model}/${lake}/${general.formatAPIDate(
    period[0],
  )}0000/${general.formatAPIDate(period[1])}2359/${latlng.lat}/${latlng.lng}`;
  try {
    const { data } = await axios.get(url);
    if (data.distance > 500) {
      return false;
    }
    return data;
  } catch (e) {
    console.error(e);
    return false;
  }
};

export const getWaveTimeseriesAlplakes = async (
  api,
  model,
  lake,
  period,
  latlng,
) => {
  const url = `${api}/simulations/2d/point/${model}/${lake}/${general.formatAPIDatetime(
    period[0],
  )}/${general.formatAPIDatetime(
    period[1],
  )}/${latlng.lat}/${latlng.lng}?variables=significant_wave_height&variables=mean_wave_period&variables=wave_direction`;
  try {
    const { data } = await axios.get(url);
    return data;
  } catch (e) {
    console.error(e);
    return false;
  }
};

export const getTransectAlplakesHydrodynamic = async (
  api,
  model,
  lake,
  period,
  latlng,
) => {
  latlng.pop();
  const url = `${api}/simulations/transect/${model}/${lake}/${general.formatAPIDatetime(
    period[0],
  )}/${general.formatAPIDatetime(period[1])}/${latlng
    .map((l) => l.lat)
    .join(",")}/${latlng.map((l) => l.lng).join(",")}?variables=temperature`;
  try {
    const { data } = await axios.get(url);
    return data;
  } catch (e) {
    console.error(e);
    return false;
  }
};

export const download1DLinegraph = async (
  model,
  lake,
  start,
  end,
  depth,
  parameter,
  bucket = false,
) => {
  const parameters = Array.isArray(parameter) ? parameter : [parameter];
  const query = parameters.map((p) => `variables=${p}`).join("&");
  const apiUrl = `${
    CONFIG.alplakes_api
  }/simulations/1d/point/${model}/${lake}/${general.formatAPIDatetime(
    start,
  )}/${general.formatAPIDatetime(end)}/${depth}?${query}`;
  const bucketUrl = `${
    CONFIG.alplakes_bucket
  }/simulations/${model}/cache/${lake}/linegraph_${parameters[0]}.json${general.hour()}`;
  const urls = bucket ? [[bucketUrl, apiUrl]] : [[apiUrl]];
  const response = await fetchDataParallel(urls);
  return response[0];
};

export const downloadPastYear = async (
  model,
  lake,
  parameter,
  bucket = false,
) => {
  var { start_date, end_date } = await downloadModelMetadata(model, lake);
  var start = new Date(end_date.getTime() - 365 * 24 * 60 * 60 * 1000);
  const apiUrl = `${
    CONFIG.alplakes_api
  }/simulations/1d/depthtime/${model}/${lake}/${general.formatAPIDatetime(
    start,
  )}/${general.formatAPIDatetime(end_date)}?variables=${parameter}`;
  const bucketUrl = `${
    CONFIG.alplakes_bucket
  }/simulations/${model}/cache/${lake}/heatmap_${parameter}.json.gz?timestamp=${general.hour()}`;
  const urls = bucket ? [[bucketUrl, apiUrl]] : [[apiUrl]];
  const response = await fetchDataParallel(urls);
  const data = response[0];
  var x = data.time.map((t) => new Date(t));
  var y = data.depth["data"];
  var z = data["variables"][parameter]["data"];
  return { data: { x, y, z }, start_date, end_date, start, end: end_date };
};

export const download1DHeatmap = async (model, lake, parameter, start, end) => {
  const apiUrl = `${
    CONFIG.alplakes_api
  }/simulations/1d/depthtime/${model}/${lake}/${general.formatAPIDatetime(
    start,
  )}/${general.formatAPIDatetime(end)}?variables=${parameter}`;
  const response = await fetchDataParallel([[apiUrl]]);
  const data = response[0];
  if (data) {
    var x = data.time.map((t) => new Date(t));
    var y = data.depth["data"];
    var z = data["variables"][parameter]["data"];
    return { x, y, z };
  } else {
    return false;
  }
};

export const downloadDoy = async (
  model,
  lake,
  depth,
  parameter,
  bucket = false,
) => {
  const start = new Date(new Date().getFullYear(), 0, 1, 0, 0);
  const end = new Date();
  end.setDate(end.getDate() + 5);
  const apiUrl = `${CONFIG.alplakes_api}/simulations/1d/doy/${model}/${lake}/${parameter}/${depth}`;
  const bucketUrl = `${CONFIG.alplakes_bucket}/simulations/${model}/cache/${lake}/doy_${parameter}.json`;
  const apiCurrent = `${
    CONFIG.alplakes_api
  }/simulations/1d/point/${model}/${lake}/${general.formatAPIDatetime(
    start,
  )}/${general.formatAPIDatetime(
    end,
  )}/${depth}?variables=${parameter}&resample=daily`;
  const bucketCurrent = `${
    CONFIG.alplakes_bucket
  }/simulations/${model}/cache/${lake}/doy_currentyear.json?timestamp=${general.hour()}`;
  const urls = bucket
    ? [
        [bucketUrl, apiUrl],
        [bucketCurrent, apiCurrent],
      ]
    : [[apiUrl], [apiCurrent]];
  const response = await fetchDataParallel(urls);
  const data = response[0];
  const current = response[1];

  const x = general.getDoyArray();
  var display = [];
  var min_year = false;
  var max_year = false;
  if ("start_time" in data) {
    min_year = new Date(data["start_time"]).getFullYear();
  }
  if ("end_time" in data) {
    max_year = new Date(data["end_time"]).getFullYear();
  }
  if (data && "min" in data["variables"])
    display.push({
      x,
      y: general.removeLeap(data["variables"].min["data"]),
      name: false,
      lineColor: "lightgrey",
      tooltip: "Min",
    });
  if (data && "max" in data["variables"])
    display.push({
      x,
      y: general.removeLeap(data["variables"].max["data"]),
      name: false,
      lineColor: "lightgrey",
      tooltip: "Max",
    });
  if (data && "perc5" in data["variables"] && "perc95" in data["variables"]) {
    display.push({
      confidenceAxis: "y",
      upper: general.removeLeap(data["variables"].perc95["data"]),
      lower: general.removeLeap(data["variables"].perc5["data"]),
      x,
      y: general.removeLeap(data["variables"].mean["data"]),
      lineColor: "grey",
      name: false,
    });
  }
  if (data && "perc25" in data["variables"] && "perc75" in data["variables"]) {
    display.push({
      confidenceAxis: "y",
      upper: general.removeLeap(data["variables"].perc75["data"]),
      lower: general.removeLeap(data["variables"].perc25["data"]),
      x,
      y: general.removeLeap(data["variables"].mean["data"]),
      lineColor: "grey",
      name: false,
    });
  }
  if (data && "lastyear" in data["variables"]) {
    display.push({
      x,
      y: general.removeLeap(data["variables"].lastyear["data"]),
      name: false,
      lineColor: "#ffc045",
      tooltip: new Date().getFullYear() - 1,
    });
  }
  if (current) {
    var xx = current.time.map((t) => new Date(t));
    var yy = current["variables"][parameter]["data"];
    display.push({
      x: xx,
      y: yy,
      name: false,
      lineColor: "#ff7d45",
      lineWeight: 2,
      tooltip: new Date().getFullYear(),
    });
  }
  return {
    min_year,
    max_year,
    data: display,
  };
};

export const downloadClimate = async (lake) => {
  const url = `${CONFIG.alplakes_bucket}/simulations/simstrat/ch2018/${lake}.json`;
  const response = await fetchDataParallel([[url]]);
  const data = response[0];
  const surface = [
    {
      x: data["yearly"]["surface"]["RCP26"]["x"],
      y: data["yearly"]["surface"]["RCP26"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["surface"]["RCP26"]["y_max"],
      lower: data["yearly"]["surface"]["RCP26"]["y_min"],
      name: false,
      lineColor: "green",
      tooltip: "RCP26",
    },
    {
      x: data["yearly"]["surface"]["RCP45"]["x"],
      y: data["yearly"]["surface"]["RCP45"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["surface"]["RCP45"]["y_max"],
      lower: data["yearly"]["surface"]["RCP45"]["y_min"],
      name: false,
      lineColor: "orange",
      tooltip: "RCP45",
    },
    {
      x: data["yearly"]["surface"]["RCP85"]["x"],
      y: data["yearly"]["surface"]["RCP85"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["surface"]["RCP85"]["y_max"],
      lower: data["yearly"]["surface"]["RCP85"]["y_min"],
      name: false,
      lineColor: "red",
      tooltip: "RCP85",
    },
  ];
  const bottom = [
    {
      x: data["yearly"]["bottom"]["RCP26"]["x"],
      y: data["yearly"]["bottom"]["RCP26"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["bottom"]["RCP26"]["y_max"],
      lower: data["yearly"]["bottom"]["RCP26"]["y_min"],
      name: false,
      lineColor: "green",
      tooltip: "RCP26",
    },
    {
      x: data["yearly"]["bottom"]["RCP45"]["x"],
      y: data["yearly"]["bottom"]["RCP45"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["bottom"]["RCP45"]["y_max"],
      lower: data["yearly"]["bottom"]["RCP45"]["y_min"],
      name: false,
      lineColor: "orange",
      tooltip: "RCP45",
    },
    {
      x: data["yearly"]["bottom"]["RCP85"]["x"],
      y: data["yearly"]["bottom"]["RCP85"]["y_ave"],
      confidenceAxis: "y",
      upper: data["yearly"]["bottom"]["RCP85"]["y_max"],
      lower: data["yearly"]["bottom"]["RCP85"]["y_min"],
      name: false,
      lineColor: "red",
      tooltip: "RCP85",
    },
  ];
  return { surface, bottom };
};

export const downloadPhosphorus = async (lake, dark, language) => {
  const url = `${CONFIG.alplakes_bucket}/static/website/phosphorus.json`;
  const response = await fetchDataParallel([[url]]);
  const out = response[0];
  const data = [];
  const dates = out.year.map((y) => new Date(y, 0, 1));
  var yMax = 600;
  var xMin = new Date(1950, 0, 1);
  var xMax = new Date();
  var info = false;
  var color = false;
  const band = {
    x: dates,
    y: Array(dates.length).fill(null),
    name: false,
    lineColor: "green",
    confidenceAxis: "y",
    rank: 2,
  };
  for (const key in out.lakes) {
    let dict = {
      x: dates,
      y: out.lakes[key]["data"],
      name: false,
      lineWeight: 1,
      lineColor: dark ? "#434343" : "#ddd",
      rank: 1,
      tooltip: out.lakes[key].name[language],
      hoverColor: dark ? "#ddd" : "#434343",
    };

    if (lake === key) {
      info = out.lakes[key];
      dict["lineWeight"] = 2;
      dict["lineColor"] = "red";
      dict["hoverColor"] = "red";
      dict["rank"] = 3;
      const lastIndex = out.lakes[key]["data"].reduce(
        (lastIdx, item, idx) =>
          item !== null && item !== undefined ? idx : lastIdx,
        -1,
      );
      info["current"] = {
        value: out.lakes[key]["data"][lastIndex],
        year: out.year[lastIndex],
      };

      yMax = Math.max(...out.lakes[key]["data"]);
      const filtered = dates.filter(
        (v, i) => out.lakes[key]["data"][i] !== null,
      );
      xMin = new Date(Math.min(...filtered));
      xMax = new Date(Math.max(...filtered));
      if (out.lakes[lake].target.range !== null) {
        band["upper"] = Array(dates.length).fill(
          out.lakes[lake].target.range[1],
        );
        band["lower"] = Array(dates.length).fill(
          out.lakes[lake].target.range[0],
        );
        data.push(band);
        if (out.lakes[lake].target.range[0] === 0) {
          info["targetString"] = "< " + out.lakes[lake].target.range[1];
          if (info.current.value < out.lakes[lake].target.range[1]) {
            color = "green";
          } else {
            color = "red";
          }
        } else {
          info["targetString"] = out.lakes[lake].target.range.join(" - ");
          if (
            info.current.value <= out.lakes[lake].target.range[1] &&
            info.current.value >= out.lakes[lake].target.range[0]
          ) {
            color = "green";
          } else {
            color = "red";
          }
        }
      } else {
        info["targetString"] = "NA";
      }
    }
    data.push(dict);
  }
  info["color"] = color;
  data.sort((a, b) => a.rank - b.rank);
  return { data, yMax, xMin, xMax, info };
};

export const downloadModelMetadata = async (model, lake) => {
  var urls;
  if (model === "simstrat") {
    urls = [
      [
        `${
          CONFIG.alplakes_bucket
        }/simulations/${model}/cache/${lake}/metadata.json${general.hour()}`,
        `${CONFIG.alplakes_api}/simulations/1d/metadata/${model}/${lake}`,
      ],
    ];
  } else if (["delft3d-flow", "mitgcm"].includes(model)) {
    urls = [
      [
        `${
          CONFIG.alplakes_bucket
        }/simulations/${model}/cache/${lake}/metadata.json${general.hour()}`,
        `${CONFIG.alplakes_api}/simulations/metadata/${model}/${lake}`,
      ],
    ];
  } else {
    console.error("Model not recognised.");
    return false;
  }
  const response = await fetchDataParallel(urls);
  const metadata = response[0];
  metadata.start_date = general.stringToDate(metadata.start_date + " 00:00");
  metadata.end_date = general.stringToDate(metadata.end_date + " 22:00");
  return metadata;
};

export const download2DMetadata = async (model, lake) => {
  const urls = [
    [
      `${
        CONFIG.alplakes_bucket
      }/simulations/${model}/cache/${lake}/metadata.json${general.hour()}`,
      `${CONFIG.alplakes_api}/simulations/2d/metadata/${model}/${lake}`,
    ],
  ];
  const response = await fetchDataParallel(urls);
  const metadata = response[0];
  metadata.start_date = general.stringToDate(metadata.start_date + " 00:00");
  metadata.end_date = new Date(
    general.stringToDate(metadata.end_date + " 00:00").getTime() -
      60 * 60 * 1000,
  );
  return metadata;
}

export const downloadExternalForecast = async (path) => {
  const response = await fetchDataParallel([
    [`${CONFIG.alplakes_bucket}/${path}${general.hour()}`],
  ]);
  return response[0];
};

export const download3DMap = async (
  model,
  lake,
  start,
  end,
  depth,
  parameters,
  height,
  bucket = false,
) => {
  var response = false;
  var urls = parameters.map((p) => {
    let api_url = `${
      CONFIG.alplakes_api
    }/simulations/layer_alplakes/${model}/${lake}/${p}/${general.formatAPIDatetime(
      start,
    )}/${general.formatAPIDatetime(end)}/${depth}`;
    let bucket_url = `${
      CONFIG.alplakes_bucket
    }/simulations/${model}/cache/${lake}/${p}.txt.gz${general.hour()}`;
    if (bucket) {
      return [bucket_url, api_url];
    }
    return [api_url];
  });
  response = await fetchDataParallel(urls);
  const data = {};
  for (let i = 0; i < parameters.length; i++) {
    try {
      data[parameters[i]] = process3dData(response[i], parameters[i], height);
    } catch (e) {
      return false;
    }
  }
  return data;
};

export const download2DMap = async (
  model,
  lake,
  start,
  end,
  parameters,
  height,
  bucket = false,
) => {
  var urls = parameters.map((p) => {
    let api_url = `${
      CONFIG.alplakes_api
    }/simulations/2d/layer_alplakes/${model}/${lake}/${p}/${general.formatAPIDatetime(
      start,
    )}/${general.formatAPIDatetime(end)}`;
    let bucket_url = `${
      CONFIG.alplakes_bucket
    }/simulations/${model}/cache/${lake}/${p}.txt.gz${general.hour()}`;
    if (bucket) {
      return [bucket_url, api_url];
    }
    return [api_url];
  });
  const response = await fetchDataParallel(urls);
  const data = {};
  for (let i = 0; i < parameters.length; i++) {
    try {
      data[parameters[i]] = process3dData(response[i], parameters[i], height);
    } catch (e) {
      return false;
    }
  }
  return data;
};

const process3dData = (data, parameter, height) => {
  if (parameter === "geometry") {
    return data.split("\n").map((g) => g.split(",").map((s) => parseFloat(s)));
  } else {
    var timeArr = [];
    var dataArr = [];
    data = data.split("\n").map((g) => g.split(",").map((s) => parseFloat(s)));
    var bounds = { min: [], max: [] };
    for (let i = 0; i < Math.floor(data.length / (height + 1)); i++) {
      timeArr.push(
        general.parseAlplakesDate(String(data[i * (height + 1)][0])),
      );
      var slice = data.slice(i * (height + 1) + 1, (i + 1) * (height + 1));
      dataArr.push(slice);
      var slice_flat = slice.flat();
      if (parameter === "velocity") {
        slice_flat = slice_flat.map((d) => Math.abs(d));
      }
      bounds.min.push(d3.min(slice_flat));
      bounds.max.push(d3.max(slice_flat));
    }
    return {
      min: d3.min(bounds.min),
      max: d3.max(bounds.max),
      start: d3.min(timeArr),
      end: d3.max(timeArr),
      time: timeArr,
      data: dataArr,
    };
  }
};

const downloadMeteo = async (model, bounds, start, end, parameters) => {
  var response = false;
  const model_type = model.split("_");
  var urls = parameters.map((p) => {
    "/meteoswiss/icon/layer/alplakes/{variable}/{start}/{end}/{ll_lat}/{ll_lng}/{ur_lat}/{ur_lng}";
    let api_url = `${
      CONFIG.alplakes_api
    }/${model_type[0]}/${model_type[1]}/layer/alplakes/${p}/${general.formatAPIDate(
      start,
    )}/${general.formatAPIDate(end)}/${bounds[0][0]}/${bounds[0][1]}/${bounds[1][0]}/${bounds[1][1]}`;
    return [api_url];
  });
  response = await fetchDataParallel(urls);
  const data = {};
  for (let i = 0; i < parameters.length; i++) {
    try {
      data[parameters[i]] = processMeteoData(response[i], parameters[i]);
    } catch (e) {
      return false;
    }
  }
  return data;
};

const processMeteoData = (data, parameter) => {
  if (parameter === "geometry") {
    return data.split("\n").map((g) => g.split(",").map((s) => parseFloat(s)));
  } else {
    var timeArr = [];
    var dataArr = [];
    data = data.split("\n").map((g) => g.split(",").map((s) => parseFloat(s)));
    var bounds = { min: [], max: [] };
    const height = data.slice(1).findIndex(row => row.length === 1);
    for (let i = 0; i < Math.floor(data.length / (height + 1)); i++) {
      timeArr.push(
        general.parseAlplakesDate(String(data[i * (height + 1)][0])),
      );
      var slice = data.slice(i * (height + 1) + 1, (i + 1) * (height + 1));
      dataArr.push(slice);
      var slice_flat = slice.flat();
      if (parameter === "velocity") {
        slice_flat = slice_flat.map((d) => Math.abs(d));
      }
      bounds.min.push(d3.min(slice_flat));
      bounds.max.push(d3.max(slice_flat));
    }
    return {
      min: d3.min(bounds.min),
      max: d3.max(bounds.max),
      start: d3.min(timeArr),
      end: d3.max(timeArr),
      time: timeArr,
      data: dataArr,
    };
  }
};

const arrayBufferToString = (arrayBuffer) => {
  const decoder = new TextDecoder("utf-8");
  return decoder.decode(arrayBuffer);
};

const fetchDataParallel = async (urls) => {
  const fetchData = async (url) => {
    for (let i = 0; i < url.length; i++) {
      try {
        const response = await axios.get(
          url[i],
          url[i].includes(".gz")
            ? {
                responseType: "arraybuffer",
              }
            : {},
        );
        response["url"] = url[i];
        return response;
      } catch (error) {
        console.error(error);
      }
    }
    return false;
  };
  const requests = urls.map((url) => {
    return fetchData(url);
  });
  const responses = await Promise.all(requests);
  return responses.map((response) => {
    if (response) {
      if (response.url.includes(".gz")) {
        try {
          const decompressedData = pako.ungzip(response.data, { to: "string" });
          if (response.url.includes(".json")) {
            return JSON.parse(decompressedData);
          } else {
            return decompressedData;
          }
        } catch (error) {
          try {
            return arrayBufferToString(response.data);
          } catch (error) {
            return false;
          }
        }
      } else if (response.url.includes(".txt")) {
        return arrayBufferToString(response.data);
      } else {
        return response.data;
      }
    } else {
      return false;
    }
  });
};

export const downloadSwot = async (lake) => {
  const url = `${CONFIG.alplakes_bucket}/swot/${lake}.json${general.hour()}`;
  const response = await fetchDataParallel([[url]]);
  return response[0];
};
