/**
 * dsh-notify — SSE 허브.
 *
 * DSH Web 클라이언트와의 Server-Sent Events 연결을 관리합니다.
 * 이벤트를 분류하지 않고, 이미 분류된 소리와 설정 상태만 전송합니다.
 *
 * 프로토콜:
 *   - 연결 시 `event: ready` — enabled / playback / soundPack / version 스냅샷
 *   - 설정 변경 시 `event: state` — { enabled, playback }
 *   - 알림 시 `event: notify` — { sound }
 *   - 하트비트 — SSE 주석 프레임
 *
 * 연결 수는 기본 8개로 제한합니다. 마지막 연결이 사라지면 하트비트를 멈추고,
 * 쓰기 오류·종료·오래 지속되는 역압이 감지된 연결만 정리합니다. 브라우저의
 * EventSource는 스스로 재연결하며, 과거 알림은 다시 보내지 않습니다.
 */
export function createSseHub(options = {}) {
	const heartbeatMs = options.heartbeatMs ?? 15_000;
	const maxConnections = Number.isSafeInteger(options.maxConnections) && options.maxConnections > 0
		? options.maxConnections
		: 8;
	const backpressureMs = Number.isFinite(options.backpressureMs) && options.backpressureMs > 0
		? options.backpressureMs
		: 30_000;
	const maxBufferedBytes = Number.isSafeInteger(options.maxBufferedBytes) && options.maxBufferedBytes > 0
		? options.maxBufferedBytes
		: 1_048_576;

	const connections = new Set();
	/** res → { bytes, timer } (drain을 기다리는 동안 쌓인 양·장시간 역압 타이머). */
	const blocked = new Map();
	let timer = null;
	let disposed = false;

	const stopHeartbeatIfIdle = () => {
		if (connections.size > 0) return;
		if (timer !== null) {
			clearInterval(timer);
			timer = null;
		}
	};

	const clearBlocked = (res) => {
		const entry = blocked.get(res);
		if (!entry) return;
		if (entry.timer !== null) clearTimeout(entry.timer);
		blocked.delete(res);
	};

	const remove = (res) => {
		clearBlocked(res);
		connections.delete(res);
		stopHeartbeatIfIdle();
	};

	/** 한 프레임을 씁니다. 쓰기 실패·종료·장기 역압이면 그 연결만 정리합니다. */
	const writeFrame = (res, text) => {
		if (!connections.has(res)) return;
		if (res.destroyed === true || res.writableEnded === true) {
			remove(res);
			return;
		}
		let ok;
		try {
			ok = res.write(text);
		} catch {
			remove(res);
			return;
		}
		if (ok === false) {
			let entry = blocked.get(res);
			if (!entry) {
				entry = { bytes: 0, timer: null };
				entry.timer = setTimeout(() => {
					if (!blocked.has(res)) return;
					const target = res;
					remove(target);
					try { target.destroy?.(); } catch { /* 무시 */ }
				}, backpressureMs);
				entry.timer?.unref?.();
				blocked.set(res, entry);
			}
			entry.bytes += Buffer.byteLength(text);
			if (entry.bytes > maxBufferedBytes) {
				remove(res);
				try { res.destroy?.(); } catch { /* 무시 */ }
			}
		} else if (blocked.has(res)) {
			// drain 전에 다시 true가 왔다면 더 이상 막힌 상태가 아닙니다.
			clearBlocked(res);
		}
	};

	/** 모든 연결에 지정한 event 프레임을 보냅니다. */
	const send = (event, data) => {
		if (disposed) return;
		let text;
		try {
			text = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
		} catch {
			return;
		}
		for (const res of [...connections]) writeFrame(res, text);
	};

	/** 기존 알림 브로드캐스트: event: notify, data는 전달받은 JSON 값 그대로. */
	const broadcast = (data) => send('notify', data);

	/** 설정 상태 브로드캐스트: event: state, data는 { enabled, playback }. */
	const broadcastState = (state) => send('state', { enabled: state.enabled, playback: state.playback });

	/** 연결 하나를 받습니다: 응답 헤더 + ready 프레임 + 등록. */
	const attach = (req, res, ready = {}) => {
		if (disposed) {
			try { res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-cache' }); res.end('sse hub disposed'); } catch { /* 무시 */ }
			return;
		}
		if (connections.size >= maxConnections) {
			res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-cache' });
			res.end('too many sse connections');
			return;
		}
		try {
			res.writeHead(200, {
				'content-type': 'text/event-stream',
				'cache-control': 'no-cache',
				connection: 'keep-alive',
				'x-accel-buffering': 'no'
			});
			res.write('event: ready\ndata: ' + JSON.stringify(ready) + '\n\n');
		} catch {
			return;
		}
		if (res.destroyed === true) return;
		connections.add(res);
		const onGone = () => remove(res);
		try {
			res.on('close', onGone);
			res.on('error', onGone);
			res.on('drain', () => clearBlocked(res));
		} catch {
			remove(res);
			return;
		}
	};

	/** 하트비트 시작(멱등). 연결이 없으면 시작하지 않습니다. */
	const start = () => {
		if (disposed || timer !== null || heartbeatMs <= 0 || connections.size === 0) return;
		timer = setInterval(() => {
			const frame = ': hb ' + Date.now() + '\n\n';
			for (const res of [...connections]) writeFrame(res, frame);
		}, heartbeatMs);
		timer?.unref?.();
	};

	/** 플러그인 언로드/HMR: 모든 타이머와 연결을 정리합니다. */
	const dispose = () => {
		disposed = true;
		if (timer !== null) {
			clearInterval(timer);
			timer = null;
		}
		for (const entry of blocked.values()) if (entry.timer !== null) clearTimeout(entry.timer);
		blocked.clear();
		for (const res of [...connections]) {
			try { res.end(); } catch { /* 이미 닫힌 연결 */ }
		}
		connections.clear();
	};

	return {
		broadcast,
		broadcastState,
		attach,
		start,
		dispose,
		get connectionCount() {
			return connections.size;
		}
	};
}
