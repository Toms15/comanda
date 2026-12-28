type Device = { maxTouchPoints: number; standalone?: boolean }

const SKIPPED_KEY = 'comanda.installGuideSkipped'

/**
 * True in a browser tab on iPhone or iPad, where the app must be added to the Home screen by hand,
 * unless the user has already chosen the browser on this device.
 * Only WebKit has `navigator.standalone`; touch tells an iPad, which reports itself as a Mac, from a real one.
 */
export function shouldGuideInstall(
  device: Device = navigator,
  storage: Pick<Storage, 'getItem'> = localStorage,
): boolean {
  return device.standalone === false && device.maxTouchPoints > 0 && !storage.getItem(SKIPPED_KEY)
}

/** Remembers on this device that the user works in the browser. */
export function skipInstallGuide(storage: Pick<Storage, 'setItem'> = localStorage) {
  try {
    storage.setItem(SKIPPED_KEY, '1')
  } catch {
    // Storage is full or denied: the guide comes back at the next opening.
  }
}
