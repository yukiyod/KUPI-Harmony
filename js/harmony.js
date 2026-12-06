/* ========================================
   KUPI - 和音のひびき
   2026年12月6日
   Ver.05

   ピアノ風音源

   ・バスなし、3音構成
   ・三角波
   ・微小デチューン
   ・第2倍音
   ・初期位相の最適化
   ・RMSとピーク値による音量調整
   ・ハイパスフィルター
   ・ローパスフィルター
   ・メイクアップゲイン
   ・AudioBufferによる事前生成
   ・クリックノイズ対策
======================================== */

"use strict";


// ========================================
// 1. バージョンと和音の構成
// ========================================

const VERSION = "05";

const CHORDS = {

  T: [64, 67, 72], // E4 G4 C5

  S: [65, 69, 72], // F4 A4 C5

  D: [62, 67, 71], // D4 G4 B4

  t: [63, 67, 72], // Eb4 G4 C5

  s: [65, 68, 72]  // F4 Ab4 C5

};


// ========================================
// 2. 音響パラメータ
// ========================================

// エンベロープ

const ATTACK = 0.01;
const DECAY = 0.25;
const SUSTAIN = 0.60;
const RELEASE = 0.35;


// 構成音ごとの振幅
// 最低音・中間音・最高音

const NOTE_WEIGHTS = [0.75, 0.85, 1.00];


// ========================================
// ピアノ風音色の設定
// ========================================

// 主音の三角波

const MAIN_AMPLITUDE = 1.00;

// デチューンした三角波

const DETUNE_RATIO = 1.003;
const DETUNE_AMPLITUDE = 0.60;

// 第2倍音のサイン波

const SECOND_AMPLITUDE = 0.12;


// ========================================
// 音量とフィルター
// ========================================

const MAX_PEAK = 0.80;
const TARGET_RMS = 0.32;


// ハイパスフィルター

const HPF_FREQUENCY = 500;
const HPF_Q = 0.707;


// ローパスフィルター

const LPF_FREQUENCY = 2600;
const LPF_Q = 0.707;


// フィルター通過後の音量補償

const MAKEUP_GAIN = 1.4;


// 和音切り替え時のフェード

const CHANGE_FADE = 0.04;
const LOOK_AHEAD = 0.02;


// 波形の長さ

const BUFFER_DURATION = 4.2;


// 位相の探索精度

const PHASE_STEPS = 8;
const ANALYSIS_RATE = 8000;


// ========================================
// 3. HTMLの要素
// ========================================

const audioStart =
  document.getElementById("audioStart");

const audioStatus =
  document.getElementById("audioStatus");

const chordButtons =
  document.querySelectorAll(".chord-btn");

const minorChords =
  document.getElementById("minorChords");

const toggleMinor =
  document.getElementById("toggleMinor");

const stopSound =
  document.getElementById("stopSound");

const volumeSlider =
  document.getElementById("volume");

const volumeValue =
  document.getElementById("volumeValue");

const durationSlider =
  document.getElementById("duration");

const durationValue =
  document.getElementById("durationValue");


// ========================================
// 4. 状態管理
// ========================================

let audioContext = null;

let masterGain = null;
let highPass = null;
let lowPass = null;
let makeupGain = null;

let audioReady = false;
let audioStarting = false;
let minorVisible = false;

let activeChord = null;
let activeVoice = null;
let activeTimer = null;

let requestNumber = 0;
let nextStartTime = 0;

let volumeDB = Number(volumeSlider.value);

let noteDuration = Number(durationSlider.value);

const chordBuffers = new Map();


// ========================================
// 5. 基本的な音響計算
// ========================================

function midiToFrequency(midi) {

  return 440 * Math.pow(2, (midi - 69) / 12);

}


function volumeToGain(db) {

  return Math.min(

    1,

    Math.pow(10, (db + 12) / 20)

  );

}


// RMSとクレストファクター

