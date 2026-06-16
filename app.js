/* --------------------------------------------------
   EV Battery Thermal Management Simulator Engine
   -------------------------------------------------- */

// --- 1. UI Elements & State Reference ---
const state = {
  // Simulation Control State
  isPlaying: false,
  elapsedTime: 0, // In simulation seconds
  batteryTemp: 25.0, // °C, will be initialized to ambient on reset
  soc: 50.0, // %
  accumulatedTime: 0,
  
  // History arrays for charts
  history: {
    time: [],
    temp: [],
    qGen: [],
    qRem: []
  },

  // Active Parameters (will be synchronized with inputs)
  params: {
    batStructure: 'pouch',
    cellType: '4680',
    capacity: 77,
    voltage: 400,
    soh: 100,
    mass: 450,
    cellDensity: 'medium',

    vmass: 1800,
    speed: 80,
    accel: 0,
    slope: 0,
    duration: 60, // in minutes
    cd: 0.26,
    crr: 0.010,

    ambient: 25,
    wind: 5,
    solar: 200,
    humidity: 50,

    coolingMethod: 'water',
    plateArea: 2.0,
    flowRate: 8,
    coolantTemp: 20,
    radiatorSize: 'medium'
  }
};

// Physics Constants
const G = 9.81;
const RHO_AIR = 1.225; // kg/m³
const A_FRONT = 2.3; // m²
const CP_WATER = 4186; // J/kg·K
const CP_BATTERY = 1000; // J/kg·K
const SOLAR_AREA = 2.0; // m²
const SOLAR_ABSORP = 0.7;
const P_AUX = 1000; // W

// Wheel angles for visualizer
let wheelAngle = 0;

// Chart references
let charts = {};

// Canvas context for wind animation
let windCanvas, windCtx, windParticles = [];
let animFrameId = null;
let lastTimeReal = 0;

// --- 2. Initialization & Data Binding ---
document.addEventListener('DOMContentLoaded', () => {
  initUI();
  initCharts();
  initWindCanvas();
  resetSimulation();
  
  // Start the animation and physics loop
  lastTimeReal = performance.now();
  animFrameId = requestAnimationFrame(simLoop);
});

// Setup input bindings (Sliders <-> Number Inputs <-> State)
function initUI() {
  // Segmented Controls (Buttons)
  setupSegmentedControl('battery-structure', 'batStructure');
  setupSegmentedControl('cell-type', 'cellType');
  setupSegmentedControl('cell-density', 'cellDensity');
  setupSegmentedControl('cooling-method', 'coolingMethod', (val) => {
    updateCoolingVisuals(val);
  });
  setupSegmentedControl('radiator-size', 'radiatorSize');

  // Sliders and Numbers Synchronization
  const sliders = [
    { id: 'capacity', key: 'capacity', unit: ' kWh' },
    { id: 'voltage', key: 'voltage', unit: ' V' },
    { id: 'soc', key: 'soc', unit: ' %' },
    { id: 'soh', key: 'soh', unit: ' %' },
    { id: 'mass', key: 'mass', unit: ' kg' },
    { id: 'vmass', key: 'vmass', unit: ' kg' },
    { id: 'speed', key: 'speed', unit: ' km/h' },
    { id: 'accel', key: 'accel', unit: ' m/s²' },
    { id: 'slope', key: 'slope', unit: ' °' },
    { id: 'duration', key: 'duration', unit: ' 시간', format: (v) => v >= 60 ? `${(v/60).toFixed(1)} 시간` : `${v} 분` },
    { id: 'cd', key: 'cd', unit: '' },
    { id: 'crr', key: 'crr', unit: '' },
    { id: 'ambient', key: 'ambient', unit: ' °C' },
    { id: 'wind', key: 'wind', unit: ' m/s' },
    { id: 'solar', key: 'solar', unit: ' W/m²' },
    { id: 'humidity', key: 'humidity', unit: ' %' },
    { id: 'plate-area', key: 'plateArea', unit: ' ㎡' },
    { id: 'flow-rate', key: 'flowRate', unit: ' L/min' },
    { id: 'coolant-temp', key: 'coolantTemp', unit: ' °C' }
  ];

  sliders.forEach(item => {
    const slider = document.getElementById(`param-${item.id}`);
    const number = document.getElementById(`num-${item.id}`);
    const display = document.getElementById(`${item.id}-val`);

    function update(val) {
      const parsed = parseFloat(val);
      state.params[item.key] = parsed;
      slider.value = parsed;
      number.value = parsed;
      if (item.format) {
        display.textContent = item.format(parsed);
      } else {
        display.textContent = parsed + item.unit;
      }
      
      // If SOC is changed manually while paused, update active SOC
      if (item.key === 'soc' && !state.isPlaying) {
        state.soc = parsed;
      }

      // If ambient temp is changed, update current battery temp if not running
      if (item.key === 'ambient' && !state.isPlaying && state.elapsedTime === 0) {
        state.batteryTemp = parsed;
      }

      runImmediateCalculations();
    }

    slider.addEventListener('input', (e) => update(e.target.value));
    number.addEventListener('change', (e) => {
      let val = parseFloat(e.target.value);
      const min = parseFloat(number.min);
      const max = parseFloat(number.max);
      if (isNaN(val)) val = slider.value;
      if (val < min) val = min;
      if (val > max) val = max;
      update(val);
    });
  });

  // Accordions Toggle
  document.querySelectorAll('.accordion-header').forEach(header => {
    header.addEventListener('click', () => {
      header.parentElement.classList.toggle('active');
    });
  });

  // Collapsible Left Panel
  const inputPanel = document.getElementById('input-panel');
  const leftTrigger = document.getElementById('left-panel-trigger');
  const appContainer = document.getElementById('app');

  document.getElementById('toggle-input-btn').addEventListener('click', () => {
    inputPanel.classList.add('collapsed');
    leftTrigger.style.display = 'flex';
    appContainer.classList.add('left-collapsed');
  });

  leftTrigger.addEventListener('click', () => {
    inputPanel.classList.remove('collapsed');
    leftTrigger.style.display = 'none';
    appContainer.classList.remove('left-collapsed');
  });

  // Collapsible Status Panel
  const statusPanel = document.getElementById('status-panel');
  const statusArrow = document.getElementById('status-arrow');
  document.getElementById('toggle-status-btn').addEventListener('click', () => {
    statusPanel.classList.toggle('collapsed');
    statusArrow.textContent = statusPanel.classList.contains('collapsed') ? '▼' : '▲';
  });

  // Collapsible Graph Panel
  const graphPanel = document.getElementById('graph-panel');
  const rightTrigger = document.getElementById('right-panel-trigger');

  document.getElementById('toggle-graph-btn').addEventListener('click', () => {
    graphPanel.classList.add('collapsed');
    rightTrigger.style.display = 'flex';
  });

  rightTrigger.addEventListener('click', () => {
    graphPanel.classList.remove('collapsed');
    rightTrigger.style.display = 'none';
    setTimeout(() => {
      // Resize charts after drawer animations open
      Object.keys(charts).forEach(key => charts[key].resize());
    }, 400);
  });

  // Collapsible Formulas Panel
  const formulasPanel = document.getElementById('formulas-panel');
  const formulasArrow = document.getElementById('formulas-arrow');
  document.getElementById('toggle-formulas-btn').addEventListener('click', () => {
    formulasPanel.classList.toggle('collapsed');
    formulasArrow.textContent = formulasPanel.classList.contains('collapsed') ? '▼' : '▲';
    appContainer.classList.toggle('formulas-collapsed', formulasPanel.classList.contains('collapsed'));
  });

  // Simulation Controls Bindings
  document.getElementById('sim-play-btn').addEventListener('click', togglePlay);
  document.getElementById('sim-step-btn').addEventListener('click', () => {
    if (!state.isPlaying) {
      runSimulationStep(1);
    }
  });
  document.getElementById('sim-reset-btn').addEventListener('click', resetSimulation);
  
  // Speed slider txt sync
  const speedSlider = document.getElementById('sim-speed');
  const speedTxt = document.getElementById('sim-speed-txt');
  const speedLabels = ['1배속', '10배속', '60배속 (1분/초)', '600배속 (10분/초)', '3600배속 (1시간/초)'];
  speedSlider.addEventListener('input', (e) => {
    speedTxt.textContent = speedLabels[e.target.value - 1];
  });
  speedTxt.textContent = speedLabels[speedSlider.value - 1];
}

