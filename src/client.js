// dsh-notify — Web 클라이언트 템플릿.
//
// scripts/build-client.mjs가 아래의 생성 구간에 src/sounds.js의 데이터와
// src/browser-audio.js의 createBrowserAudio 구현을 채워 src/client.js를 만듭니다.
// 이 파일은 DSH의 window.__ModuleLoader__.load 형식의 독립 번들입니다.
// 상대 import를 쓰지 않고 factory 안에서 require("react")를 사용합니다.
window.__ModuleLoader__.load({
	id: "dsh-notify",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });

		var react = require("react");

		//#region 아이콘 (Phosphor Icons regular weight, 256 viewBox, fill currentColor)
		var PHOSPHOR_BELL_PATH = "M221.8,175.94C216.25,166.38,208,139.33,208,104a80,80,0,1,0-160,0c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.81a40,40,0,0,0,78.38,0H208a16,16,0,0,0,13.8-24.06ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a64,64,0,1,1,128,0c0,36.05,8.28,66.73,16,80Z";
		var PHOSPHOR_BELL_SLASH_PATH = "M53.92,34.62A8,8,0,1,0,42.08,45.38L58.82,63.8A79.59,79.59,0,0,0,48,104c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.8a40,40,0,0,0,78.4,0h15.44l19.44,21.38a8,8,0,1,0,11.84-10.76ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a63.65,63.65,0,0,1,6.26-27.62L168.09,184Zm166-4.73a8.13,8.13,0,0,1-2.93.55,8,8,0,0,1-7.44-5.08C196.35,156.19,192,129.75,192,104A64,64,0,0,0,96.43,48.31a8,8,0,0,1-7.9-13.91A80,80,0,0,1,208,104c0,35.35,8.05,58.59,10.52,64.88A8,8,0,0,1,214,179.25Z";
		//#endregion

		//#region 스타일 (Session log 버튼과 같은 DSH 테마 토큰 사용)
		var BUTTON_CSS = [
			".nb-settings{position:relative;flex:none;display:inline-flex}",
			".nb-bell-toggle{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);width:32px;height:32px;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);cursor:pointer;background:0 0;border-radius:16px;justify-content:center;align-items:center;padding:0;display:inline-flex;flex:none}",
			".nb-bell-toggle:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".nb-bell-toggle:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}",
			".nb-bell-toggle svg{flex:none}",
			".nb-bell-toggle:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}"
		].join("\n");
		var POPOVER_CSS = [
			".nb-popover{box-sizing:border-box;position:absolute;top:calc(100% + 4px);right:0;z-index:1200;width:240px;max-width:calc(100vw - 24px);padding:6px;display:flex;flex-direction:column;gap:2px;background:var(--dsw-specific-menu);border:1px solid var(--dsw-alias-border-inverted);border-radius:12px;box-shadow:var(--dsw-shadow-lv3);color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);text-align:left}",
			".nb-popover-title{font-size:12px;line-height:16px;margin:4px 4px 2px;padding:2px 6px;color:var(--dsw-alias-label-tertiary)}",
			".nb-row{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px}",
			".nb-row svg{flex:none;width:16px;height:16px;color:var(--dsw-alias-label-secondary)}",
			".nb-row-label{flex:1;font-size:13px}",
			".nb-switch{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:0 0;color:var(--dsw-alias-label-primary);font-family:var(--dsw-font-family);font-size:12px;border-radius:12px;padding:2px 10px;cursor:pointer;line-height:1.6}",
			".nb-switch:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}",
			".nb-switch:disabled{color:var(--dsw-alias-label-dimmed);cursor:default}",
			".nb-switch[aria-checked=\"false\"]{color:var(--dsw-alias-label-secondary)}",
			".nb-switch:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}",
			".nb-radio-group{padding:2px 4px;display:flex;flex-direction:column;gap:2px}",
			".nb-radio{display:flex;align-items:center;gap:8px;padding:5px 6px;border-radius:6px;font-size:13px;cursor:pointer}",
			".nb-radio:hover{background:var(--dsw-alias-interactive-bg-hover)}",
			".nb-radio input{margin:0;accent-color:var(--dsw-alias-brand-primary)}",
			".nb-radio input:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}",
			".nb-error{margin:6px 6px 2px;font-size:12px;color:var(--dsw-alias-state-error-primary)}",
			".nb-hint{margin:2px 6px 4px;font-size:12px;line-height:1.45;color:var(--dsw-alias-label-secondary)}"
		].join("\n");
		exports.POPOVER_CSS = POPOVER_CSS;
		//#endregion

		// >>> dsh-notify:sounds-start
		// 이 구간은 src/sounds.js에서 scripts/build-client.mjs가 생성했습니다. 직접 고치지 마세요.
		var EVENT_SOUNDS = Object.freeze({"complete":"done","block":"block","approval":"permission","question":"question","error":"error"});
		var SOUND_FILES = Object.freeze({"done":"done.wav","permission":"permission.wav","question":"question.wav","block":"block.wav","error":"error.wav","default":"done.wav"});
		var SEMANTIC_SOUNDS = Object.freeze(["done","block","permission","question","error","default"]);
		var SOUND_URLS = Object.freeze({"done":"/notify-bell/sounds/done.wav","permission":"/notify-bell/sounds/permission.wav","question":"/notify-bell/sounds/question.wav","block":"/notify-bell/sounds/block.wav","error":"/notify-bell/sounds/error.wav","default":"/notify-bell/sounds/done.wav"});
		exports.SOUND_URLS = SOUND_URLS;
		// <<< dsh-notify:sounds-end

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
		exports.createBrowserAudio = createBrowserAudio;

		//#region Web ↔ 백엔드 HTTP API
		/** 알림 설정 엔드포인트를 호출합니다. 네트워크 실패는 호출한 쪽의 catch로 전달됩니다. */
		function bellRpc(endpoint, args) {
			if (endpoint === "getEnabled") {
				return fetch("/notify-bell").then(function (res) { return res.json(); });
			}
			return fetch("/notify-bell/" + endpoint, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify(args || {})
			}).then(function (res) { return res.json(); });
		}
		exports.bellRpc = bellRpc;

		/** 알림 설정 문구(항상 한국어). DSH 표시 언어와 관계없이 같은 사전을 씁니다. */
		var KOREAN_TEXT = {
			notifications: "알림",
			on: "켜짐",
			off: "꺼짐",
			playback: "재생 위치",
			browser: "브라우저",
			backend: "백엔드",
			none: "사용 안 함",
			failed: "설정을 저장하지 못했습니다",
			browserHint: "브라우저 소리는 페이지를 한 번 클릭하거나 키를 누른 뒤부터 재생됩니다."
		};
		/** ko / en / zh 모두 같은 한국어 사전. 지원하지 않는 언어도 한국어로 표시됩니다. */
		var SETTINGS_I18N = { ko: KOREAN_TEXT, en: KOREAN_TEXT, zh: KOREAN_TEXT };
		exports.SETTINGS_I18N = SETTINGS_I18N;

		/** 재생 위치 선택 순서. */
		var PLAYBACK_OPTIONS = [
			{ value: "browser", key: "browser" },
			{ value: "backend", key: "backend" },
			{ value: "none", key: "none" }
		];
		exports.playbackOptions = PLAYBACK_OPTIONS;

		/** 표시 언어와 무관하게 한국어를 사용합니다. 호환을 위해 함수 시그니처만 유지합니다. */
		function detectLang(htmlLang, navLang) {
			return "ko";
		}
		exports.detectLang = detectLang;

		/** 알림 버튼의 아이콘/문구/title/aria를 계산합니다. 버튼은 항상 눌러 설정 메뉴를 엽니다. */
		function bellView(enabled, error, t) {
			var on = enabled === true;
			var label = KOREAN_TEXT.notifications;
			var title = error ? KOREAN_TEXT.failed : KOREAN_TEXT.notifications;
			return {
				icon: on ? "bell" : "bell-slash",
				label: label,
				title: title,
				pressed: on,
				ready: true
			};
		}
		exports.bellView = bellView;

		/** 설정 메뉴의 순수 뷰 매핑. enabled/playback은 서로 독립입니다. */
		function settingsView(enabled, playback, lang, error) {
			var t = SETTINGS_I18N[lang] || KOREAN_TEXT;
			var playbacks = PLAYBACK_OPTIONS.map(function (opt) {
				return { value: opt.value, label: t[opt.key], checked: playback === opt.value };
			});
			return {
				bellIcon: enabled === true ? "bell" : "bell-slash",
				enabledReady: enabled !== null,
				playbackReady: typeof playback === "string",
				enabledOn: enabled === true,
				switchLabel: enabled === true ? t.on : t.off,
				title: t.notifications,
				playbackTitle: t.playback,
				playbacks: playbacks,
				errorText: error ? t.failed : "",
				hintText: enabled === true && playback === "browser" ? t.browserHint : "",
				lang: "ko"
			};
		}
		exports.settingsView = settingsView;

		/** Escape 키로 popover를 닫을지 판단합니다. */
		function closeOnEscape(open, key) {
			return open === true && key === "Escape";
		}
		exports.closeOnEscape = closeOnEscape;

		/** 버튼과 popover 바깥을 눌렀는지 판단합니다. */
		function closeOnOutside(open, target, buttonEl, popoverEl) {
			if (open !== true) return false;
			if (!target || typeof target.nodeType !== "number") return false;
			var inButton = buttonEl && typeof buttonEl.contains === "function" && buttonEl.contains(target);
			var inPopover = popoverEl && typeof popoverEl.contains === "function" && popoverEl.contains(target);
			return !inButton && !inPopover;
		}
		exports.closeOnOutside = closeOnOutside;
		//#endregion

		//#region 설정 상태 저장소 (메뉴와 플레이어가 함께 구독)
		/**
		 * enabled/playback 상태를 한 곳에서 관리합니다.
		 * - SSE ready/state → handleReady / handleState
		 * - GET /notify-bell → refresh
		 * - 메뉴의 변경 → setEnabled / setPlayback (낙관적 반영, 실패 시 롤백)
		 * GET 응답은 요청 뒤 다른 상태 변경이 있었으면 버립니다.
		 */
		function createBellStore(rpcImpl) {
			var rpc = rpcImpl || bellRpc;
			var state = { enabled: null, playback: null, error: false, ready: false };
			var revision = 0;
			var listeners = [];
			var disposed = false;

			function snapshot() {
				return { enabled: state.enabled, playback: state.playback, error: state.error, ready: state.ready };
			}
			function notify() {
				var snap = snapshot();
				var copy = listeners.slice();
				for (var i = 0; i < copy.length; i++) {
					try { copy[i](snap); } catch (e) { /* 한 구독자 오류가 다른 구독자를 막지 않습니다. */ }
				}
			}
			function put(patch) {
				state = {
					enabled: Object.prototype.hasOwnProperty.call(patch, "enabled") ? patch.enabled : state.enabled,
					playback: Object.prototype.hasOwnProperty.call(patch, "playback") ? patch.playback : state.playback,
					error: Object.prototype.hasOwnProperty.call(patch, "error") ? patch.error : state.error,
					ready: Object.prototype.hasOwnProperty.call(patch, "ready") ? patch.ready : state.ready
				};
				revision += 1;
				notify();
			}
			function applyRemote(data, markReady) {
				if (!data || typeof data !== "object") return false;
				var patch = {};
				if (typeof data.enabled === "boolean") patch.enabled = data.enabled;
				if (typeof data.playback === "string") patch.playback = data.playback;
				patch.error = false;
				if (markReady) patch.ready = true;
				put(patch);
				return true;
			}
			function subscribe(fn) {
				listeners.push(fn);
				return function () {
					var index = listeners.indexOf(fn);
					if (index !== -1) listeners.splice(index, 1);
				};
			}
			function handleReady(data) {
				applyRemote(data, true);
			}
			function handleState(data) {
				applyRemote(data, false);
			}
			function refresh() {
				if (disposed) return Promise.resolve(null);
				var startRevision = revision;
				var request;
				try { request = Promise.resolve(rpc("getEnabled")); } catch (e) { request = Promise.reject(e); }
				return request.then(function (r) {
					if (disposed || revision !== startRevision) return r; // 더 최신 SSE/POST 상태를 지키기
					if (r && r.ok && r.value) {
						put({
							enabled: typeof r.value.enabled === "boolean" ? r.value.enabled : state.enabled,
							playback: typeof r.value.playback === "string" ? r.value.playback : state.playback,
							error: false
						});
					} else {
						put({ error: true });
					}
					return r;
				}).catch(function () {
					if (disposed || revision !== startRevision) return null;
					put({ error: true });
					return null;
				});
			}
			var enabledWrites = 0;
			var playbackWrites = 0;
			function writeEnabled(next) {
				if (disposed || typeof state.enabled !== "boolean") return Promise.resolve(null);
				var before = state.enabled;
				var myWrite = ++enabledWrites;
				put({ enabled: next, error: false });
				var request;
				try { request = Promise.resolve(rpc("setEnabled", { enabled: next })); } catch (e) { request = Promise.reject(e); }
				return request.then(function (r) {
					if (disposed) return r;
					if (r && r.ok && r.value && typeof r.value.enabled === "boolean") {
						if (enabledWrites === myWrite) put({ enabled: r.value.enabled, error: false });
					} else if (enabledWrites === myWrite) {
						put({ enabled: before, error: true });
					}
					return r;
				}).catch(function () {
					if (!disposed && enabledWrites === myWrite) put({ enabled: before, error: true });
					return null;
				});
			}
			function writePlayback(next) {
				if (disposed || typeof state.playback !== "string") return Promise.resolve(null);
				var before = state.playback;
				var myWrite = ++playbackWrites;
				put({ playback: next, error: false });
				var request;
				try { request = Promise.resolve(rpc("setPlayback", { playback: next })); } catch (e) { request = Promise.reject(e); }
				return request.then(function (r) {
					if (disposed) return r;
					if (r && r.ok && r.value && typeof r.value.playback === "string") {
						if (playbackWrites === myWrite) put({ playback: r.value.playback, error: false });
					} else if (playbackWrites === myWrite) {
						put({ playback: before, error: true });
					}
					return r;
				}).catch(function () {
					if (!disposed && playbackWrites === myWrite) put({ playback: before, error: true });
					return null;
				});
			}
			function clearError() {
				if (disposed || !state.error) return;
				put({ error: false });
			}
			function dispose() {
				disposed = true;
				listeners = [];
			}
			return {
				getSnapshot: snapshot,
				subscribe: subscribe,
				handleReady: handleReady,
				handleState: handleState,
				refresh: refresh,
				setEnabled: writeEnabled,
				setPlayback: writePlayback,
				clearError: clearError,
				dispose: dispose
			};
		}
		exports.createBellStore = createBellStore;
		//#endregion

		//#region 알림 설정 버튼과 popover
		function BellIcon(props) {
			return react.createElement(
				"svg",
				{ width: 16, height: 16, viewBox: "0 0 256 256", fill: "none", xmlns: "http://www.w3.org/2000/svg", "aria-hidden": true, focusable: "false" },
				react.createElement("path", { d: props.muted ? PHOSPHOR_BELL_SLASH_PATH : PHOSPHOR_BELL_PATH, fill: "currentColor" })
			);
		}

		/** store를 구독하는 벨 버튼 + 알림 설정 popover 컴포넌트를 만듭니다. */
		function makeBellSettingsButton(store) {
			return function BellSettingsButton(props) {
				var refs = react.useRef({ button: null, popover: null });
				var snapshotState = react.useState(store.getSnapshot());
				var snapshot = snapshotState[0];
				var setSnapshot = snapshotState[1];
				var openState = react.useState(false);
				var open = openState[0];
				var setOpen = openState[1];

				react.useEffect(function () {
					setSnapshot(store.getSnapshot());
					return store.subscribe(setSnapshot);
				}, []);

				// 최초 GET: backend 상태를 한 번 가져옵니다. SSE ready가 먼저 왔으면 그 값이 우선합니다.
				react.useEffect(function () { void store.refresh(); }, []);

				// popover를 열었는데 상태가 아직 없으면 다시 시도합니다.
				react.useEffect(function () {
					if (open && (snapshot.enabled === null || typeof snapshot.playback !== "string")) void store.refresh();
				}, [open, snapshot.enabled, snapshot.playback]);

				// 오류 문구는 3초 뒤 지웁니다.
				react.useEffect(function () {
					if (!snapshot.error) return;
					var id = setTimeout(function () { store.clearError(); }, 3000);
					return function () { clearTimeout(id); };
				}, [snapshot.error]);

				// popover가 열렸을 때만 바깥 클릭/Escape 리스너를 붙입니다.
				react.useEffect(function () {
					if (!open) return;
					var onPointer = function (event) {
						if (closeOnOutside(true, event.target, refs.current.button, refs.current.popover)) setOpen(false);
					};
					var onKey = function (event) {
						if (closeOnEscape(true, event.key)) setOpen(false);
					};
					document.addEventListener("pointerdown", onPointer, true);
					document.addEventListener("keydown", onKey, true);
					return function () {
						document.removeEventListener("pointerdown", onPointer, true);
						document.removeEventListener("keydown", onKey, true);
					};
				}, [open]);

				var enabledOn = snapshot.enabled === true;
				var playbacks = PLAYBACK_OPTIONS.map(function (opt) {
					return { value: opt.value, label: KOREAN_TEXT[opt.key], checked: snapshot.playback === opt.value };
				});
				var title = KOREAN_TEXT.notifications;
				var playbackTitle = KOREAN_TEXT.playback;
				var switchLabel = enabledOn ? KOREAN_TEXT.on : KOREAN_TEXT.off;
				var errorText = snapshot.error ? KOREAN_TEXT.failed : "";
				var hintText = enabledOn && snapshot.playback === "browser" ? KOREAN_TEXT.browserHint : "";
				var bell = bellView(snapshot.enabled, snapshot.error);

				return react.createElement(
					"div",
					{ className: "nb-settings" },
					react.createElement(
						"button",
						{
							type: "button",
							ref: function (el) { refs.current.button = el; },
							className: "nb-bell-toggle",
							"aria-label": bell.label,
							"aria-haspopup": "dialog",
							"aria-expanded": open ? "true" : "false",
							title: bell.title,
							disabled: !bell.ready,
							onClick: function () { setOpen(!open); }
						},
						react.createElement(BellIcon, { muted: bell.icon === "bell-slash" })
					),
					open ? react.createElement(
						"div",
						{
							ref: function (el) { refs.current.popover = el; },
							className: "nb-popover",
							role: "dialog",
							"aria-label": title
						},
						react.createElement("div", { className: "nb-popover-title" }, title),
						react.createElement(
							"div",
							{ className: "nb-row" },
							react.createElement(BellIcon, { muted: !enabledOn }),
							react.createElement("span", { className: "nb-row-label" }, title),
							react.createElement(
								"button",
								{
									type: "button",
									className: "nb-switch",
									role: "switch",
									"aria-checked": enabledOn ? "true" : "false",
									disabled: snapshot.enabled === null,
									onClick: function () { void store.setEnabled(!enabledOn); }
								},
								switchLabel
							)
						),
						react.createElement("div", { className: "nb-popover-title" }, playbackTitle),
						react.createElement(
							"div",
							{ className: "nb-radio-group", role: "radiogroup", "aria-label": playbackTitle },
							playbacks.map(function (opt) {
								return react.createElement(
									"label",
									{ className: "nb-radio", key: opt.value },
									react.createElement("input", {
										type: "radio",
										name: "nb-playback",
										value: opt.value,
										checked: opt.checked,
										disabled: typeof snapshot.playback !== "string",
										onChange: function () { void store.setPlayback(opt.value); }
									}),
									react.createElement("span", null, opt.label)
								);
							})
						),
						hintText ? react.createElement("div", { className: "nb-hint" }, hintText) : null,
						errorText ? react.createElement("div", { className: "nb-error", role: "status" }, errorText) : null
					) : null
				);
			};
		}
		exports.makeBellSettingsButton = makeBellSettingsButton;
		//#endregion

		//#region SSE 연결
		/** SSE data 문자열을 JSON으로 안전하게 파싱합니다. 손상된 데이터는 null. */
		function parseSseData(raw) {
			try {
				var data = JSON.parse(raw);
				return data && typeof data === "object" ? data : null;
			} catch (e) {
				return null;
			}
		}
		exports.parseSseData = parseSseData;

		/**
		 * EventSource /notify-bell/events에 연결합니다.
		 * ready/state는 상태 저장소에, notify는 플레이어에 전달합니다.
		 * 브라우저 기본 EventSource 재연결에 맡기고 과거 알림을 다시 보내지 않습니다.
		 */
		function connectSse(store, player) {
			if (typeof EventSource === "undefined") return null;
			var es = new EventSource("/notify-bell/events");
			es.addEventListener("ready", function (event) {
				var data = parseSseData(event.data);
				if (data !== null) store.handleReady(data);
			});
			es.addEventListener("state", function (event) {
				var data = parseSseData(event.data);
				if (data !== null) store.handleState(data);
			});
			es.addEventListener("notify", function (event) {
				var data = parseSseData(event.data);
				if (data !== null) player.handleFrame("notify", data);
			});
			es.onerror = function () { /* EventSource가 자동으로 다시 연결합니다. */ };
			return es;
		}
		exports.connectSse = connectSse;
		//#endregion

		//#region 플러그인 진입점
		var inject = ["slots", "locale"];

		function apply(ctx) {
			// DSH 공식 locale 사전 등록. ko/en/zh 모두 같은 한국어 사전입니다.
			// ctx.effect로 감싸 HMR 언로드 때 namespace를 해제합니다.
			ctx.effect(function () {
				if (!ctx.locale || typeof ctx.locale.register !== "function") return;
				return ctx.locale.register("notify-bell", SETTINGS_I18N);
			}, "dsh-notify: locale");

			ctx.effect(function () {
				var style = document.createElement("style");
				style.setAttribute("data-plugin", "dsh-notify");
				style.textContent = BUTTON_CSS + "\n" + POPOVER_CSS;
				document.head.append(style);
				return function () { style.remove(); };
			}, "dsh-notify: styles");

			var store = createBellStore();
			var player = createBrowserAudio();
			var unsubscribe = store.subscribe(function (snap) {
				player.handleFrame("state", { enabled: snap.enabled, playback: snap.playback });
			});

			ctx.effect(function () {
				player.attachUnlockListeners();
				var es = connectSse(store, player);
				return function () {
					if (es !== null) es.close();
					unsubscribe();
					player.dispose();
					store.dispose();
				};
			}, "dsh-notify: browser audio");

			ctx.effect(function () {
				var BellSettingsButton = makeBellSettingsButton(store);
				return ctx.slots.inject("conversation.session.header.utilities", function () {
					var dispose = ctx.slots.register({
						name: "conversation.session.header.utilities",
						id: "notify-bell-toggle",
						order: 90,
						locale: "notify-bell",
						inject: function () { return {}; }
					}, BellSettingsButton);
					return function () { dispose(); };
				});
			}, "dsh-notify: bell entry");
		}
		//#endregion

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	}
});
