/* Space Mission Tracker — script.js
   Features:
   - Fetch upcoming launches from Launch Library 2 (with timeout & cache)
   - Live next-launch countdown
   - Search (Enter + button)
   - Agency & month filters
   - Mission cards and timeline
   - Modal with details + Add-to-calendar (.ics)
   - Leaflet map with launch site pins
   - Three.js globe with pins (tries multiple textures to avoid black screen)
   - Theme toggle (persisted), install prompt wiring
   - Particles + AOS animations
*/

(() => {
  /* ---------- Config ---------- */
  const API = 'https://ll.thespacedevs.com/2.2.0/launch/upcoming/?limit=80&hide_recent_previous=true';
  const CACHE_KEY = 'atlas_tracker_v1';
  const TEXTURE_CANDIDATES = [
    'https://raw.githubusercontent.com/creotiv/threejs-earth/refs/heads/master/img/2_no_clouds_4k.jpg',
    'https://threejs.org/examples/textures/land_ocean_ice_cloud_2048.jpg',
    'https://threejsfundamentals.org/threejs/resources/images/earth-day.jpg'
  ];
  const FALLBACK = [
    { id:'demo1', name:'Demo Starlink (SpaceX)', net:'2025-09-05T18:45:00Z', pad:{ name:'LC-39A, KSC', latitude:28.608, longitude:-80.604 }, launch_service_provider:{ name:'SpaceX' }, image:'https://images.unsplash.com/photo-1581091215367-59ab6dcef584?q=80&w=1400&auto=format&fit=crop', mission:{ description:'Demo Starlink rideshare' } },
    { id:'demo2', name:'Demo SSLV (ISRO)', net:'2025-08-29T10:30:00Z', pad:{ name:'Satish Dhawan Space Centre', latitude:13.7199, longitude:80.2304 }, launch_service_provider:{ name:'ISRO' }, image:'https://images.unsplash.com/photo-1581093588401-16ecb0113a6b?q=80&w=1400&auto=format&fit=crop', mission:{ description:'Demo SSLV smallsat launch' } }
  ];

  /* ---------- Elements ---------- */
  const els = {
    loader: document.getElementById('loader'),
    nextName: document.getElementById('nextName'),
    nextMeta: document.getElementById('nextMeta'),
    cd_d: document.getElementById('cd_d'),
    cd_h: document.getElementById('cd_h'),
    cd_m: document.getElementById('cd_m'),
    cd_s: document.getElementById('cd_s'),
    searchInput: document.getElementById('searchInput'),
    searchBtn: document.getElementById('searchBtn'),
    resetBtn: document.getElementById('resetBtn'),
    agencyFilter: document.getElementById('agencyFilter'),
    monthFilter: document.getElementById('monthFilter'),
    missionGrid: document.getElementById('missionGrid'),
    timelineList: document.getElementById('timelineList'),
    missionModal: document.getElementById('missionModal'),
    themeToggle: document.getElementById('themeToggle'),
    installBtn: document.getElementById('installBtn'),
    mapContainer: document.getElementById('mapContainer'),
    earthCanvas: document.getElementById('earthCanvas')
  };

  /* ---------- State ---------- */
  let launches = [];
  let filtered = [];
  let countdownInterval = null;
  let map = null;
  let mapMarkers = [];
  let globeObj = null;
  let deferredPrompt = null;

  /* ---------- Utility ---------- */
  const fmtLocal = iso => {
    try {
      return new Intl.DateTimeFormat('en-IN', { dateStyle:'medium', timeStyle:'short', timeZone:'Asia/Kolkata' }).format(new Date(iso));
    } catch { return iso || '—'; }
  };
  const safe = (v,d='—') => v || d;
  const pad = n => String(n).padStart(2,'0');
  const escapeHtml = s => String(s||'').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

  /* ---------- Init visuals ---------- */
  function initVisuals(){
    // Particles (if library present)
    if(window.particlesJS) {
      try {
        particlesJS('particles-js', {
          "particles": { "number": { "value": 60 }, "size": { "value": 2 }, "move": { "speed": 0.6 }, "line_linked": { "enable": false }, "color": { "value": "#00ffe0" } },
          "interactivity": { "events": { "onhover": { "enable": false } } }
        });
      } catch(e) { console.warn('particles failed', e); }
    }
    if(window.AOS) AOS.init({ duration: 700, once: true });
  }

  /* ---------- Theme ---------- */
  function initTheme(){
    const saved = localStorage.getItem('sm_theme');
    if(saved === 'light') document.body.classList.add('light');
    if(els.themeToggle) els.themeToggle.addEventListener('click', () => {
      document.body.classList.toggle('light');
      localStorage.setItem('sm_theme', document.body.classList.contains('light') ? 'light' : 'dark');
    });
  }

  /* ---------- Fetch Launches (timeout + cache) ---------- */
  async function fetchWithTimeout(url, ms=7000){
    const controller = new AbortController();
    const id = setTimeout(()=> controller.abort(), ms);
    try {
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(id);
      if(!res.ok) throw new Error('API '+res.status);
      const json = await res.json();
      return json;
    } catch(err){ clearTimeout(id); throw err; }
  }

  async function loadLaunches(){
    try {
      const json = await fetchWithTimeout(API, 8000);
      launches = (json.results || []).filter(Boolean).sort((a,b)=> new Date(a.net) - new Date(b.net));
      localStorage.setItem(CACHE_KEY, JSON.stringify({ ts: Date.now(), launches }));
    } catch(err) {
      console.warn('Fetch failed:', err?.message || err);
      const cached = localStorage.getItem(CACHE_KEY);
      if(cached) {
        try { launches = JSON.parse(cached).launches || FALLBACK; }
        catch { launches = FALLBACK; }
      } else launches = FALLBACK;
    }
    renderAll();
    if(els.loader) { els.loader.style.opacity = 0; setTimeout(()=> els.loader.style.display='none', 600); }
  }

  /* ---------- Render Next + Countdown ---------- */
  function renderNext(){
    const now = new Date();
    const next = launches.find(l => new Date(l.net) > now) || launches[0];
    if(!next) {
      els.nextName.textContent = 'No upcoming launches';
      els.nextMeta.textContent = '—';
      setCountdown(null);
      return;
    }
    els.nextName.textContent = next.name || 'Upcoming Mission';
    els.nextMeta.textContent = `${safe(next.launch_service_provider?.name)} • ${fmtLocal(next.net)} • ${safe(next.pad?.name)}`;
    setCountdown(next.net);
  }

  function setCountdown(iso){
    clearInterval(countdownInterval);
    if(!iso) { ['cd_d','cd_h','cd_m','cd_s'].forEach(id => document.getElementById(id).textContent='--'); return; }
    function tick(){
      const diff = new Date(iso) - new Date();
      const t = Math.max(0, diff);
      const d = Math.floor(t / (1000*60*60*24));
      const h = Math.floor((t / (1000*60*60)) % 24);
      const m = Math.floor((t / (1000*60)) % 60);
      const s = Math.floor((t / 1000) % 60);
      els.cd_d.textContent = pad(d); els.cd_h.textContent = pad(h); els.cd_m.textContent = pad(m); els.cd_s.textContent = pad(s);
    }
    tick();
    countdownInterval = setInterval(tick, 1000);
  }

  /* ---------- Filters ---------- */
  function buildFilters(){
    const agencies = [...new Set(launches.map(l => l.launch_service_provider?.name).filter(Boolean))].sort();
    els.agencyFilter.innerHTML = '<option value="">All agencies</option>' + agencies.map(a => `<option value="${a}">${a}</option>`).join('');
    const months = [...new Set(launches.map(l => {
      if(!l.net) return null;
      return new Date(l.net).toISOString().slice(0,7);
    }).filter(Boolean))].sort();
    // monthFilter input's min attribute is optional; we keep blank default
    els.monthFilter.value = '';
  }

  /* ---------- Render Grid & Timeline ---------- */
  function renderGrid(list){
    const html = list.map(l => {
      const img = l.image || l.infographic || l.launch_service_provider?.logo_url || 'https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?q=80&w=1400&auto=format&fit=crop';
      return `
        <article class="card">
          <img loading="lazy" src="${img}" alt="${escapeHtml(l.name)}">
          <div class="card-body">
            <div class="chip">${safe(l.launch_service_provider?.name)}</div>
            <h4>${escapeHtml(l.name)}</h4>
            <div class="meta">${fmtLocal(l.net)}</div>
            <div class="meta">${safe(l.pad?.name)}</div>
            <div style="margin-top:10px;display:flex;gap:8px">
              <button class="btn view-detail" data-id="${l.id}">View Details</button>
              <button class="btn alt add-calendar" data-id="${l.id}">Add to Calendar</button>
            </div>
          </div>
        </article>`;
    }).join('') || `<div class="card"><div class="card-body">No missions found.</div></div>`;
    els.missionGrid.innerHTML = html;

    // wire
    els.missionGrid.querySelectorAll('.view-detail').forEach(b => b.addEventListener('click', e => {
      const id = e.currentTarget.getAttribute('data-id'); openModalById(id);
    }));
    els.missionGrid.querySelectorAll('.add-calendar').forEach(b => b.addEventListener('click', e => {
      const id = e.currentTarget.getAttribute('data-id'); const it = launches.find(x => String(x.id) === String(id)); if(it) downloadICS(it);
    }));
  }

  function renderTimeline(list){
    els.timelineList.innerHTML = list.map(l => `<li><strong>${fmtLocal(l.net)}</strong> — ${escapeHtml(l.name)}</li>`).join('') || '<li>No timeline entries</li>';
  }


  // Limit how many cards show initially
const missionGrid = document.getElementById('missionGrid');
const viewMoreBtn = document.getElementById('viewMoreBtn');

function limitCards() {
  const cards = missionGrid.querySelectorAll('.mission-card'); // adjust if your card class name differs
  const visibleCount = 8; // how many cards to show first

  cards.forEach((card, index) => {
    if (index >= visibleCount) {
      card.style.display = 'none';
    }
  });

  // if total cards <= visibleCount, hide the button
  if (cards.length <= visibleCount) {
    viewMoreBtn.style.display = 'none';
  } else {
    viewMoreBtn.style.display = 'inline-block';
  }
}

viewMoreBtn.addEventListener('click', () => {
  const cards = missionGrid.querySelectorAll('.mission-card');
  cards.forEach(card => {
    card.style.display = 'block'; // show all cards
  });
  viewMoreBtn.style.display = 'none'; // hide the button
});

// Call limitCards after cards are added
// Example:
setTimeout(limitCards, 1500); // adjust timing to after your cards load



  /* ---------- Search + Apply Filters ---------- */
  function applyFilters(){
    const q = (els.searchInput.value || '').toLowerCase().trim();
    const agency = els.agencyFilter.value;
    const month = els.monthFilter.value; // YYYY-MM
    filtered = launches.slice();
    if(q) filtered = filtered.filter(l => (l.name||'').toLowerCase().includes(q) || (l.pad?.name||'').toLowerCase().includes(q) || (l.launch_service_provider?.name||'').toLowerCase().includes(q));
    if(agency) filtered = filtered.filter(l => l.launch_service_provider?.name === agency);
    if(month) filtered = filtered.filter(l => new Date(l.net).toISOString().slice(0,7) === month);
    renderGrid(filtered); renderTimeline(filtered); plotMap(filtered); plotGlobe(filtered);
  }

  function resetFilters(){
    els.searchInput.value = ''; els.agencyFilter.value = ''; els.monthFilter.value = ''; applyFilters();
  }

  /* ---------- Modal ---------- */
  function openModalById(id){
    const it = launches.find(l => String(l.id) === String(id));
    if(!it) return;
    openModal(it);
  }
  function openModal(item){
    const dlg = els.missionModal;
    const when = fmtLocal(item.net);
    const html = `
      <div style="display:flex;gap:12px;align-items:flex-start">
        <img src="${item.image||item.infographic||'https://images.unsplash.com/photo-1446776811953-b23d57bd21aa?q=80&w=1400&auto=format&fit=crop'}" style="width:220px;height:140px;object-fit:cover;border-radius:8px;" alt="">
        <div style="flex:1">
          <h3 style="margin:0 0 6px 0">${escapeHtml(item.name)}</h3>
          <div style="color:var(--muted); margin-bottom:8px">${when} • ${safe(item.pad?.name)}</div>
          <div style="margin-bottom:8px">${escapeHtml(item.mission?.description || item.name || '')}</div>
          <div style="display:flex;gap:8px">
            <button id="modalAddCal" class="btn">Add to Calendar</button>
            ${item.webcast_live ? `<a class="btn primary" href="${item.webcast_live}" target="_blank" rel="noopener">Watch Live</a>` : ''}
            <button id="modalClose" class="btn alt">Close</button>
          </div>
        </div>
      </div>`;
    dlg.innerHTML = html;
    dlg.showModal();
    document.getElementById('modalClose').addEventListener('click', ()=> dlg.close());
    document.getElementById('modalAddCal').addEventListener('click', ()=> downloadICS(item));
  }

  /* ---------- Add to Calendar (.ics) ---------- */
  function toUTCStringForICS(dt) {
    return dt.getUTCFullYear()+pad(dt.getUTCMonth()+1)+pad(dt.getUTCDate())+'T'+pad(dt.getUTCHours())+pad(dt.getUTCMinutes())+'00Z';
  }
  function downloadICS(item){
    const start = new Date(item.net);
    const end = new Date(start.getTime() + (60*60*1000));
    const ics = `BEGIN:VCALENDAR
VERSION:2.0
PRODID:-//SpaceMissionTracker//EN
BEGIN:VEVENT
UID:${(item.id||item.name).toString().replace(/\s/g,'_')}@smtracker
DTSTAMP:${toUTCStringForICS(new Date())}
DTSTART:${toUTCStringForICS(start)}
DTEND:${toUTCStringForICS(end)}
SUMMARY:${item.name}
DESCRIPTION:${(item.mission?.description||'').replace(/\\n/g,' ')}
LOCATION:${safe(item.pad?.name)}
END:VEVENT
END:VCALENDAR`;
    const blob = new Blob([ics], { type: 'text/calendar' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = `${(item.name||'launch').replace(/[^\w\-]/g,'_')}.ics`;
    document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
  }

  /* ---------- Map (Leaflet) ---------- */
  function initMap(){
    if(typeof L === 'undefined') { console.warn('Leaflet missing'); return; }
    if(!map) {
      map = L.map('mapContainer', { zoomControl:true }).setView([20,0], 2);
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution:'© OpenStreetMap' }).addTo(map);
    }
  }
  function plotMap(list){
    if(!map) return;
    mapMarkers.forEach(m => map.removeLayer(m)); mapMarkers = [];
    const pts = [];
    list.forEach(l => {
      const lat = Number(l.pad?.latitude), lon = Number(l.pad?.longitude);
      if(!isFinite(lat) || !isFinite(lon)) return;
      const mk = L.marker([lat,lon]).addTo(map).bindPopup(`<b>${l.name}</b><br>${fmtLocal(l.net)}<br>${safe(l.pad?.name)}`);
      mapMarkers.push(mk); pts.push([lat,lon]);
    });
    if(pts.length) { const group = L.featureGroup(mapMarkers); map.fitBounds(group.getBounds().pad(0.25)); }
  }

  /* ---------- Three.js Globe ---------- */
  function initGlobe(){
    if(typeof THREE === 'undefined') { console.warn('Three missing'); return; }
    const container = els.earthCanvas;
    container.innerHTML = '';
    const width = container.clientWidth || window.innerWidth;
    const height = 420;
    const renderer = new THREE.WebGLRenderer({ antialias:true, alpha:true });
    renderer.setSize(width, height); renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(35, width/height, 0.1, 1000); camera.position.z = 2.2;
    scene.add(new THREE.AmbientLight(0xffffff,2.5));
    const dlight = new THREE.DirectionalLight(0xffffff, 3); dlight.position.set(5,3,5); scene.add(dlight);

    const geo = new THREE.SphereGeometry(1, 64, 64);
    const loader = new THREE.TextureLoader();
    loader.crossOrigin = '';

    // set fallback material first (solid color) to avoid black screen
    const mat = new THREE.MeshPhongMaterial({ color: 0x66b3ff, shininess: 40});
    const earth = new THREE.Mesh(geo, mat); scene.add(earth);

    // try textures sequentially
    (function tryTex(i){
      if(i >= TEXTURE_CANDIDATES.length) return;
      loader.load(TEXTURE_CANDIDATES[i],
        (tex) => { earth.material.map = tex; earth.material.needsUpdate = true; },
        undefined,
        () => { tryTex(i+1); }
      );
    })(0);

    globeObj = { scene, renderer, camera, earth, pins: [] };

    function animate(){ requestAnimationFrame(animate); earth.rotation.y += 0.0009; renderer.render(scene, camera); }
    animate();

    window.addEventListener('resize', () => {
      const w = container.clientWidth || window.innerWidth; renderer.setSize(w, height); camera.aspect = w/height; camera.updateProjectionMatrix();
    });
  }

  function latLngToVec3(lat, lon, r=1.01){
    const phi = (90 - lat) * (Math.PI/180);
    const theta = (lon + 180) * (Math.PI/180);
    const x = -r * Math.sin(phi) * Math.cos(theta);
    const z = r * Math.sin(phi) * Math.sin(theta);
    const y = r * Math.cos(phi);
    return new THREE.Vector3(x,y,z);
  }

  function plotGlobe(list){
    if(!globeObj) return;
    globeObj.pins.forEach(p=>globeObj.scene.remove(p)); globeObj.pins = [];
    const pinGeo = new THREE.SphereGeometry(0.012, 8, 8);
    const pinMat = new THREE.MeshBasicMaterial({ color: 0x00ffe0 });
    list.forEach(l => {
      const lat = Number(l.pad?.latitude), lon = Number(l.pad?.longitude);
      if(!isFinite(lat) || !isFinite(lon)) return;
      const pin = new THREE.Mesh(pinGeo, pinMat); pin.position.copy(latLngToVec3(lat, lon));
      globeObj.scene.add(pin); globeObj.pins.push(pin);
    });
  }

  /* ---------- Service worker & install prompt ---------- */
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); deferredPrompt = e; if(els.installBtn) els.installBtn.classList.remove('hidden');
  });
  if(els.installBtn) els.installBtn.addEventListener('click', async () => {
    if(!deferredPrompt) return;
    deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    deferredPrompt = null; els.installBtn.classList.add('hidden');
  });

  if('serviceWorker' in navigator) {
    navigator.serviceWorker.register('service-worker.js').catch(e => console.warn('SW reg failed', e));
  }

  /* ---------- Wiring UI ---------- */
  function wire() {
    els.searchBtn && els.searchBtn.addEventListener('click', applyFilters);
    els.searchInput && els.searchInput.addEventListener('keypress', (e) => { if(e.key === 'Enter') applyFilters(); });
    els.resetBtn && els.resetBtn.addEventListener('click', resetFilters);
    els.agencyFilter && els.agencyFilter.addEventListener('change', applyFilters);
    els.monthFilter && els.monthFilter.addEventListener('change', applyFilters);
    if(els.themeToggle) initTheme();
  }

  /* ---------- Master render ---------- */
  function renderAll(){
    renderNext();
    buildFilters();
    applyFilters();
    initMap();
    if(!globeObj) initGlobe();
  }

  /* ---------- Map init ---------- */
  function initMap(){ if(typeof L === 'undefined') return; if(!map) { map = L.map('mapContainer').setView([20,0], 2); L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', { attribution:'© OpenStreetMap' }).addTo(map); } }

  /* ---------- Boot ---------- */
  initVisuals(); wire(); loadLaunches();

  /* ---------- Expose for debugging ---------- */
  window._SM = { launches, applyFilters, loadLaunches };
})();




