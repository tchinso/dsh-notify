/**
 * dsh-notify — 백엔드 오디오(WAV → BEL 대체) 플랫폼 계층.
 *
 * 같은 WAV 음원을 다음 플랫폼에서 재생합니다.
 *   - Windows / WSL → PowerShell의 System.Media.SoundPlayer
 *   - Linux → paplay / pw-play / aplay / ffplay
 *   - 그 외 → BEL
 *
 * 모든 재생 실패는 조용히 다음 후보로 넘어갑니다. 이벤트 처리 쪽으로 예외를
 * 던지지 않습니다. 플레이어 탐색은 백엔드가 실제로 소리를 낼 때까지 미루고
 * 결과(실패 포함)를 캐시합니다.
 *
 * 파일 탐색 순서: 사용자 지정 WAV 디렉터리 → 패키지의 같은 WAV → BEL.
 * 두 디렉터리가 같으면 같은 파일을 두 번 시도하지 않습니다.
 */
import { existsSync as defaultExistsSync, readFileSync as defaultReadFileSync } from 'node:fs';
import { spawn as defaultSpawn, spawnSync as defaultSpawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { createBellBackend } from './bell.js';
import { SOUND_FILES } from './sounds.js';

export { SOUND_FILES };

/** PowerShell에 WAV 경로를 전달하는 환경 변수 이름(문자열 보간 대신 사용). */
export const SOUND_PATH_ENV = 'DSH_NOTIFY_SOUND_PATH';

/** 플랫폼 분류: 'windows' | 'wsl' | 'linux' | 'other'. */
export function detectPlatform(env = process.env, platform = process.platform, readFile = defaultReadFileSync) {
	if (platform === 'win32') return 'windows';
	if (platform === 'linux') {
		if (typeof env.WSL_INTEROP === 'string' && env.WSL_INTEROP.length > 0) return 'wsl';
		if (typeof env.WSL_DISTRO_NAME === 'string' && env.WSL_DISTRO_NAME.length > 0) return 'wsl';
		try {
			if (/microsoft/i.test(readFile('/proc/version', 'utf8'))) return 'wsl';
		} catch {
			// /proc/version을 읽을 수 없으면 일반 Linux로 봅니다.
		}
		return 'linux';
	}
	return 'other';
}

/** PowerShell SoundPlayer 스크립트. 경로는 환경 변수에서 읽어 주입을 막습니다. */
function soundPlayerScript() {
	return '$p = New-Object System.Media.SoundPlayer $env:' + SOUND_PATH_ENV + '; $p.PlaySync()';
}

/** Windows 기본 플레이어 인자(경로는 spawn 환경 변수로 전달). */
function windowsPlayerArgs() {
	return ['-NoProfile', '-NonInteractive', '-Command', soundPlayerScript()];
}

/** 실행 파일이 사용 가능한지 spawnSync status 0으로 확인합니다. */
function probeCommand(spawnSyncImpl, cmd, args) {
	try {
		return spawnSyncImpl(cmd, args, { stdio: 'ignore' })?.status === 0;
	} catch {
		return false;
	}
}

/** Windows/WSL 플레이어: powershell.exe + System.Media.SoundPlayer. */
export function detectWindowsPlayer(spawnSyncImpl = defaultSpawnSync) {
	const candidates = [
		'powershell.exe',
		'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
		'pwsh'
	];
	for (const cmd of candidates) {
		if (probeCommand(spawnSyncImpl, cmd, ['-NoProfile', '-NonInteractive', '-Command', 'exit 0'])) {
			return {
				cmd,
				envVar: SOUND_PATH_ENV,
				buildArgs: () => windowsPlayerArgs()
			};
		}
	}
	return null;
}

/** Linux 플레이어 탐색 순서: paplay → pw-play → aplay → ffplay. */
export function detectLinuxPlayer(spawnSyncImpl = defaultSpawnSync) {
	const candidates = [
		{ cmd: 'paplay', probe: ['--version'], buildArgs: (target) => [target] },
		{ cmd: 'pw-play', probe: ['--version'], buildArgs: (target) => [target] },
		{ cmd: 'aplay', probe: ['--version'], buildArgs: (target) => ['-q', target] },
		{ cmd: 'ffplay', probe: ['-version'], buildArgs: (target) => ['-nodisp', '-autoexit', '-loglevel', 'quiet', target] }
	];
	for (const candidate of candidates) {
		if (probeCommand(spawnSyncImpl, candidate.cmd, candidate.probe)) {
			return { cmd: candidate.cmd, buildArgs: candidate.buildArgs };
		}
	}
	return null;
}

/** 플랫폼에 맞는 플레이어를 찾습니다. 'other'는 null. */
export function detectPlayerFor(platform, spawnSyncImpl = defaultSpawnSync) {
	if (platform === 'windows' || platform === 'wsl') return detectWindowsPlayer(spawnSyncImpl);
	if (platform === 'linux') return detectLinuxPlayer(spawnSyncImpl);
	return null;
}

/** 주입된 플레이어를 정규화합니다. buildArgs가 없으면 Windows 기본 형식으로 봅니다. */
function normalizePlayer(player) {
	if (player === null || player === undefined) return null;
	const hasBuilder = typeof player.buildArgs === 'function';
	return {
		cmd: player.cmd,
		buildArgs: hasBuilder ? player.buildArgs : () => windowsPlayerArgs(),
		envVar: typeof player.envVar === 'string' && player.envVar.length > 0
			? player.envVar
			: (hasBuilder ? null : SOUND_PATH_ENV)
	};
}

/** 두 디렉터리가 같은 곳을 가리키는지(Windows는 대소문자 구분 없음). */
function sameDirectory(a, b, platform) {
	if (typeof a !== 'string' || typeof b !== 'string') return false;
	let ra;
	let rb;
	try {
		ra = resolve(a);
		rb = resolve(b);
	} catch {
		return a === b;
	}
	if (platform === 'windows') return ra.toLowerCase() === rb.toLowerCase();
	return ra === rb;
}

/**
 * 백엔드 오디오 재생기를 만듭니다.
 * @param options.platform - 'windows' | 'wsl' | 'linux' | 'other' (기본 자동 감지)
 * @param options.directory - 사용자 WAV 디렉터리
 * @param options.bundledDirectory - 패키지에 포함된 WAV 디렉터리
 * @param options.player - 플레이어 주입(undefined면 실제 재생 시 감지, null이면 사용 불가)
 * @param options.bell - BEL 백엔드 주입(없으면 생성)
 * @param options.spawn / spawnSync / existsSync / readFile / env - 테스트 주입
 */
export function createAudioBackend(options = {}) {
	const platform = options.platform ?? detectPlatform(options.env, process.platform, options.readFile);
	const bell = options.bell ?? createBellBackend({
		gapMs: options.gapMs,
		permissionGapMs: options.permissionGapMs,
		write: options.write,
		isTTY: options.isTTY
	});
	const spawnImpl = options.spawn ?? defaultSpawn;
	const spawnSyncImpl = options.spawnSync ?? defaultSpawnSync;
	const exists = options.existsSync ?? defaultExistsSync;

	// 플레이어 탐색은 첫 실제 파일 재생 때까지 미룹니다. 결과는 null도 캐시합니다.
	let playerResolved = options.player !== undefined;
	let cachedPlayer = playerResolved ? normalizePlayer(options.player) : null;
	const playerFor = () => {
		if (playerResolved) return cachedPlayer;
		playerResolved = true;
		try {
			cachedPlayer = normalizePlayer(detectPlayerFor(platform, spawnSyncImpl));
		} catch {
			cachedPlayer = null;
		}
		return cachedPlayer;
	};

	const children = new Set();
	let disposed = false;

	const safeExists = (file) => {
		try {
			return exists(file) === true;
		} catch {
			return false;
		}
	};

	/** 한 파일 재생을 시작하고 결과를 정확히 한 번 done(success)으로 통보합니다. */
	const attemptFile = (file, done) => {
		if (disposed) return;
		const player = playerFor();
		if (!player || typeof player.cmd !== 'string' || typeof player.buildArgs !== 'function') {
			done(false);
			return;
		}
		let target = file;
		if (platform === 'wsl') {
			try {
				const converted = spawnSyncImpl('wslpath', ['-w', file]);
				const winPath = converted?.stdout?.toString().trim();
				if (!winPath) {
					done(false);
					return;
				}
				target = winPath;
			} catch {
				done(false);
				return;
			}
		}
		let args;
		try {
			args = player.buildArgs(target);
		} catch {
			done(false);
			return;
		}
		const spawnOptions = { stdio: 'ignore', windowsHide: true };
		if (player.envVar) spawnOptions.env = { ...process.env, [player.envVar]: target };
		let child;
		try {
			child = spawnImpl(player.cmd, args, spawnOptions);
		} catch {
			done(false);
			return;
		}
		if (!child || typeof child.on !== 'function') {
			done(false);
			return;
		}
		children.add(child);
		let settled = false;
		const settle = (success) => {
			if (settled) return;
			settled = true;
			children.delete(child);
			if (disposed) return; // dispose 이후에는 다음 후보나 BEL로 넘어가지 않습니다.
			done(success);
		};
		try {
			child.on('error', () => settle(false));
			child.on('exit', (code) => settle(code === 0));
		} catch {
			settle(false);
		}
	};

	/** 소리를 한 번 재생합니다. 사용자 파일 → 번들 파일 → BEL 순. 예외를 밖으로 내보내지 않습니다. */
	const play = (sound) => {
		if (disposed) return;
		try {
			const filename = Object.hasOwn(SOUND_FILES, sound) ? SOUND_FILES[sound] : SOUND_FILES.default;
			const candidates = [];
			if (typeof options.directory === 'string' && options.directory.length > 0) {
				candidates.push(join(options.directory, filename));
			}
			if (typeof options.bundledDirectory === 'string' && options.bundledDirectory.length > 0
				&& !sameDirectory(options.directory, options.bundledDirectory, platform)) {
				candidates.push(join(options.bundledDirectory, filename));
			}
			let index = 0;
			let fellBack = false;
			const fallback = () => {
				if (disposed || fellBack) return;
				fellBack = true;
				try {
					bell.play(sound);
				} catch {
					// BEL 재생 실패도 DSH 이벤트 처리를 막지 않습니다.
				}
			};
			const next = () => {
				if (disposed) return;
				while (index < candidates.length) {
					const file = candidates[index++];
					if (!safeExists(file)) continue;
					try {
						attemptFile(file, (success) => {
							if (success) return;
							next();
						});
					} catch {
						continue;
					}
					return;
				}
				fallback();
			};
			next();
		} catch {
			try { bell.play(sound); } catch { /* 무시 */ }
		}
	};

	/** 진행 중인 재생 프로세스를 멈추고 BEL 타이머를 정리합니다. */
	const dispose = () => {
		disposed = true;
		for (const child of children) {
			try {
				child?.kill?.();
			} catch {
				// kill 실패는 정리를 막지 않습니다.
			}
		}
		children.clear();
		try { bell.dispose?.(); } catch { /* 무시 */ }
	};

	return { play, dispose };
}
