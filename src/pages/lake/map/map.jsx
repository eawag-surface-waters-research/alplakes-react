import React, { Component } from "react";
import { NavLink } from "react-router-dom";
import { Helmet } from "react-helmet";
import axios from "axios";
import NavBar from "../../../components/navbar/navbar";
import CONFIG from "../../../config.json";
import {
  downloadData,
  collectMetadata,
  getProfileAlplakesHydrodynamic,
  getTransectAlplakesHydrodynamic,
  getWaveTimeseriesAlplakes,
} from "../functions/download";
import "./map.css";
import Basemap from "../../../components/leaflet/basemap";
import back from "../../../img/back.png";
import logo from "../../../img/logo.png";
import Sidebar from "./sidebar";
import Loading from "../../../components/loading/loading";
import NotFound from "../components/notfound";
import Translations from "../../../translations.json";

class Map extends Component {
  state = {
    id: "",
    layers: [],
    name: false,
    error: false,
    updates: [],
    period: false,
    datetime: false,
    depth: false,
    selection: false,
    sidebar: false,
    graphSelection: false,
    graphHide: window.innerWidth > 500 ? false : true,
    graphFull: false,
    mapId: "map_" + Math.round(Math.random() * 100000),
    disable_measurements: true,
    measurements: false,
    satelliteTimeseriesModal: false,
    satelliteTimeseriesCount: 1,
    nearbyLakes: false,
    addLayersModal: false,
    initialLoadDone: false,
  };

  // Cache of layer id lists for other lakes, keyed by lake key (promises)
  lakeLayerIds = {};

  // Latest slider time reported by the Basemap (on slider moves, during
  // play, and whenever play controls are (re)added). Kept outside state so the
  // play loop (which reports every 500 ms) does not re-render the page.
  liveDatetime = null;

  setDatetime = (datetime) => {
    this.liveDatetime = new Date(datetime);
  };

  // Clip the requested period to the layer's own data range so graph
  // requests never ask for dates the model does not have. If they don't
  // overlap, send the period unchanged and let the API report no data.
  layerPeriod = (layer, period) => {
    try {
      const data = layer.sources[layer.source].data[layer.parameter];
      const start = Math.max(period[0].getTime(), data.start.getTime());
      const end = Math.min(period[1].getTime(), data.end.getTime());
      if (!(start < end)) return period;
      return [new Date(start), new Date(end)];
    } catch (e) {
      return period;
    }
  };

  layersUrl = (key) =>
    CONFIG.alplakes_bucket +
    `/static/website/metadata/${CONFIG.branch}/${key}_layers.json?timestamp=${
      Math.round((new Date().getTime() + 1800000) / 3600000) * 3600 - 3600
    }`;

  loadNearbyLakes = async (id) => {
    try {
      const base = `${CONFIG.alplakes_bucket}/static/website/metadata/${CONFIG.branch}`;
      const [{ data: list }, { data: geometry }] = await Promise.all([
        axios.get(`${base}/list.json`),
        axios.get(`${base}/lakes.geojson`),
      ]);
      const polygons = {};
      for (const feature of geometry.features) {
        polygons[feature.properties.key] = feature.geometry;
      }
      const nearbyLakes = list
        .filter((lake) => lake.key !== id)
        .map((lake) => ({
          key: lake.key,
          name: lake.name,
          latitude: lake.latitude,
          longitude: lake.longitude,
          geometry: polygons[lake.key] || false,
        }));
      this.setState({ nearbyLakes });
    } catch (e) {
      console.error("Failed to load nearby lakes", e);
    }
  };

  fetchLakeLayerIds = (key) => {
    if (!(key in this.lakeLayerIds)) {
      this.lakeLayerIds[key] = axios
        .get(this.layersUrl(key))
        .then(({ data }) => data.layers.map((l) => l.id))
        .catch((e) => {
          console.error(`Failed to load layers for ${key}`, e);
          delete this.lakeLayerIds[key];
          return false;
        });
    }
    return this.lakeLayerIds[key];
  };

  getLakeAvailability = async (key) => {
    const ids = await this.fetchLakeLayerIds(key);
    if (!ids) return false;
    const active = this.state.layers.filter((l) => l.active);
    return {
      active: active.length,
      available: active.filter((l) => ids.includes(l.id)).map((l) => l.id),
    };
  };

