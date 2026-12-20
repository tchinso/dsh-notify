/**
 * dsh-notify — 단위·통합 테스트.
 *
 * 실제 음향 장치, 실제 운영 DSH 프로필, 외부 네트워크는 사용하지 않습니다.
 * 가짜 write/spawn/AudioContext/SSE 응답을 주입합니다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtempSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
	loadConfig, sanitizeConfig, defaultConfigPath, DEFAULT_CONFIG, cloneDefaults,
	SEMANTIC_SOUNDS, Config, mergeConfig, explicitFields, BUNDLED_SOUND_DIRECTORY
} from './config.js';
import { createWavBackend, detectPlatform, detectWindowsPlayer, detectLinuxPlayer, detectPlayerFor } from './wav.js';
import { classifyGoalChange, classifyApproval, classifyQuestion, classifyAgentError, EVENT_SOUNDS } from './events.js';
import { apply, PLUGIN_VERSION } from './index.js';
import { createTurnTracker } from './turns.js';
import { createSseHub } from './sse.js';
import { createBrowserAudio, SOUND_URLS } from './browser-audio.js';
import { createAudioBackend, SOUND_PATH_ENV } from './audio.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let seqCounter = 0;
const nextSeq = () => ++seqCounter;

// ───────────────────────────── 공통 유틸 ─────────────────────────────

function tempFile(t, content) {
	const dir = mkdtempSync(join(tmpdir(), 'dsh-notify-test-'));
	t.after(() => rmSync(dir, { recursive: true, force: true }));
	const file = join(dir, 'config.json');
	if (content !== undefined) writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
	return { dir, file };
}

/** SSE·HTTP 응답을 흉내 내는 EventEmitter 기반 가짜 응답. */
class FakeRes extends EventEmitter {
	constructor(options = {}) {
		super();
		this.status = null;
		this.headers = {};
		this.buffer = Buffer.alloc(0);
		this.ended = false;
		this.writableEnded = false;
		this.destroyed = false;
		this.backpressure = options.backpressure === true;
	}
	writeHead(status, headers = {}) { this.status = status; this.headers = { ...headers }; return this; }
	write(chunk) {
		if (this.writableEnded) throw new Error('end 이후 쓰기');
		this.buffer = Buffer.concat([this.buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))]);
		return this.backpressure ? false : true;
	}
	end(chunk) {
		if (chunk !== undefined) this.write(chunk);
		this.writableEnded = true;
		this.ended = true;
		if (!this.destroyed) { this.destroyed = true; this.emit('close'); }
		return this;
	}
	destroy() {
		if (this.destroyed) return;
		this.destroyed = true;
		this.emit('close');
	}
	get text() { return this.buffer.toString('utf8'); }
}

/** route handler에 넘길 최소 요청 객체. */
function makeReq(method, url, body, headers = {}) {
	const payload = body === undefined ? null : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body));
	return {
		method, url, headers,
		async *[Symbol.asyncIterator]() { if (payload !== null) yield payload; }
	};
}

/** SSE text에서 event/data 프레임을 꺼냅니다(주석은 무시). */
function parseFrames(text) {
	const frames = [];
	for (const block of text.split('\n\n')) {
		let event = null;
		let data = null;
		for (const line of block.split('\n')) {
			if (line.startsWith('event: ')) event = line.slice(7);
			else if (line.startsWith('data: ')) { try { data = JSON.parse(line.slice(6)); } catch { data = null; } }
		}
		if (event !== null) frames.push({ event, data });
	}
	return frames;
}

/**
 * index.apply를 가짜 ctx로 실행합니다. on/effect/inject/webServer.register를 흉내 내고
 * write 결과와 경고를 모읍니다.
 */
function setup(t, configObj, extra = {}) {
	const { dir, file } = tempFile(t, configObj);
	const writes = [];
	const warnings = [];
	const listeners = new Map();
	const disposers = [];
	let route = null;
	const ctx = {
		on(event, handler) {
			if (!listeners.has(event)) listeners.set(event, []);
			listeners.get(event).push(handler);
			return () => { const list = listeners.get(event) ?? []; const i = list.indexOf(handler); if (i !== -1) list.splice(i, 1); };
		},
		effect(fn) { const dispose = fn(); if (typeof dispose === 'function') disposers.push(dispose); return dispose; },
		inject(deps, cb) {
			if (Array.isArray(deps) && deps.includes('webServer')) {
				cb({ webServer: { register(spec) { route = spec; return () => { route = null; }; } } });
			} else if (typeof deps === 'function') deps({ webServer: { register(spec) { route = spec; } } });
		}
	};
	const afterWrite = extra.afterWrite;
	const write = (chunk) => {
		const text = String(chunk);
		writes.push(text);
		if (typeof afterWrite === 'function') afterWrite(text);
	};
	apply(ctx, extra.cordisConfig ?? {}, {
		configPath: file,
		write,
		isTTY: () => extra.isTTY ?? true,
		warn: (message) => warnings.push(String(message)),
		...(extra.options ?? {})
	});
	const emit = (event, ...args) => {
		for (const handler of [...(listeners.get(event) ?? [])]) handler(...args);
	};
	const cleanup = () => {
		for (const dispose of disposers.splice(0).reverse()) {
			try { dispose(); } catch { /* 이미 정리됨 */ }
		}
	};
	t.after(cleanup);
	return {
		dir, file, writes, warnings, listeners, ctx, getRoute: () => route, emit, cleanup,
		bells: () => writes.filter((chunk) => chunk === '\x07').length,
		logLines: () => writes.filter((chunk) => chunk.startsWith('[notify-bell]')).map((chunk) => chunk.trimEnd())
	};
}

/** BEL 재생을 관측하기 위한 빠른 간격의 backend+default 설정. */
function belConfig(extra = {}) {
	return {
		enabled: true,
		playback: 'backend',
		soundPack: 'default',
		minDuration: 0,
		bell: { gapMs: 1, permissionGapMs: 1 },
		...extra,
		bell: { gapMs: 1, permissionGapMs: 1, ...(extra.bell ?? {}) }
	};
}

const MAIN_SESSION = { id: 'session-main', header: { delegationDepth: 0 } };
const SUB_SESSION = { id: 'session-sub', header: { delegationDepth: 1, origin: 'subagent' } };

const turnStart = (turn, time, seq = nextSeq()) => ({ type: 'turn/start', time, seq, data: { turn } });
const turnEnd = (turn, reason, time, seq = nextSeq()) => ({ type: 'turn/end', time, seq, data: { turn, reason: { kind: reason } } });
const userMsg = (text, time, sourceKind = 'user', seq = nextSeq()) => ({
	type: 'user/message', time, seq,
	data: { role: 'user', source: { kind: sourceKind }, content: [{ type: 'text', text }] }
});
const textBlock = (text) => ({ type: 'text', text });
const assistantMsg = (turn, content, time, opts = {}) => ({
	type: 'assistant/message', time, seq: opts.seq ?? nextSeq(),
	data: {
		turn, step: opts.step ?? 1,
		message: { id: opts.id ?? ('a-' + turn + '-' + (opts.step ?? 1)), role: 'assistant', source: { kind: 'model' }, content: Array.isArray(content) ? content : [content] },
		stream: [],
		...(opts.interrupted ? { interrupted: true } : {})
	}
});
const assistantText = (turn, text, time, opts = {}) => assistantMsg(turn, textBlock(text), time, opts);
const toolCallMsg = (turn, callId, name, time, opts = {}) => ({
	type: 'tool/call', time, seq: opts.seq ?? nextSeq(),
	data: { turn, step: opts.step ?? 1, callId, name, arguments: opts.arguments ?? '{}' }
});

/** 정상 완료 한 턴을 발행합니다. 반환값: {start, end, middle}. */
function emitCompleteTurn(s, turn, opts = {}) {
	const now = opts.now ?? 1_800_000_000_000;
	const startTime = opts.startTime ?? now - (opts.durationMs ?? 30_000);
	s.emit('session/event', opts.session ?? MAIN_SESSION, turnStart(turn, startTime, opts.startSeq));
	if (opts.user !== false) s.emit('session/event', opts.session ?? MAIN_SESSION, userMsg(opts.text ?? '진행 표시줄 끊김을 고쳐 주세요', startTime + 5, opts.sourceKind ?? 'user', opts.userSeq));
	if (opts.assistant !== false) s.emit('session/event', opts.session ?? MAIN_SESSION, assistantText(turn, opts.finalText ?? '최종 답변', now - 1000, { step: opts.step ?? 1, seq: opts.assistantSeq, interrupted: opts.interrupted === true }));
	s.emit('session/event', opts.session ?? MAIN_SESSION, turnEnd(turn, opts.reason ?? 'completed', now, opts.endSeq));
	return { startTime, now };
}

const wait = () => sleep(12);

// ───────────────────────────── 설정 ─────────────────────────────

test('기본 설정: rc4 기본값, 번들 WAV 경로, Config 스키마가 서로 일치', () => {
	assert.equal(DEFAULT_CONFIG.enabled, true);
	assert.equal(DEFAULT_CONFIG.playback, 'browser');
	assert.equal(DEFAULT_CONFIG.soundPack, 'wav');
	assert.equal(DEFAULT_CONFIG.minDuration, 0);
	assert.equal(DEFAULT_CONFIG.wav.directory, BUNDLED_SOUND_DIRECTORY);
	assert.equal(DEFAULT_CONFIG.wav.fallback, 'bell');
	assert.equal(DEFAULT_CONFIG.bell.gapMs, 150);
	assert.equal(DEFAULT_CONFIG.bell.permissionGapMs, 300);
	assert.equal(DEFAULT_CONFIG.objective.maxLength, 120);
	assert.equal(JSON.stringify(Config({})), JSON.stringify(DEFAULT_CONFIG));
	assert.equal(JSON.stringify(cloneDefaults()), JSON.stringify(DEFAULT_CONFIG));
	assert.equal(DEFAULT_CONFIG.events.complete.sound, 'done');
	assert.ok(SEMANTIC_SOUNDS.includes('default'));
	assert.equal(EVENT_SOUNDS.complete, 'done');
});

