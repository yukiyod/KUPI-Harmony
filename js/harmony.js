
/* ========================================
   KUPI - 和音のひびき
   2026年12月6日
   Ver.04

   スマートフォン向け音響改良版

   ・バスなし、3音構成
   ・構成音の振幅バランス調整
   ・基音と第4倍音
   ・初期位相の最適化
   ・RMSとピーク値による音量調整
   ・ハイパスフィルター
   ・メイクアップゲイン
   ・AudioBufferによる事前生成
   ・クリックノイズ対策
======================================== */

"use strict";


// ========================================
// 1. バージョンと和音の構成
// ========================================

const VERSION = "04";

const CHORDS = {

  // E4 G4 C5
  T: [64, 67, 72],

  // F4 A4 C5
  S: [65, 69, 72],

  // D4 G4 B4
  D: [62, 67, 71],

  // Eb4 G4 C5
  t: [63, 67, 72],

  // F4 Ab4 C5
  s: [65, 68, 72]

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

const NOTE_WEIGHTS = [

  0.75,
  0.85,
  1.00

];


// 第4倍音

const FOURTH_AMPLITUDE = 0.18;
const FOURTH_DECAY = 0.30;


// 最大ピーク振幅

const MAX_PEAK = 0.80;


// 目標RMS

const TARGET_RMS = 0.32;


// ========================================
// ハイパスフィルター
// ========================================

// カットオフ周波数

const HPF_FREQUENCY = 500;

// Q値

const HPF_Q = 0.707;


// ========================================
// フィルター通過後の音量補償
// ========================================

// 1.0 = 補償なし
// 1.2 = 約 +1.6 dB
// 1.4 = 約 +2.9 dB
// 1.6 = 約 +4.1 dB

const MAKEUP_GAIN = 1.4;


// 和音切り替え時のフェード

const CHANGE_FADE = 0.04;


// 発音前の余裕時間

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

let makeupGain = null;


let audioReady = false;

let audioStarting = false;

let minorVisible = false;


let activeChord = null;

let activeVoice = null;

let activeTimer = null;


let requestNumber = 0;

let nextStartTime = 0;


let volumeDB =
  Number(volumeSlider.value);

let noteDuration =
  Number(durationSlider.value);


// 事前生成した和音を保存

const chordBuffers = new Map();


// ========================================
// 5. 基本的な音響計算
// ========================================

function midiToFrequency(midi) {

  return 440 * Math.pow(

    2,

    (midi - 69) / 12

  );

}


// スライダーの最大値 -12 dB を
// マスターゲイン1.0に対応させる

function volumeToGain(db) {

  return Math.min(

    1,

    Math.pow(10, (db + 12) / 20)

  );

}


// RMSとクレストファクターの計算

function analyzeSignal(data) {

  let peak = 0;

  let squareSum = 0;


  for (let i = 0; i < data.length; i++) {

    const sample = data[i];

    peak = Math.max(

      peak,

      Math.abs(sample)

    );

    squareSum += sample * sample;

  }


  const rms = Math.sqrt(

    squareSum / data.length

  );


  const crestFactor =

    rms > 0

      ? peak / rms

      : Infinity;


  return {

    peak: peak,

    rms: rms,

    crestFactor: crestFactor

  };

}


// ========================================
// 6. シロフォン風の波形を生成
// ========================================

function generateWaveform(

  notes,

  phases,

  sampleRate,

  duration

) {

  const length = Math.ceil(

    duration * sampleRate

  );


  const data =

    new Float32Array(length);


  const phaseSteps =

    notes.map(function (midi) {

      return (

        2 * Math.PI *

        midiToFrequency(midi) /

        sampleRate

      );

    });


  for (let i = 0; i < length; i++) {

    const time = i / sampleRate;


    // 第4倍音の指数減衰

    const fourthGain =

      FOURTH_AMPLITUDE *

      Math.exp(

        -Math.max(

          0,

          time - ATTACK

        ) / FOURTH_DECAY

      );


    let sample = 0;


    // 各構成音を加算

    for (

      let j = 0;

      j < notes.length;

      j++

    ) {

      const phase =

        phaseSteps[j] * i +

        phases[j];


      // 基音

      const fundamental =

        Math.sin(phase);


      // 第4倍音

      const fourth =

        fourthGain *

        Math.sin(phase * 4);


      // 構成音ごとの振幅調整

      sample +=

        NOTE_WEIGHTS[j] *

        (fundamental + fourth);

    }


    data[i] = sample;

  }


  return data;

}


// ========================================
// 7. 初期位相の最適化
// ========================================

function optimizePhases(notes) {

  let bestPhases = [0, 0, 0];

  let bestCrest = Infinity;


  for (

    let a = 0;

    a < PHASE_STEPS;

    a++

  ) {

    for (

      let b = 0;

      b < PHASE_STEPS;

      b++

    ) {

      const phases = [

        0,

        2 * Math.PI *

        a / PHASE_STEPS,

        2 * Math.PI *

        b / PHASE_STEPS

      ];


      const data =

        generateWaveform(

          notes,

          phases,

          ANALYSIS_RATE,

          BUFFER_DURATION

        );


      const stats =

        analyzeSignal(data);


      if (

        stats.crestFactor < bestCrest

      ) {

        bestCrest =

          stats.crestFactor;


        bestPhases = phases;

      }

    }

  }


  return bestPhases;

}


// ========================================
// 8. 和音のAudioBufferを生成
// ========================================

function createChordBuffer(

  chordName,

  notes

) {

  const sampleRate =

    audioContext.sampleRate;


  // 初期位相の最適化

  const phases =

    optimizePhases(notes);


  // 波形生成

  let data =

    generateWaveform(

      notes,

      phases,

      sampleRate,

      BUFFER_DURATION

    );


  let stats =

    analyzeSignal(data);


  // 位相を変えない場合と比較

  const originalData =

    generateWaveform(

      notes,

      [0, 0, 0],

      sampleRate,

      BUFFER_DURATION

    );


  const originalStats =

    analyzeSignal(originalData);


  if (

    originalStats.crestFactor <

    stats.crestFactor

  ) {

    data = originalData;

    stats = originalStats;

  }


  // RMSとピーク値による正規化

  const rmsScale =

    stats.rms > 0

      ? TARGET_RMS / stats.rms

      : 0;


  const peakScale =

    stats.peak > 0

      ? MAX_PEAK / stats.peak

      : 0;


  const scale =

    Math.min(

      rmsScale,

      peakScale

    );


  // AudioBufferの作成

  const buffer =

    audioContext.createBuffer(

      1,

      data.length,

      sampleRate

    );


  const output =

    buffer.getChannelData(0);


  for (

    let i = 0;

    i < data.length;

    i++

  ) {

    output[i] =

      data[i] * scale;

  }


  const finalStats =

    analyzeSignal(output);


  console.log(

    chordName,

    {

      peak:

        finalStats.peak.toFixed(4),

      rms:

        finalStats.rms.toFixed(4),

      crestFactor:

        finalStats.crestFactor.toFixed(4),

      originalCrest:

        originalStats.crestFactor.toFixed(4)

    }

  );


  return buffer;

}


// ========================================
// 9. 全和音の事前生成
// ========================================

function createAllChordBuffers() {

  Object.entries(CHORDS).forEach(

    function (entry) {

      const name = entry[0];

      const notes = entry[1];


      if (!chordBuffers.has(name)) {

        chordBuffers.set(

          name,

          createChordBuffer(

            name,

            notes

          )

        );

      }

    }

  );

}


// ========================================
// 10. 音声システムの初期化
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

        throw new Error(

          "Web Audio API is not supported"

        );

      }


      audioContext =

        new AudioContextClass();

    }


    await audioContext.resume();


    if (

      audioContext.state !== "running"

    ) {

      throw new Error(

        "AudioContext is not running"

      );

    }


    // ====================================
    // 音声出力の構成
    // ====================================

    if (!masterGain) {


      // 1. マスターゲイン

      masterGain =

        audioContext.createGain();


      masterGain.gain.value =

        volumeToGain(volumeDB);


      // 2. ハイパスフィルター

      highPass =

        audioContext.createBiquadFilter();


      highPass.type = "highpass";


      highPass.frequency.value =

        HPF_FREQUENCY;


      highPass.Q.value =

        HPF_Q;


      // 3. メイクアップゲイン

      makeupGain =

        audioContext.createGain();


      makeupGain.gain.value =

        MAKEUP_GAIN;


      // ==================================
      // オーディオの接続
      //
      // Master
      //   ↓
      // High Pass Filter
      //   ↓
      // Makeup Gain
      //   ↓
      // Speaker
      // ==================================

      masterGain.connect(highPass);


      highPass.connect(makeupGain);


      makeupGain.connect(

        audioContext.destination

      );

    }


    // 音源の事前生成

    createAllChordBuffers();


    audioReady = true;


    audioStart.textContent =

      "✓ おとの じゅんびOK（Ver." +

      VERSION +

      "）";


    audioStart.disabled = true;


    audioStatus.textContent =

      "すきな わおんを ならしてみよう";


    return true;


  } catch (error) {

    console.error(

      "Audio initialization error:",

      error

    );


    audioReady = false;


    audioStart.disabled = false;


    audioStart.textContent =

      "♪ おとをつかう（Ver." +

      VERSION +

      "）";


    audioStatus.textContent =

      "もういちど おしてください";


    return false;


  } finally {

    audioStarting = false;

  }

}


