/*
 * even-bridge.js — Even Realities G2 / Even Hub SDK 어댑터 (오늘 갈 만한 곳 대시보드)
 *
 * - 일반 브라우저 / file:// : connect()는 null 반환 → app.js가 프리뷰 모드로 동작.
 *   단, 음성 질의 업로드/텍스트 질의 헬퍼(EvenBridge.*)는 프리뷰에서도 그대로 쓸 수 있다.
 * - Even Hub 앱 WebView (또는 evenhub-simulator) : flutter_inappwebview 브리지가 있으면
 *   vendored SDK(vendor/even_hub_sdk/index.js, @evenrealities/even_hub_sdk 0.0.16)를
 *   동적 import 해서 안경 화면(576×288 텍스트 컨테이너 1개 + 컨텍스트 메뉴 6개)을 만든다.
 *
 * 사용한 SDK API (0.0.16 기준):
 *   waitForEvenAppBridge(), TextContainerProperty, CreateStartUpPageContainer,
 *   MenuContainerProperty, MenuItemProperty, TextContainerUpgrade, OsEventTypeList,
 *   StartUpPageCreateResult, AudioInputSource, bridge.createStartUpPageContainer(),
 *   bridge.textContainerUpgrade(), bridge.onEvenHubEvent(), bridge.audioControl(),
 *   bridge.shutDownPageContainer(1)
 *
 * 안경 입력 매핑 (text-heavy 공식 템플릿 관례를 따름):
 *   - 스와이프 업 / 스크롤 상단 경계(SCROLL_TOP_EVENT, textEvent)  → 이전 장소
 *   - 스와이프 다운 / 스크롤 하단 경계(SCROLL_BOTTOM_EVENT, textEvent) → 다음 장소
 *   - 탭(CLICK_EVENT, sysEvent; 값 0은 생략될 수 있어 envelope 존재를 먼저 확인)
 *       → 목록: 상세/요약 전환 · 음성 녹음 중: 녹음 중지 후 질문 · 결과/오류 화면: 목록 보기
 *   - 더블 탭(DOUBLE_CLICK_EVENT) → 종료 확인 다이얼로그(shutDownPageContainer(1))
 *   - 롱 프레스 릴리스(LONG_PRESS_RELEASE_EVENT, SDK 0.0.14+) → 자동 넘김 토글
 *   - 컨텍스트 메뉴(탭 후 롱 프레스): 전체 5곳 / 실내만 / 무료만 / 야간축제 / 자동 넘김 / 말로 물어보기
 *
 * 음성 질의:
 *   bridge.audioControl(true, AudioInputSource.Glasses) 로 G2 마이크 캡처를 켜면
 *   onEvenHubEvent의 event.audioEvent.audioPcm (PCM 16kHz · s16le · mono)가 흘러온다.
 *   녹음을 끝내면 audioControl(false) 후 RIFF/WAV 헤더를 붙여(encodeWav)
 *   POST https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query 로 multipart 업로드한다.
 */
