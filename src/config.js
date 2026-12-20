/**
 * dsh-notify — 설정 모듈 (Schemastery Config + legacy 파일 병합).
 *
 * 적용 우선순위:
 *   1. DSH Cordis 플러그인 설정 (profile patch의 plugin config; Config 스키마로 검증)
 *   2. ~/.config/dsh/notify-bell.json (환경 변수 DSH_NOTIFY_BELL_CONFIG로 경로 변경 가능)
 *   3. 내장 기본값
 *
 * Cordis가 넘긴 설정은 스키마가 기본값으로 채우므로 "기본값과 다른 필드"만
 * 명시적 설정으로 취급합니다. 따라서 사용자가 스키마 기본값과 같은 값을
 * Cordis에 명시해도 (예: soundPack: "wav") 파일 계층보다 우선한다고 판별할 수
 * 없습니다. 이 제한은 기존 동작을 그대로 보존합니다.
 *
 * 파일이 없으면 기본값을, JSON이 잘못되면 경고하고 기본값을 사용합니다.
 * Web UI의 enabled/playback 변경은 writeField로 파일에 원자적으로 기록합니다.
 */
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import Schema from '@deepseek-ai/schemastery';
import { SEMANTIC_SOUNDS, EVENT_SOUNDS, SOUND_FILES, SOUND_URLS } from './sounds.js';

export { SEMANTIC_SOUNDS, EVENT_SOUNDS, SOUND_FILES, SOUND_URLS };

/** 예전 이벤트별 기본 소리 이름(호환용 export). */
export const DEFAULT_EVENT_SOUNDS = EVENT_SOUNDS;

/** 패키지에 포함된 WAV 디렉터리(절대 경로). */
export const BUNDLED_SOUND_DIRECTORY = fileURLToPath(new URL('../sound-showcase/sounds/', import.meta.url));

/** 예전 bellCount 설정의 호환 매핑(이전 BEL 의미). */
const BELL_COUNT_TO_SOUND = Object.freeze({
	1: 'done',
	2: 'permission',
	3: 'error'
});

/** 지원하는 soundPack: 'wav'(패키지/사용자 WAV) 또는 'default'(BEL 전용, 이전 설정). */
export const VALID_SOUND_PACKS = Object.freeze(['default', 'wav']);

/** 지원하는 playback: browser | backend | none. */
export const VALID_PLAYBACKS = Object.freeze(['browser', 'backend', 'none']);

/** WAV backend의 fallback 정책(현재 BEL 하나만 지원). */
const VALID_WAV_FALLBACKS = Object.freeze(['bell']);

/** 문자열 앞의 ~/를 홈 디렉터리로 펼칩니다. */
function expandTilde(path, home = homedir()) {
	return typeof path === 'string' && path.startsWith('~/') ? join(home, path.slice(2)) : path;
}

/** 내장 기본값. Config 스키마 기본값과 정확히 같아야 합니다. */
export const DEFAULT_CONFIG = Object.freeze({
	enabled: true,
	minDuration: 0,
	objective: Object.freeze({ maxLength: 120 }),
	events: Object.freeze({
		complete: Object.freeze({ enabled: true, sound: 'done' }),
		block: Object.freeze({ enabled: true, sound: 'block' }),
		approval: Object.freeze({ enabled: true, sound: 'permission' }),
		question: Object.freeze({ enabled: true, sound: 'question' }),
		error: Object.freeze({ enabled: true, sound: 'error' })
	}),
	soundPack: 'wav',
	playback: 'browser',
	wav: Object.freeze({
		directory: BUNDLED_SOUND_DIRECTORY,
		fallback: 'bell'
	}),
	bell: Object.freeze({ gapMs: 150, permissionGapMs: 300 })
});

/** 기본값의 깊은 복사본을 돌려줍니다. */
export function cloneDefaults() {
	return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
}

const eventSchema = (defaultSound) => Schema.object({
	enabled: Schema.boolean().default(true),
	sound: Schema.union([...SEMANTIC_SOUNDS]).default(defaultSound)
});

/**
 * 공식 Cordis Config 스키마. 잘못된 값은 불러오기 시점에 검증 오류를 냅니다.
 * 기본값은 DEFAULT_CONFIG와 같아야 합니다.
 */