test('Config 검증: 잘못된 값은 불러오기 시점에 실패하고 0 이상의 minDuration은 통과', () => {
	assert.throws(() => Config({ soundPack: 'webhook' }));
	assert.throws(() => Config({ events: { complete: { sound: 'nope' } } }));
	assert.throws(() => Config({ minDuration: 'abc' }));
	assert.throws(() => Config({ minDuration: -1 }));
	assert.equal(Config({ minDuration: 0 }).minDuration, 0);
	assert.equal(Config({ minDuration: 0.25 }).minDuration, 0.25);
	const c = Config({ enabled: false, events: { complete: { sound: 'block' } }, bell: { gapMs: 200 } });
	assert.equal(c.enabled, false);
	assert.equal(c.events.complete.sound, 'block');
	assert.equal(c.events.question.sound, 'question');
	assert.equal(c.bell.gapMs, 200);
	assert.equal(c.bell.permissionGapMs, 300);
	assert.equal(c.soundPack, 'wav');
});

test('sanitizeConfig: 기본값·이벤트 재매핑·bellCount 호환·minDuration 0 허용', () => {
	const base = sanitizeConfig({});
	assert.equal(base.minDuration, 0);
	assert.equal(sanitizeConfig({ minDuration: 0 }).minDuration, 0);
	assert.equal(sanitizeConfig({ minDuration: 0.25 }).minDuration, 0.25);
	assert.equal(sanitizeConfig({ minDuration: -3 }).minDuration, 0);
	assert.equal(sanitizeConfig({ minDuration: Infinity }).minDuration, 0);
	const remapped = sanitizeConfig({ events: { complete: { sound: 'permission' }, block: { bellCount: 2 }, error: { sound: 'default', bellCount: 3 } } });
	assert.equal(remapped.events.complete.sound, 'permission');
	assert.equal(remapped.events.block.sound, 'permission');
	assert.equal(remapped.events.error.sound, 'default');
	const disabled = sanitizeConfig({ events: { question: { enabled: false } } });
	assert.equal(disabled.events.question.enabled, false);
	assert.equal(disabled.events.question.sound, 'question');
	assert.equal(sanitizeConfig({ soundPack: 'default' }).soundPack, 'default');
	assert.equal(sanitizeConfig({ soundPack: 'bogus' }).soundPack, 'wav');
	assert.equal(sanitizeConfig({ playback: 'none' }).playback, 'none');
	assert.equal(sanitizeConfig({ wav: { directory: '~/custom' } }).wav.directory, join(homedir(), 'custom'));
});

test('explicitFields와 mergeConfig: Cordis 명시 > 파일 > 기본값, 기존 제약도 보존', () => {
	assert.deepEqual(explicitFields(Config({})), {});
	assert.deepEqual(explicitFields({}), {});
	const e = explicitFields(Config({ minDuration: 5, events: { question: { sound: 'error' } } }));
	assert.deepEqual(e, { minDuration: 5, events: { question: { sound: 'error' } } });
	// 스키마 기본값과 같은 명시값은 파일과 구별할 수 없습니다(기존 제약).
	assert.deepEqual(explicitFields(Config({ minDuration: 0 })), {});

	const fileCfg = sanitizeConfig({ enabled: false, minDuration: 3, events: { complete: { sound: 'permission' } } });
	const m1 = mergeConfig(Config({}), fileCfg);
	assert.equal(m1.enabled, false);
	assert.equal(m1.minDuration, 3);
	assert.equal(m1.events.complete.sound, 'permission');
	const m2 = mergeConfig(Config({ minDuration: 60 }), fileCfg);
	assert.equal(m2.minDuration, 60);
	assert.equal(m2.enabled, false);
	const m3 = mergeConfig(Config({ events: { complete: { sound: 'error' } } }), fileCfg);
	assert.equal(m3.events.complete.sound, 'error');
	assert.equal(m3.events.block.sound, 'block');
	const m4 = mergeConfig(Config({}), sanitizeConfig({ events: { complete: { bellCount: 1 }, block: { bellCount: 2 } } }));
	assert.equal(m4.events.complete.sound, 'done');
	assert.equal(m4.events.block.sound, 'permission');
});

test('loadConfig: 없는 파일은 기본값, 깨진 JSON은 경고 후 기본값, 환경 변수 경로 재정의', (t) => {
	const missing = loadConfig({ configPath: join(tmpdir(), 'dsh-notify-없는파일-xyz.json') });
	assert.equal(missing.source, 'default');
	assert.equal(missing.config.minDuration, 0);

	const { dir, file } = tempFile(t, '{broken');
	const warnings = [];
	const broken = loadConfig({ configPath: file, warn: (m) => warnings.push(m) });
	assert.equal(broken.source, 'default');
	assert.ok(warnings.length === 1 && warnings[0].includes('JSON'));

	assert.equal(defaultConfigPath({ DSH_NOTIFY_BELL_CONFIG: file }, 'C:/home'), file);
	assert.equal(defaultConfigPath({}, 'C:/home'), join('C:/home', '.config', 'dsh', 'notify-bell.json'));

	const ok = tempFile(t, { enabled: false, minDuration: 4 });
	const loaded = loadConfig({ configPath: ok.file });
	assert.equal(loaded.source, 'file');
	assert.equal(loaded.config.enabled, false);
	assert.equal(loaded.config.minDuration, 4);
});

test('writeField/writeEnabled/writePlayback: 다른 필드를 보존하고 깨진 파일은 건드리지 않음', async (t) => {
	const { writeEnabled, writePlayback } = await import('./config.js');
	const { dir, file } = tempFile(t, { enabled: true, minDuration: 2, custom: 'keep' });
	writeEnabled(file, false);
	writePlayback(file, 'backend');
	const after = JSON.parse(readFileSync(file, 'utf8'));
	assert.equal(after.enabled, false);
	assert.equal(after.playback, 'backend');
	assert.equal(after.minDuration, 2);
	assert.equal(after.custom, 'keep');

	const broken = tempFile(t, 'not json');
	const before = readFileSync(broken.file, 'utf8');
	assert.throws(() => writeEnabled(broken.file, false), /올바르지 않/);
	assert.equal(readFileSync(broken.file, 'utf8'), before);
});

// ───────────────────────────── 이벤트 정규화 ─────────────────────────────

test('classifyGoalChange: block만 알림, rc4 payload와 중복 키', () => {
	const change = { operation: 'block', ref: { id: 'goal-1', revision: 3 }, goal: { objective: '목표', createdAt: 1234 } };
	const c = classifyGoalChange(change, { agentId: 'sess-1' });
	assert.equal(c.kind, 'block');
	assert.equal(c.sound, 'block');
	assert.equal(c.objective, '목표');
	assert.equal(c.createdAt, 1234);
	assert.equal(c.sessionId, 'sess-1');
	assert.ok(c.dedupeKey.includes('block:'));
	assert.notEqual(c.dedupeKey, classifyGoalChange({ ...change, ref: { id: 'goal-1', revision: 4 } }, { agentId: 'sess-1' }).dedupeKey);
	assert.equal(c.dedupeKey, classifyGoalChange(change, { agentId: 'sess-1' }).dedupeKey);
	for (const operation of ['create', 'edit', 'pause', 'resume', 'complete', 'clear']) {
		assert.equal(classifyGoalChange({ operation, ref: { id: 'g', revision: 1 } }, { agentId: 's' }), null);
	}
	assert.equal(classifyGoalChange(null), null);
	assert.equal(classifyGoalChange({ operation: 'block' }).dedupeKey, null);
});

test('classifyApproval: approval/asked만, id·callId·reason, seq 대체와 null 키', () => {
	const session = { id: 'sess-1' };
	const a = classifyApproval(session, { type: 'approval/asked', seq: 7, data: { id: 'appr-1', toolName: 'bash', callId: 'call-1', reason: '위험' } });
	assert.equal(a.kind, 'approval');
	assert.equal(a.sound, 'permission');
	assert.equal(a.approvalId, 'appr-1');
	assert.equal(a.callId, 'call-1');
	assert.equal(a.toolName, 'bash');
	assert.equal(a.reason, '위험');
	assert.ok(a.dedupeKey.includes('approval:') && a.dedupeKey.includes('appr-1'));
	assert.equal(classifyApproval(session, { type: 'approval/decided', seq: 8, data: { id: 'appr-1', outcome: 'allowed-once' } }), null);
	const missingId = classifyApproval(session, { type: 'approval/asked', seq: 9, data: { toolName: 'x' } });
	assert.ok(missingId.dedupeKey.includes('seq'));
	const noIdentity = classifyApproval(session, { type: 'approval/asked', data: { toolName: 'x' } });
	assert.equal(noIdentity.dedupeKey, null);
	assert.equal(noIdentity.reason, null);
	assert.ok(typeof noIdentity.toolName === 'string');
});

test('classifyQuestion: ask_user_question만, JSON 문자열·객체·손상된 인자 처리', () => {
	const session = { id: 'sess-1' };
	const args = { questions: [{ id: 'q1', question: '계속할까요?', options: [{ label: '예' }, { label: '아니요' }] }] };
	const fromString = classifyQuestion(session, { type: 'tool/call', seq: 11, data: { callId: 'call-q', name: 'ask_user_question', arguments: JSON.stringify(args) } });
	assert.equal(fromString.kind, 'question');
	assert.equal(fromString.sound, 'question');
	assert.equal(fromString.questionText, '계속할까요?');
	assert.equal(fromString.optionsCount, 2);
	assert.equal(fromString.questionCount, 1);
	assert.equal(fromString.callId, 'call-q');
	assert.ok(fromString.dedupeKey.includes('call-q'));
	const fromObject = classifyQuestion(session, { type: 'tool/call', seq: 12, data: { callId: 'call-q2', name: 'ask_user_question', arguments: args } });
	assert.equal(fromObject.questionText, '계속할까요?');
	for (const argumentsValue of ['not-json', null, undefined, 42, [], { questions: [null] }]) {
		const c = classifyQuestion(session, { type: 'tool/call', seq: 13, data: { callId: 'call-bad', name: 'ask_user_question', arguments: argumentsValue } });
		assert.equal(c.kind, 'question');
		assert.equal(c.questionText, null);
	}
	assert.equal(classifyQuestion(session, { type: 'tool/call', data: { name: 'bash', arguments: '{}' } }), null);
	assert.equal(classifyQuestion(session, { type: 'assistant/message', data: { name: 'ask_user_question' } }), null);
	const seqFallback = classifyQuestion(session, { type: 'tool/call', seq: 21, data: { name: 'ask_user_question', arguments: 'oops' } });
	assert.ok(seqFallback.dedupeKey.includes('seq'));
	assert.equal(classifyQuestion(session, { type: 'tool/call', data: { name: 'ask_user_question', arguments: 'oops' } }).dedupeKey, null);
});

