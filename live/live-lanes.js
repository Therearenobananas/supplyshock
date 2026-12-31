/* Public live risk map: the world's trunk container lanes, scored against the
   current pull of environmental alerts and news-reported political and
   economic threats. Data comes from one static file, so nothing is fetched
   from a third party while someone is looking at it. */
(function () {
  var CATEGORY = { environmental: "#6fae9a", political: "#c2483b", economic: "#d6b25c" };
  var CATEGORY_LABEL = { environmental: "Environmental", political: "Political", economic: "Economic" };
  var LEVEL_ORDER = { High: 0, Elevated: 1, Moderate: 2, Low: 3 };

  function el(id) { return document.getElementById(id); }

  function shortDate(iso) {
    if (!iso) return "";
    var parts = iso.split("-");
    if (parts.length !== 3) return iso;
    var months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return parseInt(parts[2], 10) + " " + months[parseInt(parts[1], 10) - 1];
  }

  function escapeHtml(text) {
    return String(text == null ? "" : text).replace(/[&<>"]/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c];
    });
  }

  Promise.all([
    fetch("data/trunk-lanes.json").then(function (r) { return r.json(); }),
    fetch("threats.json").then(function (r) { return r.json(); })
  ]).then(function (results) {
    var config = results[0];
    var live = results[1];
    var threats = live.threats || [];
    var portIndex = {};
    (config.ports || []).forEach(function (p) { portIndex[p.name] = p; });

    var byLane = {};
    threats.forEach(function (t) { (byLane[t.lane] = byLane[t.lane] || []).push(t); });

    var lanes = config.lanes.map(function (lane) {
      var own = (byLane[lane.id] || []).slice().sort(function (a, b) {
        return (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]) || (b.score - a.score);
      });
      var worst = own[0];
      var colour = worst ? (CATEGORY[worst.category] || "#8a8172") : "#4a4438";
      var ports = (lane.ports || []).map(function (name) {
        var p = portIndex[name];
        return p ? { name: p.name, lat: p.lat, lng: p.lon, hub: !!p.hub } : null;
      }).filter(Boolean);
      var tip = lane.name + " · " + (worst ? worst.level + " " + (worst.category || "environmental") : "no live alerts") +
        (own.length ? " · " + own.length + " event" + (own.length === 1 ? "" : "s") : "");
      var popup = '<div class="pop-band" style="color:' + colour + '">' + escapeHtml(lane.name) + "</div>" +
        '<div class="pop-title">' + escapeHtml(lane.detail || "") + "</div>" +
        (own.length ? own.slice(0, 3).map(function (t) {
          return '<p class="pop-note"><b style="color:' + (CATEGORY[t.category] || "#fff") + '">' + t.level + "</b> · " +
            escapeHtml(t.kind) + " · " + escapeHtml(t.title) +
            ' <a href="' + escapeHtml(t.source_url) + '" target="_blank" rel="noopener">' + escapeHtml(t.source) +
            ", " + shortDate(t.date) + "</a></p>";
        }).join("") : '<p class="pop-note">No tracked event is inside range of this lane right now.</p>');
      return {
        id: lane.id, name: lane.name, detail: lane.detail, waypoints: lane.waypoints, ports: ports,
        status: "active", band: worst ? worst.level : "clear", colour: colour, tip: tip, popup: popup,
        events: own.length
      };
    });

    var map = SSMap.create(el("live-map"), { theme: "dark" });
    map.draw(lanes);
    map.setThreats(threats);
    if (map.setThreatHandler) map.setThreatHandler(function (t) { showThreat(t); });
    if (map.setLaneHandler) map.setLaneHandler(function (lane) { showLane(lane); });
    // the plate is sometimes measured before the webfont lands; remeasure once
    setTimeout(function () { map.map.invalidateSize(); }, 250);

    var index = live.index || { value: 0, band: "Low", counts: {}, by_category: {} };
    el("live-index").textContent = index.value;
    el("live-index-band").textContent = index.band;
    el("live-index-band").style.color = index.band === "High" ? "#c2483b" :
      index.band === "Elevated" ? "#e09b3d" : index.band === "Moderate" ? "#d6b25c" : "#6fae9a";

    var counts = index.by_category || {};
    el("live-counts").innerHTML = ["environmental", "political", "economic"].map(function (cat) {
      return '<span class="live-chip"><i style="background:' + CATEGORY[cat] + '"></i>' +
        CATEGORY_LABEL[cat] + " <b>" + (counts[cat] || 0) + "</b></span>";
    }).join("");

    var when = live.generated_at ? new Date(live.generated_at) : new Date();
    el("live-stamp").textContent = when.toLocaleString("en-CA", {
      month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
    });

    function showThreat(t) {
      var box = el("live-detail");
      if (!box) return;
      var colour = (SSMap.threatCategories && SSMap.threatCategories[t.category]) || "#d6b25c";
      box.innerHTML =
        '<button class="live-detail-close" type="button" aria-label="Close">&times;</button>' +
        '<div class="live-detail-band" style="color:' + colour + '">' + (t.category || "environmental") + " &middot; " + t.level + '</div>' +
        '<div class="live-detail-title">' + t.title + '</div>' +
        '<p class="live-detail-note">' + t.basis + '</p>' +
        '<p class="live-detail-fix">' + t.mitigation + '</p>' +
        '<p class="live-detail-src">' + t.source + ", " + t.date +
        ' &middot; <a href="' + t.source_url + '" target="_blank" rel="noopener">read the article</a></p>';
      box.hidden = false;
      box.querySelector(".live-detail-close").addEventListener("click", function () { box.hidden = true; });
      box.scrollTop = 0;
    }

    function showLane(lane) {
      var box = el("live-detail");
      if (!box) return;
      var own = (byLane[lane.id] || []).slice().sort(function (a, b) {
        return (LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level]) || (b.score - a.score);
      });
      var colour = CATEGORY[(own[0] || {}).category] || "#4a4438";
      var rows = own.slice(0, 4).map(function (t) {
        return '<p class="live-detail-note"><b style="color:' + (CATEGORY[t.category] || "#fff") + '">' + t.level + "</b> · " +
          escapeHtml(t.kind) + " · " + escapeHtml(t.title) +
          (t.source_url ? ' <a href="' + escapeHtml(t.source_url) + '" target="_blank" rel="noopener">' + escapeHtml(t.source) + ", " + shortDate(t.date) + "</a>" : "") + "</p>";
      }).join("");
      box.innerHTML =
        '<button class="live-detail-close" type="button" aria-label="Close">&times;</button>' +
        '<div class="live-detail-band" style="color:' + colour + '">' + escapeHtml(lane.name) + " &middot; " +
        (own.length ? own.length + (own.length === 1 ? " threat" : " threats") : "clear") + '</div>' +
        '<div class="live-detail-title">' + escapeHtml(lane.detail || "") + '</div>' +
        (rows || '<p class="live-detail-note">No tracked event is inside range of this lane right now.</p>');
      box.hidden = false;
      box.querySelector(".live-detail-close").addEventListener("click", function () { box.hidden = true; });
      box.scrollTop = 0;
    }

    var standingNote = el("live-standing");
    if (standingNote) {
      var standing = threats.filter(function (t) { return t.standing; });
      standingNote.innerHTML = standing.length
        ? "<b>" + standing.length + " standing conditions</b> on these lanes, from " + (live.standing_as_of || "the last check") +
          ". Dashed markers. They stay on the map between news cycles and are left out of the index."
        : "";
    }

    el("live-list").innerHTML = threats.slice(0, 5).map(function (t) {
      var colour = CATEGORY[t.category] || "#8a8172";
      return '<li><a href="' + escapeHtml(t.source_url) + '" target="_blank" rel="noopener">' +
        '<i class="dot" style="background:' + colour + '"></i>' +
        '<span class="row"><b>' + escapeHtml(t.title) + "</b>" +
        "<span>" + escapeHtml(t.kind) + " · " + escapeHtml(t.lane_name || "") + " · " +
        t.level + " · " + escapeHtml(t.source) + ", " + shortDate(t.date) + "</span></span></a></li>";
    }).join("");

    var laneList = el("live-lanes");
    if (laneList) {
      laneList.innerHTML = lanes.map(function (lane) {
        return '<li data-lane="' + lane.id + '"><i class="dot" style="background:' + lane.colour + '"></i>' +
          "<span class=\"row\"><b>" + escapeHtml(lane.name) + "</b><span>" +
          (lane.events ? lane.band + " · " + lane.events + " live" : "clear right now") + "</span></span></li>";
      }).join("");
      Array.prototype.forEach.call(laneList.querySelectorAll("li"), function (li) {
        li.addEventListener("click", function () { map.focus(li.getAttribute("data-lane")); });
      });
    }
  }).catch(function (error) {
    var box = el("live-sum");
    if (box) box.textContent = "The live layer could not load just now. The rest of the page is unaffected.";
    if (window.console) console.error(error);
  });
})();
