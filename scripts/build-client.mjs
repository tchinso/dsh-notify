#!/usr/bin/env node
/**
 * dsh-notify — Web 클라이언트 생성기.
 *
 * src/client.template.js의 명시적인 생성 구간에
 *   1) src/sounds.js의 순수 음원 데이터
 *   2) src/browser-audio.js의 createBrowserAudio 구현
 * 을 채워 src/client.js를 만듭니다.
 *
 * 사용법:
 *   node scripts/build-client.mjs            생성
 *   node scripts/build-client.mjs --check    메모리에서 다시 만들어 현재 파일과 비교
 *
 * 설치 시에는 실행하지 않습니다. 생성된 src/client.js를 커밋합니다.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { EVENT_SOUNDS, SOUND_FILES, SEMANTIC_SOUNDS, SOUND_URLS } from '../src/sounds.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const templatePath = path.join(root, 'src', 'client.template.js');
const audioPath = path.join(root, 'src', 'browser-audio.js');
const clientPath = path.join(root, 'src', 'client.js');
const checkOnly = process.argv.includes('--check');

const normalize = (text) => text.replace(/\r\n?/g, '\n');

/** `// >>> dsh-notify:<name>-start` ~ `// <<< dsh-notify:<name>-end` 사이의 내용을 읽습니다. */
function readRegion(text, name, where) {
	const lines = text.split('\n');
	const startToken = '// >>> dsh-notify:' + name + '-start';
	const endToken = '// <<< dsh-notify:' + name + '-end';
	const starts = lines.map((line, i) => (line.trim() === startToken ? i : -1)).filter((i) => i !== -1);
	const ends = lines.map((line, i) => (line.trim() === endToken ? i : -1)).filter((i) => i !== -1);
	if (starts.length !== 1 || ends.length !== 1 || ends[0] <= starts[0]) {
		throw new Error(where + '에서 ' + name + ' 생성 구간 표시를 정확히 하나 찾을 수 없습니다');
	}
	return { lines, start: starts[0], end: ends[0], content: lines.slice(starts[0] + 1, ends[0]).join('\n') };
}

/** 템플릿의 생성 구간 사이 내용을 block으로 바꿉니다. */
function replaceRegion(text, name, block) {
	const region = readRegion(text, name, 'src/client.template.js');
	const indent = region.lines[region.start].slice(0, region.lines[region.start].indexOf('//'));
	const indented = block.split('\n').map((line) => (line.length > 0 ? indent + line : line)).join('\n');
	return [
		...region.lines.slice(0, region.start + 1),
		indented,
		...region.lines.slice(region.end)
	].join('\n');
}

/** src/sounds.js 데이터를 클라이언트 factory 안의 변수로 직렬화합니다. */
function soundsBlock() {
	const value = (v) => JSON.stringify(v);
	return [
		'// 이 구간은 src/sounds.js에서 scripts/build-client.mjs가 생성했습니다. 직접 고치지 마세요.',
		'var EVENT_SOUNDS = Object.freeze(' + value(EVENT_SOUNDS) + ');',
		'var SOUND_FILES = Object.freeze(' + value(SOUND_FILES) + ');',
		'var SEMANTIC_SOUNDS = Object.freeze(' + value(SEMANTIC_SOUNDS) + ');',
		'var SOUND_URLS = Object.freeze(' + value(SOUND_URLS) + ');',
		'exports.SOUND_URLS = SOUND_URLS;'
	].join('\n');
}

async function buildClient() {
	const template = normalize(await readFile(templatePath, 'utf8'));
	const audioSource = normalize(await readFile(audioPath, 'utf8'));
	const player = readRegion(audioSource, 'player', 'src/browser-audio.js').content.trim();
	if (player.length === 0) throw new Error('src/browser-audio.js의 플레이어 구현이 비어 있습니다');
	let out = replaceRegion(template, 'sounds', soundsBlock());
	out = replaceRegion(out, 'player', player);
	if (!out.endsWith('\n')) out += '\n';
	return out;
}

const generated = await buildClient();
if (checkOnly) {
	let actual = '';
	try {
		actual = normalize(await readFile(clientPath, 'utf8'));
	} catch (error) {
		console.error('[build-client] src/client.js를 읽지 못했습니다: ' + error.message);
		process.exit(1);
	}
	if (actual !== generated) {
		console.error('[build-client] src/client.js가 템플릿·원본과 다릅니다. npm run build:client를 실행하세요.');
		process.exit(1);
	}
	console.log('[build-client] src/client.js가 템플릿·원본과 일치합니다.');
} else {
	await writeFile(clientPath, generated, 'utf8');
	console.log('[build-client] src/client.js를 생성했습니다 (' + generated.length + '자).');
}
