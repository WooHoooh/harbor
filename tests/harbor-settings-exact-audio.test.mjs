#!/usr/bin/env node


import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const PUBLIC = join(ROOT, 'public');
const read = (name) => readFileSync(join(PUBLIC, name), 'utf8');

const app = read('app.js');
const themes = read('themes.css');
const overview = read('overview-analytics.js');
const index = read('index.html');
const sw = read('sw.js');

function functionSource(source, name) {
  const match = source.match(new RegExp(`function\\s+${name}\\s*\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n  \\}`));
  assert.ok(match, `app.js must define ${name}()`);
  return match[0];
}

function functionBlock(source, name) {
  const match = functionSource(source, name).match(/\{([\s\S]*)\n  \}$/);
  return match ? match[1] : '';
}

function loadAudioRuntime() {
  const names = [
    'currentMusicSession', 'mediaAudioPlaying', 'audioListeningState', 'audioAutoEqualizerOn', 'effectiveAudioBackground',
    'syncAudioBackground', 'setAudioAutoVisualizer', 'chooseAudioBackground', 'handleAudioBgState'
  ];
  const calls = { modes: [], vanta: [], ambient: [], announcements: [], saved: 0, ui: 0, classes: {} };
  const state = {
    prefs: { audioBackground: 'dots', audioAutoVisualizer: true },
    audio: { menuOpen: false, capturing: false, audible: false, starting: false, source: '', error: '', visualizerActive: false },
    media: { status: null }
  };
  const context = {
    app: state,
    window: {
      HarborAudioBg: {
        setMode(mode) { calls.modes.push(mode); },
        setAmbient(active) { calls.ambient.push(Boolean(active)); }
      },
      HarborVanta: {
        stop() { calls.vanta.push('stop'); },
        start() { calls.vanta.push('start'); return Promise.resolve(); }
      }
    },
    document: { documentElement: { classList: { toggle(name, on) { calls.classes[name] = Boolean(on); } } } },
    console: { warn() {} },
    savePrefs() { calls.saved += 1; },
    updateThemeAudioUi() { calls.ui += 1; },
    announce(message) { calls.announcements.push(message); },
    textValue(value) { return typeof value === 'string' ? value.trim() : ''; },
    isRecord(value) { return Boolean(value) && typeof value === 'object' && !Array.isArray(value); }
  };
  vm.createContext(context);
  const code = names.map(function (name) { return functionSource(app, name); }).join('\n');
  vm.runInContext(code + '\nthis.audioRuntime = { ' + names.join(', ') + ' };', context);
  return { api: context.audioRuntime, state: state, calls: calls };
}

