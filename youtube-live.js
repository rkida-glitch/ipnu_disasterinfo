(() => {
  "use strict";
  const status = document.getElementById("youtubeStatus");
  const area = document.getElementById("youtubePlayerArea");
  const notice = document.getElementById("youtubeNotice");
  const title = document.getElementById("youtubeNoticeTitle");
  const detail = document.getElementById("youtubeNoticeText");
  const endpoint = window.IPNU_YOUTUBE_CONFIG?.apiUrl?.trim() || "";
  const ID_RE = /^[A-Za-z0-9_-]{11}$/;
  let activeId = null, player = null, generation = 0, busy = false;
  let playerError = false, playback = false, startedAt = 0, lastConfirmed = "";
  let apiRequested = false;

  function badge(text, kind) {
    status.textContent = text;
    status.className = "youtube-status " + kind;
  }
  function clearPlayer() {
    if (!activeId && !area.firstChild) return;
    generation++;
    if (player) { try { player.destroy(); } catch (_) {} }
    player = null; activeId = null; playerError = false; playback = false;
    area.replaceChildren();
  }
  function show(titleText, message, label, kind, remove = true) {
    if (remove) clearPlayer();
    title.textContent = titleText;
    detail.textContent = message;
    notice.hidden = false;
    badge(label, kind);
  }
  function timeLabel(value) {
    const d = new Date(value);
    if (!Number.isFinite(d.getTime())) return "";
    return new Intl.DateTimeFormat("ja-JP", {
      timeZone:"Asia/Tokyo", hour:"2-digit", minute:"2-digit", hour12:false
    }).format(d);
  }
  function showLiveBadge() {
    badge((playback ? "LIVE 再生中" : "LIVE 配信確認") +
      (lastConfirmed ? " " + lastConfirmed : ""), "live");
  }
  // IFrame APIを使用できる端末では、実際の再生状態・埋め込みエラーも監視。
  // APIスクリプト自体が制限された場合でも通常のiframe表示は継続する。
  function attachMonitor() {
    if (!activeId || player || !window.YT || typeof window.YT.Player !== "function") return;
    const gen = generation;
    const frame = area.querySelector("iframe");
    if (!frame) return;
    try {
      player = new window.YT.Player(frame, {
        events: {
          onReady(event) {
            if (generation !== gen) return;
            try { event.target.mute(); event.target.playVideo(); } catch (_) {}
          },
          onStateChange(event) {
            if (generation !== gen || playerError) return;
            if (event.data === 1) { playback = true; notice.hidden = true; showLiveBadge(); }
            else if (event.data === 0) {
              playerError = true;
              show("ライブ配信が終了しました", "次の配信を自動確認しています。", "切替待ち", "pending", false);
            } else { playback = false; showLiveBadge(); }
          },
          onError() {
            if (generation !== gen) return;
            playerError = true;
            show("映像を再生できません", "埋め込み制限や通信状況を確認中です。自動的に再試行します。", "再生エラー", "error", false);
          },
          onAutoplayBlocked() {
            if (generation !== gen || playerError) return;
            badge("自動再生制限 — 再生ボタンを押してください", "pending");
          }
        }
      });
    } catch (_) { player = null; }
  }
  function ensureMonitor() {
    if (window.YT && typeof window.YT.Player === "function") { attachMonitor(); return; }
    if (apiRequested) return;
    apiRequested = true;
    window.onYouTubeIframeAPIReady = attachMonitor;
    const script = document.createElement("script");
    script.src = "https://www.youtube.com/iframe_api";
    script.async = true;
    script.onerror = () => { apiRequested = false; script.remove(); };
    document.head.appendChild(script);
  }
  function loadVideo(id) {
    clearPlayer();
    activeId = id; startedAt = Date.now();
    const iframe = document.createElement("iframe");
    iframe.title = "地震リアルタイム情報（YouTube）";
    iframe.allow = "autoplay; encrypted-media; picture-in-picture";
    iframe.allowFullscreen = true;
    iframe.referrerPolicy = "strict-origin-when-cross-origin";
    const params = new URLSearchParams({
      autoplay:"1", mute:"1", playsinline:"1", rel:"0", enablejsapi:"1"
    });
    if (/^https?:$/.test(location.protocol)) params.set("origin", location.origin);
    iframe.src = "https://www.youtube.com/embed/" + id + "?" + params;
    area.appendChild(iframe);
    notice.hidden = true;
    showLiveBadge();
    ensureMonitor();
  }
  async function poll() {
    if (busy) return;
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(endpoint)) {
      show("YouTube連携の初期設定待ち", "専用GASの公開URLを設定すると自動表示を開始します。", "設定待ち", "pending");
      return;
    }
    busy = true;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const r = await fetch(endpoint + "?t=" + Date.now(), {
        cache:"no-store", credentials:"omit", signal:controller.signal
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const data = await r.json();
      if (data.schema !== 1 || !["live","waiting","offline","error","stale"].includes(data.status)) throw new Error("schema");
      const ts = Date.parse(data.checkedAt);
      const age = Date.now() - ts;
      const fresh = Number.isFinite(ts) && age <= 20*60*1000 && age >= -5*60*1000;
      if (data.status === "live" && fresh && ID_RE.test(data.videoId || "")) {
        lastConfirmed = timeLabel(ts);
        if (activeId !== data.videoId || (playerError && Date.now() - startedAt >= 5*60*1000)) {
          loadVideo(data.videoId);
        } else if (!playerError) { showLiveBadge(); ensureMonitor(); }
      } else if (data.status === "offline" && fresh) {
        show("配信中の公開ライブが見つかりません", "新しい配信を定期的に検索し、自動で表示します。", "配信待ち", "pending");
      } else if (data.status === "waiting") {
        show("地震ライブ配信を確認しています", "次の検索または初回確認を待っています。", "確認待ち", "pending");
      } else if (data.status === "error") {
        show("配信情報の取得に失敗しました", "自動的に再取得します。", "取得失敗", "error");
      } else {
        show("配信情報の更新を確認できません", "専用GASの動作状況を確認してください。", "更新停止", "error");
      }
    } catch (_) {
      // 古い動画を最新のLIVEと誤認させない。
      show("配信情報に接続できません", "ネットワークやGASの公開設定を確認してください。自動的に再試行します。", "接続失敗", "error");
    } finally { clearTimeout(timeout); busy = false; }
  }
  poll();
  setInterval(poll, 60*1000);

  // サイネージ用：警報が多く縦に収まらない時だけ、全市町をゆっくり順回表示。
  const warningBody = document.querySelector(".warning-body");
  if (warningBody) {
    let direction = 1, pauseUntil = Date.now() + 5000;
    setInterval(() => {
      const max = warningBody.scrollHeight - warningBody.clientHeight;
      if (max <= 1) { direction = 1; return; }
      if (Date.now() < pauseUntil) return;
      warningBody.scrollTop += direction;
      if (warningBody.scrollTop >= max - 1 || warningBody.scrollTop <= 0) {
        direction = warningBody.scrollTop <= 0 ? 1 : -1;
        pauseUntil = Date.now() + 5000;
      }
    }, 50);
  }
})();
