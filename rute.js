const parse = text => {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
const prop = element =>
  element.matches('input, textarea, select') ? 'value' : 'textContent'
// null and undefined remove the attribute; anything else is written as text
const setAttr = (element, name, value) =>
  value == null
    ? element.removeAttribute(name)
    : element.setAttribute(name, String(value))
const COMPUTE_ATTR = 'data-compute-'

class Rute {
  constructor(root = undefined) {
    this.root = root
    this.conversions = {
      test: content => {
        return content
      }
    }
    this.observers = {}
    this.computedObservers = {} // name → runners to re-run when it changes
    this._tracking = null // the runner being run, which records what it reads
    this._globals = new Set()
    this._bound = false
    this._pending = [] // effects registered before the page was bound
    if (document.readyState !== 'loading') this.setup()
  }
  setup() {
    this.root ??=
      document.querySelector('rute') ??
      document.getElementById('rute') ??
      document.body
    const attr = name => this.root.getAttribute?.(name)
    this.default ??= attr('default') ?? 'index'
    this.dir ??= attr('dir') ?? 'templates/'
    this.ext ??= attr('ext') ?? '.html'
    this.page404 ??= attr('404')
    // Static: bind the root's own content in place instead of routing
    this.static ??= this.root.hasAttribute?.('static') ?? false
  }
  static isInvalidRoute(route) {
    return /^$|[%\\:?#\s]/.test(route) || route.split('/').includes('..')
  }
  get hash() {
    const route = globalThis.location.hash.substring(1).replace(/^\/+/, '')
    return Rute.isInvalidRoute(route) ? this.default : route
  }
  hashKey(name) {
    // A static page has no routes, and its hash may be any anchor: scope by path
    return this.static
      ? `rute_page_${globalThis.location.pathname}_${name}`
      : `rute_hash_${this.hash}_${name}`
  }
  getStored(key) {
    return parse(globalThis.localStorage.getItem(key))
  }
  setStored(key, value) {
    if (value === undefined) globalThis.localStorage.removeItem(key)
    else globalThis.localStorage.setItem(key, JSON.stringify(value))
  }
  clear() {
    for (const key of Object.keys(globalThis.localStorage)) {
      if (key.startsWith('rute_')) globalThis.localStorage.removeItem(key)
    }
  }
  bind(content) {
    content
      .querySelectorAll('[data-bind]')
      .forEach(element => this.reactive(element.dataset.bind, element))
    this.createComputed(content.querySelectorAll('[data-compute]'))
    for (const element of content.querySelectorAll('*')) {
      for (const { name, value } of [...element.attributes]) {
        if (name.startsWith(COMPUTE_ATTR))
          this.computeAttr(element, name.slice(COMPUTE_ATTR.length), value)
      }
    }
    this._bound = true
    const pending = this._pending
    this._pending = []
    pending.forEach(fn => this.effect(fn))
  }
  updateContent(content) {
    this.bind(content)
    this.root.replaceChildren(content)
    globalThis.scrollTo(0, 0)
  }
  // Run `runner`, recording every bound value it reads as a dependency
  track(runner) {
    const previous = this._tracking
    this._tracking = runner
    try {
      runner()
    } catch (error) {
      console.error(error)
    }
    this._tracking = previous
  }
  createComputed(elements) {
    for (const element of elements) {
      const expression = element.textContent
      this.track(() => (element.textContent = (0, eval)(expression)))
    }
  }
  computeAttr(element, name, expression) {
    this.track(() => setAttr(element, name, (0, eval)(expression)))
  }
  // Run `fn` now and again whenever a bound value it read changes.
  // Before the page is bound, it waits; on a route change it is dropped.
  effect(fn) {
    if (this._bound) this.track(fn)
    else this._pending.push(fn)
  }
  reactive(name, element) {
    if (!this.observers[name]) this.observers[name] = new Set()
    this.observers[name].add(element)
    const key = this.hashKey(name)
    if (globalThis.localStorage.getItem(key) === null) {
      this.setStored(key, parse(element[prop(element)]))
    }
    element[prop(element)] = this.getStored(key)
    if (this._globals.has(name)) return
    if (Object.hasOwn(globalThis, name)) {
      console.error(`rute: data-bind="${name}" clashes with an existing global`)
      return
    }
    this._globals.add(name)
    Object.defineProperty(globalThis, name, {
      configurable: true,
      get: () => {
        if (this._tracking) {
          if (!this.computedObservers[name])
            this.computedObservers[name] = new Set()
          this.computedObservers[name].add(this._tracking)
        }
        return this.getStored(key)
      },
      set: value => {
        this.setStored(key, value)
        this.observers[name].forEach(
          element => (element[prop(element)] = value)
        )
        this.computedObservers[name]?.forEach(runner => this.track(runner))
      }
    })
  }
  reset() {
    for (const name of this._globals) {
      delete globalThis[name]
    }
    this._globals.clear()
    this.observers = {}
    this.computedObservers = {}
    this._bound = false
  }
  async init() {
    this.setup()
    if (this.static) {
      // Bound once; the hash of a static page is only an anchor
      if (!this._bound) this.bind(this.root)
      return
    }
    this.reset()
    const fragment = document
      .createRange()
      .createContextualFragment(await this.content())
    this.updateContent(fragment)
  }
  async content() {
    const url = this.dir + this.hash + this.ext
    const res = await fetch(url).catch(console.error)
    if (!res) return this.page404 || '<h1>Network error</h1>'
    if (!res.ok)
      return this.page404 || `<h1>${res.status}</h1><p>${res.statusText}</p>`
    let content = await res.text()
    Object.values(this.conversions).forEach(fn => {
      content = fn(content)
    })
    return content
  }
}

const rute = new Rute()
const onRouteChange = () => (rute.loading = rute.init())

if (document.readyState === 'loading') {
  globalThis.addEventListener('DOMContentLoaded', onRouteChange)
} else {
  onRouteChange()
}
globalThis.addEventListener('hashchange', onRouteChange)

globalThis.addEventListener('input', event => {
  if (!rute._globals.has(event.target.dataset.bind)) return
  globalThis[event.target.dataset.bind] = event.target.value
})
