import { useCallback, useEffect, useRef, useState } from 'react'
import { Sidebar } from './components/Sidebar'
import { RequestPanel } from './components/RequestPanel'
import { ResponsePanel } from './components/ResponsePanel'
import { StreamPanel } from './components/StreamPanel'
import { MqPanel } from './components/MqPanel'
import { TabBar } from './components/TabBar'
import { SaveDialog } from './components/SaveDialog'
import { Welcome } from './components/Welcome'
import { LoadTestPanel } from './components/LoadTestPanel'
import { SettingsDialog, type SettingsTab } from './components/SettingsDialog'
import { type UpdateStatus } from './components/UpdateDialog'
import { bridge, listenMqEvents, listenStreamEvents, listenUpdateProgress } from './lib/bridge'
import {
  defaultUpdateConfig,
  isUpdateSkipped,
  type UpdateConfig,
  type UpdateInfo,
  type UpdateProgress,
} from './lib/update'
import {
  appendWsSystemMessage,
  applyStreamEvent,
  clearStreamSession,
  failStreamSession,
  markStreamClosed,
  newStreamSession,
} from './lib/stream'
import {
  applyMqEvent,
  clearMqSession,
  failMqSession,
  markMqClosed,
  newMqSession,
} from './lib/mq'
import {
  createCollection,
  defaultAiConfig,
  errorResponse,
  newTab,
  normalizeConfig,
  stripAttachmentData,
  uid,
  type AiConfig,
  type Collection,
  type HistoryEntry,
  type RequestConfig,
  type RequestSubTab,
  type RequestTabState,
  type SavedRequest,
  type MqSession,
  type StreamSession,
} from './types'

