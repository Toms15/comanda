import { onScopeDispose, shallowRef, type Ref } from 'vue'

/** Less than this is a browser bar, or the row of suggestions above a real keyboard. */
const KEYBOARD_MIN_HEIGHT = 150

export type Area = { top: number; height: number }

/**
 * The part of the page left free by the on-screen keyboard, or null while it is closed. On iOS the keyboard covers the page
 * without making it smaller, so CSS alone cannot know.
 */
export function useKeyboardArea(): Readonly<Ref<Area | null>> {
  const area = shallowRef<Area | null>(null)
  const viewport = window.visualViewport
  if (!viewport) return area

  const update = () => {
    const covered = document.documentElement.clientHeight - viewport.height
    // Zooming in makes it smaller too.
    const open = covered > KEYBOARD_MIN_HEIGHT && Math.abs(viewport.scale - 1) < 0.01
    area.value = open ? { top: viewport.offsetTop, height: viewport.height } : null
  }
  update()
  viewport.addEventListener('resize', update)
  viewport.addEventListener('scroll', update)
  onScopeDispose(() => {
    viewport.removeEventListener('resize', update)
    viewport.removeEventListener('scroll', update)
  })
  return area
}
