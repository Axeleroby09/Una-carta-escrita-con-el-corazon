"use strict";

const scene = document.querySelector(".scene");
const envelope = document.querySelector(".envelope");
const seal = document.querySelector(".wax-seal");
const title = document.querySelector(".scene__title");
const letter = document.querySelector(".envelope__letter");
const letterContent = document.querySelector(".envelope__letter-content");
const continueButton = document.querySelector(".letter__continue");
const closeButton = document.querySelector(".scene__close");
const closeButtonIcon = closeButton.querySelector(".scene__close-icon");
const closeStatus = document.querySelector("#close-status");
const musicVolume = document.querySelector("#scene-music-volume");
const musicStatus = document.querySelector("#music-status");
const MUSIC_SOURCE = "assets/sounds/river-flows-in-you.mp3";
const glassBreakAudio = new Audio("assets/sounds/glass-fall-break.mp3");
glassBreakAudio.preload = "auto";
glassBreakAudio.volume = .55;

const states = Object.freeze({
  SEALED: "sealed",
  FIRST_FRACTURE: "first-fracture",
  FRACTURED: "fractured",
  HEART_BREAK: "heart-break",
  SEAL_BREAK: "seal-break",
  SEAL_PAUSE: "seal-pause",
  FLAP_OPEN: "flap-open",
  LETTER_RISE: "letter-rise",
  LETTER_SETTLE: "letter-settle",
  LETTER_OPEN: "letter-open",
  DISSOLVE: "dissolve",
  LETTER_ONLY: "letter-only",
  BURNING: "burning",
  ASH_MESSAGE: "ash-message",
});

let state = states.SEALED;
let animationLocked = false;
const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
let crackAudioContext;
let crackNoiseBuffer;
let crackMasterGain;
let musicBuffer;
let musicSourceNode;
let musicGainNode;
let musicRequested = false;
let musicStarting = false;
let musicStarted = false;
scene.dataset.sequenceState = state;
musicStatus.textContent = "La música se está preparando para la apertura.";

function getViewportMetrics() {
  const viewport = window.visualViewport;
  return {
    width: Math.round(viewport?.width || document.documentElement.clientWidth || window.innerWidth),
    height: Math.round(viewport?.height || window.innerHeight),
    offsetLeft: Math.round(viewport?.offsetLeft || 0),
    offsetTop: Math.round(viewport?.offsetTop || 0),
  };
}

function getSafeAreaInset(edge) {
  return Number.parseFloat(getComputedStyle(document.documentElement).getPropertyValue(`--safe-area-${edge}`)) || 0;
}

function fitIsolatedLetter() {
  if (!letter.isConnected || !letter.classList.contains("is-isolated")) {
    return;
  }

  const { width, height, offsetLeft, offsetTop } = getViewportMetrics();
  const safeTop = getSafeAreaInset("top");
  const safeBottom = getSafeAreaInset("bottom");
  const availableHeight = Math.max(320, height - safeTop - safeBottom);
  // Keep the parchment comfortably inside the phone viewport in portrait and landscape.
  // Its .62 aspect ratio means width must be constrained by both viewport axes.
  const letterWidth = Math.max(250, Math.min(width * .86, availableHeight * .47, 520));
  const letterHeight = letterWidth / .62;

  letter.style.left = `${offsetLeft + width / 2}px`;
  letter.style.top = `${offsetTop + safeTop + availableHeight / 2}px`;
  letter.style.width = `${letterWidth}px`;
  letter.style.height = `${letterHeight}px`;
  letter.style.transform = "translate(-50%, -50%)";
}

function waitForAnimation(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, reducedMotion.matches ? 80 : milliseconds));
}

async function waitForMotion(elements) {
  const animations = elements.flatMap((element) => element.getAnimations({ subtree: true }));
  const finiteAnimations = animations.filter(
    (animation) => animation.effect?.getComputedTiming().iterations !== Infinity,
  );
  await Promise.all(finiteAnimations.map((animation) => animation.finished.catch(() => undefined)));
}

function pause(milliseconds) {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function ensureCrackAudio() {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) {
    return null;
  }

  if (!crackAudioContext) {
    crackAudioContext = new AudioContextConstructor();
    crackNoiseBuffer = crackAudioContext.createBuffer(
      1,
      Math.ceil(crackAudioContext.sampleRate * .6),
      crackAudioContext.sampleRate,
    );
    const noise = crackNoiseBuffer.getChannelData(0);
    for (let index = 0; index < noise.length; index += 1) {
      noise[index] = (Math.random() * 2 - 1) * (.7 + Math.random() * .3);
    }

    crackMasterGain = crackAudioContext.createGain();
    crackMasterGain.gain.value = .42;
    crackMasterGain.connect(crackAudioContext.destination);
  }

  if (crackAudioContext.state === "suspended") {
    crackAudioContext.resume().catch((error) => {
      console.warn("El navegador no permitió iniciar el audio de la fractura.", error);
    });
  }

  return crackAudioContext;
}

function ensureMusicGainNode(audioContext) {
  if (!musicGainNode) {
    musicGainNode = audioContext.createGain();
    musicGainNode.gain.value = 0;
    musicGainNode.connect(audioContext.destination);
  }
}

function setBackgroundMusicGain(rampSeconds = .06) {
  if (!musicGainNode || !crackAudioContext) {
    return;
  }

  const now = crackAudioContext.currentTime;
  const gain = musicGainNode.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(gain.value, now);
  const target = Number(musicVolume.value);
  if (rampSeconds > 0) {
    gain.linearRampToValueAtTime(target, now + rampSeconds);
  } else {
    gain.setValueAtTime(target, now);
  }
}

function scheduleMusicSource(audioContext, fadeSeconds = 3) {
  if (!musicBuffer || !musicGainNode || musicSourceNode) {
    return;
  }

  const source = audioContext.createBufferSource();
  source.buffer = musicBuffer;
  source.loop = true;
  source.connect(musicGainNode);

  const now = audioContext.currentTime;
  const gain = musicGainNode.gain;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(0, now);
  gain.linearRampToValueAtTime(Number(musicVolume.value), now + fadeSeconds);
  source.start(now + .015, 0);
  musicSourceNode = source;
  musicStarted = true;
  musicStarting = false;
  musicStatus.textContent = "La música está reproduciendo el fragmento seleccionado.";
}

