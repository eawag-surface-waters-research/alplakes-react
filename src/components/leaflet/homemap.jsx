import React, { Component } from "react";
import L from "leaflet";
import { dayName, formatDateYYYYMMDD } from "./general";
import Translations from "../../translations.json";
import alpinespace from "./alpinespace.json";
import { round, formatDatetime, capitalize } from "./general";
import { addBasemap, updateBasemap } from "./maplibre_basemap";
import "./leaflet_customcontrol";
import "./css/leaflet.css";

const expandSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M7 14H5v5h5v-2H7v-3zm-2-4h2V7h3V5H5v5zm12 7h-3v2h5v-5h-2v3zM14 5v2h3v3h2V5h-5z"/></svg>`;
const collapseSVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M5 16h3v3h2v-5H5v2zm3-8H5v2h5V5H8v3zm6 11h2v-3h3v-2h-5v5zm2-11V5h-2v5h5V8h-3z"/></svg>`;

// Must match .temperature-label in App.css
const LABEL = {
  nameFont: "14px Mona_Sans",
  namePadding: 16,
  valueFont: "600 14px DM_Sans",
  valuePadding: 8,
  height: 32,
  gap: 4,
};
// Extra space (px) required around lakes that are not a favorite, a key lake or
// a lake with a forecast. Increase to show fewer labels.
const MINOR_LAKE_MARGIN = { x: 60, y: 35 };
const labelContext = document.createElement("canvas").getContext("2d");
const textWidth = (text, font) => {
  labelContext.font = `${font}, Arial, sans-serif`;
  return labelContext.measureText(text).width;
};

class MapLegend extends Component {
  render() {
    return (
      <table>
        <tbody>
          <tr>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(184,30,33)" }}
              />
              {"> 25 °C"}
            </td>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(196,236,239)" }}
              />
              {"10-15 °C"}
            </td>
          </tr>
          <tr>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(223,102,92)" }}
              />
              {"20-25 °C"}
            </td>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(128,194,208)" }}
              />
              {"5-10 °C"}
            </td>
          </tr>
          <tr>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(239,163,127)" }}
              />
              {"15-20 °C"}
            </td>
            <td>
              <div
                className="legendIcon"
                style={{ backgroundColor: "rgb(52,132,150)" }}
              />
              {"< 5 °C"}
            </td>
          </tr>
        </tbody>
      </table>
    );
  }
}

