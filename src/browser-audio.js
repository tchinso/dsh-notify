/**
 * dsh-notify — 브라우저 재생기(단일 구현).
 *
 * 이 파일의 `dsh-notify:player-start` ~ `dsh-notify:player-end` 구간이
 * scripts/build-client.mjs에 의해 src/client.template.js의 같은 구간에 그대로
 * 삽입됩니다. 그래서 여기의 구현과 실제 Web 클라이언트의 구현은 같습니다.
 * 구간 안에서는 import/export를 쓰지 않고, 외부에서는 SOUND_URLS만 참조합니다.
 *
 * 브라우저 자동 재생 정책 때문에 첫 pointerdown/keydown 사용자 동작에서
 * AudioContext를 만들거나 resume합니다. 성공하면 다섯 WAV를 미리 디코딩합니다.
 * 잠겨 있는 동안 받은 알림은 몰아서 재생하지 않습니다.
 */
import { SOUND_URLS } from './sounds.js';
export { SOUND_URLS };

// >>> dsh-notify:player-start
var UNLOCK_EVENT_TYPES = ['pointerdown', 'keydown'];

function createBrowserAudio(options) {
	options = options || {};
	var audioContextCtor = options.AudioContextCtor !== undefined
		? options.AudioContextCtor
		: (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : undefined);
	var fetchImpl = options.fetchImpl !== undefined
		? options.fetchImpl
		: (typeof fetch === 'function' ? fetch : undefined);

	var ctx = null;
	var state = {
		locked: true,
		ready: false,
		enabled: true,
		playback: 'browser',
		lastError: '',
		plays: 0
	};
	/** URL → AudioBuffer Promise. 진행 중인 요청도 공유합니다. */
	var buffers = new Map();
	/** 지금 재생 중인 BufferSource. dispose/음소거 때 정리합니다. */
	var activeSources = new Set();
	var unlockDisposer = null;
	var contextStateListener = null;
	var disposed = false;
	/** 상태가 바뀔 때마다 증가. 늦게 끝난 비동기 재생을 취소하는 세대 표시입니다. */
	var generation = 0;

	function errorText(error) {
		return error && error.message ? error.message : String(error);
	}

	function clearBlocked() {
		if (unlockDisposer !== null) {
			var dispose = unlockDisposer;
			unlockDisposer = null;
			try { dispose(); } catch (e) { /* 무시 */ }
		}
	}

	function attachUnlockListeners() {
		if (disposed || unlockDisposer !== null) return;
		var handler = function () { return unlock(); };
		if (typeof options.attachUnlockListeners === 'function') {
			unlockDisposer = options.attachUnlockListeners(handler) || function () {};
			return;
		}
		if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
		for (var i = 0; i < UNLOCK_EVENT_TYPES.length; i++) window.addEventListener(UNLOCK_EVENT_TYPES[i], handler, true);
		unlockDisposer = function () {
			for (var i = 0; i < UNLOCK_EVENT_TYPES.length; i++) window.removeEventListener(UNLOCK_EVENT_TYPES[i], handler, true);
		};
	}

	function onContextStateChange(audio) {
		if (disposed || ctx !== audio) return;
		if (audio.state === 'suspended') {
			state.locked = true;
			attachUnlockListeners();
		} else if (audio.state === 'closed') {
			ctx = null;
			state.locked = true;
			attachUnlockListeners();
		} else if (audio.state === 'running') {
			state.locked = false;
		}
	}

	function detachContextListener() {
		if (ctx !== null && contextStateListener !== null) {
			try { ctx.removeEventListener && ctx.removeEventListener('statechange', contextStateListener); } catch (e) { /* 무시 */ }
		}
		contextStateListener = null;
	}

	function ensureCtx() {
		if (disposed) return null;
		if (ctx !== null) {
			if (ctx.state !== 'closed') return ctx;
			detachContextListener();
			ctx = null;
			state.locked = true;
		}
		if (!audioContextCtor) {
			state.lastError = 'AudioContext를 사용할 수 없습니다';
			return null;
		}
		try {
			ctx = new audioContextCtor();
		} catch (error) {
			ctx = null;
			state.lastError = 'AudioContext 생성 실패: ' + errorText(error);
			return null;
		}
		contextStateListener = function () { onContextStateChange(ctx); };
		try {
			if (typeof ctx.addEventListener === 'function') ctx.addEventListener('statechange', contextStateListener);
		} catch (e) { /* 상태 이벤트가 없어도 재생 전 검사로 대응합니다. */ }
		return ctx;
	}

	function stopActiveSources() {
		activeSources.forEach(function (source) {
			try { source.stop(); } catch (e) { /* 이미 끝난 소스 */ }
			try { source.disconnect && source.disconnect(); } catch (e) { /* 무시 */ }
		});
		activeSources.clear();
	}

	/** URL 하나의 AudioBuffer를 불러옵니다. 진행 중인 Promise를 공유하고, 실패한 항목만 캐시에서 지웁니다. */
	function loadBuffer(audio, url) {
		var cached = buffers.get(url);
		if (cached !== undefined) return cached;
		if (!fetchImpl) return Promise.reject(new Error('fetch를 사용할 수 없습니다'));
		var promise = Promise.resolve()
			.then(function () { return fetchImpl(url); })
			.then(function (response) {
				if (!response || !response.ok) throw new Error('음원 요청 실패 ' + url + ' → ' + (response ? response.status : '?'));
				return response.arrayBuffer();
			})
			.then(function (arrayBuffer) { return audio.decodeAudioData(arrayBuffer); });
		buffers.set(url, promise);
		promise.catch(function () {
			if (buffers.get(url) === promise) buffers.delete(url);
		});
		return promise;
	}

	/** 성공한 뒤 다섯 WAV를 미리 디코딩해 둡니다. 실패한 항목은 다음 재생 때 다시 시도됩니다. */
	function preload(audio) {
		var seen = {};
		Object.keys(SOUND_URLS).forEach(function (sound) {
			var url = SOUND_URLS[sound];
			if (seen[url]) return;
			seen[url] = true;
			try {
				loadBuffer(audio, url).catch(function (error) { state.lastError = '음원 준비 실패: ' + errorText(error); });
			} catch (error) {
				state.lastError = '음원 준비 실패: ' + errorText(error);
			}
		});
	}

	function unlock() {
		if (disposed) return Promise.resolve(false);
		var audio = ensureCtx();
		if (audio === null) return Promise.resolve(false);
		var resuming;
		try {
			resuming = audio.state === 'suspended' ? audio.resume() : undefined;
		} catch (error) {
			state.lastError = '오디오 활성화 실패: ' + errorText(error);
			return Promise.resolve(false);
		}
		return Promise.resolve(resuming).then(function () {
			if (disposed || ctx !== audio) return false;
			var ok = audio.state === 'running';
			if (ok) {
				state.locked = false;
				state.lastError = '';
				clearBlocked();
				preload(audio);
			} else {
				state.locked = true;
			}
			return ok;
		}).catch(function (error) {
			state.lastError = '오디오 활성화 실패: ' + errorText(error);
			return false;
		});
	}

	function applyState(data) {
		var changed = false;
		if (data && typeof data.enabled === 'boolean' && data.enabled !== state.enabled) {
			state.enabled = data.enabled;
			changed = true;
		}
		if (data && typeof data.playback === 'string' && data.playback !== state.playback) {
			state.playback = data.playback;
			changed = true;
		}
		if (changed) {
			generation += 1;
			if (!state.enabled || state.playback !== 'browser') stopActiveSources();
		}
	}

	function playSound(sound) {
		if (typeof sound !== 'string' || !Object.hasOwn(SOUND_URLS, sound)) {
			state.lastError = '알 수 없는 소리: ' + String(sound);
			return Promise.resolve(false);
		}
		if (disposed) return Promise.resolve(false);
		if (!state.enabled || state.playback !== 'browser') return Promise.resolve(false);
		var audio = ensureCtx();
		if (audio === null) return Promise.resolve(false);
		if (audio.state !== 'running') {
			state.locked = true;
			state.lastError = '자동 재생 잠김: 페이지를 클릭하거나 키를 누르세요';
			attachUnlockListeners();
			return Promise.resolve(false);
		}
		var myGeneration = generation;
		return loadBuffer(audio, SOUND_URLS[sound]).then(function (buffer) {
			// 디코딩을 기다리는 사이 음소거·모드 변경·dispose가 있었다면 재생하지 않습니다.
			if (disposed || myGeneration !== generation || !state.enabled || state.playback !== 'browser'
				|| ctx !== audio || audio.state !== 'running') return false;
			var source = audio.createBufferSource();
			source.buffer = buffer;
			source.connect(audio.destination);
			activeSources.add(source);
			if (typeof source.addEventListener === 'function') {
				source.addEventListener('ended', function () { activeSources.delete(source); });
			} else {
				source.onended = function () { activeSources.delete(source); };
			}
			try {
				source.start();
			} catch (error) {
				activeSources.delete(source);
				state.lastError = '재생 실패: ' + errorText(error);
				return false;
			}
			state.plays += 1;
			state.locked = false;
			state.lastError = '';
			return true;
		}).catch(function (error) {
			state.lastError = '재생 실패: ' + errorText(error);
			return false;
		});
	}

	function handleFrame(event, data) {
		if (event === 'ready') {
			state.ready = true;
			applyState(data);
			return;
		}
		if (event === 'state') {
			applyState(data);
			return;
		}
		if (event === 'notify') {
			if (!state.enabled || state.playback !== 'browser') return;
			void playSound(data && data.sound);
			return;
		}
		state.lastError = '알 수 없는 SSE 이벤트: ' + String(event);
	}

	function getState() {
		return {
			locked: state.locked,
			ready: state.ready,
			enabled: state.enabled,
			playback: state.playback,
			lastError: state.lastError,
			plays: state.plays
		};
	}

	function dispose() {
		if (disposed) return;
		disposed = true;
		generation += 1;
		clearBlocked();
		stopActiveSources();
		buffers.clear();
		if (ctx !== null) {
			var audio = ctx;
			detachContextListener();
			ctx = null;
			try {
				var closing = audio.close();
				if (closing && typeof closing.catch === 'function') closing.catch(function () { /* 닫기 실패 무시 */ });
			} catch (error) { /* 닫기 실패 무시 */ }
		}
		state.locked = true;
	}

	return {
		unlock: unlock,
		playSound: playSound,
		handleFrame: handleFrame,
		attachUnlockListeners: attachUnlockListeners,
		getState: getState,
		dispose: dispose
	};
}
// <<< dsh-notify:player-end

export { createBrowserAudio };