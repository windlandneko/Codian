const editor = window.acquireVsCodeApi()

export function send(type, data) {
  editor.postMessage({ type, data })
}

export function listen(type, apply) {
  const receive = ({ data }) => {
    if (data.type === type) apply(data.data)
  }
  window.addEventListener('message', receive)
  return () => window.removeEventListener('message', receive)
}

export function pick(placeHolder, items) {
  const stop = listen('picked', ({ index, value }) => {
    stop()
    const item = items[index]
    if (item?.alwaysShow) item.run(value)
    else item?.run()
  })
  send('pick', {
    placeHolder,
    items: items.map(({ label, detail, alwaysShow }, index) => ({
      label,
      description: detail,
      alwaysShow,
      index,
    })),
  })
}
