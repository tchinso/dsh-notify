/**
 * dsh-notify — DSH 이벤트 → 알림 의미 정규화.
 *
 * 기준 계약은 DSH 0.3.0-rc.4 공개 소스에서 확인한 형태뿐입니다.
 * 알려지지 않은 이벤트 종류나 문자열이 비슷한 이름은 추측해 분류하지 않습니다.
 *
 *   - goal/changed { agent, change } → change.operation === 'block'만 알림
 *   - session/event approval/asked → approval (approval/decided는 조용)
 *   - session/event tool/call name === 'ask_user_question' → question
 *   - agent/error { agent, turn, step, error } → error
 *
 * 이 모듈은 분류와 중복 제거 키 생성만 하며 출력/재생은 하지 않습니다.
 */
import { EVENT_SOUNDS } from './sounds.js';
export { EVENT_SOUNDS };

/** 알림을 만드는 goal 변경 동작. */
export const NOTIFY_OPERATIONS = ['block'];

const nonEmptyString = (value) => (typeof value === 'string' && value.length > 0 ? value : null);
const isSafeSeq = (value) => Number.isSafeInteger(value) && value >= 0;
const isPlainObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** 중복 제거 키: 이벤트 종류 + 세션 + 확인된 식별자. 식별자가 없으면 null. */
function identityKey(kind, sessionId, field, value) {
	if (value === null || value === undefined) return null;
	return kind + ':' + JSON.stringify([sessionId ?? null, field, value]);
}

/** 식별자가 없을 때 실제 이벤트 seq로 대체한 키. seq도 없으면 null. */
function seqKey(kind, sessionId, seq) {
	return isSafeSeq(seq) ? kind + ':' + JSON.stringify([sessionId ?? null, 'seq', seq]) : null;
}

/**
 * goal/changed의 change를 분류합니다. operation === 'block'만 알림입니다.
 * DSH rc4의 goal/changed payload는 { agent, change }이며 agent.id는 SessionId입니다.
 * context는 { agentId?, sessionId?, seq? } 형태의 보조 정보입니다.
 * @returns 알림 분류 객체 또는 null
 */
export function classifyGoalChange(change, context = {}) {
	if (!isPlainObject(change) || !NOTIFY_OPERATIONS.includes(change.operation)) return null;
	const goal = isPlainObject(change.goal) ? change.goal : null;
	const ref = isPlainObject(change.ref) ? change.ref : null;
	const sessionId = nonEmptyString(context?.sessionId) ?? nonEmptyString(context?.agentId) ?? null;
	const id = nonEmptyString(ref?.id);
	const revision = Number.isFinite(ref?.revision) ? ref.revision : null;
	let dedupeKey = null;
	if (id !== null && revision !== null) dedupeKey = 'block:' + JSON.stringify([sessionId, id, revision]);
	else dedupeKey = seqKey('block', sessionId, context?.seq ?? change?.seq);
	return {
		kind: 'block',
		sound: EVENT_SOUNDS.block,
		sessionId,
		ref,
		goal,
		objective: typeof goal?.objective === 'string' ? goal.objective : null,
		createdAt: Number.isFinite(goal?.createdAt) ? goal.createdAt : null,
		// 같은 goal revision의 block은 한 번만. revision이 바뀌면 새 이벤트입니다.
		dedupeKey
	};
}

/**
 * session/event의 approval/asked를 분류합니다.
 * rc4 data: { id, toolName, callId?, reason? }. approval/decided는 null입니다.
 */
export function classifyApproval(session, event) {
	if (!isPlainObject(event) || event.type !== 'approval/asked') return null;
	const data = isPlainObject(event.data) ? event.data : {};
	const sessionId = nonEmptyString(session?.id) ?? null;
	const id = nonEmptyString(data.id);
	const callId = nonEmptyString(data.callId);
	const seq = isSafeSeq(event.seq) ? event.seq : null;
	let dedupeKey = identityKey('approval', sessionId, 'id', id);
	if (dedupeKey === null) dedupeKey = seqKey('approval', sessionId, seq);
	return {
		kind: 'approval',
		sound: EVENT_SOUNDS.approval,
		sessionId,
		approvalId: id,
		callId,
		toolName: nonEmptyString(data.toolName) ?? '(알 수 없는 도구)',
		reason: nonEmptyString(data.reason) ?? null,
		dedupeKey
	};
}

/**
 * session/event의 tool/call 중 ask_user_question 호출을 질문 알림으로 분류합니다.
 * arguments는 rc4처럼 JSON 문자열이지만, 이미 파싱된 객체·null·손상된 문자열도
 * 안전하게 다룹니다. 손상되어도 확인된 질문 호출 자체는 알립니다.
 */
export function classifyQuestion(session, event) {
	if (!isPlainObject(event) || event.type !== 'tool/call') return null;
	const data = isPlainObject(event.data) ? event.data : {};
	if (data.name !== 'ask_user_question') return null;
	let args = {};
	if (typeof data.arguments === 'string') {
		try {
			const parsed = JSON.parse(data.arguments);
			if (isPlainObject(parsed)) args = parsed;
		} catch {
			args = {};
		}
	} else if (isPlainObject(data.arguments)) {
		args = data.arguments;
	}
	const questions = Array.isArray(args.questions) ? args.questions : [];
	const first = isPlainObject(questions[0]) ? questions[0] : {};
	const sessionId = nonEmptyString(session?.id) ?? null;
	const callId = nonEmptyString(data.callId);
	let dedupeKey = identityKey('question', sessionId, 'call', callId);
	if (dedupeKey === null) dedupeKey = seqKey('question', sessionId, event.seq);
	return {
		kind: 'question',
		sound: EVENT_SOUNDS.question,
		sessionId,
		callId,
		questionText: nonEmptyString(first.question) ?? null,
		optionsCount: Array.isArray(first.options) ? first.options.length : 0,
		questionCount: questions.length,
		dedupeKey
	};
}

/** 오류 메시지 문자열을 안전하게 꺼냅니다. */
function errorMessage(error) {
	if (error instanceof Error) return error.message;
	if (typeof error === 'string') return error;
	if (isPlainObject(error) && typeof error.message === 'string') return error.message;
	return String(error);
}

/**
 * agent/error payload { agent, turn, step, error }를 분류합니다.
 * sessionId는 agent.id(SessionId)를 우선하고, 없을 때만 agent.session.id를 씁니다.
 * 중복 제거는 (세션, 턴, 단계)를 우선하고 확인 가능한 seq가 있으면 보조로 씁니다.
 */
export function classifyAgentError(payload) {
	if (!isPlainObject(payload)) return null;
	const agent = isPlainObject(payload.agent) ? payload.agent : null;
	const sessionId = nonEmptyString(agent?.id) ?? nonEmptyString(agent?.session?.id) ?? null;
	const turn = Number.isSafeInteger(payload.turn) ? payload.turn : null;
	const step = Number.isSafeInteger(payload.step) ? payload.step : null;
	let dedupeKey = null;
	if (sessionId !== null && turn !== null && step !== null) {
		dedupeKey = 'error:' + JSON.stringify([sessionId, turn, step]);
	} else {
		dedupeKey = seqKey('error', sessionId, payload.seq);
	}
	return {
		kind: 'error',
		sound: EVENT_SOUNDS.error,
		sessionId,
		agentId: nonEmptyString(agent?.id) ?? null,
		turn,
		step,
		message: errorMessage(payload.error),
		dedupeKey
	};
}