  goToLake = async (key) => {
    const availability = await this.getLakeAvailability(key);
    var layers;
    if (availability) {
      layers = availability.available;
    } else {
      // Availability unknown: pass everything, the target map drops what it lacks
      layers = this.state.layers.filter((l) => l.active).map((l) => l.id);
    }
    const params = new URLSearchParams();
    if (layers.length > 0) params.set("layers", layers.join(","));
    const iframe = new URLSearchParams(window.location.search).get("iframe");
    if (iframe) params.set("iframe", iframe);
    const query = params.toString();
    window.location.assign(`/map/${key}${query ? `?${query}` : ""}`);
  };

  loading = (text) => {
    const { mapId } = this.state;
    document.getElementById(`map_loading_${mapId}`).style.display = "flex";
    document.getElementById(`map_loading_text_${mapId}`).innerHTML = text;
  };

  loaded = () => {
    const { mapId } = this.state;
    document.getElementById(`map_loading_${mapId}`).style.display = "none";
  };

  updated = () => {
    this.setState({ updates: [] });
  };

  setSelection = (selection) => {
    if (this.state.selection === selection && window.innerWidth <= 500) {
      this.setState({ selection: false });
    } else {
      this.setState({ selection });
    }
  };

  closeSelection = () => {
    this.setState({ selection: false });
  };

  toggleGraphHide = () => {
    this.setState({ graphHide: !this.state.graphHide, graphFull: false });
  };

  toggleGraphFull = () => {
    this.setState({ graphFull: !this.state.graphFull });
  };

  toggleSidebar = () => {
    this.setState({ sidebar: !this.state.sidebar });
  };

  toggleAddLayersModal = () => {
    this.setState({ addLayersModal: !this.state.addLayersModal });
  };

  selectMapGraph = (graphSelection) => {
    this.setState({ graphSelection });
  };

  getTransect = async (latlng, id) => {
    var { language } = this.props;
    var { period, layers } = this.state;
    var layer = layers.find((l) => l.id === id);
    var source = layer.sources[layer.source];
    this.loading(Translations.downloadingData[language]);
    var data = await getTransectAlplakesHydrodynamic(
      CONFIG.alplakes_api,
      source.model,
      source.key,
      this.layerPeriod(layer, period),
      latlng,
    );
    if (data) {
      layer.graph = { ...layer.graph, transect_plot: data };
      var graphSelection = { id: layer.id, type: "transect_plot" };
      this.setState({ layers, graphSelection, graphHide: false });
    } else {
      window.alert(Translations.serverAlert[this.props.language]);
    }
    this.loaded();
  };

  getProfile = async (latlng, id) => {
    var { language } = this.props;
    var { period, layers } = this.state;
    var layer = layers.find((l) => l.id === id);
    var source = layer.sources[layer.source];
    this.loading(Translations.downloadingData[language]);
    var data = await getProfileAlplakesHydrodynamic(
      CONFIG.alplakes_api,
      source.model,
      source.key,
      this.layerPeriod(layer, period),
      latlng,
    );
    this.loaded();
    if (data) {
      layer.graph = { ...layer.graph, profile_plot: data };
      var graphSelection = { id: layer.id, type: "profile_plot" };
      this.setState({ layers, graphSelection, graphHide: false });
      return { lat: data.lat, lng: data.lng };
    } else {
      window.alert(Translations.serverAlert[this.props.language]);
    }
  };

  getWaveTimeseries = async (latlng, id) => {
    var { language } = this.props;
    var { period, layers } = this.state;
    var layer = layers.find((l) => l.id === id);
    var source = layer.sources[layer.source];
    this.loading(Translations.downloadingData[language]);
    var data = await getWaveTimeseriesAlplakes(
      CONFIG.alplakes_api,
      source.model,
      source.key,
      this.layerPeriod(layer, period),
      latlng,
    );
    this.loaded();
    if (data) {
      layer.graph = { ...layer.graph, wave_timeseries: data };
      var graphSelection = { id: layer.id, type: "wave_timeseries" };
      this.setState({ layers, graphSelection, graphHide: false });
      return { lat: data.lat, lng: data.lng };
    } else {
      window.alert(Translations.serverAlert[this.props.language]);
    }
  };

