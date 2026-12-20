/**
 * dsh-notify — 완료 턴 판정.
 *
 * 메인 세션의 turn/end(reason.kind === 'completed')가 도착했을 때,
 * 마지막 assistant/message가 비어 있지 않은 텍스트 최종 답변이고
 * 그 뒤에 tool/call이 없을 때만 complete 의미를 돌려줍니다.
 *
 * DSH 0.3.0-rc.4 공개 계약:
 *   - turn/start { turn }, turn/end { turn, reason }
 *   - assistant/message { turn, step, message, stream, usage?, interrupted? }
 *   - tool/call { turn, step, callId, name, arguments }
 *   - user/message는 UserMessage(소스 kind: user | goal | ...)
 *   - 종료 사유: completed, aborted, blocked, error, max-tokens, interrupted, forked
 *
 * completed가 아닌 종료 사유는 complete를 만들지 않습니다. 중단된 assistant
 * 메시지(interrupted: true)도 최종 답변으로 인정하지 않습니다.
 */
export function createTurnTracker(options = {}) {
	/** 기본은 메인 세션(헤더의 delegationDepth가 없거나 0)만. */
	const isMainSession = options.isMainSession ?? ((session) => {
		const header = session?.header;
		const depth = header?.delegationDepth;
		if (depth === undefined) return header?.origin !== 'subagent';
		return Number.isSafeInteger(depth) && depth === 0 && header?.origin !== 'subagent';
	});

	/** 세션별로 보관하는 미종료 턴의 최대 수(종료 이벤트를 놓쳐도 무한히 쌓이지 않게). */
	const maxActiveTurns = Number.isSafeInteger(options.maxActiveTurns) && options.maxActiveTurns > 0
		? options.maxActiveTurns
		: 128;

	/** `${sessionId}:${turn}` → 턴 상태. */
	const turns = new Map();

	/** sessionId → 정리한(또는 종료된) 가장 큰 turn 번호. 늦은 이벤트가 상태를 되살리지 못하게 합니다. */
	const endedTurns = new Map();

	/** sessionId → 현재 열린 turn 번호. turn 필드가 없는 user/message를 귀속시킬 때만 씁니다. */
	const currentTurns = new Map();

	const isValidTurn = (turn) => Number.isSafeInteger(turn) && turn > 0;

	/** 관측 순서를 매기고, 이벤트의 seq/time을 꺼냅니다. */
	let eventOrder = 0;
	const stampEvent = (event) => {
		eventOrder += 1;
		return {
			order: eventOrder,
			seq: Number.isSafeInteger(event?.seq) ? event.seq : null,
			time: typeof event?.time === 'number' && Number.isFinite(event.time) ? event.time : null
		};
	};

	/** a가 b보다 뒤인지(seq 우선, 없으면 관측 순서). */
	const isAfter = (a, b) => {
		if (!a || !b) return false;
		if (a.seq !== null && b.seq !== null && a.seq !== b.seq) return a.seq > b.seq;
		return a.order > b.order;
	};

	const sessionIdOf = (session) => (typeof session?.id === 'string' && session.id.length > 0 ? session.id : 'unknown');

	/** 이미 종료된(또는 정리된) turn인지 확인합니다. */
	const isEndedTurn = (sessionId, turn) => {
		const last = endedTurns.get(sessionId);
		return typeof last === 'number' && turn <= last;
	};

	/** 세션별 활성 턴 수가 한도를 넘으면 가장 오래된 턴 한 개를 정리합니다. */
	const enforcePerSessionLimit = (sessionId) => {
		let count = 0;
		for (const entry of turns.values()) if (entry.sessionId === sessionId) count += 1;
		if (count < maxActiveTurns) return;
		for (const [key, entry] of turns) {
			if (entry.sessionId !== sessionId) continue;
			turns.delete(key);
			if (currentTurns.get(sessionId) === entry.turn) currentTurns.delete(sessionId);
			break;
		}
	};

	/** `${sessionId}:${turn}` 상태를 가져오거나 만듭니다. 이미 끝난 턴이면 null. */
	const ensureTurnEntry = (session, turn) => {
		const sessionId = sessionIdOf(session);
		if (isEndedTurn(sessionId, turn)) return null;
		const key = sessionId + ':' + turn;
		let entry = turns.get(key);
		if (!entry) {
			enforcePerSessionLimit(sessionId);
			entry = {
				sessionId,
				turn,
				startTime: null,
				firstUserMessage: null,
				lastAssistantMessage: null,
				lastToolCall: null
			};
			turns.set(key, entry);
		}
		return { sessionId, key, entry };
	};

	/** 실제 사용자(source.kind === 'user') 텍스트만 뽑습니다. goal 등 자동 소스는 요약하지 않습니다. */
	const extractUserText = (event) => {
		const data = event?.data ?? {};
		if (data.source?.kind !== 'user') return null;
		const text = (Array.isArray(data.content) ? data.content : [])
			.filter((block) => block?.type === 'text' && typeof block.text === 'string')
			.map((block) => block.text)
			.join(' ')
			.replace(/\s+/g, ' ')
			.trim();
		return text.length > 0 ? text : null;
	};

	/** assistant/message의 block 내용과 interrupted 표시를 판정합니다. */
	const describeAssistantMessage = (event) => {
		const message = event?.data?.message ?? {};
		const content = Array.isArray(message.content) ? message.content : [];
		let hasText = false;
		let hasToolCall = false;
		for (const block of content) {
			if (!block || typeof block !== 'object') continue;
			if (block.type === 'text' && typeof block.text === 'string' && block.text.trim().length > 0) hasText = true;
			if (block.type === 'tool-call') hasToolCall = true;
		}
		return { hasText, hasToolCall, interrupted: event?.data?.interrupted === true };
	};

	/** turn/start: 시작 시간을 기록하고 현재 턴으로 표시합니다. */
	const onTurnStart = (session, event) => {
		if (!isMainSession(session)) return;
		const turn = event?.data?.turn;
		if (!isValidTurn(turn)) return;
		const ensured = ensureTurnEntry(session, turn);
		if (!ensured) return;
		if (ensured.entry.startTime === null) ensured.entry.startTime = stampEvent(event).time;
		currentTurns.set(ensured.sessionId, turn);
	};

	/** user/message: 현재 열린 턴의 첫 실제 사용자 입력만 보관합니다. */
	const onUserMessage = (session, event) => {
		if (!isMainSession(session)) return;
		const sessionId = sessionIdOf(session);
		const turn = currentTurns.get(sessionId);
		if (!isValidTurn(turn)) return;
		const entry = turns.get(sessionId + ':' + turn);
		if (!entry || entry.firstUserMessage !== null) return;
		const text = extractUserText(event);
		if (text !== null) entry.firstUserMessage = text;
	};

	/** assistant/message: seq 기준으로 더 새로운 메시지일 때만 마지막 답변을 갱신합니다. */
	const onAssistantMessage = (session, event) => {
		if (!isMainSession(session)) return;
		const turn = event?.data?.turn;
		if (!isValidTurn(turn)) return;
		const ensured = ensureTurnEntry(session, turn);
		if (!ensured) return;
		const stamp = stampEvent(event);
		const next = { ...stamp, ...describeAssistantMessage(event) };
		if (ensured.entry.lastAssistantMessage !== null && !isAfter(next, ensured.entry.lastAssistantMessage)) return;
		ensured.entry.lastAssistantMessage = next;
	};

	/** tool/call: seq 기준으로 더 새로운 도구 호출일 때만 마지막 도구 호출을 갱신합니다. */
	const onToolCall = (session, event) => {
		if (!isMainSession(session)) return;
		const turn = event?.data?.turn;
		if (!isValidTurn(turn)) return;
		const ensured = ensureTurnEntry(session, turn);
		if (!ensured) return;
		const stamp = stampEvent(event);
		if (ensured.entry.lastToolCall !== null && !isAfter(stamp, ensured.entry.lastToolCall)) return;
		ensured.entry.lastToolCall = stamp;
	};

	/**
	 * turn/end: 완료 판정.
	 * 완료 조건: reason.kind === 'completed', 마지막 assistant가 텍스트이고
	 * interrupted가 아니며 tool-call 블록이 없고, 그 assistant 뒤에 tool/call이 없음.
	 */
	const onTurnEnd = (session, event) => {
		if (!event || event.type !== 'turn/end') return null;
		if (!isMainSession(session)) return null;
		const data = event?.data ?? {};
		const turn = data.turn;
		if (!isValidTurn(turn)) return null;
		const sessionId = sessionIdOf(session);
		const key = sessionId + ':' + turn;
		const entry = turns.get(key);
		const lastEnded = endedTurns.get(sessionId);
		const alreadyEnded = typeof lastEnded === 'number' && turn <= lastEnded;
		if (!alreadyEnded) endedTurns.set(sessionId, turn);
		if (currentTurns.get(sessionId) === turn) currentTurns.delete(sessionId);
		turns.delete(key);
		if (alreadyEnded) return null;
		if (data.reason?.kind !== 'completed') return null;
		if (!entry) return null;
		const lastAssistant = entry.lastAssistantMessage;
		const finalAssistantIsText = lastAssistant !== null
			&& lastAssistant.hasText === true
			&& lastAssistant.hasToolCall !== true
			&& lastAssistant.interrupted !== true;
		const noToolCallAfterFinalAssistant = lastAssistant !== null
			&& (entry.lastToolCall === null || isAfter(lastAssistant, entry.lastToolCall));
		if (!finalAssistantIsText || !noToolCallAfterFinalAssistant) return null;
		const endTime = typeof event.time === 'number' && Number.isFinite(event.time) ? event.time : null;
		const durationMs = entry.startTime !== null && endTime !== null
			? Math.max(0, endTime - entry.startTime)
			: null;
		return {
			kind: 'complete',
			sessionId,
			turn,
			/** ms; null이면 시작 시각을 모름. */
			durationMs,
			/** 첫 실제 사용자 메시지 요약. 없으면 null. */
			summary: entry.firstUserMessage ?? null
		};
	};

	/** session/disposed: 이 세션의 모든 턴 상태를 정리합니다. */
	const onSessionDisposed = (session) => {
		const sessionId = session?.id;
		if (typeof sessionId !== 'string' || sessionId.length === 0) return;
		currentTurns.delete(sessionId);
		endedTurns.delete(sessionId);
		for (const [key, entry] of turns) if (entry.sessionId === sessionId) turns.delete(key);
	};

	return { onTurnStart, onUserMessage, onAssistantMessage, onToolCall, onTurnEnd, onSessionDisposed };
}