function setupSegmentedControl(containerId, stateKey, callback) {
  const container = document.getElementById(containerId);
  const buttons = container.querySelectorAll('.segmented-btn');
  buttons.forEach(btn => {
    btn.addEventListener('click', () => {
      buttons.forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      state.params[stateKey] = btn.getAttribute('data-val');
      if (callback) callback(state.params[stateKey]);
      runImmediateCalculations();
    });
  });
}

// Update SVG visibility of cooling paths based on method selection
function updateCoolingVisuals(method) {
  document.getElementById('coolant-flow-air').style.display = method === 'air' ? 'block' : 'none';
  document.getElementById('coolant-flow-water').style.display = method === 'water' ? 'block' : 'none';
  document.getElementById('coolant-flow-refrigerant').style.display = method === 'refrigerant' ? 'block' : 'none';
  document.getElementById('hud-cooling').textContent = method === 'air' ? '공랭' : method === 'water' ? '수랭' : '냉매 직접';
}

// --- 3. Physics Simulator Calculations ---

// Perform physics update for a single 1-second simulation step
function performPhysicsStep() {
  const p = state.params;
  
  // 1. Gather inputs, 2. Convert speed (km/h -> m/s)
  const v = p.speed / 3.6;

  // 3. Vehicle forces
  const F_drag = 0.5 * RHO_AIR * p.cd * A_FRONT * (v * v);
  const F_roll = p.crr * p.vmass * G;
  const F_grade = p.vmass * G * Math.sin(p.slope * Math.PI / 180);
  const F_accel = p.vmass * p.accel;
  const F_total = F_drag + F_roll + F_grade + F_accel;

  // 4. Power requirements
  let P_drive = F_total * v;
  if (P_drive < 0) P_drive = 0; // standard lumped power demand limit (no regenerative braking model)
  const P_total = P_drive + P_AUX;

  // 5. Battery current
  const I = P_total / p.voltage;

  // 6. Structure Factors (원통형, 각형, 파우치)
  let ResistanceFactor = 1.00;
  let CoolingFactor = 1.00;
  let HeatCapacityFactor = 1.00;
  let SurfaceAreaFactor = 1.00;

  if (p.batStructure === 'cylindrical') {
    ResistanceFactor = 1.00;
    CoolingFactor = 1.10;
    HeatCapacityFactor = 1.00;
    SurfaceAreaFactor = 1.10;
  } else if (p.batStructure === 'prismatic') {
    ResistanceFactor = 0.95;
    CoolingFactor = 0.90;
    HeatCapacityFactor = 1.10;
    SurfaceAreaFactor = 0.90;
  } else if (p.batStructure === 'pouch') {
    ResistanceFactor = 0.90;
    CoolingFactor = 1.20;
    HeatCapacityFactor = 0.95;
    SurfaceAreaFactor = 1.20;
  }

  // SOC adjustment
  let SOCFactor = 1.0;
  if (state.soc < 20 || state.soc > 80) {
    SOCFactor = 1.2;
  }

  // SOH adjustment
  const AgingFactor = 100 / p.soh;

  // Cell Density factor
  let CellDensityFactor = 1.0;
  if (p.cellDensity === 'low') CellDensityFactor = 0.9;
  else if (p.cellDensity === 'high') CellDensityFactor = 1.1;

  // Cell Type base resistance
  let R_internal_base = 0.005; // default 21700
  if (p.cellType === '18650') R_internal_base = 0.007;
  else if (p.cellType === '4680') R_internal_base = 0.003;

  // Calculate effective resistance
  const Reffective = R_internal_base * AgingFactor * SOCFactor * CellDensityFactor * ResistanceFactor;

  // 7. Battery internal heat generation
  const Q_gen = (I * I) * Reffective;

  // 8. Solar radiation heat
  const Q_solar = p.solar * SOLAR_AREA * SOLAR_ABSORP;

  // 9. Total generated heat
  const Q_generated = Q_gen + Q_solar;

  // 10. Cooling model
  const Aeffective = p.plateArea * SurfaceAreaFactor;
  const CpEffective = CP_BATTERY * HeatCapacityFactor;

  // Natural/forced convection with air
  const h_air = 20;
  const h_air_eff = h_air * (1 + 0.05 * (p.humidity / 100));
  const Q_air = h_air_eff * Aeffective * CoolingFactor * (state.batteryTemp - p.ambient);

  // Active coolant loop model
  let Q_coolant = 0;
  let U_radiator = 1500; // default medium radiator size (W/K)
  if (p.radiatorSize === 'small') U_radiator = 500;
  else if (p.radiatorSize === 'large') U_radiator = 3500;

  let h_active = 0;
  if (p.coolingMethod === 'water') h_active = 200;
  else if (p.coolingMethod === 'refrigerant') h_active = 1000;

  const m_dot = (p.flowRate / 60); // L/min to kg/s (for water density ~1kg/L)

  let U_coolant_eff = 0;
  if (p.coolingMethod !== 'air' && m_dot > 0) {
    U_coolant_eff = Math.min(h_active * Aeffective, m_dot * CP_WATER);
    const U_total = (U_coolant_eff * U_radiator) / (U_coolant_eff + U_radiator);
    Q_coolant = U_total * (state.batteryTemp - p.coolantTemp);
  }

  // Total removed heat
  const Q_removed = Q_air + Q_coolant;

  // 11. Net heat flow
  const Q_net = Q_generated - Q_removed;

  // 12. Temperature step update
  const deltaT = Q_net / (p.mass * CpEffective); // m_battery * Cp_effective
  const T_new = state.batteryTemp + deltaT;

  // 13. Dynamic SOC reduction based on power draw
  const energyConsumedKWh = (P_total * 1) / 3600000; // Power * 1 second in kWh
  let nextSoc = state.soc - (energyConsumedKWh / p.capacity) * 100;
  if (nextSoc < 0) nextSoc = 0;

  // Return step results
  return {
    F_drag, F_roll, F_grade, F_accel, F_total,
    P_drive, P_total, I, Reffective,
    Q_gen, Q_solar, Q_generated,
    h_air_eff, Q_air, Q_coolant, Q_removed, Q_net,
    deltaT, T_new, nextSoc,
    T_coolant_actual: p.coolingMethod !== 'air' && m_dot > 0 ? (p.coolantTemp + Q_coolant / U_radiator) : p.coolantTemp,
    Aeffective, CpEffective, ResistanceFactor, CoolingFactor, HeatCapacityFactor, SurfaceAreaFactor
  };
}