function analyzeSignal(data) {

  let peak = 0;
  let squareSum = 0;

  for (let i = 0; i < data.length; i++) {

    const sample = data[i];

    peak = Math.max(peak, Math.abs(sample));

    squareSum += sample * sample;

  }

  const rms = Math.sqrt(squareSum / data.length);

  const crestFactor =
    rms > 0 ? peak / rms : Infinity;

  return {

    peak,
    rms,
    crestFactor

  };

}


// ========================================
// 6. 帯域制限した三角波
// ========================================

// 三角波を奇数次倍音の加算で生成する
// ナイキスト周波数以上の倍音は加えない

function triangleWave(phase, frequency, sampleRate) {

  let sum = 0;

  const nyquist = sampleRate / 2;

  for (let harmonic = 1;
       harmonic <= 9;
       harmonic += 2) {

    if (frequency * harmonic >= nyquist) {

      break;

    }

    const sign =
      ((harmonic - 1) / 2) % 2 === 0 ? 1 : -1;

    sum +=

      sign *

      Math.sin(harmonic * phase) /

      (harmonic * harmonic);

  }

  return (8 / (Math.PI * Math.PI)) * sum;

}


// ========================================
// 7. ピアノ風の波形を生成
// ========================================

function generateWaveform(

  notes,

  phases,

  sampleRate,

  duration

) {

  const length = Math.ceil(duration * sampleRate);

  const data = new Float32Array(length);

  const frequencies = notes.map(midiToFrequency);


  // 各構成音を個別に合成する

  for (let j = 0; j < notes.length; j++) {

    const frequency = frequencies[j];

    const detunedFrequency =
      frequency * DETUNE_RATIO;

    const phaseStep =
      2 * Math.PI * frequency / sampleRate;

    const detunedPhaseStep =
      2 * Math.PI * detunedFrequency / sampleRate;

    const initialPhase = phases[j];

    const weight = NOTE_WEIGHTS[j];


    for (let i = 0; i < length; i++) {

      const phase =

        phaseStep * i + initialPhase;

      const detunedPhase =

        detunedPhaseStep * i + initialPhase;


      // 主音の三角波

      const mainTone =

        MAIN_AMPLITUDE *

        triangleWave(

          phase,

          frequency,

          sampleRate

        );


      // デチューンした三角波

      const detunedTone =

        DETUNE_AMPLITUDE *

        triangleWave(

          detunedPhase,

          detunedFrequency,

          sampleRate

        );


      // 第2倍音

      const secondHarmonic =

        SECOND_AMPLITUDE *

        Math.sin(phase * 2);


      // 構成音の振幅バランス

      data[i] +=

        weight *

        (

          mainTone +

          detunedTone +

          secondHarmonic

        );

    }

  }

  return data;

}


// ========================================
// 8. 初期位相の最適化
// ========================================