class HomeMap extends Component {
  state = {
    days: [],
    day: "",
    minZoom: 6,
    maxZoom: 13,
    measurements: false,
    today: true,
  };
  setDay = (event) => {
    const { days, measurements } = this.state;
    var day = event.target.id;
    this.removeLabels();
    this.plotPolygons(day, this.state.min, this.state.max);
    this.plotLabels(day);
    this.displayLabels();
    const today = day === days[0];
    if (today) {
      if (!this.map.hasLayer(this.insitu) && measurements) {
        this.map.addLayer(this.insitu);
        this.scaleTooltip();
      }
    } else {
      if (this.map.hasLayer(this.insitu)) {
        this.map.removeLayer(this.insitu);
      }
    }
    this.setState({ day, today });
  };
  toggleMeasurements = () => {
    var { measurements } = this.state;
    if (measurements) {
      this.map.removeLayer(this.insitu);
    } else {
      this.map.addLayer(this.insitu);
      this.scaleTooltip();
    }
    this.setState({ measurements: !measurements });
  };
  getColor = (value) => {
    if (value === null || isNaN(value)) {
      return false;
    } else if (value < 5) {
      return "rgb(52,132,150)";
    } else if (value < 10) {
      return "rgb(128,194,208)";
    } else if (value < 15) {
      return "rgb(196,236,239)";
    } else if (value < 20) {
      return "rgb(239,163,127)";
    } else if (value < 25) {
      return "rgb(223,102,92)";
    } else {
      return "rgb(184,30,33)";
    }
  };
  plotPolygons = (day) => {
    var { list } = this.props;
    this.polygons.clearLayers();
    for (let lake of list) {
      if (lake.geometry !== false && !lake.mapHide && !lake.filter) {
        L.geoJSON(
          {
            type: "Polygon",
            coordinates: lake.geometry,
          },
          {
            style: {
              fillColor: this.getColor(lake.summary[day]),
              weight: 0.5,
              opacity: 1,
              color: "grey",
              fillOpacity: lake.summary[day] === false ? 0 : 1,
            },
          }
        )
          .on("click", function () {
            window.location.href = "/" + lake.key;
          })
          .addTo(this.polygons);
      }
    }
  };
  isMajor = (lake) => {
    const { favorites = [] } = this.props;
    return Boolean(
      favorites.includes(lake.key) || lake.keyLake || lake.summary
    );
  };
  // Favorites, then key lakes, then lakes with a forecast, then largest first
  labelPriority = (list) => {
    const { favorites = [] } = this.props;
    const rank = (lake) => [
      favorites.includes(lake.key) ? 1 : 0,
      lake.keyLake ? 1 : 0,
      lake.summary ? 1 : 0,
      lake.area,
    ];
    return list
      .map((lake) => ({ lake, rank: rank(lake) }))
      .sort((a, b) => {
        const i = a.rank.findIndex((value, index) => value !== b.rank[index]);
        return i === -1 ? 0 : b.rank[i] - a.rank[i];
      })
      .map(({ lake }) => lake);
  };
  plotLabels = (day) => {
    var { list, language } = this.props;
    this.labels = [];
    for (let lake of list) {
      if (!lake.mapHide && !lake.filter) {
        const name = lake.name[language];
        const value =
          lake.summary &&
          typeof lake.summary[day] === "number" &&
          !isNaN(lake.summary[day])
            ? `${lake.summary[day]}°`
            : "";
        const html = `<a class="temperature-label${
          value ? "" : " empty"
        }" href="/${lake.key}" title='${
          Translations.click[language]
        }'><div class="name">${name}</div>${
          value ? `<div class="value">${value}</div>` : ""
        }</a>`;
        const label = { lake, name, value, html };
        const onClick = () => {
          window.location.href = "/" + lake.key;
        };

        label.marker = L.marker([lake.latitude, lake.longitude], {
          icon: L.divIcon({
            className: "leaflet-mouse-marker",
            iconAnchor: [0, 0],
            iconSize: [0, 0],
          }),
        })
          .bindTooltip(html, {
            id: lake.key,
            permanent: true,
            direction: "top",
            offset: L.point(0, 0),
            opacity: 1,
          })
          .on("click", onClick);

        if (lake.geometry === false) {
          label.dot = L.marker([lake.latitude, lake.longitude], {
            icon: L.divIcon({
              className: "lake-dot-marker",
              html: "<div></div>",
              iconSize: [14, 14],
              iconAnchor: [7, 7],
            }),
          }).on("click", onClick);
        }
        this.labels.push(label);
      }
    }
  };
  plotInsitu = (insitu) => {
    const { language } = this.props;
    const now = new Date();
    const minDate = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    for (let i = 0; i < insitu.features.length; i++) {
      let station = insitu.features[i];
      let time = new Date(station.properties.last_time * 1000);
      var color = this.getColor(station.properties.last_value);
      if (station.properties.icon === "lake" && time > minDate) {
        const marker = L.marker(
          [station.geometry.coordinates[1], station.geometry.coordinates[0]],
          {
            icon: L.divIcon({
              className: "custom-circle-marker tooltip-small",
              html: `<div style="background-color: ${color};border-color:white;"></div>`,
              iconSize: [14, 14],
              iconAnchor: [7, 7],
            }),
            value: station.properties.latest_value,
          }
        ).addTo(this.insitu);
        marker.bindTooltip(
          `<div class="value now">${
            round(station.properties.last_value, 1) + "°"
          }</div>`,
          {
            direction: "top",
            permanent: true,
            className: "current_temperature_tooltip_subtle tooltip-hidden",
            offset: [0, -2],
          }
        );
        var { label, source: dataSource, url, icon } = station.properties;
        marker.bindPopup(
          `<div class=title>${label}</div><table><tr><td>${
            Translations.lastreading[language]
          }</td><td>${
            round(station.properties.last_value, 2) + "°C"
          }</td></tr><tr><td>Time</td><td>${formatDatetime(
            time
          )}</td></tr><tr><td>${
            Translations.type[language]
          }</td><td>${capitalize(icon)} station</td></tr><tr><td>${
            Translations.source[language]
          }</td><td>${dataSource}</td></tr></table><a class="external-link" href="${url}" target="_blank">${
            Translations.viewdataset[language]
          }</a>`
        );
      }
    }
    this.map.on("zoomend", () => {
      this.scaleTooltip();
    });
  };
  scaleTooltip = () => {
    if (this.map.hasLayer(this.insitu)) {
      const zoom = this.map.getZoom();
      this.insitu.getLayers().forEach((marker) => {
        const markerEl = marker.getElement();
        const tooltip = marker.getTooltip();
        if (!tooltip || !tooltip._container) return;
        if (zoom >= 11) {
          markerEl.classList.remove("tooltip-small");
          tooltip._container.classList.remove("tooltip-hidden");
        } else {
          markerEl.classList.add("tooltip-small");
          tooltip._container.classList.add("tooltip-hidden");
        }
      });
    }
  };
  labelWidth = ({ name, value }) => {
    let width = textWidth(name, LABEL.nameFont) + LABEL.namePadding;
    if (value) {
      width += textWidth(value, LABEL.valueFont) + LABEL.valuePadding;
    }
    return width + LABEL.gap;
  };
  // Place labels in priority order, skipping any that overlap one already placed
  visibleLabels = (zoom) => {
    const labels = new Map(this.labels.map((label) => [label.lake, label]));
    const placed = [];
    const visible = new Set();
    for (const lake of this.labelPriority([...labels.keys()])) {
      const label = labels.get(lake);
      const { x, y } = this.map.project([lake.latitude, lake.longitude], zoom);
      const width = this.labelWidth(label);
      const margin = this.isMajor(lake) ? { x: 0, y: 0 } : MINOR_LAKE_MARGIN;
      const overlaps = placed.some(
        (p) =>
          Math.abs(p.x - x) < (p.width + width) / 2 + margin.x &&
          Math.abs(p.y - y) < LABEL.height + margin.y
      );
      if (!overlaps) {
        placed.push({ x, y, width });
        visible.add(label);
      }
    }
    return visible;
  };
  displayLabels = () => {
    if (this.labels.length === 0) return;
    const zoom = this.map.getZoom();
    const visible = this.visibleLabels(zoom);
    const dotSize = Math.round(6 + ((zoom - 6) * (10 - 4)) / (13 - 6));
    const showDots = zoom >= 9;
    for (const label of this.labels) {
      const { marker, dot, html } = label;
      const show = visible.has(label);
      if (show) {
        marker.addTo(this.map);
      } else {
        marker.remove();
      }
      if (!dot) continue;
      if (!showDots) {
        dot.remove();
        continue;
      }
      dot.setIcon(
        L.divIcon({
          className: "lake-dot-marker",
          html: `<div style="width:${dotSize}px;height:${dotSize}px"></div>`,
          iconSize: [dotSize, dotSize],
          iconAnchor: [dotSize / 2, dotSize / 2],
        })
      );
      // Lakes without a visible label show it when hovering over the dot
      if (show) {
        dot.unbindTooltip();
      } else if (!dot.getTooltip()) {
        dot.bindTooltip(html, {
          direction: "top",
          offset: L.point(0, 0),
          opacity: 1,
        });
      }
      dot.addTo(this.map);
    }
  };
  removeLabels = () => {
    for (const { marker, dot } of this.labels) {
      marker.remove();
      if (dot) dot.remove();
    }
    this.labels = [];
  };
  componentDidUpdate(prevProps) {
    var { day } = this.state;
    var { list, days, insitu, dark, language } = this.props;
    if (prevProps.dark !== dark || prevProps.language !== language) {
      updateBasemap(this.tiles, dark, language, "home");
    }
    if (this.plot && list.length > 0) {
      day = days[0];
      this.plotPolygons(day);
      this.plotInsitu(insitu);
      this.map.fitBounds(this.polygons.getBounds());
      this.setState({ day, days });
      this.plotLabels(day);
      this.displayLabels();
      var map = this.map;
      map.on("zoomend", this.displayLabels);
      this.plot = false;
    } else if (prevProps.language !== this.props.language) {
      this.removeLabels();
      this.plotLabels(day);
      this.displayLabels();
    } else if (prevProps.filterSignature !== this.props.filterSignature) {
      this.removeLabels();
      this.plotPolygons(day);
      this.plotLabels(day);
      this.displayLabels();
    } else if (prevProps.fullscreen !== this.props.fullscreen) {
      const btn = this.fullscreenControl
        .getContainer()
        .querySelector(".fullscreen-btn");
      btn.innerHTML = this.props.fullscreen ? collapseSVG : expandSVG;
    }
  }
  async componentDidMount() {
    var { dark, language } = this.props;
    var { minZoom, maxZoom } = this.state;
    var center = [46.77, 9.962];
    var zoom = 7;
    var map = L.map("map", {
      preferCanvas: true,
      center: center,
      zoom: zoom,
      minZoom: minZoom,
      maxZoom: maxZoom,
      maxBoundsViscosity: 0.5,
      zoomControl: false,
    });
    this.map = map;

    this.tiles = addBasemap(this.map, dark, language, "home");
    L.control
      .zoom({
        position: "topright",
      })
      .addTo(this.map);
    this.fullscreenControl = L.control
      .custom({
        position: "topright",
        classes: "leaflet-bar",
        content: `<button class="fullscreen-btn" title="Fullscreen">${expandSVG}</button>`,
        events: {
          click: () => {
            this.props.toggleFullscreen();
          },
        },
      })
      .addTo(this.map);
    L.geoJSON(alpinespace, {
      style: function (feature) {
        return {
          color: "#44bca899",
          weight: 2,
          fillColor: "#44bca7",
          fillOpacity: 0,
        };
      },
    }).addTo(this.map);
    this.polygons = L.featureGroup().addTo(this.map);
    this.insitu = L.featureGroup();
    this.labels = [];
    this.plot = true;
    // Label widths are only correct once the fonts have loaded
    Promise.all([
      document.fonts.load(LABEL.nameFont),
      document.fonts.load(LABEL.valueFont),
    ])
      .then(() => this.displayLabels())
      .catch(() => {});
    if ("setBounds" in this.props) {
      var { setBounds } = this.props;
      this.map.on("zoomend", function (e) {
        setBounds(map.getBounds());
      });
      this.map.on("dragend", function (e) {
        setBounds(map.getBounds());
      });
    }
  }

  componentWillUnmount() {
    this.labels = [];
    this.map.off();
    this.map.remove();
  }

  render() {
    var { days, day, measurements, today } = this.state;
    var { language } = this.props;
    if (day === "") {
      day = formatDateYYYYMMDD(new Date());
    }
    return (
      <React.Fragment>
        <div className="legend">
          <div className="label">
            {Translations["watertemperature"][language]}
            <MapLegend />
          </div>
          <div
            className={today ? "measurements" : "measurements disabled"}
            title="Water temperature measurements from the last 24hrs"
          >
            {Translations["measurements"][language]}
            <label className="switch">
              <input
                type="checkbox"
                checked={measurements}
                onChange={this.toggleMeasurements}
              />
              <span className="slider round"></span>
            </label>
          </div>
        </div>
        <div id="map">
          <div className="day-selector">
            <div className="day-outer">
              {days.map((d) => (
                <div
                  id={d}
                  key={d}
                  onClick={this.setDay}
                  className={day === d ? "day-inner selected" : "day-inner"}
                  title={dayName(d, language, Translations, true)}
                >
                  {dayName(d, language, Translations)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </React.Fragment>
    );
  }
}

export default HomeMap;
