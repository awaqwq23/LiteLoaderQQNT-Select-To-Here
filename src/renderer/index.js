// Renderer entry for QQ Select-To-Here (LiteLoaderQQNT v4)
// Adds Mobile-QQ-style "选择到这里" range selection & Shift+Click range selection
// in multi-select chat mode. Compatible with QQNT native Light/Dark & third-party themes (Telegram Theme, etc.).

const api = window.qq_select_to_here;

let config = {
    enableHoverButton: true,
    enableShiftClick: true,
    showToast: true,
};

function ensureStyleLoaded() {
    const pluginPath = LiteLoader?.plugins?.qq_select_to_here?.path?.plugin?.replaceAll("\\", "/");
    if (!pluginPath || document.head?.querySelector(".qqsth-css")) return;
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.className = "qqsth-css";
    link.href = `local:///${pluginPath}/src/renderer/style.css`;
    document.head.appendChild(link);
}

let _toastEl = null;
let _toastTimer = null;
function showToast(text) {
    if (!config.showToast || !text) return;
    if (!_toastEl || !_toastEl.isConnected) {
        _toastEl = document.createElement("div");
        _toastEl.className = "qqsth-toast";
        document.body.appendChild(_toastEl);
    }
    _toastEl.textContent = text;
    _toastEl.classList.add("show");
    if (_toastTimer) clearTimeout(_toastTimer);
    _toastTimer = setTimeout(() => {
        _toastEl?.classList.remove("show");
    }, 1800);
}

// =========================================================================
// QQNT Multi-Select Detection & DOM/Store Helpers
// =========================================================================
function getMsgListEl() {
    return document.querySelector(".ml-list");
}

function getCheckboxInRow(row) {
    if (!row) return null;
    return row.querySelector(
        ".q-checkbox, input[type='checkbox'], [class*='msg-checkbox'], [class*='select-checkbox'], [role='checkbox']"
    );
}

function isCheckboxChecked(cb) {
    if (!cb) return false;
    if (cb.tagName === "INPUT") return Boolean(cb.checked);
    const innerInput = cb.querySelector("input[type='checkbox']");
    if (innerInput) return Boolean(innerInput.checked);
    const cls = String(cb.className || "");
    if (/\bis-checked\b|--checked\b|\bchecked\b/.test(cls)) return true;
    if (cb.getAttribute("aria-checked") === "true") return true;
    if (cb.querySelector(".is-checked, [class*='--checked'], [aria-checked='true']")) return true;
    return false;
}

function isElementVisible(el) {
    if (!el) return false;
    const st = getComputedStyle(el);
    if (st.display === "none" || st.visibility === "hidden" || parseFloat(st.opacity) === 0) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
}

function isRowSelectable(row) {
    if (!row || !row.id) return false;
    const cb = getCheckboxInRow(row);
    return isElementVisible(cb);
}

function isMultiSelectActive() {
    const msgList = getMsgListEl();
    if (!msgList) return false;
    const cb = msgList.querySelector(".ml-item .q-checkbox, .ml-item input[type='checkbox']");
    if (isElementVisible(cb)) return true;
    const forwardOps = document.querySelector(".chat-input-area .forward-ops");
    return isElementVisible(forwardOps);
}

function isSelfMessageRow(row) {
    if (!row) return false;
    if (row.classList.contains("self-single") || row.classList.contains("self-head") || row.classList.contains("self-body") || row.classList.contains("self-tail")) {
        return true;
    }
    return Boolean(row.querySelector(".message-container--self, .message-container--align-right"));
}

function getCurMsgsArray() {
    try {
        const appEl = document.getElementById("app") || window.app;
        const arr = appEl?.__vue_app__?.config?.globalProperties?.$store?.state?.aio_chatMsgArea?.msgListRef?.curMsgs;
        if (Array.isArray(arr) && arr.length) return arr;
    } catch { /* ignore */ }
    return [];
}