// Compute steady state temperature and safety limits based on current slider configurations
function runImmediateCalculations() {
  const p = state.params;
  
  // Dynamic Background color according to ambient temperature
  updateAmbientBgColor(p.ambient);

  // Rotate stage for grade angles
  document.getElementById('stage').style.setProperty('--slope-angle', (-p.slope) + 'deg');

  // Sun opacity based on solar radiation W/m2
  document.getElementById('sun-overlay').style.setProperty('--solar-intensity', p.solar / 1000);

  // Speed multiplier label
  updateWheelSpeed(p.speed);

  // Compute active physics rates at current battery temperature
  const res = performPhysicsStep();

  // 13. Overheat danger classification
  let riskStr = '정상';
  let badgeClass = 'badge-normal';
  if (state.batteryTemp >= 80) {
    riskStr = '열폭주 위험';
    badgeClass = 'badge-thermal';
  } else if (state.batteryTemp >= 60) {
    riskStr = '위험';
    badgeClass = 'badge-danger';
  } else if (state.batteryTemp >= 50) {
    riskStr = '경고';
    badgeClass = 'badge-warning';
  } else if (state.batteryTemp >= 40) {
    riskStr = '주의';
    badgeClass = 'badge-caution';
  }

  // Blink alert triggers
  const warningIcon = document.getElementById('warning-icon');
  const screenPulse = document.getElementById('screen-pulse');
  
  if (state.batteryTemp >= 60) {
    warningIcon.classList.add('blinking');
    warningIcon.style.display = 'block';
  } else {
    warningIcon.classList.remove('blinking');
    warningIcon.style.display = 'none';
  }

  if (state.batteryTemp >= 80) {
    screenPulse.classList.add('active');
  } else {
    screenPulse.classList.remove('active');
  }

  // Set battery pack graphic color
  let batColor = '#29b6f6'; // Light blue
  if (state.batteryTemp < 20) batColor = '#e0f7fa'; // Bright sky
  else if (state.batteryTemp < 40) batColor = '#29b6f6';
  else if (state.batteryTemp < 50) batColor = '#fff176'; // Yellow
  else if (state.batteryTemp < 60) batColor = '#ffa726'; // Orange
  else if (state.batteryTemp < 80) batColor = '#ef5350'; // Red
  else batColor = '#b71c1c'; // Dark Red

  document.documentElement.style.setProperty('--battery-color', batColor);
  document.documentElement.style.setProperty('--battery-glow', batColor + '88');

  // Compute safety limits: Max Safe Speed (v_safe) and Max Safe Time (t_safe)
  const limits = computeLimits(res.Reffective);

  // --- Update HUD & Panels ---
  document.getElementById('status-temp').textContent = state.batteryTemp.toFixed(1) + ' °C';
  document.getElementById('status-q-gen').textContent = Math.round(res.Q_generated) + ' W';
  document.getElementById('status-q-removed').textContent = Math.round(res.Q_removed) + ' W';
  
  const qNetEl = document.getElementById('status-q-net');
  qNetEl.textContent = Math.round(res.Q_net) + ' W';
  if (res.Q_net > 0) {
    qNetEl.className = 'status-value text-danger';
    qNetEl.textContent = '+' + Math.round(res.Q_net) + ' W';
  } else if (res.Q_net < 0) {
    qNetEl.className = 'status-value text-success';
  } else {
    qNetEl.className = 'status-value';
  }

  const riskBadge = document.getElementById('status-risk');
  riskBadge.textContent = riskStr;
  riskBadge.className = 'danger-badge ' + badgeClass;

  document.getElementById('status-safe-time').textContent = limits.tSafeText;
  document.getElementById('status-safe-time').className = 'status-value ' + (limits.tSafe === Infinity ? 'text-success' : 'text-danger');
  
  document.getElementById('status-safe-speed').textContent = limits.vSafeText;
  document.getElementById('status-safe-speed').className = 'status-value ' + (limits.vSafe >= p.speed ? 'text-success' : 'text-danger');

  // HUD Overlay
  document.getElementById('hud-temp').textContent = state.batteryTemp.toFixed(1) + '°C';
  document.getElementById('hud-qgen').textContent = Math.round(res.Q_generated) + 'W';
  document.getElementById('hud-qrem').textContent = Math.round(res.Q_removed) + 'W';
  
  const hudQNet = document.getElementById('hud-qnet');
  hudQNet.textContent = Math.round(res.Q_net) + 'W';
  hudQNet.style.color = res.Q_net > 0 ? 'var(--color-danger)' : 'var(--color-success)';
  
  document.getElementById('hud-risk').textContent = riskStr;
  document.getElementById('hud-risk').style.color = state.batteryTemp >= 60 ? 'var(--color-danger)' : state.batteryTemp >= 40 ? 'var(--color-warning)' : 'var(--color-success)';

  // --- Formula Guide Evaluations ---
  document.getElementById('eval-fdrag').textContent = Math.round(res.F_drag) + ' N';
  document.getElementById('eval-froll').textContent = Math.round(res.F_roll) + ' N';
  document.getElementById('eval-fgrade').textContent = Math.round(res.F_grade) + ' N';
  document.getElementById('eval-faccel').textContent = Math.round(res.F_accel) + ' N';
  document.getElementById('eval-ptotal').textContent = Math.round(res.P_total) + ' W';

  document.getElementById('eval-current').textContent = res.I.toFixed(1) + ' A';
  document.getElementById('eval-vbat').textContent = p.voltage + 'V';
  
  // Factor details
  const agingFactor = 100 / p.soh;
  const socFactor = (state.soc < 20 || state.soc > 80) ? 1.2 : 1.0;
  const cellDensityFactor = p.cellDensity === 'low' ? 0.9 : p.cellDensity === 'high' ? 1.1 : 1.0;
  const resFactor = p.batStructure === 'cylindrical' ? 1.0 : p.batStructure === 'prismatic' ? 0.95 : 0.9;
  const totalMult = agingFactor * socFactor * cellDensityFactor * resFactor;
  document.getElementById('eval-factors').textContent = totalMult.toFixed(2);
  document.getElementById('eval-reff').textContent = res.Reffective.toFixed(5) + ' Ω';

  document.getElementById('eval-qgen-val').textContent = Math.round(res.Q_gen) + ' W';
  document.getElementById('eval-qsolar-val').textContent = Math.round(res.Q_solar) + ' W';
  document.getElementById('eval-qtotal-val').textContent = Math.round(res.Q_generated) + ' W';

  document.getElementById('eval-qair').innerHTML = Math.round(res.Q_air) + ' W <span style="font-size:0.75rem;color:var(--text-muted);">(A_eff: ' + res.Aeffective.toFixed(2) + '㎡, CoolingFactor: ' + res.CoolingFactor.toFixed(2) + ')</span>';
  document.getElementById('eval-heff').textContent = res.h_air_eff.toFixed(1);
  document.getElementById('eval-qcoolant').textContent = Math.round(res.Q_coolant) + ' W';
  
  const m_dot = p.flowRate / 60;
  const h_active = p.coolingMethod === 'water' ? 200 : p.coolingMethod === 'refrigerant' ? 1000 : 0;
  document.getElementById('eval-qconv').textContent = p.coolingMethod !== 'air' ? Math.round(h_active * res.Aeffective * (state.batteryTemp - res.T_coolant_actual)) + 'W' : '0W';
  document.getElementById('eval-qflow').textContent = p.coolingMethod !== 'air' ? Math.round(m_dot * CP_WATER * (state.batteryTemp - res.T_coolant_actual)) + 'W' : '0W';
  document.getElementById('eval-radrise').textContent = (res.T_coolant_actual - p.coolantTemp).toFixed(1) + '°C';

  document.getElementById('eval-qnet').textContent = Math.round(res.Q_net) + ' W';
  document.getElementById('eval-mass').textContent = p.mass + 'kg';
  document.getElementById('eval-dtdt').innerHTML = (res.deltaT).toFixed(4) + ' °C/s <span style="font-size:0.75rem;color:var(--text-muted);">(Cp_eff: ' + res.CpEffective.toFixed(0) + ' J/kg·K)</span>';

  document.getElementById('eval-safetime').textContent = limits.tSafeText;
  document.getElementById('eval-safespeed').textContent = limits.vSafeText;
  document.getElementById('eval-safestatus').textContent = res.Q_net > 0 ? '냉각능력 부족 (온도 상승)' : '안전 유지 (온도 안정)';
  document.getElementById('eval-safestatus').className = 'highlight-var ' + (res.Q_net > 0 ? 'text-danger' : 'text-success');

  // Update cooling mode comparison bar chart & sweeps instantly
  updateSensitivityCharts();
}

