import url from "@/assets/address-signatures.wasm?url"

export interface Request {
  id: number
  args: readonly string[]
}

export interface Reply {
  id: number
  ok: boolean
  text: string
  ms: number
}

interface Module {
  memory: WebAssembly.Memory
  alloc(length: number): number
  free(pointer: number, length: number): void
  call(pointer: number, length: number): number
}

const LENGTH_SIZE = 4
const HEADER_SIZE = 1 + LENGTH_SIZE
const RANDOM_CHUNK = 65536

const encoder = new TextEncoder()
const decoder = new TextDecoder()

async function load(): Promise<Module> {
  const loaded: { module?: Module } = {}
  const { instance } = await WebAssembly.instantiateStreaming(fetch(url), {
    env: {
      random_fill(pointer: number, length: number): void {
        if (!loaded.module) throw new Error("module is not ready")
        const bytes = new Uint8Array(
          loaded.module.memory.buffer,
          pointer,
          length
        )
        for (let at = 0; at < length; at += RANDOM_CHUNK) {
          crypto.getRandomValues(bytes.subarray(at, at + RANDOM_CHUNK))
        }
      },
    },
  })
  loaded.module = instance.exports as unknown as Module
  return loaded.module
}

/** Writes the arguments as length-prefixed UTF-8 and reads the response. */
function call(module: Module, args: readonly string[]): [boolean, string] {
  const parts = args.map((arg) => encoder.encode(arg))
  const length = parts.reduce((sum, part) => sum + LENGTH_SIZE + part.length, 0)
  const request = module.alloc(length)
  let view = new DataView(module.memory.buffer)
  let at = request
  for (const part of parts) {
    view.setUint32(at, part.length, true)
    new Uint8Array(module.memory.buffer, at + LENGTH_SIZE, part.length).set(
      part
    )
    at += LENGTH_SIZE + part.length
  }
  const response = module.call(request, length)
  module.free(request, length)
  view = new DataView(module.memory.buffer)
  const ok = view.getUint8(response) === 0
  const size = view.getUint32(response + 1, true)
  const text = decoder.decode(
    new Uint8Array(module.memory.buffer, response + HEADER_SIZE, size)
  )
  module.free(response, HEADER_SIZE + size)
  return [ok, text]
}

const ready = load()

addEventListener("message", (event: MessageEvent<Request>) => {
  const { id, args } = event.data
  void ready
    .then((module) => {
      const start = performance.now()
      const [ok, text] = call(module, args)
      return { id, ok, text, ms: performance.now() - start }
    })
    .catch((error: unknown) => ({
      id,
      ok: false,
      text: error instanceof Error ? error.message : String(error),
      ms: 0,
    }))
    .then((reply: Reply) => postMessage(reply))
})
