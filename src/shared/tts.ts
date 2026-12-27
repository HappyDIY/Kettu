export type SpeechPhase =
  | 'unsupported'
  | 'off'
  | 'missing'
  | 'preparing'
  | 'downloading'
  | 'loading'
  | 'ready'
  | 'speaking'
  | 'paused'
  | 'idle'
  | 'error'
export interface SpeechStatus {
  phase: SpeechPhase
  enabled: boolean
  voice: string
  voices: string[]
  volume: number
  bytes: number
  total: number
  error?: 'helper' | 'model' | 'engine' | 'playback'
}
export type SpeechCommand =
  | {
      op:
        | 'status'
        | 'download'
        | 'cancel'
        | 'retry'
        | 'prepare'
        | 'pause'
        | 'resume'
        | 'stop'
        | 'preview'
    }
  | { op: 'enable'; enabled: boolean }
  | { op: 'voice'; voice: string }
  | { op: 'volume'; volume: number }
  | { op: 'append'; key: string; text: string; end: boolean }
export interface SpeechApi {
  command(command: SpeechCommand): Promise<SpeechStatus>
  subscribe(listener: (status: SpeechStatus) => void): () => void
}
