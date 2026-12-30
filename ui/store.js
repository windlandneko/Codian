import { useEffect, useState, useSyncExternalStore } from 'react'

export function useStoredState(storage, key, initial) {
  const [value, setValue] = useState(() => {
    const raw = storage.getItem(key)
    if (raw === null) return initial
    if (typeof initial === 'string') return raw
    const parsed = JSON.parse(raw)
    return initial instanceof Set ? new Set(parsed) : parsed
  })
  useEffect(() => {
    const data = value instanceof Set ? [...value] : value
    storage.setItem(key, typeof data === 'string' ? data : JSON.stringify(data))
  }, [storage, key, value])
  return [value, setValue]
}

// 每帧都在变的值放在这里，只有订阅它的组件会跟着重画
export function createStore(value) {
  const listeners = new Set()
  return {
    get: () => value,
    set(next) {
      if (Object.is(next, value)) return
      value = next
      for (const run of listeners) run()
    },
    subscribe(run) {
      listeners.add(run)
      return () => listeners.delete(run)
    },
  }
}

// pick 要返回数字、字符串这类能直接比较的值，结果没变就不会重画
export const useStore = (store, pick = (value) => value) =>
  useSyncExternalStore(store.subscribe, () => pick(store.get()))
