(() => {
    const root = document.getElementById('mosaic');
    const view = document.getElementById('viewport');
    const flyLayer = document.getElementById('flylayer');
    const plane = document.getElementById('plane');
    let content = document.getElementById('content');
    if (!content) {
        content = document.createElement('div');
        content.id = 'content';
        content.className = 'mosaic__content';
        while (plane.firstChild) content.appendChild(plane.firstChild);
        plane.appendChild(content);
    }

    /* Params */
    const COLS = 22, PER_COL = 9, ZOOMS = [1.0, 0.5, 0.3];
    let zoomIdx = 0;
    const LERP_POS = 0.18, LERP_SCALE = 0.20, INERTIA = 0.98, EPS = 1e-6;

    /* синхрон з CSS */
    const PANEL_DUR_MS = 800;
    const FLY_DUR = 800;
    const FLY_EASE = 'cubic-bezier(.34,.04,.98,.97)'; // твоя крива

    const CLONE_FADE_MS = 140;
    const CLONE_FADE_DELAY_MS = 20;

    const REVEAL_ONCE = true;        // показати один раз і залишити видимим
    const REVEAL_MARGIN_PX = 8;      // є невеликий запас від країв viewport
    const VISIBILITY_CHECK_SKIP = 3; // перевіряти кожен 3-й кадр для економії

    const TAP_DIST = 4, TAP_TIME = 300;

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
    const snap = (v) => Math.round(v * devicePixelRatio) / devicePixelRatio;

    function rectContentBox(el) {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        const pl = parseFloat(cs.paddingLeft) || 0;
        const pr = parseFloat(cs.paddingRight) || 0;
        const pt = parseFloat(cs.paddingTop) || 0;
        const pb = parseFloat(cs.paddingBottom) || 0;
        const left = r.left + bl + pl;
        const top = r.top + bt + pt;
        const width = Math.max(0, r.width - bl - br - pl - pr);
        const height = Math.max(0, r.height - bt - bb - pt - pb);
        return {left, top, width, height, right: left + width, bottom: top + height};
    }

    function parseCssMs(s) {
        const first = String(s).split(',')[0].trim();
        if (first.endsWith('ms')) return parseFloat(first);
        if (first.endsWith('s')) return parseFloat(first) * 1000;
        const n = parseFloat(first);
        return isNaN(n) ? PANEL_DUR_MS : n;
    }

    function waitTransition(el, prop = 'transform', fallbackMs = PANEL_DUR_MS + 200) {
        return new Promise(resolve => {
            let done = false;
            const tidy = () => {
                if (done) return;
                done = true;
                el.removeEventListener('transitionend', onEnd);
                clearTimeout(to);
                resolve();
            };
            const onEnd = (e) => {
                if (e.target === el && e.propertyName === prop) tidy();
            };
            const dur = parseCssMs(getComputedStyle(el).transitionDuration) + 80;
            const to = setTimeout(tidy, Math.max(dur, fallbackMs));
            el.addEventListener('transitionend', onEnd);
        });
    }

    function measureFinal(panelBox) {
        const keep = {
            vis: root.style.visibility,
            p: panel.style.transition,
            v: view.style.transition,
            f: flyLayer.style.transition
        };
        root.style.visibility = 'hidden';
        panel.style.transition = 'none';
        view.style.transition = 'none';
        flyLayer.style.transition = 'none';

        root.classList.add('is-panel');
        const layerFinal = flyLayer.getBoundingClientRect();
        const to = rectContentBox(panelBox);

        root.classList.remove('is-panel');
        void panel.offsetHeight;
        panel.style.transition = keep.p || '';
        view.style.transition = keep.v || '';
        flyLayer.style.transition = keep.f || '';
        root.style.visibility = keep.vis || '';

        return {layerFinal, to};
    }

    /* Build grid */
    function collectCards() {
        const host = document.getElementById('mosaic-sources');
        return host ? Array.from(host.querySelectorAll('.card')) : [];
    }

    function buildGrid(cards) {
        content.innerHTML = '';
        const n = cards.length;
        if (!n) return;
        for (let c = 0; c < COLS; c++) {
            const col = document.createElement('div');
            col.className = 'col';
            for (let r = 0; r < PER_COL; r++) {
                const clone = cards[(c * PER_COL + r) % n].cloneNode(true);
                col.appendChild(clone);
            }
            content.appendChild(col);
        }
    }

    /* Name bubble */
    const nameBubble = document.createElement('div');
    nameBubble.className = 'mosaic__name';
    document.body.appendChild(nameBubble);
    const showName = (t, x, y) => {
        nameBubble.textContent = t;
        nameBubble.style.left = x + 'px';
        nameBubble.style.top = y + 'px';
        nameBubble.classList.add('_show');
    };
    const hideName = () => nameBubble.classList.remove('_show');

    /* Panel refs */
    const panel = document.getElementById('panel');
    const panelImg = panel.querySelector('.mosaic__panel-img img');
    const panelBox = panel.querySelector('.mosaic__panel-img');
    const panelTitle = panel.querySelector('.mosaic__panel-title');
    const panelCTA = panel.querySelector('.mosaic__panel-cta');
    const panelClose = panel.querySelector('.mosaic__panel-close');

    let flyImg = null, isOpen = false, isAnimating = false;
    let activeCard = null;

    function preload(src) {
        return new Promise((resolve) => {
            if (!src) {
                resolve();
                return;
            }
            const im = new Image();
            im.onload = () => resolve();
            im.onerror = () => resolve();
            if ('decode' in im) {
                im.src = src;
                im.decode().then(resolve).catch(resolve);
            } else {
                im.src = src;
            }
        });
    }

    /* ===== ПАРАЛЕЛЬНЕ ВІДКРИТТЯ (панель + клон) з показом у момент прильоту ===== */
    async function openPanelFromCard(card) {
        if (isOpen || isAnimating) return;
        isAnimating = true;
        root.classList.add('is-animating');

        if (activeCard) {
            activeCard.classList.remove('is-active');
        }
        activeCard = card;
        activeCard.classList.add('is-active');

        const img = card.querySelector('img');
        const src = img?.getAttribute('src') || '';
        const name = card.getAttribute('data-name') || card.dataset.name || (img?.getAttribute('alt') || '').trim();
        const link = card.getAttribute('data-link') || card.dataset.link || '';

        panelImg.src = src;
        panelImg.alt = name || '';
        panelTitle.textContent = name || '';
        if (link) {
            panelCTA.href = link;
            panelCTA.textContent = 'Buy product';
            panelCTA.style.display = 'inline-flex';
        } else {
            panelCTA.removeAttribute('href');
            panelCTA.style.display = 'none';
        }
        panelImg.style.opacity = '0';
        await preload(src);

        const from = img.getBoundingClientRect();
        const layer0 = flyLayer.getBoundingClientRect();
        const startX = snap(from.left - layer0.left);
        const startY = snap(from.top - layer0.top);

        flyImg = document.createElement('img');
        flyImg.className = 'mosaic__fly';
        flyImg.src = src;
        flyImg.style.width = snap(from.width) + 'px';
        flyImg.style.height = snap(from.height) + 'px';
        flyImg.style.transition = 'none';
        flyImg.style.transform = `translate3d(${startX}px, ${startY}px, 0)`;
        flyLayer.appendChild(flyImg);

        const prevVis = img.style.visibility;
        img.style.visibility = 'hidden';

        const {layerFinal, to} = measureFinal(panelBox);
        const endX = snap(to.left - layerFinal.left);
        const endY = snap(to.top - layerFinal.top);

        await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        root.classList.add('is-panel');
        panel.setAttribute('aria-hidden', 'false');

        flyImg.style.transition = [
            `transform ${FLY_DUR}ms ${FLY_EASE}`,
            `width ${FLY_DUR}ms ${FLY_EASE}`,
            `height ${FLY_DUR}ms ${FLY_EASE}`,
            `opacity ${CLONE_FADE_MS}ms linear`
        ].join(', ');
        flyImg.style.transform = `translate3d(${endX}px, ${endY}px, 0)`;
        flyImg.style.width = snap(to.width) + 'px';
        flyImg.style.height = snap(to.height) + 'px';

        await Promise.all([
            waitTransition(panel, 'transform'),
            waitTransition(flyImg, 'transform', FLY_DUR + 60)
        ]);

        panelImg.style.opacity = '1';
        setTimeout(() => {
            if (flyImg) flyImg.style.opacity = '0';
        }, CLONE_FADE_DELAY_MS);

        await waitTransition(flyImg, 'opacity', CLONE_FADE_MS + 40);
        flyImg?.remove();
        flyImg = null;

        img.style.visibility = prevVis || '';
        isOpen = true;
        isAnimating = false;
        root.classList.remove('is-animating');
    }

    /* ===== Закриття ===== */
    function closePanel() {
        if (!isOpen && !isAnimating) return;

        if (flyImg) {
            flyImg.remove();
            flyImg = null;
        }

        isAnimating = true;
        root.classList.add('is-animating');
        root.classList.remove('is-panel');
        panel.setAttribute('aria-hidden', 'true');

        Promise.all([
            waitTransition(panel, 'transform'),
            waitTransition(view, 'transform')
        ]).finally(() => {
            if (activeCard) {
                activeCard.classList.remove('is-active');
                activeCard = null;
            }
            isOpen = false;
            isAnimating = false;
            root.classList.remove('is-animating');
            void panel.offsetHeight;
        });
    }

    /* UI / навігація — захист від дублювання слухача */
    if (!panelClose.dataset.bound) {
        panelClose.addEventListener('click', closePanel);
        panelClose.dataset.bound = '1';
    }
    window.addEventListener('keydown', e => {
        if (e.key === 'Escape') closePanel();
    });

    /* ===== Drag/Zoom як було ===== */
    const cur = {x: 0, y: 0, s: ZOOMS[zoomIdx]}, target = {x: 0, y: 0, s: ZOOMS[zoomIdx]}, vel = {x: 0, y: 0};

    function applyTransform() {
        plane.style.transform = `translate(-50%,-50%) translate3d(${cur.x}px,${cur.y}px,0)`;
        content.style.transform = `scale(${cur.s})`;
    }

    function getBounds() {
        const r = content.getBoundingClientRect(), vw = view.clientWidth, vh = view.clientHeight;
        const maxX = Math.max(0, (r.width - vw) / 2), maxY = Math.max(0, (r.height - vh) / 2);
        return {minX: -maxX, maxX: maxX, minY: -maxY, maxY: maxY};
    }

    function clampToBounds() {
        const b = getBounds();
        cur.x = clamp(cur.x, b.minX, b.maxX);
        cur.y = clamp(cur.y, b.minY, b.maxY);
        target.x = clamp(target.x, b.minX, b.maxX);
        target.y = clamp(target.y, b.minY, b.maxY);
    }

    function centerView() {
        cur.x = target.x = 0;
        cur.y = target.y = 0;
    }

    let dragging = false, downX = 0, downY = 0, startX = 0, startY = 0, lastX = 0, lastY = 0, downT = 0,
        downCard = null;

    view.addEventListener('pointerdown', e => {
        if (root.classList.contains('is-panel') || root.classList.contains('is-animating')) return;
        dragging = true;
        view.setPointerCapture(e.pointerId);
        downX = lastX = e.clientX;
        downY = lastY = e.clientY;
        downT = performance.now();
        startX = cur.x;
        startY = cur.y;
        vel.x = vel.y = 0;
        hideName();
        downCard = e.target.closest('.card');
        if (downCard && !content.contains(downCard)) downCard = null;
    });

    view.addEventListener('pointermove', e => {
        if (root.classList.contains('is-panel') || root.classList.contains('is-animating')) {
            hideName();
            return;
        }
        if (!dragging) {
            const card = e.target.closest('.card');
            if (card && content.contains(card)) {
                const n = card.getAttribute('data-name') || card.dataset.name || (card.querySelector('img')?.getAttribute('alt') || '').trim();
                if (n) showName(n, e.clientX, e.clientY); else hideName();
            } else hideName();
            return;
        }
        const dx = e.clientX - downX, dy = e.clientY - downY, b = getBounds();
        cur.x = clamp(startX + dx, b.minX, b.maxX);
        cur.y = clamp(startY + dy, b.minY, b.maxY);
        target.x = cur.x;
        target.y = cur.y;
        vel.x = e.clientX - lastX;
        vel.y = e.clientY - lastY;
        lastX = e.clientX;
        lastY = e.clientY;
        applyTransform();
    });

    function onPointerEnd(e) {
        if (!dragging) return;
        view.releasePointerCapture?.(e.pointerId);
        dragging = false;

        const tick = () => {
            if (dragging) return;
            vel.x *= INERTIA;
            vel.y *= INERTIA;
            target.x += vel.x;
            target.y += vel.y;
            clampToBounds();
            if (Math.abs(vel.x) > 0.1 || Math.abs(vel.y) > 0.1) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);

        const dt = performance.now() - downT, dist = Math.hypot(e.clientX - downX, e.clientY - downY);
        if (dt <= TAP_TIME && dist <= TAP_DIST && downCard) openPanelFromCard(downCard);
        downCard = null;
    }

    view.addEventListener('pointerup', onPointerEnd);
    view.addEventListener('pointercancel', onPointerEnd);
    view.addEventListener('pointerleave', () => {
        if (!dragging) hideName();
    });

    function zoomToIndexKeepCenter(nextIdx) {
        const newIdx = clamp(nextIdx, 0, ZOOMS.length - 1), prevS = cur.s, nextS = ZOOMS[newIdx];
        if (nextS === prevS) return;
        const Cx = (0 - cur.x) / (prevS + EPS), Cy = (0 - cur.y) / (prevS + EPS);
        target.s = nextS;
        target.x = cur.x + (prevS - nextS) * Cx;
        target.y = cur.y + (prevS - nextS) * Cy;
        zoomIdx = newIdx;
        clampToBounds();
        hideName();
        updateZoomButtons();
    }

    const ui = document.querySelector('.mosaic__ui');
    const btnZoomIn = ui.querySelector('[data-zoom="in"]');
    const btnZoomOut = ui.querySelector('[data-zoom="out"]');

    function updateZoomButtons() {
        // скидаємо
        btnZoomIn.classList.remove('is-disabled');
        btnZoomOut.classList.remove('is-disabled');

        // якщо максимум (1.0 або перший елемент)
        if (zoomIdx === 0) btnZoomIn.classList.add('is-disabled');
        // якщо мінімум (останній елемент)
        if (zoomIdx === ZOOMS.length - 1) btnZoomOut.classList.add('is-disabled');
    }

    updateZoomButtons();
    ui?.addEventListener('click', e => {
        const b = e.target.closest('.btn');
        if (!b) return;
        e.stopPropagation();
        if (b.dataset.zoom === 'in') zoomToIndexKeepCenter(zoomIdx - 1);
        else if (b.dataset.zoom === 'out') zoomToIndexKeepCenter(zoomIdx + 1);
    });

    /* ===== Reveal on viewport enter ===== */
    let cards = [];
    let frameCount = 0;

    function collectAllCards() {
        cards = Array.from(content.querySelectorAll('.card'));
        // Початково всі без _seen (щоб працювало навіть після rebuild)
        cards.forEach(c => c.classList.remove('_seen'));
    }

    function isIntersectingViewport(el, vp) {
        const r = el.getBoundingClientRect();
        // перетин по обох осях з невеликим запасом
        return (
            r.right > vp.left + REVEAL_MARGIN_PX &&
            r.left < vp.right - REVEAL_MARGIN_PX &&
            r.bottom > vp.top + REVEAL_MARGIN_PX &&
            r.top < vp.bottom - REVEAL_MARGIN_PX
        );
    }

    function checkVisibility() {
        const vp = view.getBoundingClientRect();
        for (const card of cards) {
            if (REVEAL_ONCE && card.classList.contains('_seen')) continue;
            if (isIntersectingViewport(card, vp)) {
                card.classList.add('_seen');
            } else if (!REVEAL_ONCE) {
                card.classList.remove('_seen');
            }
        }
    }

    function rafLoop() {
        if (!dragging) {
            cur.x += (target.x - cur.x) * LERP_POS;
            cur.y += (target.y - cur.y) * LERP_POS;
            cur.s += (target.s - cur.s) * LERP_SCALE;
            if (Math.abs(target.x - cur.x) < EPS) cur.x = target.x;
            if (Math.abs(target.y - cur.y) < EPS) cur.y = target.y;
            if (Math.abs(target.s - cur.s) < EPS) cur.s = target.s;
            clampToBounds();
            applyTransform();
        }
        // перевіряємо видимість не кожен кадр — для продуктивності
        frameCount = (frameCount + 1) % VISIBILITY_CHECK_SKIP;
        if (frameCount === 0) checkVisibility();

        requestAnimationFrame(rafLoop);
    }

    /* init */
    const src = collectCards();
    buildGrid(src);
    collectAllCards();
    centerView();
    clampToBounds();
    applyTransform();
    checkVisibility(); // первинна перевірка
    requestAnimationFrame(rafLoop);

    // На resize — оновити видимість (і кутові випадки)
    window.addEventListener('resize', () => {
        clampToBounds();
        applyTransform();
        checkVisibility();
        hideName();
    });

    // Захист від дублювання слухача (вже доданий вище для close)
    if (!panelClose.dataset.bound) {
        panelClose.addEventListener('click', closePanel);
        panelClose.dataset.bound = '1';
    }
})();