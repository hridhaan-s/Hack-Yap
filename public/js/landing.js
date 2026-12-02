/* Frequency landing page. Vanilla JS, no build step.
   - hero: chrome "≋" sound-wave glyph in three.js (lazy dynamic import, SVG fallback)
   - vibes-based benchmark bars with replay
   - marquee rows */
(function () {
  "use strict";

  var reduceMQ = window.matchMedia("(prefers-reduced-motion: reduce)");
  var reduced = reduceMQ.matches;

  /* ------------------------------------------------------------ hero */
  function hasWebGL() {
    try {
      var c = document.createElement("canvas");
      return !!(window.WebGL2RenderingContext && c.getContext("webgl2"));
    } catch (e) { return false; }
  }

  function initHero() {
    var stage = document.getElementById("stage");
    var canvas = document.getElementById("wave");
    if (!stage || !canvas || !hasWebGL()) return;

    Promise.all([
      import("three"),
      import("three/addons/environments/RoomEnvironment.js")
    ]).then(function (mods) {
      buildScene(mods[0], mods[1].RoomEnvironment, stage, canvas);
    }).catch(function (err) {
      // CDN blocked or offline: the SVG fallback is already on screen.
      console.warn("[frequency] 3D hero unavailable, using fallback.", err && err.message);
    });
  }

  function buildScene(THREE, RoomEnvironment, stage, canvas) {
    var renderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: "low-power" });
    } catch (e) { return; }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.outputColorSpace = THREE.SRGBColorSpace;

    var scene = new THREE.Scene();
    var pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;
    pmrem.dispose();

    var camera = new THREE.PerspectiveCamera(32, 1, 0.1, 50);
    camera.position.set(0, 0, 8.4);

    // a few coloured lights so the chrome picks up pastel streaks
    var l1 = new THREE.DirectionalLight(0xffa6d8, 2.2); l1.position.set(-4, 3, 3); scene.add(l1);
    var l2 = new THREE.DirectionalLight(0x8fd3ff, 2.0); l2.position.set(4, -2, 3); scene.add(l2);
    var l3 = new THREE.DirectionalLight(0xc8ffe0, 1.0); l3.position.set(0, 4, -3); scene.add(l3);

    // One capsule-shaped lathe, laid along x. The shader bends it into a wave.
    var R = 0.21, L = 3.1, pts = [], N = 220;
    for (var i = 0; i <= N; i++) {
      var y = -L / 2 - R + (i / N) * (L + 2 * R);
      var d = Math.max(0, Math.abs(y) - L / 2);
      var r = Math.sqrt(Math.max(0, R * R - d * d));
      pts.push(new THREE.Vector2(Math.max(r, 0.0001), y));
    }
    var geo = new THREE.LatheGeometry(pts, 56);
    geo.rotateZ(-Math.PI / 2);

    var shared = { uTime: { value: 0 }, uAmp: { value: 0.3 } };
    var group = new THREE.Group();
    var rows = [0.68, 0, -0.68];

    rows.forEach(function (yOff, idx) {
      var mat = new THREE.MeshPhysicalMaterial({
        color: 0x9ea2b0,
        metalness: 1,
        roughness: 0.14,
        clearcoat: 1,
        clearcoatRoughness: 0.06,
        iridescence: 1,
        iridescenceIOR: 1.55,
        iridescenceThicknessRange: [180, 720],
        envMapIntensity: 1.25
      });
      var phase = { value: idx * 0.55 };
      mat.onBeforeCompile = function (shader) {
        shader.uniforms.uTime = shared.uTime;
        shader.uniforms.uAmp = shared.uAmp;
        shader.uniforms.uPhase = phase;
        shader.vertexShader = "uniform float uTime;\nuniform float uAmp;\nuniform float uPhase;\n" +
          shader.vertexShader
            .replace("#include <beginnormal_vertex>", [
              "#include <beginnormal_vertex>",
              "float wk = 2.05;",
              "float wa = uAmp * (0.75 + 0.25 * cos(position.x * 0.9));",
              "float wp = position.x * wk + uTime + uPhase;",
              "float dfy = wa * wk * cos(wp);",
              "float dfz = -0.35 * wa * wk * sin(wp);",
              "objectNormal = normalize(vec3(objectNormal.x - dfy * objectNormal.y - dfz * objectNormal.z, objectNormal.y, objectNormal.z));"
            ].join("\n"))
            .replace("#include <begin_vertex>", [
              "#include <begin_vertex>",
              "transformed.y += wa * sin(wp);",
              "transformed.z += 0.35 * wa * cos(wp);"
            ].join("\n"));
      };
      var mesh = new THREE.Mesh(geo, mat);
      mesh.position.y = yOff;
      group.add(mesh);
    });
    group.rotation.set(0.18, -0.35, -0.06);
    scene.add(group);

    // sizing
    function resize() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // keep the glyph fully in frame on narrow screens
      camera.position.z = w / h < 1.25 ? 8.4 * (1.25 / (w / h)) * 0.9 : 8.4;
      camera.updateProjectionMatrix();
    }
    resize();

    // mouse: tilt toward the pointer, and "make noise" (bigger waves) when it moves
    var target = { x: 0, y: 0 }, tilt = { x: 0, y: 0 }, energy = 0, lastMove = 0;
    if (!reduced) {
      window.addEventListener("pointermove", function (e) {
        var nx = e.clientX / window.innerWidth * 2 - 1;
        var ny = e.clientY / window.innerHeight * 2 - 1;
        var dx = nx - target.x, dy = ny - target.y;
        energy = Math.min(1, energy + Math.sqrt(dx * dx + dy * dy) * 1.6);
        target.x = nx; target.y = ny;
        lastMove = performance.now();
      }, { passive: true });
    }

    var running = false, visible = true, raf = 0, last = performance.now(), t = 0;
    function frame(now) {
      raf = 0;
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt * (1.1 + energy * 1.8);
      energy *= Math.pow(0.35, dt);
      shared.uTime.value = t;
      shared.uAmp.value = 0.28 + energy * 0.16;
      tilt.x += (target.y * 0.28 - tilt.x) * Math.min(1, dt * 3);
      tilt.y += (target.x * 0.45 - tilt.y) * Math.min(1, dt * 3);
      group.rotation.x = 0.18 + tilt.x;
      group.rotation.y = -0.35 + Math.sin(t * 0.18) * 0.35 + tilt.y;
      group.rotation.z = -0.06 + Math.sin(t * 0.11) * 0.05;
      group.position.y = Math.sin(t * 0.6) * 0.05;
      renderer.render(scene, camera);
      if (running) raf = requestAnimationFrame(frame);
    }
    function start() {
      if (running || reduced) return;
      running = true; last = performance.now();
      raf = requestAnimationFrame(frame);
    }
    function stop() {
      running = false;
      if (raf) cancelAnimationFrame(raf), raf = 0;
    }
    function sync() { (visible && !document.hidden) ? start() : stop(); }

    // first frame, then reveal
    try { frame(performance.now()); } catch (e) { return; }
    stage.classList.add("is-3d");

    if ("IntersectionObserver" in window) {
      new IntersectionObserver(function (entries) {
        visible = entries[0].isIntersecting; sync();
      }).observe(stage);
    }
    document.addEventListener("visibilitychange", sync);
    window.addEventListener("resize", function () {
      resize();
      if (!running) renderer.render(scene, camera);
    });
    canvas.addEventListener("webglcontextlost", function (e) {
      e.preventDefault(); stop(); stage.classList.remove("is-3d");
    });
    reduceMQ.addEventListener && reduceMQ.addEventListener("change", function (e) {
      reduced = e.matches; reduced ? stop() : sync();
    });
    sync();
  }

  /* ------------------------------------------------------------ benchmark */
  function initBench() {
    var bench = document.getElementById("bench");
    var fast = document.getElementById("fast");
    if (!bench || !fast) return;
    var max = parseFloat(bench.querySelector(".bars").dataset.max);
    var fills = bench.querySelectorAll(".bar-row .fill");
    var nums = bench.querySelectorAll(".bar-row .num b");
    var minis = fast.querySelectorAll(".mb");
    var SLOW = 6; // replay at 6x slower than "real" so you can actually see it
    var raf = 0;

    function setMinis(on) {
      minis.forEach(function (mb, i) {
        var m = parseFloat(mb.dataset.max);
        mb.querySelectorAll(".fill").forEach(function (f, j) {
          var pct = Math.min(100, parseFloat(f.dataset.v) / m * 100);
          f.style.transition = on && !reduced ? "width " + (j ? 1.6 : 0.5) + "s cubic-bezier(.2,.7,.2,1) " + (i * 0.08) + "s" : "none";
          f.style.width = on ? pct + "%" : "0";
        });
      });
    }

    function play() {
      if (raf) cancelAnimationFrame(raf);
      fills.forEach(function (f) { f.style.width = "0"; });
      nums.forEach(function (n) { n.textContent = "0"; });
      setMinis(false);
      // force reflow so mini transitions restart
      void fast.offsetWidth;
      setMinis(true);

      if (reduced) {
        fills.forEach(function (f) { f.style.width = (parseFloat(f.dataset.v) / max * 100) + "%"; });
        nums.forEach(function (n) { n.textContent = n.dataset.v; });
        return;
      }
      var t0 = performance.now();
      function step(now) {
        var ms = (now - t0) / SLOW;
        var done = true;
        fills.forEach(function (f, i) {
          var v = parseFloat(f.dataset.v);
          var cur = Math.min(ms, v);
          if (cur < v) done = false;
          f.style.width = (cur / max * 100) + "%";
          nums[i].textContent = Math.round(cur);
        });
        raf = done ? 0 : requestAnimationFrame(step);
      }
      raf = requestAnimationFrame(step);
    }

    var played = false;
    if ("IntersectionObserver" in window) {
      var io = new IntersectionObserver(function (entries) {
        if (entries[0].isIntersecting && !played) { played = true; play(); io.disconnect(); }
      }, { threshold: 0.35 });
      io.observe(bench);
    } else { play(); }

    var btn = document.getElementById("replay");
    if (btn) btn.addEventListener("click", function () { played = true; play(); });
  }

  /* ------------------------------------------------------------ marquee */
  function initMarquee() {
    if (reduced) return; // rows stay put (and scroll by hand)
    document.querySelectorAll(".marquee").forEach(function (mq) {
      var row = mq.querySelector(".track-row");
      Array.prototype.slice.call(row.children).forEach(function (li) {
        var c = li.cloneNode(true);
        c.setAttribute("aria-hidden", "true");
        row.appendChild(c);
      });
      mq.classList.add("is-running");
      if ("IntersectionObserver" in window) {
        new IntersectionObserver(function (entries) {
          row.style.animationPlayState = entries[0].isIntersecting ? "" : "paused";
        }).observe(mq);
      }
    });
  }

  initHero();
  initBench();
  initMarquee();
})();