function optimizePhases(notes) {

  let bestPhases = [0, 0, 0];

  let bestCrest = Infinity;


  // 各音の波形を位相ごとに事前計算
  // 同じ波形を繰り返し計算しないようにする

  const length = Math.ceil(

    BUFFER_DURATION * ANALYSIS_RATE

  );

  const phaseBanks = notes.map(function (midi, index) {

    const frequency = midiToFrequency(midi);

    const detunedFrequency =

      frequency * DETUNE_RATIO;

    const bank = [];

    const count = index === 0 ? 1 : PHASE_STEPS;


    for (let p = 0; p < count; p++) {

      const data = new Float32Array(length);

      const phaseOffset =

        2 * Math.PI * p / PHASE_STEPS;


      for (let i = 0; i < length; i++) {

        const t = i / ANALYSIS_RATE;

        const phase =

          2 * Math.PI * frequency * t +

          phaseOffset;

        const detunedPhase =

          2 * Math.PI * detunedFrequency * t +

          phaseOffset;


        data[i] = NOTE_WEIGHTS[index] * (

          MAIN_AMPLITUDE *

          triangleWave(

            phase,

            frequency,

            ANALYSIS_RATE

          )

          +

          DETUNE_AMPLITUDE *

          triangleWave(

            detunedPhase,

            detunedFrequency,

            ANALYSIS_RATE

          )

          +

          SECOND_AMPLITUDE *

          Math.sin(phase * 2)

        );

      }

      bank.push(data);

    }

    return bank;

  });


  // 64通りの初期位相を比較

  for (let a = 0; a < PHASE_STEPS; a++) {

    for (let b = 0; b < PHASE_STEPS; b++) {

      let peak = 0;
      let squareSum = 0;

      const first = phaseBanks[0][0];
      const second = phaseBanks[1][a];
      const third = phaseBanks[2][b];


      for (let i = 0; i < length; i++) {

        const sample =

          first[i] + second[i] + third[i];

        peak = Math.max(peak, Math.abs(sample));

        squareSum += sample * sample;

      }


      const rms = Math.sqrt(squareSum / length);

      const crest =

        rms > 0 ? peak / rms : Infinity;


      if (crest < bestCrest) {

        bestCrest = crest;

        bestPhases = [

          0,

          2 * Math.PI * a / PHASE_STEPS,

          2 * Math.PI * b / PHASE_STEPS

        ];

      }

    }

  }

  return bestPhases;

}


// ========================================
// 9. AudioBufferの生成
// ========================================

function createChordBuffer(chordName, notes) {

  const sampleRate = audioContext.sampleRate;

  const phases = optimizePhases(notes);


  let data = generateWaveform(

    notes,

    phases,

    sampleRate,

    BUFFER_DURATION

  );

  let stats = analyzeSignal(data);


  // 元の位相とも比較

  const originalData = generateWaveform(

    notes,

    [0, 0, 0],

    sampleRate,

    BUFFER_DURATION

  );

  const originalStats = analyzeSignal(originalData);


  if (originalStats.crestFactor < stats.crestFactor) {

    data = originalData;

    stats = originalStats;

  }


  // RMSとピークによる音量調整

  const rmsScale =

    stats.rms > 0 ? TARGET_RMS / stats.rms : 0;

  const peakScale =

    stats.peak > 0 ? MAX_PEAK / stats.peak : 0;

  const scale = Math.min(rmsScale, peakScale);


  // AudioBufferを生成

  const buffer = audioContext.createBuffer(

    1,

    data.length,

    sampleRate

  );

  const output = buffer.getChannelData(0);


  for (let i = 0; i < data.length; i++) {

    output[i] = data[i] * scale;

  }


  // 開発者向けの解析結果

  const finalStats = analyzeSignal(output);

  console.log(chordName, {

    peak: finalStats.peak.toFixed(4),

    rms: finalStats.rms.toFixed(4),

    crestFactor: finalStats.crestFactor.toFixed(4),

    originalCrest: originalStats.crestFactor.toFixed(4)

  });

  return buffer;

}


// ========================================
// 10. 全和音の事前生成
// ========================================

function createAllChordBuffers() {

  Object.entries(CHORDS).forEach(function (entry) {

    const name = entry[0];

    const notes = entry[1];

    if (!chordBuffers.has(name)) {

      chordBuffers.set(

        name,

        createChordBuffer(name, notes)

      );

    }

  });

}


// ========================================
// 11. 音声システムの初期化
// ========================================