// 🔐 Modal elements
const modal = document.getElementById("authModal");
const loginBtn = document.getElementById("loginBtn");
const closeBtn = document.querySelector(".close");
const authForm = document.getElementById("authForm");
const modalTitle = document.getElementById("modalTitle");
const authBtn = document.getElementById("authBtn");
const toggleAuth = document.getElementById("toggleAuth");
const switchToRegister = document.getElementById("switchToRegister");

let isLogin = true;

// Show modal
loginBtn.addEventListener("click", () => {
  modal.style.display = "flex";
  isLogin = true;
  modalTitle.textContent = "Login";
  authBtn.textContent = "Login";
  toggleAuth.innerHTML = `Don't have an account? <a href="#" id="switchToRegister">Register</a>`;
});

// Close modal
closeBtn.addEventListener("click", () => modal.style.display = "none");
window.addEventListener("click", e => { if(e.target === modal) modal.style.display = "none"; });

// Handle login/register
authForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const username = document.getElementById("username").value;
  const password = document.getElementById("password").value;

  if(isLogin) {
    // Check if user exists
    const storedUser = localStorage.getItem(username);
    if(storedUser && storedUser === password) {
      alert("✅ Login successful!");
      modal.style.display = "none";
      loginBtn.textContent = `Hi, ${username}`;
    } else {
      alert("❌ Invalid username or password!");
    }
  } else {
    // Register new user
    if(localStorage.getItem(username)) {
      alert("⚠️ Username already exists!");
    } else {
      localStorage.setItem(username, password);
      alert("🎉 Registration successful! Please login.");
      isLogin = true;
      modalTitle.textContent = "Login";
      authBtn.textContent = "Login";
    }
  }
});