function CoolingFactor(batStructure) {
  if (batStructure === 'cylindrical') return 1.1;
  if (batStructure === 'prismatic') return 0.9;
  return 1.2; // pouch
}

// Custom HSL gradients for temperature backgrounds
function updateAmbientBgColor(ambientTemp) {
  // Normalize ambientTemp -20 ~ 50 to 0 ~ 1 range
  let norm = (ambientTemp + 20) / 70;
  if (norm < 0) norm = 0;
  if (norm > 1) norm = 1;

  // Cool (deep slate blue) HSL: 220, 40%, 8% to Hot (deep rust maroon) HSL: 5, 40%, 8%
  const hStart = 220 - norm * 215; // 220 to 5
  
  document.documentElement.style.setProperty('--ambient-bg-start', `hsl(${hStart}, 45%, 8%)`);
  document.documentElement.style.setProperty('--ambient-bg-end', `hsl(${hStart + 10}, 35%, 15%)`);
}

// Adjust visual rotation of wheels based on speed (km/h)
function updateWheelSpeed(speedKmh) {
  if (speedKmh === 0) {
    document.documentElement.style.setProperty('--wheel-speed', '0s');
  } else {
    // Rotation duration in seconds (higher speed -> smaller duration -> spins faster)
    const duration = Math.max(0.1, 40 / speedKmh);
    document.documentElement.style.setProperty('--wheel-speed', `${duration}s`);
  }
}

