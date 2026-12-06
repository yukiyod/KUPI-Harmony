
/* ========================================
   KUPI - 和音のひびき
   2026年12月6日

   ・T / S / D / t / s の演奏
   ・短三和音の表示切り替え
   ・音量調整
   ・発音時間の調整
   ・自動消音
   ・ビブラフォン風の音源
   ・クリックノイズ対策

   外部ライブラリ不要
======================================== */

"use strict";


// ========================================
// 1. 和音の構成
// ========================================

// MIDIノート番号
// 最初の音がバス

const CHORDS = {

  // C3 + E4 G4 C5
  T: [48, 64, 67, 72],

  // F3 + F4 A4 C5
  S: [53, 65, 69, 72],

  // G2 + D4 G4 B4
  D: [43, 62, 67, 71],

  // C3 + Eb4 G4 C5
  t: [48, 63, 67, 72],

  // F3 + F4 Ab4 C5
  s: [53, 65, 68, 72]

};


// ========================================
// 2. 音響パラメータ
// ========================================

// 基音のエンベロープ

const ATTACK = 0.10;
const DECAY = 0.60;
const SUSTAIN = 0.65;
const RELEASE = 0.35;

// 和音切り替え時のフェード時間

const CHANGE_FADE = 0.06;

// 音量調整時のフェード時間

const VOLUME_FADE = 0.05;

// クリックノイズ対策用の
// スケジューリング余裕時間

const LOOK_AHEAD = 0.025;

const MASTER_SCALE = 0.8;


// ========================================
// 3. 倍音の構成
// ========================================

// ratio      : 周波数比
// amplitude  : 相対振幅
// decayScale : 減衰時間の倍率
// sustain    : 持続レベルの倍率

// 上声部：ビブラフォン風

const UPPER_PARTIALS = [

  {
    ratio: 1,
    amplitude: 1.00,
    decayScale: 1.00,
    sustain: 1.00
  },

  {
    ratio: 2,
    amplitude: 0.035,
    decayScale: 0.60,
    sustain: 0.50
  },

  {
    ratio: 3,
    amplitude: 0.015,
    decayScale: 0.40,
    sustain: 0.25
  },

  {
    ratio: 4,
    amplitude: 0.15,
    decayScale: 0.35,
    sustain: 0.12
  }

];


// バス：第2倍音を補強

const BASS_PARTIALS = [

  {
    ratio: 1,
    amplitude: 0.18,
    decayScale: 1.00,
    sustain: 1.00
  },

  {
    ratio: 2,
    amplitude: 0.48,
    decayScale: 0.85,
    sustain: 0.85
  },

  {
    ratio: 3,
    amplitude: 0.18,
    decayScale: 0.55,
    sustain: 0.40
  },

  {
    ratio: 4,
    amplitude: 0.04,
    decayScale: 0.35,
    sustain: 0.20
  }

];


// ========================================
// 4. HTMLの要素を取得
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
// 5. 状態の管理
// ========================================

let audioContext = null;

let masterGain = null;

let audioReady = false;

let audioStarting = false;

let minorVisible = false;

let activeChord = null;

let activeTimer = null;

// 音源を保存する

const voices = new Map();

// 現在の設定

let volumeDB =
  Number(volumeSlider.value);

let noteDuration =
  Number(durationSlider.value);


// ========================================
// 6. 基本的な音響計算
// ========================================

// MIDIノート番号から周波数に変換

function midiToFrequency(midi) {

  return 440 * Math.pow(
    2,
    (midi - 69) / 12
  );

}


// dBから振幅比に変換

function dbToAmplitude(db) {

  return MASTER_SCALE * Math.pow(
    10,
    db / 20
  );

}


// 音源を識別するための名前
// 同じ音高でもバスと上声部は分ける

function voiceKey(midi, isBass) {

  return (
    (isBass ? "bass-" : "upper-") +
    midi
  );

}


// ========================================
// 7. エンベロープの管理
// ========================================

// 現在のゲイン値を計算する
// 急な音量変化を防ぐために使用

function envelopeValueAt(partial, time) {

  const points = partial.points;

  if (points.length === 0) {

    return 0;

  }

  if (time <= points[0].time) {

    return points[0].value;

  }

  for (
    let i = 1;
    i < points.length;
    i++
  ) {

    const a = points[i - 1];
    const b = points[i];

    if (time <= b.time) {

      const length =
        b.time - a.time;

      if (length <= 0) {

        return b.value;

      }

      const position =
        (time - a.time) / length;

      return (
        a.value +
        (b.value - a.value) *
        position
      );

    }

  }

  return points[points.length - 1].value;

}


