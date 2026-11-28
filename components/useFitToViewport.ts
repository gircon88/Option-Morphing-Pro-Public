import { useLayoutEffect, useState, type RefObject } from 'react';

/**
 * Max height (CSS px) that ends an element at the bottom of what is visible:
 * the window, or a scrolling container above it if that ends higher — minus
 * `margin` screen px. The interface scale (CSS zoom) is measured on the element
 * itself (a 100px probe height), so it is right whichever way the browser
 * reports zoomed sizes. Measured when shown and when the window is resized
 * (not on scroll). Never below `min`.
 */
export function useFitToViewport(ref: RefObject<HTMLElement | null>, margin = 16, min = 160): number | undefined {
  const [height, setHeight] = useState<number>();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        // Screen px per CSS px of this element.
        const saved = { height: el.style.height, maxHeight: el.style.maxHeight };
        el.style.maxHeight = 'none';
        el.style.height = '100px';
        const scale = el.getBoundingClientRect().height / 100 || 1;
        el.style.height = saved.height;
        el.style.maxHeight = saved.maxHeight;
        const top = el.getBoundingClientRect().top;
        let bottom = window.innerHeight;
        for (let node = el.parentElement; node; node = node.parentElement) {
          const overflow = getComputedStyle(node).overflowY;
          if (overflow === 'auto' || overflow === 'scroll' || overflow === 'hidden') {
            const rect = node.getBoundingClientRect();
            // A container that clips but is taller than the window does not limit us.
            if (rect.bottom < bottom && node.scrollHeight > node.clientHeight + 1) bottom = rect.bottom;
          }
        }
        const next = Math.max(min, Math.floor((bottom - top - margin) / scale));
        setHeight(current => (current === next ? current : next));
      });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', measure);
    };
  }, [ref, margin, min]);
  return height;
}