function getDomSelectableRows() {
    const msgList = getMsgListEl();
    if (!msgList) return [];
    const items = Array.from(msgList.querySelectorAll(".ml-item[id]")).filter(isRowSelectable);
    // Sort visually top-to-bottom so DOM order always matches screen order (handles QQNT reverse flex/virtual layouts)
    return items.sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
}

function findScrollContainer(msgList) {
    if (!msgList) return null;
    let cur = msgList;
    while (cur && cur !== document.body) {
        if (cur.scrollHeight > cur.clientHeight + 20) {
            const ov = getComputedStyle(cur).overflowY;
            if (ov === "auto" || ov === "scroll" || ov === "overlay") return cur;
        }
        cur = cur.parentElement;
    }
    return document.querySelector(".ml-area .q-scroll-view, .ml-root, .ml-area") || msgList.parentElement;
}

function clickCheckboxElement(cb) {
    if (!cb) return;
    const target = cb.querySelector("input[type='checkbox']") || cb;
    target.click();
}

function nextFrame() {
    return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

// =========================================================================
// Core State: Anchor Message & Range Selection Engine
// =========================================================================
let anchorMsgId = "";
let anchorTimer = null;
let isSweeping = false;

function clearInjectedMarkers() {
    for (const n of document.querySelectorAll(".qqsth-btn, .qqsth-anchor-tag")) {
        n.remove();
    }
    for (const h of document.querySelectorAll(".qqsth-host")) {
        h.classList.remove("qqsth-host");
    }
}

function renderAnchorBadge() {
    for (const old of document.querySelectorAll(".qqsth-anchor-tag")) old.remove();
    if (!anchorMsgId || !isMultiSelectActive()) return;
    const row = document.getElementById(anchorMsgId);
    if (!row || !isRowSelectable(row)) return;
    row.classList.add("qqsth-host");
    const posClass = isSelfMessageRow(row) ? "pos-left" : "pos-right";
    const tag = document.createElement("span");
    tag.className = `qqsth-anchor-tag ${posClass}`;
    tag.textContent = "起点";
    row.appendChild(tag);
}

function syncAnchorFromDomIfMissing() {
    if (!isMultiSelectActive()) {
        if (anchorMsgId) {
            anchorMsgId = "";
            clearInjectedMarkers();
        }
        return "";
    }
    if (anchorMsgId) {
        const curMsgs = getCurMsgsArray();
        const stillInChat = !curMsgs.length || curMsgs.some((m) => String(m?.id) === anchorMsgId);
        if (stillInChat) return anchorMsgId;
        anchorMsgId = "";
    }
    const rows = getDomSelectableRows();
    for (const row of rows) {
        const cb = getCheckboxInRow(row);
        if (isCheckboxChecked(cb)) {
            anchorMsgId = row.id;
            renderAnchorBadge();
            return anchorMsgId;
        }
    }
    return "";
}

/**
 * Select all selectable messages between `anchorMsgId` and `targetRow.id` (inclusive).
 * Supports both in-viewport instant selection AND long ranges spanning virtual scroll!
 */
async function selectRangeTo(targetRow) {
    if (isSweeping || !targetRow || !targetRow.id) return;
    const targetId = targetRow.id;
    const anchor = syncAnchorFromDomIfMissing();
    if (!anchor || anchor === targetId) {
        // Ensure target itself is checked and becomes the new anchor
        const cb = getCheckboxInRow(targetRow);
        if (cb && !isCheckboxChecked(cb)) clickCheckboxElement(cb);
        anchorMsgId = targetId;
        renderAnchorBadge();
        return;
    }

    isSweeping = true;
    try {
        // Path 1: Fast path — both anchor and target are currently rendered in DOM!
        const domRows = getDomSelectableRows();
        const domAnchorIdx = domRows.findIndex((r) => r.id === anchor);
        const domTargetIdx = domRows.findIndex((r) => r.id === targetId);

        if (domAnchorIdx !== -1 && domTargetIdx !== -1) {
            const lo = Math.min(domAnchorIdx, domTargetIdx);
            const hi = Math.max(domAnchorIdx, domTargetIdx);
            let newlyChecked = 0;
            for (let i = lo; i <= hi; i++) {
                const cb = getCheckboxInRow(domRows[i]);
                if (cb && !isCheckboxChecked(cb)) {
                    clickCheckboxElement(cb);
                    newlyChecked++;
                }
            }
            const totalInRange = hi - lo + 1;
            anchorMsgId = targetId;
            renderAnchorBadge();
            showToast(newlyChecked > 0 ? `已选择区间共 ${totalInRange} 条消息（新增 ${newlyChecked} 条）` : `区间内 ${totalInRange} 条消息已全部选中`);
            return;
        }

        // Path 2: Long-range virtual scroll path — anchor is scrolled out of DOM!
        const curMsgs = getCurMsgsArray();
        const curAnchorIdx = curMsgs.findIndex((m) => String(m?.id) === anchor);
        const curTargetIdx = curMsgs.findIndex((m) => String(m?.id) === targetId);

        if (curAnchorIdx === -1 || curTargetIdx === -1) {
            // Fallback: anchor not found in loaded curMsgs (e.g. switched chat) -> reset anchor to target
            const cb = getCheckboxInRow(targetRow);
            if (cb && !isCheckboxChecked(cb)) clickCheckboxElement(cb);
            anchorMsgId = targetId;
            renderAnchorBadge();
            showToast("起点消息已不在当前记录中，已重设为新起点");
            return;
        }

        const lo = Math.min(curAnchorIdx, curTargetIdx);
        const hi = Math.max(curAnchorIdx, curTargetIdx);
        const rangeIds = new Set();
        for (let i = lo; i <= hi; i++) {
            const m = curMsgs[i];
            if (!m?.id) continue;
            // Skip non-selectable gray/system notifications (5, 19)
            if ([5, 19].includes(m?.data?.msgType)) continue;
            rangeIds.add(String(m.id));
        }

        const msgList = getMsgListEl();
        const scroller = findScrollContainer(msgList);
        if (!scroller) {
            const cb = getCheckboxInRow(targetRow);
            if (cb && !isCheckboxChecked(cb)) clickCheckboxElement(cb);
            anchorMsgId = targetId;
            renderAnchorBadge();
            return;
        }

        const origScrollTop = scroller.scrollTop;
        let newlyChecked = 0;
        const visitedChecked = new Set();

        const checkVisibleInRange = () => {
            let sawAnchor = false;
            for (const r of getDomSelectableRows()) {
                if (r.id === anchor) sawAnchor = true;
                if (!rangeIds.has(r.id)) continue;
                const cb = getCheckboxInRow(r);
                if (cb) {
                    if (!isCheckboxChecked(cb)) {
                        clickCheckboxElement(cb);
                        newlyChecked++;
                    }
                    visitedChecked.add(r.id);
                }
            }
            return sawAnchor;
        };

        // Determine scroll direction toward anchor based on curMsgs order
        // Check if curMsgs is newest-first or oldest-first by comparing two rendered DOM items
        let scrollStepSign = curAnchorIdx < curTargetIdx ? -1 : 1;
        if (domRows.length >= 2) {
            const firstCurIdx = curMsgs.findIndex((m) => String(m?.id) === domRows[0].id);
            const lastCurIdx = curMsgs.findIndex((m) => String(m?.id) === domRows[domRows.length - 1].id);
            if (firstCurIdx !== -1 && lastCurIdx !== -1 && firstCurIdx !== lastCurIdx) {
                const topHasHigherIdx = firstCurIdx > lastCurIdx;
                // If top of screen has higher curMsgs index, then anchorIdx > targetIdx means scroll UP (-1)
                scrollStepSign = topHasHigherIdx
                    ? (curAnchorIdx > curTargetIdx ? -1 : 1)
                    : (curAnchorIdx < curTargetIdx ? -1 : 1);
            }
        }

        checkVisibleInRange();
        const stepPx = Math.max(180, Math.floor(scroller.clientHeight * 0.65));

        for (let step = 0; step < 65; step++) {
            const prevTop = scroller.scrollTop;
            const nextTop = Math.max(0, Math.min(scroller.scrollHeight - scroller.clientHeight, prevTop + scrollStepSign * stepPx));
            scroller.scrollTop = nextTop;
            scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
            await nextFrame();
            await nextFrame();
            const reachedAnchor = checkVisibleInRange();
            if (reachedAnchor || Math.abs(scroller.scrollTop - prevTop) < 2) {
                break;
            }
        }

        // Restore scroll position back near target so user doesn't lose their place
        scroller.scrollTop = origScrollTop;
        scroller.dispatchEvent(new Event("scroll", { bubbles: false }));
        await nextFrame();
        checkVisibleInRange();

        anchorMsgId = targetId;
        renderAnchorBadge();
        showToast(`已跨屏选择区间共 ${visitedChecked.size} 条消息（新增 ${newlyChecked} 条）`);
    } finally {
        isSweeping = false;
    }
}

// =========================================================================
// Event Delegation (Zero MutationObserver Overhead!)
// =========================================================================
function initChatRangeSelector() {
    ensureStyleLoaded();

    // 1. Track clicks on checkboxes & Shift+Click range selection
    document.addEventListener(
        "click",
        (e) => {
            if (isSweeping) return;
            if (!location.hash.includes("#/main/message") && !location.hash.includes("#/chat")) return;
            const target = e.target;
            if (!(target instanceof Element)) return;
            if (target.closest(".qqsth-btn")) return;

            // Detect closing multi-select bar
            if (target.closest(".forward-ops")) {
                setTimeout(() => {
                    if (!isMultiSelectActive()) {
                        anchorMsgId = "";
                        clearInjectedMarkers();
                    }
                }, 120);
                return;
            }

            const row = target.closest(".ml-list .ml-item[id]");
            if (!row || !isMultiSelectActive() || !isRowSelectable(row)) {
                if (anchorMsgId && !isMultiSelectActive()) {
                    anchorMsgId = "";
                    clearInjectedMarkers();
                }
                return;
            }

            // Shift + Click anywhere on a selectable message row -> immediate "选择到这里"
            if (config.enableShiftClick && e.shiftKey) {
                const existingAnchor = syncAnchorFromDomIfMissing();
                if (existingAnchor && existingAnchor !== row.id) {
                    e.preventDefault();
                    e.stopPropagation();
                    selectRangeTo(row);
                    return;
                }
            }

            // Normal checkbox click -> update anchor after QQNT toggles the checkbox state
            if (anchorTimer) clearTimeout(anchorTimer);
            anchorTimer = setTimeout(() => {
                if (!isMultiSelectActive()) {
                    anchorMsgId = "";
                    clearInjectedMarkers();
                    return;
                }
                const cb = getCheckboxInRow(row);
                if (cb && isCheckboxChecked(cb)) {
                    anchorMsgId = row.id;
                    renderAnchorBadge();
                } else if (row.id === anchorMsgId) {
                    // User unchecked the anchor -> fall back to another checked row if any
                    anchorMsgId = "";
                    syncAnchorFromDomIfMissing();
                    renderAnchorBadge();
                }
            }, 60);
        },
        true
    );

    // 2. Lazily inject "选择到这里" hover button on selectable message rows during multi-select
    document.addEventListener(
        "pointerover",
        (e) => {
            if (!config.enableHoverButton || isSweeping) return;
            if (!location.hash.includes("#/main/message") && !location.hash.includes("#/chat")) return;
            const target = e.target;
            if (!(target instanceof Element)) return;
            if (target.closest(".qqsth-btn")) return;

            const row = target.closest(".ml-list .ml-item[id]");
            if (!row) return;

            if (!isMultiSelectActive()) {
                if (anchorMsgId || document.querySelector(".qqsth-btn")) {
                    anchorMsgId = "";
                    clearInjectedMarkers();
                }
                return;
            }

            if (!isRowSelectable(row)) return;
            const anchor = syncAnchorFromDomIfMissing();
            if (!anchor || row.id === anchor) {
                // Remove stale button on anchor itself
                row.querySelector(":scope > .qqsth-btn")?.remove();
                return;
            }

            // Keep only one active floating button at a time for ultra-clean DOM
            for (const oldBtn of document.querySelectorAll(".qqsth-btn")) {
                if (oldBtn.parentElement !== row) oldBtn.remove();
            }

            if (row.querySelector(":scope > .qqsth-btn")) return;

            row.classList.add("qqsth-host");
            const posClass = isSelfMessageRow(row) ? "pos-left" : "pos-right";
            const btn = document.createElement("button");
            btn.type = "button";
            btn.className = `qqsth-btn ${posClass}`;
            btn.title = "选中从起点消息到当前消息之间的全部聊天记录（也可 Shift+点击）";
            btn.innerHTML = `<span class="qqsth-btn-icon">↕</span><span>选择到这里</span>`;
            btn.addEventListener("mousedown", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
            });
            btn.addEventListener("click", (ev) => {
                ev.preventDefault();
                ev.stopPropagation();
                selectRangeTo(row);
            });
            row.appendChild(btn);
        },
        true
    );

    // 3. Reset anchor on route/chat change
    const resetOnNav = () => {
        anchorMsgId = "";
        clearInjectedMarkers();
    };
    window.addEventListener("hashchange", resetOnNav);
    if (window.navigation) {
        navigation.addEventListener("navigatesuccess", resetOnNav);
    }
}