// 現在のゲイン値を保持したまま
// 未来のエンベロープを取り消す

function holdPartial(partial, time) {

  const currentValue =
    envelopeValueAt(partial, time);

  const param =
    partial.gain.gain;

  if (
    typeof param.cancelAndHoldAtTime
    === "function"
  ) {

    param.cancelAndHoldAtTime(time);

  } else {

    param.cancelScheduledValues(time);

    param.setValueAtTime(
      currentValue,
      time
    );

  }

  // 現在より前の履歴を保持

  partial.points =
    partial.points.filter(function (point) {

      return point.time < time;

    });

  partial.points.push({

    time: time,
    value: currentValue

  });

  return currentValue;

}


// ========================================
// 8. 音源を生成する
// ========================================

function createVoice(midi, isBass) {

  const frequency =
    midiToFrequency(midi);

  const definitions = isBass
    ? BASS_PARTIALS
    : UPPER_PARTIALS;

  const voice = {

    midi: midi,
    isBass: isBass,
    partials: []

  };

  definitions.forEach(function (definition) {

    const oscillator =
      audioContext.createOscillator();

    oscillator.type = "sine";

    oscillator.frequency.value =
      frequency * definition.ratio;

    const gain =
      audioContext.createGain();

    // 初期状態では完全に無音

    gain.gain.value = 0;

    oscillator.connect(gain);

    gain.connect(masterGain);

    oscillator.start();

    voice.partials.push({

      oscillator: oscillator,

      gain: gain,

      definition: definition,

      points: [

        {
          time: audioContext.currentTime,
          value: 0
        }

      ]

    });

  });

  return voice;

}


// ========================================
// 9. 必要な音源を事前に作成
// ========================================

function createAllVoices() {

  Object.values(CHORDS).forEach(

    function (notes) {

      notes.forEach(function (midi, index) {

        const isBass =
          index === 0;

        const key =
          voiceKey(midi, isBass);

        if (!voices.has(key)) {

          voices.set(

            key,

            createVoice(
              midi,
              isBass
            )

          );

        }

      });

    }

  );

}