// Analytical limits calculations
function computeLimits(Reffective) {
  const p = state.params;
  
  // 1. Gather fixed values
  const h_air_eff = 20 * (1 + 0.05 * (p.humidity / 100));
  
  let U_radiator = 1500;
  if (p.radiatorSize === 'small') U_radiator = 500;
  else if (p.radiatorSize === 'large') U_radiator = 3500;

  let h_active = 0;
  if (p.coolingMethod === 'water') h_active = 200;
  else if (p.coolingMethod === 'refrigerant') h_active = 1000;

  const m_dot = p.flowRate / 60;
  
  // Battery Structure Factors
  let CoolingFactorVal = 1.00;
  let HeatCapacityFactor = 1.00;
  let SurfaceAreaFactor = 1.00;

  if (p.batStructure === 'cylindrical') {
    CoolingFactorVal = 1.10;
    HeatCapacityFactor = 1.00;
    SurfaceAreaFactor = 1.10;
  } else if (p.batStructure === 'prismatic') {
    CoolingFactorVal = 0.90;
    HeatCapacityFactor = 1.10;
    SurfaceAreaFactor = 0.90;
  } else if (p.batStructure === 'pouch') {
    CoolingFactorVal = 1.20;
    HeatCapacityFactor = 0.95;
    SurfaceAreaFactor = 1.20;
  }

  const Aeffective = p.plateArea * SurfaceAreaFactor;
  const CpEffective = CP_BATTERY * HeatCapacityFactor;

  let U_coolant_eff = 0;
  let U_total = 0;
  if (p.coolingMethod !== 'air' && m_dot > 0) {
    U_coolant_eff = Math.min(h_active * Aeffective, m_dot * CP_WATER);
    U_total = (U_coolant_eff * U_radiator) / (U_coolant_eff + U_radiator);
  }

  // Heat loss slope: Q_removed(T) = K * T - C_rem
  const K = h_air_eff * Aeffective * CoolingFactorVal + U_total;
  const C_rem = h_air_eff * Aeffective * CoolingFactorVal * p.ambient + U_total * p.coolantTemp;

  // Current generated heat (calculated at current speed)
  const v = p.speed / 3.6;
  const F_drag = 0.5 * RHO_AIR * p.cd * A_FRONT * (v * v);
  const F_roll = p.crr * p.vmass * G;
  const F_grade = p.vmass * G * Math.sin(p.slope * Math.PI / 180);
  const F_total = F_drag + F_roll + F_grade; // assuming constant velocity (accel=0)
  
  let P_drive = F_total * v;
  if (P_drive < 0) P_drive = 0;
  const P_total = P_drive + P_AUX;
  const I = P_total / p.voltage;
  const Q_gen = (I * I) * Reffective;
  const Q_solar = p.solar * SOLAR_AREA * SOLAR_ABSORP;
  const Q_generated = Q_gen + Q_solar;

  // Safe Temperature Threshold
  const T_safe = 50.0; 
  const C_thermal = p.mass * CpEffective;
  const T_infinity = (Q_generated + C_rem) / K;

  // Calculate Safe Time (ODE solution)
  let tSafe = Infinity;
  let tSafeText = '무제한';

  if (state.batteryTemp >= T_safe) {
    tSafe = 0;
    tSafeText = '0분 (지속 과열)';
  } else if (T_infinity <= T_safe) {
    tSafe = Infinity;
    tSafeText = '무제한 (열적 평형)';
  } else {
    // Analytical solution: t = -C_thermal/K * ln( (T_safe - T_inf) / (T_init - T_inf) )
    tSafe = -(C_thermal / K) * Math.log((T_safe - T_infinity) / (state.batteryTemp - T_infinity));
    if (tSafe < 0 || isNaN(tSafe)) {
      tSafe = Infinity;
      tSafeText = '무제한';
    } else {
      const minutes = Math.floor(tSafe / 60);
      const seconds = Math.round(tSafe % 60);
      tSafeText = minutes > 0 ? `${minutes}분 ${seconds}초` : `${seconds}초`;
    }
  }

  // Calculate Safe Speed (Bisection method to find v where Q_gen(v) + Q_solar = Q_removed(50°C))
  const Q_removed_safe = K * T_safe - C_rem;
  let vSafe = 0;
  let vSafeText = '0 km/h';

  if (Q_removed_safe <= Q_solar) {
    // Even at 0 speed, solar heat alone generates more than cooling capacity at 50°C
    vSafe = 0;
    vSafeText = '0 km/h (외기 차단 필요)';
  } else {
    const I_target = Math.sqrt((Q_removed_safe - Q_solar) / Reffective);
    const P_target = I_target * p.voltage;
    const P_drive_target = P_target - P_AUX;

    if (P_drive_target <= 0) {
      vSafe = 0;
      vSafeText = '0 km/h (대기 동력 과다)';
    } else {
      // Find speed v where P_drive(v) = P_drive_target
      // P_drive(v) = (C1 * v^2 + C2) * v = C1 * v^3 + C2 * v
      const C1 = 0.5 * RHO_AIR * p.cd * A_FRONT;
      const C2 = p.vmass * G * (p.crr + Math.sin(p.slope * Math.PI / 180));

      // Bisection Search for v in [0, 80] m/s (approx 0 to 288 km/h)
      let low = 0;
      let high = 80;
      let solved = false;

      for (let i = 0; i < 24; i++) {
        const mid = (low + high) / 2;
        const P_mid = Math.max(0, C1 * (mid * mid * mid) + C2 * mid);
        if (Math.abs(P_mid - P_drive_target) < 1e-2) {
          vSafe = mid;
          solved = true;
          break;
        }
        if (P_mid < P_drive_target) {
          low = mid;
        } else {
          high = mid;
        }
      }
      if (!solved) vSafe = low;

      const vSafeKmh = vSafe * 3.6;
      if (vSafeKmh >= 200) {
        vSafeText = '200+ km/h (매우 안전)';
      } else {
        vSafeText = `${Math.round(vSafeKmh)} km/h`;
      }
    }
  }

  return { tSafe, tSafeText, vSafe, vSafeText };
}

// --- 4. Simulation Engine Timer Loop ---