async function initializeAudio() {

  if (audioStarting) {

    return false;

  }


  if (

    audioReady &&

    audioContext &&

    audioContext.state === "running"

  ) {

    return true;

  }


  audioStarting = true;

  audioStatus.textContent =

    "おとの じゅんびをしています…";


  try {

    if (!audioContext) {

      const AudioContextClass =

        window.AudioContext ||

        window.webkitAudioContext;


      if (!AudioContextClass) {

        throw new Error("Web Audio API is not supported");

      }

      audioContext = new AudioContextClass();

    }


    await audioContext.resume();


    if (audioContext.state !== "running") {

      throw new Error("AudioContext is not running");

    }


    // ====================================
    // オーディオ出力の構成
    // ====================================

    if (!masterGain) {


      // マスターゲイン

      masterGain = audioContext.createGain();

      masterGain.gain.value = volumeToGain(volumeDB);


      // ハイパスフィルター

      highPass = audioContext.createBiquadFilter();

      highPass.type = "highpass";

      highPass.frequency.value = HPF_FREQUENCY;

      highPass.Q.value = HPF_Q;


      // ローパスフィルター

      lowPass = audioContext.createBiquadFilter();

      lowPass.type = "lowpass";

      lowPass.frequency.value = LPF_FREQUENCY;

      lowPass.Q.value = LPF_Q;


      // メイクアップゲイン

      makeupGain = audioContext.createGain();

      makeupGain.gain.value = MAKEUP_GAIN;


      // オーディオ接続

      masterGain.connect(highPass);

      highPass.connect(lowPass);

      lowPass.connect(makeupGain);

      makeupGain.connect(audioContext.destination);

    }


    // 和音の事前生成

    createAllChordBuffers();


    audioReady = true;

    audioStart.textContent =

      "✓ おとの じゅんびOK（Ver." +

      VERSION + "）";

    audioStart.disabled = true;

    audioStatus.textContent =

      "すきな わおんを ならしてみよう";

    return true;


  } catch (error) {

    console.error("Audio initialization error:", error);

    audioReady = false;

    audioStart.disabled = false;

    audioStart.textContent =

      "♪ おとをつかう（Ver." + VERSION + "）";

    audioStatus.textContent =

      "もういちど おしてください";

    return false;


  } finally {

    audioStarting = false;

  }

}


audioStart.addEventListener("click", initializeAudio);


// ========================================
// 12. 発音中のボタン表示
// ========================================

function updateActiveButton(chordName) {

  chordButtons.forEach(function (button) {

    const isActive =

      button.dataset.chord === chordName;

    button.classList.toggle("active", isActive);

    button.setAttribute(

      "aria-pressed",

      String(isActive)

    );

  });

}


// ========================================
// 13. フェードアウト
// ========================================

function fadeActiveVoice() {

  if (!activeVoice || !audioContext) {

    return;

  }


  const voice = activeVoice;

  activeVoice = null;

  const now = audioContext.currentTime;

  const param = voice.fadeGain.gain;


  // 発音開始前

  if (now < voice.startTime) {

    param.setValueAtTime(0, now);

    try {

      voice.source.stop(now);

    } catch (error) {

      // 停止済みの場合

    }

    return;

  }


  // 発音中

  param.setValueAtTime(1, now);

  param.linearRampToValueAtTime(

    0,

    now + CHANGE_FADE

  );


  nextStartTime = Math.max(

    nextStartTime,

    now + CHANGE_FADE

  );


  try {

    voice.source.stop(

      Math.min(

        voice.endTime + 0.01,

        now + CHANGE_FADE + 0.01

      )

    );

  } catch (error) {

    // 停止済みの場合

  }

}


// ========================================
// 14. 和音の演奏
// ========================================