test('classifyAgentError: Error/문자열/객체 메시지, agent.id 우선, 턴·단계 키', () => {
	const base = { agent: { id: 'sess-1' }, turn: 2, step: 3 };
	const e1 = classifyAgentError({ ...base, error: new Error('폭발') });
	assert.equal(e1.kind, 'error');
	assert.equal(e1.sound, 'error');
	assert.equal(e1.message, '폭발');
	assert.equal(e1.sessionId, 'sess-1');
	assert.ok(e1.dedupeKey.includes('error:'));
	assert.equal(e1.dedupeKey, classifyAgentError({ ...base, error: '다른 메시지' }).dedupeKey);
	assert.notEqual(e1.dedupeKey, classifyAgentError({ ...base, step: 4, error: 'x' }).dedupeKey);
	assert.equal(classifyAgentError({ ...base, error: { message: '객체 메시지' } }).message, '객체 메시지');
	assert.equal(classifyAgentError({ ...base, error: '문자열' }).message, '문자열');
	const fallback = classifyAgentError({ agent: { session: { id: 's2' } }, turn: 1, step: 1, error: 'x' });
	assert.equal(fallback.sessionId, 's2');
	assert.ok(classifyAgentError({ agent: { id: 'sess-1' }, seq: 55, error: 'x' }).dedupeKey.includes('seq'));
	assert.equal(classifyAgentError({ agent: { id: 'sess-1' }, error: 'x' }).dedupeKey, null);
	assert.equal(classifyAgentError(null), null);
});

// ───────────────────────────── 턴 판정 ─────────────────────────────

const S = { id: 's-main', header: { delegationDepth: 0 } };
const ss = { id: 's-sub', header: { delegationDepth: 1 } };
const T = 500_000;

test('턴 판정: 정상 최종 텍스트 답변만 완료, 기간과 사용자 요약', () => {
	const tr = createTurnTracker();
	tr.onTurnStart(S, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	tr.onUserMessage(S, { type: 'user/message', seq: 2, time: T + 1, data: { source: { kind: 'user' }, content: [{ type: 'text', text: '  할   일  ' }] } });
	tr.onAssistantMessage(S, assistantText(1, '최종 답변', T + 500, { seq: 3 }));
	const done = tr.onTurnEnd(S, { type: 'turn/end', seq: 4, time: T + 1000, data: { turn: 1, reason: { kind: 'completed' } } });
	assert.equal(done.kind, 'complete');
	assert.equal(done.durationMs, 1000);
	assert.equal(done.summary, '할 일');
	assert.equal(done.turn, 1);
	assert.equal(done.sessionId, 's-main');
});

test('턴 판정: completed 외 종료 사유 6종은 완료하지 않음', () => {
	for (const reason of ['aborted', 'blocked', 'error', 'max-tokens', 'interrupted', 'forked']) {
		const tr = createTurnTracker();
		const s = { id: 'r-' + reason, header: { delegationDepth: 0 } };
		tr.onTurnStart(s, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
		tr.onAssistantMessage(s, assistantText(1, '답변', T + 10, { seq: 2 }));
		const done = tr.onTurnEnd(s, { type: 'turn/end', seq: 3, time: T + 20, data: { turn: 1, reason: { kind: reason } } });
		assert.equal(done, null, reason);
	}
});

test('턴 판정: 빈 no-op, 도구 호출 전용, 텍스트 뒤 도구 호출, interrupted 답변은 제외', () => {
	const cases = [
		(s) => {},
		(s) => {
			trAssistant(s, [toolCallBlock('c1')]);
		},
		(s) => {
			trAssistant(s, [textBlock('텍스트')]);
			trTool(s, 'c2');
		},
		(s) => {
			trAssistant(s, [textBlock('중단됨')], { interrupted: true });
		},
		(s) => {
			trAssistant(s, [{ type: 'text', text: '텍스트' }, toolCallBlock('c3')]);
		},
		(s) => {
			trAssistant(s, [{ type: 'text', text: '   ' }]);
		}
	];
	for (let i = 0; i < cases.length; i++) {
		const tr = createTurnTracker();
		const s = { id: 'neg-' + i, header: { delegationDepth: 0 } };
		const state = { tr, s };
		tr.onTurnStart(s, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
		cases[i](state);
		// 중단 사유가 completed인데 interrupted 표시가 있는 비정상 조합도 재생하지 않습니다.
		const done = tr.onTurnEnd(s, { type: 'turn/end', seq: 99, time: T + 200, data: { turn: 1, reason: { kind: 'completed' } } });
		assert.equal(done, null, 'case ' + i);
	}
});

test('턴 판정: 도구 호출 뒤의 최종 텍스트는 정상, 하위 에이전트는 무시', () => {
	const tr = createTurnTracker();
	tr.onTurnStart(S, { type: 'turn/start', seq: 1, time: T, data: { turn: 2 } });
	tr.onToolCall(S, toolCallMsg(2, 'c1', 'bash', T + 5, { seq: 2 }));
	tr.onAssistantMessage(S, assistantText(2, '최종', T + 10, { seq: 3 }));
	const done = tr.onTurnEnd(S, { type: 'turn/end', seq: 4, time: T + 20, data: { turn: 2, reason: { kind: 'completed' } } });
	assert.equal(done.kind, 'complete');

	const sub = createTurnTracker();
	sub.onTurnStart(ss, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	sub.onAssistantMessage(ss, assistantText(1, '하위 답변', T + 10, { seq: 2 }));
	assert.equal(sub.onTurnEnd(ss, { type: 'turn/end', seq: 3, time: T + 20, data: { turn: 1, reason: { kind: 'completed' } } }), null);
	// delegationDepth가 없고 origin subagent인 경우도 제외합니다.
	const legacySub = { id: 's-legacy-sub', header: { origin: 'subagent' } };
	const s2 = createTurnTracker();
	s2.onTurnStart(legacySub, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	s2.onAssistantMessage(legacySub, assistantText(1, 'x', T + 1, { seq: 2 }));
	assert.equal(s2.onTurnEnd(legacySub, { type: 'turn/end', seq: 3, time: T + 2, data: { turn: 1, reason: { kind: 'completed' } } }), null);
});

/** 테스트용 보조: assistant/message 이벤트를 만들어 tracker에 전달합니다. */
function trAssistant(state, content, opts = {}) {
	state.tr.onAssistantMessage(state.s, assistantMsg(1, content, T + 20, { seq: opts.seq ?? 2, interrupted: opts.interrupted }));
}
function trTool(state, callId) {
	state.tr.onToolCall(state.s, toolCallMsg(1, callId, 'bash', T + 30, { seq: 3 }));
}
function toolCallBlock(name) {
	return { type: 'tool-call', id: name, name: 'bash', arguments: '{}' };
}

test('턴 판정: 중복 종료와 종료 뒤 늦은 이벤트는 상태를 되살리지 않음', () => {
	const tr = createTurnTracker();
	const st = { tr, s: { id: 'dup-s', header: { delegationDepth: 0 } } };
	tr.onTurnStart(st.s, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	tr.onAssistantMessage(st.s, assistantText(1, '끝', T + 10, { seq: 2 }));
	const first = tr.onTurnEnd(st.s, { type: 'turn/end', seq: 3, time: T + 20, data: { turn: 1, reason: { kind: 'completed' } } });
	assert.equal(first.kind, 'complete');
	assert.equal(tr.onTurnEnd(st.s, { type: 'turn/end', seq: 4, time: T + 30, data: { turn: 1, reason: { kind: 'completed' } } }), null);
	tr.onAssistantMessage(st.s, assistantText(1, '늦은 답변', T + 40, { seq: 5 }));
	tr.onTurnStart(st.s, { type: 'turn/start', seq: 6, time: T + 50, data: { turn: 1 } });
	assert.equal(tr.onTurnEnd(st.s, { type: 'turn/end', seq: 7, time: T + 60, data: { turn: 1, reason: { kind: 'completed' } } }), null);
});

test('턴 판정: seq 기준 순서 — 오래된 assistant는 최신 상태를 덮지 않고, 오래된 도구 호출은 뒤의 텍스트를 막지 않음', () => {
	const tr = createTurnTracker();
	tr.onTurnStart(S, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	tr.onAssistantMessage(S, assistantText(1, '최신 텍스트', T + 10, { seq: 10 }));
	// 나중에 도착했지만 seq가 더 작은 이전 도구 호출
	tr.onToolCall(S, toolCallMsg(1, 'old', 'bash', T + 5, { seq: 5 }));
	assert.equal(tr.onTurnEnd(S, { type: 'turn/end', seq: 20, time: T + 100, data: { turn: 1, reason: { kind: 'completed' } } }).kind, 'complete');

	const tr2 = createTurnTracker();
	tr2.onTurnStart(S, { type: 'turn/start', seq: 1, time: T, data: { turn: 1 } });
	tr2.onAssistantMessage(S, assistantText(1, '최신 텍스트', T + 10, { seq: 10 }));
	tr2.onAssistantMessage(S, assistantMsg(1, [toolCallBlock('c')], T + 20, { seq: 20 }));
	// 오래된 seq의 텍스트가 뒤늦게 와도 최신(도구 호출만 있는) 메시지를 덮지 않습니다.
	tr2.onAssistantMessage(S, assistantText(1, '오래된 텍스트', T + 5, { seq: 5 }));
	assert.equal(tr2.onTurnEnd(S, { type: 'turn/end', seq: 30, time: T + 100, data: { turn: 1, reason: { kind: 'completed' } } }), null);
});

test('턴 판정: turn/start가 없으면 durationMs=null (최소 시간 0의 처리는 index가 담당)', () => {
	const tr = createTurnTracker();
	tr.onAssistantMessage(S, assistantText(9, '중간부터 합류', T + 10, { seq: 1 }));
	const done = tr.onTurnEnd(S, { type: 'turn/end', seq: 2, time: T + 100, data: { turn: 9, reason: { kind: 'completed' } } });
	assert.equal(done.kind, 'complete');
	assert.equal(done.durationMs, null);
});

test('턴 판정: 세션별 활성 턴 상한으로 누락된 종료의 누적을 제한, session/disposed는 상태 정리', () => {
	const tr = createTurnTracker({ maxActiveTurns: 2 });
	for (let turn = 1; turn <= 3; turn++) {
		tr.onTurnStart(S, { type: 'turn/start', seq: turn * 10, time: T + turn, data: { turn } });
		tr.onAssistantMessage(S, assistantText(turn, '답변 ' + turn, T + turn + 1, { seq: turn * 10 + 1 }));
	}
	// turn 1은 상한 때문에 가장 오래된 상태로 밀려났습니다.
	assert.equal(tr.onTurnEnd(S, { type: 'turn/end', seq: 100, time: T + 100, data: { turn: 1, reason: { kind: 'completed' } } }), null);
	assert.equal(tr.onTurnEnd(S, { type: 'turn/end', seq: 101, time: T + 101, data: { turn: 2, reason: { kind: 'completed' } } }).kind, 'complete');

	const tr2 = createTurnTracker();
	tr2.onTurnStart(S, { type: 'turn/start', seq: 1, time: T, data: { turn: 7 } });
	tr2.onAssistantMessage(S, assistantText(7, '답변', T + 1, { seq: 2 }));
	tr2.onSessionDisposed(S);
	assert.equal(tr2.onTurnEnd(S, { type: 'turn/end', seq: 3, time: T + 2, data: { turn: 7, reason: { kind: 'completed' } } }), null);
});

// ───────────────────────────── 플러그인 동작 (BEL backend) ─────────────────────────────

test('플러그인 완료: 정상 완료 → 완료 로그 1회 + done BEL 1회', async (t) => {
	const s = setup(t, belConfig());
	emitCompleteTurn(s, 1);
	await wait();
	assert.equal(s.bells(), 1);
	const lines = s.logLines();
	assert.equal(lines.length, 1);
	assert.match(lines[0], /✓ 완료/);
	assert.match(lines[0], /진행 표시줄 끊김을 고쳐 주세요/);
	assert.match(lines[0], /\(30초\)/);
	assert.match(lines[0], /\(turn #1\)/);
});

test('플러그인 minDuration: 짧은 완료는 로그만, 긴 완료는 재생', async (t) => {
	const s = setup(t, belConfig({ minDuration: 10 }));
	emitCompleteTurn(s, 1, { durationMs: 2_000 });
	await wait();
	assert.equal(s.bells(), 0);
	assert.equal(s.logLines().length, 1);
	assert.match(s.logLines()[0], /✓ 완료 \(2초\)/);
	emitCompleteTurn(s, 2, { durationMs: 60_000 });
	await wait();
	assert.equal(s.bells(), 1);
	assert.equal(s.logLines().length, 2);
	assert.match(s.logLines()[1], /\(60초\)/);
});

test('플러그인 minDuration 0: turn/start가 없어도 검증된 최종 답변이면 재생, 양수 임계값이면 로그만', async (t) => {
	const s0 = setup(t, belConfig());
	s0.emit('session/event', MAIN_SESSION, assistantText(1, '중간부터 합류한 최종 답변', T, { seq: 11 }));
	s0.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 5, 12));
	await wait();
	assert.equal(s0.bells(), 1);
	assert.equal(s0.logLines().length, 1);

	const sp = setup(t, belConfig({ minDuration: 10 }));
	sp.emit('session/event', MAIN_SESSION, assistantText(1, '시각을 모르는 최종 답변', T, { seq: 11 }));
	sp.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 5, 12));
	await wait();
	assert.equal(sp.bells(), 0);
	assert.equal(sp.logLines().length, 1);
});

test('플러그인 완료 제외: completed 외 사유, 빈 턴, 도구만, interrupted, 하위 에이전트', async (t) => {
	const s = setup(t, belConfig());
	for (const reason of ['aborted', 'blocked', 'error', 'max-tokens', 'interrupted', 'forked']) {
		const sid = 'reason-' + reason;
		const session = { id: sid, header: { delegationDepth: 0 } };
		emitCompleteTurn(s, 1, { session, reason, now: T + 100 * (reason.length) });
	}
	// 아무것도 울리지 않고 기록도 없습니다.
	assert.equal(s.bells(), 0);
	assert.equal(s.logLines().length, 0);

	const noop = setup(t, belConfig());
	noop.emit('session/event', MAIN_SESSION, turnStart(1, T));
	noop.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 10));
	const onlyTool = setup(t, belConfig());
	onlyTool.emit('session/event', MAIN_SESSION, turnStart(1, T));
	onlyTool.emit('session/event', MAIN_SESSION, assistantMsg(1, [{ type: 'tool-call', id: 'c1', name: 'bash', arguments: '{}' }], T + 1));
	onlyTool.emit('session/event', MAIN_SESSION, toolCallMsg(1, 'c1', 'bash', T + 2));
	onlyTool.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 3));
	const interrupted = setup(t, belConfig());
	emitCompleteTurn(interrupted, 1, { interrupted: true });
	const sub = setup(t, belConfig());
	emitCompleteTurn(sub, 1, { session: SUB_SESSION });
	await wait();
	for (const x of [noop, onlyTool, interrupted, sub]) {
		assert.equal(x.bells(), 0);
		assert.equal(x.logLines().length, 0);
	}
});

test('플러그인 완료: 텍스트 뒤 도구 호출은 완료가 아님', async (t) => {
	const s = setup(t, belConfig());
	s.emit('session/event', MAIN_SESSION, turnStart(1, T));
	s.emit('session/event', MAIN_SESSION, userMsg('일', T + 1));
	s.emit('session/event', MAIN_SESSION, assistantText(1, '먼저 말함', T + 2, { seq: 30 }));
	s.emit('session/event', MAIN_SESSION, toolCallMsg(1, 'c-after', 'bash', T + 3, { seq: 31 }));
	s.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 4, 32));
	await wait();
	assert.equal(s.bells(), 0);
	assert.equal(s.logLines().length, 0);
});

