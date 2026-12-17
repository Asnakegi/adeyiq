/* AdeyIQ site: sticky nav state, mobile menu and scroll reveals for the public pages (home, aircraft data, privacy).
   Nothing here sends data anywhere. */
(function () {
  "use strict";
  var nav = document.getElementById("nav");
  if (nav) {
    var onScroll = function () { nav.classList.toggle("stuck", window.scrollY > 8); };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    var btn = document.getElementById("menuBtn"), panel = document.getElementById("mpanel");
    if (btn && panel) {
      var setOpen = function (open) {
        panel.hidden = !open;
        btn.setAttribute("aria-expanded", String(open));
        nav.classList.toggle("open", open);
      };
      btn.addEventListener("click", function () { setOpen(panel.hidden); });
      /* close after choosing anything in the panel, on Escape, and when the window grows past the mobile layout */
      panel.addEventListener("click", function (e) { if (e.target.closest("a,button")) setOpen(false); });
      document.addEventListener("keydown", function (e) { if (e.key === "Escape" && !panel.hidden) { setOpen(false); btn.focus(); } });
      window.matchMedia("(min-width: 961px)").addEventListener("change", function (m) { if (m.matches) setOpen(false); });
    }
  }
  /* scroll reveals: elements with .rv fade in once; without IntersectionObserver they are shown at once */
  var els = [].slice.call(document.querySelectorAll(".rv"));
  if (!("IntersectionObserver" in window)) { els.forEach(function (e) { e.classList.add("in"); }); return; }
  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (en) { if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); } });
  }, { rootMargin: "0px 0px -8% 0px", threshold: 0.08 });
  els.forEach(function (e) { io.observe(e); });
  /* safety net: anything still hidden after 2.5 s (e.g. printed or captured pages) is shown */
  setTimeout(function () { els.forEach(function (e) { var r = e.getBoundingClientRect(); if (r.top < innerHeight) e.classList.add("in"); }); }, 2500);
})();
