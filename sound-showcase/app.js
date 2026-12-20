/* DSH Notify — 음원 미리 듣기 페이지 동작.
 * - 소리 카드마다 재생/일시정지, 진행 표시, 개별 볼륨을 제공합니다.
 * - 시연 버튼은 플러그인이 포함한 것과 같은 로컬 WAV 파일을 재생합니다.
 * - 테마 전환: 시스템(기본) / 라이트 / 다크. 선택은 localStorage에 저장합니다.
 * 자동 재생, CDN, 브라우저 Notification API는 사용하지 않습니다. */

(function () {
	"use strict";

	/* ---------- 문구 ---------- */
	var I18N = {
		themeLabel: { system: "테마: 시스템", light: "테마: 라이트", dark: "테마: 다크" },
		play: "재생",
		pause: "일시정지",
		loadError: "소리를 불러오지 못했습니다.",
		status: {
			done: "작업 완료",
			permission: "승인 필요",
			question: "질문에 답해 주세요",
			block: "목표 차단됨",
			error: "에이전트 오류"
		},
		event: {
			done: "완료",
			permission: "승인",
			question: "질문",
			block: "차단",
			error: "오류"
		}
	};

	/** 시연 버튼 옆에 표시할 상태 문구. */
	var DEMO_STATUS = I18N.status;

	/** 접근성 라벨에 사용할 이벤트 이름. */
	var EVENT_NAMES = I18N.event;

	/** 소리 하나의 실제 길이를 사람이 읽기 좋은 형태로 보여 줍니다. */
	function formatTime(seconds) {
		return Number.isFinite(seconds) && seconds > 0 ? seconds.toFixed(1) + "초" : "";
	}

	function formatClock(elapsed, duration) {
		var total = formatTime(duration);
		if (!total) return "";
		return elapsed.toFixed(1) + " / " + total;
	}

	/* ---------- 테마 ---------- */
	var THEME_KEY = "dsh-notify-theme";
	var THEMES = ["system", "light", "dark"];

	function applyTheme(theme) {
		document.documentElement.setAttribute("data-theme", theme);
		var label = document.querySelector(".theme-label");
		if (label) label.textContent = I18N.themeLabel[theme] || theme;
		var toggle = document.getElementById("theme-toggle");
		if (toggle) toggle.setAttribute("aria-label", "색 테마 바꾸기: 시스템, 라이트, 다크 — 현재 " + (I18N.themeLabel[theme] || theme));
	}

	function currentTheme() {
		var saved = null;
		try {
			saved = localStorage.getItem(THEME_KEY);
		} catch (e) {
			/* localStorage를 쓸 수 없으면 시스템 기본값을 유지합니다. */
		}
		return THEMES.indexOf(saved) !== -1 ? saved : "system";
	}

	var themeToggle = document.getElementById("theme-toggle");
	if (themeToggle) {
		applyTheme(currentTheme());
		themeToggle.addEventListener("click", function () {
			var next = THEMES[(THEMES.indexOf(currentTheme()) + 1) % THEMES.length];
			try {
				localStorage.setItem(THEME_KEY, next);
			} catch (e) {
				/* 저장에 실패해도 테마 전환은 계속합니다. */
			}
			applyTheme(next);
		});
	}

	/* ---------- 소리별 오디오 ---------- */
	var audios = {};
	var playing = {};

	function audioFor(sound) {
		if (!audios[sound]) {
			var el = document.querySelector('audio[data-audio="' + sound + '"]');
			audios[sound] = el;
			if (el) {
				el.addEventListener("ended", function () { setPlayState(sound, false); });
				el.addEventListener("pause", function () { setPlayState(sound, false); });
				el.addEventListener("error", function () {
					var status = document.getElementById("demo-status");
					if (status) status.textContent = I18N.loadError;
					setPlayState(sound, false);
				});
			}
		}
		return audios[sound];
	}

	function playLabel(sound, isPlaying) {
		return (isPlaying ? I18N.pause : I18N.play) + " — " + EVENT_NAMES[sound] + " 소리";
	}

	function setPlayState(sound, isPlaying) {
		playing[sound] = isPlaying;
		// 렌더 루프와 재생 상태를 묶습니다. 재생 → 시작, 일시정지/종료 → 중지.
		if (isPlaying) startProgressLoop(sound);
		else stopProgressLoop(sound);
		var btn = document.querySelector('.play-btn[data-play="' + sound + '"]');
		if (!btn) return;
		btn.classList.toggle("playing", isPlaying);
		btn.querySelector(".play-text").textContent = isPlaying ? I18N.pause : I18N.play;
		btn.setAttribute("aria-label", playLabel(sound, isPlaying));
	}

	function playSound(sound) {
		var el = audioFor(sound);
		if (!el) return;
		// 한 번에 한 소리만 재생합니다. 다른 소리가 울리고 있으면 먼저 멈춥니다.
		Object.keys(playing).forEach(function (key) {
			if (playing[key] && key !== sound) {
				var other = audioFor(key);
				if (other) { other.pause(); other.currentTime = 0; }
			}
		});
		if (el.paused) {
			el.currentTime = 0;
			el.play().catch(function () {
				/* 자동 재생 차단 또는 디코딩 실패: 상태를 되돌립니다. */
				setPlayState(sound, false);
			});
			setPlayState(sound, true);
		} else {
			el.pause();
			el.currentTime = 0;
			setPlayState(sound, false);
		}
	}

	/* ---------- 재생 버튼 ---------- */
	document.querySelectorAll(".play-btn").forEach(function (btn) {
		btn.addEventListener("click", function () {
			playSound(btn.getAttribute("data-play"));
		});
	});

	/* ---------- 진행 표시 (requestAnimationFrame 기반)
	 * 시각적 진행 바는 매 프레임 transform(scaleX)로 부드럽게 갱신합니다.
	 * 시간 문구와 aria-valuenow는 timeupdate에서 더 낮은 빈도로 갱신합니다.
	 * 실제 길이를 알기 전에는 시간 문구를 비워 둡니다. */
	var rafIds = {};   // sound -> requestAnimationFrame id (오디오마다 하나만)
	var fillEls = {};  // sound -> .progress-fill 요소

	function startProgressLoop(sound) {
		if (rafIds[sound] != null) return; // 중복 루프를 만들지 않습니다.
		var el = audioFor(sound);
		var fill = fillEls[sound];
		if (!el || !fill) return;
		var tick = function () {
			var d = el.duration;
			if (Number.isFinite(d) && d > 0) {
				var pct = el.currentTime / d;
				if (pct > 1) pct = 1;
				fill.style.transform = "scaleX(" + pct + ")";
			}
			rafIds[sound] = requestAnimationFrame(tick);
		};
		rafIds[sound] = requestAnimationFrame(tick);
	}

	function stopProgressLoop(sound) {
		if (rafIds[sound] != null) {
			cancelAnimationFrame(rafIds[sound]);
			rafIds[sound] = null;
		}
	}

	document.querySelectorAll(".card-audio").forEach(function (el) {
		var sound = el.getAttribute("data-audio");
		fillEls[sound] = document.querySelector('.card[data-card="' + sound + '"] .progress-fill');
		var time = document.querySelector('.card[data-card="' + sound + '"] .card-time');
		var progress = document.querySelector('.card[data-card="' + sound + '"] .progress');
		// 시간 문구와 aria-valuenow는 낮은 빈도로 갱신하고, 시각적 진행 바는 렌더 루프가 맡습니다.
		el.addEventListener("timeupdate", function () {
			var d = el.duration;
			if (!Number.isFinite(d) || d <= 0) return;
			var pct = (el.currentTime / d) * 100;
			if (progress) progress.setAttribute("aria-valuenow", String(Math.round(pct)));
			if (time) time.textContent = formatClock(el.currentTime, d);
		});
		el.addEventListener("loadedmetadata", function () {
			var d = el.duration;
			if (time) time.textContent = formatClock(0, d);
		});
		// ended: 진행 바를 100%에 둡니다(렌더 루프는 setPlayState(false)와 함께 멈춤).
		el.addEventListener("ended", function () {
			var fill = fillEls[sound];
			if (fill) fill.style.transform = "scaleX(1)";
		});
	});

	// 페이지가 보이지 않으면 모든 렌더 루프를 멈추고, 다시 보이면 재생 중인 소리의 루프를 재개합니다.
	document.addEventListener("visibilitychange", function () {
		var active = Object.keys(playing).filter(function (s) { return playing[s]; });
		if (document.hidden) {
			active.forEach(stopProgressLoop);
		} else {
			active.forEach(startProgressLoop);
		}
	});

	/* ---------- 소리별 볼륨 ---------- */
	document.querySelectorAll(".volume").forEach(function (input) {
		input.addEventListener("input", function () {
			var el = audioFor(input.id.replace("vol-", ""));
			if (el) el.volume = Number(input.value) / 100;
		});
	});

	/* ---------- 시연 버튼 ---------- */
	var statusEl = document.getElementById("demo-status");
	document.querySelectorAll(".demo-btn").forEach(function (btn) {
		btn.addEventListener("click", function () {
			var sound = btn.getAttribute("data-sound");
			playSound(sound);
			if (statusEl) statusEl.textContent = DEMO_STATUS[sound] || "";
		});
	});
})();