test('플러그인 완료: 사용자 입력 없는 goal 자동 턴도 최종 텍스트면 완료', async (t) => {
	const s = setup(t, belConfig());
	emitCompleteTurn(s, 1, { sourceKind: 'goal', text: '목표 계속' });
	await wait();
	assert.equal(s.bells(), 1);
	assert.equal(s.logLines().length, 1);
	// goal 소스는 사용자 요약으로 쓰지 않으므로 turn 번호만 남습니다.
	assert.match(s.logLines()[0], /turn #1/);
	assert.ok(!s.logLines()[0].includes('목표 계속'));
});

test('플러그인 완료: 중복 종료와 늦은 이벤트는 한 번만', async (t) => {
	const s = setup(t, belConfig());
	emitCompleteTurn(s, 1, { endSeq: 900 });
	s.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 99, 901));
	s.emit('session/event', MAIN_SESSION, assistantText(1, '늦은 답변', T + 100));
	s.emit('session/event', MAIN_SESSION, turnEnd(1, 'completed', T + 101, 902));
	await wait();
	assert.equal(s.bells(), 1);
	assert.equal(s.logLines().length, 1);
});

test('플러그인 승인: approval/asked만 알림, decided/중복은 조용', async (t) => {
	const s = setup(t, belConfig());
	const asked = { type: 'approval/asked', seq: 1, time: T, data: { id: 'ap-1', toolName: 'bash', callId: 'call-1', reason: '스크립트 실행' } };
	s.emit('session/event', MAIN_SESSION, asked);
	await wait();
	assert.equal(s.bells(), 2); // permission = BEL 2회
	assert.equal(s.logLines().length, 1);
	assert.match(s.logLines()[0], /승인: bash: 스크립트 실행/);
	s.emit('session/event', MAIN_SESSION, asked);
	s.emit('session/event', MAIN_SESSION, { type: 'approval/decided', seq: 2, time: T + 1, data: { id: 'ap-1', outcome: 'allowed-once' } });
	await wait();
	assert.equal(s.bells(), 2);
	assert.equal(s.logLines().length, 1);
	s.emit('session/event', MAIN_SESSION, { ...asked, seq: 3, data: { ...asked.data, id: 'ap-2' } });
	await wait();
	assert.equal(s.bells(), 4);
	assert.equal(s.logLines().length, 2);
});

test('플러그인 질문: ask_user_question만 알림, 손상된 인자도 한 번은 알림', async (t) => {
	const s = setup(t, belConfig());
	const good = { type: 'tool/call', seq: 1, time: T, data: { turn: 1, step: 1, callId: 'q-1', name: 'ask_user_question', arguments: JSON.stringify({ questions: [{ question: '계속할까요?', options: [{ label: '예' }, { label: '아니요' }] }] }) } };
	s.emit('session/event', MAIN_SESSION, good);
	await wait();
	assert.equal(s.bells(), 2); // question = BEL 2회
	assert.equal(s.logLines().length, 1);
	assert.match(s.logLines()[0], /질문: 계속할까요\? \(선택지 2개\)/);
	s.emit('session/event', MAIN_SESSION, good);
	await wait();
	assert.equal(s.bells(), 2);
	s.emit('session/event', MAIN_SESSION, { ...good, seq: 2, data: { ...good.data, callId: 'q-2', arguments: 'broken-json' } });
	await wait();
	assert.equal(s.bells(), 4);
	assert.match(s.logLines()[1], /질문: \(질문 내용 없음\)/);
	s.emit('session/event', MAIN_SESSION, { type: 'tool/call', seq: 3, time: T, data: { turn: 1, step: 1, callId: 'c-ordinary', name: 'bash', arguments: '{}' } });
	await wait();
	assert.equal(s.bells(), 4);
	assert.equal(s.logLines().length, 2);
});

