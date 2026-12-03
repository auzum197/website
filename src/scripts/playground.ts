import type { Reply, Request } from "@/scripts/address-signatures.worker"

type State = "idle" | "busy" | "good" | "bad"
type Field = HTMLInputElement | HTMLTextAreaElement
type Kind = (typeof KINDS)[number]

const KINDS = ["spend", "receive"] as const
const DERIVE_DELAY = 300

const other = <T>(pair: readonly [T, T], value: T): T =>
  pair[0] === value ? pair[1] : pair[0]

const sentence = (text: string): string =>
  text.charAt(0).toUpperCase() + text.slice(1)

function start(root: HTMLElement): void {
  const worker = new Worker(
    new URL("./address-signatures.worker.ts", import.meta.url),
    { type: "module" }
  )
  const pending = new Map<number, (reply: Reply) => void>()
  let nextId = 0

  worker.addEventListener("message", (event: MessageEvent<Reply>) => {
    pending.get(event.data.id)?.(event.data)
    pending.delete(event.data.id)
  })
  worker.addEventListener("error", (event) => {
    event.preventDefault()
    const text = event.message || "the module failed to load"
    for (const [id, resolve] of pending) {
      resolve({ id, ok: false, text, ms: 0 })
    }
    pending.clear()
  })

  const run = (...args: string[]): Promise<Reply> =>
    new Promise((resolve) => {
      const request: Request = { id: nextId++, args }
      pending.set(request.id, resolve)
      worker.postMessage(request)
    })

  const find = <T extends HTMLElement>(selector: string): T => {
    const element = root.querySelector<T>(selector)
    if (!element) throw new Error(`missing ${selector}`)
    return element
  }
  const field = (name: string): Field => find(`[data-field="${name}"]`)
  const choice = (name: string): string =>
    find<HTMLInputElement>(`[name="${name}"]:checked`).value
  const choose = (name: string, value: string): void => {
    find<HTMLInputElement>(`[name="${name}"][value="${value}"]`).checked = true
  }

  const show = (name: string, state: State, text = ""): void => {
    const status = find(`[data-status="${name}"]`)
    status.dataset.state = state
    find(`[data-status="${name}"] [data-text]`).textContent = sentence(text)
  }

  /** Runs one operation for a button, with a busy state on both. */
  const act = async (
    button: HTMLButtonElement,
    status: string,
    args: string[]
  ): Promise<Reply | undefined> => {
    if (button.ariaBusy === "true") return undefined
    button.ariaBusy = "true"
    show(status, "busy", "Working")
    const reply = await run(...args)
    button.ariaBusy = "false"
    return reply
  }

  let derivation = 0
  const edits: Record<Kind, number> = { spend: 0, receive: 0 }
  let timer = 0

  const clearSigned = (): void => {
    for (const kind of KINDS) {
      field(`${kind}-signature`).value = ""
      show(`sign-${kind}`, "idle")
    }
  }
  const derive = async (): Promise<void> => {
    const current = ++derivation
    const reply = await run(
      "address",
      choice("signer-chain"),
      field("phrase").value
    )
    if (current !== derivation) return
    field("address").value = reply.ok ? reply.text : ""
    show("keys", reply.ok ? "idle" : "bad", reply.ok ? "" : reply.text)
  }
  let deriving = Promise.resolve()
  const rederive = (): void => {
    clearTimeout(timer)
    timer = 0
    deriving = derive()
  }
  const resetSigner = (): void => {
    clearSigned()
    rederive()
  }

  const sign = async (kind: Kind, button: HTMLButtonElement): Promise<void> => {
    if (button.ariaBusy === "true") return
    show(`sign-${kind}`, "busy", "Working")
    if (timer) rederive()
    await deriving
    if (!field("address").value) {
      show(`sign-${kind}`, "bad", "Enter a valid seed phrase")
      return
    }
    const reply = await act(button, `sign-${kind}`, [
      `sign_${kind}`,
      choice("signer-chain"),
      field("phrase").value,
      field("address").value,
      field("message").value,
    ])
    if (!reply) return
    show(`sign-${kind}`, reply.ok ? "good" : "bad", reply.ok ? "" : reply.text)
    if (reply.ok) field(`${kind}-signature`).value = reply.text
  }

  const resetVerdict = (kind: Kind): void => {
    edits[kind]++
    show(`verdict-${kind}`, "idle")
  }

  /** Copies the signer's parameters and signature to one verifier. */
  const fill = (kind: Kind): void => {
    field(`verify-${kind}-address`).value = field("address").value
    field(`verify-${kind}-message`).value = field("message").value
    field(`verify-${kind}-signature`).value = field(`${kind}-signature`).value
    choose(`verify-${kind}-chain`, choice("signer-chain"))
    resetVerdict(kind)
  }

  const verify = async (
    kind: Kind,
    button: HTMLButtonElement
  ): Promise<void> => {
    const signature = field(`verify-${kind}-signature`).value
    const edit = ++edits[kind]
    const reply = await act(button, `verdict-${kind}`, [
      `verify_${kind}`,
      choice(`verify-${kind}-chain`),
      field(`verify-${kind}-address`).value,
      field(`verify-${kind}-message`).value,
      signature,
    ])
    if (!reply || edit !== edits[kind]) return
    if (reply.ok) {
      show(
        `verdict-${kind}`,
        "good",
        `Valid. ${root.dataset[`claim${sentence(kind)}`]}`
      )
      return
    }
    const given = other(KINDS, kind)
    const foreign = signature
      .trim()
      .startsWith(root.dataset[`prefix${sentence(given)}`] ?? "\n")
    const reason = foreign
      ? `This is a ${root.dataset[`title${sentence(given)}`]} signature`
      : sentence(reply.text)
    show(
      `verdict-${kind}`,
      "bad",
      reason.startsWith("Invalid") ? `${reason}.` : `Invalid. ${reason}.`
    )
  }

  const actions: Record<string, (button: HTMLButtonElement) => void> = {
    example(button) {
      field("phrase").value = button.dataset.phrase ?? ""
      field("message").value = button.dataset.message ?? ""
      resetSigner()
    },
    generate(button) {
      void act(button, "keys", ["mnemonic"]).then((reply) => {
        if (!reply) return
        if (reply.ok) field("phrase").value = reply.text
        show("keys", reply.ok ? "idle" : "bad", reply.ok ? "" : reply.text)
        if (reply.ok) resetSigner()
      })
    },
  }
  for (const kind of KINDS) {
    actions[`sign-${kind}`] = (button) => void sign(kind, button)
    actions[`verify-${kind}`] = (button) => void verify(kind, button)
    actions[`fill-${kind}`] = () => fill(kind)
  }

  root.addEventListener("click", (event) => {
    const button = (event.target as Element).closest<HTMLButtonElement>(
      "[data-action]"
    )
    if (button) actions[button.dataset.action ?? ""]?.(button)
  })

  root.addEventListener("input", (event) => {
    const target = event.target as HTMLInputElement
    const name = target.dataset.field ?? target.name
    if (name === "signer-chain") resetSigner()
    if (name === "message") clearSigned()
    if (name === "phrase") {
      clearSigned()
      clearTimeout(timer)
      timer = window.setTimeout(rederive, DERIVE_DELAY)
    }
    for (const kind of KINDS) {
      if (name.startsWith(`verify-${kind}`)) resetVerdict(kind)
    }
  })

  rederive()
}

const root = document.querySelector<HTMLElement>("[data-playground]")
if (root) start(root)

export {}