export default function App() {
  const [tabs, setTabs] = useState<RequestTabState[]>([])
  const [activeId, setActiveId] = useState('')
  const [history, setHistory] = useState<HistoryEntry[]>([])
  const [collections, setCollections] = useState<Collection[]>([])
  const [version, setVersion] = useState('0.3.1')
  const [saveOpen, setSaveOpen] = useState(false)
  const [loadTestOpen, setLoadTestOpen] = useState(false)
  const [aiConfig, setAiConfig] = useState<AiConfig>(defaultAiConfig())
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('ai')
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus>('idle')
  const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null)
  const [updateProgress, setUpdateProgress] = useState<UpdateProgress | null>(null)
  const [updateError, setUpdateError] = useState('')
  const [updateSettings, setUpdateSettings] = useState<UpdateConfig>(defaultUpdateConfig())
  const updateSettingsRef = useRef<UpdateConfig>(updateSettings)
  const [updateAvailable, setUpdateAvailable] = useState(false)

  const active = tabs.find((t) => t.id === activeId)
  const activeMode = active ? active.config.streamMode || 'http' : 'http'

  const openSettings = useCallback((tab: SettingsTab = 'ai') => {
    setSettingsTab(tab)
    setSettingsOpen(true)
  }, [])
  const closeSettings = useCallback(() => setSettingsOpen(false), [])
  const autoPromptShownRef = useRef(false)

  const updateTab = useCallback((id: string, patch: Partial<RequestTabState>) => {
    setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, ...patch } : t)))
  }, [])

  const patchActive = useCallback(
    (patch: Partial<RequestTabState>) => {
      if (activeId) updateTab(activeId, patch)
    },
    [activeId, updateTab]
  )

  const addTab = useCallback((overrides?: Partial<RequestTabState>) => {
    const tab = newTab(overrides)
    setTabs((prev) => [...prev, tab])
    setActiveId(tab.id)
  }, [])

  // ---- Data loading -----------------------------------------------------
  const refreshHistory = useCallback(async () => {
    try {
      setHistory(await bridge.listHistory())
    } catch {
      // Bridge unavailable (plain browser) — keep empty.
    }
  }, [])

  const persistCollections = useCallback(async (next: Collection[]) => {
    setCollections(next)
    try {
      await bridge.saveCollections(
        next.map((group) => ({
          ...group,
          requests: group.requests.map((req) => ({
            ...req,
            config: stripAttachmentData(req.config),
          })),
        }))
      )
    } catch {
      // Bridge unavailable
    }
  }, [])

  useEffect(() => {
    refreshHistory()
    bridge.listCollections().then(setCollections).catch(() => {})
    bridge.getVersion().then(setVersion).catch(() => {})
    bridge.getAiConfig().then(setAiConfig).catch(() => {})
  }, [refreshHistory])

  // ---- Updates (GitHub Releases / custom signed feed) -------------------
  const checkForUpdate = useCallback(
    async (opts?: { silent?: boolean; settings?: UpdateConfig }) => {
      const cfg = opts?.settings ?? updateSettingsRef.current
      const silent = Boolean(opts?.silent)
      if (!silent) {
        openSettings('update')
        setUpdateStatus('checking')
        setUpdateError('')
      }
      try {
        const info = await bridge.checkUpdate()
        if (!info) {
          setUpdateInfo(null)
          setUpdateAvailable(false)
          if (!silent) setUpdateStatus('uptodate')
          return
        }
        setUpdateInfo(info)
        if (silent && isUpdateSkipped(cfg, info.version)) return
        setUpdateAvailable(true)
        setUpdateStatus('available')
        // On first launch auto-check, open the update reminder once per app session.
        if (!silent || !autoPromptShownRef.current) {
          autoPromptShownRef.current = true
          openSettings('update')
        }
      } catch (e) {
        if (!silent) {
          setUpdateError(e instanceof Error ? e.message : String(e))
          setUpdateStatus('error')
        }
      }
    },
    [openSettings]
  )

  const installUpdate = useCallback(async () => {
    setUpdateStatus('downloading')
    setUpdateProgress(null)
    setUpdateError('')
    try {
      await bridge.installUpdate()
      setUpdateStatus('installed')
    } catch (e) {
      setUpdateError(e instanceof Error ? e.message : String(e))
      setUpdateStatus('error')
    }
  }, [])

  const skipUpdate = useCallback(async () => {
    const next = { ...updateSettingsRef.current, skippedVersion: updateInfo?.version || '' }
    updateSettingsRef.current = next
    setUpdateSettings(next)
    setUpdateAvailable(false)
    setUpdateStatus('uptodate')
    closeSettings()
    try {
      await bridge.saveUpdateSettings(next)
    } catch {
      // Ignore persistence failure; skip applies to this session.
    }
  }, [updateInfo, closeSettings])

  const saveUpdateSettings = useCallback(
    async (next: UpdateConfig) => {
      await bridge.saveUpdateSettings(next)
      updateSettingsRef.current = next
      setUpdateSettings(next)
      openSettings('update')
      void checkForUpdate({ settings: next })
    },
    [checkForUpdate, openSettings]
  )

  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    listenUpdateProgress((payload) => {
      if (!disposed) setUpdateProgress(payload)
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {})

    bridge.getUpdateSettings()
      .then((cfg) => {
        if (disposed) return
        updateSettingsRef.current = cfg
        setUpdateSettings(cfg)
        if (cfg.autoCheck) {
          timer = setTimeout(() => {
            if (!disposed) void checkForUpdate({ silent: true, settings: cfg })
          }, 3000)
        }
      })
      .catch(() => {})

    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      unlisten?.()
    }
  }, [checkForUpdate])

  // ---- Streams (SSE / WebSocket) ----------------------------------------
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    listenStreamEvents((payload) => {
      if (payload.kind === 'open' || payload.kind === 'closed') {
        void refreshHistory()
      }
      setTabs((prev) => {
        let changed = false
        const next = prev.map((tab) => {
          if (!tab.stream || tab.stream.id !== payload.streamId) return tab
          const updated = applyStreamEvent(tab.stream, payload)
          if (updated === tab.stream) return tab
          changed = true
          return { ...tab, stream: updated }
        })
        return changed ? next : prev
      })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {
        // Plain-browser preview: no Tauri event bridge available.
      })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [refreshHistory])

  // ---- RabbitMQ (AMQP) ---------------------------------------------------
  useEffect(() => {
    let disposed = false
    let unlisten: (() => void) | null = null
    listenMqEvents((payload) => {
      setTabs((prev) => {
        let changed = false
        const next = prev.map((tab) => {
          if (!tab.mq || tab.mq.id !== payload.sessionId) return tab
          const updated = applyMqEvent(tab.mq, payload)
          if (updated === tab.mq) return tab
          changed = true
          return { ...tab, mq: updated }
        })
        return changed ? next : prev
      })
    })
      .then((fn) => {
        if (disposed) fn()
        else unlisten = fn
      })
      .catch(() => {
        // Plain-browser preview: no Tauri event bridge available.
      })
    return () => {
      disposed = true
      unlisten?.()
    }
  }, [])

  const stopMqSession = useCallback((session: MqSession) => {
    if (session.status === 'closed' || session.operation !== 'consume') return
    void bridge.mqStopConsume(session.id).catch(() => {})
  }, [])

  const disconnectMq = useCallback(async (tabId: string, session: MqSession) => {
    if (session.status === 'closed') return
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.mq && tab.mq.id === session.id
          ? { ...tab, mq: markMqClosed(tab.mq) }
          : tab
      )
    )
    try {
      await bridge.mqStopConsume(session.id)
    } catch {
      // Already marked closed locally.
    }
  }, [])

  const clearMq = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.mq ? { ...tab, mq: clearMqSession(tab.mq) } : tab
      )
    )
  }, [])

  const stopStreamSession = useCallback((session: StreamSession) => {
    if (session.status === 'closed') return
    const pending =
      session.mode === 'sse' ? bridge.stopStream(session.id) : bridge.wsClose(session.id)
    void pending.catch(() => {
      // Backend task already ended; nothing left to stop.
    })
  }, [])

  const markStreamClosedLocally = useCallback((tabId: string, sessionId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.stream && tab.stream.id === sessionId
          ? { ...tab, stream: markStreamClosed(tab.stream, 'cancelled') }
          : tab
      )
    )
  }, [])

  const disconnectStream = useCallback(
    async (tabId: string, session: StreamSession) => {
      if (session.status === 'closed') return
      markStreamClosedLocally(tabId, session.id)
      try {
        if (session.mode === 'sse') await bridge.stopStream(session.id)
        else await bridge.wsClose(session.id)
      } catch {
        // Already marked closed locally.
      }
    },
    [markStreamClosedLocally]
  )

  const sendWsMessage = useCallback(
    async (tabId: string, text: string) => {
      const session = tabs.find((t) => t.id === tabId)?.stream
      if (!session || session.mode !== 'ws') return
      try {
        await bridge.wsSend(session.id, text)
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err)
        setTabs((prev) =>
          prev.map((tab) =>
            tab.id === tabId && tab.stream && tab.stream.id === session.id
              ? { ...tab, stream: appendWsSystemMessage(tab.stream, `发送失败：${message}`) }
              : tab
          )
        )
        throw err instanceof Error ? err : new Error(message)
      }
    },
    [tabs]
  )

  const clearStream = useCallback((tabId: string) => {
    setTabs((prev) =>
      prev.map((tab) =>
        tab.id === tabId && tab.stream ? { ...tab, stream: clearStreamSession(tab.stream) } : tab
      )
    )
  }, [])

  const handleConfigChange = useCallback(
    (config: RequestConfig) => {
      if (!activeId) return
      setTabs((prev) =>
        prev.map((tab) => {
          if (tab.id !== activeId) return tab
          const prevMode = tab.config.streamMode || 'http'
          const nextMode = config.streamMode || 'http'
          const mqOpChanged =
            nextMode === 'amqp' && tab.config.mq.operation !== config.mq.operation
          if (prevMode !== nextMode || mqOpChanged) {
            if (tab.stream && tab.stream.status !== 'closed') stopStreamSession(tab.stream)
            if (tab.mq && tab.mq.status !== 'closed') stopMqSession(tab.mq)
            return {
              ...tab,
              config,
              dirty: true,
              stream: null,
              mq: null,
              response: null,
              sending: false,
            }
          }
          return { ...tab, config, dirty: true }
        })
      )
    },
    [activeId, stopStreamSession, stopMqSession]
  )

  // ---- Send -------------------------------------------------------------
  const send = useCallback(async () => {
    if (!active) return
    const { id, config, stream: existing } = active
    const mode = config.streamMode || 'http'

    if (mode === 'http') {
      if (!config.url.trim() || active.sending) return
      if (existing && existing.status !== 'closed') void disconnectStream(id, existing)
      patchActive({ sending: true, response: null, stream: null })

      try {
        const result = await bridge.sendRequest(config)
        updateTab(id, { response: result, sending: false })
        await refreshHistory()
      } catch (err) {
        updateTab(id, {
          response: errorResponse(err instanceof Error ? err.message : String(err)),
          sending: false,
        })
      }
      return
    }

    // RabbitMQ: publish/get are one-shot; consume keeps a background consumer.
    if (mode === 'amqp') {
      const existingMq = active.mq
      const operation = config.mq.operation || 'publish'
      if (
        existingMq &&
        existingMq.operation === operation &&
        existingMq.status !== 'closed'
      ) {
        await disconnectMq(id, existingMq)
        return
      }
      if (!config.url.trim()) return
      if (existingMq && existingMq.status !== 'closed') void disconnectMq(id, existingMq)

      const sessionId = `amqp-${uid()}`
      const session = newMqSession(sessionId, operation, {
        url: config.url,
        exchange: config.mq.exchange,
        routingKey: config.mq.routingKey,
        queue: config.mq.queue,
      })
      updateTab(id, { mq: session, response: null, sending: false })
      try {
        if (operation === 'publish') await bridge.mqPublish(sessionId, config)
        else if (operation === 'get') await bridge.mqGet(sessionId, config)
        else await bridge.mqStartConsume(sessionId, config)
      } catch (err) {
        updateTab(id, {
          mq: failMqSession(session, err instanceof Error ? err.message : String(err)),
        })
      }
      return
    }

    // SSE / WebSocket: same button connects, cancels while connecting, or disconnects.
    if (existing && existing.mode === mode && existing.status !== 'closed') {
      await disconnectStream(id, existing)
      return
    }
    if (!config.url.trim()) return
    if (existing && existing.status !== 'closed') void disconnectStream(id, existing)

    const streamId = `${mode}-${uid()}`
    const session = newStreamSession(streamId, mode)
    updateTab(id, { stream: session, response: null, sending: false })
    try {
      if (mode === 'sse') await bridge.startSse(streamId, config)
      else await bridge.wsConnect(streamId, config)
    } catch (err) {
      updateTab(id, {
        stream: failStreamSession(session, err instanceof Error ? err.message : String(err)),
      })
    }
  }, [active, patchActive, updateTab, refreshHistory, disconnectStream, disconnectMq])

  // ---- Keyboard shortcuts ----------------------------------------------
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || loadTestOpen || settingsOpen) return
      if (e.key === 'Enter') { e.preventDefault(); send() }
      else if (e.key.toLowerCase() === 's') { e.preventDefault(); if (active) setSaveOpen(true) }
      else if (e.key.toLowerCase() === 't') { e.preventDefault(); addTab() }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [send, addTab, active, loadTestOpen, settingsOpen])

  // ---- Tab operations ---------------------------------------------------
  const closeTab = (id: string) => {
    const closing = tabs.find((t) => t.id === id)
    if (closing?.stream && closing.stream.status !== 'closed') stopStreamSession(closing.stream)
    if (closing?.mq && closing.mq.status !== 'closed') stopMqSession(closing.mq)
    const index = tabs.findIndex((t) => t.id === id)
    const next = tabs.filter((t) => t.id !== id)
    setTabs(next)
    if (id === activeId) setActiveId(next.length ? next[Math.max(0, index - 1)].id : '')
  }

  const openFromHistory = (entry: HistoryEntry) => {
    const config = normalizeConfig(entry.config)
    const missingFile =
      config.bodyMode === 'form-data' &&
      config.formData.some((f) => f.fieldType === 'file' && !f.fileBase64)
    addTab({
      name: config.url.split('/').pop()?.slice(0, 20) || 'Request',
      config,
      subTab: missingFile
        ? 'body'
        : config.headers.length
          ? 'headers'
          : config.params.length
            ? 'params'
            : 'body',
      dirty: true,
    })
  }

  const openSaved = (_collectionId: string, request: SavedRequest) => {
    const config = normalizeConfig(request.config)
    const missingFile =
      config.bodyMode === 'form-data' &&
      config.formData.some((f) => f.fieldType === 'file' && !f.fileBase64)
    addTab({
      name: request.name,
      config,
      subTab: missingFile ? 'body' : 'params',
      savedId: request.id,
    })
  }

  const newCollection = () => {
    persistCollections([createCollection(`新建分组 ${collections.length + 1}`), ...collections])
  }

  // ---- Save -------------------------------------------------------------
  const handleSave = (nextCollections: Collection[], requestId: string, collectionId: string) => {
    persistCollections(nextCollections)
    const req = nextCollections
      .find((c) => c.id === collectionId)
      ?.requests.find((r) => r.id === requestId)
    patchActive({ savedId: requestId, dirty: false, ...(req ? { name: req.name } : {}) })
    setSaveOpen(false)
  }

  const clearHistory = async () => {
    try {
      await bridge.clearHistory()
      await refreshHistory()
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden bg-canvas">
      {/* Drag strip reserved for native window controls */}
      <div data-tauri-drag-region className="drag-region flex h-9 shrink-0 items-center border-b border-subtle bg-[#f4f3ee] px-4 pr-[150px]">
        <span className="text-[11px] font-medium text-mid">Pulse API Studio</span>
      </div>
      <div className="flex min-h-0 flex-1">
        <Sidebar
          history={history}
          collections={collections}
          onSelectHistory={openFromHistory}
          onClearHistory={clearHistory}
          onOpenSaved={openSaved}
          onCollectionsChange={persistCollections}
          onNewCollection={newCollection}
          onOpenLoadTest={() => setLoadTestOpen(true)}
          onExitLoadTest={() => setLoadTestOpen(false)}
          loadTestActive={loadTestOpen}
          onOpenSettings={() => openSettings(updateAvailable ? 'update' : 'ai')}
          aiConfigured={Boolean(aiConfig.apiKey.trim())}
          version={version}
          updateAvailable={updateAvailable}
        />
        <main className="flex min-w-0 flex-1 flex-col">
          {loadTestOpen ? (
            <LoadTestPanel
              collections={collections}
              tabs={tabs}
              aiConfig={aiConfig}
              onOpenAiConfig={() => openSettings('ai')}
              onClose={() => setLoadTestOpen(false)}
            />
          ) : active ? (
            <>
              <TabBar
                tabs={tabs}
                activeId={active.id}
                onSelect={setActiveId}
                onClose={closeTab}
                onNew={() => addTab()}
                onRename={(id, name) => updateTab(id, { name })}
              />
              <RequestPanel
                config={active.config}
                onChange={handleConfigChange}
                onSend={send}
                onSave={() => setSaveOpen(true)}
                sending={active.sending}
                stream={active.stream}
                mq={active.mq}
                activeTab={active.subTab}
                onTabChange={(subTab: RequestSubTab) => patchActive({ subTab })}
                saved={Boolean(active.savedId && !active.dirty)}
              />
              {activeMode === 'amqp' || active.mq ? (
                <MqPanel
                  session={active.mq}
                  onDisconnect={() => {
                    if (active.mq) void disconnectMq(active.id, active.mq)
                  }}
                  onClear={() => clearMq(active.id)}
                />
              ) : activeMode !== 'http' || active.stream ? (
                <StreamPanel
                  mode={active.stream?.mode ?? (activeMode === 'ws' ? 'ws' : 'sse')}
                  stream={active.stream}
                  onDisconnect={() => {
                    if (active.stream) void disconnectStream(active.id, active.stream)
                  }}
                  onWsSend={(text) => sendWsMessage(active.id, text)}
                  onClear={() => clearStream(active.id)}
                />
              ) : (
                <ResponsePanel response={active.response} sending={active.sending} />
              )}
            </>
          ) : (
            <Welcome
              onNew={() => addTab()}
              onLoadTest={() => setLoadTestOpen(true)}
              historyCount={history.length}
              collectionCount={collections.length}
              requestCount={collections.reduce((sum, c) => sum + c.requests.length, 0)}
              version={version}
              onOpenSettings={() => openSettings(updateAvailable ? 'update' : 'ai')}
              updateAvailable={updateAvailable}
            />
          )}
        </main>
      </div>

      <SettingsDialog
        open={settingsOpen}
        tab={settingsTab}
        onTabChange={setSettingsTab}
        onClose={closeSettings}
        aiConfig={aiConfig}
        onSaveAiConfig={setAiConfig}
        aiConfigured={Boolean(aiConfig.apiKey.trim())}
        currentVersion={version}
        updateInfo={updateInfo}
        updateStatus={updateStatus}
        updateProgress={updateProgress}
        updateError={updateError}
        updateSettings={updateSettings}
        updateAvailable={updateAvailable}
        onCheckUpdate={() => void checkForUpdate()}
        onInstallUpdate={() => void installUpdate()}
        onSkipUpdate={() => void skipUpdate()}
        onSaveUpdateSettings={saveUpdateSettings}
      />

      {active && !loadTestOpen && (
        <SaveDialog
          open={saveOpen}
          collections={collections}
          config={active.config}
          defaultName={
            active.name === 'Untitled Request'
              ? active.config.url.split('/').pop()?.slice(0, 24) || 'Request'
              : active.name
          }
          savingTo={collections.find((c) => c.requests.some((r) => r.id === active.savedId))?.id || null}
          onClose={() => setSaveOpen(false)}
          onSave={handleSave}
        />
      )}
    </div>
  )
}