function startBackgroundMusic() {
  musicRequested = true;
  if (!musicBuffer || musicStarting || musicStarted) {
    return;
  }
  const audioContext = ensureCrackAudio();
  if (!audioContext) {
    musicStatus.textContent = "Este navegador no permite reproducir música con Web Audio.";
    return;
  }

  ensureMusicGainNode(audioContext);
  musicStarting = true;
  const start = () => {
    try {
      scheduleMusicSource(audioContext);
    } catch (error) {
      musicStarting = false;
      musicStatus.textContent = "No se pudo iniciar el fragmento musical.";
      console.warn("No se pudo iniciar la música de fondo.", error);
    }
  };

  if (audioContext.state === "suspended") {
    audioContext.resume().then(start).catch((error) => {
      musicStarting = false;
      console.warn("El navegador no permitió iniciar la música.", error);
    });
  } else {
    start();
  }
}

async function loadBackgroundMusic() {
  try {
    const response = await fetch(MUSIC_SOURCE);
    if (!response.ok) {
      throw new Error(`No se pudo cargar el archivo musical: HTTP ${response.status}.`);
    }

    const audioContext = ensureCrackAudio();
    if (!audioContext) {
      throw new Error("Web Audio no está disponible en este navegador.");
    }
    const encodedAudio = await response.arrayBuffer();
    const decodedAudio = await audioContext.decodeAudioData(encodedAudio);
    musicBuffer = decodedAudio;
    ensureMusicGainNode(audioContext);
    musicStatus.textContent = "La música está lista para la apertura.";
    if (musicRequested) {
      startBackgroundMusic();
    }
  } catch (error) {
    musicBuffer = null;
    musicStatus.textContent = "No se pudo preparar la música de fondo.";
    console.warn("No se pudo cargar la música del proyecto.", error);
  }
}

function playCookieBreakSound(strike) {
  let audioContext;
  try {
    audioContext = ensureCrackAudio();
  } catch (error) {
    console.warn("No se pudo preparar el sonido de la fractura.", error);
    return;
  }

  if (!audioContext) {
    return;
  }

  const profiles = [
    [
      { at: 0, duration: .045, level: .48, tone: 2350 },
      { at: .105, duration: .035, level: .29, tone: 3150 },
      { at: .19, duration: .11, level: .2, tone: 1750 },
    ],
    [
      { at: 0, duration: .055, level: .57, tone: 1750 },
      { at: .065, duration: .045, level: .42, tone: 2980 },
      { at: .16, duration: .065, level: .46, tone: 1320 },
      { at: .275, duration: .04, level: .31, tone: 3600 },
      { at: .37, duration: .05, level: .25, tone: 2150 },
    ],
  ];
  const pulses = profiles[strike - 1];
  const now = audioContext.currentTime + .012;

  pulses.forEach((pulse) => {
    const source = audioContext.createBufferSource();
    const filter = audioContext.createBiquadFilter();
    const envelope = audioContext.createGain();
    const onset = now + pulse.at;
    const offset = Math.random() * .3;

    source.buffer = crackNoiseBuffer;
    source.playbackRate.value = .82 + Math.random() * .36;
    filter.type = "bandpass";
    filter.frequency.value = pulse.tone * (.9 + Math.random() * .2);
    filter.Q.value = .72 + Math.random() * .45;
    envelope.gain.setValueAtTime(.0001, onset);
    envelope.gain.linearRampToValueAtTime(pulse.level, onset + .002);
    envelope.gain.exponentialRampToValueAtTime(.0001, onset + pulse.duration);

    source.connect(filter);
    filter.connect(envelope);
    envelope.connect(crackMasterGain);
    source.start(onset, offset, pulse.duration);
    source.stop(onset + pulse.duration + .005);
  });
}

function playHeartGlassBreakSound() {
  try {
    glassBreakAudio.currentTime = 0;
    const playback = glassBreakAudio.play();
    playback?.catch((error) => {
      console.warn("No se pudo reproducir el sonido de cristal.", error);
    });
  } catch (error) {
    console.warn("No se pudo iniciar el sonido de cristal.", error);
  }
}

function wrapTitleGlyphs() {
  const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
  const textNodes = [];

  while (walker.nextNode()) {
    if (walker.currentNode.nodeValue.trim()) {
      textNodes.push(walker.currentNode);
    }
  }

  textNodes.forEach((node) => {
    const fragment = document.createDocumentFragment();
    Array.from(node.nodeValue).forEach((character) => {
      if (/\s/.test(character)) {
        fragment.append(document.createTextNode(character));
        return;
      }

      const glyph = document.createElement("span");
      glyph.className = "scene__title-glyph";
      glyph.setAttribute("aria-hidden", "true");
      glyph.textContent = character;
      glyph.style.setProperty("--glyph-delay", `${Math.random() * 1.35}s`);
      glyph.style.setProperty("--glyph-dx", `${(Math.random() - 0.5) * 26}px`);
      glyph.style.setProperty("--glyph-dy", `${-10 - Math.random() * 34}px`);
      glyph.style.setProperty("--glyph-rotation", `${(Math.random() - 0.5) * 50}deg`);
      fragment.append(glyph);
    });
    node.replaceWith(fragment);
  });
}

