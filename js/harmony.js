
/* ========================================
   KUPI - 和音のひびき
   2026年12月6日

   スマートフォン向け音源改良版
   ・三角波ベース
   ・AudioBufferによる再生
   ・ピーク正規化
   ・滑らかな発音と消音
======================================== */

"use strict";


// ========================================
// 1. 和音
// ========================================

const CHORDS = {

  T: [48, 64, 67, 72],

  S: [53, 65, 69, 72],

  D: [43, 62, 67, 71],

  t: [48, 63, 67, 72],

  s: [53, 65, 68, 72]

};


// ========================================
// 2. 音響パラメータ
// ========================================

const ATTACK = 0.06;
const DECAY = 0.18;
const SUSTAIN = 0.85;
const RELEASE = 0.18;

// 和音切り替え時のフェード

const CHANGE_FADE = 0.06;

// 最大出力振幅

const MAX_GAIN = 0.80;

// 事前生成する波形の長さ

const BUFFER_DURATION = 4.2;

// バスの音量

const BASS_FUNDAMENTAL = 0.18;
const BASS_SECOND = 0.30;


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

let audioReady = false;
let audioStarting = false;

let minorVisible = false;

let activeChord = null;
let activeVoice = null;
let activeTimer = null;

let requestNumber = 0;

let volumeDB =
  Number(volumeSlider.value);

let noteDuration =
  Number(durationSlider.value);

// 生成した和音を保存

const chordBuffers = new Map();


// ========================================
// 5. 基本計算
// ========================================

function midiToFrequency(midi) {

  return 440 * Math.pow(
    2,
    (midi - 69) / 12
  );

}


// スライダーの最大値 -12 dB を
// MAX_GAIN に対応させる

function volumeToGain(db) {

  return MAX_GAIN * Math.pow(
    10,
    (db + 12) / 20
  );

}


// ========================================
// 6. 三角波に近い波形
// ========================================

// 奇数次倍音を使用
// 高次倍音は控えめにする

function softTriangle(phase) {

  return (

    Math.sin(phase)

    - Math.sin(phase * 3) / 9

    + Math.sin(phase * 5) / 25

    - Math.sin(phase * 7) / 49

  );

}


// ========================================
// 7. バスの波形
// ========================================

// 低域を抑えつつ
// 第2倍音で音高感を補う

function bassWave(phase, midi) {

  let secondGain = BASS_SECOND;

  // F3の第2倍音は
  // 上声部のF4と重複するため抑える

  if (midi === 53) {

    secondGain = 0.08;

  }

  return (

    BASS_FUNDAMENTAL *
    Math.sin(phase)

    +

    secondGain *
    Math.sin(phase * 2)

  );

}


// ========================================
// 8. 和音のAudioBufferを生成
// ========================================

function createChordBuffer(notes) {

  const sampleRate =
    audioContext.sampleRate;

  const length =
    Math.ceil(
      BUFFER_DURATION * sampleRate
    );

  const buffer =
    audioContext.createBuffer(

      1,
      length,
      sampleRate

    );

  const data =
    buffer.getChannelData(0);

  const frequencies =
    notes.map(midiToFrequency);

  const phaseSteps =
    frequencies.map(function (frequency) {

      return (

        2 * Math.PI *
        frequency / sampleRate

      );

    });

  let peak = 0;


  // 和音の波形を生成

  for (let i = 0; i < length; i++) {

    let sample = 0;

    for (
      let j = 0;
      j < notes.length;
      j++
    ) {

      const phase =
        phaseSteps[j] * i;

      if (j === 0) {

        // バス

        sample += bassWave(
          phase,
          notes[j]
        );

      } else {

        // 上声部

        sample += softTriangle(
          phase
        );

      }

    }

    data[i] = sample;

    peak = Math.max(
      peak,
      Math.abs(sample)
    );

  }


  // ピーク正規化
  // 各和音の最大振幅を1.0に揃える

  if (peak > 0) {

    for (
      let i = 0;
      i < length;
      i++
    ) {

      data[i] /= peak;

    }

  }

  return buffer;

}


