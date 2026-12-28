type Device = { maxTouchPoints: number; standalone?: boolean }

/**
 * True in a browser tab on iPhone or iPad, where the app must be added to the Home screen by hand.
 * Only WebKit has `navigator.standalone`; touch tells an iPad, which reports itself as a Mac, from a real one.
 */
export function shouldGuideInstall(device: Device = navigator): boolean {
  return device.standalone === false && device.maxTouchPoints > 0
}
