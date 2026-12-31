// Subtle entrance motion, and nothing else. Respects reduced-motion.
(function () {
  function run() {
    var els = Array.prototype.slice.call(document.querySelectorAll(
      "section > .wrap > *, .proof-grid > *, .gallery figure, .plan, .card, .step, .hero .wrap > *"
    ));
    els.forEach(function (el) { el.classList.add("reveal"); });
    var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce || !("IntersectionObserver" in window)) {
      els.forEach(function (el) { el.classList.add("in"); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          io.unobserve(entry.target);
        }
      });
    }, { rootMargin: "0px 0px -6% 0px", threshold: 0.06 });
    els.forEach(function (el) { io.observe(el); });
    // anything already in view on load shows immediately
    requestAnimationFrame(function () {
      els.forEach(function (el) {
        var box = el.getBoundingClientRect();
        if (box.top < window.innerHeight * 0.95) el.classList.add("in");
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();