// Switch to Register
document.addEventListener("click", (e) => {
  if(e.target && e.target.id === "switchToRegister"){
    e.preventDefault();
    isLogin = false;
    modalTitle.textContent = "Register";
    authBtn.textContent = "Register";
    toggleAuth.innerHTML = `Already have an account? <a href="#" id="switchToLogin">Login</a>`;
  } else if(e.target && e.target.id === "switchToLogin"){
    e.preventDefault();
    isLogin = true;
    modalTitle.textContent = "Login";
    authBtn.textContent = "Login";
    toggleAuth.innerHTML = `Don't have an account? <a href="#" id="switchToRegister">Register</a>`;
  }
});

// === Section Navigation ===
function showSection(id) {
  document.querySelectorAll(".section").forEach(sec => sec.classList.remove("active"));
  document.getElementById(id).classList.add("active");
}

// === Planet Age Calculator ===
function calculatePlanetAges() {
  const earthAge = document.getElementById("earthAge").value;
  if (!earthAge || earthAge <= 0) {
    alert("Please enter a valid age!");
    return;
  }

  const planets = {
    Mercury: 0.24,
    Venus: 0.62,
    Earth: 1,
    Mars: 1.88,
    Jupiter: 11.86,
    Saturn: 29.46,
    Uranus: 84,
    Neptune: 164.8,
    Pluto: 248
  };

  let results = "<h3>Your Age on Different Planets:</h3>";
  for (let planet in planets) {
    let ageOnPlanet = (earthAge / planets[planet]).toFixed(2);
    results += `<p>🌍 On <strong>${planet}</strong>: ${ageOnPlanet} years</p>`;
  }

  document.getElementById("ageResults").innerHTML = results;
}