test('플러그인 차단: goal/changed block만 알림, goal revision으로 중복 제거', async (t) => {
	const s = setup(t, belConfig());
	const payload = { agent: { id: 'session-main' }, change: { operation: 'block', ref: { id: 'goal-1', revision: 3 }, goal: { objective: '목표 내용', createdAt: Date.now() - 5000, phase: 'blocked' } } };
	s.emit('goal/changed', payload);
	await wait();
	assert.equal(s.bells(), 2); // block = BEL 2회
	assert.equal(s.logLines().length, 1);
	assert.match(s.logLines()[0], /⚠ 차단됨/);
	assert.match(s.logLines()[0], /목표 내용/);
	s.emit('goal/changed', payload);
	await wait();
	assert.equal(s.bells(), 2);
	s.emit('goal/changed', { agent: payload.agent, change: { ...payload.change, ref: { id: 'goal-1', revision: 4 } } });
	await wait();
	assert.equal(s.bells(), 4);
	for (const operation of ['create', 'edit', 'pause', 'resume', 'complete', 'clear']) {
		s.emit('goal/changed', { agent: payload.agent, change: { operation, ref: { id: 'g-' + operation, revision: 1 }, goal: { objective: 'x', createdAt: Date.now() } } });
	}
	await wait();
	assert.equal(s.bells(), 4);
	assert.equal(s.logLines().length, 2);
});

test('플러그인 오류: agent/error → error BEL 3회, (턴, 단계)로 중복 제거', async (t) => {
	const s = setup(t, belConfig());
	const payload = { agent: { id: 'session-main' }, turn: 4, step: 2, error: new Error('폭발') };
	s.emit('agent/error', payload);
	await wait();
	assert.equal(s.bells(), 3); // error = BEL 3회
	assert.equal(s.logLines().length, 1);
	assert.match(s.logLines()[0], /✗ 오류 \(turn 4 step 2\): 폭발/);
	s.emit('agent/error', payload);
	s.emit('agent/error', { ...payload, error: '다른 실패 메시지지만 같은 턴·단계' });
	await wait();
	assert.equal(s.bells(), 3);
	s.emit('agent/error', { ...payload, step: 3 });
	await wait();
	assert.equal(s.bells(), 6);
	assert.equal(s.logLines().length, 2);
});

test('플러그인: enabled=false는 로그·재생 모두 없음, playback none은 로그만', async (t) => {
	const off = setup(t, belConfig({ enabled: false }));
	emitCompleteTurn(off, 1);
	off.emit('session/event', MAIN_SESSION, { type: 'approval/asked', seq: 77, time: T, data: { id: 'off-ap', toolName: 'bash' } });
	await wait();
	assert.equal(off.bells(), 0);
	assert.equal(off.logLines().length, 0);

	const none = setup(t, belConfig({ playback: 'none' }));
	emitCompleteTurn(none, 1);
	await wait();
	assert.equal(none.bells(), 0);
	assert.equal(none.logLines().length, 1);
});

test('플러그인: events.*.sound 재매핑과 enabled=false는 소리에 반영', async (t) => {
	const s = setup(t, belConfig({ events: { complete: { sound: 'error' } } }));
	emitCompleteTurn(s, 1);
	await wait();
	assert.equal(s.bells(), 3); // error 리매핑 → BEL 3회
	assert.equal(s.logLines().length, 1);

	const muted = setup(t, belConfig({ events: { complete: { enabled: false } } }));
	emitCompleteTurn(muted, 1);
	await wait();
	assert.equal(muted.bells(), 0);
	assert.equal(muted.logLines().length, 0);
});

test('플러그인: 식별자 없는 서로 다른 이벤트는 합치지 않고, 같은 객체 반복만 제거', async (t) => {
	const s = setup(t, belConfig());
	const session = { id: 'unknown-key-session' };
	const first = { type: 'approval/asked', time: T, data: { toolName: 'bash' } }; // id도 seq도 없음
	s.emit('session/event', session, first);
	await wait();
	assert.equal(s.logLines().length, 1);
	s.emit('session/event', session, first);
	await wait();
	assert.equal(s.logLines().length, 1);
	const second = { type: 'approval/asked', time: T + 1, data: { toolName: 'bash' } };
	s.emit('session/event', session, second);
	await wait();
	assert.equal(s.logLines().length, 2);
	assert.equal(s.bells(), 4);
});

test('플러그인: 로그 기록이 실패해도 재생은 계속, 알림 처리 예외는 밖으로 나오지 않음', async (t) => {
	const s = setup(t, belConfig(), { afterWrite: (chunk) => { if (chunk.startsWith('[notify-bell]')) throw new Error('로그 싱크 실패'); } });
	assert.doesNotThrow(() => emitCompleteTurn(s, 1));
	await wait();
	assert.equal(s.bells(), 1);
	assert.ok(s.warnings.some((w) => w.includes('처리 중 오류')));
});

// ───────────────────────────── HTTP API · SSE · 음원 제공 ─────────────────────────────

const jsonOf = (res) => JSON.parse(res.text);

async function callRoute(s, method, url, body, headers) {
	const res = new FakeRes();
	await s.getRoute().handler(makeReq(method, url, body, headers), res);
	return res;
}

async function openSse(t, s) {
	const res = new FakeRes();
	await s.getRoute().handler(makeReq('GET', '/notify-bell/events'), res);
	assert.equal(res.status, 200);
	return res;
}

test('HTTP 상태 API: GET/POST·파일 저장·잘못된 요청·toggle', async (t) => {
	const s = setup(t, belConfig({ playback: 'browser' }));
	let res = await callRoute(s, 'GET', '/notify-bell');
	assert.equal(res.status, 200);
	let body = jsonOf(res);
	assert.equal(body.ok, true);
	assert.deepEqual(body.value, { enabled: true, playback: 'browser' });
	assert.equal(body.version, PLUGIN_VERSION);

	res = await callRoute(s, 'POST', '/notify-bell/setEnabled', { enabled: false });
	assert.equal(res.status, 200);
	body = jsonOf(res);
	assert.deepEqual(body.value, { enabled: false, playback: 'browser' });
	assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).enabled, false);

	res = await callRoute(s, 'POST', '/notify-bell/setEnabled', { enabled: 'no' });
	assert.equal(res.status, 400);
	assert.equal(jsonOf(res).error.code, 'bad-request');
	assert.equal((await callRoute(s, 'GET', '/notify-bell')).status, 200);
	assert.equal(jsonOf(await callRoute(s, 'GET', '/notify-bell')).value.enabled, false);

	res = await callRoute(s, 'POST', '/notify-bell/setPlayback', { playback: 'none' });
	assert.equal(res.status, 200);
	assert.equal(jsonOf(res).value.playback, 'none');
	assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).playback, 'none');
	res = await callRoute(s, 'POST', '/notify-bell/setPlayback', { playback: 'both' });
	assert.equal(res.status, 400);
	assert.equal(jsonOf(await callRoute(s, 'GET', '/notify-bell')).value.playback, 'none');

	res = await callRoute(s, 'POST', '/notify-bell/toggle', {});
	assert.equal(jsonOf(res).value.enabled, true);
	assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).enabled, true);

	res = await callRoute(s, 'POST', '/notify-bell/setEnabled', '{not-json');
	assert.equal(res.status, 400);
	res = await callRoute(s, 'POST', '/notify-bell/nope', {});
	assert.equal(res.status, 404);
	assert.equal(jsonOf(res).error.code, 'not-found');
	res = await callRoute(s, 'GET', '/notify-bell/sounds/nope.wav');
	assert.equal(res.status, 404);
});

test('HTTP 상태 API: 저장 실패(500) → 런타임 상태 유지, 이전 파일과 동작 보존', async (t) => {
	const s = setup(t, belConfig({ playback: 'browser' }), {
		options: { writeEnabled: () => { throw new Error('디스크 가득 참'); } }
	});
	const res = await callRoute(s, 'POST', '/notify-bell/setEnabled', { enabled: false });
	assert.equal(res.status, 500);
	assert.equal(jsonOf(res).error.code, 'write-failed');
	assert.equal(jsonOf(await callRoute(s, 'GET', '/notify-bell')).value.enabled, true);
	assert.equal(JSON.parse(readFileSync(s.file, 'utf8')).enabled, true);

	const s2 = setup(t, belConfig({ playback: 'browser' }), {
		options: { writePlayback: () => { throw new Error('쓰기 실패'); } }
	});
	const r2 = await callRoute(s2, 'POST', '/notify-bell/setPlayback', { playback: 'backend' });
	assert.equal(r2.status, 500);
	assert.equal(jsonOf(await callRoute(s2, 'GET', '/notify-bell')).value.playback, 'browser');
});

test('SSE: ready·state·notify, 저장 후 모든 연결에 상태 방송, 저장 실패는 상태를 바꾸지 않음', async (t) => {
	const s = setup(t, belConfig({ playback: 'browser' }));
	const a = await openSse(t, s);
	const b = await openSse(t, s);
	let framesA = parseFrames(a.text);
	let ready = framesA.find((f) => f.event === 'ready');
	assert.ok(ready);
	assert.equal(ready.data.enabled, true);
	assert.equal(ready.data.playback, 'browser');
	assert.equal(ready.data.soundPack, 'default');
	assert.equal(ready.data.version, PLUGIN_VERSION);

	emitCompleteTurn(s, 1);
	await wait();
	let notify = parseFrames(a.text).filter((f) => f.event === 'notify');
	assert.deepEqual(notify.map((f) => f.data), [{ sound: 'done' }]);
	assert.equal(s.bells(), 0);
	assert.equal(s.logLines().length, 1);

	for (const playback of ['none', 'backend']) {
		const res = await callRoute(s, 'POST', '/notify-bell/setPlayback', { playback });
		assert.equal(res.status, 200);
		await wait();
		const stateA = parseFrames(a.text).filter((f) => f.event === 'state').pop();
		const stateB = parseFrames(b.text).filter((f) => f.event === 'state').pop();
		assert.deepEqual(stateA.data, { enabled: true, playback });
		assert.deepEqual(stateB.data, { enabled: true, playback });
	}

	const before1 = parseFrames(a.text).filter((f) => f.event === 'notify').length;
	emitCompleteTurn(s, 2); // backend: 상태 방송으로 backend가 됐으므로 로컬 BEL
	await wait();
	assert.equal(s.bells(), 1);
	assert.equal(parseFrames(a.text).filter((f) => f.event === 'notify').length, before1);

	// 다시 browser로 돌아오면 재생이 재개되어야 합니다.
	await callRoute(s, 'POST', '/notify-bell/setPlayback', { playback: 'browser' });
	emitCompleteTurn(s, 3);
	await wait();
	assert.equal(parseFrames(a.text).filter((f) => f.event === 'notify').length, before1 + 1);

	// 비활성 상태도 연결로 동기화되고, 비활성이면 알림이 없습니다.
	await callRoute(s, 'POST', '/notify-bell/setEnabled', { enabled: false });
	await wait();
	const disabledState = parseFrames(b.text).filter((f) => f.event === 'state').pop();
	assert.deepEqual(disabledState.data, { enabled: false, playback: 'browser' });
	const before2 = parseFrames(a.text).filter((f) => f.event === 'notify').length;
	const logs2 = s.logLines().length;
	emitCompleteTurn(s, 4);
	await wait();
	assert.equal(parseFrames(a.text).filter((f) => f.event === 'notify').length, before2);
	assert.equal(s.logLines().length, logs2);

	// 한 연결을 닫아도 다른 연결은 계속 상태를 받습니다.
	a.destroy();
	await callRoute(s, 'POST', '/notify-bell/setEnabled', { enabled: true });
	await wait();
	assert.deepEqual(parseFrames(b.text).filter((f) => f.event === 'state').pop().data, { enabled: true, playback: 'browser' });
	// 새 연결의 ready는 최신 상태를 받습니다.
	const c = await openSse(t, s);
	const readyC = parseFrames(c.text).find((f) => f.event === 'ready');
	assert.equal(readyC.data.enabled, true);
	assert.equal(readyC.data.playback, 'browser');
});

