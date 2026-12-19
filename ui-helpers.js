// UI scroll-preservation and modal drag helpers.

/* The panels rebuild themselves for every action, and all three of their lists
   scroll. Nothing remembered where they were, so picking one item out of a long
   backpack threw you back to the top of it. */
export const ENG_SCROLL = ['.rpg-items-grid', '.rpg-quest-desc', '.dsp-body'];

export function grabEngScroll() {
    const out = [];
    try {
        ['#rpg-inventory-modal', '#rpg-quest-modal'].forEach(rootSel => {
            const root = document.querySelector(rootSel);
            if (!root) return;
            ENG_SCROLL.forEach(sel => {
                root.querySelectorAll(sel).forEach((el, i) => {
                    if (el.scrollTop > 0) out.push({ rootSel, sel, i, top: el.scrollTop });
                });
            });
        });
    } catch (e) { /* never let this break a redraw */ }
    return out;
}

export function restoreEngScroll(saved) {
    if (!saved || !saved.length) return;
    try {
        saved.forEach(sv => {
            const root = document.querySelector(sv.rootSel);
            if (!root) return;
            const el = root.querySelectorAll(sv.sel)[sv.i];
            if (el) el.scrollTop = sv.top;      // a shorter list is clamped by the browser
        });
    } catch (e) { /* same */ }
}

export function makeModalDraggable(elmnt, handle) {
    if (!handle) return;
    handle.onmousedown = (e) => {
        if (e.target.closest('.rpg-modal-close, .dsp-close, button, input, select, a, .rpg-item-eat, .rpg-item-tocoins, .rpg-item-delete')) return;
        e.preventDefault();

        /* Remember how far the pointer is from the window's corner and keep that
           distance for the whole drag. transform is deliberately not touched: the
           opening animation and the fit-to-width scaling both use it, and writing
           there as well makes them fight and the window drift away from the cursor.

           offsetTop and offsetLeft used to be read on every mouse move, and each read
           makes the browser lay out the whole page before it can answer — with a long
           chat behind the window that is most of a frame. Layout is measured once, and
           the writes are batched into a single animation frame. */
        const rect = elmnt.getBoundingClientRect();
        const shiftX = e.clientX - rect.left;
        const shiftY = e.clientY - rect.top;

        let x = rect.left, y = rect.top, queued = false;

        const paint = () => {
            queued = false;
            elmnt.style.left = x + 'px';
            elmnt.style.top = y + 'px';
        };

        elmnt.style.left = rect.left + 'px';
        elmnt.style.top = rect.top + 'px';

        const onMove = (ev) => {
            ev.preventDefault();
            x = ev.clientX - shiftX;
            y = ev.clientY - shiftY;
            if (!queued) { queued = true; requestAnimationFrame(paint); }
        };

        const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            paint();
        };

        document.addEventListener('mousemove', onMove, { passive: false });
        document.addEventListener('mouseup', onUp);
    };
}