function togglePlay() {
  const btn = document.getElementById('sim-play-btn');
  
  // 만약 목표 주행시간에 도달한 상태에서 다시 시작을 누르면 목표 시간을 60분 연장
  const totalDurationSeconds = state.params.duration * 60;
  if (!state.isPlaying && state.elapsedTime >= totalDurationSeconds) {
    const newDuration = state.params.duration + 60;
    state.params.duration = newDuration;
    
    // UI 동기화
    const durSlider = document.getElementById('param-duration');
    const durNum = document.getElementById('num-duration');
    if (newDuration > parseInt(durSlider.max)) {
      durSlider.max = newDuration;
      durNum.max = newDuration;
    }
    durSlider.value = newDuration;
    durNum.value = newDuration;
    document.getElementById('duration-val').textContent = newDuration >= 60 ? `${(newDuration/60).toFixed(1)} 시간` : `${newDuration} 분`;
    
    runImmediateCalculations();
  }

  state.isPlaying = !state.isPlaying;
  if (state.isPlaying) {
    btn.textContent = '⏸ 일시 정지';
    btn.classList.remove('primary');
    lastTimeReal = performance.now();
  } else {
    btn.textContent = '▶ 주행 시작';
    btn.classList.add('primary');
  }
}

function resetSimulation() {
  state.isPlaying = false;
  state.elapsedTime = 0;
  state.batteryTemp = state.params.ambient; // Reset to ambient temp
  state.soc = state.params.soc; // Reset to starting SOC slider
  state.accumulatedTime = 0;
  
  // Clear lists
  state.history.time = [0];
  state.history.temp = [state.batteryTemp];
  
  const initialRates = performPhysicsStep();
  state.history.qGen = [initialRates.Q_generated];
  state.history.qRem = [initialRates.Q_removed];

  // Update controls
  document.getElementById('sim-play-btn').textContent = '▶ 주행 시작';
  document.getElementById('sim-play-btn').classList.add('primary');
  updateTimeHUD();
  
  runImmediateCalculations();
  updateHistoryCharts();
}

function updateTimeHUD() {
  const hrs = Math.floor(state.elapsedTime / 3600).toString().padStart(2, '0');
  const mins = Math.floor((state.elapsedTime % 3600) / 60).toString().padStart(2, '0');
  const secs = Math.floor(state.elapsedTime % 60).toString().padStart(2, '0');
  document.getElementById('sim-time').textContent = `${hrs}:${mins}:${secs}`;
}

// Core Loop
function simLoop(now) {
  const dtRealSeconds = (now - lastTimeReal) / 1000;
  lastTimeReal = now;

  if (state.isPlaying) {
    // Determine speed factor from speed slider (1 to 5)
    const speedSliderVal = parseInt(document.getElementById('sim-speed').value);
    const multipliers = [1, 10, 60, 600, 3600]; // 1x, 10x, 1min/s, 10min/s, 1hour/s
    const mult = multipliers[speedSliderVal - 1];

    const dtSim = dtRealSeconds * mult;
    state.accumulatedTime += dtSim;

    // Run discrete 1-second simulation intervals
    let stepsRun = 0;
    while (state.accumulatedTime >= 1.0 && stepsRun < 200) { // Limit steps per frame to avoid freezing
      runSimulationStep(1);
      state.accumulatedTime -= 1.0;
      stepsRun++;
    }
  }

  // Animate wheels spin based on speed and time
  if (state.params.speed > 0 && state.isPlaying) {
    wheelAngle += (state.params.speed / 3.6) * dtRealSeconds * 12; // visual rotation speed scaling
    document.getElementById('rear-wheel').style.transform = `rotate(${wheelAngle}deg)`;
    document.getElementById('front-wheel').style.transform = `rotate(${wheelAngle}deg)`;
  }

  // Draw wind particles
  drawWind(state.params.wind);

  animFrameId = requestAnimationFrame(simLoop);
}

// Executes a single simulation step
function runSimulationStep(dt) {
  // Check bounds
  const totalDurationSeconds = state.params.duration * 60;
  if (state.elapsedTime >= totalDurationSeconds) {
    togglePlay();
    alert('목표 주행시간에 도달하여 시뮬레이션을 완료했습니다. 주행을 계속 연장하려면 \'주행 시작\'을 다시 클릭하세요 (자동 1시간 연장).');
    return;
  }
  if (state.soc <= 0) {
    togglePlay();
    state.params.speed = 0; // stop vehicle
    document.getElementById('param-speed').value = 0;
    document.getElementById('num-speed').value = 0;
    document.getElementById('speed-val').textContent = '0 km/h';
    alert('배터리가 완전히 방전(SOC 0%)되어 차량이 정지했습니다.');
    runImmediateCalculations();
    return;
  }

  // Compute step
  const res = performPhysicsStep();

  // Apply updates
  state.elapsedTime += dt;
  state.batteryTemp = res.T_new;
  state.soc = res.nextSoc;

  // Sync inputs
  document.getElementById('param-soc').value = Math.round(state.soc);
  document.getElementById('num-soc').value = Math.round(state.soc);
  document.getElementById('soc-val').textContent = Math.round(state.soc) + ' %';

  updateTimeHUD();
  runImmediateCalculations();

  // History charting logs sampling (Adaptive based on total duration)
  const sampleInterval = Math.max(1, Math.floor(totalDurationSeconds / 150));
  if (state.elapsedTime % sampleInterval === 0 || state.elapsedTime === totalDurationSeconds) {
    state.history.time.push(Math.round(state.elapsedTime / 60)); // time in minutes
    state.history.temp.push(parseFloat(state.batteryTemp.toFixed(2)));
    state.history.qGen.push(Math.round(res.Q_generated));
    state.history.qRem.push(Math.round(res.Q_removed));
    updateHistoryCharts();
  }
}

// --- 5. Chart.js Graphical Renders ---