test('SSE 허브: 최대 연결 8, 초과 시 503, 마지막 연결 종료 시 하트비트 중지', async () => {
	const hub = createSseHub({ heartbeatMs: 5 });
	const sockets = [];
	for (let i = 0; i < 8; i++) {
		const res = new FakeRes();
		hub.attach({ method: 'GET' }, res, { enabled: true });
		sockets.push(res);
	}
	const overflow = new FakeRes();
	hub.attach({ method: 'GET' }, overflow, { enabled: true });
	assert.equal(overflow.status, 503);
	assert.equal(hub.connectionCount, 8);
	hub.start();
	await sleep(20);
	assert.ok(sockets[0].text.includes(': hb '));
	for (const res of sockets) res.destroy();
	assert.equal(hub.connectionCount, 0);
	const len = sockets[0].text.length;
	await sleep(20);
	assert.equal(sockets[0].text.length, len); // 하트비트가 멈췄습니다.
	hub.dispose();
});

test('SSE 허브: 쓰기 예외·종료된 연결만 제거, 오래된 역압도 그 연결만 제거', async () => {
	const hub = createSseHub({ heartbeatMs: 0, backpressureMs: 25, maxBufferedBytes: 1_000_000 });
	const good = new FakeRes();
	const bad = new FakeRes();
	hub.attach({ method: 'GET' }, good, { enabled: true });
	hub.attach({ method: 'GET' }, bad, { enabled: true });
	bad.write = () => { throw new Error('broken pipe'); };
	hub.broadcastState({ enabled: false, playback: 'none' });
	assert.equal(hub.connectionCount, 1);
	assert.ok(good.text.includes('event: state'));

	const ended = new FakeRes();
	hub.attach({ method: 'GET' }, ended, { enabled: true });
	ended.writableEnded = true;
	hub.broadcastState({ enabled: true, playback: 'browser' });
	assert.equal(hub.connectionCount, 1);

	const slow = new FakeRes({ backpressure: true });
	hub.attach({ method: 'GET' }, slow, { enabled: true });
	hub.broadcastState({ enabled: true, playback: 'browser' });
	await sleep(40);
	assert.equal(hub.connectionCount, 1); // slow만 제거되고 good은 남음
	assert.ok(good.text.includes('"playback":"browser"'));
	hub.dispose();
	assert.equal(hub.connectionCount, 0);
});

test('HTTP WAV: 다섯 파일의 MIME·바이트·ETag·304 재검증, 잘못된 이름/메서드', async (t) => {
	const s = setup(t, belConfig());
	const files = ['done.wav', 'permission.wav', 'question.wav', 'block.wav', 'error.wav'];
	for (const name of files) {
		const res = await callRoute(s, 'GET', '/notify-bell/sounds/' + name);
		assert.equal(res.status, 200, name);
		assert.equal(res.headers['content-type'], 'audio/wav');
		assert.equal(res.headers['cache-control'], 'no-cache');
		assert.match(res.headers.etag, /^"[0-9a-f]{64}"$/);
		assert.equal(String(res.headers['content-length']), String(res.buffer.length));
		const onDisk = readFileSync(join(BUNDLED_SOUND_DIRECTORY, name));
		assert.ok(res.buffer.equals(onDisk), name + ' 바이트 일치');
		const again = await callRoute(s, 'GET', '/notify-bell/sounds/' + name, undefined, { 'if-none-match': res.headers.etag });
		assert.equal(again.status, 304);
		assert.equal(again.buffer.length, 0);
		assert.equal(again.headers.etag, res.headers.etag);
	}
	for (const bad of ['nope.wav', 'DONE.WAV', 'done.wav/extra', '..%2Findex.js', '']) {
		const res = await callRoute(s, 'GET', '/notify-bell/sounds/' + bad);
		assert.equal(res.status, 404, bad);
	}
	const post = await callRoute(s, 'POST', '/notify-bell/sounds/done.wav', {});
	assert.equal(post.status, 405);
	const postEvents = await callRoute(s, 'POST', '/notify-bell/events', {});
	assert.equal(postEvents.status, 405);
});

test('사용자 지정 wav.directory가 아니어도 번들 기본 경로에서 다섯 WAV를 찾음', () => {
	assert.equal(DEFAULT_CONFIG.wav.directory, BUNDLED_SOUND_DIRECTORY);
	for (const name of ['done.wav', 'permission.wav', 'question.wav', 'block.wav', 'error.wav']) {
		assert.ok(readFileSync(join(BUNDLED_SOUND_DIRECTORY, name)).length > 0);
	}
});

// ───────────────────────────── 백엔드 오디오 ─────────────────────────────

function fakeSpawn() {
	const calls = [];
	const children = [];
	const spawn = (cmd, args, options) => {
		const child = new EventEmitter();
		child.killed = false;
		child.kill = () => { child.killed = true; };
		calls.push({ cmd, args, options, child });
		children.push(child);
		return child;
	};
	return { calls, children, spawn };
}

function fakeBell() {
	const played = [];
	return { played, play: (sound) => played.push(sound), dispose: () => {} };
}

// ───────────────────────────── 브라우저 재생기 ─────────────────────────────

class BaseAudioContext {
	constructor() {
		this.state = 'suspended';
		this.resumes = 0;
		this.sources = [];
		this.destination = {};
		this.listeners = [];
		this.closeCalls = 0;
	}
	_emitState() { for (const fn of [...this.listeners]) fn(); }
	addEventListener(type, fn) { if (type === 'statechange') this.listeners.push(fn); }
	removeEventListener(type, fn) { if (type === 'statechange') { const i = this.listeners.indexOf(fn); if (i !== -1) this.listeners.splice(i, 1); } }
	async resume() { this.resumes += 1; this.state = 'running'; this._emitState(); }
	async decodeAudioData() { return { fake: true }; }
	createBufferSource() {
		const ctx = this;
		const listeners = [];
		const source = {
			buffer: null, started: false, stopped: false, connected: false, disconnected: false,
			connect() { this.connected = true; },
			start() { this.started = true; ctx.sources.push(this); },
			stop() { this.stopped = true; },
			disconnect() { this.disconnected = true; },
			addEventListener(type, fn) { if (type === 'ended') listeners.push(fn); },
			removeEventListener() {}
		};
		return source;
	}
	async close() { this.closeCalls += 1; this.state = 'closed'; this._emitState(); }
}

function makeContextClass(overrides = {}) {
	const instances = [];
	class C extends BaseAudioContext {
		constructor() { super(); instances.push(this); }
	}
	if (overrides.decode) C.prototype.decodeAudioData = overrides.decode;
	if (overrides.close) C.prototype.close = overrides.close;
	return { Ctor: C, instances };
}

function makeFetcher() {
	const calls = [];
	const impl = async (url) => {
		calls.push(url);
		return { ok: true, status: 200, arrayBuffer: async () => ({ url }) };
	};
	return { calls, impl, count: (url) => calls.filter((x) => x === url).length };
}

function makeUnlockController() {
	return {
		handler: null, attaches: 0, removes: 0,
		attach(handler) {
			this.attaches += 1;
			this.handler = handler;
			return () => { this.removes += 1; if (this.handler === handler) this.handler = null; };
		}
	};
}

test('브라우저 오디오: 잠김이면 재생하지 않고 Object.hasOwn으로만 소리 이름을 허용', async () => {
	const ctx = makeContextClass();
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	assert.equal(player.getState().locked, true);
	assert.equal(await player.playSound('done'), false);
	assert.equal(fetcher.calls.length, 0);
	assert.match(player.getState().lastError, /자동 재생 잠김/);
	assert.equal(await player.playSound('toString'), false);
	assert.match(player.getState().lastError, /알 수 없는 소리/);
	player.dispose();
});

test('브라우저 오디오: 첫 제스처 unlock → 다섯 음원을 미리 준비하고 buffer를 캐시', async () => {
	const ctx = makeContextClass();
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	assert.equal(unlock.attaches, 1);
	assert.equal(await unlock.handler(), true);
	await sleep(10);
	assert.equal(player.getState().locked, false);
	assert.equal(unlock.handler, null);
	assert.equal(unlock.removes, 1);
	assert.equal(ctx.instances[0].state, 'running');
	const unique = [...new Set(Object.values(SOUND_URLS))];
	assert.deepEqual([...new Set(fetcher.calls)].sort(), unique.sort());
	assert.equal(fetcher.calls.length, 5);
	const before = fetcher.calls.length;
	assert.equal(await player.playSound('done'), true);
	assert.equal(player.getState().plays, 1);
	assert.equal(ctx.instances[0].sources.length, 1);
	assert.equal(ctx.instances[0].sources[0].started, true);
	assert.equal(fetcher.calls.length, before, '캐시된 buffer는 다시 요청하지 않음');
	assert.equal(await player.playSound('default'), true);
	assert.equal(ctx.instances[0].sources.length, 2);
	player.dispose();
});