// ========================================
// 10. 音声システムの準備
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

    if (!masterGain) {

      masterGain =
        audioContext.createGain();

      masterGain.gain.value =
        dbToAmplitude(volumeDB);

      masterGain.connect(
        audioContext.destination
      );

    }

    // 音源は一度だけ作る

    createAllVoices();

    audioReady = true;

    audioStart.textContent =
      "✓ おとの じゅんびOK";

    audioStart.disabled = true;

    audioStatus.textContent =
      "すきな わおんを ならしてみよう";

    return true;

  } catch (error) {

    audioReady = false;

    audioStart.disabled = false;

    audioStart.textContent =
      "♪ おとをつかう";

    audioStatus.textContent =
      "もういちど おしてください";

    console.error(
      "Audio initialization error:",
      error
    );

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
// 11. 音を滑らかに消す
// ========================================

function fadeVoice(voice, time, fadeTime) {

  voice.partials.forEach(

    function (partial) {

      holdPartial(
        partial,
        time
      );

      const endTime =
        time + fadeTime;

      partial.gain.gain
        .linearRampToValueAtTime(
          0,
          endTime
        );

      partial.points.push({

        time: endTime,
        value: 0

      });

    }

  );

}


// ========================================
// 12. すべての音を減衰させる
// ========================================

function fadeAllVoices(time, fadeTime) {

  voices.forEach(function (voice) {

    fadeVoice(

      voice,
      time,
      fadeTime

    );

  });

}


// ========================================
// 13. 1音を発音する
// ========================================

function playVoice(
  voice,
  startTime,
  duration
) {

  voice.partials.forEach(

    function (partial) {

      const definition =
        partial.definition;

      const param =
        partial.gain.gain;

      // 直前の音が残っている場合も
      // 滑らかにつなぐ

      holdPartial(
        partial,
        startTime
      );

      const amplitude =
        definition.amplitude;

      const attackEnd =
        startTime + ATTACK;

      const decayDuration =
        DECAY *
        definition.decayScale;

      const decayEnd =
        attackEnd +
        decayDuration;

      const sustainLevel =
        amplitude *
        SUSTAIN *
        definition.sustain;

      // durationは
      // 余韻を含む音全体の長さ

      const releaseTime =
        Math.min(
          RELEASE,
          duration * 0.35
        );

      const noteOffTime =
        startTime +
        duration -
        releaseTime;

      const endTime =
        startTime + duration;


      // ==================================
      // Attack
      // ==================================

      param.linearRampToValueAtTime(

        amplitude,

        attackEnd

      );

      partial.points.push({

        time: attackEnd,
        value: amplitude

      });


      // ==================================
      // Decay / Sustain
      // ==================================

      let releaseStartLevel;

      if (noteOffTime < decayEnd) {

        // Decay途中で音を離す場合

        const progress =

          (noteOffTime - attackEnd) /

          decayDuration;

        releaseStartLevel =

          amplitude +

          (sustainLevel - amplitude) *

          progress;

        param.linearRampToValueAtTime(

          releaseStartLevel,

          noteOffTime

        );

        partial.points.push({

          time: noteOffTime,

          value: releaseStartLevel

        });

      } else {

        // Sustainまで到達する場合

        param.linearRampToValueAtTime(

          sustainLevel,

          decayEnd

        );

        param.setValueAtTime(

          sustainLevel,

          noteOffTime

        );

        partial.points.push({

          time: decayEnd,

          value: sustainLevel

        });

        partial.points.push({

          time: noteOffTime,

          value: sustainLevel

        });

      }


      // ==================================
      // Release
      // ==================================

      param.linearRampToValueAtTime(

        0,

        endTime

      );

      partial.points.push({

        time: endTime,

        value: 0

      });

    }

  );

}


// ========================================
// 14. 発音中のボタン表示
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
// 15. 和音を演奏する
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

  // スマートフォンで音声が
  // 一時停止していた場合に復帰

  if (
    audioContext.state !== "running"
  ) {

    const success =
      await initializeAudio();

    if (!success) {

      return;

    }

  }


  // 以前の表示タイマーを解除

  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }


  // 音声処理の開始時刻

  const now =
    audioContext.currentTime;

  const fadeStart =
    now + LOOK_AHEAD;

  const startTime =
    fadeStart + CHANGE_FADE;


  // 前の和音を滑らかに消す

  fadeAllVoices(

    fadeStart,

    CHANGE_FADE

  );


  // 新しい和音を鳴らす

  const notes =
    CHORDS[chordName];

  notes.forEach(

    function (midi, index) {

      const key =

        voiceKey(
          midi,
          index === 0
        );

      const voice =
        voices.get(key);

      playVoice(

        voice,

        startTime,

        noteDuration

      );

    }

  );


  // 発音中の表示

  activeChord = chordName;

  updateActiveButton(
    chordName
  );


  // 一定時間で表示も解除

  activeTimer = setTimeout(

    function () {

      activeChord = null;

      updateActiveButton(null);

      activeTimer = null;

    },

    (
      LOOK_AHEAD +
      CHANGE_FADE +
      noteDuration
    ) * 1000

  );

}


// ========================================
// 16. 和音ボタンの操作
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
// 17. 停止ボタン
// ========================================

function stopAllSounds() {

  if (activeTimer !== null) {

    clearTimeout(activeTimer);

    activeTimer = null;

  }

  if (
    audioContext &&
    audioReady
  ) {

    fadeAllVoices(

      audioContext.currentTime,

      CHANGE_FADE

    );

  }

  activeChord = null;

  updateActiveButton(null);

}


stopSound.addEventListener(

  "click",

  stopAllSounds

);


// ========================================
// 18. 短三和音の表示切り替え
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

      // 非表示になる和音が
      // 発音中なら停止する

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
// 19. 音量調整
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

      // 音量の変更も滑らかに行う

      masterGain.gain.setTargetAtTime(

        dbToAmplitude(volumeDB),

        audioContext.currentTime,

        VOLUME_FADE

      );

    }

  }

);


// ========================================
// 20. 発音時間の調整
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
// 21. ページを離れた場合
// ========================================

// 誤ってバックグラウンドで
// 音が鳴り続けないようにする

document.addEventListener(

  "visibilitychange",

  function () {

    if (document.hidden) {

      stopAllSounds();

    }

  }

);


// ========================================
// 22. 初期表示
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