// === Attach Event ===
document.addEventListener("DOMContentLoaded", () => {
  const calcBtn = document.getElementById("calcBtn");
  if (calcBtn) {
    calcBtn.addEventListener("click", calculatePlanetAges);
  }
});

// 🌍⚖️ Weight on Different Planets Calculator
document.getElementById("calc-weight").addEventListener("click", () => {
  const earthWeight = parseFloat(document.getElementById("earth-weight").value);
  const resultsDiv = document.getElementById("weight-results");
  resultsDiv.innerHTML = ""; // clear old results

  if (isNaN(earthWeight) || earthWeight <= 0) {
    resultsDiv.innerHTML = `<p style="color:red;">Please enter a valid weight.</p>`;
    return;
  }

  // Planetary surface gravity relative to Earth
  const gravity = {
    Mercury: 0.38,
    Venus: 0.91,
    Earth: 1.0,
    Mars: 0.38,
    Jupiter: 2.34,
    Saturn: 1.06,
    Uranus: 0.92,
    Neptune: 1.19,
    Pluto: 0.06
  };

  for (const planet in gravity) {
    const weight = (earthWeight * gravity[planet]).toFixed(2);
    const card = document.createElement("div");
    card.className = "result-card";
    card.innerHTML = `<strong>${planet}:</strong> ${weight} kg`;
    resultsDiv.appendChild(card);
  }
});
// ================== AGE CALCULATOR ==================