test('브라우저 오디오: ready/state/notify — enabled·playback을 따르고 알 수 없는 프레임도 안전', async () => {
	const ctx = makeContextClass();
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	await unlock.handler();
	await sleep(10);
	player.handleFrame('ready', { enabled: false, playback: 'browser' });
	player.handleFrame('notify', { sound: 'done' });
	await sleep(10);
	assert.equal(ctx.instances[0].sources.length, 0);
	player.handleFrame('state', { enabled: true, playback: 'none' });
	player.handleFrame('notify', { sound: 'done' });
	await sleep(10);
	assert.equal(ctx.instances[0].sources.length, 0);
	player.handleFrame('state', { enabled: true, playback: 'browser' });
	player.handleFrame('notify', { sound: 'done' });
	await sleep(10);
	assert.equal(ctx.instances[0].sources.length, 1);
	assert.equal(player.getState().plays, 1);
	player.handleFrame('만든적없는이벤트', {});
	assert.match(player.getState().lastError, /알 수 없는 SSE 이벤트/);
	player.dispose();
});

test('브라우저 오디오: 디코딩 실패한 URL만 캐시에서 지워 다음 재생에 재시도, 동시 요청은 Promise 공유', async () => {
	let failedOnce = false;
	const ctx = makeContextClass({
		decode: async function (buf) {
			if (!failedOnce && buf && buf.url.endsWith('/done.wav')) { failedOnce = true; throw new Error('손상된 WAV'); }
			return { fake: true };
		}
	});
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	await unlock.handler();
	await sleep(15);
	assert.equal(player.getState().plays, 0);
	assert.match(player.getState().lastError, /준비 실패/);
	const doneUrl = SOUND_URLS.done;
	assert.equal(fetcher.count(doneUrl), 1);
	const before = fetcher.calls.length;
	const [a, b] = await Promise.all([player.playSound('done'), player.playSound('done')]);
	assert.equal(a, true);
	assert.equal(b, true);
	assert.equal(fetcher.count(doneUrl), 2, '실패한 URL만 다시 요청');
	assert.equal(fetcher.calls.length, before + 1, '동시 두 요청이 한 번의 fetch를 공유');
	assert.equal(player.getState().plays, 2);
	// 성공한 다른 소리는 다시 요청하지 않습니다.
	const before2 = fetcher.calls.length;
	await player.playSound('error');
	assert.equal(fetcher.calls.length, before2);
	player.dispose();
});

test('브라우저 오디오: 디코딩을 기다리는 중 음소거·모드 변경·dispose가 되면 늦게 완료돼도 재생하지 않음', async () => {
	const pendingDecodes = [];
	const ctx = makeContextClass({
		decode: () => new Promise((resolve) => pendingDecodes.push(() => resolve({ fake: true })))
	});
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	await unlock.handler();
	await sleep(5);
	const playing = player.playSound('done');
	player.handleFrame('state', { enabled: false, playback: 'browser' });
	for (const r of pendingDecodes.splice(0)) r();
	assert.equal(await playing, false);
	assert.equal(ctx.instances[0].sources.length, 0);
	assert.equal(player.getState().plays, 0);

	// 모드 변경: browser → none → browser이면 상태가 최신이고, 늦게 끝난 이전 작업은 폐기됩니다.
	player.handleFrame('state', { enabled: true, playback: 'browser' });
	await sleep(5);
	const playing2 = player.playSound('error');
	player.handleFrame('state', { enabled: true, playback: 'none' });
	for (const r of pendingDecodes.splice(0)) r();
	assert.equal(await playing2, false);
	assert.equal(ctx.instances[0].sources.length, 0);

	// dispose 뒤 늦은 완료도 재생하지 않습니다.
	player.handleFrame('state', { enabled: true, playback: 'browser' });
	await sleep(5);
	const playing3 = player.playSound('block');
	player.dispose();
	for (const r of pendingDecodes.splice(0)) r();
	assert.equal(await playing3, false);
	assert.equal(ctx.instances[0].sources.length, 0);
});

test('브라우저 오디오: 다시 suspended되면 제스처 리스너를 재등록, closed 컨텍스트는 다음 제스처에서 새로 만듦', async () => {
	const ctx = makeContextClass();
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	await unlock.handler();
	await sleep(10);
	assert.equal(ctx.instances.length, 1);
	assert.equal(unlock.attaches, 1);

	const first = ctx.instances[0];
	first.state = 'suspended';
	first._emitState();
	assert.equal(player.getState().locked, true);
	assert.equal(unlock.attaches, 2);
	assert.ok(unlock.handler);
	const resumesBefore = first.resumes;
	await unlock.handler();
	assert.equal(first.resumes, resumesBefore + 1);
	assert.equal(player.getState().locked, false);
	assert.equal(unlock.handler, null);

	first.state = 'closed';
	first._emitState();
	assert.equal(player.getState().locked, true);
	assert.equal(unlock.attaches, 3);
	await unlock.handler();
	assert.equal(ctx.instances.length, 2, 'closed 컨텍스트는 새로 만듦');
	assert.equal(ctx.instances[1].state, 'running');
	assert.equal(player.getState().locked, false);
	player.dispose();
});

test('브라우저 오디오: dispose는 활성 소스·리스너·컨텍스트를 정리하고 close 거부도 처리', async () => {
	const ctx = makeContextClass({
		close: async function () { this.closeCalls += 1; this.state = 'closed'; throw new Error('닫기 실패'); }
	});
	const fetcher = makeFetcher();
	const unlock = makeUnlockController();
	const player = createBrowserAudio({ AudioContextCtor: ctx.Ctor, fetchImpl: fetcher.impl, attachUnlockListeners: unlock.attach.bind(unlock) });
	player.attachUnlockListeners();
	await unlock.handler();
	await sleep(10);
	await player.playSound('done');
	const source = ctx.instances[0].sources[0];
	player.dispose();
	assert.equal(source.stopped, true);
	assert.equal(source.disconnected, true);
	assert.equal(ctx.instances[0].closeCalls, 1);
	assert.equal(unlock.handler, null);
	assert.equal(await player.playSound('done'), false);
	await sleep(5);
	assert.equal(player.getState().plays, 1);
});


// ───────────────────────────── Web 클라이언트 번들 ─────────────────────────────

const clientSpecs = [];
globalThis.window = { __ModuleLoader__: { load: (spec) => clientSpecs.push(spec) } };
const reactMock = await import('./mock-react.mjs');
await import('./client.js');
const clientSpec = clientSpecs.find((spec) => spec.id === 'dsh-notify');
assert.ok(clientSpec, 'dsh-notify ModuleLoader id');
const client = clientSpec.factory((name) => {
	if (name === 'react') return reactMock;
	throw new Error('예상하지 않은 require: ' + name);
});
delete globalThis.window;

