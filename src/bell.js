/**
 * dsh-notify — BEL(터미널 종소리) 백엔드.
 *
 * 이벤트 계층은 의미 소리만 넘깁니다. "소리마다 몇 번 울릴지, 간격은
 * 얼마인지"는 이 백엔드 내부의 구현입니다.
 *
 *   done       → 1번, gapMs
 *   block      → 2번, gapMs
 *   permission → 2번, permissionGapMs (승인 대기는 조금 더 느리게)
 *   question   → 2번, gapMs
 *   error      → 3번, gapMs
 *   default    → 1번, gapMs
 *   알 수 없는 소리 → 1번, gapMs (안전한 대체)
 */
export function createBellBackend(options = {}) {
	const isTTY = options.isTTY ?? (() => Boolean(process.stdout.isTTY));
	const write = options.write ?? ((chunk) => process.stdout.write(chunk));
	const gapMs = options.gapMs ?? 150;
	const permissionGapMs = options.permissionGapMs ?? 300;

	/** 의미 소리 → BEL 울림 패턴. */
	const SOUND_PATTERNS = Object.freeze({
		done: { count: 1, gap: gapMs },
		block: { count: 2, gap: gapMs },
		permission: { count: 2, gap: permissionGapMs },
		question: { count: 2, gap: gapMs },
		error: { count: 3, gap: gapMs },
		default: { count: 1, gap: gapMs }
	});

	const timers = new Set();

	/** count번 울립니다. 첫 소리는 즉시, 나머지는 gap 간격으로. */
	const ring = (count, gap) => {
		if (!isTTY()) return;
		const n = Math.max(0, Math.floor(count));
		for (let i = 0; i < n; i++) {
			if (i === 0) {
				write('\x07');
			} else {
				const timer = setTimeout(() => write('\x07'), gap * i);
				timer.unref?.();
				timers.add(timer);
			}
		}
	};

	/** 의미 소리를 BEL로 재생합니다. 알 수 없는 소리는 기본 패턴으로 대체합니다. */
	const play = (sound) => {
		const pattern = SOUND_PATTERNS[sound] ?? SOUND_PATTERNS.default;
		ring(pattern.count, pattern.gap);
	};

	/** 아직 울리지 않은 BEL 타이머를 모두 취소합니다. */
	const dispose = () => {
		for (const timer of timers) clearTimeout(timer);
		timers.clear();
	};

	return { play, dispose };
}