function createDissolveParticles(canvas, titleBounds, envelopeBounds, heartBounds) {
  const context = canvas.getContext("2d", { alpha: true });
  const initialViewport = getViewportMetrics();
  let width = initialViewport.width;
  let height = initialViewport.height;
  const random = Math.random;
  const paperColors = ["#f9f7ef", "#ece8dc", "#ded6c4", "#c9c0af", "#b8ad9a"];
  const inkColors = ["#efd29c", "#cfaa71", "#8e704e", "#674c37"];
  const heartColors = ["#a82f43", "#7e1b31", "#d45c61", "#571226"];
  const particles = [];
  const mobile = width < 700;
  const cores = navigator.hardwareConcurrency || 8;
  const memory = navigator.deviceMemory || 8;
  const deviceScale = cores <= 2 || memory <= 2 ? 0.68 : cores <= 4 || memory <= 4 ? 0.84 : 1;
  let pixelRatio = Math.min(
    window.devicePixelRatio || 1,
    mobile ? 1.15 : 1.5,
    Math.sqrt(1800000 / (width * height)),
  );
  const paperCount = Math.round((mobile ? 190 : 285) * deviceScale);
  const inkCount = Math.round((mobile ? 72 : 110) * deviceScale);
  const heartCount = Math.round((mobile ? 18 : 28) * deviceScale);
  const duration = reducedMotion.matches ? 1.8 : 5.45;
  const timeScale = duration / 5.45;

  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

  function resizeCanvas() {
    const nextViewport = getViewportMetrics();
    if (nextViewport.width === width && nextViewport.height === height) {
      return;
    }

    const scaleX = nextViewport.width / width;
    const scaleY = nextViewport.height / height;
    particles.forEach((particle) => {
      particle.x *= scaleX;
      particle.y *= scaleY;
      particle.vx *= scaleX;
      particle.vy *= scaleY;
      particle.sway *= scaleX;
    });
    width = nextViewport.width;
    height = nextViewport.height;
    pixelRatio = Math.min(
      window.devicePixelRatio || 1,
      width < 700 ? 1.15 : 1.5,
      Math.sqrt(1800000 / (width * height)),
    );
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  }

  function addParticle(bounds, material) {
    const isInk = material === "ink";
    const isHeart = material === "heart";
    const x = random() * bounds.width;
    const y = random() * bounds.height;
    const edgeDistance = Math.min(x / bounds.width, 1 - x / bounds.width, y / bounds.height, 1 - y / bounds.height);
    const edgeProgress = Math.min(1, edgeDistance * 2);
    const radians = Math.atan2(y - bounds.height / 2, x - bounds.width / 2);
    const fine = random() < (isInk || isHeart ? .68 : .52);
    const start = (
      isHeart
        ? 1.48 + random() * .42
        : isInk
          ? .28 + random() * 1.2
          : edgeProgress * 2.72 + random() * .3
    ) * timeScale;
    const availableLife = Math.max(.28, duration - start);
    const drag = .55 + random() * .5;
    const life = Math.min(
      (isInk || isHeart ? 1.65 + random() * 1.65 : 1.55 + random() * 2.05) * timeScale,
      availableLife,
    );
    const colors = isHeart ? heartColors : isInk ? inkColors : paperColors;
    const verticalDirection = random() < (isInk || isHeart ? .76 : .58) ? -1 : 1;

    particles.push({
      x: bounds.left + x,
      y: bounds.top + y,
      start,
      life,
      vx: Math.cos(radians) * (12 + random() * 38) * (.25 + random() * .9) + (random() - .5) * 26,
      vy: verticalDirection * (10 + random() * 34) + Math.sin(radians) * (5 + random() * 12),
      gravity: isInk || isHeart ? -3 + random() * 16 : 18 + random() * 30,
      drag,
      inverseDrag: 1 / drag,
      rotation: random() * Math.PI * 2,
      spin: (random() - .5) * 3.6,
      angularAcceleration: (random() - .5) * 1.6,
      depth: random(),
      sway: (random() - .5) * (isInk || isHeart ? 8 : 13),
      swayFrequency: 1.45,
      swayPhase: random() * Math.PI * 2,
      size: fine ? 1 + random() * (isInk || isHeart ? 1.8 : 2.8) : 3 + random() * (isInk || isHeart ? 4 : 7),
      shard: !fine,
      color: colors[Math.floor(random() * colors.length)],
      skew: .45 + random() * .9,
    });
  }

  for (let index = 0; index < paperCount; index += 1) {
    addParticle(envelopeBounds, "paper");
  }

  for (let index = 0; index < inkCount; index += 1) {
    addParticle(titleBounds, "ink");
  }

  for (let index = 0; index < heartCount; index += 1) {
    addParticle(heartBounds, "heart");
  }

  window.addEventListener("resize", resizeCanvas, { passive: true });
  window.visualViewport?.addEventListener("resize", resizeCanvas, { passive: true });
  const startTime = performance.now();

  return new Promise((resolve) => {
    function drawFrame(now) {
      const elapsed = (now - startTime) / 1000;
      const airflow = Math.sin(elapsed * 1.12) * 4 + Math.sin(elapsed * .47) * 2;
      context.clearRect(0, 0, width, height);

      for (let index = 0; index < particles.length; index += 1) {
        const particle = particles[index];
        const age = elapsed - particle.start;
        if (age < 0 || age > particle.life) {
          continue;
        }

        const progress = age / particle.life;
        const fadeInProgress = Math.min(1, progress / .12);
        const fadeOutProgress = Math.max(0, (progress - .72) / .28);
        const fadeIn = fadeInProgress * fadeInProgress * (3 - 2 * fadeInProgress);
        const fadeOut = 1 - fadeOutProgress * fadeOutProgress * (3 - 2 * fadeOutProgress);
        const fade = fadeIn * fadeOut;
        const dragProgress = (1 - Math.exp(-particle.drag * age)) * particle.inverseDrag;
        const x = particle.x + particle.vx * dragProgress + airflow * (age - dragProgress) + particle.sway * Math.sin(age * particle.swayFrequency + particle.swayPhase) * age;
        const y = particle.y + particle.vy * dragProgress + particle.gravity * (age - dragProgress) * particle.inverseDrag;
        const size = particle.size * (1 - particle.depth * .28) * (1 - progress * .22);
        const rotation = particle.rotation + particle.spin * age + particle.angularAcceleration * age * age * .5;

        context.globalAlpha = fade * (particle.shard ? .86 : .66);
        context.fillStyle = particle.color;

        if (particle.shard) {
          const cosine = Math.cos(rotation);
          const sine = Math.sin(rotation);
          const firstX = -size;
          const firstY = -size * particle.skew;
          const secondX = size * .82;
          const secondY = -size * .48;
          const thirdX = size * .46;
          const thirdY = size * particle.skew;
          const fourthX = -size * .64;
          const fourthY = size * .5;
          context.beginPath();
          context.moveTo(x + firstX * cosine - firstY * sine, y + firstX * sine + firstY * cosine);
          context.lineTo(x + secondX * cosine - secondY * sine, y + secondX * sine + secondY * cosine);
          context.lineTo(x + thirdX * cosine - thirdY * sine, y + thirdX * sine + thirdY * cosine);
          context.lineTo(x + fourthX * cosine - fourthY * sine, y + fourthX * sine + fourthY * cosine);
          context.closePath();
          context.fill();
        } else {
          context.beginPath();
          context.ellipse(x, y, size, size * particle.skew, rotation, 0, Math.PI * 2);
          context.fill();
        }
      }

      context.globalAlpha = 1;
      if (elapsed < duration) {
        requestAnimationFrame(drawFrame);
        return;
      }

      canvas.remove();
      window.removeEventListener("resize", resizeCanvas);
      window.visualViewport?.removeEventListener("resize", resizeCanvas);
      resolve();
    }

    requestAnimationFrame(drawFrame);
  });
}

