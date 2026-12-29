import { reactive } from 'vue'

const SLOW_MS = 4000

/**
 * The one change of the operator being saved, and how the last one ended. It outlives the panel, or closing and opening it
 * again would hide a slow save and let the same load be made twice. `slow`: nobody knows yet whether it is saved.
 */
export const stockSaving = reactive({ busy: false, slow: false, failed: false, message: '', productId: 0 })

/** `change` resolves to what to say once it is saved. False if it is not saved, also because another one still is being. */
export async function saveStock(productId: number, change: () => Promise<string>): Promise<boolean> {
  if (stockSaving.busy) return false
  Object.assign(stockSaving, { busy: true, failed: false, message: '', productId })
  const timer = setTimeout(() => (stockSaving.slow = true), SLOW_MS)
  try {
    stockSaving.message = await change()
    return true
  } catch (error) {
    console.error('Stock not saved', error)
    stockSaving.failed = true
    return false
  } finally {
    clearTimeout(timer)
    stockSaving.slow = false
    stockSaving.busy = false
  }
}
