/**
 * dsh-notify — 세션 계층 통합 테스트 (실제 Cordis Context + DSH SessionStore, rc4 공개 API).
 *
 * src/test.js의 mock ctx와 달리 여기서는 @deepseek-ai/dsh-session-store의
 * 실제 Session.append()로 이벤트를 만듭니다. seq와 time은 Session이 만들고,
 * Cordis의 session/event로 플러그인에 전달됩니다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Context } from '@deepseek-ai/cordis';
import SessionStore from '@deepseek-ai/dsh-session-store';
import PersistedSessionDataService from '@deepseek-ai/dsh-session-data-persisted';
import { buildSessionHeader } from '@deepseek-ai/dsh-session';
import { apply } from './index.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 실제 Cordis root에 SessionData → SessionStore → notify-bell을 차례로 올리고, 출력과 세션 이벤트를 기록합니다. */
function boot(options = {}) {
	const dir = mkdtempSync(join(tmpdir(), 'notify-bell-session-layer-'));
	const file = join(dir, 'config.json');
	writeFileSync(file, JSON.stringify({
		enabled: true,
		// 이 테스트는 BEL 재생을 관측합니다. 기본 음원(wav)과 분리해 명시적으로 BEL을 고릅니다.
		playback: 'backend',
		soundPack: 'default',
		// 테스트 이벤트는 밀리초 단위로 끝나므로 임계값을 작게 잡습니다.
		minDuration: options.minDuration ?? 0.001,
		bell: { gapMs: 1, permissionGapMs: 1 }
	}));
	const writes = [];
	/** 실제로 전달된 session/event의 최소 기록: 세션 id, 종류, seq, time만 남깁니다. */
	const observed = [];
	const detachers = [];
	const root = new Context();
	const plugin = {
		name: 'notify-bell-session-layer',
		inject: [],
		apply(ctx, config) {
			ctx.on('session/event', (session, event) => {
				observed.push({ sessionId: session.id, type: event.type, seq: event.seq, time: event.time });
			});
			apply(ctx, config, {
				configPath: file,
				write: (chunk) => writes.push(String(chunk)),
				isTTY: () => true,
				warn: () => {}
			});
		}
	};
	return {
		dir,
		file,
		writes,
		observed,
		root,
		/** rc4 서비스 세 개를 순서대로 초기화합니다. */
		async start() {
			await root.plugin(PersistedSessionDataService);
			await root.plugin(SessionStore);
			await root.plugin(plugin);
			for (const member of ['sessionData']) {
				if (!root[member]) throw new Error('rc4 ' + member + ' 서비스가 없습니다');
			}
			assert.equal(typeof root.sessionData.create, 'function');
			assert.equal(typeof root.sessions.prepare, 'function');
			assert.equal(typeof root.sessions.enter, 'function');
			assert.equal(typeof root.sessions.announce, 'function');
			return root;
		},
		/** rc4 공개 계약으로 새 세션을 만들고 공개한 뒤 반환합니다. */
		async createSession(id, overrides = {}) {
			const header = { ...buildSessionHeader(id), ...overrides };
			const data = await root.sessionData.create(header);
			const session = root.sessions.prepare(data, { mode: 'create' });
			await data.flush();
			const detach = await root.sessions.enter(session);
			await root.sessions.announce(session);
			if (typeof detach === 'function') detachers.push(detach);
			return session;
		},
		/** 이번 테스트에서 연 세션을 공개 해제한 뒤 root fiber를 정리합니다. */
		async stop() {
			try {
				for (const detach of detachers.splice(0).reverse()) {
					try { detach(); } catch { /* 이미 정리된 세션 */ }
				}
				await root.fiber.dispose();
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		}
	};
}

/** 세션의 실제 이벤트가 전달되었는지, seq가 증가하고 time이 유한한 숫자인지 확인합니다. */
function assertDelivered(harness, sessionId, requiredTypes) {
	const list = harness.observed.filter((entry) => entry.sessionId === sessionId);
	for (const type of requiredTypes) {
		assert.ok(list.some((entry) => entry.type === type), sessionId + '에 ' + type + ' 이벤트가 전달되지 않았습니다');
	}
	for (let i = 1; i < list.length; i++) {
		assert.ok(list[i].seq > list[i - 1].seq, 'session/event seq가 증가해야 합니다: ' + JSON.stringify(list[i - 1]) + ' → ' + JSON.stringify(list[i]));
	}
	for (const entry of list) {
		assert.ok(Number.isFinite(entry.time), 'session/event time이 유한한 숫자여야 합니다: ' + JSON.stringify(entry));
	}
	return list;
}

/** DSH 실제 user/message: turn/start 뒤에 append하는 message 본체입니다(이벤트 자체에는 turn 필드가 없음). */
function appendUserMessage(session, text, id = 'm-user') {
	return session.append('user/message', {
		id,
		role: 'user',
		source: { kind: 'user' },
		content: [{ type: 'text', text }]
	}, { surfaceOp: 'append' });
}

/** DSH 실제 goal-round user/message: 자동 이어 가기 턴에는 사람의 user source가 없습니다. */
function appendGoalMessage(session, text, id = 'm-goal') {
	return session.append('user/message', {
		id,
		role: 'user',
		source: { kind: 'goal', goalId: 'goal-session-layer', revision: 1, round: 1 },
		content: [{ type: 'text', text }]
	}, { surfaceOp: 'append' });
}

/** 실제 DSH 최종 답변: rc4에서는 assistant/message가 stream을 함께 가집니다. */
function appendFinalAssistantText(session, turn, text, step = 1) {
	return session.append('assistant/message', {
		turn,
		step,
		message: {
			id: 'a-' + turn + '-' + step,
			role: 'assistant',
			source: { kind: 'model', provider: 'mock', model: 'mock' },
			content: [{ type: 'text', text }]
		},
		stream: [{ type: 'text-chunks', time0: Date.now(), index: 0, dt: [], texts: [text] }]
	}, { surfaceOp: 'append' });
}

/** 도구 호출만 있는 assistant 메시지 + 실제 tool/call + tool/result. */
function appendToolOnlyStep(session, turn, callId = 'call-finish', step = 1) {
	session.append('assistant/message', {
		turn,
		step,
		message: {
			id: 'a-tool-' + turn + '-' + step,
			role: 'assistant',
			source: { kind: 'model', provider: 'mock', model: 'mock' },
			content: [{ type: 'tool-call', id: callId, name: 'finish_tool', arguments: '{}' }]
		},
		stream: []
	}, { surfaceOp: 'append' });
	const call = session.append('tool/call', {
		turn,
		step,
		callId,
		name: 'finish_tool',
		arguments: '{}'
	});
	session.append('tool/result', {
		turn,
		step,
		message: {
			id: 'r-' + callId,
			role: 'user',
			source: { kind: 'tool', callId },
			content: [{
				type: 'tool-result',
				toolCallId: callId,
				content: [{ type: 'text', text: 'ok' }]
			}]
		}
	}, { surfaceOp: 'append', sourceEventSeqs: [call.seq] });
}

test('세션 계층: 실제 사용자 입력 + 최종 assistant 텍스트 → 완료 기록 + done BEL', async () => {
	const harness = boot();
	try {
		await harness.start();
		const session = await harness.createSession('session-main-user');
		session.append('turn/start', { turn: 1 });
		appendUserMessage(session, '진행 표시줄 끊김을 고쳐 주세요');
		appendFinalAssistantText(session, 1, '수정했고, 이것이 최종 답변입니다');
		await sleep(5);
		session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

		assertDelivered(harness, 'session-main-user', ['turn/start', 'user/message', 'assistant/message', 'turn/end']);
		const logs = harness.writes.filter((chunk) => chunk.startsWith('[notify-bell]'));
		const bels = harness.writes.filter((chunk) => chunk === '\x07');
		assert.equal(logs.length, 1, JSON.stringify(harness.writes));
		assert.match(logs[0], /✓ 완료/);
		assert.match(logs[0], /진행 표시줄 끊김을 고쳐 주세요/);
		assert.equal(bels.length, 1, JSON.stringify(harness.writes));
	} finally {
		await harness.stop();
	}
});

test('세션 계층: 사용자 입력과 최종 답변이 없는 no-op 완료 → 완전히 조용함', async () => {
	const harness = boot();
	try {
		await harness.start();
		const session = await harness.createSession('session-main-noop');
		session.append('turn/start', { turn: 1 });
		await sleep(5);
		session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

		assertDelivered(harness, 'session-main-noop', ['turn/start', 'turn/end']);
		assert.equal(harness.writes.length, 0, JSON.stringify(harness.writes));
	} finally {
		await harness.stop();
	}
});

test('세션 계층: 사용자 입력 뒤 도구 호출만 있는 concludesTurn → 완료 기록 없음', async () => {
	const harness = boot();
	try {
		await harness.start();
		const session = await harness.createSession('session-main-tool-only');
		session.append('turn/start', { turn: 1 });
		appendUserMessage(session, '마무리 도구를 실행해 주세요');
		appendToolOnlyStep(session, 1);
		await sleep(5);
		session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

		assertDelivered(harness, 'session-main-tool-only', ['turn/start', 'assistant/message', 'tool/call', 'turn/end']);
		assert.equal(harness.writes.length, 0, JSON.stringify(harness.writes));
	} finally {
		await harness.stop();
	}
});

test('세션 계층: 사람 입력이 없는 goal 자동 턴에도 최종 텍스트가 있으면 알림', async () => {
	const harness = boot();
	try {
		await harness.start();
		const session = await harness.createSession('session-main-goal');
		session.append('turn/start', { turn: 1 });
		appendGoalMessage(session, '목표를 계속 진행해 주세요');
		appendFinalAssistantText(session, 1, '목표 작업을 마쳤습니다');
		await sleep(5);
		session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

		assertDelivered(harness, 'session-main-goal', ['turn/start', 'user/message', 'assistant/message', 'turn/end']);
		const logs = harness.writes.filter((chunk) => chunk.startsWith('[notify-bell]'));
		const bels = harness.writes.filter((chunk) => chunk === '\x07');
		assert.equal(logs.length, 1, JSON.stringify(harness.writes));
		assert.match(logs[0], /✓ 완료/);
		assert.equal(bels.length, 1, JSON.stringify(harness.writes));
	} finally {
		await harness.stop();
	}
});

test('세션 계층: 하위 에이전트 세션은 사용자 입력과 최종 텍스트가 있어도 조용함', async () => {
	const harness = boot();
	try {
		await harness.start();
		const session = await harness.createSession('session-sub', { delegationDepth: 1, origin: 'subagent' });
		assert.equal(session.header.delegationDepth, 1);
		assert.equal(session.header.origin, 'subagent');
		session.append('turn/start', { turn: 1 });
		appendUserMessage(session, '하위 에이전트 작업');
		appendFinalAssistantText(session, 1, '하위 에이전트의 최종 답변');
		await sleep(5);
		session.append('turn/end', { turn: 1, reason: { kind: 'completed' } });

		assertDelivered(harness, 'session-sub', ['turn/start', 'user/message', 'assistant/message', 'turn/end']);
		assert.equal(harness.writes.length, 0, JSON.stringify(harness.writes));
	} finally {
		await harness.stop();
	}
});