test('클라이언트 번들: dsh-notify 로더 id, 독립 번들 형식, 한국어 사전 하나', () => {
	const source = readFileSync(fileURLToPath(new URL('./client.js', import.meta.url)), 'utf8');
	assert.ok(source.includes('window.__ModuleLoader__.load'));
	assert.ok(source.includes('require("react")'));
	assert.ok(!source.includes('./'), '상대 import 없음');
	assert.ok(!source.includes('dsh-notify-bell'), '이전 패키지 이름 없음');
	assert.ok(!/\.s*\//.test(source.replace(/https?:\/\//g, '')), '상대 경로 import 없음');

	const i18n = client.SETTINGS_I18N;
	assert.strictEqual(i18n.ko, i18n.en);
	assert.strictEqual(i18n.ko, i18n.zh);
	assert.equal(i18n.ko.notifications, '알림');
	assert.equal(i18n.ko.on, '켜짐');
	assert.equal(i18n.ko.playback, '재생 위치');
	assert.equal(i18n.ko.browser, '브라우저');
	assert.equal(i18n.ko.backend, '백엔드');
	assert.equal(i18n.ko.none, '사용 안 함');

	for (const lang of ['ko', 'en', 'zh', 'fr', undefined]) assert.equal(client.detectLang(lang, 'en-US'), 'ko');
	const view = client.settingsView(true, 'browser', 'en', false);
	assert.equal(view.switchLabel, '켜짐');
	assert.equal(view.playbackTitle, '재생 위치');
	assert.deepEqual(view.playbacks.map((p) => p.label), ['브라우저', '백엔드', '사용 안 함']);
	assert.equal(view.playbacks[0].checked, true);
	assert.match(view.hintText, /클릭/);
	assert.equal(client.settingsView(true, 'browser', 'zh', true).errorText, '설정을 저장하지 못했습니다');
	const noneOn = client.settingsView(true, 'none', 'ko', false);
	assert.equal(noneOn.bellIcon, 'bell');
	assert.equal(noneOn.hintText, '');
	const off = client.bellView(false, false);
	assert.equal(off.icon, 'bell-slash');
	assert.equal(off.label, '알림');
	assert.equal(client.bellView(true, true).title, '설정을 저장하지 못했습니다');
	assert.equal(client.bellView(null).ready, true);
	assert.deepEqual(client.playbackOptions.map((o) => o.value), ['browser', 'backend', 'none']);
	assert.equal(client.closeOnEscape(true, 'Escape'), true);
	assert.equal(client.closeOnEscape(true, 'Enter'), false);
	assert.ok(client.POPOVER_CSS.includes('--dsw-specific-menu') && client.POPOVER_CSS.includes('.nb-hint'));
	assert.ok(!/#[0-9a-fA-F]{3,8}/.test(client.POPOVER_CSS));
	// 실제 생성된 클라이언트의 플레이어는 참조 구현과 같은 함수입니다.
	const normalizeSource = (text) => text.split('\n').map((line) => line.trim()).join('\n');
	assert.equal(normalizeSource(String(client.createBrowserAudio)), normalizeSource(String(createBrowserAudio)));
	assert.ok(client.SOUND_URLS);
	assert.deepEqual(Object.keys(client.SOUND_URLS).sort(), Object.keys(SOUND_URLS).sort());
});

function makeClientContext() {
	const effects = [];
	const localeRegs = [];
	const slotRegs = [];
	let injectedName = null;
	const ctx = {
		effect(fn, label) { const dispose = fn(); effects.push({ label, dispose }); return dispose; },
		locale: {
			register(ns, dict) {
				const rec = { ns, dict, disposed: false };
				localeRegs.push(rec);
				return () => { rec.disposed = true; };
			}
		},
		slots: {
			inject(name, callback) { injectedName = name; return callback(); },
			register(opts, component) {
				const rec = { opts, component, disposed: false };
				slotRegs.push(rec);
				return () => { rec.disposed = true; };
			}
		}
	};
	return { ctx, effects, localeRegs, slotRegs, injectedName: () => injectedName };
}

test('클라이언트 apply: 효과 4개·locale·슬롯 등록, 정리 뒤 HMR 재등록 가능', () => {
	const styles = [];
	const previousDocument = globalThis.document;
	globalThis.document = {
		createElement() {
			const el = { tag: 'style', attrs: {}, removed: false, setAttribute(k, v) { this.attrs[k] = v; }, remove() { this.removed = true; } };
			styles.push(el);
			return el;
		},
		head: { append(el) { el.appended = true; } }
	};
	const first = makeClientContext();
	client.apply(first.ctx);
	assert.deepEqual(first.effects.map((e) => e.label).sort(), [
		'dsh-notify: bell entry', 'dsh-notify: browser audio', 'dsh-notify: locale', 'dsh-notify: styles'
	]);
	assert.equal(first.injectedName(), 'conversation.session.header.utilities');
	assert.equal(first.slotRegs.length, 1);
	const reg = first.slotRegs[0];
	assert.equal(reg.opts.id, 'notify-bell-toggle');
	assert.equal(reg.opts.name, 'conversation.session.header.utilities');
	assert.equal(reg.opts.order, 90);
	assert.equal(reg.opts.locale, 'notify-bell');
	assert.equal(typeof reg.component, 'function');
	assert.equal(first.localeRegs.length, 1);
	assert.equal(first.localeRegs[0].ns, 'notify-bell');
	assert.strictEqual(first.localeRegs[0].dict.ko, first.localeRegs[0].dict.en);
	assert.strictEqual(first.localeRegs[0].dict.ko, first.localeRegs[0].dict.zh);
	assert.equal(styles.length, 1);
	assert.equal(styles[0].attrs['data-plugin'], 'dsh-notify');
	assert.ok(styles[0].appended);
	assert.ok(styles[0].textContent.includes('.nb-popover'));

	for (const effect of [...first.effects].reverse()) effect.dispose();
	assert.equal(first.localeRegs[0].disposed, true);
	assert.equal(first.slotRegs[0].disposed, true);
	assert.equal(styles[0].removed, true);

	// HMR처럼 같은 클라이언트 모듈을 다시 apply합니다. 로캘 namespace를 다시 등록할 수 있어야 합니다.
	const second = makeClientContext();
	assert.doesNotThrow(() => client.apply(second.ctx));
	assert.equal(second.localeRegs.length, 1);
	assert.equal(second.slotRegs.length, 1);
	for (const effect of [...second.effects].reverse()) effect.dispose();
	if (previousDocument === undefined) delete globalThis.document; else globalThis.document = previousDocument;
});

function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
	return { promise, resolve, reject };
}

test('클라이언트 상태 저장소: 늦은 GET 응답은 더 최신 SSE·POST 상태를 덮지 않음', async () => {
	let getDeferred;
	const store = client.createBellStore((name) => {
		assert.equal(name, 'getEnabled');
		getDeferred = deferred();
		return getDeferred.promise;
	});
	const getPromise = store.refresh();
	store.handleReady({ enabled: false, playback: 'backend' });
	getDeferred.resolve({ ok: true, value: { enabled: true, playback: 'browser' } });
	await getPromise;
	assert.deepEqual(store.getSnapshot(), { enabled: false, playback: 'backend', error: false, ready: true });

	// POST 변경 뒤 도착한 오래된 GET도 버립니다.
	let oldGet;
	const responses = {
		getEnabled: () => { oldGet = deferred(); return oldGet.promise; },
		setEnabled: () => Promise.resolve({ ok: true, value: { enabled: false, playback: 'browser' } })
	};
	const store2 = client.createBellStore((name) => responses[name]());
	store2.handleReady({ enabled: true, playback: 'browser' });
	const oldGetPromise = store2.refresh();
	await store2.setEnabled(false);
	oldGet.resolve({ ok: true, value: { enabled: true, playback: 'browser' } });
	await oldGetPromise;
	assert.equal(store2.getSnapshot().enabled, false);
	assert.equal(store2.getSnapshot().error, false);
});

test('클라이언트 상태 저장소: 저장 실패는 이전 상태로 롤백 + 오류, 성공 후 상태 변경', async () => {
	let fail = true;
	const store = client.createBellStore((name) => {
		if (name === 'setEnabled') return fail
			? Promise.resolve({ ok: false, error: { code: 'write-failed' } })
			: Promise.resolve({ ok: true, value: { enabled: false, playback: 'browser' } });
		if (name === 'setPlayback') return Promise.reject(new Error('연결 끊김'));
		return Promise.resolve({ ok: true, value: { enabled: true, playback: 'browser' } });
	});
	store.handleReady({ enabled: true, playback: 'browser' });
	await store.setEnabled(false);
	assert.equal(store.getSnapshot().enabled, true);
	assert.equal(store.getSnapshot().error, true);
	store.clearError();
	assert.equal(store.getSnapshot().error, false);

	await store.setPlayback('backend');
	assert.equal(store.getSnapshot().playback, 'browser');
	assert.equal(store.getSnapshot().error, true);
	store.clearError();

	fail = false;
	await store.setEnabled(false);
	assert.equal(store.getSnapshot().enabled, false);
	assert.equal(store.getSnapshot().error, false);

	// 다른 연결에서 온 state와 ready도 반영됩니다.
	store.handleState({ enabled: true, playback: 'none' });
	assert.equal(store.getSnapshot().enabled, true);
	assert.equal(store.getSnapshot().playback, 'none');
	store.handleReady({ enabled: true, playback: 'backend' });
	assert.equal(store.getSnapshot().ready, true);
	assert.equal(store.getSnapshot().playback, 'backend');
});

test('클라이언트 상태 저장소: 서로 다른 필드의 동시 요청은 서로를 덮지 않고, 같은 필드의 늦은 응답도 무시', async () => {
	const pendingEnabled = [];
	const pendingPlayback = [];
	const store = client.createBellStore((name) => {
		const d = deferred();
		if (name === 'setEnabled') pendingEnabled.push(d); else pendingPlayback.push(d);
		return d.promise;
	});
	store.handleReady({ enabled: true, playback: 'browser' });
	const p1 = store.setEnabled(false);
	const p2 = store.setPlayback('none');
	assert.equal(store.getSnapshot().enabled, false);
	assert.equal(store.getSnapshot().playback, 'none');
	// 서버가 각각의 값을 되돌려 보내도 다른 필드의 낙관적 상태를 건드리면 안 됩니다.
	pendingPlayback[0].resolve({ ok: true, value: { enabled: true, playback: 'none' } });
	await p2;
	assert.equal(store.getSnapshot().enabled, false);
	pendingEnabled[0].resolve({ ok: true, value: { enabled: false, playback: 'browser' } });
	await p1;
	assert.equal(store.getSnapshot().enabled, false);
	assert.equal(store.getSnapshot().playback, 'none');

	// 같은 필드: 먼저 보낸 요청이 늦게 성공해도 나중 요청이 이깁니다.
	const p3 = store.setEnabled(false);
	const p4 = store.setEnabled(true);
	pendingEnabled[2].resolve({ ok: true, value: { enabled: true, playback: 'none' } });
	await p4;
	pendingEnabled[1].resolve({ ok: true, value: { enabled: false, playback: 'none' } });
	await p3;
	assert.equal(store.getSnapshot().enabled, true);
});

test('클라이언트 SSE 연결: ready/state/notify·재연결·손상된 데이터 안전', async () => {
	const instances = [];
	class FakeEventSource {
		constructor(url) { this.url = url; this.listeners = {}; this.closed = false; instances.push(this); }
		addEventListener(type, fn) { (this.listeners[type] ??= []).push(fn); }
		emit(type, data) { for (const fn of [...(this.listeners[type] ?? [])]) fn({ data }); }
		close() { this.closed = true; }
	}
	const previousEventSource = globalThis.EventSource;
	globalThis.EventSource = FakeEventSource;
	try {
		const store = client.createBellStore(() => Promise.resolve({ ok: true, value: { enabled: true, playback: 'browser' } }));
		const events = [];
		const player = { handleFrame(event, data) { events.push({ event, data }); } };
		store.subscribe((snap) => player.handleFrame('state', { enabled: snap.enabled, playback: snap.playback }));
		const es = client.connectSse(store, player);
		assert.equal(es.url, '/notify-bell/events');
		assert.equal(instances.length, 1);
		es.emit('ready', JSON.stringify({ enabled: false, playback: 'browser', soundPack: 'wav', version: PLUGIN_VERSION }));
		assert.equal(store.getSnapshot().ready, true);
		assert.equal(store.getSnapshot().enabled, false);
		assert.equal(events.at(-1).event, 'state');
		es.emit('state', JSON.stringify({ enabled: true, playback: 'browser' }));
		assert.equal(store.getSnapshot().enabled, true);
		es.emit('notify', JSON.stringify({ sound: 'done' }));
		assert.deepEqual(events.at(-1), { event: 'notify', data: { sound: 'done' } });
		const notifyCount = events.filter((e) => e.event === 'notify').length;
		assert.doesNotThrow(() => es.emit('notify', '{broken json'));
		assert.doesNotThrow(() => es.emit('state', ''));
		assert.equal(events.filter((e) => e.event === 'notify').length, notifyCount);
		es.onerror?.();
		es.close();
		assert.equal(es.closed, true);

		// EventSource 자동 재연결: 새 연결의 ready가 최신 상태를 다시 가져옵니다.
		const es2 = client.connectSse(store, player);
		assert.equal(instances.length, 2);
		es2.emit('ready', JSON.stringify({ enabled: true, playback: 'none' }));
		assert.equal(store.getSnapshot().playback, 'none');
		assert.equal(events.filter((e) => e.event === 'notify').length, notifyCount, '재연결로 과거 알림을 다시 보내지 않음');
		es2.close();
	} finally {
		if (previousEventSource === undefined) delete globalThis.EventSource; else globalThis.EventSource = previousEventSource;
	}
});
