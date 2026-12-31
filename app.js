/*
 * app.js — Even G2 '오늘 갈 만한 곳' 대시보드 (브라우저 프리뷰 + Even Hub WebView 공용)
 *
 * - 브라우저: 576×288 모노 그린 "안경 화면"을 DOM으로 흉내 내고, 키보드·휠·버튼·가상 음성 질의로 조작한다.
 * - Even Hub WebView: even-bridge.js가 만든 SDK 브리지로 같은 텍스트를 안경에
 *   textContainerUpgrade()로 보내고, 안경 터치패드/컨텍스트 메뉴 이벤트를 받는다.
 * - 데이터: places.json을 fetch → 실패(file:// 등)하면 내장 FALLBACK_FEED 사용.
 *   Even 모드에서는 GitHub Pages의 places.json을 백그라운드로 다시 읽어 최신 피드를 반영한다.
 * - 음성 질의: 컨텍스트 메뉴 '말로 물어보기' → G2 마이크(PCM 16kHz s16le mono) 녹음 →
 *   WAV(RIFF) 인코딩 → POST ai-office-relay /even-outing/voice-query → 조건 매칭 결과로 목록 필터.
 *   서버가 503( STT 미설정 )이거나 네트워크 오류면 "음성 서버 설정 대기 중 / 탭해 목록 보기"로 폴백.
 *   프리뷰의 가상 음성 질의는 같은 텍스트 질의 API를 시도하고, 실패하면 로컬 키워드 매칭으로 폴백한다.
 */