/* -------- 🌍 AGE, WEIGHT & MOON CALCULATORS -------- */



// 🪐 PLANETS DATA
const PLANETS = [
  { 
    id: "Mercury",
    img: "https://upload.wikimedia.org/wikipedia/commons/4/4a/Mercury_in_true_color.jpg",
    ageFactor: 0.24,
    gravity: 0.38,
    moons: 0,
    desc: "Smallest planet, rocky surface near the Sun."
  },
  {
    id: "Venus",
    img: "https://upload.wikimedia.org/wikipedia/commons/e/e5/Venus-real_color.jpg",
    ageFactor: 0.62,
    gravity: 0.91,
    moons: 0,
    desc: "Earth’s twin in size, with a thick, hot atmosphere."
  },
  {
    id: "Earth",
    img: "https://upload.wikimedia.org/wikipedia/commons/9/97/The_Earth_seen_from_Apollo_17.jpg",
    ageFactor: 1,
    gravity: 1.0,
    moons: 1,
    desc: "Our home planet with one natural satellite — the Moon."
  },
  {
    id: "Mars",
    img: "https://upload.wikimedia.org/wikipedia/commons/0/02/OSIRIS_Mars_true_color.jpg",
    ageFactor: 1.88,
    gravity: 0.38,
    moons: 2,
    desc: "The red planet with two small moons — Phobos and Deimos."
  },
  {
    id: "Jupiter",
    img: "https://upload.wikimedia.org/wikipedia/commons/e/e2/Jupiter.jpg",
    ageFactor: 11.86,
    gravity: 2.34,
    moons: 95,
    desc: "Gas giant with 95 moons, including Ganymede and Europa."
  },
  {
    id: "Saturn",
    img: "https://upload.wikimedia.org/wikipedia/commons/c/c7/Saturn_during_Equinox.jpg",
    ageFactor: 29.46,
    gravity: 1.06,
    moons: 146,
    desc: "Gas giant famous for its rings and over 140 moons."
  },
  {
    id: "Uranus",
    img: "https://upload.wikimedia.org/wikipedia/commons/3/3d/Uranus2.jpg",
    ageFactor: 84,
    gravity: 0.92,
    moons: 27,
    desc: "An ice giant with a unique sideways rotation."
  },
  {
    id: "Neptune",
    img: "https://upload.wikimedia.org/wikipedia/commons/5/56/Neptune_Full.jpg",
    ageFactor: 164.8,
    gravity: 1.19,
    moons: 14,
    desc: "Distant, cold ice giant with strong winds and Triton, its largest moon."
  }
];