try {
    if (api) {
        api.getConfig().then((c) => { if (c) config = c; }).catch(() => {});
        api.onConfigChanged((c) => { if (c) config = c; });
    }
    if (location.pathname === "/renderer/index.html") {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", initChatRangeSelector, { once: true });
        } else {
            initChatRangeSelector();
        }
    }
} catch { /* ignore */ }

// =========================================================================
// Settings Page (设置 -> LiteLoaderQQNT -> 聊天记录选择到这里)
// =========================================================================
export const onSettingWindowCreated = async (view) => {
    ensureStyleLoaded();
    if (api) {
        try {
            config = await api.getConfig();
        } catch { /* ignore */ }
    }

    const wrap = document.createElement("div");
    wrap.className = "qqsth-settings";

    const card = document.createElement("div");
    card.className = "qqsth-card";

    const title = document.createElement("div");
    title.className = "qqsth-title";
    title.textContent = "聊天记录「选择到这里」";

    const desc = document.createElement("div");
    desc.className = "qqsth-desc";
    desc.innerHTML =
        '在任意单聊或群聊中右键消息进入「多选」并勾选第一条起点消息后：<br>' +
        '1. 将鼠标悬停到更早或更晚的任意一条消息上，点击浮现的 <b>「↕ 选择到这里」</b> 按钮，即可一键全选中间所有聊天记录（支持跨屏长距离自动滚动勾选）；<br>' +
        '2. 或者按住 <span class="qqsth-kbd">Shift</span> 键直接点击目标消息快速框选区间。<br>' +
        '自动适配 QQ 原生浅/深色主题与 Telegram Theme 等第三方主题，纯本地零风控。';

    card.appendChild(title);
    card.appendChild(desc);

    const makeToggle = (key, label) => {
        const row = document.createElement("label");
        row.className = "qqsth-toggle-row";
        const span = document.createElement("span");
        span.textContent = label;
        const input = document.createElement("input");
        input.type = "checkbox";
        input.checked = Boolean(config[key]);
        input.addEventListener("change", async () => {
            config[key] = input.checked;
            if (api) {
                try {
                    config = await api.updateConfig({ [key]: input.checked });
                } catch { /* ignore */ }
            }
        });
        row.appendChild(span);
        row.appendChild(input);
        return row;
    };

    card.appendChild(makeToggle("enableHoverButton", "多选时在悬停消息上显示「选择到这里」快捷按钮"));
    card.appendChild(makeToggle("enableShiftClick", "支持按住 Shift + 点击目标消息快速框选区间"));
    card.appendChild(makeToggle("showToast", "批量选择完成后显示选中条数提示"));

    wrap.appendChild(card);
    view.innerHTML = "";
    view.appendChild(wrap);
};