(function (global) {
  'use strict';

  var CONTAINER_ID = 1;
  var CONTAINER_NAME = 'main';
  var VOICE_QUERY_URL = 'https://ai-office-relay-wp3y.onrender.com/even-outing/voice-query';
  var VOICE_SAMPLE_RATE = 16000;
  var DEFAULT_UPLOAD_TIMEOUT_MS = 20000;
  var DEFAULT_TEXT_TIMEOUT_MS = 4000;

  // itemName은 UTF-8 32바이트 이하, itemID는 0이 아닌 고유 정수.
  var MENU_ITEMS = [
    { itemID: 1, itemName: '전체 5곳' },      // 11 bytes
    { itemID: 2, itemName: '실내만' },        // 9 bytes
    { itemID: 3, itemName: '무료만' },        // 9 bytes
    { itemID: 4, itemName: '야간축제' },      // 12 bytes
    { itemID: 5, itemName: '자동 넘김' },     // 13 bytes
    { itemID: 6, itemName: '말로 물어보기' }  // 19 bytes
  ];
  var MENU_FILTER_IDS = ['all', 'indoor', 'free', 'night'];

  function queryParam(name) {
    try {
      return new URLSearchParams(global.location.search).get(name);
    } catch (err) {
      return null;
    }
  }

  function isEvenWebView() {
    var forced = queryParam('mode');
    if (forced === 'preview') return false;
    if (forced === 'even') return true;
    return typeof global.flutter_inappwebview !== 'undefined';
  }

  function withTimeout(promise, ms, fallback) {
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (!settled) { settled = true; resolve(fallback); }
      }, ms);
      Promise.resolve(promise).then(function (value) {
        if (!settled) { settled = true; clearTimeout(timer); resolve(value); }
      }, function (err) {
        if (!settled) { settled = true; clearTimeout(timer); resolve(fallback); }
      });
    });
  }

  // ------------------------------------------------------------------ WAV / PCM helpers

  /** audioEvent.audioPcm이 Uint8Array / number[] / ArrayBuffer / base64 문자열 어느 쪽이어도 Uint8Array로 맞춘다. */
  function toBytes(input) {
    if (!input) return new Uint8Array(0);
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
    }
    if (Array.isArray(input) || (typeof input.length === 'number' && typeof input !== 'string')) {
      var out = new Uint8Array(input.length);
      for (var i = 0; i < input.length; i++) out[i] = input[i] & 0xff;
      return out;
    }
    if (typeof input === 'string') {
      try {
        var bin = global.atob ? global.atob(input) : '';
        var bytes = new Uint8Array(bin.length);
        for (var j = 0; j < bin.length; j++) bytes[j] = bin.charCodeAt(j) & 0xff;
        return bytes;
      } catch (err) {
        return new Uint8Array(0);
      }
    }
    return new Uint8Array(0);
  }

  /** PCM(16kHz · signed 16-bit little-endian · mono) 앞에 44바이트 RIFF/WAV 헤더를 붙인다. */
  function encodeWav(pcmInput, sampleRate) {
    var pcm = toBytes(pcmInput);
    var rate = sampleRate || VOICE_SAMPLE_RATE;
    var channels = 1;
    var bitsPerSample = 16;
    var blockAlign = channels * bitsPerSample / 8;
    var byteRate = rate * blockAlign;
    var header = new Uint8Array(44);
    var view = new DataView(header.buffer);
    function writeAscii(offset, text) {
      for (var i = 0; i < text.length; i++) header[offset + i] = text.charCodeAt(i) & 0xff;
    }
    writeAscii(0, 'RIFF');
    view.setUint32(4, 36 + pcm.length, true);
    writeAscii(8, 'WAVE');
    writeAscii(12, 'fmt ');
    view.setUint32(16, 16, true);              // PCM 서브청크 크기
    view.setUint16(20, 1, true);               // audio format = PCM
    view.setUint16(22, channels, true);
    view.setUint32(24, rate, true);
    view.setUint32(28, byteRate, true);
    view.setUint16(32, blockAlign, true);
    view.setUint16(34, bitsPerSample, true);
    writeAscii(36, 'data');
    view.setUint32(40, pcm.length, true);
    var wav = new Uint8Array(44 + pcm.length);
    wav.set(header, 0);
    wav.set(pcm, 44);
    return wav;
  }

  function concatBytes(chunks) {
    var total = 0;
    var i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var offset = 0;
    for (i = 0; i < chunks.length; i++) {
      out.set(chunks[i], offset);
      offset += chunks[i].length;
    }
    return out;
  }

  // ------------------------------------------------------------------ voice query HTTP

  function normalizeVoiceResponse(status, data) {
    var doc = (data && typeof data === 'object') ? data : {};
    var matched = Array.isArray(doc.matched_ids) ? doc.matched_ids.map(Number).filter(function (n) { return !isNaN(n); }) : [];
    var ok = status >= 200 && status < 300 && doc.ok !== false && Array.isArray(doc.matched_ids);
    return {
      ok: ok,
      status: status,
      error: ok ? null : (doc.error || (status === 503 ? 'stt_not_configured' : 'bad_response')),
      unavailable: status === 503 || status === 502 || status === 504 || !ok,
      heard: typeof doc.heard === 'string' ? doc.heard : '',
      message: typeof doc.message === 'string' ? doc.message : '',
      matchedIds: ok ? matched : [],
      conditions: doc.conditions && typeof doc.conditions === 'object' ? doc.conditions : null,
      provider: typeof doc.provider === 'string' ? doc.provider : null
    };
  }

  function networkFailure(err) {
    var aborted = err && (err.name === 'AbortError' || /abort/i.test(String(err.message || '')));
    return {
      ok: false,
      status: null,
      error: aborted ? 'timeout' : 'network',
      unavailable: true,
      heard: '',
      message: '',
      matchedIds: [],
      conditions: null,
      provider: null
    };
  }

  function fetchWithTimeout(url, options, timeoutMs) {
    if (typeof global.fetch !== 'function') {
      return Promise.resolve({ status: 0, data: null, error: 'no_fetch' });
    }
    var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = null;
    var opts = options || {};
    if (controller && timeoutMs > 0) {
      opts.signal = controller.signal;
      timer = setTimeout(function () { try { controller.abort(); } catch (err) { /* noop */ } }, timeoutMs);
    }
    return global.fetch(url, opts)
      .then(function (res) {
        if (timer) clearTimeout(timer);
        return res.text().then(function (text) {
          var data = null;
          try { data = text ? JSON.parse(text) : null; } catch (err) { data = null; }
          return { status: res.status, data: data, error: null };
        });
      })
      .catch(function (err) {
        if (timer) clearTimeout(timer);
        return { status: 0, data: null, error: err };
      });
  }

  /**
   * 녹음한 WAV를 음성 질의 엔드포인트로 multipart 업로드한다.
   * 실패(타임아웃/네트워크/503/STT 미설정)해도 reject하지 않고 정규화된 결과를 돌려준다.
   */
  function uploadVoiceQuery(wavInput, options) {
    options = options || {};
    var timeoutMs = options.timeoutMs || DEFAULT_UPLOAD_TIMEOUT_MS;
    var wav = toBytes(wavInput);
    var url = options.url || VOICE_QUERY_URL;
    if (typeof global.FormData !== 'function' || typeof global.Blob !== 'function') {
      return Promise.resolve({ ok: false, status: null, error: 'no_formdata', unavailable: true, heard: '', message: '', matchedIds: [], conditions: null, provider: null });
    }
    var form = new global.FormData();
    var blob = new global.Blob([wav], { type: 'audio/wav' });
    form.append('audio', blob, 'voice.wav');
    form.append('format', 'wav');
    form.append('sample_rate', String(VOICE_SAMPLE_RATE));
    form.append('channels', '1');
    form.append('bits', '16');
    form.append('duration_ms', String(options.durationMs || Math.round((wav.length - 44) / 2 / VOICE_SAMPLE_RATE * 1000)));
    form.append('client', 'even-g2-outing-dashboard');
    return fetchWithTimeout(url, { method: 'POST', body: form, cache: 'no-store' }, timeoutMs)
      .then(function (res) {
        if (res.status === 0) {
          if (res.error === 'no_fetch' || res.error === 'no_formdata') {
            var e = networkFailure(res.error);
            e.error = res.error;
            return e;
          }
          return networkFailure(res.error);
        }
        return normalizeVoiceResponse(res.status, res.data);
      });
  }

  /** 프리뷰의 가상 음성 질의(인식된 문장을 텍스트로 보내 같은 서버 매칭 로직을 탄다). */
  function queryVoiceText(text, options) {
    options = options || {};
    var timeoutMs = options.timeoutMs || DEFAULT_TEXT_TIMEOUT_MS;
    var url = options.url || VOICE_QUERY_URL;
    return fetchWithTimeout(url, {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: String(text || ''), client: 'even-g2-outing-dashboard', mode: 'text' })
    }, timeoutMs).then(function (res) {
      if (res.status === 0) return networkFailure(res.error);
      return normalizeVoiceResponse(res.status, res.data);
    });
  }

  /**
   * @param {Object} handlers
   *   initialContent  {string}  첫 화면 텍스트
   *   onNext() / onPrev() / onTap() / onAuto() / onExit() / onFilter(filterId) / onVoice()
   * @returns {Promise<null | {sdk, bridge, render(content), startAudio(cb), stopAudio(), exit(), dispose(), audioActive()}>}
   */
  async function connect(handlers) {
    handlers = handlers || {};
    if (!isEvenWebView()) return null;

    var sdk;
    try {
      sdk = await import('./vendor/even_hub_sdk/index.js');
    } catch (err) {
      console.warn('[even] EVEN SDK 모듈을 불러오지 못했습니다:', err);
      return null;
    }

    var bridge = null;
    try {
      bridge = await withTimeout(sdk.waitForEvenAppBridge(), 5000, null);
    } catch (err) {
      console.warn('[even] waitForEvenAppBridge 실패:', err);
      return null;
    }
    if (!bridge) {
      console.warn('[even] Even App 브리지가 응답하지 않아 프리뷰 모드로 동작합니다.');
      return null;
    }

    try {
      var mainText = new sdk.TextContainerProperty({
        xPosition: 0,
        yPosition: 0,
        width: 576,
        height: 288,
        borderWidth: 1,
        borderColor: 8,
        borderRadius: 0,
        paddingLength: 8,
        containerID: CONTAINER_ID,
        containerName: CONTAINER_NAME,
        isEventCapture: 1,
        textColor: 4,
        content: handlers.initialContent || '오늘 갈 만한 곳'
      });

      var menuItems = MENU_ITEMS.map(function (item) {
        return new sdk.MenuItemProperty({ itemName: item.itemName, itemID: item.itemID });
      });

      var created = await bridge.createStartUpPageContainer(
        new sdk.CreateStartUpPageContainer({
          containerTotalNum: 1,
          textObject: [mainText],
          menuObject: new sdk.MenuContainerProperty({ menuItems: menuItems })
        })
      );

      if (created !== sdk.StartUpPageCreateResult.success) {
        console.warn('[even] createStartUpPageContainer 실패 코드:', created, '(1=invalid, 2=oversize, 3=outOfMemory)');
        return null;
      }

      var disposed = false;
      var unsubscribe = function () {};
      var audioListener = null;   // function(audioEvent) — 녹음 중일 때만 채워진다.

      function routeMenu(itemID) {
        if (itemID >= 1 && itemID <= MENU_FILTER_IDS.length) {
          if (handlers.onFilter) handlers.onFilter(MENU_FILTER_IDS[itemID - 1]);
          return;
        }
        switch (itemID) {
          case 5: if (handlers.onAuto) handlers.onAuto(); break;
          case 6: if (handlers.onVoice) handlers.onVoice(); break;
          default: break;
        }
      }

      unsubscribe = bridge.onEvenHubEvent(function (event) {
        if (disposed || !event) return;

        // 마이크 PCM 프레임: audioEvent에는 sys/text 이벤트가 없으므로 먼저 처리.
        if (event.audioEvent) {
          if (audioListener) {
            try { audioListener(event.audioEvent); } catch (err) { console.warn('[even] audioEvent 처리 오류:', err); }
          }
          return;
        }

        // 컨텍스트 메뉴 선택은 isEventCapture와 무관하게 별도 필드로 온다.
        if (event.menuItemClickEvent) {
          routeMenu(event.menuItemClickEvent.itemID);
          return;
        }

        // 프로토콜이 0(CLICK_EVENT)을 생략할 수 있으므로 envelope 존재를 먼저 확인한 뒤 기본값 처리.
        var sysType = event.sysEvent ? (event.sysEvent.eventType === undefined ? sdk.OsEventTypeList.CLICK_EVENT : event.sysEvent.eventType) : null;
        var textType = event.textEvent ? (event.textEvent.eventType === undefined ? sdk.OsEventTypeList.CLICK_EVENT : event.textEvent.eventType) : null;

        if (sysType === sdk.OsEventTypeList.DOUBLE_CLICK_EVENT || textType === sdk.OsEventTypeList.DOUBLE_CLICK_EVENT) {
          if (handlers.onExit) handlers.onExit();
          return;
        }
        if (textType === sdk.OsEventTypeList.SCROLL_TOP_EVENT) {
          if (handlers.onPrev) handlers.onPrev();
          return;
        }
        if (textType === sdk.OsEventTypeList.SCROLL_BOTTOM_EVENT) {
          if (handlers.onNext) handlers.onNext();
          return;
        }
        if (sysType === sdk.OsEventTypeList.LONG_PRESS_RELEASE_EVENT) {
          if (handlers.onAuto) handlers.onAuto();
          return;
        }
        if (sysType === sdk.OsEventTypeList.CLICK_EVENT || textType === sdk.OsEventTypeList.CLICK_EVENT) {
          if (handlers.onTap) handlers.onTap();
          return;
        }
        if (sysType === sdk.OsEventTypeList.SYSTEM_EXIT_EVENT || sysType === sdk.OsEventTypeList.ABNORMAL_EXIT_EVENT) {
          disposed = true;
          try { unsubscribe(); } catch (err) { /* noop */ }
        }
      });

      return {
        mode: 'even',
        sdk: sdk,
        bridge: bridge,
        /** 텍스트 컨테이너를 전체 리드로우 없이 갱신(최대 2,000자) */
        render: function (content) {
          return bridge.textContainerUpgrade(
            new sdk.TextContainerUpgrade({
              containerID: CONTAINER_ID,
              containerName: CONTAINER_NAME,
              content: content
            })
          );
        },
        /** G2 마이크 캡처 시작: 성공하면 true. PCM은 cb(audioEvent)로 흘러온다. */
        startAudio: function (cb) {
          audioListener = cb || null;
          if (typeof bridge.audioControl !== 'function') {
            audioListener = null;
            return Promise.resolve(false);
          }
          var source = (sdk.AudioInputSource && sdk.AudioInputSource.Glasses) || 'glasses';
          return Promise.resolve()
            .then(function () { return bridge.audioControl(true, source); })
            .then(function (ok) {
              if (ok === false) { audioListener = null; return false; }
              return true;
            })
            .catch(function (err) {
              console.warn('[even] audioControl(true) 오류:', err);
              audioListener = null;
              return false;
            });
        },
        /** G2 마이크 캡처 중지 */
        stopAudio: function () {
          audioListener = null;
          if (typeof bridge.audioControl !== 'function') return Promise.resolve(false);
          return Promise.resolve()
            .then(function () { return bridge.audioControl(false); })
            .then(function (ok) { return ok !== false; })
            .catch(function (err) {
              console.warn('[even] audioControl(false) 오류:', err);
              return false;
            });
        },
        audioActive: function () { return !!audioListener; },
        /** 루트 페이지 종료는 시스템 확인 다이얼로그(exitMode=1) 사용 */
        exit: function () {
          if (audioListener) { try { bridge.audioControl(false); } catch (err) { /* noop */ } audioListener = null; }
          return bridge.shutDownPageContainer(1);
        },
        dismiss: function () {
          return bridge.shutDownPageContainer(0);
        },
        deviceInfo: function () {
          return bridge.getDeviceInfo ? bridge.getDeviceInfo().catch(function () { return null; }) : Promise.resolve(null);
        },
        dispose: function () {
          disposed = true;
          audioListener = null;
          try { unsubscribe(); } catch (err) { /* noop */ }
        }
      };
    } catch (err) {
      console.warn('[even] 안경 화면 초기화 실패:', err);
      return null;
    }
  }

  global.EvenBridge = {
    isEvenWebView: isEvenWebView,
    connect: connect,
    encodeWav: encodeWav,
    toBytes: toBytes,
    concatBytes: concatBytes,
    uploadVoiceQuery: uploadVoiceQuery,
    queryVoiceText: queryVoiceText,
    VOICE_QUERY_URL: VOICE_QUERY_URL,
    VOICE_SAMPLE_RATE: VOICE_SAMPLE_RATE,
    MENU_ITEMS: MENU_ITEMS
  };
})(window);
