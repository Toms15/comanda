/** Opens the rear camera, sharp enough for dense QRs where the device allows it. */
export async function openRearCamera(): Promise<MediaStream> {
  // Outside HTTPS browsers do not expose the camera at all.
  if (!navigator.mediaDevices) throw new DOMException('Insecure context', 'SecurityError')
  return navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  })
}