function createFlameSprites() {
  return Array.from({ length: 18 }, () => {
    const sprite = document.createElement("canvas");
    sprite.width = 48;
    sprite.height = 96;
    const context = sprite.getContext("2d");
    const center = 24 + (Math.random() - .5) * 8;
    const tip = 3 + Math.random() * 22;
    const leftShoulder = 8 + Math.random() * 7;
    const rightShoulder = 39 + Math.random() * 7;
    const gradient = context.createLinearGradient(0, tip, 0, 96);
    gradient.addColorStop(0, "rgba(160, 37, 17, .22)");
    gradient.addColorStop(.2, "#d94b19");
    gradient.addColorStop(.48, "#ff851e");
    gradient.addColorStop(.76, "#ffc34d");
    gradient.addColorStop(1, "rgba(255, 239, 177, .94)");
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(center, 95);
    context.bezierCurveTo(leftShoulder - 4, 78, 4 + Math.random() * 12, 56, leftShoulder, 40 + Math.random() * 12);
    context.bezierCurveTo(leftShoulder - 3, 25 + Math.random() * 12, center + 4, tip + 18, center + (Math.random() - .5) * 8, tip);
    context.bezierCurveTo(center + 18 + Math.random() * 8, 26 + Math.random() * 12, rightShoulder + 4, 50, rightShoulder, 68 + Math.random() * 12);
    context.bezierCurveTo(rightShoulder - 2, 84, center + 10, 89, center, 95);
    context.fill();

    const core = context.createLinearGradient(0, 38, 0, 94);
    core.addColorStop(0, "rgba(255, 240, 183, .04)");
    core.addColorStop(.58, "rgba(255, 215, 104, .62)");
    core.addColorStop(1, "rgba(255, 255, 225, .9)");
    context.fillStyle = core;
    context.beginPath();
    context.moveTo(center, 94);
    context.bezierCurveTo(center - 12, 76, center - 4, 59, center + (Math.random() - .5) * 8, 49);
    context.bezierCurveTo(center + 9, 65, center + 8, 79, center, 94);
    context.fill();
    return sprite;
  });
}