// ========================================
// 9. すべての和音を事前生成
// ========================================

function createAllChordBuffers() {

  Object.entries(CHORDS).forEach(

    function (entry) {

      const name = entry[0];
      const notes = entry[1];

      if (!chordBuffers.has(name)) {

        chordBuffers.set(

          name,

          createChordBuffer(notes)

        );

      }

    }

  );

}


// ========================================
// 10. AudioContextの初期化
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

    if (!masterGain) {

      masterGain =
        audioContext.createGain();

      masterGain.gain.value =
        volumeToGain(volumeDB);

      masterGain.connect(
        audioContext.destination
      );

    }


    // 波形は初回のみ生成

    createAllChordBuffers();

    audioReady = true;

    audioStart.textContent =
      "✓ おとの じゅんびOK";

    audioStart.disabled = true;

    audioStatus.textContent =
      "すきな わおんを ならしてみよう";

    return true;

  } catch (error) {

    console.error(error);

    audioReady = false;

    audioStart.disabled = false;

    audioStart.textContent =
      "♪ おとをつかう";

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

  // 発音用エンベロープとは
  // 別のゲインで消音する

  const param =
    voice.fadeGain.gain;

  param.setValueAtTime(

    1,

    now

  );

  param.linearRampToValueAtTime(

    0,

    now + CHANGE_FADE

  );

  try {

    voice.source.stop(

      now + CHANGE_FADE + 0.02

    );

  } catch (error) {

    // すでに停止している場合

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


  // 前の和音を消す

  fadeActiveVoice();

  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  // AudioBufferを再生

  const source =
    audioContext.createBufferSource();

  source.buffer =
    chordBuffers.get(chordName);


  // 発音エンベロープ用ゲイン

  const envelopeGain =
    audioContext.createGain();

  envelopeGain.gain.value = 0;


  // 和音切り替え用ゲイン

  const fadeGain =
    audioContext.createGain();

  fadeGain.gain.value = 1;


  // 接続

  source.connect(envelopeGain);

  envelopeGain.connect(fadeGain);

  fadeGain.connect(masterGain);


  // 発音開始時刻

  const start =
    audioContext.currentTime + 0.01;

  const duration =
    noteDuration;

  const releaseTime =
    Math.min(
      RELEASE,
      duration * 0.35
    );

  const attackEnd =
    start + ATTACK;

  const releaseStart =
    start + duration - releaseTime;

  const decayEnd =
    Math.min(

      attackEnd + DECAY,

      releaseStart

    );

  const end =
    start + duration;

  const param =
    envelopeGain.gain;


  // Attack

  param.setValueAtTime(

    0,

    start

  );

  param.linearRampToValueAtTime(

    1,

    attackEnd

  );


  // Decay

  param.linearRampToValueAtTime(

    SUSTAIN,

    decayEnd

  );


  // Sustain

  param.setValueAtTime(

    SUSTAIN,

    releaseStart

  );


  // Release

  param.linearRampToValueAtTime(

    0,

    end

  );


  // 音を鳴らす

  const voice = {

    source: source,

    envelopeGain: envelopeGain,

    fadeGain: fadeGain

  };

  activeVoice = voice;

  source.start(start);

  source.stop(end + 0.02);


  // 再生終了後に接続を解除

  source.onended = function () {

    source.disconnect();

    envelopeGain.disconnect();

    fadeGain.disconnect();

    if (activeVoice === voice) {

      activeVoice = null;

    }

  };


  // ボタンの表示

  activeChord = chordName;

  updateActiveButton(chordName);


  // 一定時間で表示を解除

  activeTimer = setTimeout(

    function () {

      activeChord = null;

      updateActiveButton(null);

      activeTimer = null;

    },

    (duration + 0.01) * 1000

  );

}


// ========================================
// 14. 和音ボタン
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
  noteDuration.toFixed(2) + " 秒";

updateActiveButton(null);
