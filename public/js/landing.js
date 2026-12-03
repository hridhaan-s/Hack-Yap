/* Hack Yap landing page. Vanilla JS, no build step.
   - hero: chrome speech bubble with a ">_" prompt in three.js (lazy dynamic import, SVG fallback)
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
      console.warn("[hack yap] 3D hero unavailable, using fallback.", err && err.message);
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

    // Speech bubble: rounded rect body + curved tail, extruded with a fat bevel.
    var W = 3.2, H = 2.3, R = 0.72;
    var x0 = -W / 2, x1 = W / 2, y0 = -H / 2, y1 = H / 2;
    var s = new THREE.Shape();
    s.moveTo(x0 + 1.05, y0);
    s.lineTo(x1 - R, y0);
    s.absarc(x1 - R, y0 + R, R, -Math.PI / 2, 0, false);
    s.lineTo(x1, y1 - R);
    s.absarc(x1 - R, y1 - R, R, 0, Math.PI / 2, false);
    s.lineTo(x0 + R, y1);
    s.absarc(x0 + R, y1 - R, R, Math.PI / 2, Math.PI, false);
    s.lineTo(x0, y0 + R * 0.6);
    s.quadraticCurveTo(x0, y0 - 0.32, x0 - 0.2, y0 - 0.78);          // down to the tail tip
    s.quadraticCurveTo(x0 + 0.62, y0 - 0.46, x0 + 1.05, y0);          // and back up

    // thin core + deep bevel = a soft, pillowy bubble instead of a flat slab
    var depth = 0.2, bevel = 0.46;
    var bubbleGeo = new THREE.ExtrudeGeometry(s, {
      depth: depth, curveSegments: 48,
      bevelEnabled: true, bevelThickness: bevel, bevelSize: 0.34, bevelSegments: 18
    });
    bubbleGeo.translate(0, 0, -depth / 2);
    var front = depth / 2 + bevel;

    // The extruded caps are flat, which reads as one big mirror. Instead of adding
    // geometry, bend the cap normals in the shader as if the face were a soft pillow
    // (superellipse falloff that hugs the rounded rect). The glyph sits on the
    // pillow's virtual surface.
    var BULGE = 0.34;
    function bulgeAt(x, y) {
      var u = x / (W / 2), v = y / (H / 2);
      var f = 1 - (u * u * u * u + v * v * v * v);
      return f > 0 ? BULGE * f * f : 0;
    }
    var pillow = {
      uFront: { value: front },
      uHalf: { value: new THREE.Vector2(W / 2, H / 2) },
      uBulge: { value: BULGE },
      uNM: { value: new THREE.Matrix3() }
    };

    var chrome = new THREE.MeshPhysicalMaterial({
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
    chrome.onBeforeCompile = function (shader) {
      Object.assign(shader.uniforms, pillow);
      shader.vertexShader = "varying vec3 vObj;\n" + shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\nvObj = position;");
      shader.fragmentShader = [
        "varying vec3 vObj;",
        "uniform float uFront;",
        "uniform vec2 uHalf;",
        "uniform float uBulge;",
        "uniform mat3 uNM;"
      ].join("\n") + "\n" + shader.fragmentShader.replace("#include <normal_fragment_begin>", [
        "#include <normal_fragment_begin>",
        "if (abs(vObj.z) > uFront - 0.002) {",
        "  vec2 q = vObj.xy / uHalf;",
        "  float f = 1.0 - (q.x*q.x*q.x*q.x + q.y*q.y*q.y*q.y);",
        "  if (f > 0.0) {",
        "    vec2 df = -4.0 * vec2(q.x*q.x*q.x / uHalf.x, q.y*q.y*q.y / uHalf.y);",
        "    vec2 g = uBulge * 2.0 * f * df;",
        "    float sz = sign(vObj.z);",
        "    vec3 on = normalize(vec3(-g.x, -g.y, sz));",
        "    normal = normalize(uNM * on);",
        "    nonPerturbedNormal = normal;",
        "  }",
        "}"
      ].join("\n"));
    };
    var ink = new THREE.MeshPhysicalMaterial({
      color: 0x07070b, metalness: 0.4, roughness: 0.22,
      clearcoat: 1, clearcoatRoughness: 0.08, envMapIntensity: 0.9
    });

    var group = new THREE.Group();     // tilt + float
    var body = new THREE.Group();      // squash when it "yaps"
    group.add(body);
    var bubble = new THREE.Mesh(bubbleGeo, chrome);
    var mv = new THREE.Matrix4();
    bubble.onBeforeRender = function (r, sc, cam) {
      mv.multiplyMatrices(cam.matrixWorldInverse, bubble.matrixWorld);
      pillow.uNM.value.getNormalMatrix(mv);
    };
    body.add(bubble);

    // ">_" prompt, built from capsules so the strokes have round caps and joints
    var stroke = 0.15;
    function segment(ax, ay, bx, by) {
      var dx = bx - ax, dy = by - ay, len = Math.sqrt(dx * dx + dy * dy);
      var g = new THREE.CapsuleGeometry(stroke, len, 8, 20);
      var m = new THREE.Mesh(g, ink);
      var mx = (ax + bx) / 2, my = (ay + by) / 2;
      m.position.set(mx, my, front + bulgeAt(mx, my) - 0.01);
      m.rotation.z = Math.atan2(dy, dx) - Math.PI / 2;
      m.scale.z = 0.55;
      return m;
    }
    var gx = -0.02;
    body.add(segment(gx - 0.82, 0.44, gx - 0.22, 0));
    body.add(segment(gx - 0.22, 0, gx - 0.82, -0.44));
    var cursor = segment(gx + 0.12, -0.44, gx + 0.86, -0.44);
    body.add(cursor);

    group.position.y = 0.2;
    group.rotation.set(0.12, -0.32, 0.04);
    scene.add(group);

    // sizing
    function resize() {
      var w = stage.clientWidth, h = stage.clientHeight;
      if (!w || !h) return;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      // keep the bubble fully in frame on narrow screens
      camera.position.z = w / h < 1.1 ? 8.4 * (1.1 / (w / h)) * 0.95 : 8.4;
      camera.updateProjectionMatrix();
    }
    resize();

    // mouse: tilt toward the pointer, and talk louder when it moves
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

    var running = false, visible = true, raf = 0, last = performance.now(), t = 0, blink = 0;
    function frame(now) {
      raf = 0;
      var dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt * (1 + energy * 1.2);
      energy *= Math.pow(0.35, dt);
      tilt.x += (target.y * 0.3 - tilt.x) * Math.min(1, dt * 3);
      tilt.y += (target.x * 0.5 - tilt.y) * Math.min(1, dt * 3);
      group.rotation.x = 0.12 + tilt.x;
      group.rotation.y = -0.32 + Math.sin(t * 0.35) * 0.3 + tilt.y;
      group.rotation.z = 0.04 + Math.sin(t * 0.23) * 0.04;
      group.position.y = 0.2 + Math.sin(t * 0.9) * 0.06;
      // "yap": a little talking squash, louder when the pointer moves
      var talk = Math.max(0, Math.sin(t * 7.5)) * (0.012 + energy * 0.05);
      body.scale.set(1 + talk, 1 - talk * 0.8, 1 + talk * 0.5);
      // blinking cursor
      blink += dt;
      cursor.visible = reduced || (blink % 1.06) < 0.62;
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
