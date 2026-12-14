(function () {
  'use strict'

  let toastEl = null
  let toastMessageEl = null
  let closeButtonEl = null
  let toastTimer = null
  let toastCleanupTimer = null
  let promptOverlay = null

  // ─── Toast ───

  function createToast () {
    if (toastEl) {
      if (!toastEl.isConnected) {
        document.documentElement.appendChild(toastEl)
      }
      return toastEl
    }

    toastEl = document.createElement('div')
    toastEl.id = 'clop-toast'
    const style = toastEl.style
    style.position = 'fixed'
    style.bottom = '24px'
    style.right = '24px'
    style.zIndex = '2147483647'
    style.padding = '12px 20px'
    style.borderRadius = '12px'
    style.fontFamily = "'SFMono-Regular', 'Consolas', 'Liberation Mono', monospace"
    style.fontSize = '13px'
    style.lineHeight = '1.4'
    style.color = '#f8fafc'
    style.background = 'rgba(10, 15, 30, 0.92)'
    style.border = '1px solid rgba(147, 197, 253, 0.25)'
    style.boxShadow = '0 12px 40px rgba(2, 6, 23, 0.5)'
    style.backdropFilter = 'blur(12px)'
    style.transition = 'opacity 0.3s, transform 0.3s'
    style.opacity = '0'
    style.transform = 'translateY(8px)'
    style.pointerEvents = 'auto'
    style.maxWidth = '320px'
    style.display = 'flex'
    style.alignItems = 'flex-start'
    style.gap = '12px'

    toastMessageEl = document.createElement('span')
    toastMessageEl.style.flex = '1'
    toastMessageEl.style.wordBreak = 'break-word'
    toastEl.appendChild(toastMessageEl)

    closeButtonEl = document.createElement('button')
    closeButtonEl.type = 'button'
    closeButtonEl.textContent = '×'
    closeButtonEl.setAttribute('aria-label', 'Dismiss notification')
    closeButtonEl.style.border = '0'
    closeButtonEl.style.padding = '0'
    closeButtonEl.style.background = 'transparent'
    closeButtonEl.style.color = '#cbd5e1'
    closeButtonEl.style.cursor = 'pointer'
    closeButtonEl.style.fontSize = '16px'
    closeButtonEl.style.lineHeight = '1'
    closeButtonEl.style.flex = '0 0 auto'
    closeButtonEl.addEventListener('click', function () {
      hideToast()
    })
    toastEl.appendChild(closeButtonEl)

    document.documentElement.appendChild(toastEl)
    return toastEl
  }

  function cleanupToast () {
    if (!toastEl) return
    toastEl.remove()
    toastEl = null
    toastMessageEl = null
    closeButtonEl = null
  }

  function hideToast () {
    if (!toastEl) return
    clearTimeout(toastTimer)
    clearTimeout(toastCleanupTimer)
    toastEl.style.opacity = '0'
    toastEl.style.transform = 'translateY(8px)'
    toastCleanupTimer = setTimeout(function () {
      cleanupToast()
    }, 300)
  }

  function showToast (message, duration) {
    const el = createToast()
    toastMessageEl.textContent = message
    clearTimeout(toastTimer)
    clearTimeout(toastCleanupTimer)

    el.style.opacity = '0'
    el.style.transform = 'translateY(8px)'
    // eslint-disable-next-line no-unused-expressions
    el.offsetHeight
    el.style.opacity = '1'
    el.style.transform = 'translateY(0)'

    toastTimer = setTimeout(function () {
      hideToast()
    }, duration || 3000)
  }

  // ─── Prompt Overlay ───

  function showPrompt (captureInfo) {
    if (promptOverlay) {
      promptOverlay.remove()
      promptOverlay = null
    }

    const overlay = document.createElement('div')
    overlay.id = 'clop-prompt-overlay'
    const os = overlay.style
    os.position = 'fixed'
    os.bottom = '24px'
    os.right = '24px'
    os.zIndex = '2147483647'
    os.width = '380px'
    os.borderRadius = '16px'
    os.fontFamily = "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif"
    os.fontSize = '14px'
    os.color = '#f8fafc'
    os.background = 'rgba(10, 15, 30, 0.95)'
    os.border = '1px solid rgba(147, 197, 253, 0.3)'
    os.boxShadow = '0 20px 60px rgba(2, 6, 23, 0.6)'
    os.backdropFilter = 'blur(16px)'
    os.transition = 'opacity 0.2s, transform 0.2s'
    os.opacity = '0'
    os.transform = 'translateY(12px)'
    os.pointerEvents = 'auto'

    // Header
    const header = document.createElement('div')
    header.style.padding = '14px 16px 8px'
    header.style.display = 'flex'
    header.style.justifyContent = 'space-between'
    header.style.alignItems = 'center'

    const title = document.createElement('span')
    title.textContent = '🔧 Clop Capture'
    title.style.fontWeight = '600'
    title.style.fontSize = '13px'
    title.style.color = '#93c5fd'
    header.appendChild(title)

    const modeLabel = document.createElement('span')
    modeLabel.textContent = captureInfo.mode.replace(/_/g, ' ')
    modeLabel.style.fontSize = '11px'
    modeLabel.style.color = '#64748b'
    modeLabel.style.textTransform = 'uppercase'
    modeLabel.style.letterSpacing = '0.5px'
    header.appendChild(modeLabel)

    overlay.appendChild(header)

    // Preview
    if (captureInfo.selectionText) {
      const preview = document.createElement('div')
      preview.style.padding = '0 16px 8px'
      preview.style.fontSize = '12px'
      preview.style.color = '#94a3b8'
      preview.style.maxHeight = '60px'
      preview.style.overflow = 'hidden'
      preview.style.lineHeight = '1.4'
      preview.textContent = captureInfo.selectionText.slice(0, 150) + (captureInfo.selectionText.length > 150 ? '…' : '')
      overlay.appendChild(preview)
    }

    // Input
    const inputWrap = document.createElement('div')
    inputWrap.style.padding = '0 12px 12px'
    inputWrap.style.display = 'flex'
    inputWrap.style.gap = '8px'

    const input = document.createElement('input')
    input.type = 'text'
    input.placeholder = 'Add a message (optional)…'
    input.id = 'clop-prompt-input'
    const is = input.style
    is.flex = '1'
    is.padding = '10px 14px'
    is.borderRadius = '10px'
    is.border = '1px solid rgba(147, 197, 253, 0.2)'
    is.background = 'rgba(30, 41, 59, 0.8)'
    is.color = '#f1f5f9'
    is.fontSize = '13px'
    is.outline = 'none'
    is.fontFamily = 'inherit'
    input.addEventListener('focus', function () {
      is.borderColor = 'rgba(147, 197, 253, 0.5)'
    })
    input.addEventListener('blur', function () {
      is.borderColor = 'rgba(147, 197, 253, 0.2)'
    })
    inputWrap.appendChild(input)

    const sendBtn = document.createElement('button')
    sendBtn.textContent = 'Send'
    sendBtn.type = 'button'
    const bs = sendBtn.style
    bs.padding = '10px 18px'
    bs.borderRadius = '10px'
    bs.border = 'none'
    bs.background = '#3b82f6'
    bs.color = '#fff'
    bs.fontSize = '13px'
    bs.fontWeight = '600'
    bs.cursor = 'pointer'
    bs.fontFamily = 'inherit'
    bs.transition = 'background 0.15s'
    sendBtn.addEventListener('mouseenter', function () { bs.background = '#2563eb' })
    sendBtn.addEventListener('mouseleave', function () { bs.background = '#3b82f6' })
    inputWrap.appendChild(sendBtn)

    overlay.appendChild(inputWrap)

    // Keyboard shortcut hint
    const hint = document.createElement('div')
    hint.style.padding = '0 16px 10px'
    hint.style.fontSize = '11px'
    hint.style.color = '#475569'
    hint.textContent = 'Enter to send · Esc to cancel'
    overlay.appendChild(hint)

    document.documentElement.appendChild(overlay)
    promptOverlay = overlay

    // Animate in
    // eslint-disable-next-line no-unused-expressions
    overlay.offsetHeight
    os.opacity = '1'
    os.transform = 'translateY(0)'

    // Focus input
    setTimeout(function () { input.focus() }, 50)

    // Return a promise that resolves with the prompt text or null (cancelled)
    return new Promise(function (resolve) {
      function send () {
        const text = input.value.trim()
        closePrompt()
        resolve(text)
      }

      function cancel () {
        closePrompt()
        resolve(null)
      }

      function closePrompt () {
        os.opacity = '0'
        os.transform = 'translateY(12px)'
        setTimeout(function () {
          if (promptOverlay) {
            promptOverlay.remove()
            promptOverlay = null
          }
        }, 200)
      }

      sendBtn.addEventListener('click', send)

      input.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault()
          send()
        } else if (e.key === 'Escape') {
          e.preventDefault()
          cancel()
        }
      })
    })
  }

  // ─── Message Listener ───

  chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
    if (message.type === 'clop:get-page-context') {
      sendResponse({
        selectionText: window.getSelection ? window.getSelection().toString() : '',
        url: location.href,
        pageTitle: document.title
      })
      return true
    }

    if (message.type === 'clop:show-toast') {
      showToast(message.text, message.duration)
      sendResponse({ ok: true })
      return true
    }

    if (message.type === 'clop:show-prompt') {
      showPrompt(message.captureInfo).then(function (promptText) {
        sendResponse({ promptText: promptText })
      })
      return true // keep channel open for async response
    }

    return false
  })

  self.ClopContent = {
    createToast,
    getToastElement: function () { return toastEl },
    hideToast,
    showToast,
    showPrompt
  }
}())
