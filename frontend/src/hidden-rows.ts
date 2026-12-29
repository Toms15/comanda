import { reactive, watch, type Ref } from 'vue'
import { useEventListener, useResizeObserver } from '@vueuse/core'

/** A row cut by less than this can still be read and pressed. */
const TOLERANCE = 6

/** How many rows of a list that scrolls are out of sight. iPads show no scrollbar, so somebody has to say it. */
export function useHiddenRows(box: Readonly<Ref<HTMLElement | null>>, rows: () => unknown) {
  const hidden = reactive({ above: 0, below: 0 })
  const count = () => {
    if (!box.value) return Object.assign(hidden, { above: 0, below: 0 })
    const { top, bottom } = box.value.getBoundingClientRect()
    const items = [...box.value.querySelectorAll('li')]
      // A row may hold a list of its own.
      .filter((item) => !item.parentElement!.closest('li'))
      .map((item) => item.getBoundingClientRect())
    hidden.above = items.filter((item) => item.top < top - TOLERANCE).length
    hidden.below = items.filter((item) => item.top >= top - TOLERANCE && item.bottom > bottom + TOLERANCE).length
  }
  useEventListener(box, 'scroll', count, { passive: true })
  useResizeObserver(box, count)
  watch(rows, count, { flush: 'post' })
  return hidden
}
