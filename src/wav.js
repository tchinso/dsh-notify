/**
 * dsh-notify — WAV 백엔드 진입점.
 *
 * 플랫폼을 아는 오디오 백엔드(audio.js)를 예전 이름 createWavBackend로도
 * 노출합니다. 이벤트 계층은 플랫폼을 몰라도 됩니다.
 *
 * Windows/WSL → powershell.exe + System.Media.SoundPlayer
 * Linux → paplay / pw-play / aplay / ffplay (탐색 우선순위)
 * 그 외 → BEL 대체
 */
export {
	createAudioBackend as createWavBackend,
	SOUND_FILES,
	detectPlatform,
	detectWindowsPlayer,
	detectLinuxPlayer,
	detectPlayerFor
} from './audio.js';