test('exact numbers pref formats token counts without K/M/B abbreviations', () => {
  assert.match(app, /exactNumbers:\s*false/, 'exactNumbers must default to false');
  assert.match(app, /audioBackground:\s*"dots"/, 'audioBackground must default to dots');
  const prefs = functionBlock(app, 'readPrefs');
  assert.match(prefs, /exactNumbers:\s*typeof source\.exactNumbers === "boolean"/, 'readPrefs must accept saved exactNumbers');
  assert.match(prefs, /audioBackground:\s*source\.audioBackground === "visualizer"/, 'readPrefs must accept saved audioBackground');

  const tokens = functionBlock(app, 'formatTokens');
  assert.match(tokens, /app\.prefs\.exactNumbers === true/, 'formatTokens must check exactNumbers');
  assert.match(tokens, /return Math\.round\(number\)\.toLocaleString\("en-US"\)/, 'formatTokens must return comma-separated whole numbers');
  const context = functionBlock(app, 'formatContext');
  assert.match(context, /app\.prefs\.exactNumbers === true/, 'formatContext must check exactNumbers');

  const prefsSection = functionBlock(app, 'buildPrefsSection');
  assert.match(prefsSection, /prefExactNumbers/, 'Settings must render the exact numbers checkbox');
  assert.match(prefsSection, /app\.prefs\.exactNumbers = exactToggle\.checked/, 'checkbox must save the pref');
  assert.match(prefsSection, /Exact numbers/, 'checkbox needs a visible label');
  assert.match(app, /spendView:\s*"spent"/, 'spendView must default to spent');
  assert.match(app, /spendView:\s*source\.spendView === "saved" \? "saved" : "spent"/, 'readPrefs must restore the spend view choice');
  assert.match(app, /HarborOverviewAnalytics\.render\(view, app\.data, \{[\s\S]*?exactNumbers: app\.prefs\.exactNumbers === true,[\s\S]*?spendView: app\.prefs\.spendView === "saved" \? "saved" : "spent",[\s\S]*?onSpendViewChange: function \(next\) \{[\s\S]*?app\.prefs\.spendView = next === "saved" \? "saved" : "spent";[\s\S]*?savePrefs\(\);[\s\S]*?\}\)/, 'Overview analytics must receive exactNumbers and the spend view with a saved toggle handler');
  assert.match(overview, /function render\(container, state, options\)/, 'overview render must accept options');
  assert.match(overview, /exactNumbers \? formatInteger\(value\) : compactNumber\(value\)/, 'overview compact values must switch to full integers');
});

test('Themes has an audio subsection below themes with a stop control while capture is active', () => {
  const build = functionBlock(app, 'buildThemesSection');
  assert.match(build, /data-audio-toggle/, 'Themes needs an audio trigger');
  assert.match(build, /data-audio-menu/, 'audio trigger needs a source chooser');
  assert.match(build, /data-audio-source/, 'chooser must offer audio sources');
  assert.match(build, /data-audio-slot/, 'Themes must reserve the audio subsection slot');
  assert.ok(build.indexOf('data-audio-slot') > build.lastIndexOf('data-theme-more'), 'audio slot must come after the themes and More button');

  const ui = functionBlock(app, 'updateThemeAudioUi');
  assert.match(ui, /const listening = capturing;/, 'subsection must stay visible while audio capture is active');
  assert.match(ui, /slot\.hidden = !listening;/, 'subsection must hide when capture is stopped');
  assert.match(ui, /if \(!listening\) \{\s*slot\.replaceChildren\(\);\s*return;/, 'subsection DOM must not exist while hidden');
  assert.match(ui, /audible \? "Sound detected" : "Waiting for sound"/, 'live badge must match whether sound is detected');
  assert.match(ui, /data-audio-bg-choice/, 'subsection must offer dots and visualizer choices');
  assert.match(ui, /\[\["dots", "Dots"\], \["visualizer", "Equalizer"\]\]/, 'choices must be Dots and Equalizer');
  assert.match(ui, /data-audio-stop/, 'subsection needs a stop listening button');
  assert.match(ui, /Media is playing\. The equalizer switches automatically\./, 'Themes must explain automatic media detection');

  const sync = functionBlock(app, 'syncAudioBackground');
  assert.match(sync, /audioListeningState\(\) && effectiveAudioBackground\(\) === "visualizer"/, 'visualizer must only run while listening');
  assert.match(sync, /has-audio-bg/, 'visualizer must toggle the vanta-hiding class');
  assert.match(sync, /HarborVanta\.stop/, 'visualizer must stop the dots renderer while active');
  assert.match(sync, /HarborVanta\.start/, 'dots must resume when listening stops or dots are chosen');

  const bind = functionBlock(app, 'bindEvents');
  assert.match(bind, /closest\("\[data-audio-toggle\]"\)/, 'audio trigger needs a click handler');
  assert.match(bind, /closest\("\[data-audio-source\]"\)/, 'audio source buttons need a click handler');
  assert.match(bind, /closest\("\[data-audio-bg-choice\]"\)/, 'dots/visualizer switch needs a click handler');
  assert.match(functionBlock(app, 'chooseAudioBackground'), /app\.prefs\.audioBackground = next/, 'choice must persist in prefs');
  assert.match(bind, /closest\("\[data-audio-stop\]"\)/, 'stop listening needs a click handler');
  assert.match(functionBlock(app, 'startApp'), /setupAudioBackground\(\)/, 'app must subscribe to audio state after start');

  for (const selector of [
    '.theme-head-row', '.theme-audio-trigger', '.theme-audio-menu', '.theme-audio-status',
    '.theme-audio-slot', '.theme-audio-subsection', '.theme-audio-switch', '.theme-audio-choice',
    '.theme-audio-auto', '.theme-audio-auto-input', '.theme-audio-auto-copy',
  ]) {
    assert.ok(themes.includes(selector), `themes.css must style ${selector}`);
  }
  assert.match(themes, /\.theme-audio-choice\[aria-pressed="true"\]/, 'active audio background choice needs a pressed style');
  assert.match(themes, /\.theme-audio-live\.is-waiting::before/, 'waiting audio badge needs a quieter dot');
  assert.match(index, /href="audio-bg\.css"/);
  assert.match(index, /src="audio-bg\.js"/);
  assert.match(sw, /const CACHE = 'harbor-shell-v27';/);
  assert.match(sw, /'\/audio-bg\.css'/);
  assert.match(sw, /'\/audio-bg\.js'/);
});

test('auto equalizer runs the saved functions through sound, silence, toggles, and manual choices', () => {
  assert.match(app, /audioAutoVisualizer:\s*true/, 'audioAutoVisualizer must default to true');
  const prefs = functionBlock(app, 'readPrefs');
  assert.match(prefs, /audioAutoVisualizer:\s*typeof source\.audioAutoVisualizer === "boolean" \? source\.audioAutoVisualizer : DEFAULT_PREFS\.audioAutoVisualizer/, 'readPrefs must restore saved audioAutoVisualizer');
  const { api, state, calls } = loadAudioRuntime();

  assert.equal(api.effectiveAudioBackground(), 'dots', 'silent capture with auto on starts on dots');
  api.handleAudioBgState({ capturing: true, audible: true, source: 'display' });
  assert.equal(api.effectiveAudioBackground(), 'visualizer', 'detected sound with auto on picks the equalizer');
  assert.equal(calls.modes.at(-1), 'visualizer', 'detected sound switches HarborAudioBg to the equalizer');
  assert.equal(calls.vanta.at(-1), 'stop', 'the dots field pauses while equalizer bars run');
  assert.equal(calls.classes['has-audio-bg'], true, 'the audio background class turns on');

  api.handleAudioBgState({ capturing: true, audible: false });
  assert.equal(calls.modes.at(-1), 'dots', 'silence returns the background to dots');
  assert.equal(calls.vanta.at(-1), 'start', 'the dots field resumes after silence');
  assert.equal(calls.classes['has-audio-bg'], false, 'the audio background class turns off');

  api.handleAudioBgState({ capturing: true, audible: true });
  assert.equal(calls.modes.at(-1), 'visualizer');
  const savedBeforeOff = calls.saved;
  api.setAudioAutoVisualizer(false);
  assert.equal(state.prefs.audioAutoVisualizer, false, 'turning auto off saves the pref');
  assert.equal(calls.saved, savedBeforeOff + 1, 'changing auto equalizer persists prefs');
  assert.equal(calls.modes.at(-1), 'dots', 'turning auto off stops automatic bars at once');
  assert.equal(api.effectiveAudioBackground(), 'dots', 'manual dots apply after auto is off');

  api.setAudioAutoVisualizer(true);
  assert.equal(state.prefs.audioAutoVisualizer, true, 'turning auto on saves the pref');
  assert.equal(calls.modes.at(-1), 'visualizer', 'turning auto on shows bars while sound is playing');

  state.prefs.audioAutoVisualizer = false;
  state.prefs.audioBackground = 'visualizer';
  api.handleAudioBgState({ capturing: true, audible: true });
  assert.equal(calls.modes.at(-1), 'visualizer', 'manual Equalizer still works with auto off');
  api.handleAudioBgState({ capturing: true, audible: false });
  assert.equal(calls.modes.at(-1), 'dots', 'manual Equalizer rests on dots when sound stops');
  state.prefs.audioBackground = 'dots';
  state.prefs.audioAutoVisualizer = true;

  api.handleAudioBgState({ capturing: true, audible: true });
  assert.equal(calls.modes.at(-1), 'visualizer');
  api.chooseAudioBackground('dots');
  assert.equal(state.prefs.audioBackground, 'dots');
  assert.equal(state.prefs.audioAutoVisualizer, false, 'choosing Dots while auto bars show turns auto off');
  assert.equal(calls.modes.at(-1), 'dots', 'choosing Dots while sound plays shows dots at once');
  assert.match(calls.announcements.at(-1), /Auto equalizer off/, 'the Dots override is announced');

  api.handleAudioBgState({ capturing: true, audible: false });
  state.prefs.audioAutoVisualizer = true;
  state.prefs.audioBackground = 'visualizer';
  api.chooseAudioBackground('dots');
  assert.equal(state.prefs.audioBackground, 'dots');
  assert.equal(state.prefs.audioAutoVisualizer, true, 'choosing Dots while silent keeps auto on for the next sound');

  api.chooseAudioBackground('visualizer');
  assert.equal(state.prefs.audioBackground, 'visualizer');
  assert.equal(calls.announcements.at(-1), 'Equalizer background.');
});

test('a playing media session drives the equalizer automatically without manual capture', () => {
  assert.match(app, /function mediaAudioPlaying\(\)/, 'app.js must read playback state from the media session');
  const { api, state, calls } = loadAudioRuntime();
  state.media.status = { available: true, session: { playing: true, title: 'Track' } };
  api.handleAudioBgState({ capturing: false, audible: false, source: '', error: '' });
  assert.equal(api.effectiveAudioBackground(), 'visualizer', 'auto equalizer must pick the bars while media plays');
  assert.equal(calls.ambient.at(-1), true, 'playing media must turn on ambient visualizer mode');
  assert.equal(calls.modes.at(-1), 'visualizer');
  assert.equal(calls.vanta.at(-1), 'stop', 'dots stop while the automatic bars run');
  assert.equal(calls.classes['has-audio-bg'], true);

  state.media.status = { available: true, session: { playing: false } };
  api.handleAudioBgState({ capturing: false, audible: false });
  assert.equal(calls.ambient.at(-1), false, 'paused media must turn ambient mode off');
  assert.equal(calls.modes.at(-1), 'dots');
  assert.equal(calls.vanta.at(-1), 'start');
  assert.equal(calls.classes['has-audio-bg'], false);

  state.media.status = { available: true, session: { playing: true } };
  state.prefs.audioAutoVisualizer = false;
  state.prefs.audioBackground = 'dots';
  api.handleAudioBgState({ capturing: false, audible: false });
  assert.equal(calls.modes.at(-1), 'dots', 'Auto equalizer off keeps dots while media plays');
  assert.equal(calls.ambient.at(-1), false, 'Auto equalizer off keeps ambient mode off when dots are chosen');

  state.prefs.audioBackground = 'visualizer';
  api.handleAudioBgState({ capturing: false, audible: false });
  assert.equal(calls.modes.at(-1), 'visualizer', 'manual Equalizer still runs with Auto equalizer off');
  assert.equal(calls.ambient.at(-1), true, 'manual Equalizer turns ambient mode on while media plays');

  state.prefs.audioAutoVisualizer = true;
  state.prefs.audioBackground = 'dots';
  api.handleAudioBgState({ capturing: true, audible: false });
  assert.equal(calls.ambient.at(-1), false, 'real capture takes over from ambient mode');
  assert.equal(calls.modes.at(-1), 'dots', 'silent capture keeps dots even while media plays');

  state.media.status = { available: true, held: true, session: { playing: true } };
  api.handleAudioBgState({ capturing: false, audible: false });
  assert.equal(calls.ambient.at(-1), false, 'held polls must not keep ambient bars running after playback ends');
  assert.equal(calls.modes.at(-1), 'dots');

  state.media.status = { available: false, session: null };
  api.handleAudioBgState({ capturing: false, audible: false });
  assert.equal(calls.ambient.at(-1), false, 'unavailable media must not turn on ambient mode');
  assert.equal(calls.modes.at(-1), 'dots');

  const poll = functionBlock(app, 'pollMedia');
  assert.match(poll, /app\.prefs\.musicWidget === false && !audioAutoEqualizerOn\(\)/, 'hidden widget must keep polling while Auto equalizer is on');
  assert.match(poll, /syncAudioBackground\(\);\s*updateThemeAudioUi\(\);/, 'every media poll must refresh the automatic equalizer');
  const stopPolling = functionBlock(app, 'stopPolling');
  assert.match(stopPolling, /app\.media\.status = null/, 'stopping polling must clear stale media playback');
  assert.match(stopPolling, /syncAudioBackground\(\)/, 'stopping polling must stop the automatic equalizer');
});

test('auto equalizer controls appear in the audio menu and active audio subsection', () => {
  const row = functionBlock(app, 'audioAutoRow');
  assert.match(row, /data-audio-auto/, 'auto toggle needs a data hook');
  assert.match(row, /Auto equalizer/, 'auto toggle needs a clear label');
  assert.match(row, /audioAutoEqualizerOn\(\)/, 'auto toggle must start from the saved pref');
  const build = functionBlock(app, 'buildThemesSection');
  assert.match(build, /audioMenu\.appendChild\(audioAutoRow\(\)\)/, 'Audio menu must offer Auto equalizer before listening starts');
  const ui = functionBlock(app, 'updateThemeAudioUi');
  assert.match(ui, /querySelectorAll\("\[data-audio-auto\]"\)/, 'both auto checkboxes must stay in sync');
  assert.match(ui, /const current = effectiveAudioBackground\(\)/, 'pressed background must show the effective choice');
  assert.match(ui, /subsection\.appendChild\(audioAutoRow\(\)\)/, 'active audio subsection must include Auto equalizer');
  const bind = functionBlock(app, 'bindEvents');
  assert.match(bind, /closest\("\[data-audio-auto\]"\)/, 'change handler must catch auto equalizer toggles');
  assert.match(bind, /setAudioAutoVisualizer\(autoToggle\.checked\)/, 'toggle must call the auto setter');
  assert.match(bind, /chooseAudioBackground\(audioChoice\.getAttribute\("data-audio-bg-choice"\)\)/, 'Dots/Equalizer buttons must use the shared choice helper');
});