// 🧮 AGE CALCULATION FUNCTION
function calculateAgeOnPlanets() {
  const ageInput = document.getElementById("earth-age");
  const resultDiv = document.getElementById("age-results");
  resultDiv.innerHTML = "";

  const earthAge = parseFloat(ageInput.value);
  if (isNaN(earthAge) || earthAge <= 0) {
    resultDiv.innerHTML = `<p style="color:red;">⚠️ Please enter a valid age.</p>`;
    return;
  }

  PLANETS.forEach(p => {
    const planetAge = (earthAge / p.ageFactor).toFixed(2);
    const card = document.createElement("div");
    card.className = "planet-card";
    card.innerHTML = `
      <img class="planet-thumb" src="${p.img}" alt="${p.id}">
      <h3>${p.id}</h3>
      <p>${p.desc}</p>
      <p>✨ Your age on <b>${p.id}</b> is <strong>${planetAge}</strong> years.</p>
      <div class="calc-tooltip">
        <b>Formula:</b> Age_on_${p.id} = Earth_age ÷ ${p.ageFactor}<br>
        <small>(${earthAge} ÷ ${p.ageFactor} = ${planetAge})</small>
      </div>
    `;
    resultDiv.appendChild(card);
  });
}

// 🖱️ Event Listener (AFTER DOM LOAD)
document.addEventListener("DOMContentLoaded", () => {
  const calcBtn = document.getElementById("calc-age");
  if (calcBtn) {
    calcBtn.addEventListener("click", calculateAgeOnPlanets);
  }
});