audioStart.addEventListener(

  "click",

  initializeAudio

);


// ========================================
// 11. 発音中のボタン表示
// ========================================

function updateActiveButton(chordName) {

  chordButtons.forEach(

    function (button) {

      const isActive =

        button.dataset.chord ===

        chordName;


      button.classList.toggle(

        "active",

        isActive

      );


      button.setAttribute(

        "aria-pressed",

        String(isActive)

      );

    }

  );

}


// ========================================
// 12. 滑らかなフェードアウト
// ========================================

function fadeActiveVoice() {

  if (

    !activeVoice ||

    !audioContext

  ) {

    return;

  }


  const voice = activeVoice;

  activeVoice = null;


  const now =

    audioContext.currentTime;


  const param =

    voice.fadeGain.gain;


  // 発音開始前の場合

  if (now < voice.startTime) {

    param.setValueAtTime(

      0,

      now

    );


    try {

      voice.source.stop(now);

    } catch (error) {

      // 停止済み

    }


    return;

  }


  // 発音中の場合

  param.setValueAtTime(

    1,

    now

  );


  param.linearRampToValueAtTime(

    0,

    now + CHANGE_FADE

  );


  // 前の和音が消えてから
  // 次の和音を開始する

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

    // 停止済み

  }

}


// ========================================
// 13. 和音の演奏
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


  const currentRequest =

    ++requestNumber;


  // AudioContextが停止していた場合

  if (

    audioContext.state !== "running"

  ) {

    const success =

      await initializeAudio();


    if (!success) {

      return;

    }

  }


  if (

    currentRequest !== requestNumber

  ) {

    return;

  }


  // 前の和音を消音

  fadeActiveVoice();


  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  // AudioBufferSourceの作成

  const source =

    audioContext.createBufferSource();


  source.buffer =

    chordBuffers.get(chordName);


  // 発音エンベロープ用

  const envelopeGain =

    audioContext.createGain();


  envelopeGain.gain.value = 0;


  // 和音切り替え用

  const fadeGain =

    audioContext.createGain();


  fadeGain.gain.value = 1;


  // オーディオの接続

  source.connect(envelopeGain);

  envelopeGain.connect(fadeGain);

  fadeGain.connect(masterGain);


  // ======================================
  // 発音時刻と発音時間
  // ======================================

  const start = Math.max(

    audioContext.currentTime +

    LOOK_AHEAD,

    nextStartTime

  );


  const duration = noteDuration;


  const releaseTime = Math.min(

    RELEASE,

    duration * 0.35

  );


  const attackEnd =

    start + ATTACK;


  const releaseStart =

    start + duration - releaseTime;


  const decayEnd = Math.min(

    attackEnd + DECAY,

    releaseStart

  );


  const end =

    start + duration;


  const param =

    envelopeGain.gain;


  // ======================================
  // Attack
  // ======================================

  param.setValueAtTime(

    0,

    start

  );


  param.linearRampToValueAtTime(

    1,

    attackEnd

  );


  // ======================================
  // Decay
  // ======================================

  param.exponentialRampToValueAtTime(

    SUSTAIN,

    decayEnd

  );


  // ======================================
  // Sustain
  // ======================================

  param.setValueAtTime(

    SUSTAIN,

    releaseStart

  );


  // ======================================
  // Release
  // ======================================

  param.linearRampToValueAtTime(

    0,

    end

  );


  // ======================================
  // 発音
  // ======================================

  const voice = {

    source: source,

    envelopeGain: envelopeGain,

    fadeGain: fadeGain,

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


  source.stop(

    end + 0.01

  );


  // 発音中のボタン表示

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

      (end - audioContext.currentTime)

      * 1000

    )

  );

}


