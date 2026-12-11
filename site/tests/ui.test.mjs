import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const html = await readFile(new URL("../public/home.html", import.meta.url), "utf8");
const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((success, failure) => {
    resolve = success;
    reject = failure;
  });
  return { promise, resolve, reject };
}

function setup({ webgl = true, modules = {} } = {}) {
  const elements = new Map();
  const imports = [];
  const errors = [];
  const properties = {};
  let resize;
  const document = {
    activeElement: null,
    documentElement: { style: { setProperty: (key, value) => properties[key] = value } },
    getElementById: (id) => elements.get(id),
    querySelector: (selector) => elements.get(selector),
    createElement: () => new Element(),
  };

  class Element {
    hidden = false;
    textContent = "";
    attributes = {};
    listeners = {};
    children = [];
    addEventListener(type, listener) { this.listeners[type] = listener; }
    click() { this.focus(); return this.listeners.click(); }
    focus() { document.activeElement = this; }
    blur() { if (document.activeElement === this) document.activeElement = null; }
    setAttribute(key, value) { this.attributes[key] = value; }
    appendChild(child) { child.parent = this; this.children.push(child); }
    remove() {
      this.removed = true;
      if (this.parent) this.parent.children = this.parent.children.filter(child => child !== this);
    }
    scrollIntoView() { this.scrolled = true; }
    getContext(type) {
      assert.equal(type, "webgl2");
      if (webgl instanceof Error) throw webgl;
      return webgl ? {} : null;
    }
  }

  for (const match of html.matchAll(/<[^>]+\bid="([^"]+)"[^>]*>/g)) {
    const element = new Element();
    element.hidden = /\bhidden\b/.test(match[0]);
    elements.set(match[1], element);
  }
  const cards = [...html.matchAll(/data-game="([^"]+)"[^>]*>\s*<span class="game-title">([^<]+)/g)]
    .map(([, name, label]) => {
      const card = new Element();
      card.dataset = { game: name };
      card.querySelector = () => ({ textContent: label });
      return card;
    });
  assert.equal(cards.length, 4);
  elements.get("arcade-gallery").querySelectorAll = () => cards;
  const navbar = { getBoundingClientRect: () => ({ height: 94 }) };
  elements.set(".navbar", navbar);

  const context = vm.createContext({
    document,
    console: { error: (...args) => errors.push(args) },
    ResizeObserver: class {
      constructor(callback) { resize = callback; }
      observe(target) { resize([{ target }]); }
    },
  });
  const script = new vm.Script(source, {
    importModuleDynamically: async (specifier) => {
      imports.push(specifier);
      const module = new vm.SyntheticModule(["default"], function () {
        this.setExport("default", () => modules[specifier]?.promise);
      }, { context });
      await module.link(() => {});
      await module.evaluate();
      return module;
    },
  });
  script.runInContext(context);
  return { elements, cards, document, imports, errors, properties, resize };
}

for (const webgl of [false, new Error("WebGL blocked")]) {
  const { elements } = setup({ webgl });
  assert.ok(elements.get("arcade").removed);
  assert.ok(elements.get("arcade-link").removed);
}

{
  const { elements, cards, document, imports, properties, resize } = setup();
  assert.equal(properties["--nav-h"], "94px");
  resize([{ target: { getBoundingClientRect: () => ({ height: 56 }) } }]);
  assert.equal(properties["--nav-h"], "56px");
  assert.equal(elements.get("arcade").hidden, false);
  assert.equal(elements.get("arcade-player").hidden, true);

  await cards[0].click();
  const firstCanvas = elements.get("arcade-stage").children[0];
  assert.equal(elements.get("arcade-gallery").hidden, true);
  assert.equal(elements.get("arcade-player").hidden, false);
  assert.equal(document.activeElement, firstCanvas);
  let intercepted = false;
  firstCanvas.listeners.keydown({
    key: "Tab",
    stopImmediatePropagation() { intercepted = true; },
    preventDefault() { assert.fail("Tab must retain native focus navigation"); },
  });
  assert.equal(intercepted, true);
  let prevented = false;
  firstCanvas.listeners.keydown({
    key: "Escape",
    stopImmediatePropagation() {},
    preventDefault() { prevented = true; },
  });
  assert.equal(prevented, true);
  assert.equal(firstCanvas.hidden, true);
  assert.equal(elements.get("arcade-player").hidden, true);
  assert.equal(document.activeElement, cards[0]);
  await cards[1].click();
  assert.equal(firstCanvas.hidden, true);
  assert.equal(elements.get("arcade-stage").children[1].hidden, false);
  elements.get("arcade-back").click();
  await cards[0].click();
  assert.equal(firstCanvas.hidden, false);
  assert.equal(elements.get("arcade-stage").children[1].hidden, true);
  assert.deepEqual(imports, ["/arcade/snake.js", "/arcade/pong.js"]);
}

{
  const pending = deferred();
  const { elements, cards, document, imports } = setup({ modules: { "/arcade/snake.js": pending } });
  const firstLoad = cards[0].click();
  assert.match(elements.get("arcade-status").textContent, /Loading/);
  assert.equal(elements.get("arcade-stage").attributes["aria-busy"], "true");
  elements.get("arcade-back").click();
  const secondLoad = cards[0].click();
  await new Promise(setImmediate);
  assert.equal(imports.length, 1);
  assert.equal(elements.get("arcade-stage").children.length, 1);
  elements.get("arcade-back").click();
  pending.resolve();
  await Promise.all([firstLoad, secondLoad]);
  assert.equal(elements.get("arcade-player").hidden, true);
  assert.equal(elements.get("arcade-stage").children[0].hidden, true);
  assert.equal(document.activeElement, cards[0]);
}

{
  const pending = deferred();
  const { elements, cards, document } = setup({ modules: { "/arcade/snake.js": pending } });
  const load = cards[0].click();
  elements.get("content").focus();
  pending.resolve();
  await load;
  assert.equal(document.activeElement, elements.get("content"));
  assert.equal(elements.get("arcade-stage").attributes["aria-busy"], "false");
}

{
  const pending = deferred();
  const { elements, cards, document, errors } = setup({ modules: { "/arcade/snake.js": pending } });
  const firstLoad = cards[0].click();
  await new Promise(setImmediate);
  elements.get("arcade-back").click();
  await cards[1].click();
  const activeCanvas = document.activeElement;
  pending.reject(new Error("Old request failed"));
  await firstLoad;
  assert.equal(elements.get("arcade-player").hidden, false);
  assert.equal(document.activeElement, activeCanvas);
  assert.equal(elements.get("arcade-status").textContent, "");
  assert.equal(errors.length, 0);
}

{
  const pending = deferred();
  const modules = { "/arcade/snake.js": pending };
  const { elements, cards, document, errors } = setup({ modules });
  const load = cards[0].click();
  await new Promise(setImmediate);
  pending.reject(new Error("Bundle unavailable"));
  await load;
  assert.equal(elements.get("arcade-gallery").hidden, false);
  assert.equal(elements.get("arcade-stage").attributes["aria-busy"], "false");
  assert.equal(elements.get("arcade-stage").children.length, 0);
  assert.equal(document.activeElement, cards[0]);
  assert.notEqual(cards[0].removed, true);
  assert.match(elements.get("arcade-status").textContent, /couldn't load/);
  assert.equal(errors.length, 1);
  delete modules["/arcade/snake.js"];
  await cards[0].click();
  assert.equal(elements.get("arcade-status").textContent, "");
  assert.equal(elements.get("arcade-player").hidden, false);
}

console.log("UI checks passed: capability, navigation, keyboard escape, switching, cancellation, stale failures, retry.");