  getSatelliteTimeseries = (properties) => {
    this.setState({ satelliteTimeseriesModal: properties });
  };

  closeSatelliteTimeseriesModel = (markerID) => {
    var { updates } = this.state;
    updates.push({ event: "deleteMarker", id: markerID });
    this.setState({ satelliteTimeseriesModal: false });
  };

  fetchWithRetry = async (url, maxRetries = 3) => {
    let lastError;
    const delays = [2000, 5000, 10000, 20000];

    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        const { data } = await axios.get(url);
        return data;
      } catch (error) {
        lastError = error;
        if (attempt < maxRetries - 1) {
          const waitTime = delays[attempt];
          const waitSeconds = waitTime / 1000;
          this.loading(
            `<div>Failed to access data, retrying in ${waitSeconds} seconds...</div>`,
          );
          await new Promise((resolve) => setTimeout(resolve, waitTime));
        }
      }
    }
    throw lastError;
  };

  downloadSatelliteTimeseries = async (
    layer_id,
    satellite,
    parameter,
    lat,
    lng,
    window_radius,
    valid_pixels,
    statistic,
    name,
    color,
    markerID,
  ) => {
    var { language } = this.props;
    var { id, layers, satelliteTimeseriesCount, updates } = this.state;
    this.loading(
      `<div>${Translations.extractingTimeseries[language]}</div><div class="sub">${Translations.calculatingTime[language]}</div>`,
    );
    const options = { label: name, color, markerID, lat, lng };
    updates.push({ event: "updateMarker", options });
    this.setState({ updates });
    const period = 50;
    var dataset = [];
    var layer = layers.find((l) => l.id === layer_id);
    const datelist = Object.keys(
      layer["graph"]["satellite_timeseries"]["available"],
    ).sort();
    const dates = this.getDates(
      new Date(
        datelist[datelist.length - 1].replace(
          /(\d{4})(\d{2})(\d{2})/,
          "$1-$2-$3",
        ),
      ),
      new Date(datelist[0].replace(/(\d{4})(\d{2})(\d{2})/, "$1-$2-$3")),
      period,
    );
    const startTime = Date.now();
    try {
      for (let i = 0; i < dates.length; i++) {
        const endDate = new Date(dates[i]);
        endDate.setDate(endDate.getDate() - (period - 1));
        const url = `${CONFIG.alplakes_api}/remotesensing/timeseries/${id}/${satellite}/${parameter}/${lat}/${lng}/${this.formatToYYYYMMDD(endDate)}/${this.formatToYYYYMMDD(dates[i])}?window=${window_radius}&valid_pixels=${valid_pixels}`;
        var data = await this.fetchWithRetry(url);
        dataset = dataset.concat(data);
        const elapsed = Date.now() - startTime;
        const estimatedTotal = (elapsed / (i + 1)) * dates.length;
        const remaining = estimatedTotal - elapsed;
        const seconds = Math.ceil(remaining / 1000 / 5) * 5;
        if (i > 2) {
          this.loading(
            `<div>${Translations.extractingTimeseries[language]}</div><div class="sub">${seconds} ${Translations.secondsRemaining[language]}</div>`,
          );
        }
      }
      if (!("custom" in layer["graph"]["satellite_timeseries"]))
        layer["graph"]["satellite_timeseries"]["custom"] = [];
      layer["graph"]["satellite_timeseries"]["custom"].push({
        id: markerID,
        name,
        satellite,
        lat,
        lng,
        window_radius,
        valid_pixels,
        statistic,
        color,
        dataset,
      });
      var csv = `Datetime,Mean (${layer.unit}),Median (${layer.unit}),Min (${layer.unit}),Max (${layer.unit}),Count,Std\n`;
      for (let i = 0; i < dataset.length; i++) {
        csv =
          csv +
          `${dataset[i].time},${dataset[i].value.mean},${dataset[i].value.median},${dataset[i].value.min},${dataset[i].value.max},${dataset[i].value.count},${dataset[i].value.std}\n`;
      }
      layer["graph"]["satellite_timeseries"]["csv"][
        `${satellite}_${name.replace(" ", "_")}`
      ] = csv;
      satelliteTimeseriesCount = satelliteTimeseriesCount + 1;
      this.loaded();
      this.setState({ layers, satelliteTimeseriesCount });
    } catch (error) {
      console.error(error);
      this.loaded();
      updates.push({ event: "deleteMarker", id: markerID });
      this.setState({ updates });
    }
  };

  getDates = (startDate, endDate, daysApart = 30) => {
    const dates = [];
    const current = new Date(startDate);
    const end = new Date(endDate);
    while (current >= end) {
      dates.push(new Date(current));
      current.setDate(current.getDate() - daysApart);
    }
    return dates;
  };

  formatToYYYYMMDD = (date) => {
    const d = new Date(date);
    return (
      d.getFullYear() +
      String(d.getMonth() + 1).padStart(2, "0") +
      String(d.getDate()).padStart(2, "0")
    );
  };

  addLayers = async (add, initial) => {
    var { language } = this.props;
    var {
      updates,
      mapId,
      layers,
      period,
      datetime,
      depth,
      selection,
      graphSelection,
    } = this.state;
    for (let layer_id of add) {
      layers.find((l) => l.id === layer_id).active = true;
    }
    this.loading(Translations.collectingMetadata[language]);
    ({ layers, graphSelection } = await collectMetadata(
      layers,
      graphSelection,
    ));
    this.loading(Translations.downloadingData[language]);
    let download = await downloadData(
      add,
      layers,
      updates,
      period,
      this.liveDatetime ?? datetime,
      depth,
      mapId,
      initial,
    );
    if (download) {
      ({ updates, layers, period, datetime, depth } = download);
      let active_layers = layers.filter((l) => l.active);
      if (active_layers.length > 0 && window.innerWidth > 500) {
        selection = add[add.length - 1];
      } else {
        selection = false;
      }
      this.updateLayersInUrl(active_layers);
      this.loaded();
      this.setState({
        layers,
        updates,
        period,
        datetime,
        depth,
        selection,
        graphSelection,
      });
    } else {
      window.alert(Translations.serverAlert[this.props.language]);
      for (let layer_id of add) {
        layers.find((l) => l.id === layer_id).active = false;
      }
      let active_layers = layers.filter((l) => l.active);
      this.updateLayersInUrl(active_layers);
      this.loaded();
      this.setState({
        layers,
        selection: false,
      });
    }
  };

  updateOptions = (id, type, options) => {
    var { layers, updates } = this.state;
    updates.push({ event: "updateLayer", id, type, options });
    layers.find((l) => l.id === id).displayOptions = options;
    this.setState({ layers, updates });
  };

  reorderLayers = (orderedIds) => {
    var { layers, updates } = this.state;
    // orderedIds is left-to-right in the active-apps row = top-to-bottom of the
    // map stack. Assign a strictly descending sequence so the first id gets the
    // highest zIndex (drawn on top). Anchor at the current max and decrement,
    // which keeps values sensible and stays unique even when layers share a
    // zIndex (e.g. all satellite layers default to 2).
    var top = Math.max(
      ...orderedIds.map((id) => layers.find((l) => l.id === id).displayOptions.zIndex),
    );
    orderedIds.forEach((id, index) => {
      var layer = layers.find((l) => l.id === id);
      var zIndex = top - index;
      if (layer.displayOptions.zIndex !== zIndex) {
        layer.displayOptions.zIndex = zIndex;
        updates.push({ event: "reorderLayer", id, options: { zIndex } });
      }
    });
    this.setState({ layers, updates });
  };

  updateLayersInUrl = (active_layers) => {
    const params = new URLSearchParams(window.location.search);

    if (active_layers.length > 0) {
      params.set("layers", active_layers.map((l) => l.id).join(","));
    } else {
      params.delete("layers");
    }

    const newUrl = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState({}, "", newUrl);
  };

  removeLayer = (id) => {
    var { layers, updates, graphSelection } = this.state;
    var layer = layers.find((l) => l.id === id);
    if (layer.active) {
      layer.active = false;

      updates.push({ event: "removeLayer", id: id });
      if (layers.filter((l) => l.active && l.playControls).length < 1) {
        updates.push({ event: "removePlay" });
      }
      var selection = false;
      let active_layers = layers.filter((l) => l.active);
      if (active_layers.length > 0 && window.innerWidth > 500)
        selection = active_layers[0].id;
      this.updateLayersInUrl(active_layers);
      ({ layer, graphSelection } = this.removeGraph(
        layer,
        layers,
        graphSelection,
      ));
      this.setState({ layers, updates, selection, graphSelection });
    }
  };

  removeGraph = (layer, layers, graphSelection) => {
    if ("graph" in layer) {
      delete layer.graph;
      let graph_layers = layers.filter((l) => "graph" in l);
      if (graph_layers.length > 0) {
        let graph_layer = graph_layers[0];
        graphSelection = {
          id: graph_layer.id,
          type: Object.keys(graph_layer.graph)[0],
        };
      } else {
        graphSelection = false;
      }
    }
    return { layer, graphSelection };
  };

  setDepth = (value) => {
    var { layers, depth, updates, graphSelection } = this.state;
    if (
      depth !== value &&
      layers.filter((l) => l.depth && l.active).length > 0
    ) {
      var ids = [];
      depth = value;
      for (let layer of layers) {
        if (layer.depth && layer.active) {
          updates.push({ event: "removeLayer", id: layer.id });
          ids.push(layer.id);
          ({ layer, graphSelection } = this.removeGraph(
            layer,
            layers,
            graphSelection,
          ));
        }
      }
      this.setState({ updates, depth, graphSelection }, () =>
        this.addLayers(ids, false),
      );
    }
  };

  setPeriod = (value) => {
    var { layers, updates, period, datetime, graphSelection } = this.state;
    if (period !== value) {
      period = value;
      datetime = value[0];
      this.liveDatetime = null;
      var ids = [];
      for (let layer of layers) {
        if (layer.active && layer.playControls) {
          updates.push({ event: "removeLayer", id: layer.id });
          ids.push(layer.id);
          ({ layer, graphSelection } = this.removeGraph(
            layer,
            layers,
            graphSelection,
          ));
        }
      }
      this.setState({ updates, datetime, period, graphSelection }, () =>
        this.addLayers(ids, false),
      );
    }
  };

  setModel = (event, id) => {
    var { layers, updates, graphSelection } = this.state;
    var layer = layers.find((f) => f.id === id);
    layer.source = event.target.value;
    updates.push({ event: "removeLayer", id: layer.id });
    ({ layer, graphSelection } = this.removeGraph(
      layer,
      layers,
      graphSelection,
    ));
    this.setState({ updates, graphSelection }, () =>
      this.addLayers([id], false),
    );
  };

  async componentDidMount() {
    window.scrollTo(0, 0);
    var { updates, iframe, sidebar } = this.state;
    sidebar = true;
    const url = new URL(window.location.href);
    const id = url.pathname.replace("map", "").replace(/[^a-zA-Z ]/g, "");
    const queryParams = new URLSearchParams(
      window.location.search.replace("3D_particles", "3D_currents"),
    );
    if (queryParams.get("iframe")) {
      sidebar = false;
    }
    var active_layers = [];
    if (queryParams.get("layers")) {
      active_layers = queryParams
        .get("layers")
        .split(",")
        .filter((l) => l !== "");
    }
    try {
      var { data } = await axios.get(this.layersUrl(id));
      var layers = data.layers;
      // Ignore requested layers this lake doesn't have (e.g. links from other lakes)
      const layerIds = layers.map((l) => l.id);
      active_layers = active_layers.filter((l) => layerIds.includes(l));
      updates.push({ event: "bounds", options: data.bounds });
      this.setState(
        {
          id,
          name: data.name,
          updates,
          layers,
          iframe,
          sidebar,
        },
        () => {
          this.addLayers(active_layers, true).finally(() => {
            // Enables the "no layers" prompt once the initial load is done
            this.setState({ initialLoadDone: true });
            // Load nearby lakes after the initial layers so they don't compete for bandwidth
            this.loadNearbyLakes(id);
          });
        },
      );
    } catch (e) {
      console.error(e);
      this.setState({ error: true, id, iframe });
    }
  }

  render() {
    var {
      name,
      error,
      id,
      updates,
      mapId,
      layers,
      selection,
      period,
      depth,
      sidebar,
      graphSelection,
      graphHide,
      graphFull,
      satelliteTimeseriesModal,
      satelliteTimeseriesCount,
      nearbyLakes,
      addLayersModal,
      initialLoadDone,
    } = this.state;
    var { language, dark } = this.props;
    var title = "";
    var documentTitle = "Alplakes";
    if (name) {
      documentTitle = name[language] + " | Alplakes";
      title = name[language];
    }
    const queryParams = new URLSearchParams(window.location.search);
    const iframe =
      queryParams.get("iframe") && queryParams.get("iframe") === "true"
        ? true
        : false;
    const showNoLayers =
      initialLoadDone &&
      !iframe &&
      !addLayersModal &&
      !layers.some((l) => l.active);
    return (
      <div className={sidebar ? "map sidebar-open" : "map"}>
        <Helmet>
          <title>{documentTitle}</title>
          <meta name="description" content="Alplakes map viewer." />
        </Helmet>
        <NavBar {...this.props} relative={true} />
        {error ? (
          <NotFound id={id} text={true} />
        ) : (
          <div className={iframe ? "layer-map iframe" : "layer-map"}>
            {iframe ? (
              <a
                href={`/${id}`}
                alt="Link to Alplakes"
                target="_blank"
                rel="noopener noreferrer"
              >
                <div className="back-button iframe">
                  <img src={logo} alt="Logo" />
                </div>
              </a>
            ) : (
              <NavLink to={`/${id}`}>
                <div className="back-button">
                  <img src={back} alt="Back" />
                </div>
              </NavLink>
            )}
            <Sidebar
              sidebar={sidebar}
              toggleSidebar={this.toggleSidebar}
              addLayersModal={addLayersModal}
              toggleAddLayersModal={this.toggleAddLayersModal}
              layers={layers}
              title={title}
              period={period}
              depth={depth}
              language={language}
              selection={selection}
              setSelection={this.setSelection}
              closeSelection={this.closeSelection}
              addLayers={this.addLayers}
              updateOptions={this.updateOptions}
              removeLayer={this.removeLayer}
              reorderLayers={this.reorderLayers}
              setDepth={this.setDepth}
              setPeriod={this.setPeriod}
              setModel={this.setModel}
            />
            <Basemap
              updates={updates}
              updated={this.updated}
              language={language}
              dark={dark}
              mapId={mapId}
              permanentLabel={true}
              layers={layers}
              legend={true}
              graph={true}
              graphSelection={graphSelection}
              satelliteTimeseriesModal={satelliteTimeseriesModal}
              satelliteTimeseriesCount={satelliteTimeseriesCount}
              getTransect={this.getTransect}
              getProfile={this.getProfile}
              getWaveTimeseries={this.getWaveTimeseries}
              setDatetime={this.setDatetime}
              getSatelliteTimeseries={this.getSatelliteTimeseries}
              downloadSatelliteTimeseries={this.downloadSatelliteTimeseries}
              closeSatelliteTimeseriesModel={this.closeSatelliteTimeseriesModel}
              selectMapGraph={this.selectMapGraph}
              graphHide={graphHide}
              toggleGraphHide={this.toggleGraphHide}
              graphFull={graphFull}
              toggleGraphFull={this.toggleGraphFull}
              updateOptions={this.updateOptions}
              nearbyLakes={nearbyLakes}
              getLakeAvailability={this.getLakeAvailability}
              goToLake={this.goToLake}
            />
            {showNoLayers && (
              <div className="no-layers">
                <div className="no-layers-card">
                  <div className="no-layers-title">
                    {Translations.noLayersTitle[language]}
                  </div>
                  <div className="no-layers-text">
                    {Translations.noLayersText[language]}
                  </div>
                  <button
                    className="no-layers-button"
                    onClick={this.toggleAddLayersModal}
                  >
                    + {Translations.addlayers[language]}
                  </button>
                </div>
              </div>
            )}
            <div className="map-loading" id={`map_loading_${mapId}`}>
              <div className="map-loading-inner">
                <Loading />
                <div className="loading-text" id={`map_loading_text_${mapId}`}>
                  {Translations.accessingLayers[language]}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }
}

export default Map;
