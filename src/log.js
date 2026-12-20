/**
 * dsh-notify — 로그 백엔드.
 *
 * 알림 문구를 stdout에 씁니다. maxLength를 넘는 요약은 …로 줄입니다.
 */
export function createLogBackend(options = {}) {
	const write = options.write ?? ((chunk) => process.stdout.write(chunk));
	const maxLength = options.maxLength ?? 120;

	/** 텍스트를 maxLength 글자로 줄입니다(넘치면 …). */
	const truncate = (text) => {
		const str = String(text);
		return str.length > maxLength ? str.slice(0, maxLength) + '…' : str;
	};

	/** 한 줄을 출력합니다(줄바꿈 포함). */
	const line = (text) => write(String(text) + '\n');

	return { truncate, line };
}