async function playChord(chordName) {

  if (!CHORDS[chordName]) {

    return;

  }


  if (!audioReady) {

    audioStatus.textContent =

      "さきに「おとをつかう」をおしてください";

    return;

  }


  const currentRequest = ++requestNumber;


  if (audioContext.state !== "running") {

    const success = await initializeAudio();

    if (!success) {

      return;

    }

  }


  if (currentRequest !== requestNumber) {

    return;

  }


  // 前の和音を消音

  fadeActiveVoice();


  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  // AudioBufferSource

  const source = audioContext.createBufferSource();

  source.buffer = chordBuffers.get(chordName);


  // エンベロープ

  const envelopeGain = audioContext.createGain();

  envelopeGain.gain.value = 0;


  // 切り替え時のフェード

  const fadeGain = audioContext.createGain();

  fadeGain.gain.value = 1;


  // オーディオ接続

  source.connect(envelopeGain);

  envelopeGain.connect(fadeGain);

  fadeGain.connect(masterGain);


  // 発音時間

  const start = Math.max(

    audioContext.currentTime + LOOK_AHEAD,

    nextStartTime

  );

  const duration = noteDuration;

  const releaseTime = Math.min(

    RELEASE,

    duration * 0.35

  );


  const attackEnd = start + ATTACK;

  const releaseStart =

    start + duration - releaseTime;

  const decayEnd = Math.min(

    attackEnd + DECAY,

    releaseStart

  );

  const end = start + duration;

  const param = envelopeGain.gain;


  // Attack

  param.setValueAtTime(0, start);

  param.linearRampToValueAtTime(1, attackEnd);


  // Decay

  param.exponentialRampToValueAtTime(

    SUSTAIN,

    decayEnd

  );


  // Sustain

  param.setValueAtTime(

    SUSTAIN,

    releaseStart

  );


  // Release

  param.linearRampToValueAtTime(0, end);


  // 発音

  const voice = {

    source,

    envelopeGain,

    fadeGain,

    startTime: start,

    endTime: end

  };

  activeVoice = voice;


  source.onended = function () {

    source.disconnect();

    envelopeGain.disconnect();

    fadeGain.disconnect();

    if (activeVoice === voice) {

      activeVoice = null;

    }

  };


  source.start(start);

  source.stop(end + 0.01);


  // ボタン表示

  activeChord = chordName;

  updateActiveButton(chordName);


  activeTimer = setTimeout(

    function () {

      activeChord = null;

      updateActiveButton(null);

      activeTimer = null;

    },

    Math.max(

      0,

      (end - audioContext.currentTime) * 1000

    )

  );

}


// ========================================
// 15. 和音ボタン
// ========================================

chordButtons.forEach(function (button) {

  button.addEventListener("click", function () {

    playChord(button.dataset.chord);

  });

});


// ========================================
// 16. 停止ボタン
// ========================================

function stopAllSounds() {

  requestNumber++;


  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  fadeActiveVoice();

  activeChord = null;

  updateActiveButton(null);

}


stopSound.addEventListener("click", stopAllSounds);


// ========================================
// 17. 短三和音の表示切り替え
// ========================================

toggleMinor.addEventListener("click", function () {

  minorVisible = !minorVisible;

  minorChords.hidden = !minorVisible;

  toggleMinor.setAttribute(

    "aria-expanded",

    String(minorVisible)

  );


  if (minorVisible) {

    toggleMinor.textContent =

      "− 短三和音をかくす";

  } else {

    toggleMinor.textContent =

      "＋ 短三和音をひょうじする";


    if (activeChord === "t" || activeChord === "s") {

      stopAllSounds();

    }

  }

});


// ========================================
// 18. 音量調整
// ========================================

volumeSlider.addEventListener("input", function () {

  volumeDB = Number(volumeSlider.value);

  volumeValue.textContent = volumeDB + " dB";


  if (masterGain && audioContext) {

    masterGain.gain.setTargetAtTime(

      volumeToGain(volumeDB),

      audioContext.currentTime,

      0.03

    );

  }

});


// ========================================
// 19. 発音時間の調整
// ========================================

durationSlider.addEventListener("input", function () {

  noteDuration = Number(durationSlider.value);

  durationValue.textContent =

    noteDuration.toFixed(2) + " 秒";

});


// ========================================
// 20. ページを離れた場合
// ========================================

document.addEventListener(

  "visibilitychange",

  function () {

    if (document.hidden) {

      stopAllSounds();

    }

  }

);


// ========================================
// 21. 初期表示
// ========================================

minorChords.hidden = true;

toggleMinor.setAttribute("aria-expanded", "false");

volumeValue.textContent = volumeDB + " dB";

durationValue.textContent =

  noteDuration.toFixed(2) + " 秒";

updateActiveButton(null);


// バージョン表示

audioStart.textContent =

  "♪ おとをつかう（Ver." + VERSION + "）";