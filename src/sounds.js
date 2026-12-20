/**
 * dsh-notify — 음원 데이터(순수 데이터, 브라우저·Node 공용).
 *
 * 사건 종류 → 의미 소리 → 실제 WAV 파일 이름의 대응을 한 곳에서 정의합니다.
 * 브라우저 번들 생성기는 이 데이터를 JSON으로 직렬화해 넣습니다.
 */
/** 이벤트 종류 → 기본 의미 소리. */
export const EVENT_SOUNDS = Object.freeze({
	complete: 'done',
	block: 'block',
	approval: 'permission',
	question: 'question',
	error: 'error'
});

/** 의미 소리 → 패키지의 WAV 파일 이름. default는 done의 별칭입니다. */
export const SOUND_FILES = Object.freeze({
	done: 'done.wav',
	permission: 'permission.wav',
	question: 'question.wav',
	block: 'block.wav',
	error: 'error.wav',
	default: 'done.wav'
});

/** 설정에서 허용하는 의미 소리 어휘. */
export const SEMANTIC_SOUNDS = Object.freeze(['done', 'block', 'permission', 'question', 'error', 'default']);

/** 의미 소리 → 브라우저가 요청할 정적 URL. */
export const SOUND_URLS = Object.freeze(Object.fromEntries(
	Object.entries(SOUND_FILES).map(([sound, file]) => [sound, '/notify-bell/sounds/' + file])
));