function initCharts() {
  const gridColor = 'rgba(255, 255, 255, 0.08)';
  const labelColor = '#9ca3af';

  const commonOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
      legend: {
        labels: { color: labelColor, font: { family: 'Outfit', size: 10 } }
      }
    },
    scales: {
      x: {
        grid: { color: gridColor },
        ticks: { color: labelColor, font: { family: 'Outfit' } }
      },
      y: {
        grid: { color: gridColor },
        ticks: { color: labelColor, font: { family: 'Outfit' } }
      }
    }
  };

  // 1. Time - Temperature
  charts.tempTime = new Chart(document.getElementById('chart-temp-time'), {
    type: 'line',
    data: {
      labels: [0],
      datasets: [{
        label: '온도 (°C)',
        data: [state.batteryTemp],
        borderColor: '#00f2fe',
        backgroundColor: 'rgba(0, 242, 254, 0.1)',
        fill: true,
        tension: 0.1,
        borderWidth: 2
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x, title: { display: true, text: '시간 (분)', color: labelColor } },
        y: { ...commonOptions.scales.y, title: { display: true, text: '온도 (°C)', color: labelColor } }
      }
    }
  });

  // 2. Time - Heat Generated
  charts.qGenTime = new Chart(document.getElementById('chart-qgen-time'), {
    type: 'line',
    data: {
      labels: [0],
      datasets: [{
        label: '총 발열량 (W)',
        data: [0],
        borderColor: '#ff1744',
        backgroundColor: 'rgba(255, 23, 68, 0.1)',
        fill: true,
        tension: 0.1,
        borderWidth: 2
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x, title: { display: true, text: '시간 (분)', color: labelColor } },
        y: { ...commonOptions.scales.y, title: { display: true, text: '발열 (W)', color: labelColor } }
      }
    }
  });

  // 3. Time - Heat Removed
  charts.qRemTime = new Chart(document.getElementById('chart-qrem-time'), {
    type: 'line',
    data: {
      labels: [0],
      datasets: [{
        label: '냉각 제거량 (W)',
        data: [0],
        borderColor: '#00e676',
        backgroundColor: 'rgba(0, 230, 118, 0.1)',
        fill: true,
        tension: 0.1,
        borderWidth: 2
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x, title: { display: true, text: '시간 (분)', color: labelColor } },
        y: { ...commonOptions.scales.y, title: { display: true, text: '냉각 (W)', color: labelColor } }
      }
    }
  });

  // 4. Speed - Battery steady temperature
  charts.tempSpeed = new Chart(document.getElementById('chart-temp-speed'), {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: '평형 온도 (°C)',
        data: [],
        borderColor: '#ffa726',
        backgroundColor: 'transparent',
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.2
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x, title: { display: true, text: '속도 (km/h)', color: labelColor } },
        y: { ...commonOptions.scales.y, title: { display: true, text: '온도 (°C)', color: labelColor } }
      }
    }
  });

  // 5. Ambient Temp - Battery steady temperature
  charts.tempAmbient = new Chart(document.getElementById('chart-temp-ambient'), {
    type: 'line',
    data: {
      labels: [],
      datasets: [{
        label: '평형 온도 (°C)',
        data: [],
        borderColor: '#ba68c8',
        backgroundColor: 'transparent',
        borderWidth: 2,
        pointRadius: 2,
        tension: 0.2
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x, title: { display: true, text: '외기온도 (°C)', color: labelColor } },
        y: { ...commonOptions.scales.y, title: { display: true, text: '온도 (°C)', color: labelColor } }
      }
    }
  });

  // 6. Cooling modes comparison
  charts.coolingCompare = new Chart(document.getElementById('chart-cooling-compare'), {
    type: 'bar',
    data: {
      labels: ['공랭 (Air)', '수랭 (Water)', '냉매 직접 (Refrig)'],
      datasets: [{
        label: '냉각 제거 능력 (W)',
        data: [0, 0, 0],
        backgroundColor: [
          'rgba(129, 212, 250, 0.6)', // Air
          'rgba(0, 176, 255, 0.6)',  // Water
          'rgba(0, 242, 254, 0.7)'   // Refrig
        ],
        borderColor: [
          '#81d4fa', '#00b0ff', '#00f2fe'
        ],
        borderWidth: 1
      }]
    },
    options: {
      ...commonOptions,
      scales: {
        x: { ...commonOptions.scales.x },
        y: { ...commonOptions.scales.y, title: { display: true, text: '냉각량 (W)', color: labelColor } }
      }
    }
  });
}

// Update transient history graphs
function updateHistoryCharts() {
  if (!charts.tempTime) return;

  charts.tempTime.data.labels = state.history.time;
  charts.tempTime.data.datasets[0].data = state.history.temp;
  charts.tempTime.update('none');

  charts.qGenTime.data.labels = state.history.time;
  charts.qGenTime.data.datasets[0].data = state.history.qGen;
  charts.qGenTime.update('none');

  charts.qRemTime.data.labels = state.history.time;
  charts.qRemTime.data.datasets[0].data = state.history.qRem;
  charts.qRemTime.update('none');
}

