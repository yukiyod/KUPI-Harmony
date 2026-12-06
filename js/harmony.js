
/* ========================================
   KUPI - 和音のひびき
   2026年12月6日

   シロフォン風音源・改良版

   ・バスなし、3音構成
   ・基音と第4倍音
   ・第4倍音のみ早く減衰
   ・持続性のあるエンベロープ
   ・AudioBufferによる再生
   ・ピーク正規化
   ・クリックノイズ対策
   ・短三和音の表示切り替え
======================================== */

"use strict";


// ========================================
// 1. 和音の構成
// ========================================

// MIDIノート番号
// バスを省略し、右手の3音のみ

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

// 基音のエンベロープ

const ATTACK = 0.01;
const DECAY = 0.25;
const SUSTAIN = 0.60;
const RELEASE = 0.35;


// 第4倍音の設定

const FOURTH_AMPLITUDE = 0.18;

// 第4倍音の指数減衰の時定数

const FOURTH_DECAY = 0.12;


// 和音切り替え時のフェード時間

const CHANGE_FADE = 0.04;


// 発音前のスケジューリング余裕

const LOOK_AHEAD = 0.02;


// 最大出力振幅

const MAX_GAIN = 0.80;


// 事前生成する波形の長さ

const BUFFER_DURATION = 4.2;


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
// MAX_GAINに対応させる

function volumeToGain(db) {

  return MAX_GAIN * Math.pow(

    10,

    (db + 12) / 20

  );

}


// ========================================
// 6. シロフォン風の波形を生成
// ========================================

// 基音と第4倍音だけを使用
//
// 第4倍音は時間とともに
// 指数関数的に減衰する
//
// 基音の発音・消音については
// 再生時のエンベロープで制御する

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


  // 各音の周波数

  const frequencies =
    notes.map(midiToFrequency);


  // 1サンプルあたりの位相変化量

  const phaseSteps =
    frequencies.map(function (frequency) {

      return (

        2 * Math.PI *

        frequency / sampleRate

      );

    });


  let peak = 0;


  // ======================================
  // 波形の生成
  // ======================================

  for (let i = 0; i < length; i++) {

    const time =
      i / sampleRate;


    // アタック終了後から
    // 第4倍音を減衰させる

    const decayTime =
      Math.max(

        0,

        time - ATTACK

      );


    const fourthGain =

      FOURTH_AMPLITUDE *

      Math.exp(

        -decayTime / FOURTH_DECAY

      );


    let sample = 0;


    // 3つの構成音を加算

    for (

      let j = 0;

      j < phaseSteps.length;

      j++

    ) {

      const phase =
        phaseSteps[j] * i;


      // 基音

      const fundamental =

        Math.sin(phase);


      // 第4倍音

      const fourth =

        fourthGain *

        Math.sin(phase * 4);


      sample +=

        fundamental +

        fourth;

    }


    data[i] = sample;


    peak = Math.max(

      peak,

      Math.abs(data[i])

    );

  }


  // ======================================
  // ピーク正規化
  // ======================================

  // 和音ごとに最大振幅を1.0にする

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
// 7. 全和音の事前生成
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
// 8. 音声システムの初期化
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


    // スマートフォンの音声制限を解除

    await audioContext.resume();


    if (

      audioContext.state !== "running"

    ) {

      throw new Error(

        "AudioContext is not running"

      );

    }


    // マスターゲイン

    if (!masterGain) {

      masterGain =

        audioContext.createGain();


      masterGain.gain.value =

        volumeToGain(volumeDB);


      masterGain.connect(

        audioContext.destination

      );

    }


    // 音源を事前生成する

    createAllChordBuffers();


    audioReady = true;


   audioStart.textContent =
  "✓ おとの じゅんびOK（Ver.01）";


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
// 9. 発音中のボタン表示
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
// 10. 滑らかなフェードアウト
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


  // 発音開始前の場合は
  // 無音のまま停止する

  if (now < voice.startTime) {

    param.setValueAtTime(

      0,

      now

    );


    try {

      voice.source.stop(now);

    } catch (error) {

      // 停止済みの場合

    }


    return;

  }


  // 発音中の場合は滑らかに消音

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

    // 停止済みの場合

  }

}


// ========================================
// 11. 和音の演奏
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


  // 音声システムの復帰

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


  // 前の和音を滑らかに停止

  fadeActiveVoice();


  // 以前の表示タイマーを解除

  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  // ======================================
  // AudioBufferの再生
  // ======================================

  const source =

    audioContext.createBufferSource();


  source.buffer =

    chordBuffers.get(chordName);


  // 発音用エンベロープ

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


  // ======================================
  // 発音時間
  // ======================================

  const start = Math.max(

    audioContext.currentTime + LOOK_AHEAD,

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

  // 0から滑らかに立ち上げる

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

  // 打撃音らしい自然な減衰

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

  // 最後は完全に無音になるようにする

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


  // ======================================
  // 発音中の表示
  // ======================================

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
// 12. 和音ボタンの操作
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
// 13. 停止ボタン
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
// 14. 短三和音の表示切り替え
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
// 15. 音量調整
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

      // 音量変化を滑らかにする

      masterGain.gain.setTargetAtTime(

        volumeToGain(volumeDB),

        audioContext.currentTime,

        0.03

      );

    }

  }

);


// ========================================
// 16. 発音時間の調整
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
// 17. ページを離れた場合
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
// 18. 初期表示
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
