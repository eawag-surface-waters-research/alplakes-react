import React, { Component } from "react";
import L from "leaflet";
import { update, setPlayDatetime, addNearbyLakes } from "./update";
import "./leaflet_customtooltip";
import { addBasemap, updateBasemap } from "./maplibre_basemap";
import "./css/leaflet.css";
import "./css/basemap.css";
import Legend from "../legend/legend";
import Loading from "../loading/loading";
import Slider from "../sliders/slider";
import MapGraph from "../mapgraph/mapgraph";
import SatelliteTimeseriesModal from "../satellitetimeseriesmodal/satellitetimeseriesmodal";

class Basemap extends Component {
  state = {
    controls: false,
    play: false,
    period: false,
    datetime: false,
    timestep: false,
    data: false,
    sparkline: false,
    ranges: false,
    duration: 12000,
  };
  playUpdate = { setDatetime: null };
  togglePlay = () => {
    const play = !this.state.play;
    this._playing = play;
    if (play) {
      this.disableControls();
      cancelAnimationFrame(this._rafId);
      var { datetime, timestep, period, data, ranges, duration } = this.state;
      const range = period[1] - period[0];
      const speed = range / duration;
      let startTime = performance.now();
      let startDatetime = datetime;
      let lastCallbackUpdate = 0;
      const callbackInterval = 500;

      const tick = (now) => {
        if (!this._playing) return;

        const elapsed = now - startTime;
        let newDatetime = startDatetime + elapsed * speed;
        if (newDatetime >= period[1]) {
          startTime = now;
          startDatetime = period[0];
          newDatetime = period[0];
        }
        newDatetime =
          Math.round((newDatetime - period[0]) / timestep) * timestep +
          period[0];

        if (newDatetime !== datetime) {
          datetime = newDatetime;
          setPlayDatetime(this.layers, datetime, period, data, ranges);
          this.map.triggerLayersUpdate();
          if (this.playUpdate.setDatetime)
            this.playUpdate.setDatetime(datetime);
          this._playDatetime = datetime;

          if (this.props.setDatetime && now - lastCallbackUpdate >= callbackInterval) {
            lastCallbackUpdate = now;
            this.props.setDatetime(datetime, true);
          }
        }

        this._rafId = requestAnimationFrame(tick);
      };

      this._rafId = requestAnimationFrame(tick);
    } else {
      cancelAnimationFrame(this._rafId);
      if (this._playDatetime !== undefined) {
        if (this.props.setDatetime) this.props.setDatetime(this._playDatetime);
        this.setState({ datetime: this._playDatetime });
      }
    }

    this.setState({ play });
  };
  setDatetime = (event) => {
    try {
      clearInterval(this.intervalId);
    } catch (e) {}
    const datetime = parseInt(event[0]);
    const { period, data, ranges } = this.state;
    this.disableControls();
    setPlayDatetime(this.layers, datetime, period, data, ranges);
    if (this.props.setDatetime) this.props.setDatetime(datetime, false);
    this.setState({ datetime, play: false });
  };
  addControls = (
    period,
    datetime,
    timestep,
    data,
    sparkline = false,
    ranges = false,
  ) => {
    this.setState({
      controls: true,
      play: false,
      period,
      datetime,
      timestep,
      data,
      sparkline,
      ranges,
    });
    // Bring every animated layer (not just the ones just added) to the
    // controls' datetime so all layers show the same moment.
    setPlayDatetime(this.layers, datetime, period, data, ranges);
    this.map.triggerLayersUpdate();
    // Report the controls' time last: this runs after update() has stopped
    // any playback, so it overrides the stop callback's (older) play time and
    // the parent's time matches the slider.
    if (this.props.setDatetime) this.props.setDatetime(datetime, false);
  };
  removeControls = () => {
    this.setState({
      controls: false,
      play: false,
      period: false,
      datetime: false,
      timestep: false,
      data: false,
      sparkline: false,
      ranges: false,
    });
  };
  disableControls = () => {
    for (let layer in this.layers) {
      for (let key in this.layers[layer]) {
        if (key.includes("control")) {
          this.layers[layer][key]._disableDrawing();
        }
      }
    }
  };
  customProfileLocation = (lat, lng) => {
    for (let layer in this.layers) {
      for (let key in this.layers[layer]) {
        if (key === "profile_control") {
          this.layers[layer][key].addMarker(lat, lng);
        }
      }
    }
  };
  componentWillUnmount() {
    this._playing = false;
    cancelAnimationFrame(this._rafId);
    this._unmounted = true;
    this.map.off();
    this.map.remove();
  }
  async componentDidUpdate(prevProps) {
    const {
      dark,
      updates,
      updated,
      mapId,
      language,
      getTransect,
      getProfile,
      getSatelliteTimeseries,
      getWaveTimeseries,
      nearbyLakes,
      getLakeAvailability,
      goToLake,
    } = this.props;
    const server = {
      getTransect,
      getProfile,
      getSatelliteTimeseries,
      getWaveTimeseries,
      getLakeAvailability,
      goToLake,
      disableControls: this.disableControls,
    };
    if (
      nearbyLakes &&
      goToLake &&
      (prevProps.nearbyLakes !== nearbyLakes || prevProps.language !== language)
    ) {
      addNearbyLakes(this.map, nearbyLakes, language, server);
    }
    if (updates.length > 0) {
      const loading_div = document.getElementById(`loading_${mapId}`);
      loading_div.style.opacity = 0.6;
      updated();
      try {
        await update(
          this.map,
          this.layers,
          updates,
          language,
          this.addControls,
          this.removeControls,
          server,
          this.state.play,
          this.togglePlay,
        );
      } catch (e) {
        // An update still running at unmount fails once the map is removed
        if (!this._unmounted) throw e;
      }
      if (this._unmounted) return;
      loading_div.style.opacity = 0;
    }
    if (prevProps.dark !== dark || prevProps.language !== language) {
      updateBasemap(this.basemap, dark, language);
    }
  }
  async componentDidMount() {
    var { dark, language, mapId, bounds } = this.props;
    this.map = L.map(mapId, {
      preferCanvas: true,
      center: [46.9, 8.2],
      zoom: 8,
      minZoom: 5,
      maxZoom: 17,
      maxBoundsViscosity: 0.5,
      zoomSnap: 0.25,
      zoomControl: false,
      showCursorLocation: true,
      zoomAnimation: true,
    });
    var map = this.map;
    if (bounds) {
      this.map.fitBounds(bounds, { padding: [20, 20], animate: false });
      this.map.on("dblclick", function () {
        map.fitBounds(bounds, { padding: [20, 20] });
      });
    }
    this.map.doubleClickZoom.disable();
    this.basemap = addBasemap(this.map, dark, language);
    this.map.attributionControl.setPosition("bottomleft");
    this.layers = {};
  }