export const Config = Schema.object({
	enabled: Schema.boolean().default(true),
	minDuration: Schema.number().min(0).default(0),
	objective: Schema.object({
		maxLength: Schema.number().default(120)
	}),
	events: Schema.object({
		complete: eventSchema('done'),
		block: eventSchema('block'),
		approval: eventSchema('permission'),
		question: eventSchema('question'),
		error: eventSchema('error')
	}),
	soundPack: Schema.union([...VALID_SOUND_PACKS]).default('wav'),
	playback: Schema.union([...VALID_PLAYBACKS]).default('browser'),
	wav: Schema.object({
		directory: Schema.string().default(BUNDLED_SOUND_DIRECTORY),
		fallback: Schema.union([...VALID_WAV_FALLBACKS]).default('bell')
	}),
	bell: Schema.object({
		gapMs: Schema.number().default(150),
		permissionGapMs: Schema.number().default(300)
	})
});

/** 평범한 객체인지 확인합니다(배열·null 제외). */
function isPlainObject(value) {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** base 위에 over의 정의된 값만 덮어쓴 깊은 병합 결과를 돌려줍니다. */
function deepMerge(base, over) {
	const out = { ...base };
	for (const key of Object.keys(over)) {
		const value = over[key];
		if (value === undefined) continue;
		if (isPlainObject(value) && isPlainObject(out[key])) out[key] = deepMerge(out[key], value);
		else out[key] = value;
	}
	return out;
}

/**
 * 스키마가 기본값으로 채운 설정에서 "기본값과 다른" 잎 값만 뽑아냅니다.
 * 이 값들이 파일 계층보다 우선하는 Cordis 명시 설정으로 취급됩니다.
 */
export function explicitFields(config, defaults = DEFAULT_CONFIG) {
	const out = {};
	for (const key of Object.keys(defaults)) {
		const fallback = defaults[key];
		const value = config?.[key];
		if (isPlainObject(fallback)) {
			if (isPlainObject(value)) {
				const sub = explicitFields(value, fallback);
				if (Object.keys(sub).length > 0) out[key] = sub;
			} else if (value !== undefined && value !== fallback) {
				out[key] = value;
			}
		} else if (value !== undefined && value !== fallback) {
			out[key] = value;
		}
	}
	return out;
}

/** legacy 파일 계층 위에 Cordis 명시 필드를 덮어쓴 최종 설정을 돌려줍니다. */
export function mergeConfig(cordisConfig, fileConfig) {
	const explicit = explicitFields(cordisConfig ?? {});
	return sanitizeConfig(deepMerge(fileConfig, explicit));
}

/** 설정 파일 경로: 환경 변수 우선, 아니면 <home>/.config/dsh/notify-bell.json. */
export function defaultConfigPath(env = process.env, home = homedir()) {
	const override = env?.DSH_NOTIFY_BELL_CONFIG;
	return typeof override === 'string' && override.length > 0 ? override : join(home, '.config', 'dsh', 'notify-bell.json');
}

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isPositive = (value) => isFiniteNumber(value) && value > 0;
const isNonNegative = (value) => isFiniteNumber(value) && value >= 0;
const isPositiveInt = (value) => isPositive(value) && Number.isInteger(value);
const isNonNegativeInt = (value) => isFiniteNumber(value) && Number.isInteger(value) && value >= 0;

/** 이벤트 하나의 설정(enabled + sound)을 검증합니다. sound > bellCount > 기본 소리. */
function sanitizeEvent(rawEvent, fallback) {
	const raw = isPlainObject(rawEvent) ? rawEvent : {};
	let sound;
	if (typeof raw.sound === 'string' && SEMANTIC_SOUNDS.includes(raw.sound)) {
		sound = raw.sound;
	} else if (isNonNegativeInt(raw.bellCount)) {
		sound = BELL_COUNT_TO_SOUND[raw.bellCount] ?? fallback.sound;
	} else {
		sound = fallback.sound;
	}
	return {
		enabled: typeof raw.enabled === 'boolean' ? raw.enabled : fallback.enabled,
		sound
	};
}

/** 원시 설정 값에 필드별 타입 검증을 적용해 완성된 설정을 돌려줍니다. */
export function sanitizeConfig(raw) {
	const cfg = cloneDefaults();
	if (!isPlainObject(raw)) return cfg;
	if (typeof raw.enabled === 'boolean') cfg.enabled = raw.enabled;
	if (isNonNegative(raw.minDuration)) cfg.minDuration = raw.minDuration;
	if (isPlainObject(raw.objective) && isPositiveInt(raw.objective.maxLength)) cfg.objective.maxLength = raw.objective.maxLength;
	if (isPlainObject(raw.events)) {
		cfg.events.complete = sanitizeEvent(raw.events.complete, cfg.events.complete);
		cfg.events.block = sanitizeEvent(raw.events.block, cfg.events.block);
		cfg.events.approval = sanitizeEvent(raw.events.approval, cfg.events.approval);
		cfg.events.question = sanitizeEvent(raw.events.question, cfg.events.question);
		cfg.events.error = sanitizeEvent(raw.events.error, cfg.events.error);
	}
	if (typeof raw.soundPack === 'string' && VALID_SOUND_PACKS.includes(raw.soundPack)) cfg.soundPack = raw.soundPack;
	if (typeof raw.playback === 'string' && VALID_PLAYBACKS.includes(raw.playback)) cfg.playback = raw.playback;
	if (isPlainObject(raw.wav)) {
		if (typeof raw.wav.directory === 'string' && raw.wav.directory.length > 0) cfg.wav.directory = expandTilde(raw.wav.directory);
		if (typeof raw.wav.fallback === 'string' && VALID_WAV_FALLBACKS.includes(raw.wav.fallback)) cfg.wav.fallback = raw.wav.fallback;
	}
	if (isPlainObject(raw.bell)) {
		if (isPositive(raw.bell.gapMs)) cfg.bell.gapMs = raw.bell.gapMs;
		if (isPositive(raw.bell.permissionGapMs)) cfg.bell.permissionGapMs = raw.bell.permissionGapMs;
	}
	cfg.wav.directory = expandTilde(cfg.wav.directory);
	return cfg;
}

/**
 * 설정 파일을 읽고 검증합니다.
 * @returns { path, config, source: 'file' | 'default' }
 */
export function loadConfig(options = {}) {
	const env = options.env ?? process.env;
	const home = options.home ?? homedir();
	const readFile = options.readFile ?? readFileSync;
	const warn = options.warn ?? ((message) => process.stderr.write(message + '\n'));
	const path = options.configPath ?? defaultConfigPath(env, home);
	let raw;
	try {
		raw = JSON.parse(readFile(path, 'utf8'));
	} catch (error) {
		if (error?.code !== 'ENOENT') {
			warn('[notify-bell] 설정 파일 ' + path + '의 JSON이 올바르지 않아 기본값을 사용합니다: ' + error.message);
		}
		return { path, config: sanitizeConfig({}), source: 'default' };
	}
	return { path, config: sanitizeConfig(raw), source: 'file' };
}

/**
 * 설정 파일의 최상위 필드 하나를 원자적으로 갱신합니다.
 * 파일이 없으면 { [field]: value }를 새로 만들고, 원본 JSON이 깨져 있으면
 * 아무것도 바꾸지 않고 오류를 던집니다.
 */
export function writeField(configPath, field, value) {
	let cfg = {};
	try {
		cfg = JSON.parse(readFileSync(configPath, 'utf8'));
	} catch (error) {
		if (error?.code !== 'ENOENT') {
			throw new Error('notify-bell 설정 파일 ' + configPath + '의 JSON이 올바르지 않습니다: ' + error.message);
		}
	}
	cfg[field] = value;
	mkdirSync(dirname(configPath), { recursive: true });
	const tmp = configPath + '.tmp-' + process.pid + '-' + Date.now();
	writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n');
	try {
		renameSync(tmp, configPath);
	} catch (error) {
		try {
			renameSync(tmp, configPath);
		} catch {
			throw error;
		}
	}
}

/** enabled 값을 원자적으로 저장합니다. */
export function writeEnabled(configPath, enabled) {
	writeField(configPath, 'enabled', enabled);
}

/** playback 값을 원자적으로 저장합니다. */
export function writePlayback(configPath, playback) {
	writeField(configPath, 'playback', playback);
}