// ========================================
// 14. 和音ボタンの操作
// ========================================

chordButtons.forEach(

  function (button) {

    button.addEventListener(

      "click",

      function () {

        playChord(

          button.dataset.chord

        );

      }

    );

  }

);


// ========================================
// 15. 停止ボタン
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


stopSound.addEventListener(

  "click",

  stopAllSounds

);


// ========================================
// 16. 短三和音の表示切り替え
// ========================================

toggleMinor.addEventListener(

  "click",

  function () {

    minorVisible =

      !minorVisible;


    minorChords.hidden =

      !minorVisible;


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


      if (

        activeChord === "t" ||

        activeChord === "s"

      ) {

        stopAllSounds();

      }

    }

  }

);


// ========================================
// 17. 音量調整
// ========================================

volumeSlider.addEventListener(

  "input",

  function () {

    volumeDB =

      Number(volumeSlider.value);


    volumeValue.textContent =

      volumeDB + " dB";


    if (

      masterGain &&

      audioContext

    ) {

      masterGain.gain.setTargetAtTime(

        volumeToGain(volumeDB),

        audioContext.currentTime,

        0.03

      );

    }

  }

);


// ========================================
// 18. 発音時間の調整
// ========================================

durationSlider.addEventListener(

  "input",

  function () {

    noteDuration =

      Number(durationSlider.value);


    durationValue.textContent =

      noteDuration.toFixed(2) +

      " 秒";

  }

);


// ========================================
// 19. ページを離れた場合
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
// 20. 初期表示
// ========================================

minorChords.hidden = true;


toggleMinor.setAttribute(

  "aria-expanded",

  "false"

);


volumeValue.textContent =

  volumeDB + " dB";


durationValue.textContent =

  noteDuration.toFixed(2) +

  " 秒";


updateActiveButton(null);


// バージョン表示

audioStart.textContent =

  "♪ おとをつかう（Ver." +

  VERSION +

  "）";
