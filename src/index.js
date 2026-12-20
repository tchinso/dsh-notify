/**
 * dsh-notify — DeepSeek Harness 알림 플러그인 (의미 소리).
 *
 * Cordis 플러그인으로서 `name`, `inject`, `Config`, `apply(ctx, config)`를
 * 내보냅니다. 이벤트를 분류해 의미 소리 하나를 정하고, 선택된 재생 위치
 * (browser / backend / none)로 보냅니다.
 *
 * 주요 의미 소리:
 *   complete  → turn/end(completed) 뒤 검증된 최종 assistant 텍스트 답변
 *   approval  → session/event approval/asked
 *   question  → session/event tool/call name === 'ask_user_question'
 *   block     → goal/changed change.operation === 'block'
 *   error     → agent/error
 *
 * 기준: DSH 0.3.0-rc.4 공개 이벤트 계약. 알려지지 않은 이벤트는 무시합니다.
 */
import { loadConfig, writeEnabled, writePlayback, mergeConfig, VALID_PLAYBACKS, BUNDLED_SOUND_DIRECTORY } from './config.js';
import { createBellBackend } from './bell.js';
import { createWavBackend } from './wav.js';
import { createLogBackend } from './log.js';
import { createTurnTracker } from './turns.js';
import { createSseHub } from './sse.js';
import { classifyGoalChange, classifyApproval, classifyQuestion, classifyAgentError } from './events.js';
import { SOUND_FILES } from './sounds.js';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import pkg from '../package.json' with { type: 'json' };

export { Config } from './config.js';

export const name = 'notify-bell';

/** 실행 중인 플러그인 버전(package.json 기준). HTTP 응답의 version 필드에 씁니다. */
export const PLUGIN_VERSION = pkg.version;

/** 이 플러그인은 서비스를 요구하지 않고 이벤트만 소비합니다. */
export const inject = [];

/** 허용된 음원 파일명 (실제 패키지 파일 이름만). */
const SOUND_FILE_NAMES = Object.freeze([...new Set(Object.values(SOUND_FILES))]);

