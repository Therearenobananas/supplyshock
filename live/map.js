/* Route risk map. No tiles, no network: the coastline is a simplified public
   domain outline and the lanes are drawn as sea routes through waypoints, so
   the whole thing loads in one file and pans without waiting on anything. */
window.SSMap = (function () {
  var SHIFT_CUT = -30;

  function shiftLng(lng) { return lng < SHIFT_CUT ? lng + 360 : lng; }

  function wrap(lng, near) {
    while (lng - near > 180) lng -= 360;
    while (near - lng > 180) lng += 360;
    return lng;
  }

  function greatCircle(a, b, steps) {
    var rad = Math.PI / 180;
    var lat1 = a[0] * rad, lon1 = a[1] * rad, lat2 = b[0] * rad, lon2 = b[1] * rad;
    var d = 2 * Math.asin(Math.sqrt(
      Math.pow(Math.sin((lat2 - lat1) / 2), 2) +
      Math.cos(lat1) * Math.cos(lat2) * Math.pow(Math.sin((lon2 - lon1) / 2), 2)));
    var out = [];
    if (!d) return [[a[0], a[1]]];
    for (var i = 0; i <= steps; i++) {
      var f = i / steps;
      var A = Math.sin((1 - f) * d) / Math.sin(d);
      var B = Math.sin(f * d) / Math.sin(d);
      var x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
      var y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
      var z = A * Math.sin(lat1) + B * Math.sin(lat2);
      out.push([Math.atan2(z, Math.hypot(x, y)) / rad, Math.atan2(y, x) / rad]);
    }
    return out;
  }

  function smooth(points, passes, window) {
    var pts = points.map(function (p) { return [p[0], p[1]]; });
    var half = Math.floor(window / 2);
    for (var pass = 0; pass < passes; pass++) {
      var out = [pts[0]];
      for (var i = 1; i < pts.length - 1; i++) {
        var lo = Math.max(0, i - half), hi = Math.min(pts.length, i + half + 1);
        var sy = 0, sx = 0;
        for (var j = lo; j < hi; j++) { sy += pts[j][0]; sx += pts[j][1]; }
        out.push([sy / (hi - lo), sx / (hi - lo)]);
      }
      out.push(pts[pts.length - 1]);
      pts = out;
    }
    return pts;
  }

  function seaPath(waypoints) {
    var start = shiftLng(waypoints[0][1]);
    var out = [[waypoints[0][0], start]];
    var prev = start;
    for (var i = 0; i < waypoints.length - 1; i++) {
      var seg = greatCircle(waypoints[i], waypoints[i + 1], 24).slice(1);
      for (var k = 0; k < seg.length; k++) {
        var lng = wrap(shiftLng(seg[k][1]), prev);
        out.push([seg[k][0], lng]);
        prev = lng;
      }
    }
    return smooth(out, 2, 9);
  }

  function ringArea(ring) {
    var sum = 0;
    for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      sum += (ring[j][0] * ring[i][1]) - (ring[i][0] * ring[j][1]);
    }
    return sum;
  }

  function shiftedLand() {
    var out = { type: "FeatureCollection", features: [] };
    (window.SS_LAND.features || []).forEach(function (feature) {
      // Antarctica's ring wraps the globe once its longitudes are shifted, which
      // paints a band across the plate. No trunk lane goes near it, so skip it.
      var lats = feature.geometry.coordinates[0].map(function (pt) { return pt[1]; });
      if (Math.max.apply(null, lats) < -55) return;
      [0, -360].forEach(function (offset) {
        var rings = feature.geometry.coordinates.map(function (ring) {
          var moved = ring.map(function (pt) { return [shiftLng(pt[0]) + offset, pt[1]]; });
          // shifting longitudes can flip a ring's winding, which inverts the fill
          moved.reverse();
          return moved;
        });
        out.features.push({ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: rings } });
      });
    });
    return out;
  }

  var COLORS = {
    High: "#c2483b", Elevated: "#e09b3d", Moderate: "#d6b25c", Low: "#5e8c7b", Idle: "#8a8172", Fallback: "#5a5449"
  };

  var LABEL_OFFSET = {
    "Hai Phong": [-74, -6], "Yantian": [10, 4], "Cat Lai": [10, -12], "Penang": [-58, -4],
    "Ningbo": [10, -6], "Nhava Sheva": [-86, -4], "Vancouver": [8, 6], "Los Angeles": [-64, 12],
    "Prince Rupert": [-84, 4], "Montreal": [10, 4], "Toronto": [10, -10], "Houston": [-56, 10],
    "Lisbon": [-44, 4], "Guadalajara": [-78, 8], "Gdansk": [10, 4], "Monterrey": [-66, 10]
  };

  function Map(host, options) {
    options = options || {};
    var theme = options.theme || "dark";
    var pal = theme === "dark"
      ? { ocean: "#100e0b", land: "#1a1710", coast: "#4b3f2c", ink: "#e8e2d2", muted: "#9a9384", rule: "#3a342a" }
      : { ocean: "#fcfbf7", land: "#ede9de", coast: "#d5cfc1", ink: "#2b2b26", muted: "#6e6a5e", rule: "#ded8ca" };

    var map = L.map(host, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
      preferCanvas: true,
      minZoom: 1,
      maxZoom: 7,
      zoomSnap: 0.25,
      worldCopyJump: false,
      maxBoundsViscosity: 0.6
    });

    L.control.zoom({ position: "bottomright" }).addTo(map);

    map.createPane("land");
    map.getPane("land").style.zIndex = 200;
    map.createPane("routes");
    map.getPane("routes").style.zIndex = 400;

    var landLayer = L.geoJSON(shiftedLand(), {
      pane: "land",
      style: { color: "#8a7748", weight: 0.7, fill: false, interactive: false }
    }).addTo(map);

    function toggleLabels() {
      var show = map.getZoom() >= 2.2;
      var nodes = host.querySelectorAll(".ss-label");
      for (var i = 0; i < nodes.length; i++) nodes[i].style.display = show ? "" : "none";
    }

    var routeGroup = L.layerGroup().addTo(map);
    var portGroup = L.layerGroup().addTo(map);
    var threatGroup = L.layerGroup().addTo(map);
    var current = [];

    function bounds(points) {
      var lats = [], lngs = [];
      points.forEach(function (p) { lats.push(p[0]); lngs.push(p[1]); });
      return L.latLngBounds([Math.min.apply(null, lats), Math.min.apply(null, lngs)],
                            [Math.max.apply(null, lats), Math.max.apply(null, lngs)]);
    }

    function drawPorts(lanes) {
      portGroup.clearLayers();
      var seen = {};
      lanes.forEach(function (lane) {
        (lane.ports || []).forEach(function (port) {
          var key = port.name;
          if (seen[key]) return;
          seen[key] = 1;
          L.circleMarker([port.lat, shiftLng(port.lng)], {
            radius: port.hub ? 5 : 3.6,
            color: pal.ink, weight: 1, opacity: 0.9,
            fillColor: theme === "dark" ? "#0f0d0a" : "#ffffff", fillOpacity: 1, interactive: false
          }).addTo(portGroup);
          if (port.label !== false) {
            L.marker([port.lat, shiftLng(port.lng)], {
              interactive: false,
              icon: L.divIcon({
                className: "ss-label" + (theme === "dark" ? " ss-label-dark" : ""),
                html: '<span style="position:relative;display:inline-block;left:' +
                      ((LABEL_OFFSET[port.name] || [8, -4])[0]) + 'px;top:' +
                      ((LABEL_OFFSET[port.name] || [8, -4])[1]) + 'px">' + port.name + "</span>",
                iconSize: [0, 0]
              })
            }).addTo(portGroup);
          }
        });
      });
    }

    function draw(lanes) {
      current = lanes;
      routeGroup.clearLayers();
      var maxWeight = 1;
      lanes.forEach(function (l) { if (l.status !== "fallback") maxWeight = Math.max(maxWeight, l.units || 1); });

      lanes.slice().sort(function (a, b) { return (a.status === "fallback" ? 0 : 1) - (b.status === "fallback" ? 0 : 1); })
        .forEach(function (lane) {
          var path = seaPath(lane.waypoints);
          var fallback = lane.status === "fallback";
          var weight = fallback ? 1.2 : 1.6 + 2.2 * Math.min(1, (lane.units || 1) / maxWeight);
          var line = L.polyline(path, {
            pane: "routes",
            color: lane.colour || COLORS[lane.band] || COLORS.Fallback,
            weight: weight,
            opacity: fallback ? 0.55 : 0.95,
            dashArray: fallback ? "4 5" : null,
            lineCap: "round",
            lineJoin: "round"
          }).addTo(routeGroup);

          if (lane.rail) {
            L.polyline([[lane.rail.from[0], shiftLng(lane.rail.from[1])], [lane.rail.to[0], shiftLng(lane.rail.to[1])]], {
              pane: "routes",
              color: lane.colour || COLORS[lane.band] || COLORS.Fallback,
              weight: fallback ? 1 : Math.max(1.2, weight * 0.65),
              opacity: fallback ? 0.45 : 0.8,
              dashArray: "5 4"
            }).addTo(routeGroup);
          }

          // a drawn lane is only a couple of pixels wide, so a finger or a
          // cursor easily misses it: this invisible band is the real target
          var hit = L.polyline(path, {
            pane: "routes", color: "#000000", opacity: 0, weight: 20, interactive: true
          }).addTo(routeGroup);
          hit.bindTooltip(lane.tip || (lane.name + " · " + lane.band + " risk"), { sticky: true, className: "ss-tip" + (theme === "dark" ? " ss-tip-dark" : "") });
          hit.on("click", function () { if (onLane) onLane(lane); });
          hit.on("mouseover", function () { line.setStyle({ weight: weight + 2.4, opacity: 1 }); });
          hit.on("mouseout", function () { line.setStyle({ weight: weight, opacity: fallback ? 0.55 : 0.95 }); });
          lane._line = line;
          var boxPts = path.slice();
          if (lane.rail) {
            boxPts.push([lane.rail.from[0], shiftLng(lane.rail.from[1])]);
            boxPts.push([lane.rail.to[0], shiftLng(lane.rail.to[1])]);
          }
          lane._bounds = bounds(boxPts);
          if (lane.ports && lane.ports.length >= 2) {
            lane.ports[0].lat = path[0][0]; lane.ports[0].lng = path[0][1];
            lane.ports[lane.ports.length - 1].lat = path[path.length - 1][0];
            lane.ports[lane.ports.length - 1].lng = path[path.length - 1][1];
          }
        });

      drawPorts(lanes);
      map.invalidateSize();
      var live = lanes.filter(function (l) { return l.status !== "fallback" && l._bounds; });
      var use = live.length ? live : lanes.filter(function (l) { return l._bounds; });
      var all = [];
      use.forEach(function (l) { all.push(l._bounds.getSouthWest(), l._bounds.getNorthEast()); });
      var box = L.latLngBounds(all);
      map.fitBounds(box, { padding: [30, 30] });
      map.setMaxBounds(box);
      toggleLabels();
    }

    var THREAT_COLORS = { High: "#c2483b", Elevated: "#e09b3d", Moderate: "#d6b25c", Low: "#8a8172" };
    var CATEGORY_COLORS = { environmental: "#6fae9a", political: "#c2483b", economic: "#d6b25c" };

    var onThreat = null;
    var onLane = null;

    function setThreats(threats) {
      threatGroup.clearLayers();
      (threats || []).forEach(function (threat) {
        var colour = CATEGORY_COLORS[threat.category] || "#8a8172";
        var size = threat.level === "High" ? 17 : threat.level === "Elevated" ? 14 : threat.level === "Moderate" ? 11 : 9;
        var marker = L.marker([threat.lat, shiftLng(threat.lon)], {
          pane: "routes",
          icon: L.divIcon({
            className: "ss-threat" + (threat.standing ? " ss-standing" : ""),
            html: '<span class="ss-threat-dot" style="width:' + size + "px;height:" + size +
                  "px;border-color:" + colour + ";background:" + (threat.standing ? "transparent" : (theme === "dark" ? "#100e0b" : "#fcfbf7")) +
                  '"><i style="background:' + colour + '"></i></span>',
            iconSize: [size, size],
            iconAnchor: [size / 2, size / 2]
          })
        }).addTo(threatGroup);
        var popup = '<div class="pop-band" style="color:' + colour + '">' + (threat.category || "environmental") +
          " · " + threat.level + '</div>' +
          '<div class="pop-title">' + threat.title + "</div>" +
          '<p class="pop-note">' + threat.basis + "</p>" +
          '<p class="pop-fix">' + threat.mitigation + "</p>" +
          '<p class="pop-src">' + threat.source + ", " + threat.date +
          ' &middot; <a href="' + threat.source_url + '" target="_blank" rel="noopener">source</a></p>';
        marker._record = popup;
        marker.on("click", function () { if (onThreat) onThreat(threat); });
        marker.bindTooltip((threat.standing ? "standing · " : "") + threat.kind + " · " + threat.level + " · " + (threat.lane_name || ""), { className: "ss-tip" + (theme === "dark" ? " ss-tip-dark" : "") });
      });
    }

    function focus(laneId) {
      var lane = current.filter(function (l) { return l.id === laneId; })[0];
      if (!lane || !lane._bounds) return;
      map.fitBounds(lane._bounds, { padding: [40, 40], maxZoom: 5 });
      if (lane._line && lane.popup) lane._line.openPopup();
    }

    map.on("zoomend", toggleLabels);

    return { map: map, draw: draw, focus: focus, setThreats: setThreats, palette: pal,
      setThreatHandler: function (fn) { onThreat = fn; },
      setLaneHandler: function (fn) { onLane = fn; } };
  }

  return { create: Map, colors: COLORS, threatColors: { High: "#c2483b", Elevated: "#e09b3d", Moderate: "#d6b25c", Low: "#8a8172" },
           categoryColors: { environmental: "#6fae9a", political: "#c2483b", economic: "#d6b25c" }, seaPath: seaPath };
})();