(function () {
  'use strict';

  var AUTO_INTERVAL_MS = 10000;      // 자동 넘김 간격 (기본 OFF)
  var MAX_COLS = 26;                 // 576px 컨테이너(padding 8)에서 한국어 약 26자가 한 줄
  var MAX_TITLE_LINES = 2;
  var MAX_BLURB_LINES = 2;
  var LOCAL_FEED_URL = './places.json';
  var REMOTE_FEED_URL = 'https://ipudding1986-eng.github.io/Even-outing/places.json';
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  var VOICE_MAX_RECORD_MS = 6000;        // 최대 녹음 길이(6초) 후 자동 중지
  var VOICE_MIN_PCM_BYTES = 6400;        // 0.2초 미만은 '잘 못 들었어요'
  var VOICE_UPLOAD_TIMEOUT_MS = 20000;   // Render 무료 인스턴스 슬립(≈15초) 감안
  var VOICE_TEXT_TIMEOUT_MS = 3500;      // 프리뷰 텍스트 질의 타임아웃 → 로컬 매칭 폴백
  var VOICE_SIM_RECORD_MS = 1500;        // 프리뷰 가상 녹음 길이

  var FILTERS = [
    { id: 'all', label: '전체', menu: '전체 5곳', test: function () { return true; } },
    { id: 'indoor', label: '실내', menu: '실내만', test: function (it) { return it.indoor === true; } },
    { id: 'free', label: '무료', menu: '무료만', test: function (it) { return it.free === true; } },
    { id: 'night', label: '야간', menu: '야간축제', test: function (it) { return it.night === true; } }
  ];

  /* FALLBACK_FEED_START */
  var FALLBACK_FEED = {"date":"2027-01-01","weekday":"금","label":"1월 1일(금) 오늘 갈 만한 곳 5곳","updated":"2027-01-01T07:50:00+09:00","weather":"강서구 화곡동 맑음 · 최저 -12°C / 최고 -6°C (체감 -21°C, 강수 0%)","note":"신정 한파·실내 5곳. 대부분 박물관 휴관, 연중무휴 수족관·테마파크·온실·공예관만. 방문 전 확인.","items":[{"id":1,"category":"실내·유료","title":"씨라이프 코엑스 아쿠아리움","shortTitle":"코엑스 아쿠아리움","place":"강남구 영동대로 513","address":"강남구 영동대로 513","time":"연중무휴 · 1/1 10:00~20:00 (입장 19시)","price":"어른 35,000 · 어린이 31,000원","priceShort":"어른 35,000원","booking":"예약 없음 · 온라인 28,000~ (QR 입장)","note":"1/1 정상 운영 · 주차 4시간 4,800원","blurb":"삼성동 코엑스몰 실내 아쿠아리움. 1/1 10~20시, 입장 19시까지.","source":"visitsealife.com","link":"https://www.visitsealife.com/coex-seoul/plan-your-visit/before-you-visit/opening-hours/","indoor":true,"free":false,"night":false},{"id":2,"category":"실내·유료","title":"롯데월드 어드벤처","shortTitle":"롯데월드 어드벤처","place":"송파구 올림픽로 240","address":"송파구 올림픽로 240","time":"연중무휴 · 1/1 10:00~22:00 (입장 21시)","price":"어른 67,000 · 어린이 50,000원 (After4 55,000·39,000)","priceShort":"어린이 50,000원","booking":"예약 없음 · 현장·온라인 발권","note":"1/1 정상 운영 · 야외 매직아일랜드 운휴 가능","blurb":"잠실 실내 테마파크. 1/1 10~22시, 한파엔 실내 위주로.","source":"adventure.lotteworld.com","link":"https://adventure.lotteworld.com/","indoor":true,"free":false,"night":false},{"id":3,"category":"실내·유료","title":"서울스카이 전망대","shortTitle":"서울스카이","place":"송파구 올림픽로 300","address":"송파구 올림픽로 300 롯데월드타워","time":"연중무휴 · 1/1 10:00~22:00 (입장 21시)","price":"어른 33,000 · 어린이 29,000원","priceShort":"어른 33,000원","booking":"예약 없음 · 현장·온라인 발권 (입장 21시)","note":"1/1 정상 운영 · 해돋이 06:30~08:30 예약제","blurb":"555m 롯데월드타워 전망대. 1/1 10~22시, 한파에 실내에서 서울 조망.","source":"seoulsky.lotteworld.com","link":"https://seoulsky.lotteworld.com/guide/hours","indoor":true,"free":false,"night":false},{"id":4,"category":"실내·유료","title":"서울식물원 온실 겨울전시","shortTitle":"서울식물원 온실","place":"강서구 마곡동로 161","address":"강서구 마곡동로 161","time":"11/13~1/31 · 1/1 09:30~17:00 (입장 16시)","price":"성인 5,000 · 청소년 3,000 · 어린이 2,000원","priceShort":"어른 5,000원","booking":"예약 없음 · 현장 발권","note":"1/1 온실·주제원 정상 운영 · 프로젝트홀2·마곡문화관은 휴관","blurb":"마곡 온실 겨울전시. 1/1 신정에도 온실은 9:30~17:00 개방.","source":"botanicpark.seoul.go.kr","link":"https://botanicpark.seoul.go.kr/","indoor":true,"free":false,"night":false},{"id":5,"category":"실내·무료","title":"북촌전통공예체험관","shortTitle":"북촌전통공예체험관","place":"종로구 북촌로12길 24-5","address":"종로구 북촌로12길 24-5","time":"연중무휴 · 1/1 10:00~17:00 (11~2월)","price":"입장 무료 · 체험 5,000~15,000원","priceShort":"무료 (체험 유료)","booking":"현장접수·서울시 공공서비스예약 (11~14시)","note":"1/1 정상 운영(설·추석 당일만 휴관) · 초등학생 이상 · 주차 없음","blurb":"북촌 한옥 전통공예 체험. 입장 무료, 초등생부터, 1/1 개방.","source":"hanok.seoul.go.kr","link":"https://hanok.seoul.go.kr/front/kor/exp/expPlaceView.do?searchGubun=P300&spmSeq=128","indoor":true,"free":true,"night":false}]};
  /* FALLBACK_FEED_END */

  var state = {
    feed: null,
    items: [],
    filter: 'all',
    voiceIds: null,
    visible: [],
    index: 0,
    detail: false,
    auto: false,
    autoRemainingMs: AUTO_INTERVAL_MS,
    autoLastTick: 0,
    now: new Date(),
    mode: 'preview',
    sourceLabel: '내장 데이터',
    feedLabel: '',
    bridge: null,
    lastDeviceContent: null,
    deviceQueue: Promise.resolve(),
    view: 'list',          // list | voiceRec | voiceUpload | voiceResult | voiceError
    voice: null
  };

  var els = {};

  function $(id) { return document.getElementById(id); }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  function bridgeApi() { return window.EvenBridge || null; }

  // ---------------------------------------------------------------- text layout

  function isWideChar(ch) {
    var o = ch.codePointAt(0);
    return (
      (o >= 0x1100 && o <= 0x115f) ||
      (o >= 0x2e80 && o <= 0xa4cf) ||
      (o >= 0xac00 && o <= 0xd7a3) ||
      (o >= 0xf900 && o <= 0xfaff) ||
      (o >= 0xfe30 && o <= 0xfe4f) ||
      (o >= 0xff00 && o <= 0xff60) ||
      (o >= 0xffe0 && o <= 0xffe6) ||
      (o >= 0x2190 && o <= 0x27bf) ||
      (o >= 0x2500 && o <= 0x257f) ||
      (o >= 0x25a0 && o <= 0x25ff)
    );
  }

  function charCols(ch) { return isWideChar(ch) ? 1 : 0.55; }

  function displayWidth(str) {
    var w = 0;
    for (var i = 0; i < str.length; i++) w += charCols(str[i]);
    return w;
  }

  function wrapText(text, maxCols) {
    var lines = [];
    var cur = '';
    var curW = 0;
    var words = String(text == null ? '' : text).split(' ');
    for (var wi = 0; wi < words.length; wi++) {
      var word = words[wi];
      var wordW = displayWidth(word);
      var addW = wordW + (cur ? 0.55 : 0);
      if (curW + addW <= maxCols) {
        cur = cur ? cur + ' ' + word : word;
        curW += addW;
        continue;
      }
      if (cur) { lines.push(cur); cur = ''; curW = 0; }
      for (var ci = 0; ci < word.length; ci++) {
        var ch = word[ci];
        var cw = charCols(ch);
        if (curW + cw > maxCols) { lines.push(cur); cur = ''; curW = 0; }
        cur += ch;
        curW += cw;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [''];
  }

  function ellipsize(line, maxCols) {
    if (displayWidth(line) <= maxCols) return line;
    var out = line;
    while (out.length && displayWidth(out + '…') > maxCols) out = out.slice(0, -1);
    return out.replace(/\s+$/, '') + '…';
  }

  function truncateLines(lines, maxLines, maxCols) {
    if (lines.length <= maxLines) return lines;
    var kept = lines.slice(0, maxLines);
    kept[maxLines - 1] = ellipsize(kept[maxLines - 1] + '…', maxCols);
    return kept;
  }

  function linkLabel(url) {
    try {
      var u = new URL(url);
      var host = u.host.replace(/^www\./, '');
      return '원문: ' + host + u.pathname;
    } catch (err) {
      return '원문: ' + url;
    }
  }

  // ---------------------------------------------------------------- state helpers

  function getFilter(id) {
    for (var i = 0; i < FILTERS.length; i++) if (FILTERS[i].id === id) return FILTERS[i];
    return null;
  }

  function findItemById(id) {
    for (var i = 0; i < state.items.length; i++) if (state.items[i].id === id) return state.items[i];
    return null;
  }

  function currentFilterLabel() {
    if (state.filter === 'voice') return '음성';
    var f = getFilter(state.filter);
    return f ? f.label : '전체';
  }

  function currentItem() {
    return state.visible[state.index] || null;
  }

  function rebuildVisible() {
    if (state.filter === 'voice' && state.voiceIds) {
      state.visible = state.items.filter(function (it) { return state.voiceIds.indexOf(it.id) >= 0; });
    } else {
      var f = getFilter(state.filter) || FILTERS[0];
      state.visible = state.items.filter(f.test);
    }
    if (state.index >= state.visible.length) state.index = 0;
    if (state.index < 0) state.index = 0;
  }

  function headerText(suffix) {
    var d = state.now;
    var datePart = pad2(d.getMonth() + 1) + '/' + pad2(d.getDate()) + '(' + WEEKDAYS[d.getDay()] + ')';
    var timePart = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    var total = state.visible.length || 0;
    var auto = state.auto ? ' ▶자동' : '';
    var base = datePart + ' ' + timePart + '  ';
    if (state.view === 'list') {
      return base + (state.index + 1) + '/' + total + ' ' + currentFilterLabel() + auto;
    }
    return base + (suffix || '음성');
  }

  // ---------------------------------------------------------------- lines

  function buildListLines() {
    var lines = [];
    var item = currentItem();
    lines.push({ cls: 'header', text: headerText() });
    if (!item) {
      if (state.filter === 'voice' && state.visible.length === 0) {
        lines.push({ cls: 'title', text: '조건에 맞는 곳이 없어요' });
        lines.push({ cls: 'body', text: '탭: 전체 5곳 보기' });
      } else {
        lines.push({ cls: 'body', text: '장소를 불러오는 중…' });
      }
      return lines;
    }

    if (!state.detail) {
      lines.push({ cls: 'category', text: '[' + item.category + ']' });
      var titleLines = truncateLines(wrapText(item.title, MAX_COLS), MAX_TITLE_LINES, MAX_COLS);
      titleLines.forEach(function (l) { lines.push({ cls: 'title', text: l }); });
      lines.push({ cls: 'place', text: ellipsize('장소 ' + item.place, MAX_COLS) });
      lines.push({ cls: 'price', text: ellipsize('요금 ' + (item.priceShort || item.price), MAX_COLS) });
      var blurbLines = truncateLines(wrapText(item.blurb, MAX_COLS), MAX_BLURB_LINES, MAX_COLS);
      blurbLines.forEach(function (l) { lines.push({ cls: 'body', text: l }); });
      lines.push({ cls: 'hint', text: '탭:상세 · 스와이프:다음' });
    } else {
      lines.push({ cls: 'category', text: '[' + item.category + ']' });
      lines.push({ cls: 'title', text: ellipsize(item.title, MAX_COLS) });
      lines.push({ cls: 'place', text: ellipsize('장소 ' + item.place, MAX_COLS) });
      var fields = [
        ['시간 ', item.time],
        ['요금 ', item.price],
        ['예약 ', item.booking],
        ['메모 ', item.note]
      ];
      fields.forEach(function (pair) {
        wrapText(pair[0] + pair[1], MAX_COLS).forEach(function (l) { lines.push({ cls: 'body', text: l }); });
      });
      lines.push({ cls: 'source', text: ellipsize('출처 ' + item.source, MAX_COLS) });
    }
    return lines;
  }

  function buildVoiceRecLines() {
    var lines = [];
    var v = state.voice || {};
    lines.push({ cls: 'header', text: headerText('음성 질의') });
    var elapsed = Math.max(0, Math.round((Date.now() - (v.startedAt || Date.now())) / 1000));
    var left = Math.max(0, Math.ceil(VOICE_MAX_RECORD_MS / 1000) - elapsed);
    if (v.simulated) {
      lines.push({ cls: 'title', text: '듣고 있어요… (' + left + '초)' });
      wrapText('질문: ' + (v.text || ''), MAX_COLS).slice(0, 2).forEach(function (l) {
        lines.push({ cls: 'body', text: l });
      });
    } else {
      lines.push({ cls: 'title', text: '말씀해 주세요… (' + left + '초)' });
      lines.push({ cls: 'body', text: '예) 오늘 실내 무료 어디?' });
      lines.push({ cls: 'body', text: '예) 아이랑 갈 공연 추천' });
    }
    lines.push({ cls: 'hint', text: '탭: 중지하고 묻기' });
    lines.push({ cls: 'hint', text: '스와이프: 취소' });
    return lines;
  }

  function buildVoiceUploadLines() {
    return [
      { cls: 'header', text: headerText('음성 질의') },
      { cls: 'title', text: '음성을 알아듣는 중…' },
      { cls: 'body', text: '잠시만 기다려 주세요' }
    ];
  }

  function buildVoiceResultLines() {
    var v = state.voice || {};
    var lines = [];
    lines.push({ cls: 'header', text: headerText('음성 결과') });
    var heard = '들은 말: ' + (v.heard || '(없음)');
    wrapText(heard, MAX_COLS).slice(0, 2).forEach(function (l) {
      lines.push({ cls: 'source', text: l });
    });
    var ids = v.ids || [];
    if (!ids.length) {
      wrapText(v.message || '조건에 맞는 곳이 없어요', MAX_COLS).slice(0, 2).forEach(function (l) {
        lines.push({ cls: 'body', text: l });
      });
      lines.push({ cls: 'hint', text: '탭: 전체 5곳 보기' });
      return lines;
    }
    lines.push({ cls: 'section', text: ellipsize(v.message || (ids.length + '곳을 찾았어요'), MAX_COLS) });
    ids.slice(0, 5).forEach(function (id, i) {
      var it = findItemById(id);
      if (it) lines.push({ cls: 'body', text: ellipsize((i + 1) + '. ' + it.title, MAX_COLS) });
    });
    lines.push({ cls: 'hint', text: '탭:목록 보기 · 스와이프:전체' });
    return lines;
  }

  function buildVoiceErrorLines() {
    var code = (state.voice && state.voice.error) || 'network';
    var head = '음성 서버 설정 대기 중';
    var sub = '탭해 목록 보기';
    if (code === 'mic_failed' || code === 'no_device') {
      head = '마이크를 열지 못했어요';
    } else if (code === 'too_short') {
      head = '잘 못 들었어요';
      sub = '다시 말하거나 탭해 목록 보기';
    } else if (code === 'no_speech') {
      head = '잘 못 들었어요';
      sub = '다시 말하거나 탭해 목록 보기';
    }
    return [
      { cls: 'header', text: headerText('음성 질의') },
      { cls: 'title', text: head },
      { cls: 'body', text: sub },
      { cls: 'hint', text: '메뉴: 말로 물어보기·필터' },
      { cls: 'hint', text: '스와이프: 목록 보기' }
    ];
  }

  function buildLines() {
    switch (state.view) {
      case 'voiceRec': return buildVoiceRecLines();
      case 'voiceUpload': return buildVoiceUploadLines();
      case 'voiceResult': return buildVoiceResultLines();
      case 'voiceError': return buildVoiceErrorLines();
      default: return buildListLines();
    }
  }

  function linesToContent(lines) {
    return lines.map(function (l) { return l.text; }).join('\n');
  }

  // ---------------------------------------------------------------- rendering

  function renderLens(lines) {
    if (!els.lensText) return;
    var frag = document.createDocumentFragment();
    lines.forEach(function (l) {
      var div = document.createElement('div');
      div.className = 'line ' + l.cls;
      div.textContent = l.text.length ? l.text : '\u00A0';
      frag.appendChild(div);
    });
    els.lensText.replaceChildren(frag);
  }

  function updateVoiceUi() {
    var inVoice = state.view !== 'list';
    if (els.voiceStatus) {
      if (state.view === 'voiceRec') {
        els.voiceStatus.textContent = '🎤 듣는 중… (“' + ((state.voice && state.voice.text) || '말로 질문') + '”)';
      } else if (state.view === 'voiceUpload') {
        els.voiceStatus.textContent = '⏳ 음성을 알아듣는 중…';
      } else if (state.view === 'voiceResult') {
        els.voiceStatus.textContent = '✅ ' + (state.voice && state.voice.heard ? '“' + state.voice.heard + '” → ' : '') + ((state.voice && state.voice.message) || '결과');
      } else if (state.view === 'voiceError') {
        els.voiceStatus.textContent = '⚠ 음성 서버 설정 대기 중 — 목록 보기로 폴백했습니다.';
      } else {
        els.voiceStatus.textContent = '대기 중 — 아래 예시 문장을 누르면 말로 물었을 때의 흐름을 볼 수 있습니다.';
      }
    }
    if (els.btnVoiceStop) {
      els.btnVoiceStop.hidden = state.view !== 'voiceRec';
      els.btnVoiceStop.classList.toggle('is-on', state.view === 'voiceRec');
    }
    if (els.voiceButtons) {
      var buttons = els.voiceButtons.querySelectorAll('button[data-voice]');
      for (var i = 0; i < buttons.length; i++) {
        var active = state.view === 'voiceRec' && state.voice && state.voice.simulated && buttons[i].getAttribute('data-voice') === state.voice.text;
        buttons[i].classList.toggle('is-on', !!active);
        buttons[i].disabled = state.view === 'voiceUpload';
      }
    }
    if (els.stage) els.stage.classList.toggle('is-voice', inVoice);
  }

  function renderMeta() {
    var d = state.now;
    var total = state.visible.length || 0;
    if (els.clockBig) els.clockBig.textContent = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
    if (els.counterBig) els.counterBig.textContent = state.view === 'list' && total ? (state.index + 1) + '/' + total : '-/-';
    if (els.filterBig) els.filterBig.textContent = state.view === 'list' ? currentFilterLabel() : '음성';
    if (els.autoIndicator) els.autoIndicator.textContent = state.auto ? 'ON ' + Math.ceil(state.autoRemainingMs / 1000) + '초' : 'OFF';

    var inList = state.view === 'list';
    if (els.btnDetail) {
      els.btnDetail.firstChild.nodeValue = state.detail ? '요약 보기 ' : '상세 보기 ';
      els.btnDetail.setAttribute('aria-pressed', state.detail ? 'true' : 'false');
      els.btnDetail.classList.toggle('is-on', state.detail);
      els.btnDetail.disabled = !inList;
    }
    if (els.btnAuto) {
      els.btnAuto.firstChild.nodeValue = state.auto ? '자동 넘김 ON ' : '자동 넘김 OFF ';
      els.btnAuto.setAttribute('aria-pressed', state.auto ? 'true' : 'false');
      els.btnAuto.classList.toggle('is-on', state.auto);
    }
    if (els.btnPrev) els.btnPrev.disabled = !inList;
    if (els.btnNext) els.btnNext.disabled = !inList;

    var item = currentItem();
    if (els.linkOpen) {
      if (inList && item && item.link) {
        els.linkOpen.href = item.link;
        els.linkOpen.classList.remove('is-disabled');
      } else {
        els.linkOpen.href = '#';
      }
    }
    if (els.filterButtons) {
      var fbs = els.filterButtons.querySelectorAll('button[data-filter]');
      for (var i = 0; i < fbs.length; i++) {
        var fid = fbs[i].getAttribute('data-filter');
        var on = inList && ((state.filter === fid) || (state.filter === 'voice' && fid === 'all' && false));
        fbs[i].classList.toggle('is-on', !!on);
        fbs[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      }
    }
    if (els.placeList) {
      var rows = els.placeList.querySelectorAll('button[data-id]');
      for (var j = 0; j < rows.length; j++) {
        var rowId = Number(rows[j].getAttribute('data-id'));
        var isCur = inList && item && item.id === rowId;
        rows[j].classList.toggle('is-active', !!isCur);
        rows[j].classList.toggle('is-dim', inList && state.visible.indexOf(findItemById(rowId)) < 0);
      }
    }
    updateVoiceUi();
  }

  function render() {
    var lines = buildLines();
    renderLens(lines);
    renderMeta();

    if (state.bridge) {
      var content = linesToContent(lines);
      if (content !== state.lastDeviceContent) {
        state.lastDeviceContent = content;
        state.deviceQueue = state.deviceQueue
          .then(function () { return state.bridge.render(content); })
          .then(function (ok) {
            if (ok === false) console.warn('[even] textContainerUpgrade가 false를 반환했습니다.');
          })
          .catch(function (err) { console.warn('[even] textContainerUpgrade 오류:', err); });
      }
    }
  }

  function renderPlaceList() {
    if (!els.placeList) return;
    els.placeList.replaceChildren();
    state.items.forEach(function (item, i) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.setAttribute('data-id', String(item.id));

      var num = document.createElement('span');
      num.className = 'num';
      num.textContent = pad2(i + 1);

      var cat = document.createElement('span');
      cat.className = 'cat';
      cat.textContent = item.category;

      var title = document.createElement('span');
      title.className = 'place-title';
      title.textContent = item.title;

      var meta = document.createElement('span');
      meta.className = 'place-meta';
      meta.textContent = item.place + ' · ' + item.time;

      var price = document.createElement('span');
      price.className = 'place-price';
      price.textContent = '요금 ' + (item.priceShort || item.price) + ' · 예약 ' + item.booking;

      var note = document.createElement('span');
      note.className = 'place-note';
      note.textContent = '메모 ' + item.note + (item.address ? ' · 주소 ' + item.address : '');

      btn.appendChild(num);
      btn.appendChild(cat);
      btn.appendChild(title);
      btn.appendChild(meta);
      btn.appendChild(price);
      btn.appendChild(note);

      btn.addEventListener('click', function () { selectPlace(item.id); });

      li.appendChild(btn);
      els.placeList.appendChild(li);
    });
  }

  function updateBadges() {
    if (els.modeBadge) {
      els.modeBadge.textContent = state.mode === 'even' ? 'EVEN G2 SDK' : 'PREVIEW';
      els.modeBadge.classList.toggle('is-even', state.mode === 'even');
    }
    if (els.sourceBadge) els.sourceBadge.textContent = state.sourceLabel;
    if (els.feedLabel && state.feedLabel) els.feedLabel.textContent = state.feedLabel;
    if (els.footMode) els.footMode.textContent = state.mode === 'even' ? 'Even Hub SDK 브리지 모드' : '브라우저 프리뷰 모드';
  }

  // ---------------------------------------------------------------- navigation / filters

  function go(delta) {
    if (state.view !== 'list') return;
    var n = state.visible.length;
    if (!n) return;
    state.index = (state.index + delta + n) % n;
    if (state.auto) resetAutoTimer();
    render();
  }

  function toggleDetail() {
    if (state.view !== 'list') return;
    state.detail = !state.detail;
    render();
  }

  function applyFilter(id) {
    var f = getFilter(id || 'all');
    if (!f) f = FILTERS[0];
    state.filter = f.id;
    state.voiceIds = null;
    state.index = 0;
    state.detail = false;
    state.view = 'list';
    state.voice = null;
    rebuildVisible();
    if (state.auto) resetAutoTimer();
    render();
  }

  function selectPlace(id) {
    if (state.view !== 'list') {
      state.view = 'list';
      state.voice = null;
    }
    var idx = -1;
    for (var i = 0; i < state.visible.length; i++) if (state.visible[i].id === id) idx = i;
    if (idx < 0) {
      state.filter = 'all';
      state.voiceIds = null;
      rebuildVisible();
      for (var j = 0; j < state.visible.length; j++) if (state.visible[j].id === id) idx = j;
    }
    if (idx >= 0) {
      state.index = idx;
      if (state.auto) resetAutoTimer();
      render();
    }
  }

  function resetAutoTimer() {
    state.autoRemainingMs = AUTO_INTERVAL_MS;
    state.autoLastTick = Date.now();
  }

  function setAuto(on) {
    state.auto = !!on;
    resetAutoTimer();
    render();
  }

  function closeApp() {
    if (state.bridge && state.bridge.exit) {
      state.bridge.exit();
    }
  }

  // ---------------------------------------------------------------- voice query

  function newVoiceState(text, simulated) {
    return {
      text: text || '',
      heard: '',
      message: '',
      ids: [],
      chunks: [],
      bytes: 0,
      simulated: !!simulated,
      startedAt: Date.now(),
      timerId: null,
      maxTimerId: null
    };
  }

  function clearVoiceTimers(v) {
    if (!v) return;
    if (v.timerId) { clearTimeout(v.timerId); v.timerId = null; }
    if (v.maxTimerId) { clearTimeout(v.maxTimerId); v.maxTimerId = null; }
  }

  /** 안경(Even Hub)에서 '말로 물어보기'를 고른 경우: G2 마이크 녹음 시작 */
  function startDeviceVoice() {
    if (state.view !== 'list') return;
    if (!state.bridge || !state.bridge.startAudio) {
      showVoiceError('no_device');
      return;
    }
    state.voice = newVoiceState('', false);
    state.view = 'voiceRec';
    render();

    var v = state.voice;
    state.bridge.startAudio(function (audioEvent) {
      if (state.view !== 'voiceRec' || state.voice !== v) return;
      var api = bridgeApi();
      var pcm = api && api.toBytes ? api.toBytes(audioEvent && audioEvent.audioPcm) : null;
      if (!pcm || !pcm.length) return;
      v.chunks.push(pcm);
      v.bytes += pcm.length;
    }).then(function (started) {
      if (!started) {
        if (state.voice === v && state.view === 'voiceRec') showVoiceError('mic_failed');
        return;
      }
      if (state.voice !== v || state.view !== 'voiceRec') {
        // 녹음 시작 전에 취소됨
        if (state.bridge && state.bridge.stopAudio) state.bridge.stopAudio();
        return;
      }
      v.maxTimerId = setTimeout(function () {
        if (state.voice === v && state.view === 'voiceRec') stopVoiceRecording();
      }, VOICE_MAX_RECORD_MS);
    }).catch(function () {
      if (state.voice === v && state.view === 'voiceRec') showVoiceError('mic_failed');
    });
  }

  /** 프리뷰 가상 음성 질의: 예시 문장을 '들은 것처럼' 녹음 화면을 보여준 뒤 텍스트 질의로 보낸다. */
  function runSimulatedVoice(text) {
    var q = String(text || '').trim();
    if (!q) return;
    if (state.voice) clearVoiceTimers(state.voice);
    if (state.view === 'voiceUpload') return;
    state.voice = newVoiceState(q, true);
    state.view = 'voiceRec';
    render();
    var v = state.voice;
    v.timerId = setTimeout(function () {
      if (state.voice === v && state.view === 'voiceRec') stopVoiceRecording();
    }, VOICE_SIM_RECORD_MS);
  }

  /** 녹음 중지(탭/중지 버튼/최대 시간) → 안경은 WAV 업로드, 프리뷰는 텍스트 질의. */
  function stopVoiceRecording() {
    var v = state.voice;
    if (!v || state.view !== 'voiceRec') return;
    clearVoiceTimers(v);

    if (v.simulated) {
      sendVoiceText(v.text);
      return;
    }

    state.view = 'voiceUpload';
    render();

    var finish = function () {
      if (state.voice !== v || state.view !== 'voiceUpload') return;
      var api = bridgeApi();
      var pcm = api && api.concatBytes ? api.concatBytes(v.chunks) : null;
      if (!pcm || pcm.length < VOICE_MIN_PCM_BYTES) {
        showVoiceError('too_short');
        return;
      }
      var wav = api.encodeWav(pcm, api.VOICE_SAMPLE_RATE || 16000);
      api.uploadVoiceQuery(wav, { timeoutMs: VOICE_UPLOAD_TIMEOUT_MS }).then(function (result) {
        if (state.voice !== v || state.view !== 'voiceUpload') return;
        handleVoiceResult(result, null);
      }, function () {
        if (state.voice !== v || state.view !== 'voiceUpload') return;
        handleVoiceResult({ ok: false, error: 'network', matchedIds: [] }, null);
      });
    };

    if (state.bridge && state.bridge.stopAudio) {
      state.bridge.stopAudio().then(finish, finish);
    } else {
      finish();
    }
  }

  function sendVoiceText(text) {
    var v = state.voice;
    clearVoiceTimers(v);
    state.view = 'voiceUpload';
    render();
    var api = bridgeApi();
    var done = function (result) {
      if (state.voice !== v || state.view !== 'voiceUpload') return;
      handleVoiceResult(result || { ok: false, error: 'network', matchedIds: [] }, text);
    };
    if (api && api.queryVoiceText) {
      api.queryVoiceText(text, { timeoutMs: VOICE_TEXT_TIMEOUT_MS }).then(done, function () {
        done({ ok: false, error: 'network', matchedIds: [] });
      });
    } else {
      done({ ok: false, error: 'network', matchedIds: [] });
    }
  }

  function handleVoiceResult(result, fallbackText) {
    if (result && result.ok && Array.isArray(result.matchedIds)) {
      var ids = result.matchedIds.filter(function (id) { return !!findItemById(id); });
      if (!ids.length) {
        state.voice = {
          heard: result.heard || fallbackText || '',
          message: result.message || '조건에 맞는 곳이 없어요',
          ids: [],
          local: false,
          error: 'no_match'
        };
        state.view = 'voiceResult';
        render();
        return;
      }
      state.voice = {
        heard: result.heard || fallbackText || '',
        message: result.message || (ids.length + '곳을 찾았어요'),
        ids: ids,
        local: false,
        error: null
      };
      state.view = 'voiceResult';
      render();
      return;
    }

    // 서버 503/STT 미설정/타임아웃/네트워크 오류 → 텍스트가 있으면(프리뷰) 로컬 키워드 매칭으로 폴백
    if (fallbackText) {
      var local = localVoiceMatch(fallbackText);
      if (local.matchedIds.length) {
        state.voice = {
          heard: fallbackText,
          message: local.message + ' (로컬 매칭)',
          ids: local.matchedIds,
          local: true,
          error: null
        };
        state.view = 'voiceResult';
        render();
        return;
      }
    }
    showVoiceError(result && result.error ? result.error : 'network');
  }

  function showVoiceError(code) {
    if (state.voice) clearVoiceTimers(state.voice);
    state.voice = { error: code || 'network', heard: '', message: '', ids: [], local: false };
    state.view = 'voiceError';
    render();
  }

  function backToList() {
    if (state.voice) clearVoiceTimers(state.voice);
    state.voice = null;
    state.view = 'list';
    state.detail = false;
    render();
  }

  function cancelVoice() {
    var v = state.voice;
    if (v) clearVoiceTimers(v);
    if (state.bridge && state.bridge.audioActive && state.bridge.audioActive() && state.bridge.stopAudio) {
      state.bridge.stopAudio();
    }
    state.voice = null;
    state.view = 'list';
    state.detail = false;
    render();
  }

  function enterVoiceList() {
    var v = state.voice;
    if (!v || !v.ids || !v.ids.length) {
      applyFilter('all');
      return;
    }
    state.filter = 'voice';
    state.voiceIds = v.ids.slice();
    state.index = 0;
    state.detail = false;
    state.view = 'list';
    state.voice = null;
    rebuildVisible();
    if (state.auto) resetAutoTimer();
    render();
  }

  /** 서버(ai-office-relay /even-outing/voice-query)와 같은 규칙의 로컬 키워드 매칭. */
  function localVoiceMatch(text) {
    var q = String(text || '').toLowerCase();
    var c = {
      indoor: /실내|따뜻|추위|추울|강추위/.test(q),
      outdoor: /야외|야외|바깥|밖|공원|산책/.test(q),
      free: /무료|공짜/.test(q),
      paid: /유료|돈\s*내|입장료/.test(q),
      night: /야간|밤|저녁|빛|축제|라이트|야경|불빛/.test(q),
      show: /공연|뮤지컬|연극|콘서트|무대/.test(q),
      exhibit: /전시|박물관|과학관|체험/.test(q),
      kid: /아이|애|딸|아들|어린이|가족|키즈|초등/.test(q),
      nearby: /근처|가까|목동|화곡|강서|양천/.test(q)
    };
    var hard = [];
    if (c.indoor) hard.push(function (it) { return it.indoor === true; });
    if (c.outdoor) hard.push(function (it) { return it.indoor !== true; });
    if (c.free) hard.push(function (it) { return it.free === true; });
    if (c.paid) hard.push(function (it) { return it.free !== true; });
    if (c.night) hard.push(function (it) { return it.night === true; });
    if (c.show) hard.push(function (it) { return /공연|뮤지컬|연극|콘서트/.test(it.category + ' ' + it.title); });
    if (c.exhibit) hard.push(function (it) { return /전시|박물관|과학관|체험/.test(it.category + ' ' + it.title + ' ' + it.place + ' ' + it.blurb); });

    var matched = state.items.filter(function (it) {
      for (var i = 0; i < hard.length; i++) if (!hard[i](it)) return false;
      return true;
    });
    if (!hard.length) matched = state.items.slice();

    // soft 선호: 아이 동반 / 근처(목동·화곡·양천·강서)를 앞으로
    if (c.kid || c.nearby) {
      var score = function (it) {
        var s = 0;
        if (c.kid && /어린이|가족|뮤지컬|체험|박물관/.test(it.category + ' ' + it.title + ' ' + it.blurb)) s += 1;
        if (c.nearby && /목동|화곡|양천|강서/.test(it.place + ' ' + it.blurb + ' ' + it.address)) s += 1;
        return s;
      };
      matched = matched.slice().sort(function (a, b) { return score(b) - score(a) || a.id - b.id; });
    }

    var labels = [];
    if (c.indoor) labels.push('실내');
    if (c.outdoor) labels.push('야외');
    if (c.free) labels.push('무료');
    if (c.paid) labels.push('유료');
    if (c.night) labels.push('야간');
    if (c.show) labels.push('공연');
    if (c.exhibit) labels.push('전시·체험');
    var prefix = labels.length ? labels.join('·') : '전체';
    var message = matched.length ? (prefix + ' ' + matched.length + '곳을 찾았어요') : (prefix + ' 조건에 맞는 곳이 없어요');

    return {
      ok: true,
      heard: text,
      message: message,
      matchedIds: matched.map(function (it) { return it.id; }),
      conditions: c
    };
  }

  // ---------------------------------------------------------------- unified input handling

  function handleTap() {
    switch (state.view) {
      case 'list': toggleDetail(); break;
      case 'voiceRec': stopVoiceRecording(); break;
      case 'voiceUpload': break;
      case 'voiceResult':
        if (state.voice && state.voice.ids && state.voice.ids.length) enterVoiceList();
        else applyFilter('all');
        break;
      case 'voiceError': backToList(); break;
      default: break;
    }
  }

  function handleSwipe(delta) {
    switch (state.view) {
      case 'list': go(delta); break;
      case 'voiceRec': cancelVoice(); break;
      case 'voiceUpload': break;
      case 'voiceResult':
        if (delta > 0) enterVoiceList();
        else applyFilter('all');
        break;
      case 'voiceError': backToList(); break;
      default: break;
    }
  }

  function handlePrev() { handleSwipe(-1); }
  function handleNext() { handleSwipe(1); }

  function handleAutoToggle() { setAuto(!state.auto); }

  function handleVoiceMenu() {
    if (state.view !== 'list') return;
    if (state.bridge) startDeviceVoice();
    else showVoiceError('no_device');
  }

  // ---------------------------------------------------------------- data loading

  function isValidFeed(data) {
    return !!(data && Array.isArray(data.items) && data.items.length > 0 && data.items.every(function (it) {
      return it && typeof it.id === 'number' && it.id > 0 &&
        typeof it.title === 'string' && it.title &&
        typeof it.category === 'string' &&
        typeof it.place === 'string' &&
        typeof it.blurb === 'string' &&
        typeof it.time === 'string' &&
        typeof it.price === 'string' &&
        typeof it.booking === 'string' &&
        typeof it.note === 'string' &&
        typeof it.indoor === 'boolean' && typeof it.free === 'boolean' && typeof it.night === 'boolean';
    }));
  }

  function applyFeed(feed, label) {
    if (!isValidFeed(feed)) return false;
    state.feed = feed;
    state.items = feed.items;
    state.feedLabel = feed.label || ((feed.date || '') + ' 오늘 갈 만한 곳 ' + feed.items.length + '곳');
    state.sourceLabel = label;
    if (state.filter === 'voice') { state.filter = 'all'; state.voiceIds = null; }
    if (state.index >= state.items.length) state.index = 0;
    rebuildVisible();
    updateBadges();
    renderPlaceList();
    render();
    return true;
  }

  function loadFeedFrom(url, label, options) {
    options = options || {};
    if (typeof fetch !== 'function') {
      if (!options.silent) console.info('[outing] fetch를 사용할 수 없어 내장 데이터를 유지합니다.');
      return Promise.resolve(false);
    }
    var controller = null;
    var timer = null;
    var opts = { cache: 'no-store' };
    if (options.timeoutMs && typeof AbortController !== 'undefined') {
      controller = new AbortController();
      opts.signal = controller.signal;
      timer = setTimeout(function () { controller.abort(); }, options.timeoutMs);
    }
    return fetch(url, opts)
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        if (timer) clearTimeout(timer);
        if (!isValidFeed(data)) throw new Error('장소 피드 형식이 아닙니다.');
        return applyFeed(data, label);
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        if (!options.silent) console.info('[outing] ' + label + '을(를) 읽지 못했습니다:', err && err.message ? err.message : err);
        return false;
      });
  }

  function refreshRemoteFeed() {
    if (!REMOTE_FEED_URL) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    loadFeedFrom(REMOTE_FEED_URL, 'GitHub Pages', { timeoutMs: 5000, silent: true }).then(function (ok) {
      if (ok) console.info('[outing] GitHub Pages의 최신 places.json을 반영했습니다.');
    });
  }

  // ---------------------------------------------------------------- input (browser preview)

  function onKeyDown(e) {
    var t = e.target;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
    var key = e.key;
    if (key === 'ArrowLeft' || key === 'ArrowUp') {
      e.preventDefault(); handlePrev();
    } else if (key === 'ArrowRight' || key === 'ArrowDown') {
      e.preventDefault(); handleNext();
    } else if (key === ' ' || key === 'Spacebar') {
      e.preventDefault(); handleNext();
    } else if (key === 'Enter') {
      e.preventDefault(); handleTap();
    } else if (key === 'a' || key === 'A') {
      e.preventDefault(); handleAutoToggle();
    } else if (key === 'Escape') {
      if (state.view !== 'list') { e.preventDefault(); backToList(); }
    } else if (key >= '1' && key <= '4') {
      e.preventDefault(); applyFilter(FILTERS[Number(key) - 1].id);
    }
  }

  var lastWheelAt = 0;

  function onWheel(e) {
    var now = Date.now();
    if (now - lastWheelAt < 420) { e.preventDefault(); return; }
    if (Math.abs(e.deltaY) < 4 && Math.abs(e.deltaX) < 4) return;
    e.preventDefault();
    lastWheelAt = now;
    var delta = (e.deltaY !== 0 ? e.deltaY : e.deltaX) > 0 ? 1 : -1;
    handleSwipe(delta);
  }

  var touchStartY = null;
  var touchStartX = null;
  var touchStartAt = 0;

  function onTouchStart(e) {
    if (!e.touches || e.touches.length !== 1) return;
    touchStartY = e.touches[0].clientY;
    touchStartX = e.touches[0].clientX;
    touchStartAt = Date.now();
  }

  function onTouchEnd(e) {
    if (touchStartY === null || !e.changedTouches || !e.changedTouches.length) return;
    var dy = e.changedTouches[0].clientY - touchStartY;
    var dx = e.changedTouches[0].clientX - touchStartX;
    var dt = Date.now() - touchStartAt;
    touchStartY = null;
    if (dt > 700) return;
    if (Math.abs(dy) > 40 && Math.abs(dy) > Math.abs(dx)) {
      // 공식 text-heavy 템플릿 관례: 위로 쓸기(SCROLL_TOP) → 이전, 아래로 쓸기(SCROLL_BOTTOM) → 다음
      handleSwipe(dy < 0 ? -1 : 1);
    } else if (Math.abs(dy) < 12 && Math.abs(dx) < 12) {
      handleTap();
    }
  }

  function bindEvents() {
    window.addEventListener('keydown', onKeyDown);

    if (els.lensViewport) {
      els.lensViewport.addEventListener('wheel', onWheel, { passive: false });
      els.lensViewport.addEventListener('touchstart', onTouchStart, { passive: true });
      els.lensViewport.addEventListener('touchend', onTouchEnd, { passive: true });
      els.lensViewport.addEventListener('click', function (e) {
        if (e.target && e.target.closest && e.target.closest('a,button')) return;
        handleTap();
      });
    }
    if (els.btnPrev) els.btnPrev.addEventListener('click', handlePrev);
    if (els.btnNext) els.btnNext.addEventListener('click', handleNext);
    if (els.btnDetail) els.btnDetail.addEventListener('click', handleTap);
    if (els.btnAuto) els.btnAuto.addEventListener('click', handleAutoToggle);
    if (els.linkOpen) {
      els.linkOpen.addEventListener('click', function (e) {
        var item = currentItem();
        if (state.view !== 'list' || !item || !item.link) e.preventDefault();
      });
    }
    if (els.filterButtons) {
      els.filterButtons.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('button[data-filter]') : null;
        if (btn) applyFilter(btn.getAttribute('data-filter'));
      });
    }
    if (els.voiceButtons) {
      els.voiceButtons.addEventListener('click', function (e) {
        var btn = e.target && e.target.closest ? e.target.closest('button[data-voice]') : null;
        if (btn) runSimulatedVoice(btn.getAttribute('data-voice'));
      });
    }
    if (els.btnVoiceStop) els.btnVoiceStop.addEventListener('click', function () { stopVoiceRecording(); });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) resetAutoTimerSoft();
    });
    window.addEventListener('resize', fitLens);
  }

  function resetAutoTimerSoft() {
    state.autoLastTick = Date.now();
  }

  function fitLens() {
    if (!els.lens || !els.lensViewport) return;
    var avail = els.lensViewport.clientWidth;
    var scale = Math.min(1, Math.max(0.45, (avail - 12) / 576));
    els.lens.style.transform = 'scale(' + scale + ')';
    els.lensViewport.style.height = Math.round(288 * scale) + 'px';
  }

  // ---------------------------------------------------------------- clock & auto scroll

  function tick() {
    var now = new Date();
    state.now = now;
    if (state.auto && state.view === 'list') {
      var elapsed = now.getTime() - state.autoLastTick;
      state.autoLastTick = now.getTime();
      state.autoRemainingMs -= elapsed;
      if (state.autoRemainingMs <= 0) {
        state.autoRemainingMs = AUTO_INTERVAL_MS;
        go(1);
        return;
      }
    }
    render();
  }

  // ---------------------------------------------------------------- boot

  function cacheEls() {
    els.stage = document.querySelector('.stage');
    els.lensViewport = $('lens-viewport');
    els.lens = $('lens');
    els.lensText = $('lens-text');
    els.clockBig = $('clock-big');
    els.counterBig = $('counter-big');
    els.filterBig = $('filter-big');
    els.autoIndicator = $('auto-indicator');
    els.btnPrev = $('btn-prev');
    els.btnNext = $('btn-next');
    els.btnDetail = $('btn-detail');
    els.btnAuto = $('btn-auto');
    els.linkOpen = $('link-open');
    els.placeList = $('place-list');
    els.filterButtons = $('filter-buttons');
    els.voiceButtons = $('voice-buttons');
    els.btnVoiceStop = $('btn-voice-stop');
    els.voiceStatus = $('voice-status');
    els.modeBadge = $('mode-badge');
    els.sourceBadge = $('source-badge');
    els.feedLabel = $('feed-label');
    els.footMode = $('foot-mode');
  }

  async function init() {
    cacheEls();
    bindEvents();
    state.now = new Date();

    // 1) 내장 폴백으로 즉시 표시 (file:// 에서도 동작)
    applyFeed(FALLBACK_FEED, '내장 데이터');
    fitLens();

    // 2) Even Hub WebView면 SDK 브리지 연결
    if (window.EvenBridge && window.EvenBridge.isEvenWebView()) {
      try {
        var bridge = await window.EvenBridge.connect({
          initialContent: linesToContent(buildLines()),
          onNext: handleNext,
          onPrev: handlePrev,
          onTap: handleTap,
          onAuto: handleAutoToggle,
          onFilter: applyFilter,
          onVoice: startDeviceVoice,
          onExit: closeApp
        });
        if (bridge) {
          state.bridge = bridge;
          state.mode = 'even';
          state.lastDeviceContent = null;
          updateBadges();
          render();
        }
      } catch (err) {
        console.warn('[even] 브리지 연결 중 오류:', err);
      }
    }

    // 3) places.json 읽기: ?feed= 로 다른 URL 지정 가능
    var customFeed = null;
    try { customFeed = new URLSearchParams(location.search).get('feed'); } catch (err) { customFeed = null; }
    await loadFeedFrom(customFeed || LOCAL_FEED_URL, customFeed ? '사용자 피드' : 'places.json');

    // 4) Even 모드에서는 GitHub Pages의 최신 피드로 백그라운드 갱신
    if (state.mode === 'even') refreshRemoteFeed();

    // 5) 시계·자동 넘김 타이머
    resetAutoTimer();
    state.autoLastTick = Date.now();
    setInterval(tick, 500);
  }

  // 테스트·디버그용 훅 (프리뷰/헤드리스 검증에서 사용)
  window.OutingDashboard = {
    state: state,
    filters: FILTERS,
    applyFilter: applyFilter,
    runSimulatedVoice: runSimulatedVoice,
    stopVoiceRecording: stopVoiceRecording,
    localVoiceMatch: localVoiceMatch,
    handleTap: handleTap,
    handleSwipe: handleSwipe,
    buildLines: buildLines,
    setAuto: setAuto,
    toggleDetail: toggleDetail,
    showVoiceError: showVoiceError,
    backToList: backToList,
    enterVoiceList: enterVoiceList
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