export function apply(ctx, config = {}, options = {}) {
	const warn = options.warn ?? ((message) => process.stderr.write(message + '\n'));
	const reportWarn = (message) => {
		try { warn(message); } catch { /* 경고 출력 실패도 무시 */ }
	};
	const reportError = (where, error) => {
		let detail;
		try { detail = error instanceof Error ? error.message : String(error); } catch { detail = '(오류 객체)'; }
		reportWarn('[notify-bell] ' + where + ' 처리 중 오류: ' + detail);
	};

	const { config: fileConfig, path } = loadConfig({
		configPath: options.configPath,
		warn: reportWarn
	});
	// 우선순위: Cordis 명시 설정 > legacy 파일 > 스키마 기본값.
	config = mergeConfig(config, fileConfig);

	const persistEnabled = options.writeEnabled ?? writeEnabled;
	const persistPlayback = options.writePlayback ?? writePlayback;

	/** Web UI에서 바로 바꿀 수 있는 런타임 상태. */
	let enabled = config.enabled;
	let playback = config.playback;

	const backendOptions = {
		gapMs: config.bell.gapMs,
		permissionGapMs: config.bell.permissionGapMs,
		write: options.write,
		isTTY: options.isTTY
	};
	// soundPack: 'wav'는 WAV(실패 시 BEL), 'default'는 예전 BEL 전용.
	const backend = config.soundPack === 'wav'
		? createWavBackend({
			...backendOptions,
			directory: config.wav.directory,
			bundledDirectory: BUNDLED_SOUND_DIRECTORY,
			fallback: config.wav.fallback,
			spawn: options.spawn,
			spawnSync: options.spawnSync,
			existsSync: options.existsSync,
			player: options.player
		})
		: createBellBackend(backendOptions);
	if (typeof ctx.effect === 'function') ctx.effect(() => () => backend.dispose(), 'notify-bell 오디오 백엔드');

	const sse = createSseHub({
		heartbeatMs: options.heartbeatMs ?? 15_000,
		maxConnections: options.maxConnections,
		backpressureMs: options.backpressureMs,
		maxBufferedBytes: options.maxBufferedBytes
	});
	if (typeof ctx.effect === 'function') ctx.effect(() => () => sse.dispose(), 'notify-bell SSE 허브');

	const log = createLogBackend({ maxLength: config.objective.maxLength, write: options.write });

	/** 로그 기록 실패가 알림 재생이나 다른 이벤트 처리를 막지 않게 따로 감쌉니다. */
	const safeLine = (text) => {
		try {
			log.line(text);
		} catch (error) {
			reportError('알림 기록', error);
		}
	};

	/**
	 * 의미 소리 출력. enabled가 아닌 상태에서는 아무것도 재생하지 않습니다.
	 * browser → SSE, backend → 로컬 백엔드, none → 기록만.
	 */
	const notify = (sound) => {
		if (!enabled) return;
		if (playback === 'browser') sse.broadcast({ sound });
		else if (playback === 'backend') backend.play(sound);
	};
	const notifySafe = (sound) => {
		try {
			notify(sound);
		} catch (error) {
			reportError('알림 재생', error);
		}
	};

	const maxDedupeKeys = Number.isSafeInteger(options.maxDedupeKeys) && options.maxDedupeKeys > 0
		? options.maxDedupeKeys
		: 1000;
	const notified = new Map();
	const sessionlessNotified = new Set();
	const seenObjects = new WeakSet();

	/** 유한 Set에 key를 기억합니다. 이미 있으면 false. 한도 초과 시 가장 오래된 항목 제거. */
	const remember = (store, key) => {
		if (store.has(key)) return false;
		if (store.size >= maxDedupeKeys) {
			const oldest = store.values().next().value;
			if (oldest !== undefined) store.delete(oldest);
		}
		store.add(key);
		return true;
	};

	/**
	 * 중복 + enabled + events.*.enabled를 검사합니다.
	 * dedupeKey가 없으면 "같은 객체가 다시 오는 경우"만 WeakSet으로 막습니다.
	 * 서로 다른 이벤트를 unknown 하나로 합치지 않습니다.
	 */
	const admit = (classified, source) => {
		if (!classified || typeof classified !== 'object') return false;
		if (!enabled) return false;
		const evt = config.events[classified.kind];
		if (!evt?.enabled) return false;
		if (classified.kind === 'complete') return true; // turns tracker가 턴당 한 번만 만듭니다.
		const key = classified.dedupeKey;
		if (typeof key === 'string' && key.length > 0) {
			const sessionId = typeof classified.sessionId === 'string' && classified.sessionId.length > 0
				? classified.sessionId
				: null;
			if (sessionId !== null) {
				let keys = notified.get(sessionId);
				if (!keys) {
					keys = new Set();
					notified.set(sessionId, keys);
				}
				return remember(keys, key);
			}
			return remember(sessionlessNotified, key);
		}
		if (source !== null && (typeof source === 'object' || typeof source === 'function')) {
			if (seenObjects.has(source)) return false;
			seenObjects.add(source);
		}
		return true;
	};

	/** 설정 상태 스냅샷을 모든 연결에 보냅니다. 실패해도 저장된 상태는 유지합니다. */
	const broadcastState = () => {
		try {
			sse.broadcastState({ enabled, playback });
		} catch (error) {
			reportError('상태 방송', error);
		}
	};

	/** enabled 변경: 파일 저장 성공 후에만 런타임 상태를 바꿉니다. */
	const setEnabled = (next) => {
		persistEnabled(path, next);
		enabled = next;
		broadcastState();
	};

	/** playback 변경: 검증 → 저장 성공 → 런타임 변경 → 상태 방송. */
	const setPlayback = (next) => {
		if (typeof next !== 'string' || !VALID_PLAYBACKS.includes(next)) {
			throw new Error('올바르지 않은 재생 위치: ' + String(next));
		}
		persistPlayback(path, next);
		playback = next;
		broadcastState();
	};

	//Web → backend 설정 API와 음원 제공.
	// GET  /notify-bell                         → { ok, value: { enabled, playback }, version }
	// POST /notify-bell/setEnabled { enabled }  → 저장 + 런타임 반영
	// POST /notify-bell/setPlayback { playback } → 저장 + 런타임 반영
	// POST /notify-bell/toggle                  → enabled 반전
	// GET  /notify-bell/events                  → SSE(ready/state/notify)
	// GET  /notify-bell/sounds/<name>.wav       → 패키지 WAV 5개만
	ctx.inject(['webServer'], (webCtx) => {
		const readBody = async (req) => {
			const chunks = [];
			for await (const chunk of req) chunks.push(chunk);
			return Buffer.concat(chunks).toString('utf8');
		};
		const json = (res, status, body) => {
			const text = JSON.stringify(body);
			res.writeHead(status, { 'content-type': 'application/json' });
			res.end(text);
		};
		const soundsDir = BUNDLED_SOUND_DIRECTORY;
		/** name → { body, etag }. 파일 내용은 바뀌지 않으므로 한 번 읽고 기억합니다. */
		const soundCache = new Map();
		const allowedNames = new Set(SOUND_FILE_NAMES);

		/** 허용 목록의 WAV만 제공합니다. 내용 기반 ETag, no-cache, 304 재검증. */
		const serveSound = async (name, req, res) => {
			if (!allowedNames.has(name)) {
				return json(res, 404, { ok: false, error: { code: 'not-found', message: '알 수 없는 소리: ' + name } });
			}
			try {
				let entry = soundCache.get(name);
				if (entry === undefined) {
					const body = await readFile(join(soundsDir, name));
					const etag = '"' + createHash('sha256').update(body).digest('hex') + '"';
					entry = { body, etag };
					soundCache.set(name, entry);
				}
				const ifNoneMatch = req?.headers?.['if-none-match'];
				if (typeof ifNoneMatch === 'string') {
					const matches = ifNoneMatch.split(',').map((part) => part.trim().replace(/^W\//, ''));
					if (matches.includes('*') || matches.includes(entry.etag)) {
						res.writeHead(304, { etag: entry.etag, 'cache-control': 'no-cache' });
						res.end();
						return;
					}
				}
				res.writeHead(200, {
					'content-type': 'audio/wav',
					'cache-control': 'no-cache',
					etag: entry.etag,
					'content-length': entry.body.length
				});
				res.end(entry.body);
			} catch (error) {
				if (error?.code === 'ENOENT') {
					return json(res, 404, { ok: false, error: { code: 'not-found', message: '알 수 없는 소리: ' + name } });
				}
				throw error;
			}
		};

		webCtx.webServer.register({
			kind: 'prefix',
			path: '/notify-bell',
			handler: async (req, res) => {
				const url = new URL(req.url ?? '/', 'http://notify-bell');
				const endpoint = url.pathname.replace(/^\/notify-bell\/?/, '') || 'getEnabled';
				try {
					if (endpoint === 'events') {
						if (req.method !== 'GET') return json(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET을 사용하세요' } });
						sse.attach(req, res, {
							enabled,
							playback,
							soundPack: config.soundPack,
							version: PLUGIN_VERSION
						});
						sse.start();
						return;
					}
					if (endpoint.startsWith('sounds/')) {
						if (req.method !== 'GET') return json(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET을 사용하세요' } });
						return await serveSound(endpoint.slice('sounds/'.length), req, res);
					}
					if (endpoint === 'getEnabled') {
						if (req.method !== 'GET') return json(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'GET을 사용하세요' } });
						return json(res, 200, { ok: true, value: { enabled, playback }, version: PLUGIN_VERSION });
					}
					if (req.method !== 'POST') {
						return json(res, 405, { ok: false, error: { code: 'method-not-allowed', message: 'POST를 사용하세요' } });
					}
					let args = {};
					try {
						args = JSON.parse((await readBody(req)) || '{}');
					} catch {
						return json(res, 400, { ok: false, error: { code: 'bad-request', message: '본문이 JSON이 아닙니다' } });
					}
					if (endpoint === 'setEnabled') {
						if (typeof args.enabled !== 'boolean') return json(res, 400, { ok: false, error: { code: 'bad-request', message: 'enabled는 boolean이어야 합니다' } });
						setEnabled(args.enabled);
						return json(res, 200, { ok: true, value: { enabled, playback }, version: PLUGIN_VERSION });
					}
					if (endpoint === 'setPlayback') {
						if (typeof args.playback !== 'string' || !VALID_PLAYBACKS.includes(args.playback)) {
							return json(res, 400, { ok: false, error: { code: 'bad-request', message: 'playback은 browser | backend | none 중 하나여야 합니다' } });
						}
						setPlayback(args.playback);
						return json(res, 200, { ok: true, value: { enabled, playback }, version: PLUGIN_VERSION });
					}
					if (endpoint === 'toggle') {
						setEnabled(!enabled);
						return json(res, 200, { ok: true, value: { enabled, playback }, version: PLUGIN_VERSION });
					}
					return json(res, 404, { ok: false, error: { code: 'not-found', message: '알 수 없는 경로: ' + endpoint } });
				} catch (error) {
					return json(res, 500, { ok: false, error: { code: 'write-failed', message: error instanceof Error ? error.message : String(error) } });
				}
			}
		});
	});

	/** 각 이벤트 처리기의 예외를 격리합니다. */
	const guard = (where, handler) => (...args) => {
		try {
			return handler(...args);
		} catch (error) {
			reportError(where, error);
			return undefined;
		}
	};

	// ── goal/changed: change.operation === 'block'만 알림 ──
	ctx.on('goal/changed', guard('goal/changed', (payload) => {
		const change = payload?.change;
		const classified = classifyGoalChange(change, { agentId: payload?.agent?.id });
		if (!classified || !admit(classified, payload)) return;

		const objective = log.truncate(classified.objective ?? '(목표 내용을 볼 수 없음)');
		const createdAt = classified.createdAt;
		const durationS = createdAt === null ? null : Math.max(0, Math.round((Date.now() - createdAt) / 1000));
		const durationText = durationS === null ? '' : ' (' + durationS + '초)';
		safeLine('[notify-bell] ⚠ 차단됨' + durationText + ': ' + objective);
		notifySafe(config.events.block.sound);
	}));

	// ── 턴 추적 (완료 판정) ──
	const turns = createTurnTracker();

	ctx.on('session/disposed', guard('session/disposed', (session) => {
		const sessionId = session?.id;
		if (typeof sessionId === 'string' && sessionId.length > 0) notified.delete(sessionId);
		turns.onSessionDisposed(session);
	}));

	ctx.on('session/event', guard('session/event', (session, event) => {
		if (!event || typeof event !== 'object') return;

		// 0) 질문 호출도 tool/call이므로 반드시 먼저 턴 추적기에 전달합니다.
		if (event.type === 'tool/call') {
			try { turns.onToolCall(session, event); } catch (error) { reportError('tool/call 추적', error); }
		}

		// 1) 승인 / 질문: 즉시 알림 (minDuration 영향 없음)
		let classified = null;
		try {
			classified = classifyApproval(session, event) ?? classifyQuestion(session, event);
		} catch (error) {
			reportError('승인·질문 분류', error);
		}
		if (classified) {
			if (!admit(classified, event)) return;
			if (classified.kind === 'question') {
				const text = log.truncate(classified.questionText ?? '(질문 내용 없음)');
				const optionsText = classified.optionsCount > 0 ? ' (선택지 ' + classified.optionsCount + '개)' : '';
				safeLine('[notify-bell] ❓ 질문: ' + text + optionsText);
				notifySafe(config.events.question.sound);
				return;
			}
			const reasonText = classified.reason === null ? '' : ': ' + classified.reason;
			safeLine('[notify-bell] 🔐 승인: ' + log.truncate(classified.toolName) + log.truncate(reasonText));
			notifySafe(config.events.approval.sound);
			return;
		}

		// 2) 턴 흐름: 시작 시각 · 사용자 요약 · assistant 텍스트 · 종료 판정
		if (event.type === 'turn/start') {
			try { turns.onTurnStart(session, event); } catch (error) { reportError('turn/start 추적', error); }
			return;
		}
		if (event.type === 'user/message') {
			try { turns.onUserMessage(session, event); } catch (error) { reportError('user/message 추적', error); }
			return;
		}
		if (event.type === 'assistant/message') {
			try { turns.onAssistantMessage(session, event); } catch (error) { reportError('assistant/message 추적', error); }
			return;
		}
		if (event.type === 'turn/end') {
			let complete = null;
			try { complete = turns.onTurnEnd(session, event); } catch (error) { reportError('turn/end 판정', error); }
			if (!complete || !admit(complete, event)) return;
			const durationText = complete.durationMs === null
				? ''
				: ' (' + Math.round(complete.durationMs / 1000) + '초)';
			const summary = complete.summary;
			const lineText = summary === null
				? '[notify-bell] ✓ 완료' + durationText + ': turn #' + complete.turn
				: '[notify-bell] ✓ 완료' + durationText + ': ' + log.truncate(summary) + ' (turn #' + complete.turn + ')';
			safeLine(lineText);
			// 최소 시간: 0이면 시작 시각을 몰라도 재생, 양수면 검증된 시간이 임계값 이상일 때만.
			const thresholdMs = config.minDuration * 1000;
			const playable = config.minDuration === 0
				|| (complete.durationMs !== null && complete.durationMs >= thresholdMs);
			if (playable) notifySafe(config.events.complete.sound);
			return;
		}
	}));

	ctx.on('agent/error', guard('agent/error', (payload) => {
		const classified = classifyAgentError(payload);
		if (!classified || !admit(classified, payload)) return;
		const where = classified.turn === null
			? ''
			: ' (turn ' + classified.turn + (classified.step === null ? '' : ' step ' + classified.step) + ')';
		safeLine('[notify-bell] ✗ 오류' + where + ': ' + log.truncate(classified.message));
		notifySafe(config.events.error.sound);
	}));
}