/**
 * dsh-notify — 음원 데이터와 패키지 WAV 검증.
 * WAV 헤더를 고정 44바이트로 가정하지 않고 RIFF 청크를 끝까지 순회합니다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { EVENT_SOUNDS, SOUND_FILES, SEMANTIC_SOUNDS, SOUND_URLS } from './sounds.js';
import { BUNDLED_SOUND_DIRECTORY } from './config.js';

const SOUND_DIR = fileURLToPath(new URL('../sound-showcase/sounds/', import.meta.url));
const BINARY_SOUNDS = ['done', 'permission', 'question', 'block', 'error'];

/** RIFF/WAVE를 청크 단위로 순회하고 검증합니다. 패딩 바이트도 건너뜁니다. */
function inspectWav(buffer) {
	assert.equal(buffer.toString('ascii', 0, 4), 'RIFF');
	assert.equal(buffer.readUInt32LE(4), buffer.length - 8, 'RIFF 크기는 파일 길이 - 8');
	assert.equal(buffer.toString('ascii', 8, 12), 'WAVE');
	let pos = 12;
	let fmt = null;
	let dataSize = null;
	const chunks = [];
	while (pos + 8 <= buffer.length) {
		const id = buffer.toString('ascii', pos, pos + 4);
		const size = buffer.readUInt32LE(pos + 4);
		assert.ok(pos + 8 + size <= buffer.length, '청크가 파일 안에 있어야 합니다: ' + id);
		chunks.push({ id, size, start: pos });
		if (id === 'fmt ') {
			fmt = {
				format: buffer.readUInt16LE(pos + 8),
				channels: buffer.readUInt16LE(pos + 10),
				sampleRate: buffer.readUInt32LE(pos + 12),
				byteRate: buffer.readUInt32LE(pos + 16),
				blockAlign: buffer.readUInt16LE(pos + 20),
				bitsPerSample: buffer.readUInt16LE(pos + 22)
			};
		}
		if (id === 'data') dataSize = size;
		pos += 8 + size + (size & 1);
	}
	assert.equal(pos, buffer.length, '모든 바이트가 청크 구조에 포함되어야 합니다');
	return { chunks, fmt, dataSize };
}

test('소리 매핑: 이벤트 → 의미 소리 → 실재 WAV 파일', () => {
	assert.deepEqual(EVENT_SOUNDS, {
		complete: 'done',
		block: 'block',
		approval: 'permission',
		question: 'question',
		error: 'error'
	});
	for (const sound of Object.keys(EVENT_SOUNDS)) assert.ok(SOUND_FILES[EVENT_SOUNDS[sound]], sound);
	assert.equal(SOUND_FILES.default, SOUND_FILES.done);
	assert.deepEqual([...new Set(Object.values(SOUND_FILES))].sort(), BINARY_SOUNDS.map((s) => s + '.wav').sort());
	assert.ok(SEMANTIC_SOUNDS.includes('default'));
	assert.deepEqual(Object.keys(SOUND_URLS).sort(), Object.keys(SOUND_FILES).sort());
	for (const [sound, file] of Object.entries(SOUND_FILES)) assert.equal(SOUND_URLS[sound], '/notify-bell/sounds/' + file);
});

test('WAV 5개: RIFF 청크를 순회해 PCM 형식과 실제 data 크기를 검증', () => {
	for (const name of BINARY_SOUNDS) {
		const file = join(SOUND_DIR, name + '.wav');
		const buffer = readFileSync(file);
		const parsed = inspectWav(buffer);
		assert.ok(parsed.fmt, name + ': fmt 청크');
		assert.equal(parsed.fmt.format, 1, name + ': PCM');
		assert.equal(parsed.fmt.channels, 1, name + ': 모노');
		assert.equal(parsed.fmt.sampleRate, 44100, name + ': 44.1kHz');
		assert.equal(parsed.fmt.bitsPerSample, 16, name + ': 16비트');
		assert.ok(parsed.dataSize !== null && parsed.dataSize > 0, name + ': data 청크');
		assert.equal(parsed.dataSize % parsed.fmt.blockAlign, 0);
		// data 크기에서 실제 길이(초)를 계산합니다. 고정된 44바이트 헤더를 가정하지 않습니다.
		const seconds = parsed.dataSize / parsed.fmt.byteRate;
		assert.ok(seconds > 0 && Number.isFinite(seconds), name + ': 유효한 길이');
	}
	// error.wav는 fmt 앞에 bext 등 여러 청크가 있어 고정 오프셋 파서로는 읽지 못합니다.
	const errorChunks = inspectWav(readFileSync(join(SOUND_DIR, 'error.wav'))).chunks.map((chunk) => chunk.id);
	assert.ok(errorChunks.indexOf('bext') !== -1 && errorChunks.indexOf('bext') < errorChunks.indexOf('fmt '));
	assert.ok(errorChunks.includes('data'));
});

test('WAV 파일 경로와 번들 경로: 기본 wav.directory가 실제 파일 5개를 가리킴', () => {
	assert.equal(BUNDLED_SOUND_DIRECTORY, SOUND_DIR);
	for (const name of BINARY_SOUNDS) {
		const fromBundle = readFileSync(join(BUNDLED_SOUND_DIRECTORY, name + '.wav'));
		const fromShowcase = readFileSync(join(SOUND_DIR, name + '.wav'));
		assert.ok(fromBundle.equals(fromShowcase));
	}
});

test('쇼케이스는 로드 전 시간을 비워 두고 loadedmetadata의 실제 duration을 사용', () => {
	const html = readFileSync(new URL('../sound-showcase/index.html', import.meta.url), 'utf8');
	const app = readFileSync(new URL('../sound-showcase/app.js', import.meta.url), 'utf8');
	const timeSpans = html.match(/<span class="card-time"[^>]*>[^<]*<\/span>/g) ?? [];
	assert.equal(timeSpans.length, 5);
	for (const span of timeSpans) assert.match(span, />\s*<\/span>$/, '초기 시간 문구는 비어 있어야 합니다');
	for (const line of html.split('\n').filter((l) => l.includes('card-meta'))) assert.ok(!/\d+\.\d+s/.test(line), '지난 음원의 시간이 남아 있으면 안 됩니다: ' + line);
	assert.match(app, /loadedmetadata/);
	assert.match(app, /Number\.isFinite\(d\)/);
	assert.match(app, /formatClock\([^)]*duration/);
});