function createAshTargets(width, height, maxParticles) {
  const message = "Yo quiero que seas tú, pero ¿tú quieres que sea yo?";
  const fontSize = Math.max(24, Math.min(46, width * .088));
  const buffer = document.createElement("canvas");
  const maxWidth = Math.ceil(width * .88);
  buffer.width = maxWidth;
  buffer.height = Math.ceil(fontSize * 5);
  const context = buffer.getContext("2d", { willReadFrequently: true });
  context.font = `italic 700 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
  context.textAlign = "center";
  context.textBaseline = "middle";

  const lines = [];
  let line = "";
  message.split(" ").forEach((word) => {
    const candidate = line ? `${line} ${word}` : word;
    if (line && context.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  });
  if (line) {
    lines.push(line);
  }

  const lineHeight = fontSize * 1.34;
  const maskHeight = Math.ceil(lines.length * lineHeight + fontSize);
  if (buffer.height !== maskHeight) {
    buffer.height = maskHeight;
    context.font = `italic 700 ${fontSize}px "Cormorant Garamond", Georgia, serif`;
    context.textAlign = "center";
    context.textBaseline = "middle";
  }

  const firstY = maskHeight / 2 - ((lines.length - 1) * lineHeight) / 2;
  context.fillStyle = "#fff";
  lines.forEach((text, index) => {
    context.fillText(text, buffer.width / 2, firstY + index * lineHeight, maxWidth);
  });

  const pixels = context.getImageData(0, 0, buffer.width, buffer.height).data;
  let spacing = 1.25;
  let targets = [];

  do {
    targets = [];
    for (let y = 0; y < buffer.height; y += spacing) {
      for (let x = 0; x < buffer.width; x += spacing) {
        if (pixels[(Math.floor(y) * buffer.width + Math.floor(x)) * 4 + 3] > 90) {
          targets.push({
            x: (width - buffer.width) / 2 + x + (Math.random() - .5) * .5,
            y: (height - buffer.height) / 2 + y + (Math.random() - .5) * .5,
          });
        }
      }
    }
    if (targets.length > maxParticles) {
      spacing *= Math.sqrt(targets.length / maxParticles) * 1.035;
    }
  } while (targets.length > maxParticles);

  return targets;
}

function createBurnPool(size) {
  return Array.from({ length: size }, () => ({
    active: false,
    age: 0,
    life: 1,
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    radius: 1,
    spin: 0,
    rotation: 0,
    alpha: 1,
    color: "#ffc86b",
    fragment: false,
  }));
}

async function burnLetter() {
  if (state !== states.LETTER_ONLY || continueButton.disabled) {
    return;
  }

  continueButton.disabled = true;
  continueButton.classList.remove("is-available");
  letter.classList.add("is-burning");
  setState(states.BURNING);

  try {
    const closeButtonTop = await runBurnSequence();
    closeButton.style.top = `${closeButtonTop}px`;
    setState(states.ASH_MESSAGE);
    closeButton.hidden = false;
    requestAnimationFrame(() => closeButton.classList.add("is-visible"));
  } catch (error) {
    letter.classList.remove("is-burning");
    letter.style.clipPath = "";
    letter.style.webkitClipPath = "";
    continueButton.disabled = false;
    continueButton.classList.add("is-available");
    setState(states.LETTER_ONLY);
    console.error("No se pudo completar la combustión de la carta.", error);
  }
}

async function runBurnSequence() {
  await document.fonts.ready;

  const canvas = document.createElement("canvas");
  canvas.className = "letter-burn-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);

  const context = canvas.getContext("2d", { alpha: true });
  if (!context) {
    canvas.remove();
    throw new Error("El navegador no pudo crear el contexto Canvas 2D.");
  }

  const initialViewport = getViewportMetrics();
  let width = initialViewport.width;
  let height = initialViewport.height;
  let bounds = letter.getBoundingClientRect();
  let pixelRatio = Math.min(window.devicePixelRatio || 1, width < 700 ? 1.15 : 1.5, Math.sqrt(1800000 / (width * height)));
  const burnDuration = reducedMotion.matches ? 5.2 : 7.4;
  const gatherStart = burnDuration;
  const ashDuration = reducedMotion.matches ? 2 : 4.4;
  const endTime = burnDuration + ashDuration;
  const random = Math.random;
  const flameSprites = createFlameSprites();
  const embers = createBurnPool(128);
  const smoke = createBurnPool(34);
  const flameLanes = [0.99, ...Array.from({ length: 18 }, () => random())]
    .sort((first, second) => second - first);
  const flameShapes = Array.from({ length: flameLanes.length }, () => ({
    heightScale: .055 + random() * .035,
    widthScale: .035 + random() * .02,
    phase: random() * Math.PI * 2,
    sprite: Math.floor(random() * 9),
  }));
  const sideFlameOffsets = Array.from({ length: 5 }, () => random() * .09)
    .sort((first, second) => first - second);
  const lowPower = (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 4;
  let maxAsh = lowPower ? 1400 : 2000;
  let ashParticles = [];
  let ashReady = false;
  let emberCursor = 0;
  let smokeCursor = 0;
  let emberAccumulator = 0;
  let smokeAccumulator = 0;
  let lastFrame = performance.now();
  let animationFrame = 0;
  let burnCompleted = false;
  const startTime = lastFrame;
  const resizeObserver = new ResizeObserver(() => {
    bounds = letter.getBoundingClientRect();
  });

  function createAshParticle(target, previous, scaleX = 1, scaleY = 1) {
    return {
      sourceX: previous ? previous.sourceX * scaleX : bounds.left + random() * bounds.width,
      sourceY: previous ? previous.sourceY * scaleY : bounds.top + random() * bounds.height,
      targetX: target.x,
      targetY: target.y,
      delay: previous ? previous.delay : random() * (reducedMotion.matches ? .35 : 1.45),
      travel: previous
        ? previous.travel
        : (reducedMotion.matches ? 1.1 + random() * .55 : 2.35 + random() * 1.25),
      arcX: (random() - .5) * Math.min(48, width * .1),
      arcY: -14 - random() * Math.min(68, height * .11),
      phase: random() * Math.PI * 2,
      radius: 1.05 + random() * .72,
      alpha: .7 + random() * .3,
      color: random() < .12 ? "#fff1cc" : random() < .55 ? "#e8d2a4" : "#cdb58b",
    };
  }

  function resizeCanvas() {
    const nextViewport = getViewportMetrics();
    const nextWidth = nextViewport.width;
    const nextHeight = nextViewport.height;
    if (nextWidth === width && nextHeight === height) {
      return;
    }

    const scaleX = nextWidth / width;
    const scaleY = nextHeight / height;
    [embers, smoke].forEach((pool) => {
      pool.forEach((particle) => {
        if (particle.active) {
          particle.x *= scaleX;
          particle.y *= scaleY;
          particle.vx *= scaleX;
          particle.vy *= scaleY;
        }
      });
    });

    width = nextWidth;
    height = nextHeight;
    bounds = letter.getBoundingClientRect();
    maxAsh = lowPower ? 1400 : 2000;
    pixelRatio = Math.min(window.devicePixelRatio || 1, width < 700 ? 1.15 : 1.5, Math.sqrt(1800000 / (width * height)));
    canvas.width = Math.round(width * pixelRatio);
    canvas.height = Math.round(height * pixelRatio);
    context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);

    if (ashReady) {
      const previous = ashParticles;
      ashParticles = createAshTargets(width, height, maxAsh)
        .map((target, index) => createAshParticle(target, previous[index], scaleX, scaleY));
      if (burnCompleted) {
        context.clearRect(0, 0, width, height);
        drawAsh(endTime);
        closeButton.style.top = `${getCloseButtonTop()}px`;
      }
    }
  }

  canvas.width = Math.round(width * pixelRatio);
  canvas.height = Math.round(height * pixelRatio);
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
  resizeObserver.observe(letter);
  window.addEventListener("resize", resizeCanvas, { passive: true });
  window.visualViewport?.addEventListener("resize", resizeCanvas, { passive: true });

  ashParticles = createAshTargets(width, height, maxAsh)
    .map((target) => createAshParticle(target));
  ashReady = true;

  function clamp(value, min = 0, max = 1) {
    return Math.max(min, Math.min(max, value));
  }

  function frontAt(position, progress) {
    if (progress <= 0) {
      return 1;
    }
    if (progress >= 1) {
      return 0;
    }

    const x = clamp(position);
    const start = Math.pow(1 - x, 1.35) * .1
      + (Math.sin(x * 16.7 + 1.4) * .5 + .5) * .018 * (1 - Math.pow(x, 8));
    const local = clamp((progress - start) / (1 - start));
    const eased = local * local * (3 - 2 * local);
    const edgeActivity = Math.sin(Math.PI * local);
    // Fine, irregular char edge: organic but never so jagged that it looks polygonal.
    const irregularity = (
      Math.sin(x * 15 + 1.7) * .006
      + Math.sin(x * 31 - .8) * .004
      + Math.sin(x * 8 + 2.4) * .0045
      + Math.sin(x * 19 + progress * 12) * .003
      + Math.sin(x * 37 - progress * 8) * .002
    ) * edgeActivity;
    const tongues = Math.pow(Math.max(0, Math.sin(x * 26 + progress * 9.5)), 7) * .012 * edgeActivity;
    return clamp(1 - eased + irregularity - tongues, .002, 1);
  }

  function updatePaperMask(progress) {
    const points = ["0% 0%", "100% 0%"];
    points.push(`100% ${frontAt(1, progress) * 100}%`);
    for (let index = 96; index >= 0; index -= 1) {
      const x = index / 96;
      points.push(`${x * 100}% ${frontAt(x, progress) * 100}%`);
    }
    const mask = `polygon(${points.join(",")})`;
    letter.style.clipPath = mask;
    letter.style.webkitClipPath = mask;
  }

  function spawn(pool, cursor, x, y, isSmoke) {
    const particle = pool[cursor % pool.length];
    particle.active = true;
    particle.age = 0;
    particle.fragment = !isSmoke && random() < .18;
    particle.life = isSmoke
      ? 2.1 + random() * 1.6
      : particle.fragment ? .9 + random() * .75 : .55 + random() * .9;
    particle.x = x;
    particle.y = y;
    particle.vx = (random() - .5) * (isSmoke ? 18 : particle.fragment ? 92 : 72);
    particle.vy = isSmoke
      ? -10 - random() * 20
      : particle.fragment ? 8 + random() * 38 : -18 - random() * 76;
    particle.radius = isSmoke ? 5 + random() * 10 : particle.fragment ? 2 + random() * 3.2 : 1 + random() * 2.4;
    particle.rotation = random() * Math.PI * 2;
    particle.spin = (random() - .5) * (particle.fragment ? 13 : 8);
    particle.alpha = isSmoke ? .12 + random() * .09 : particle.fragment ? .66 + random() * .3 : .55 + random() * .4;
    particle.color = isSmoke
      ? random() > .5 ? "#65584e" : "#776458"
      : particle.fragment ? random() > .5 ? "#5b3021" : "#9b4a25"
        : random() > .46 ? "#ffc86b" : "#e75d28";
    return cursor + 1;
  }

  function drawBurnParticles(pool, delta, isSmoke) {
    for (let index = 0; index < pool.length; index += 1) {
      const particle = pool[index];
      if (!particle.active) {
        continue;
      }

      particle.age += delta;
      if (particle.age >= particle.life) {
        particle.active = false;
        continue;
      }

      particle.vx *= Math.exp(-delta * (isSmoke ? .38 : .52));
      particle.vy += delta * (isSmoke ? -1.5 : particle.fragment ? 92 : 25);
      particle.x += particle.vx * delta;
      particle.y += particle.vy * delta;
      particle.rotation += particle.spin * delta;
      const progress = particle.age / particle.life;
      const fade = isSmoke
        ? Math.pow(1 - progress, 1.55) * Math.min(1, progress * 5) * particle.alpha
        : Math.pow(1 - progress, 1.2) * particle.alpha;
      context.globalAlpha = fade;

      if (isSmoke) {
        context.fillStyle = particle.color;
        context.beginPath();
        context.ellipse(particle.x, particle.y, particle.radius * (1 + progress * .75), particle.radius * .8, particle.rotation, 0, Math.PI * 2);
        context.fill();
      } else if (particle.fragment) {
        const radius = particle.radius * (1 - progress * .22);
        context.save();
        context.translate(particle.x, particle.y);
        context.rotate(particle.rotation);
        context.fillStyle = particle.color;
        context.beginPath();
        context.moveTo(-radius, -radius * .36);
        context.lineTo(-radius * .18, -radius);
        context.lineTo(radius, -radius * .2);
        context.lineTo(radius * .48, radius * .72);
        context.lineTo(-radius * .62, radius * .54);
        context.closePath();
        context.fill();
        context.strokeStyle = "rgba(255, 190, 96, .48)";
        context.lineWidth = .65;
        context.stroke();
        context.restore();
      } else {
        context.fillStyle = progress > .7 ? "#7b5540" : particle.color;
        context.beginPath();
        context.ellipse(particle.x, particle.y, particle.radius, particle.radius * .72, particle.rotation, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "rgba(255, 226, 148, .48)";
        context.lineWidth = .7;
        context.beginPath();
        context.moveTo(particle.x - particle.vx * .018, particle.y - particle.vy * .018);
        context.lineTo(particle.x, particle.y);
        context.stroke();
      }
    }
  }

  function drawAsh(elapsed) {
    if (!ashReady) {
      return;
    }

    const reveal = clamp((elapsed - gatherStart) / .6);
    for (let index = 0; index < ashParticles.length; index += 1) {
      const particle = ashParticles[index];
      const age = elapsed - gatherStart - particle.delay;
      const progress = clamp(age / particle.travel);
      const eased = 1 - (1 - progress) * (1 - progress) * (1 - progress);
      const arc = Math.sin(progress * Math.PI);
      const drift = Math.max(0, 1 - progress);
      const x = particle.sourceX + (particle.targetX - particle.sourceX) * eased
        + particle.arcX * arc + Math.sin(elapsed * 2 + particle.phase) * 3.2 * drift;
      const y = particle.sourceY + (particle.targetY - particle.sourceY) * eased
        + particle.arcY * arc + Math.cos(elapsed * 1.7 + particle.phase) * 2.4 * drift;
      const waiting = age < 0 ? .24 : .68 + progress * .32;
      context.globalAlpha = particle.alpha * reveal * waiting;
      context.fillStyle = particle.color;
      context.beginPath();
      context.arc(x, y, particle.radius, 0, Math.PI * 2);
      context.fill();
    }
  }

  function getCloseButtonTop() {
    const messageBottom = ashParticles.reduce(
      (bottom, particle) => Math.max(bottom, particle.targetY),
      height / 2,
    );
    const minimumTop = getSafeAreaInset("top") + 12;
    const maximumTop = height - getSafeAreaInset("bottom") - 64;
    return Math.max(minimumTop, Math.min(maximumTop, messageBottom + 24));
  }

  function drawBurnFront(progress, elapsed) {
    context.save();
    context.beginPath();
    context.rect(
      bounds.left + 1,
      bounds.top + 1,
      Math.max(0, bounds.width - 2),
      Math.max(0, bounds.height - 2),
    );
    context.clip();
    context.globalAlpha = 1;
    context.globalCompositeOperation = "screen";
    for (let index = 0; index < 8; index += 1) {
      const position = 1 - index / 7 * progress;
      const x = bounds.left + bounds.width * position;
      const y = bounds.top + bounds.height * frontAt(position, progress) - bounds.height * .01;
      const radius = bounds.height * (.035 + Math.sin(elapsed * 4.2 + index) * .009);
      const glow = context.createRadialGradient(x, y, 0, x, y, radius);
      glow.addColorStop(0, "rgba(255, 205, 103, .2)");
      glow.addColorStop(.38, "rgba(255, 105, 28, .12)");
      glow.addColorStop(1, "rgba(255, 57, 14, 0)");
      context.fillStyle = glow;
      context.fillRect(x - radius, y - radius, radius * 2, radius * 2);
    }

    context.globalCompositeOperation = "source-over";
    const traceFront = (inset = 0) => {
      context.beginPath();
      for (let index = 0; index <= 96; index += 1) {
        const position = index / 96;
        const x = bounds.left + bounds.width * position;
        const y = bounds.top + bounds.height * frontAt(position, progress) - inset;
        if (index === 0) {
          context.moveTo(x, y);
        } else {
          context.lineTo(x, y);
        }
      }
    };
    context.lineJoin = "round";
    context.lineCap = "round";
    traceFront();
    context.shadowColor = "rgba(255, 91, 24, .45)";
    context.shadowBlur = bounds.height * .018;
    context.strokeStyle = "rgba(72, 36, 24, .58)";
    context.lineWidth = bounds.height * .012;
    context.stroke();
    context.shadowBlur = 0;
    context.strokeStyle = "rgba(124, 52, 27, .88)";
    context.lineWidth = bounds.height * .007;
    context.stroke();
    context.strokeStyle = "rgba(244, 91, 24, .96)";
    context.lineWidth = bounds.height * .004;
    context.stroke();
    context.globalAlpha = .68 + Math.sin(elapsed * 17) * .16;
    context.strokeStyle = "rgba(255, 218, 126, .92)";
    context.lineWidth = Math.max(.7, bounds.height * .0014);
    context.stroke();
    context.restore();
  }

  function drawFlames(progress, elapsed) {
    context.save();
    context.beginPath();
    context.rect(
      bounds.left + 1,
      bounds.top + 1,
      Math.max(0, bounds.width - 2),
      Math.max(0, bounds.height - 2),
    );
    context.clip();
    const count = Math.min(flameLanes.length, 1 + Math.floor(progress * (flameLanes.length - 1)));
    for (let index = 0; index < count; index += 1) {
      const position = flameLanes[index];
      const shape = flameShapes[index];
      const x = bounds.left + bounds.width * position;
      const y = bounds.top + bounds.height * frontAt(position, progress);
      const flicker = reducedMotion.matches
        ? 1
        : 1 + Math.sin(elapsed * 13 + shape.phase) * .12
          + Math.sin(elapsed * 8.1 + shape.phase * 1.7) * .08;
      const flameHeight = bounds.height * (shape.heightScale + progress * .025) * flicker;
      const flameWidth = bounds.width * shape.widthScale * flicker;
      const sprite = flameSprites[shape.sprite];
      const sway = reducedMotion.matches ? 0
        : Math.sin(elapsed * 3.8 + shape.phase) * flameWidth * .16
          + Math.sin(elapsed * 8.6 + shape.phase * 1.4) * flameWidth * .07;
      const lift = reducedMotion.matches ? 0 : Math.sin(elapsed * 11.2 + shape.phase) * bounds.height * .006;
      context.globalAlpha = clamp(.68 + Math.sin(elapsed * 10 + index) * .21, .3, .94);
      context.drawImage(sprite, x + sway - flameWidth / 2, y + lift - flameHeight, flameWidth, flameHeight);
    }

    if (progress > .22) {
      const sideCount = Math.ceil(progress * sideFlameOffsets.length);
      for (let index = 0; index < sideCount; index += 1) {
        const leftY = frontAt(0, progress) + sideFlameOffsets[index];
        const rightY = frontAt(1, progress) + sideFlameOffsets[index];
        const leftHeight = bounds.height * (.05 + Math.sin(elapsed * 12 + index * 2) * .012);
        const rightHeight = bounds.height * (.05 + Math.sin(elapsed * 11.3 + index * 2.4) * .012);
        const sprite = flameSprites[(index + 3) % flameSprites.length];
        const flameWidth = bounds.width * .035;
        const sway = Math.sin(elapsed * 5 + index) * flameWidth * .2;
        context.globalAlpha = .48 + Math.sin(elapsed * 9 + index) * .2;
        context.drawImage(sprite, bounds.left + sway, bounds.top + bounds.height * leftY - leftHeight, flameWidth, leftHeight);
        context.drawImage(sprite, bounds.right - flameWidth - sway, bounds.top + bounds.height * rightY - rightHeight, flameWidth, rightHeight);
      }
    }
    context.globalAlpha = 1;
    context.restore();
  }

  function drawFrame(now) {
    const elapsed = (now - startTime) / 1000;
    const delta = Math.min((now - lastFrame) / 1000, .05);
    lastFrame = now;
    const progress = clamp(elapsed / burnDuration);
    context.clearRect(0, 0, width, height);
    updatePaperMask(progress);

    if (elapsed < burnDuration) {
      const emberRate = 18 + progress * 17;
      const smokeRate = 3.5 + progress * 3;
      emberAccumulator += delta * emberRate;
      smokeAccumulator += delta * smokeRate;
      const activeEdgeSpan = Math.max(.04, progress);
      while (emberAccumulator >= 1) {
        const position = 1 - random() * activeEdgeSpan;
        const x = bounds.left + bounds.width * position;
        const y = bounds.top + bounds.height * frontAt(position, progress);
        emberCursor = spawn(embers, emberCursor, x, y, false);
        emberAccumulator -= 1;
      }
      while (smokeAccumulator >= 1) {
        const position = 1 - random() * activeEdgeSpan;
        const x = bounds.left + bounds.width * position;
        const y = bounds.top + bounds.height * frontAt(position, progress);
        smokeCursor = spawn(smoke, smokeCursor, x, y, true);
        smokeAccumulator -= 1;
      }

      drawBurnFront(progress, elapsed);
      drawFlames(progress, elapsed);
    }

    drawBurnParticles(smoke, delta, true);
    drawBurnParticles(embers, delta, false);
    drawAsh(elapsed);

    if (elapsed < endTime || !ashReady) {
      animationFrame = requestAnimationFrame(drawFrame);
      return;
    }

    updatePaperMask(1);
    letter.remove();
    resizeObserver.disconnect();
    window.removeEventListener("resize", fitIsolatedLetter);
    window.visualViewport?.removeEventListener("resize", fitIsolatedLetter);
    burnCompleted = true;
    context.globalAlpha = 1;
    animationFrame = 0;
  }

  const buttonTop = await new Promise((resolve) => {
    const finish = () => {
      if (animationFrame === 0 && !letter.isConnected) {
        resolve(getCloseButtonTop());
        return;
      }
      requestAnimationFrame(finish);
    };
    animationFrame = requestAnimationFrame(drawFrame);
    finish();
  });
  return buttonTop;
}

async function centerLetter() {
  const bounds = letter.getBoundingClientRect();
  letter.getAnimations().forEach((animation) => animation.cancel());
  envelope.classList.remove("is-letter-rising", "is-letter-settling");
  letter.classList.add("is-isolated");
  document.body.append(letter);

  letter.style.transformOrigin = "center center";
  letter.style.transition = "none";
  fitIsolatedLetter();
  letter.style.transform = "translate(-50%, -50%)";
  const targetBounds = letter.getBoundingClientRect();
  const offsetX = bounds.left + bounds.width / 2 - (targetBounds.left + targetBounds.width / 2);
  const offsetY = bounds.top + bounds.height / 2 - (targetBounds.top + targetBounds.height / 2);
  letter.style.transform = `translate(-50%, -50%) translate3d(${offsetX}px, ${offsetY}px, 0) scale(${bounds.width / targetBounds.width}, ${bounds.height / targetBounds.height})`;
  void letter.offsetWidth;

  await new Promise((resolve) => requestAnimationFrame(resolve));
  letter.style.transition = "";
  letter.style.transform = "translate(-50%, -50%)";

  await Promise.race([
    new Promise((resolve) => {
      const onTransitionEnd = (event) => {
        if (event.propertyName === "transform") {
          letter.removeEventListener("transitionend", onTransitionEnd);
          resolve();
        }
      };
      letter.addEventListener("transitionend", onTransitionEnd);
    }),
    pause(reducedMotion.matches ? 80 : 700),
  ]);
}

async function dissolveScene() {
  setState(states.DISSOLVE);
  await centerLetter();
  window.addEventListener("resize", fitIsolatedLetter, { passive: true });
  window.visualViewport?.addEventListener("resize", fitIsolatedLetter, { passive: true });

  wrapTitleGlyphs();
  const canvas = document.createElement("canvas");
  canvas.className = "scene__dissolve-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.append(canvas);

  const titleBounds = title.getBoundingClientRect();
  const envelopeBounds = envelope.getBoundingClientRect();
  const heartBounds = title.querySelector(".scene__title-heart").getBoundingClientRect();
  const particlesFinished = createDissolveParticles(canvas, titleBounds, envelopeBounds, heartBounds);
  scene.classList.add("is-dissolving");
  await particlesFinished;

  scene.classList.remove("is-dissolving");
  scene.classList.add("is-dissolved");
  setState(states.LETTER_ONLY);
  letterContent.scrollTop = 0;
  letterContent.classList.add("is-copy-revealing");
}

function setState(nextState) {
  state = nextState;
  scene.dataset.sequenceState = nextState;
}

function showCloseFallback() {
  if (window.closed) {
    return;
  }

  closeButton.classList.add("is-ended");
  closeButtonIcon.textContent = "✦";
  closeButton.setAttribute("aria-label", "Experiencia finalizada");
  closeStatus.textContent = "La experiencia ha finalizado.";
}

function closeExperience() {
  if (closeButton.disabled) {
    return;
  }

  closeButton.disabled = true;
  try {
    window.close();
  } catch {
    showCloseFallback();
    return;
  }

  window.setTimeout(showCloseFallback, 180);
}

async function handleSealPress() {
  if (animationLocked || state !== states.SEALED && state !== states.FIRST_FRACTURE && state !== states.FRACTURED) {
    return;
  }

  animationLocked = true;
  if (state !== states.FRACTURED) {
    seal.classList.remove("is-pressing");
    void seal.offsetWidth;
    seal.classList.add("is-pressing");
    window.setTimeout(() => seal.classList.remove("is-pressing"), reducedMotion.matches ? 80 : 500);
  }

  if (state === states.SEALED) {
    setState(states.FIRST_FRACTURE);
    seal.dataset.strikes = "1";
    seal.setAttribute("aria-label", "Sello fisurado una vez. Pulsa de nuevo para continuar.");
    scene.classList.add("is-first-strike");
    playCookieBreakSound(1);
    await waitForAnimation(660);
    scene.classList.remove("is-first-strike");
    animationLocked = false;
    return;
  }

  if (state === states.FIRST_FRACTURE) {
    setState(states.FRACTURED);
    seal.dataset.strikes = "2";
    seal.setAttribute("aria-label", "Sello fisurado dos veces. Pulsa una tercera vez para romperlo.");
    scene.classList.add("is-second-strike");
    playCookieBreakSound(2);
    await waitForAnimation(720);
    scene.classList.remove("is-second-strike");
    animationLocked = false;
    return;
  }

  await pause(1000);

  setState(states.HEART_BREAK);
  seal.dataset.strikes = "3";
  seal.disabled = true;
  seal.setAttribute("aria-label", "El corazón se rompe antes de abrir el sobre.");
  scene.classList.add("is-final-strike");
  title.classList.add("is-fracturing");
  playHeartGlassBreakSound();
  await waitForMotion([title.querySelector(".scene__title-heart-fracture")]);

  title.classList.add("is-heart-split");
  await waitForMotion([
    title.querySelector(".scene__title-heart-halves"),
    title.querySelector(".scene__title-heart-shards"),
  ]);

  const postFracturePauseStartedAt = performance.now();
  setState(states.SEAL_BREAK);
  seal.setAttribute("aria-label", "El sello se está rompiendo.");
  seal.classList.add("is-breaking");
  await waitForMotion([seal]);

  setState(states.SEAL_PAUSE);
  await pause(Math.max(0, 1500 - (performance.now() - postFracturePauseStartedAt)));

  setState(states.FLAP_OPEN);
  scene.classList.add("is-opening");
  envelope.classList.add("is-opening");
  startBackgroundMusic();
  const flapOpening = waitForMotion([envelope]);
  const flapDuration = Number.parseFloat(
    getComputedStyle(envelope).getPropertyValue("--flap-open-duration"),
  ) * 1000;
  await waitForAnimation(flapDuration * .61);

  setState(states.LETTER_RISE);
  envelope.classList.add("is-letter-rising");
  letter.setAttribute("aria-hidden", "false");
  await Promise.all([flapOpening, waitForMotion([letter])]);

  setState(states.LETTER_SETTLE);
  envelope.classList.remove("is-letter-rising");
  envelope.classList.add("is-letter-settling");
  await waitForMotion([letter]);

  setState(states.LETTER_OPEN);
  envelope.classList.add("is-letter-open");
  scene.classList.add("is-letter-open");
  document.body.classList.add("is-letter-open");
  await dissolveScene();
}

seal.addEventListener("click", handleSealPress);
continueButton.addEventListener("click", burnLetter);
closeButton.addEventListener("click", closeExperience);
musicVolume.addEventListener("input", () => {
  setBackgroundMusicGain();
});
loadBackgroundMusic();

function revealContinueButton() {
  if (!continueButton.disabled) {
    return;
  }

  continueButton.disabled = false;
  continueButton.classList.add("is-available");
}

if ("IntersectionObserver" in window) {
  const continueObserver = new IntersectionObserver((entries) => {
    if (entries.some((entry) => entry.isIntersecting && entry.intersectionRatio >= .95)) {
      revealContinueButton();
      continueObserver.disconnect();
    }
  }, { root: letterContent, threshold: [.95, 1] });
  continueObserver.observe(continueButton);
} else {
  letterContent.addEventListener("scroll", () => {
    if (letterContent.scrollTop + letterContent.clientHeight >= letterContent.scrollHeight - 4) {
      revealContinueButton();
    }
  }, { passive: true });
}