// ⚖️ WEIGHT CALCULATOR
function renderWeightCards(earthWeight) {
  const results = document.getElementById('weight-results');
  results.innerHTML = '';
  PLANETS.forEach(p => {
    const weightOnPlanet = (earthWeight * p.gravity).toFixed(2);
    const card = document.createElement('div');
    card.className = 'planet-card';
    card.innerHTML = `
      <img class="planet-thumb" src="${p.img}" alt="${p.id}">
      <h4>${p.id}</h4>
      <p class="planet-desc">${p.desc}</p>
      <p>⚖️ Your weight would be <strong>${weightOnPlanet} kg</strong>.</p>
      <div class="calc-tooltip">
        <strong>Formula:</strong> Weight_on_${p.id} = Earth_weight × ${p.gravity}<br>
        <small>Example: ${earthWeight} × ${p.gravity} = ${weightOnPlanet}</small>
      </div>
    `;
    results.appendChild(card);
  });
}

function showMoons() {
  const planet = document.getElementById('planet-select').value.toLowerCase();
  const results = document.getElementById('moons-card');
  results.innerHTML = '';

  const moonFacts = {
    mercury: "Mercury has no moons — it's too close to the Sun to hold any.",
    venus: "Venus also has no moons. Scientists think its gravity can't hold them.",
    earth: "Earth has one moon — Luna — formed billions of years ago after a giant impact.",
    mars: "Mars has two small moons, Phobos and Deimos, likely captured asteroids.",
    jupiter: "Jupiter has 95 moons, including Ganymede — the largest in the Solar System.",
    saturn: "Saturn has over 140 moons; Titan is its largest, bigger than Mercury.",
    uranus: "Uranus has 27 known moons, including Titania and Oberon.",
    neptune: "Neptune has 14 moons — Triton is the biggest, orbiting backward!"
  };

  const found = PLANETS.find(p => p.id.toLowerCase() === planet);

  if (found) {
    const fact = moonFacts[planet] || "No moon data available.";
    results.innerHTML = `
      <div class="planet-card">
        <img class="planet-thumb" src="${found.img}" alt="${found.id}">
        <h4>${found.id}</h4>
        
        <div class="calc-value">
          <strong>${found.moons}</strong> Moons
      <div
           class="moon-tooltip">${fact}</div>
        </div>
      </div>
    `;
  } else {
    results.innerHTML = `<p style="color:red;">❌ Please select a valid planet.</p>`;
  }
}


// 🚀 BUTTON HANDLERS
document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('calc-age').addEventListener('click', () => {
    const val = parseFloat(document.getElementById('earth-age').value);
    if (isNaN(val) || val <= 0) return alert('Enter valid age');
    renderAgeCards(val);
  });

  document.getElementById('calc-weight').addEventListener('click', () => {
    const val = parseFloat(document.getElementById('earth-weight').value);
    if (isNaN(val) || val <= 0) return alert('Enter valid weight');
    renderWeightCards(val);
  });

  document.getElementById('calc-moons').addEventListener('click', showMoons);
});

