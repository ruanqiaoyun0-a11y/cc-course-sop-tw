/* ============================================================
 * 益智台湾新人培训 · 课程页学习时长埋点脚本（postMessage 回传版）
 *
 * 方案：课程页只负责算「活跃学习时长」，通过 window.opener.postMessage
 *       回传给学习平台（平台同域才有权写云库）。不再引用云 SDK、不直写库，
 *       彻底避开跨域 CORS 限制。
 *
 * 使用方法（6 个课程页的 </body> 前加这一行即可，无需再引云 SDK）：
 *      <script src="./learning-tracker.js"></script>
 *
 * 说明：
 *   - 身份通过 URL 参数 sid 传入（phone_track），由平台跳转自动拼上。
 *   - 只有从平台点开（window.opener 存在）才会上报；直接打开课程页（无 opener）
 *     不产生脏数据。
 *   - 计时口径：仅「页面可见 + 有活跃」的秒数累计；连续 3 分钟无操作暂停。
 *   - 回传时机：每 15 秒心跳 + 页面切走/隐藏 + 离开前各回传一次。
 * ============================================================ */
(function () {
  'use strict';

  var HEARTBEAT_MS = 15 * 1000;   // 每 15 秒回传一次（增量）
  var IDLE_LIMIT_MS = 3 * 60 * 1000; // 连续无操作 3 分钟暂停
  var MIN_SEC = 1;                // 增量不足 1 秒不回传

  // 课程类型：按页面 URL 自动识别
  var COURSE_TYPE_MAP = [
    { re: /cc-course-sop-tw-after/,            type: 'cc_after' },
    { re: /cc-course-sop-tw-service/,          type: 'lp_service' },
    { re: /cc-course-sop-tw-renewal/,          type: 'lp_renew' },
    { re: /cc-course-sop-tw\//,                type: 'cc_before' },
    { re: /vipthink-refund-course/,            type: 'refund' },
    { re: /happy-childhood-quality-check/,     type: 'qc' }
  ];
  function detectCourseType() {
    var href = location.href;
    for (var i = 0; i < COURSE_TYPE_MAP.length; i++) {
      if (COURSE_TYPE_MAP[i].re.test(href)) return COURSE_TYPE_MAP[i].type;
    }
    return null;
  }

  function getParam(name) {
    try {
      var m = location.search.match(new RegExp('[?&]' + name + '=([^&]+)'));
      return m ? decodeURIComponent(m[1]) : '';
    } catch (e) { return ''; }
  }

  // 校验：必须有有效 sid 且是从平台 open 出来的（有 opener）
  var sid = getParam('sid');
  if (!sid || sid.indexOf('_') === -1) { return; }
  if (!window.opener) { return; } // 非从平台点开，不启动
  var parts = sid.split('_');
  var studentPhone = parts[0];
  var studentTrack = parts[1] || '';
  var courseType = detectCourseType();
  if (!courseType) { return; }

  // ── 计时引擎 ─────────────────────────────────────────
  var activeMs = 0;
  var lastActMs = Date.now();
  var lastTick = Date.now();
  var sentMs = 0;
  var idle = false;
  var pageVisible = !(document.hidden);

  function isIdle() { return (Date.now() - lastActMs) > IDLE_LIMIT_MS; }
  function markActive() {
    lastActMs = Date.now();
    if (idle) { idle = false; lastTick = Date.now(); }
  }

  setInterval(function () {
    if (pageVisible && !isIdle()) {
      activeMs += (Date.now() - lastTick);
    }
    lastTick = Date.now();
    if (isIdle() && !idle) { idle = true; }
  }, 1000);

  var throttle = null;
  function signal() {
    if (throttle) return;
    throttle = setTimeout(function () { markActive(); throttle = null; }, 1000);
  }
  ['scroll','click','touchstart','keydown','mousemove','wheel'].forEach(function (ev) {
    window.addEventListener(ev, signal, { passive: true });
  });

  document.addEventListener('visibilitychange', function () {
    pageVisible = !document.hidden;
    if (pageVisible) { markActive(); } else { send(); }
  });

  // ── 回传 ─────────────────────────────────────────────
  function send() {
    if (!window.opener) return;
    var deltaMs = activeMs - sentMs;
    var deltaSec = Math.round(deltaMs / 1000);
    if (deltaSec < MIN_SEC) return;
    sentMs = activeMs;
    var payload = {
      type: 'yizhi_duration',
      student_phone: studentPhone,
      track: studentTrack,
      course_type: courseType,
      duration_sec: deltaSec,
      started_at: new Date(Date.now() - deltaMs).toISOString()
    };
    try {
      window.opener.postMessage(payload, '*');
    } catch (e) { /* 忽略 */ }
  }

  setInterval(send, HEARTBEAT_MS);
  window.addEventListener('pagehide', send);
  window.addEventListener('beforeunload', send);

  markActive();
  lastTick = Date.now();
})();