// Update steady sweeps and bar charts dynamically
function updateSensitivityCharts() {
  if (!charts.tempSpeed) return;
  
  const p = state.params;

  // 1. Cooling Performance Comparison (Bar Chart)
  // Calculate Q_removed under CURRENT conditions if cooling mode was Air vs Water vs Refrig
  // Natural convection component
  const h_air_eff = 20 * (1 + 0.05 * (p.humidity / 100));
  
  // Battery Structure Factors
  let CoolingFactorVal = 1.00;
  let SurfaceAreaFactor = 1.00;

  if (p.batStructure === 'cylindrical') {
    CoolingFactorVal = 1.10;
    SurfaceAreaFactor = 1.10;
  } else if (p.batStructure === 'prismatic') {
    CoolingFactorVal = 0.90;
    SurfaceAreaFactor = 0.90;
  } else if (p.batStructure === 'pouch') {
    CoolingFactorVal = 1.20;
    SurfaceAreaFactor = 1.20;
  }

  const Aeffective = p.plateArea * SurfaceAreaFactor;
  const Q_air_only = h_air_eff * Aeffective * CoolingFactorVal * (state.batteryTemp - p.ambient);
  
  // Coolant rates
  let U_radiator = 1500;
  if (p.radiatorSize === 'small') U_radiator = 500;
  else if (p.radiatorSize === 'large') U_radiator = 3500;

  const m_dot = p.flowRate / 60;

  function calcActiveCooling(h_val) {
    if (m_dot <= 0) return 0;
    const U_eff = Math.min(h_val * Aeffective, m_dot * CP_WATER);
    const U_total = (U_eff * U_radiator) / (U_eff + U_radiator);
    return U_total * (state.batteryTemp - p.coolantTemp);
  }

  const qRemovedAir = Q_air_only; // in air mode, active coolant flow is 0
  const qRemovedWater = Q_air_only + calcActiveCooling(200);
  const qRemovedRefrig = Q_air_only + calcActiveCooling(1000);

  charts.coolingCompare.data.datasets[0].data = [
    Math.round(qRemovedAir),
    Math.round(qRemovedWater),
    Math.round(qRemovedRefrig)
  ];
  charts.coolingCompare.update('none');

  // 2. Speed vs Steady Temp Sweep
  const speedLabels = [];
  const speedTemps = [];
  
  // Calculate aggregate cooling coefficients
  let h_active = 0;
  if (p.coolingMethod === 'water') h_active = 200;
  else if (p.coolingMethod === 'refrigerant') h_active = 1000;

  let U_coolant_eff = 0;
  let U_total = 0;
  if (p.coolingMethod !== 'air' && m_dot > 0) {
    U_coolant_eff = Math.min(h_active * Aeffective, m_dot * CP_WATER);
    U_total = (U_coolant_eff * U_radiator) / (U_coolant_eff + U_radiator);
  }

  const K = h_air_eff * Aeffective * CoolingFactorVal + U_total;
  const C_rem = h_air_eff * Aeffective * CoolingFactorVal * p.ambient + U_total * p.coolantTemp;

  // Base resistance calculation
  let R_internal_base = 0.005;
  if (p.cellType === '18650') R_internal_base = 0.007;
  else if (p.cellType === '4680') R_internal_base = 0.003;
  const agingFactor = 100 / p.soh;
  const socFactor = (state.soc < 20 || state.soc > 80) ? 1.2 : 1.0;
  const cellDensityFactor = p.cellDensity === 'low' ? 0.9 : p.cellDensity === 'high' ? 1.1 : 1.0;
  
  // Resistance Factor based on structure
  let ResistanceFactor = 1.0;
  if (p.batStructure === 'cylindrical') ResistanceFactor = 1.0;
  else if (p.batStructure === 'prismatic') ResistanceFactor = 0.95;
  else if (p.batStructure === 'pouch') ResistanceFactor = 0.9;
  
  const Reffective = R_internal_base * agingFactor * socFactor * cellDensityFactor * ResistanceFactor;

  const Q_solar = p.solar * SOLAR_AREA * SOLAR_ABSORP;

  for (let speedKmh = 0; speedKmh <= 200; speedKmh += 10) {
    speedLabels.push(speedKmh);
    const v = speedKmh / 3.6;
    const F_drag = 0.5 * RHO_AIR * p.cd * A_FRONT * (v * v);
    const F_roll = p.crr * p.vmass * G;
    const F_grade = p.vmass * G * Math.sin(p.slope * Math.PI / 180);
    const F_total = F_drag + F_roll + F_grade; // constant velocity, accel = 0
    let P_drive = F_total * v;
    if (P_drive < 0) P_drive = 0;
    const P_total = P_drive + P_AUX;
    const I = P_total / p.voltage;
    const Q_gen = (I * I) * Reffective;
    const Q_generated = Q_gen + Q_solar;

    // steady state T = (Q_generated + C_rem) / K
    const T_ss = (Q_generated + C_rem) / K;
    speedTemps.push(parseFloat(T_ss.toFixed(1)));
  }

  charts.tempSpeed.data.labels = speedLabels;
  charts.tempSpeed.data.datasets[0].data = speedTemps;
  charts.tempSpeed.update('none');

  // 3. Ambient Temp vs Steady Temp Sweep
  const ambLabels = [];
  const ambTemps = [];
  
  // Power rates (fixed speed)
  const v = p.speed / 3.6;
  const F_drag = 0.5 * RHO_AIR * p.cd * A_FRONT * (v * v);
  const F_roll = p.crr * p.vmass * G;
  const F_grade = p.vmass * G * Math.sin(p.slope * Math.PI / 180);
  const F_total = F_drag + F_roll + F_grade;
  let P_drive = F_total * v;
  if (P_drive < 0) P_drive = 0;
  const P_total = P_drive + P_AUX;
  const I = P_total / p.voltage;
  const Q_gen = (I * I) * Reffective;
  const Q_generated = Q_gen + Q_solar;

  for (let amb = -20; amb <= 50; amb += 5) {
    ambLabels.push(amb);
    const C_rem_amb = h_air_eff * Aeffective * CoolingFactorVal * amb + U_total * p.coolantTemp;
    const T_ss = (Q_generated + C_rem_amb) / K;
    ambTemps.push(parseFloat(T_ss.toFixed(1)));
  }

  charts.tempAmbient.data.labels = ambLabels;
  charts.tempAmbient.data.datasets[0].data = ambTemps;
  charts.tempAmbient.update('none');
}

// --- 6. Environmental Wind rendering & Resizing ---

function initWindCanvas() {
  windCanvas = document.getElementById('wind-canvas');
  windCtx = windCanvas.getContext('2d');
  
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  // Create particles
  for (let i = 0; i < 25; i++) {
    windParticles.push({
      x: Math.random() * windCanvas.width,
      y: Math.random() * windCanvas.height,
      length: 15 + Math.random() * 25,
      speed: 1 + Math.random() * 2
    });
  }
}

function resizeCanvas() {
  if (windCanvas) {
    windCanvas.width = windCanvas.parentElement.clientWidth;
    windCanvas.height = windCanvas.parentElement.clientHeight;
  }
}

function drawWind(windSpeed) {
  if (!windCtx) return;
  windCtx.clearRect(0, 0, windCanvas.width, windCanvas.height);
  
  // Set opacity based on wind speed
  document.getElementById('wind-canvas').style.setProperty('--wind-opacity', Math.min(1.0, windSpeed / 20));

  if (windSpeed === 0) return;

  windCtx.strokeStyle = 'rgba(255, 255, 255, 0.18)';
  windCtx.lineWidth = 1.5;

  windParticles.forEach(p => {
    // Draw
    windCtx.beginPath();
    windCtx.moveTo(p.x, p.y);
    windCtx.lineTo(p.x + p.length, p.y);
    windCtx.stroke();

    // Move
    p.x += p.speed * (windSpeed / 5 + 1) * 2;

    // Reset if out of bounds
    if (p.x > windCanvas.width) {
      p.x = -p.length;
      p.y = Math.random() * windCanvas.height;
    }
  });
}