  render() {
    const {
      mapId,
      load,
      language,
      permanentLabel,
      layers,
      legend,
      graph,
      graphSelection,
      dark,
      selectMapGraph,
      graphHide,
      graphFull,
      toggleGraphHide,
      toggleGraphFull,
      updateOptions,
      satelliteTimeseriesModal,
      satelliteTimeseriesCount,
      downloadSatelliteTimeseries,
      closeSatelliteTimeseriesModel,
    } = this.props;
    const { controls, play, period, datetime, timestep, sparkline } =
      this.state;
    return (
      <React.Fragment>
        <div
          className="loading"
          id={`loading_${mapId}`}
          style={{ opacity: 0.6, display: load ? "flex" : "none" }}
        >
          <Loading />
        </div>
        <div className="click-block" />
        <div className="overlay-stack">
          <Legend layers={layers} show={legend} language={language} />
          {controls && (
            <div className="control-bar">
              <div className="play-button" onClick={this.togglePlay}>
                <div
                  className={play ? "playpause" : "playpause pause"}
                  id="playing"
                />
              </div>
              <div className="progress-bar">
                <Slider
                  period={period}
                  datetime={datetime}
                  timestep={timestep}
                  setDatetime={this.setDatetime}
                  language={language}
                  permanentLabel={permanentLabel}
                  play={play}
                  duration={this.state.duration}
                  sparkline={sparkline}
                  onHover={this.props.setHoverDatetime}
                />
              </div>
            </div>
          )}
          {graph && !graphFull && (
            <MapGraph
              layers={layers}
              language={language}
              graphSelection={graphSelection}
              datetime={datetime}
              playUpdate={this.playUpdate}
              selectMapGraph={selectMapGraph}
              dark={dark}
              graphHide={graphHide}
              toggleGraphHide={toggleGraphHide}
              graphFull={graphFull}
              toggleGraphFull={toggleGraphFull}
              updateOptions={updateOptions}
              customProfileLocation={this.customProfileLocation}
            />
          )}
        </div>
        {graph && graphFull && (
          <MapGraph
            layers={layers}
            language={language}
            graphSelection={graphSelection}
            datetime={datetime}
            playUpdate={this.playUpdate}
            selectMapGraph={selectMapGraph}
            dark={dark}
            graphHide={graphHide}
            toggleGraphHide={toggleGraphHide}
            graphFull={graphFull}
            toggleGraphFull={toggleGraphFull}
            updateOptions={updateOptions}
            customProfileLocation={this.customProfileLocation}
          />
        )}
        <div id={mapId} className="leaflet-map" />
        {satelliteTimeseriesModal && (
          <SatelliteTimeseriesModal
            properties={satelliteTimeseriesModal}
            satelliteTimeseriesCount={satelliteTimeseriesCount}
            downloadSatelliteTimeseries={downloadSatelliteTimeseries}
            closeSatelliteTimeseriesModel={closeSatelliteTimeseriesModel}
            layers={layers}
            language={language}
          />
        )}
      </React.Fragment>
    );
  }
}

export default Basemap;
